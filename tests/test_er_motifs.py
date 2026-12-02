"""Real geometry checks, with no model or HTTP stubs."""
import copy
import unittest
from unittest.mock import patch
import er_generator as er
from benchmarks.er_fixtures import fixtures, spec
from er_motifs import detect_motifs, apply_motif_layout, choose_motif_scene


class MotifTests(unittest.TestCase):
    def setUp(self):
        er.init_font(None)

    def tearDown(self):
        er.plt.close(er._fig0)
        er._fig0 = er._renderer = None

    def model(self, raw):
        model = er.normalize_spec(raw, report_isolated=False)
        model['ent_w'] = [max(er.tw(e['name']) + .34, .62) for e in model['ents']]
        model['attr_w'] = [[er.tw(a) + .26 for a in r['attrs']] for r in model['rels']]
        return model

    def test_detect_all_four_families_without_mutation(self):
        covered = set()
        for group, name, raw in fixtures():
            model = self.model(raw)
            old = copy.deepcopy(model)
            matches = detect_motifs(model)
            for match in matches:
                covered.add(match.motif_id)
                points = apply_motif_layout(model, match)
                self.assertIsNotNone(points, name)
                self.assertTrue(all(('e', i) in points for i in match.entities))
            self.assertEqual(model, old)
        self.assertEqual(covered, {'binary-1', 'binary-parallel', 'self-loop', 'n-ary'})

    def test_unknown_topology_falls_back(self):
        model = self.model(spec('chain', 4, [(0, 1), (1, 2), (2, 3)]))
        self.assertEqual(detect_motifs(model), [])
        self.assertIsNone(choose_motif_scene(model, er.overview_topology(model)[1]))

    def test_unseen_names_and_cards_keep_geometry_valid(self):
        accepted = set()
        for count, edges in ((2, [(0, 1)]), (2, [(0, 1)] * 3),
                             (3, [(0, 1, 2)]), (1, [(0, 0)])):
            raw = spec('独立验证', count, edges)
            for i, entity in enumerate(raw['entities']):
                old = entity['name']
                entity['name'] = ('合同归档责任人', '异地档案库', '审查任务')[i]
                for relation in raw['relations']:
                    relation['entities'] = [entity['name'] if e == old else e for e in relation['entities']]
                    relation['card'] = ['1'] + ['n'] * (len(relation['entities']) - 1)
            model = self.model(raw)
            scene = choose_motif_scene(model, er.overview_topology(model)[1])
            if scene is not None:
                accepted.add(scene['motif'])
                self.assertEqual(er.overview_quality(scene, scene['paths'])[:3], (0, 0, 0))
                self.assertEqual(er._cardinality_conflicts(scene['boxes'], scene['paths'], scene['labels']), 0)
        self.assertEqual(accepted, {'binary-1', 'binary-parallel', 'self-loop', 'n-ary'})

    def test_narrow_page_rejects_proposal(self):
        model = self.model(spec('binary', 2, [(0, 1)]))
        self.assertIsNone(choose_motif_scene(model, er.overview_topology(model)[1], .1))

    def test_more_than_four_self_loops_use_general_search(self):
        model = self.model(spec('self', 1, [(0, 0)] * 5))
        self.assertIsNone(apply_motif_layout(model, detect_motifs(model)[0]))

    def test_dense_self_fan_has_checked_zero_bend_candidate(self):
        from benchmarks.er_generalization_fixtures import fixtures as heldout
        raw = next(raw for _, name, raw in heldout() if name == 'self-v3')
        model = self.model(raw)
        candidate = choose_motif_scene(model, er.overview_topology(model)[1])
        self.assertIsNotNone(candidate)
        self.assertTrue(er._clear_planar_geometry(candidate))
        self.assertEqual(sum(map(er._path_bends, candidate['paths'])), 0)
        self.assertEqual(len(candidate['attrs']), 24)
        self.assertEqual(len(candidate['paths']), 30)

    def test_dense_manual_entity_move_preserves_relation_and_attribute_boxes(self):
        from benchmarks.er_generalization_fixtures import fixtures as heldout
        from er_motifs import manual_self_scene
        raw = next(raw for _, name, raw in heldout() if name == 'self-v3')
        model = self.model(raw)
        base = choose_motif_scene(model, er.overview_topology(model)[1])
        pins = {b[5]: b[:2] for b in base['boxes'] if b[4] == 'd'}
        moved = manual_self_scene(model, base, [(0, -.05)], pins)
        self.assertEqual([b for b in base['boxes'] if b[4] != 'e'],
                         [b for b in moved['boxes'] if b[4] != 'e'])
        self.assertEqual(moved['ents'][0][:2], (0, -.05))
        self.assertTrue(er._clear_planar_geometry(moved))
        with self.assertRaises(er.SpecError):
            manual_self_scene(model, base, [pins[0]], pins)

    def test_cluster_compaction_keeps_checked_scene_safe(self):
        import time
        from er_motifs import compact_self_clusters
        model = self.model(spec('簇压缩', 1, [(0, 0)] * 3, 4))
        _, scene = er.layout_overview(model, parallel=False)
        result = compact_self_clusters(model, scene, time.monotonic()+.3)
        def metrics(s):
            x0, x1, y0, y1 = er._diagram_extents(s['boxes'], s['paths'], s['labels'])
            return (x1-x0)*(y1-y0), sum(map(er._path_bends, s['paths']))
        self.assertLessEqual(metrics(result)[0], metrics(scene)[0])
        self.assertLessEqual(metrics(result)[1], metrics(scene)[1])
        self.assertTrue(er._clear_planar_geometry(result))
        self.assertEqual(er._cardinality_conflicts(result['boxes'], result['paths'], result['labels']), 0)
        self.assertEqual(len(scene['paths']), len(result['paths']))

    def test_self_compaction_against_real_general_search(self):
        # Algorithm ablation only; neither model nor HTTP responses are simulated.
        model = self.model(spec('双自联系', 1, [(0, 0)] * 2))
        with patch('er_motifs.choose_motif_scene', return_value=None):
            _, old = er.layout_overview(model, parallel=False)
        _, new = er.layout_overview(model, parallel=False)
        def area(scene):
            x0, x1, y0, y1 = er._diagram_extents(scene['boxes'], scene['paths'], scene['labels'])
            return (x1-x0)*(y1-y0)
        self.assertLess(area(new), area(old))
        self.assertEqual(er.overview_quality(new, new['paths'])[:3], (0, 0, 0))
        self.assertEqual(sum(map(er._path_bends, new['paths'])), 0)
        for k in range(2):
            paths = [path for seg, path in zip(new['segs'], new['paths']) if seg[4] == k and seg[5] >= 0]
            self.assertEqual(len(paths), 2)
            self.assertNotEqual(paths[0][-1], paths[1][-1])

    def test_real_png_svg_export_for_each_family(self):
        for count, edges in ((2, [(0, 1)]), (2, [(0, 1)] * 3),
                             (3, [(0, 1, 2)]), (1, [(0, 0)] * 2)):
            for fmt in ('png', 'svg'):
                with self.subTest(count=count, edges=edges, fmt=fmt):
                    model = er.normalize_spec(spec('导出验证', count, edges), report_isolated=False)
                    diagrams = er.render_spec(model, only='er', image_format=fmt, parallel=False)
                    self.assertEqual(len(diagrams), 1)
                    data = diagrams[0]['content']
                    self.assertTrue(data.startswith(b'\x89PNG') if fmt == 'png' else b'<svg' in data)
