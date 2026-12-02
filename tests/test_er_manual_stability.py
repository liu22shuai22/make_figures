import math
import unittest
import er_generator as er
from api import read_attribute_positions
from benchmarks.er_fixtures import spec


class ManualStabilityTests(unittest.TestCase):
    def tearDown(self):
        er.plt.close(er._fig0)
        er._fig0 = er._renderer = None

    def test_attribute_coordinates_are_strictly_validated(self):
        model = er.normalize_spec(spec('输入校验', 2, [(0, 1)], 1), report_isolated=False)
        for value in ([], [[]], [[[True, 0]]], [[[math.nan, 0]]], [[[math.inf, 0]]], [[[49, 0]]]):
            with self.subTest(value=value), self.assertRaises(er.SpecError):
                read_attribute_positions({'attributePositions': value}, model, [(0, 0), (2, 0)])
        self.assertEqual(read_attribute_positions({'attributePositions': [[[1, 2]]]}, model, [(0, 0), (2, 0)]), [[[1, 2]]])
        with self.assertRaises(er.SpecError):
            read_attribute_positions({'attributePositions': [[[1, 2]]]}, model, None)

    def test_mixed_manual_move_keeps_other_nodes(self):
        er.init_font(None)
        raw = spec('混合手动回归', 4, [(0, 1), (0, 1), (1, 2, 3), (3, 3)], 1)
        model = er.normalize_spec(raw, report_isolated=False)
        _, base = er.layout_overview(model, parallel=False, time_limit=3)
        pins = {b[5]: b[:2] for b in base['boxes'] if b[4] == 'd'}
        attrs = [[[base['boxes'][bi][0], base['boxes'][bi][1]] for bi, rel, _ in base['attrs'] if rel == k]
                 for k in range(len(model['rels']))]
        points = [b[:2] for b in base['ents']]
        points[0] = (points[0][0]-.01, points[0][1])
        _, moved = er.layout_overview(model, positions=points, relation_positions=pins,
                                     attribute_positions=attrs, parallel=False)
        for b in moved['boxes']:
            if b[4] == 'd':
                self.assertEqual(b[:2], pins[b[5]])
        actual = [[[moved['boxes'][bi][0], moved['boxes'][bi][1]] for bi, rel, _ in moved['attrs'] if rel == k]
                  for k in range(len(model['rels']))]
        self.assertEqual(actual, attrs)
        self.assertEqual(moved['ents'][1:], base['ents'][1:])
        self.assertTrue(er._clear_planar_geometry(moved))
