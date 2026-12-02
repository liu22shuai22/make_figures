"""Deterministic shallow spanning forests; no business relationships removed."""
import time


def balanced_cuts(model):
    import networkx as nx
    graph = nx.Graph()
    for k, relation in enumerate(model['rels']):
        for entity, _ in relation['ends']:
            graph.add_edge(('d', k), ('e', entity))
    selected = set()
    for members in nx.connected_components(graph):
        component = graph.subgraph(members)
        centers = nx.center(component)
        root = min(centers, key=lambda n: (n[0] != 'e', -component.degree(n), n))
        for a, b in nx.bfs_edges(component, root,
                sort_neighbors=lambda nodes: sorted(nodes, key=lambda n: (-component.degree(n), n))):
            selected.add(frozenset((a, b)))
    used, cuts = set(), []
    for k, relation in enumerate(model['rels']):
        for index, (entity, _) in enumerate(relation['ends']):
            edge = frozenset((('d', k), ('e', entity)))
            if edge not in selected or edge in used:
                cuts.append((k, index))
            else:
                used.add(edge)
    return cuts


def choose_balanced_skeleton(model, scene, ratio, deadline):
    import er_generator as er
    from er_aspect import frame_metrics, compact_reference_leaves
    display = scene.get('display_model', model)
    if len(display['ents']) <= len(model['ents']) or time.monotonic() >= deadline:
        return scene
    layout_deadline = time.monotonic() + max(0, deadline-time.monotonic())*.6
    candidate = er._connected_overview_fallback(model, None, layout_deadline, tree_mode='balanced')
    if candidate is None:
        return scene
    if len(candidate['display_model']['ents']) > len(display['ents']):
        return scene
    candidate = compact_reference_leaves(candidate['display_model'], candidate, deadline, ratio)
    before, after = frame_metrics(scene, ratio or 1), frame_metrics(candidate, ratio or 1)
    metric = 0 if ratio else 1
    if (after[metric] < before[metric]-1e-6 and after[1] <= before[1]
            and after[2] <= before[2] and
            sum(map(er._path_bends, candidate['paths'])) <= sum(map(er._path_bends, scene['paths']))):
        return candidate
    return scene
