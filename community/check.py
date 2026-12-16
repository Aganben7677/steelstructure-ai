#!/usr/bin/env python3
"""Exercise the real HTTP handler and console moderation with disposable private data."""
import contextlib
import http.client
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.parse

import server

BASE = '/api/community'
THREADS = BASE + '/threads'
POST = {
    'title': 'Steel frame delivery',
    'category': 'question',
    'author': '小王',
    'body': 'How should we plan 钢结构 arrival on 2026-06-18?',
    'organization': 'Warehouse A',
    'region': '华东',
    'contact': 'private@example.org',
    'consent': True,
    'website': ''
}
REPLY = {'author': 'Ben', 'body': '建议提前确认到场的批次，避免重复吊运。', 'consent': True}
PUBLIC = {'id', 'body', 'author', 'organization', 'region', 'createdAt'}
TOPIC = PUBLIC | {'title', 'category', 'replyCount'}


class CommunityTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='steel-test-')
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.path = self.directory / 'community.sqlite3'
        server.initialize(self.path)
        self.host = 'community.example.org'
        self.origin = 'https://' + self.host
        self.app = server.Server(self.path, 0, self.origin)
        self.thread = threading.Thread(target=self.app.serve_forever, kwargs={'poll_interval': 0.02}, daemon=True)
        self.thread.start()
        self.addCleanup(self.close_server)
        self.counter = 0

    def close_server(self):
        self.app.shutdown()
        self.thread.join(timeout=2)
        self.app.server_close()

    def request(self, path=THREADS, data=None, status=200, error=None, headers=None, ip=None):
        self.counter += 1
        headers = {'Origin': self.origin, 'Host': self.host, 'X-Forwarded-Proto': 'https',
                   'Content-Type': 'application/json',
                   'X-Forwarded-For': ip or '192.0.2.' + str(self.counter), **(headers or {})}
        conn = http.client.HTTPConnection(*self.app.server_address, timeout=4)
        try:
            body = data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode('utf-8')
            conn.request('GET' if data is None else 'POST', path, None if data is None else body, headers)
            response = conn.getresponse()
            result = json.loads(response.read())
            self.assertEqual(response.status, status, result)
            self.assertEqual(response.headers['Cache-Control'], 'no-store')
            self.assertIsNone(response.headers.get('Access-Control-Allow-Origin'))
            self.assertNotIn('contact', json.dumps(result))
            self.assertNotIn(POST['contact'], json.dumps(result))
            if error:
                self.assertEqual(result, {'error': error})
            return result
        finally:
            conn.close()

    def review(self, *args, fails=False):
        env = dict(os.environ, STEEL_COMMUNITY_DIR=str(self.directory), PYTHONDONTWRITEBYTECODE='1',
                   PYTHONUTF8='1')
        run = subprocess.run([sys.executable, server.__file__, 'review', *map(str, args)],
                             capture_output=True, encoding='utf-8', env=env, timeout=8)
        if fails:
            self.assertNotEqual(run.returncode, 0)
            return run.stderr.strip()
        self.assertEqual(run.returncode, 0, run.stderr)
        return json.loads(run.stdout)

    def test_review_visibility_and_privacy(self):
        self.assertEqual(self.request(BASE + '/health'), {'status': 'ok'})
        empty = {'items': [], 'page': 1, 'total': 0, 'pageSize': 12}
        self.assertEqual(self.request(), empty)
        self.assertEqual(self.request(data=POST, status=202), {'status': 'pending', 'id': 1})
        self.assertEqual(self.request(), empty)
        topic = THREADS + '/1'
        replies = topic + '/replies'
        self.request(topic, status=404, error='NOT_FOUND')
        self.request(replies, REPLY, 404, 'NOT_FOUND')
        self.assertEqual(self.review('list')[0]['contact'], POST['contact'])
        self.assertEqual(self.review('approve', 1), {'id': 1, 'status': 'approved'})
        self.assertEqual(self.review('list'), [])
        self.assertEqual(self.review('reject', 1, fails=True), 'NOT_PENDING')
        self.assertEqual(self.review('show', 1)['contact'], POST['contact'])
        self.assertEqual(self.request(THREADS + '?q=private')['total'], 0)
        shown = self.request(topic)
        self.assertEqual(set(shown['thread']), TOPIC)
        self.assertTrue(shown['thread']['createdAt'].endswith('Z'))
        self.assertEqual(shown['replies'], [])
        self.request(replies, {**REPLY, 'contact': POST['contact']}, 202)
        self.assertEqual(self.request(topic)['replies'], [])
        self.assertEqual(self.request()['items'][0]['replyCount'], 0)
        self.review('approve', 2)
        self.assertEqual(set(self.request(topic)['replies'][0]), PUBLIC)
        self.assertEqual(self.request(topic)['thread']['replyCount'], 1)
        self.assertEqual(self.request()['items'][0]['replyCount'], 1)
        self.request(THREADS + '/2/replies', REPLY, 404, 'NOT_FOUND')
        self.request(THREADS + '/2', status=404, error='NOT_FOUND')
        self.request(replies, REPLY, 202)
        self.review('reject', 3)
        self.assertEqual(self.review('show', 3, fails=True), 'NOT_FOUND')
        self.assertEqual(self.request(topic)['thread']['replyCount'], 1)
        self.request(data=POST, status=202)
        self.review('reject', 4)
        self.request(THREADS + '/4', status=404, error='NOT_FOUND')
        self.request(BASE + '/review/list', status=404, error='NOT_FOUND')
        self.request(BASE + '/review/approve/4', {}, 404, 'NOT_FOUND')

    def test_filters_pages_and_bound_queries(self):
        # Model-level setup of thirteen approved records and one pending record.
        with server.database(self.path) as db:
            for index in range(14):
                data = {**POST, 'title': "O'Connor 钢结构 " + str(index), 'category': server.CATEGORIES[index % 4]}
                record = server.submit(db, data, None)
                db.commit()
                if index != 13:
                    server.review(db, 'approve', str(record['id']))
                    db.commit()
        first = self.request(THREADS + '?category=&q=&page=1')
        second = self.request(THREADS + '?page=2')
        self.assertEqual(first['total'], 13)
        self.assertEqual(first['pageSize'], 12)
        self.assertEqual([t['id'] for t in first['items'] + second['items']], list(range(13, 0, -1)))
        self.assertEqual(self.request(THREADS + '?page=3')['items'], [])
        for term in ('钢结构', '华东', "o'connor", '小王', 'Warehouse A'):
            url = THREADS + '?' + urllib.parse.urlencode({'q': term, 'category': 'resource'})
            self.assertEqual(self.request(url)['total'], 4)
        for term in ("' OR 1=1 --", '%', '_', 'private@example.org'):
            self.assertEqual(self.request(THREADS + '?q=' + urllib.parse.quote(term))['total'], 0)
        for query in ('page=0', 'page=-1', 'page=1&page=2', 'category=new', 'q=%xx', 'q=%FF', 'x=y', 'q=' + 'a' * 101):
            self.request(THREADS + '?' + query, status=400, error='INVALID_QUERY')

    def test_public_search_pages(self):
        def read(path):
            with contextlib.closing(http.client.HTTPConnection(*self.app.server_address, timeout=4)) as conn:
                conn.request('GET', path)
                response = conn.getresponse()
                self.assertEqual(response.status, 200)
                body = response.read().decode('utf-8')
                self.assertNotIn(POST['contact'], body)
                return body
        page = '/community/thread/1'
        sitemap = '/community/sitemap.xml'
        self.request(data=POST, status=202)
        self.request(page, status=404, error='NOT_FOUND')
        self.assertNotIn(page, read(sitemap))
        self.review('approve', 1)
        self.assertIn(page, read(sitemap))
        self.assertIn('DiscussionForumPosting', read(page))
        self.request(THREADS + '/1/replies', {**REPLY, 'contact': POST['contact']}, 202)
        self.assertNotIn(REPLY['body'], read(page))
        self.review('approve', 2)
        self.assertIn(REPLY['body'], read(page))
        self.review('hide', 1)
        self.request(page, status=404, error='NOT_FOUND')
        self.assertNotIn(page, read(sitemap))
        self.assertEqual(self.review('reject', 1, fails=True), 'HAS_REPLIES')
        self.review('approve', 1)
        self.assertIn(REPLY['body'], read(page))

    def test_validation(self):
        for key, bad in [('title', 'abc'), ('title', 'a' * 121), ('body', '短句'), ('body', 'x' * 3001),
                         ('body', '<script>evil()</script>'), ('author', 'a'), ('author', 'a' * 61),
                         ('region', 'a' * 101), ('organization', 'a' * 101), ('contact', 'bad@'),
                         ('contact', 'test@example.org\nbad'), ('category', 'admin')]:
            self.request(data={**POST, key: bad}, status=400, error='INVALID_' + key.upper())
        for field, value in [('body', 'Email test@example.org'), ('title', 'Call +1 (555) 123-4567'),
                             ('author', '138 1234 5678'), ('organization', '微信: someone123'),
                             ('body', 'Please go to https://example.org'), ('region', 'ｔｅｓｔ＠test.org')]:
            self.request(data={**POST, field: value}, status=400, error='PUBLIC_CONTACT')
        for value in [False, 1, 'true', None]:
            self.request(data={**POST, 'consent': value}, status=400, error='CONSENT_REQUIRED')
        self.request(data={**POST, 'website': 'bot'}, status=403, error='FORBIDDEN')
        self.request(data={**POST, 'state': 'approved'}, status=400, error='INVALID_REQUEST')
        self.request(data=b'{' + b'x' * server.MAX_BYTES, status=413, error='TOO_LARGE')
        for invalid in [b'not json', b'{"consent":true,"consent":true}', b'[]', b'\xff']:
            self.request(data=invalid, status=400, error='INVALID_REQUEST')
        self.assertEqual(self.request(data=POST, status=202)['id'], 1)

    def test_proxy_rate_limit_and_logs(self):
        for header in [{'Origin': 'https://other.example.org'}, {'Origin': ''},
                       {'Origin': 'null'}, {'Host': 'other.example.org'}, {'X-Forwarded-Proto': 'http'},
                       {'Sec-Fetch-Site': 'cross-site'}]:
            self.request(data=POST, status=403, error='FORBIDDEN', headers=header)
        self.request(data=POST, status=400, error='INVALID_REQUEST', headers={'Content-Type': 'text/plain'})
        output = io.StringIO()
        with contextlib.redirect_stderr(output), contextlib.redirect_stdout(output):
            for i in range(5):
                self.request(data=POST, status=202, ip='192.0.2.' + str(i) + ', 198.51.100.44')
            self.request(data=POST, status=429, error='RATE_LIMITED', ip='198.51.100.44')
            self.request(data=POST, status=202, ip='198.51.100.45')
        self.assertEqual(output.getvalue(), '')
        self.assertNotIn(b'198.51.100.44', self.path.read_bytes())
        self.assertNotIn('198.51.100.44', repr(self.app.limits.buckets))


if __name__ == '__main__':
    unittest.main(verbosity=2)
