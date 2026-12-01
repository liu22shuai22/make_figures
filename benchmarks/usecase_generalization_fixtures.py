"""Held-out topology families; separate from the original fixed baseline."""
from random import Random
from benchmarks.usecase_fixtures import spec, shuffled


def fixtures():
    families = []
    for family, count, actors, links_each in (
            ('ring', 18, 6, 6), ('fan', 18, 8, 4),
            ('layers', 24, 6, 5), ('clusters', 20, 8, 5),
            ('random', 22, 10, 4), ('long-labels', 18, 6, 6)):
        rng = Random(109)
        names = [f'办理跨部门事项{i + 1}' if family == 'long-labels' else f'业务{i + 1}' for i in range(count)]
        roles = []
        for actor in range(actors):
            if family == 'clusters':
                indices = [((actor % 4) * 2 + j) % 10 + (actor // 4) * 10 for j in range(links_each)]
            elif family == 'random':
                indices = rng.sample(range(count), links_each)
            else:
                indices = [(actor * 3 + j) % count for j in range(links_each)]
            roles.append((f'岗位{actor + 1}', 'secondary' if actor % 3 == 2 else 'primary',
                          [names[i] for i in indices]))
        if family == 'fan':
            edges = [(i, count - 1) for i in range(count - 1)]
        elif family == 'layers':
            edges = [(i, i + 6) for i in range(18)] + [(0, 12), (5, 23)]
        elif family == 'clusters':
            edges = [(i, i + 1) for i in (0, 2, 4, 6, 10, 12, 14, 16)]
        elif family == 'random':
            edges = sorted(rng.sample([(i, j) for i in range(count) for j in range(i + 1, count)], 12))
        else:
            edges = [(i, i + 7) for i in range(11)]
        raw = spec(f'泛化测试-{family}', roles, [('include', names[a], names[b]) for a, b in edges])
        # Keep all explicitly planned cases, including ones only reached through dependencies.
        raw['useCases'] = names
        families.append((family, raw))
        yield 'held-out', family, raw
    for name, raw in families:
        if name in {'ring', 'layers'}:
            yield 'permutation', name + '-shuffled', shuffled(raw, 73)
