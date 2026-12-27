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


if __name__ == '__main__':
    unittest.main()
