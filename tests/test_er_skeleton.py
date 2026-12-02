import unittest
import networkx as nx
import er_generator as er
from er_skeleton import balanced_cuts, choose_balanced_skeleton
from benchmarks.er_unseen_fixtures import fixtures


class SkeletonTests(unittest.TestCase):
    def setUp(self):
        er.init_font(None)

    def tearDown(self):
        er.plt.close(er._fig0)
        er._fig0 = er._renderer = None

    def test_forest_and_all_relationship_endpoints_preserved(self):
        for name, raw in fixtures():
            model = er.normalize_spec(raw, report_isolated=False)
            model['ent_w'] = [1]*len(model['ents'])
            cuts = balanced_cuts(model)
            self.assertEqual(cuts, balanced_cuts(model))
            visual = er._reference_model(model, cuts)
            embedding, _ = er.overview_topology(visual)
            self.assertIsNotNone(embedding, name)
            self.assertTrue(nx.is_forest(nx.Graph(embedding)), name)
            self.assertEqual(len(visual['rels']), len(model['rels']))
            for original, drawn in zip(model['rels'], visual['rels']):
                decoded = [(visual['ents'][entity].get('reference_to', entity), card)
                           for entity, card in drawn['ends']]
                self.assertEqual(decoded, original['ends'])
                self.assertEqual(drawn['attrs'], original['attrs'])
            graph = nx.Graph()
            edge_count = 0
            for k, relation in enumerate(model['rels']):
                for entity, _ in relation['ends']:
                    graph.add_edge(('d', k), ('e', entity))
                    edge_count += 1
            self.assertEqual(len(cuts), edge_count-len(graph)+nx.number_connected_components(graph))
            sentinel = {'display_model': visual}
            self.assertIs(choose_balanced_skeleton(model, sentinel, None, 0), sentinel)
