#!/usr/bin/env python3
"""Moderated bilingual community. Run behind a reverse proxy on the same host."""
import argparse
import contextlib
import datetime as dt
import hashlib
import hmac
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time
import unicodedata
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

ROOT = '/api/community'
THREADS = ROOT + '/threads'
CATEGORIES = ('resource', 'service', 'question', 'demand')
PAGE_SIZE = 12
MAX_BYTES = 49152
DEFAULT_ORIGINS = 'https://steelstructure.ai,https://www.steelstructure.ai'
ID_PATTERN = r'([1-9][0-9]{0,17})'
EMAIL = re.compile(r"[A-Za-z0-9_+.!#$%&'*=?^`{|}~-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}")
PUBLIC_CONTACT = re.compile(
    r'@|\[at\]|\(at\)|https?://|www\.|(?:\+?\d[\s().-]*){7,}|'
    r'(?:微信|电话|手机号|wechat|whatsapp|qq)\s*[:：]?\s*[a-z\d_-]{4,}', re.I
)
PUBLIC_CORE = 'id, body, author, organization, region, created_at AS createdAt'
PUBLIC_THREAD = PUBLIC_CORE + ''', title, category,
    (SELECT count(*) FROM posts r WHERE r.parent=t.id AND r.state='approved') AS replyCount'''
SCHEMA = """
CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parent INTEGER REFERENCES posts(id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved')),
    category TEXT CHECK(category IN ('resource','service','question','demand')),
    title TEXT,
    body TEXT NOT NULL,
    author TEXT NOT NULL,
    organization TEXT NOT NULL,
    region TEXT NOT NULL,
    contact TEXT NOT NULL,
    created_at TEXT NOT NULL,
    approved_at TEXT,
    CHECK ((parent IS NULL AND category IS NOT NULL AND title IS NOT NULL)
        OR (parent IS NOT NULL AND category IS NULL AND title IS NULL))
);
CREATE INDEX IF NOT EXISTS public_posts ON posts(state,parent,id);
CREATE INDEX IF NOT EXISTS public_category ON posts(state,parent,category,id);
"""


class Problem(Exception):
    def __init__(self, code, status=400):
        self.code = code
        self.status = status


def database_path():
    directory = Path(os.environ.get('STEEL_COMMUNITY_DIR', '/var/lib/steel-community')).resolve()
    # Do not initialize the private store in a public static site tree.
    if any((p / 'index.html').is_file() for p in (directory, *directory.parents)):
        raise SystemExit('Choose a private data directory outside the web root.')
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    return directory / 'community.sqlite3'


@contextlib.contextmanager
def database(path):
    with contextlib.closing(sqlite3.connect(path, timeout=5)) as db:
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA secure_delete=ON')
        with db:
            yield db


def initialize(path):
    with database(path) as db:
        db.executescript(SCHEMA)


def timestamp():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def normalized(value):
    return unicodedata.normalize('NFKC', value)


def field(payload, key, minimum=0, maximum=100):
    value = payload.get(key, '')
    error = 'INVALID_' + key.upper()
    if not isinstance(value, str):
        raise Problem(error)
    value = value.replace('\r\n', '\n').strip()
    if not minimum <= len(value) <= maximum:
        raise Problem(error)
    if any(unicodedata.category(ch) in ('Cc', 'Cf', 'Cs') and
           not (key == 'body' and ch == '\n') for ch in value):
        raise Problem(error)
    if re.search(r'<\s*(?:/?[a-zA-Z]|[!?])[^>]*>', normalized(value)):
        raise Problem(error)
    return value


def validate(payload, parent):
    allowed = {'author', 'body', 'organization', 'region', 'contact', 'consent', 'website'}
    if parent is None:
        allowed.update({'category', 'title'})
    if not isinstance(payload, dict) or set(payload) - allowed:
        raise Problem('INVALID_REQUEST')
    if payload.get('website', '') != '':
        raise Problem('FORBIDDEN', 403)
    if payload.get('consent') is not True:
        raise Problem('CONSENT_REQUIRED')
    values = {
        'author': field(payload, 'author', 2, 60),
        'body': field(payload, 'body', 10, 3000),
        'organization': field(payload, 'organization'),
        'region': field(payload, 'region')
    }
    if parent is None:
        if payload.get('category') not in CATEGORIES:
            raise Problem('INVALID_CATEGORY')
        values['title'] = field(payload, 'title', 4, 120)
    for text in values.values():
        # Keep ordinary ISO dates in project discussions.
        public = re.sub(r'(?<!\d)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)', ' DATE ', normalized(text))
        if PUBLIC_CONTACT.search(public):
            raise Problem('PUBLIC_CONTACT')
    email = field(payload, 'contact', maximum=254)
    if email and (not EMAIL.fullmatch(email) or '..' in email or email.startswith('.') or '.@' in email):
        raise Problem('INVALID_CONTACT')
    values.update(contact=email, category=payload.get('category'), parent=parent, created_at=timestamp())
    values.setdefault('title', None)
    return values


def submit(db, payload, parent):
    values = validate(payload, parent)
    db.execute('BEGIN IMMEDIATE')
    if parent is not None and not db.execute(
        "SELECT id FROM posts WHERE parent IS NULL AND state='approved' AND id=?", (parent,)
    ).fetchone():
        raise Problem('NOT_FOUND', 404)
    cur = db.execute('''INSERT INTO posts
        (parent,title,category,body,author,organization,region,contact,created_at)
        VALUES(:parent,:title,:category,:body,:author,:organization,:region,:contact,:created_at)''', values)
    return {'status': 'pending', 'id': cur.lastrowid}


def parse_filters(raw):
    if len(raw) > 2048 or re.search(r'%(?![a-fA-F0-9]{2})', raw):
        raise Problem('INVALID_QUERY')
    try:
        query = parse_qs(raw, keep_blank_values=True, strict_parsing=True, max_num_fields=3, errors='strict')
    except ValueError:
        raise Problem('INVALID_QUERY') from None
    if set(query) - {'page', 'category', 'q'} or any(len(values) != 1 for values in query.values()):
        raise Problem('INVALID_QUERY')
    category = query.get('category', [''])[0]
    search = query.get('q', [''])[0].strip()
    page = query.get('page', ['1'])[0]
    if (category and category not in CATEGORIES) or len(search) > 100 or any(ord(c) < 32 for c in search):
        raise Problem('INVALID_QUERY')
    if not re.fullmatch(r'[1-9][0-9]{0,11}', page):
        raise Problem('INVALID_QUERY')
    return category, search, int(page)


def listing(db, raw):
    category, search, page = parse_filters(raw)
    where = " FROM posts t WHERE t.parent IS NULL AND t.state='approved'"
    args = []
    if category:
        where += ' AND t.category=?'
        args.append(category)
    if search:
        # Literal substring matching, including punctuation and SQL wildcard characters.
        where += " AND instr(lower(t.title||' '||t.body||' '||t.author||' '||t.organization||' '||t.region),lower(?))>0"
        args.append(search)
    db.execute('BEGIN')
    total = db.execute('SELECT COUNT(*)' + where, args).fetchone()[0]
    rows = db.execute('SELECT ' + PUBLIC_THREAD + where + ' ORDER BY t.id DESC LIMIT ? OFFSET ?',
                      (*args, PAGE_SIZE, (page - 1) * PAGE_SIZE))
    return {'items': [dict(row) for row in rows], 'page': page, 'total': total, 'pageSize': PAGE_SIZE}


def detail(db, post_id):
    db.execute('BEGIN')
    thread = db.execute('SELECT ' + PUBLIC_THREAD +
                        " FROM posts t WHERE t.parent IS NULL AND t.state='approved' AND t.id=?", (post_id,)).fetchone()
    if thread is None:
        raise Problem('NOT_FOUND', 404)
    replies = db.execute('SELECT ' + PUBLIC_CORE +
                         " FROM posts WHERE parent=? AND state='approved' ORDER BY id", (post_id,))
    return {'thread': dict(thread), 'replies': [dict(row) for row in replies]}


def review(db, action, post_id):
    if action == 'list':
        if post_id is not None:
            raise Problem('INVALID_REQUEST')
        return [dict(row) for row in db.execute("SELECT * FROM posts WHERE state='pending' ORDER BY id")]
    if not post_id or not re.fullmatch(ID_PATTERN, post_id):
        raise Problem('INVALID_REQUEST')
    db.execute('BEGIN IMMEDIATE')
    row = db.execute('SELECT * FROM posts WHERE id=?', (post_id,)).fetchone()
    if not row:
        raise Problem('NOT_FOUND', 404)
    if action == 'show':
        return dict(row)
    if action == 'hide':
        if row['state'] != 'approved':
            raise Problem('NOT_APPROVED', 409)
        db.execute("UPDATE posts SET state='pending', approved_at=NULL WHERE id=?", (post_id,))
        return {'id': row['id'], 'status': 'pending'}
    if row['state'] != 'pending':
        raise Problem('NOT_PENDING', 409)
    if action == 'approve':
        db.execute("UPDATE posts SET state='approved', approved_at=? WHERE id=?", (timestamp(), post_id))
        return {'id': row['id'], 'status': 'approved'}
    if action == 'reject':
        if db.execute('SELECT 1 FROM posts WHERE parent=? LIMIT 1', (post_id,)).fetchone():
            raise Problem('HAS_REPLIES', 409)
        db.execute('DELETE FROM posts WHERE id=?', (post_id,))
        return {'id': row['id'], 'status': 'rejected'}
    raise Problem('INVALID_REQUEST')


class Limits:
    """Only a keyed digest is held in a bounded, process-local rolling window."""
    def __init__(self):
        self.lock = threading.Lock()
        self.key = secrets.token_bytes(32)
        self.buckets = OrderedDict()

    def check(self, source):
        try:
            address = ipaddress.ip_address(source)
        except ValueError:
            raise Problem('FORBIDDEN', 403) from None
        identity = address.packed[:8] if address.version == 6 else address.packed
        digest = hmac.digest(self.key, identity, hashlib.sha256)
        with self.lock:
            now = time.monotonic()
            recent = [t for t in self.buckets.pop(digest, []) if t > now - 600]
            if len(self.buckets) >= 10000:
                self.buckets.popitem(last=False)
            self.buckets[digest] = recent
            if len(recent) >= 5:
                raise Problem('RATE_LIMITED', 429)
            recent.append(now)


def unique_object(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise Problem('INVALID_REQUEST')
    return data


class Handler(BaseHTTPRequestHandler):
    server_version = 'Community'
    sys_version = ''

    def log_message(self, *args):
        pass

    def reply(self, status, result):
        body = json.dumps(result, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
        if status == 429:
            self.send_header('Retry-After', '600')
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def send_error(self, code, message=None, explain=None):
        self.reply(code, {'error': 'INVALID_REQUEST'})

    def read_payload(self):
        origin = self.headers.get('Origin', '')
        if (origin not in self.server.origins or len(self.headers.get_all('Origin', [])) != 1
                or len(self.headers.get_all('Host', [])) != 1
                or self.headers.get('Host', '').lower() != urlsplit(origin).netloc.lower()
                or self.headers.get('X-Forwarded-Proto', urlsplit(origin).scheme) != urlsplit(origin).scheme
                or self.headers.get('Sec-Fetch-Site', 'same-origin') != 'same-origin'):
            raise Problem('FORBIDDEN', 403)
        # Local Caddy sets the final hop. Never trust the first forwarded entry.
        forwarded = self.headers.get('X-Forwarded-For', self.client_address[0])
        self.server.limits.check(forwarded.rsplit(',', 1)[-1].strip())
        length = self.headers.get('Content-Length', '')
        if (self.headers.get_content_type() != 'application/json' or self.headers.get('Transfer-Encoding')
                or len(self.headers.get_all('Content-Length', [])) != 1 or not re.fullmatch(r'[0-9]{1,10}', length)):
            raise Problem('INVALID_REQUEST')
        if int(length) > MAX_BYTES:
            raise Problem('TOO_LARGE', 413)
        try:
            return json.loads(self.rfile.read(int(length)).decode('utf-8'), object_pairs_hook=unique_object)
        except (ValueError, RecursionError, TimeoutError):
            raise Problem('INVALID_REQUEST') from None

    def dispatch(self):
        url = urlsplit(self.path)
        if url.netloc or url.scheme or url.fragment:
            raise Problem('INVALID_REQUEST')
        with database(self.server.db_path) as db:
            if self.command == 'GET':
                if url.path == ROOT + '/health':
                    db.execute('SELECT id FROM posts LIMIT 1')
                    return 200, {'status': 'ok'}
                if url.path == THREADS:
                    return 200, listing(db, url.query)
                match = re.fullmatch(THREADS + '/' + ID_PATTERN, url.path)
                if match and not url.query:
                    return 200, detail(db, int(match.group(1)))
            elif self.command == 'POST' and not url.query:
                match = re.fullmatch(THREADS + '/' + ID_PATTERN + '/replies', url.path)
                if url.path == THREADS or match:
                    return 202, submit(db, self.read_payload(), int(match.group(1)) if match else None)
        raise Problem('NOT_FOUND', 404)

    def do_GET(self):
        try:
            if self.command == 'GET' and (self.path == '/community/sitemap.xml' or self.path.startswith('/community/thread/')):
                from discover import serve_public
                return serve_public(self)
            status, result = self.dispatch()
        except Problem as err:
            status, result = err.status, {'error': err.code}
        except ValueError:
            status, result = 400, {'error': 'INVALID_REQUEST'}
        except Exception:
            status, result = 500, {'error': 'SERVER_ERROR'}
        self.reply(status, result)

    do_POST = do_GET


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, path, port, origins):
        self.db_path = path
        self.origins = {origin.strip().rstrip('/') for origin in origins.split(',') if origin.strip()}
        if not self.origins or any(urlsplit(o).scheme not in ('https', 'http') or not urlsplit(o).netloc
                                   or urlsplit(o).path for o in self.origins):
            raise SystemExit('Invalid STEEL_COMMUNITY_ORIGINS')
        self.limits = Limits()
        super().__init__(('127.0.0.1', port), Handler)

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(12)
        return connection, address

    def handle_error(self, request, client_address):
        # Suppress default tracebacks containing client addresses or submitted values.
        pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', nargs='?', choices=('serve', 'review'), default='serve')
    parser.add_argument('action', nargs='?', choices=('list', 'show', 'approve', 'hide', 'reject'))
    parser.add_argument('id', nargs='?')
    args = parser.parse_args()
    os.umask(0o077)
    path = database_path()
    initialize(path)
    if args.mode == 'review':
        if not args.action:
            parser.error('review needs an action')
        try:
            with database(path) as db:
                result = review(db, args.action, args.id)
            print(json.dumps(result, ensure_ascii=False, indent=2))
        except Problem as exc:
            raise SystemExit(exc.code) from None
    else:
        port = int(os.environ.get('STEEL_COMMUNITY_PORT', '18491'))
        with Server(path, port, os.environ.get('STEEL_COMMUNITY_ORIGINS', DEFAULT_ORIGINS)) as server:
            server.serve_forever()


if __name__ == '__main__':
    main()
