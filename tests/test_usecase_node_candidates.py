import copy
import unittest
import json
from pathlib import Path
from unittest.mock import patch

import er_generator as er
import usecase_generator as uc
from benchmarks.usecase_fixtures import fixtures


class NodeCandidateTests(unittest.TestCase):
    def test_automatic_scene_restores_editor_indices_after_canonical_search(self):
        from benchmarks.usecase_fixtures import shuffled
        raw = json.loads(Path('examples/library-usecase.json').read_text(encoding='utf-8'))
        er.init_font(None)
        scenes = []
        for value in (raw, shuffled(raw, 73)):
            model = uc.normalize_usecase_spec(value)
            sentinel = uc._USECASE_DEADLINE.set(123.0)
            try:
                scene = uc.layout_usecase(model)
                self.assertEqual(uc._USECASE_DEADLINE.get(), 123.0)
            finally:
                uc._USECASE_DEADLINE.reset(sentinel)
            scenes.append({
                'cases': {c['name']: tuple(box) for c, box in zip(model['use_cases'], scene['use_cases'])},
                'links': {(model['actors'][link['actor']]['name'], model['use_cases'][link['use_case']]['name']): path
                          for link, path in zip(model['links'], scene['paths'])},
                'quality': scene['useCaseQuality'],
            })
        self.assertEqual(scenes[0], scenes[1])

    def test_expired_route_budget_preserves_existing_paths(self):
        paths = [[(0, 0), (2, 0)]]
        marker = uc._USECASE_DEADLINE.set(0)
        try:
            result = uc._route_usecase_paths(paths, [((0, 0), None, (2, 0, 1, 1, 'a', 0))], [], [])
            self.assertEqual(result, paths)
        finally:
            uc._USECASE_DEADLINE.reset(marker)

    def test_labels_cannot_hide_worse_geometry(self):
        original = (0, 13, 106, 8, 25, 100)
        worse = (0, 30, 96, 0, 0, 90)
        self.assertLess(uc._dense_candidate_rank(original), uc._dense_candidate_rank(worse))

    def test_dense_candidates_preserve_spec_and_never_worsen_rank(self):
        raw = next(raw for _, name, raw in fixtures() if name == 'dense-shared-24-cases')
        model = uc.normalize_usecase_spec(raw)
        original = copy.deepcopy(model)
        er.init_font(None)
        scene = uc._usecase_candidate(model, route=False)
        before = uc._finish_usecase_scene(model, scene, short_labels_first=True)
        with patch.object(uc, 'USECASE_SAFE_COMPRESSION', True):
            result = uc._dense_usecase_candidates(model, scene, seconds=2)
        self.assertLessEqual(uc._dense_candidate_rank(uc._finish_usecase_scene(model, result, short_labels_first=True)),
                             uc._dense_candidate_rank(before))
        self.assertEqual(model, original)
        sx, _, sw, _ = result['system']
        self.assertTrue(all(x < sx or x > sx + sw for _, x, _, _, _ in result['actors']))
        for alternative in result.get('layoutAlternatives', []):
            self.assertLessEqual(alternative['afterArea'], alternative['beforeArea'] + 1e-6)

    def test_safe_compression_preserves_each_conflict_count_and_node_sizes(self):
        import time
        model = uc.normalize_usecase_spec({'actors': ['读者'], 'useCases': ['借书', '核验身份'],
            'links': [{'actor': '读者', 'useCase': '借书'}],
            'dependencies': [{'kind': 'include', 'from': '借书', 'to': '核验身份'}]})
        er.init_font(None)
        original = uc._usecase_candidate(model, {'读者': (-5, 0), '借书': (0, 0), '核验身份': (7, 3)}, route=False)
        uc._finish_usecase_scene(model, original, short_labels_first=True)
        snapshot = copy.deepcopy(original)
        result = uc._compress_usecase_candidate(model, original, deadline=time.monotonic() + 2)
        self.assertEqual(original, snapshot)
        self.assertLess(uc._usecase_scene_area(result), uc._usecase_scene_area(original))
        self.assertTrue(all(result['useCaseQuality'][k] <= v for k, v in original['useCaseQuality'].items()))
        self.assertEqual([box[2:] for box in result['use_cases']], [box[2:] for box in original['use_cases']])

    def test_added_library_use_case_layouts_without_conflicts(self):
        raw = json.loads(Path('examples/library-usecase.json').read_text(encoding='utf-8'))
        raw['useCases'].append({'name': '预约图书'})
        raw['links'].append({'actor': '读者', 'useCase': '预约图书'})
        raw['dependencies'].append({'kind': 'include', 'from': '预约图书', 'to': '验证身份'})
        er.init_font(None)
        scene = uc.layout_usecase(uc.normalize_usecase_spec(raw))
        self.assertFalse(any(scene['useCaseQuality'].values()), scene['useCaseQuality'])

    def fixture(self, name):
        er.init_font(None)
        return uc.normalize_usecase_spec(next(raw for _, key, raw in fixtures() if key == name))

    def test_stacked_actors_and_lines_through_actors_are_conflicts(self):
        er.init_font(None)
        model = uc.normalize_usecase_spec({'actors': ['甲', '乙'], 'useCases': ['借书', '还书'],
            'links': [{'actor': '甲', 'useCase': '借书'}, {'actor': '乙', 'useCase': '还书'}], 'dependencies': []})

        def quality(first, second):
            scene = uc._usecase_candidate(
                model, {'甲': first, '乙': second, '借书': (0, 0), '还书': (0, 3)}, route=False)
            uc._finish_usecase_scene(model, scene)
            return scene['useCaseQuality']

        self.assertEqual(quality((-4, 1), (-4, 1))['overlaps'], 1)
        self.assertGreaterEqual(quality((-6, 0), (-3, 0))['boxHits'], 1)
        self.assertFalse(any(quality((-4, 0), (-4, 3)).values()))

    def test_hotel_routes_around_the_actor_without_any_conflict(self):
        model = self.fixture('hotel-shared-cases')
        self.assertFalse(uc.usecase_needs_crossings(model))
        scene = uc.layout_usecase(model)
        self.assertFalse(any(scene['useCaseQuality'].values()), scene['useCaseQuality'])
        self.assertNotIn('unavoidableCrossings', scene)

    def test_nonplanar_graphs_render_with_only_clean_crossings(self):
        for name, limit in (('shared-nonplanar', 3), ('dense-shared-24-cases', 75)):
            with self.subTest(name=name):
                model = self.fixture(name)
                self.assertTrue(uc.usecase_needs_crossings(model))
                scene = uc.layout_usecase(model)
                quality = scene['useCaseQuality']
                self.assertEqual((quality['overlaps'], quality['boxHits'], quality['labelConflicts']), (0, 0, 0))
                self.assertTrue(0 < scene['unavoidableCrossings'] <= limit, scene['unavoidableCrossings'])
                sx, _, sw, _ = scene['system']
                self.assertTrue(all(x < sx or x > sx + sw for _, x, *_ in scene['actors']))
                # Dragging starts from these positions and must keep producing an image.
                positions = uc._usecase_positions_from_scene(model, scene)
                layout = uc.render_usecase_spec(model, positions=positions)[0]['layout']
                self.assertEqual(layout['unavoidableCrossings'], scene['unavoidableCrossings'])

    def test_planar_or_ambiguous_conflicts_are_still_refused(self):
        er.init_font(None)
        planar = uc.normalize_usecase_spec({'actors': ['甲', '乙'], 'useCases': ['借书', '还书'],
            'links': [{'actor': '甲', 'useCase': '还书'}, {'actor': '乙', 'useCase': '借书'}], 'dependencies': []})
        crossed = {'甲': (-4, 0), '乙': (-4, 3), '借书': (0, 0), '还书': (0, 3)}
        self.assertEqual(len(uc.render_usecase_spec(planar, positions=crossed)), 1)
        # With both routers disabled the crossing stays, and the gate itself must refuse it.
        with patch.object(uc, '_route_usecase_paths', lambda paths, *args, **kwargs: list(paths)), \
                patch.object(uc, '_lead_conflicting_links', lambda model, scene, positions: scene):
            with self.assertRaises(er.SpecError):
                uc.render_usecase_spec(planar, positions=crossed)
        model = self.fixture('shared-nonplanar')
        scene = uc.layout_usecase(model)
        stacked = uc._usecase_positions_from_scene(model, scene)
        names = [actor['name'] for actor in model['actors']]
        stacked[names[0]] = stacked[names[1]]
        with self.assertRaises(er.SpecError) as caught:
            uc.render_usecase_spec(model, positions=stacked)
        self.assertGreater(caught.exception.layout_quality['overlaps'], 0)

    def test_planar_clusters_are_clean_and_survive_dragging(self):
        from benchmarks.usecase_generalization_fixtures import fixtures as held_out
        er.init_font(None)
        models = [self.fixture('hotel-shared-cases'),
                  uc.normalize_usecase_spec(next(raw for _, name, raw in held_out() if name == 'clusters'))]
        for model in models:
            self.assertFalse(uc.usecase_needs_crossings(model))
            scene = uc.layout_usecase(model)
            self.assertFalse(any(scene['useCaseQuality'].values()), scene['useCaseQuality'])
            # Rows without a dependency and gaps between workflows stay tight enough for a page.
            x0, y0, x1, y1 = scene['bounds']
            self.assertLess((y1 - y0) / len(model['use_cases']), 1.2)
            positions = uc._usecase_positions_from_scene(model, scene)
            name = model['actors'][0]['name']
            x, y = positions[name]
            for moved in (positions, dict(positions, **{name: (x, y + 0.3)})):
                redrawn = uc.layout_usecase(model, moved)
                self.assertFalse(any(redrawn['useCaseQuality'].values()), redrawn['useCaseQuality'])

    def test_line_through_its_own_actor_name_is_a_hit(self):
        er.init_font(None)
        model = uc.normalize_usecase_spec({'actors': ['支付网关'], 'useCases': ['退款'],
            'links': [{'actor': '支付网关', 'useCase': '退款'}], 'dependencies': []})
        scene = uc._usecase_candidate(model, {'支付网关': (-3, 0), '退款': (0, 3)}, route=False)
        x, y = scene['paths'][0][0]
        scene['paths'][0] = [(x, y), (x, 3), (-0.68, 3)]
        uc._finish_usecase_scene(model, scene)
        self.assertEqual(scene['useCaseQuality']['boxHits'], 1)

    def test_path_search_goes_around_and_reports_closed_areas(self):
        from usecase_reroute import find_path
        region, target = (-5, -5, 5, 5), (3, 0, 1, 0.6)
        path = find_path((-3, 0), target, [(0, -2, 0, 2)], [], [], [], region)
        self.assertTrue(any(abs(y) > 2 for _, y in path))
        self.assertIsNone(find_path((-3, 0), target, [(0, -6, 0, 6)], [], [], [], region))


if __name__ == '__main__':
    unittest.main()
