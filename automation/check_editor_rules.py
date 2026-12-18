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
        self.assertEqual(brief['format'], 'industry-v1')
        self.assertNotEqual(brief['summary'], STEEL['en']['progress'])
        self.assertNotEqual(brief['translations']['zh']['summary'], STEEL['zh']['progress'])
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



def feature(topic, serial):
    return {
        **BASE, 'sourceName':'Example', 'topic':topic, 'id':f'update-{serial}',
        'url':f'https://news.example.org/item/{serial}',
        'en':{'headline':f'Fabrication news {serial}', 'progress':'Plate processing entered the pilot phase.',
              'followUp':'Check the test report.', 'internal':'internal note'},
        'zh':{'headline':f'钢结构新闻 {serial}', 'progress':'中板加工进入试验阶段。', 'followUp':'核对试验报告。'}
    }


class IndustryRules(unittest.TestCase):
    def run_items(self, items, prior=(), steel=(), epc=()):
        inputs = {'steel':list(steel), 'industry':items, 'epc':list(epc)}
        return vetted(inputs, TODAY, REGISTRY, prior, {r['url'] for r in [*items,*steel,*epc]})

    def test_selection(self):
        topics=['fabrication']*4+['market','standards','coatings','infrastructure','customers','trends','logistics']
        rows=[feature(topic,i) for i,topic in enumerate(topics)]
        brief,news=self.run_items(rows,epc=[EPC|{'url':rows[1]['url']}])
        self.assertEqual(news,[])
        self.assertEqual(brief['entities'],{'epcs':{},'owners':{}})
        self.assertNotIn('internal note',json.dumps(brief))
        self.assertNotIn('evidence',json.dumps(brief))
        self.assertEqual(len(brief['sections']),1)
        items=brief['sections'][0]['items']
        self.assertEqual(len(items),8)
        self.assertEqual(len({r['topic'] for r in items}),8)
        self.assertEqual(items[0]['topic'],'fabrication')
        combined,_=self.run_items(rows,steel=[STEEL])
        self.assertEqual([len(s['items']) for s in combined['sections']],[7,1])
        self.assertEqual(combined['sections'][1]['items'][0]['entityRefs']['projects'],['sample-bridge'])

    def test_dated_sources(self):
        record=feature('standards',1)|{'date':'2026-12-01','evidence':'本标准于今年五月正式发布，自十二月一日起正式实施，替代以前的版本。'}
        self.assertIsNotNone(self.run_items([record])[0])
        for change in [{'topic':'customers'},{'topic':'unknown'},{'date':'2026-12-18'},
                       {'date':'2026-11-01'},{'confidence':'low'},{'url':'https://example.org/token?key=123'}]:
            self.assertEqual(self.run_items([record|change]),(None,[]))
        stock=feature('market',2)|{'url':'https://www.steel.org/industry-data/'}
        old=dict(id='old',headline='Previous week',url=stock['url'],date=stock['date'])
        self.assertEqual(self.run_items([stock],[old]),(None,[]))
        self.assertIsNotNone(self.run_items([stock],[old|{'date':'2026-12-03'}])[0])
        self.assertEqual(self.run_items([stock],[old|{'date':'2026-12-03','zh':stock['zh']['headline']}]),(None,[]))

    def test_metrics_and_dates(self):
        market=feature('market',8)
        for language,label in [('en','Plate'),('zh','中板')]:
            market[language].update(period='2026-12',metrics=[dict(label=label,value='3300',change='+5')])
        brief,_=self.run_items([market])
        self.assertEqual(brief['sections'][0]['items'][0]['metrics'][0]['value'],'3300')
        mismatch=deepcopy(market)
        mismatch['zh']['metrics'][0]['change']='-5'
        self.assertEqual(self.run_items([mismatch]),(None,[]))
        mismatch['zh']['metrics'][0]['change']='＋５'
        self.assertIsNotNone(self.run_items([mismatch])[0])
        mismatch['en']['metrics'][0]['change']='5'
        mismatch['zh']['metrics'][0]['change']='－5'
        self.assertEqual(self.run_items([mismatch]),(None,[]))
        market.update(nextDate='2026-12-20')
        self.assertEqual(self.run_items([market]),(None,[]))
        market['en']['nextLabel']='Results'
        market['zh']['nextLabel']='结果'
        self.assertIsNotNone(self.run_items([market])[0])
        market['nextDate']='2026-12-16'
        self.assertEqual(self.run_items([market]),(None,[]))

    def test_compact_chinese_evidence(self):
        note = '结构用钢管焊接工艺规程及相关产品制造技术要求'
        record = feature('standards',1) | {'evidence':note}
        self.assertIsNotNone(self.run_items([record])[0])
        for inadequate in [note[:19], '钢结构'*8, '短句abc1234567890123456789']:
            self.assertIsNone(self.run_items([record|{'evidence':inadequate}])[0])
        self.assertEqual(vetted({'industry':[record]},TODAY,REGISTRY,[],set()),(None,[]))


if __name__ == '__main__':
    unittest.main()
