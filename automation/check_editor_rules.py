"""Run with python3 -B automation/check_editor_rules.py. All inputs are fixtures."""

from copy import deepcopy
import json
import unittest

from editor_rules import vetted


TODAY = '2026-12-17'
REGISTRY = {'Example Contractor': ['example.org']}
BASE = {
    'confidence': 'high', 'date': '2026-12-10',
    'evidence': 'This is a private evidence excerpt stored only by the review process.',
    'private': 'internal note',
}
STEEL = {
    **BASE, 'sourceName': 'Example Owner', 'url': 'https://owner.example.org/news/bridge',
    'projectId': 'sample-bridge', 'signalType': 'steel_erection',
    'owners': [{'id': 'owner', 'name': 'Example Owner', 'type': 'Owner', 'internal': 'internal note'}],
    'epcs': [],
    'en': {'headline': 'Bridge steel erection starts', 'project': 'Sample bridge',
           'company': 'Example Owner', 'location': 'Example City', 'country': 'Example Country',
           'region': 'Europe', 'sector': 'Transport', 'stage': 'Construction',
           'progress': 'The crew installed a beam.', 'impact': 'Bridge steel is on site.',
           'followUp': 'Who supplied the beam?', 'secret': 'internal note'},
    'zh': {'headline': '桥梁钢结构开始安装', 'project': '示例桥梁', 'company': 'Example Owner',
           'location': '示例城市', 'country': '示例国家', 'region': '欧洲', 'sector': '交通',
           'stage': '施工中', 'progress': '现场已安装一根钢梁。', 'impact': '桥梁钢构件已经到场。',
           'followUp': '钢梁由谁供应？'},
}
EPC = {
    **BASE, 'id': 'example-contract', 'url': 'https://news.example.org/news/contract',
    'company': 'Example Contractor', 'category': 'award', 'headline': 'Contract awarded',
    'summary': 'The contract covers design work.',
    'translations': {'zh': {'headline': '合同已授出', 'summary': '合同涵盖设计工作。',
                            'secret': 'internal note'}},
}


def check(steel=(), epc=(), prior=(), approved=None):
    if approved is None:
        approved = {r['url'] for r in [*steel, *epc] if isinstance(r, dict) and 'url' in r}
    return vetted({'steel': list(steel), 'epc': list(epc)}, TODAY, REGISTRY, prior, approved)


class EditorialRules(unittest.TestCase):
    def test_output(self):
        original = deepcopy((STEEL, EPC))
        brief, news = check([STEEL], [EPC])
        self.assertEqual((STEEL, EPC), original)
        self.assertEqual([s['kind'] for s in brief['sections']], ['steel'])
        item, = brief['sections'][0]['items']
        self.assertEqual(item['signalId'], TODAY + '-sample-bridge')
        self.assertEqual(item['entityRefs'], {'projects': ['sample-bridge'], 'owners': ['owner'], 'epcs': []})
        self.assertEqual(item['sources'][0]['date'], STEEL['date'])
        self.assertEqual(item['potentialPackages'], [])
        self.assertEqual(brief['summary'], STEEL['en']['progress'])
        self.assertEqual(brief['translations']['zh']['summary'], STEEL['zh']['progress'])
        self.assertEqual(set(news[0]), {'id', 'url', 'date', 'company', 'category', 'headline', 'summary', 'translations'})
        public = json.dumps([brief, news])
        for private in ('internal note', 'evidence', BASE['evidence']):
            self.assertNotIn(private, public)

    def test_common_guards(self):
        self.assertEqual(check([STEEL], [EPC], approved=set()), (None, []))
        for values in [
                {'date': '2026-12-09'}, {'date': '2026-12-18'}, {'date': '2026-02-30'},
                {'date': '20261214'}, {'confidence': 'medium'}, {'evidence': 'Not enough'},
                {'evidence': '中文' * 30}, {'evidence': []}, {'url': 'javascript:alert(1)'},
                {'url': 'http://example.org/article'}, {'url': 'https://localhost/a'},
                {'url': 'https://127.0.0.1/a'}, {'url': 'https://[::1]/a'},
                {'url': 'https://example.org:9999/a'}, {'url': 'https://me:pw@example.org/a'},
                {'url': 'https://example.org/%3Cscript%3E'}, {'url': 'https://example.org/'},
                {'url': 'https://example.org/n?url=https%3A%2F%2Fother.org'},
                {'url': 'https://example.org/a?access_token=private'}]:
            with self.subTest(values=values):
                self.assertEqual(check([STEEL | values], [EPC | values]), (None, []))

    def test_news_guards(self):
        for values in [
                {'id': '../bad'}, {'company': 'Unregistered'}, {'category': 'opinion'},
                {'url': 'https://notexample.org/company'}, {'url': 'https://example.org.other.org/news'},
                {'headline': '中文'}, {'headline': ' '}, {'summary': 'Email x@example.org'},
                {'summary': 'javascript:alert(1)'}, {'summary': '<img onerror="x">'},
                {'summary': BASE['evidence']}, {'summary': 'Phone +15551234567'},
                {'translations': {'zh': {'headline': '标题', 'summary': 'English only'}}}]:
            with self.subTest(values=values):
                self.assertEqual(check(epc=[EPC | values]), (None, []))
        self.assertEqual(len(check(epc=[EPC | {'url': 'https://example.org/a?id=42'}])[1]), 1)

    def test_steel_guards(self):
        owner = STEEL['owners'][0]
        bad = [None, {}, [], STEEL | {'owners': []}, STEEL | {'epcs': None},
               STEEL | {'epcs': [owner | {'id': 'A B'}]}, STEEL | {'owners': [owner, owner]},
               STEEL | {'owners': [owner | {'id': '__proto__'}]}, STEEL | {'projectId': '../id'},
               STEEL | {'en': STEEL['zh']}, STEEL | {'zh': STEEL['en']},
               STEEL | {'zh': STEEL['zh'] | {'impact': ''}},
               STEEL | {'en': STEEL['en'] | {'followUp': '&lt;script&gt;'}},
               STEEL | {'owners': [owner | {'id': 'unused'}], 'signalType': 'bad type'}]
        self.assertEqual(check(bad), (None, []))
        mixed, _ = check([*bad, STEEL])
        self.assertEqual(list(mixed['entities']['owners']), ['owner'])
        self.assertEqual(len(mixed['sections'][0]['items']), 1)

    def test_duplicates(self):
        prior = {'id': EPC['id'], 'url': EPC['url'], 'headline': EPC['headline'], 'date': TODAY}
        for values in [{'id': EPC['id']}, {'headline': ' CONTRACT   AWARDED '},
                       {'url': EPC['url'] + '/?utm_source=feed'}]:
            old = {**prior, 'id': 'another', 'headline': 'Other', 'url': 'https://example.org/n', **values}
            self.assertEqual(check(epc=[EPC], prior=[old]), (None, []))
        self.assertEqual(check([STEEL], prior=[prior | {'id': TODAY + '-sample-bridge'}]), (None, []))
        for duplicate in [EPC | {'url': STEEL['url']}, EPC | {'headline': STEEL['en']['headline']}]:
            self.assertEqual(check([STEEL], [duplicate])[1], [])
        self.assertEqual(len(check(epc=[EPC, EPC])[1]), 1)


if __name__ == '__main__':
    unittest.main()
