"""Frozen new seeds / sizes, selected before running layout evaluation."""
import random
from benchmarks.er_fixtures import spec


def fixtures():
    for count, relation_count in ((12, 20), (16, 25), (20, 30)):
        for variant, seed in enumerate((101, 307, 911)):
            rng = random.Random(seed)
            edges = [(i, i+1) for i in range(count-1)]
            extra = [(a, b) for a in range(count) for b in range(a+2, count)]
            rng.shuffle(extra)
            edges += extra[:relation_count-len(edges)]
            if variant == 1:
                edges[-1] = (count-1, count-1)
            elif variant == 2:
                edges[-1] = (0, count//2, count-1)
            raw = spec('新增复杂图验收', count, edges)
            names = [f'跨区域业务责任主体{i+1}' if variant == 2 else f'对象{i+1}' for i in range(count)]
            for i, entity in enumerate(raw['entities']):
                entity['name'] = names[i]
            for i, relation in enumerate(raw['relations']):
                relation['entities'] = [names[j] for j in edges[i]]
                relation['card'] = [rng.choice(['1', 'n', 'm']) for _ in edges[i]]
                if i % 5 == 0:
                    relation['attrs'] = ['确认日期', '业务状态']
            yield f'new-{count}-{seed}', raw
