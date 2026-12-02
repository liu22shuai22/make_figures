import unittest
import er_generator as er
from benchmarks.er_generalization_fixtures import fixtures
from benchmark_usecase import fixture_digest


class GeneralizationInputsTests(unittest.TestCase):
    def test_fixed_inputs_are_valid_bounded_and_repeatable(self):
        entries = list(fixtures())
        self.assertEqual(len(entries), 22)
        self.assertEqual(len({name for _, name, _ in entries}), len(entries))
        self.assertEqual(fixture_digest(entries), fixture_digest(list(fixtures())))
        for _, name, raw in entries:
            with self.subTest(name=name):
                model = er.normalize_spec(raw, report_isolated=False)
                self.assertLessEqual(len(model['ents']), 20)
                self.assertLessEqual(len(model['rels']), 30)
