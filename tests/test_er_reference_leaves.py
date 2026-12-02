import copy
import time
import unittest
import er_generator as er
from er_aspect import compact_reference_leaves, frame_metrics
from benchmarks.er_fixtures import spec


class ReferenceLeafTests(unittest.TestCase):
    def setUp(self):
        er.init_font(None)

    def tearDown(self):
        er.plt.close(er._fig0)
        er._fig0 = er._renderer = None

    def test_reference_and_attributes_shorten_without_semantic_changes(self):
        model = er.normalize_spec(spec('引用验收', 2, [(0, 1)], 2), report_isolated=False)
        model.update(ent_w=[max(er.tw(e['name'])+.34, .62) for e in model['ents']],
                     attr_w=[[er.tw(a)+.26 for a in r['attrs']] for r in model['rels']], rel_w=[.7])
        display = er._reference_model(model, [(0, 0)])
        points = {('e', 0): (-2, -2), ('e', 1): (2, 0), ('e', 2): (-3, 0),
                  ('d', 0): (0, 0), ('a', 0, 0): (0, 3), ('a', 0, 1): (2, 3)}
        scene = er._planar_scene(display, points, er.overview_topology(display)[1])
        scene['labels'] = er.layout_cardinality_labels(display, scene, scene['paths'])
        self.assertTrue(er._clear_planar_geometry(scene))
        original = copy.deepcopy(scene)
        fitted = compact_reference_leaves(display, scene, time.monotonic()+1)
        self.assertEqual(scene, original)
        self.assertLess(frame_metrics(fitted, 1)[2], frame_metrics(scene, 1)[2])
        self.assertLessEqual(frame_metrics(fitted, 1)[1], frame_metrics(scene, 1)[1]+1e-6)
        self.assertTrue(er._clear_planar_geometry(fitted))
        self.assertEqual(er._cardinality_conflicts(fitted['boxes'], fitted['paths'], fitted['labels']), 0)
        self.assertEqual([b[2:] for b in fitted['boxes']], [b[2:] for b in scene['boxes']])
        self.assertEqual([s[4:] for s in fitted['segs']], [s[4:] for s in scene['segs']])
        self.assertEqual(len(fitted['paths']), len(scene['paths']))
        for old, new in zip(scene['boxes'], fitted['boxes']):
            if old[4] == 'd' or old[4] == 'e' and old[5] < 2:
                self.assertEqual(old, new)
        self.assertIs(compact_reference_leaves(display, scene, 0), scene)
        for ratio in (16/9, 4/3):
            fitted = compact_reference_leaves(display, scene, time.monotonic()+1, ratio)
            self.assertLessEqual(frame_metrics(fitted, ratio)[0], frame_metrics(scene, ratio)[0]+1e-6)
            self.assertTrue(er._clear_planar_geometry(fitted))
