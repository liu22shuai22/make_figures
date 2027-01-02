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

    def test_long_reference_chain_folds_instead_of_staying_a_strip(self):
        import json
        from pathlib import Path
        raw = json.loads(Path('benchmarks/unseen/new-20-911.json').read_text(encoding='utf-8'))
        model = er.normalize_spec(raw)
        model, scene = er.layout_overview(model, parallel=False, render_deadline=time.monotonic() + 20)
        x0, x1, y0, y1 = er._diagram_extents(scene['boxes'], scene['paths'], scene['labels'], 0.08)
        width, height = x1 - x0, y1 - y0
        canvas_w, canvas_h, _ = er._canvas_dimensions(width, height, 'png', (4, 3))
        self.assertLess(canvas_w, 24)
        self.assertLess(canvas_w * canvas_h, 30 * 22.5 * 0.7)
        self.assertGreater(height, 8)
        quality = scene['quality']
        self.assertFalse(any(quality[key] for key in ('overlaps', 'boxHits', 'lineConflicts', 'labelConflicts')))
        display = scene.get('display_model', model)
        self.assertEqual(sum('reference_to' in entity for entity in display['ents']), 12)


if __name__ == '__main__':
    unittest.main()
