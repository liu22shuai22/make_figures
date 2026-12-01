import unittest

from benchmarks.usecase_generalization_fixtures import fixtures
from usecase_generator import normalize_usecase_spec, validate_usecase_workflow


class GeneralizationFixtureTests(unittest.TestCase):
    def test_held_out_families_are_valid_and_exercise_dense_branch(self):
        entries = list(fixtures())
        self.assertEqual(len(entries), 8)
        self.assertEqual(len({name for _, name, _ in entries}), len(entries))
        for _, name, raw in entries:
            with self.subTest(name=name):
                model = normalize_usecase_spec(raw)
                validate_usecase_workflow(model)
                self.assertGreater(len(model['links']) + len(model['dependencies']), 40)

    def test_permutations_preserve_the_same_semantic_records(self):
        records = {name: raw for _, name, raw in fixtures()}
        import json
        for name in ('ring', 'layers'):
            for field in ('actors', 'useCases', 'links', 'dependencies'):
                def canonical(raw):
                    return sorted(json.dumps(item, sort_keys=True, ensure_ascii=False) for item in raw[field])
                self.assertEqual(canonical(records[name]), canonical(records[name + '-shuffled']))


if __name__ == '__main__':
    unittest.main()
