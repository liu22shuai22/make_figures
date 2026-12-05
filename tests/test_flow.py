import json
import unittest

from er_generator import SpecError
from flow_generator import parse_flow


class FlowTests(unittest.TestCase):
    def setUp(self):
        self.nodes = [dict(id=k, type=t, label=k) for k, t in
                      [('s', 'start'), ('p', 'process'), ('d', 'decision'), ('e', 'end')]]
        self.edges = [{'from': a, 'to': b, 'label': label} for a, b, label in
                      [('s', 'p', ''), ('p', 'd', ''), ('d', 'p', '退回'), ('d', 'e', '通过')]]

    def parse(self):
        return parse_flow(json.dumps(dict(nodes=self.nodes, edges=self.edges)))

    def test_approval_loop(self):
        self.assertEqual(self.parse()['edges'], self.edges)

    def test_unreachable_end(self):
        self.edges[-1]['to'] = 'p'
        with self.assertRaises(SpecError):
            self.parse()

    def test_ambiguous_branches(self):
        self.edges[-1]['label'] = '退回'
        with self.assertRaises(SpecError):
            self.parse()

    def test_unknown_endpoint(self):
        self.edges[0]['to'] = 'missing'
        with self.assertRaises(SpecError):
            self.parse()
