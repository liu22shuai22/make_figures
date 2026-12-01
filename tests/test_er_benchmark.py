import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
import api
import auth
import request_limits
from benchmarks.er_fixtures import fixtures
from benchmark_er import summarize, compare
from layout_quality import layout_quality
import er_generator as er


class ErBenchmarkTests(unittest.TestCase):
    def test_usecase_render_rejects_remaining_conflicts_with_quality(self):
        import usecase_generator as uc
        model = uc.normalize_usecase_spec({'actors': ['读者'], 'useCases': ['借书'],
                                           'links': [{'actor': '读者', 'useCase': '借书'}]})
        # A unit-level final-scene injection tests the guard, not a fake web/model service.
        scene = {'useCaseQuality': {'overlaps': 0, 'boxHits': 1, 'lineConflicts': 0, 'labelConflicts': 0}}
        with patch.object(uc, 'layout_usecase', return_value=scene):
            with self.assertRaises(er.SpecError) as caught:
                uc.render_usecase_spec(model, image_format='svg')
        self.assertEqual(caught.exception.layout_quality['boxHits'], 1)

    def test_stage2_budgets_are_shared_and_bounded(self):
        from layout_budget import er_layout_budget
        from benchmarks.er_fixtures import spec
        examples = [(spec('small', 2, [(0, 1)], 10), 3, 20),
                    (spec('medium', 10, [(i, i+1) for i in range(9)]), 4, 20),
                    (spec('large', 20, [(0, i) for i in range(1, 20)]), 7, 32),
                    (spec('dense', 24, [(0, i) for i in range(1, 24)], 8), 10, 38)]
        for raw, search, total in examples:
            budget = er_layout_budget(er.normalize_spec(raw, report_isolated=False))
            self.assertEqual(budget['time_limit'], search)
            self.assertEqual(budget['layout_budget'], total)
            self.assertFalse(budget['parallel'])
            self.assertLess(total + 10, api.RENDER_WORKER_TIMEOUT)

    def test_fixtures_are_valid_unique_and_cover_motifs(self):
        entries = list(fixtures())
        self.assertEqual(len(entries), len({name for _, name, _ in entries}))
        for group, name, raw in entries:
            with self.subTest(name=name):
                model = er.normalize_spec(raw, report_isolated=False)
                api.validate_web_spec(model)
        for motif in ('self-loop', 'binary-1', 'binary-parallel', 'n-ary', 'star-entity', 'chain', 'attr-heavy-rel'):
            self.assertIn('motif-' + motif, {g for g, _, _ in entries})

    def test_unknown_quality_is_not_zero_or_clean(self):
        self.assertIsNone(layout_quality()['overlaps'])
        raw = {'overlaps': 0, 'boxHits': 2, 'lineConflicts': 1, 'labelConflicts': 0}
        self.assertEqual(json.loads(json.dumps(layout_quality(raw)))['hits'], 2)
        rows = [{'seconds': 1, 'quality': layout_quality()},
                {'seconds': 2, 'quality': layout_quality(), 'error': 'failed', 'errorType': 'SpecError'},
                {'seconds': 3, 'quality': layout_quality({'overlaps': 0, 'boxHits': 0, 'lineConflicts': 0, 'labelConflicts': 0})}]
        summary = summarize(rows)
        self.assertEqual(summary['zeroConflicts'], 1)
        self.assertEqual(summary['specErrors'], 1)
        self.assertEqual(summary['zeroConflictRate'], .3333)

    def test_incompatible_baseline_rejected(self):
        with self.assertRaises(ValueError):
            compare({'fixtureDigest': 'old'}, {'fixtureDigest': 'new'})

    def test_render_quality_success_and_failure_real_workers(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(auth, 'DB_PATH', root / 'auth.db'), patch.object(request_limits, 'DB_PATH', root / 'limits.db'):
                auth._init_table()
                headers = {'Authorization': 'Bearer ' + auth.open_session('benchmark-check')}
                with TestClient(api.app) as client:
                    er_spec = json.loads(Path('examples/course-selection.json').read_text(encoding='utf-8'))
                    uc_spec = json.loads(Path('examples/library-usecase.json').read_text(encoding='utf-8'))
                    for route, spec in (('/api/render', er_spec), ('/api/render-usecase', uc_spec)):
                        response = client.post(route + '?format=svg', headers=headers, json=spec)
                        self.assertEqual(response.status_code, 200, response.text[:200])
                        quality = response.json()['layoutQuality']
                        self.assertTrue(all(quality[k] == 0 for k in ('overlaps', 'hits', 'crossings')))
                        invalid = client.post(route + '?format=svg', headers=headers, json={})
                        self.assertEqual(invalid.status_code, 422)
                        self.assertIn('detail', invalid.json())
                        self.assertIsNone(invalid.json()['layoutQuality']['overlaps'])
