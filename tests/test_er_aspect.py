"""Ratio candidates checked with real geometry and real image exports."""
import time
import unittest
from io import BytesIO

from PIL import Image
import er_generator as er
from benchmarks.er_fixtures import spec
from er_aspect import fit_overview_ratio, frame_metrics, compact_branches, reinsert_nodes


class AspectTests(unittest.TestCase):
    def test_local_reinsertion_preserves_spec_and_checked_geometry(self):
        import copy
        model = er.normalize_spec(spec('局部重排', 5, [(0, 1), (1, 2), (1, 3), (3, 4)], 1), report_isolated=False)
        model, base = er.layout_overview(model, parallel=False, time_limit=3)
        stretched = er._transform_overview(base, lambda p: (p[0]*2, p[1]*2))
        stretched['labels'] = er.layout_cardinality_labels(model, stretched, stretched['paths'])
        original = copy.deepcopy(stretched)
        fitted = reinsert_nodes(model, stretched, None, time.monotonic()+1)
        self.assertEqual(stretched, original)
        self.assertTrue(er._clear_planar_geometry(fitted))
        self.assertEqual(er._cardinality_conflicts(fitted['boxes'], fitted['paths'], fitted['labels']), 0)
        self.assertEqual([b[2:] for b in fitted['boxes']], [b[2:] for b in stretched['boxes']])
        self.assertEqual(len(fitted['paths']), len(stretched['paths']))
        self.assertEqual([s[4:] for s in fitted['segs']], [s[4:] for s in stretched['segs']])
        self.assertLessEqual(frame_metrics(fitted, 1)[1], frame_metrics(stretched, 1)[1])
        self.assertLessEqual(frame_metrics(fitted, 1)[2], frame_metrics(stretched, 1)[2]+1e-6)
        self.assertIs(reinsert_nodes(model, stretched, None, 0), stretched)

    def setUp(self):
        er.init_font(None)

    def tearDown(self):
        er.plt.close(er._fig0)
        er._fig0 = er._renderer = None

    def test_branch_translation_keeps_topology_and_improves_stretched_scene(self):
        model = er.normalize_spec(spec('长分支', 4, [(0, 1), (1, 2), (2, 3)], 1), report_isolated=False)
        model, base = er.layout_overview(model, parallel=False, time_limit=3)
        stretched = er._transform_overview(base, lambda p: (p[0]*2, p[1]*2))
        stretched['labels'] = er.layout_cardinality_labels(model, stretched, stretched['paths'])
        self.assertTrue(er._clear_planar_geometry(stretched))
        for ratio in (None, 16/9, 4/3):
            fitted = compact_branches(model, stretched, ratio, time.monotonic()+.35)
            metric = 0 if ratio else 1
            self.assertLess(frame_metrics(fitted, ratio or 1)[metric], frame_metrics(stretched, ratio or 1)[metric])
            self.assertTrue(er._clear_planar_geometry(fitted))
            self.assertEqual(er._cardinality_conflicts(fitted['boxes'], fitted['paths'], fitted['labels']), 0)
            self.assertEqual([b[2:] for b in fitted['boxes']], [b[2:] for b in stretched['boxes']])
            self.assertEqual(len(fitted['paths']), len(stretched['paths']))
            self.assertLessEqual(sum(map(er._path_bends, fitted['paths'])), sum(map(er._path_bends, stretched['paths'])))
            self.assertLessEqual(frame_metrics(fitted, ratio or 1)[2], frame_metrics(stretched, ratio or 1)[2]+1e-6)
        self.assertIs(compact_branches(model, stretched, None, 0), stretched)

    def test_candidates_improve_frame_without_geometry_conflicts(self):
        improved = 0
        for count, edges, attrs in ((2, [(0, 1)], 2),
                                    (2, [(0, 1)] * 3, 0),
                                    (3, [(0, 1, 2)], 2),
                                    (1, [(0, 0)] * 2, 2)):
            model = er.normalize_spec(spec('比例回归', count, edges, attrs), report_isolated=False)
            _, base = er.layout_overview(model, parallel=False, time_limit=3)
            for ratio in (16/9, 4/3, 9/16):
                with self.subTest(edges=edges, ratio=ratio):
                    fitted = fit_overview_ratio(model, base, ratio, time.monotonic()+.35)
                    before, after = frame_metrics(base, ratio), frame_metrics(fitted, ratio)
                    self.assertLessEqual(after[0], before[0]+1e-6)
                    self.assertLessEqual(after[1], before[1]*1.1+1e-6)
                    self.assertLessEqual(after[2], before[2]*1.1+1e-6)
                    improved += after[0] < before[0]-1e-6
                    self.assertTrue(er._clear_planar_geometry(fitted))
                    self.assertEqual(er._cardinality_conflicts(fitted['boxes'], fitted['paths'], fitted['labels']), 0)
                    self.assertEqual([b[2:] for b in base['boxes']], [b[2:] for b in fitted['boxes']])
                    self.assertEqual(len(base['paths']), len(fitted['paths']))
                    self.assertLessEqual(sum(map(er._path_bends, fitted['paths'])), sum(map(er._path_bends, base['paths'])))
            self.assertIs(fit_overview_ratio(model, base, 16/9, 0), base)
        self.assertGreater(improved, 0)

    def test_real_render_ratio_and_manual_coordinates_preserved(self):
        raw = spec('真实导出', 2, [(0, 1)], 1)
        model = er.normalize_spec(raw, report_isolated=False)
        first = er.render_spec(model, only='er', parallel=False, canvas_ratio=(16, 9))[0]
        with Image.open(BytesIO(first['content'])) as picture:
            self.assertAlmostEqual(picture.width/picture.height, 16/9, delta=.003)
        layout = first['layout']
        points = [(e['x'], e['y']) for e in layout['entities']]
        relations = {i: (r['x'], r['y']) for i, r in enumerate(layout['relations'])}
        attributes = layout['attributePositions']
        outputs = [er.render_spec(er.normalize_spec(raw, report_isolated=False), only='er', parallel=False,
                                  image_format=fmt, canvas_ratio=(4, 3), positions=points,
                                  relation_positions=relations, attribute_positions=attributes)[0]
                   for fmt in ('png', 'svg')]
        for output in outputs:
            self.assertEqual(output['layout']['entities'], layout['entities'])
            self.assertEqual(output['layout']['relations'], layout['relations'])
            self.assertEqual(output['layout']['attributePositions'], attributes)
        with Image.open(BytesIO(outputs[0]['content'])) as picture:
            self.assertAlmostEqual(picture.width/picture.height, 4/3, delta=.003)
        self.assertIn(b'<svg', outputs[1]['content'])
