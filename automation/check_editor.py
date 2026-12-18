"""Offline tests for the cloud editor. Run python3 -B automation/check_editor.py."""
import io
import json
import os
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import editor
from check_editor_rules import EPC, REGISTRY, STEEL, TODAY, feature


def desk(*rows):
    return ({'industry': list(rows)}, set())


def review(*rows, opened=None):
    links = [row['url'] for row in rows]
    return ({'approved': links}, {editor.canon(u) for u in (links if opened is None else opened)})


class CloudEditor(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.site = Path(directory.name)
        (self.site / 'briefs').mkdir()
        (self.site / 'briefs/index.json').write_text('[]', encoding='utf8')
        (self.site / 'announcements.json').write_text('{"items":[]}', encoding='utf8')
        self.project = ({'steel': [STEEL], 'epc': [EPC]}, set())

    def simulate(self, steps, evening=False):
        logs = io.StringIO()
        with patch.dict(os.environ, {'CREDENTIALS_DIRECTORY': str(self.site)}), \
                patch.object(editor, 'call', side_effect=steps) as call, redirect_stdout(logs):
            payload, approved = editor.request(TODAY, REGISTRY, not evening, self.site, evening)
            self.assertEqual(call.call_count, len(steps))
        self.stats = json.loads(logs.getvalue().splitlines()[-1])
        self.assertEqual(set(approved), {row['url'] for group in payload.values() for row in group})
        return payload

    def test_fill_short_issue_then_stop(self):
        a, b, c, d, e = [feature(t, i) for i, t in enumerate(
            ('fabrication', 'market', 'standards', 'infrastructure', 'customers'))]
        self.simulate([
            desk(a), review(a), desk(b), review(b), desk(c), review(c),
            desk(a, d), review(d), self.project, review(STEEL, EPC), desk(e), review(e)
        ])
        self.assertEqual(self.stats, {'daily': 6, 'epc': 1, 'failedDesks': []})

    def test_partial_review_and_failed_search(self):
        a, b = feature('fabrication', 1), feature('fabrication', 2)
        payload = self.simulate([
            desk(a, b), review(a, b, opened=[a['url']]), RuntimeError('market offline'),
            desk(), desk(), self.project, review(STEEL, EPC), desk(), desk(), desk(), RuntimeError('offline')
        ])
        self.assertEqual(payload['industry'], [a])
        self.assertEqual(self.stats, {'daily': 2, 'epc': 1, 'failedDesks': ['market']})

    def test_count_after_quality_filters(self):
        rows = [feature('fabrication', i) for i in range(4)]
        record = feature('market', 5)
        self.simulate([
            desk(*rows), review(*rows), desk(record), review(record), desk(),
            desk(), self.project, review(STEEL, EPC), desk(), desk(), desk()
        ])
        self.assertEqual(self.stats['daily'], 5)

    def test_epc_success_does_not_mask_morning_failure(self):
        a = feature('fabrication', 1)
        self.simulate([RuntimeError('outage'), desk(), desk(), desk(),
                       ({'steel': [], 'epc': [EPC]}, set()), review(EPC),
                       desk(), desk(), desk(), desk(a), review(a)])
        self.assertEqual(self.stats, {'daily': 1, 'epc': 1, 'failedDesks': []})

    def test_repaired_candidate_after_missing_field(self):
        a = feature('fabrication', 1)
        payload = self.simulate([desk(a | {'sourceName': ''}), desk(), desk(), desk(),
                                 self.project, review(STEEL, EPC), desk(), desk(), desk(a), review(a)])
        self.assertEqual(payload['industry'], [a])

    def test_search_customers_even_if_other_beats_already_full(self):
        steps = []
        for i, topic in enumerate(('fabrication', 'market', 'standards', 'customers')):
            rows = [feature(topic, i*2 + j) for j in range(2)]
            steps.extend([desk(*rows), review(*rows)])
        self.simulate(steps + [self.project, review(STEEL, EPC)])
        self.assertEqual(self.stats['daily'], 8)

    def test_evening_never_selects_daily_items(self):
        payload = self.simulate([self.project, review(EPC)], evening=True)
        self.assertEqual(payload, {'steel': [], 'industry': [], 'epc': [EPC]})

    def test_reject_unopened_source(self):
        with self.assertRaisesRegex(RuntimeError, 'No usable results'):
            self.simulate([self.project, review(EPC, opened=[])], evening=True)


if __name__ == '__main__':
    unittest.main()
