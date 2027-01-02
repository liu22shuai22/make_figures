import copy
import time
import unittest

import er_generator as er
from benchmarks.er_fixtures import spec
from er_aspect import compact_chain_nodes, frame_metrics


class ChainCompactTests(unittest.TestCase):
    def setUp(self):
        er.init_font(None)

    def tearDown(self):
        er.plt.close(er._fig0)
        er._fig0 = er._renderer = None

    def test_stretched_chain_shortens_without_conflict_or_semantic_change(self):
        model = er.normalize_spec(spec('长链收紧', 5, [(0, 1), (1, 2), (2, 3), (3, 4)]), report_isolated=False)
        model, base = er.layout_overview(model, parallel=False, time_limit=3)
        display = base.get('display_model', model)
        stretched = er._transform_overview(base, lambda p: (p[0] * 2.2, p[1] * 2.2))
        stretched['labels'] = er.layout_cardinality_labels(display, stretched, stretched['paths'])
        original = copy.deepcopy(stretched)
        fitted = compact_chain_nodes(display, stretched, time.monotonic() + 1)
        self.assertEqual(stretched, original)
        self.assertLess(frame_metrics(fitted, 1)[2], frame_metrics(stretched, 1)[2])
        self.assertTrue(er._clear_planar_geometry(fitted))
        self.assertEqual(er._cardinality_conflicts(fitted['boxes'], fitted['paths'], fitted['labels']), 0)
        self.assertEqual([b[2:] for b in fitted['boxes']], [b[2:] for b in stretched['boxes']])
        self.assertEqual(len(fitted['paths']), len(stretched['paths']))
        self.assertIs(compact_chain_nodes(display, stretched, 0), stretched)
