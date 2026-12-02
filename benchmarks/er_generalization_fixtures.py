"""Deterministic held-out variations: never select cases based on layout success."""
import random
from benchmarks.er_fixtures import spec


def fixtures():
    families = [('binary', 2, [(0, 1)]), ('parallel', 2, [(0, 1)] * 4),
                ('ternary', 3, [(0, 1, 2)]), ('self', 1, [(0, 0)] * 3)]
    for family, count, edges in families:
        for variant in range(4):
            raw = spec('独立泛化验证', count, edges, (0, 1, 4, 8)[variant])
            names = [f'跨区域档案归档责任主体{i+1}' if variant % 2 else f'对象{i+1}' for i in range(count)]
            for i, entity in enumerate(raw['entities']):
                entity['name'] = names[i]
            for i, relation in enumerate(raw['relations']):
                relation['name'] = f'关联业务处理记录{i+1}' if variant % 2 else f'关系{i+1}'
                relation['entities'] = [names[j] for j in edges[i]]
                relation['card'] = [('1', 'n', 'm')[(i+j+variant) % 3] for j in range(len(edges[i]))]
                relation['attrs'] = [f'业务状态确认时间{k+1}' if variant % 2 else f'字段{k+1}'
                                     for k in range((0, 1, 4, 8)[variant])]
            yield family, f'{family}-v{variant}', raw
    for count in (6, 12, 20):
        for seed in (17, 43):
            rng = random.Random(seed)
            edges = [(i, i+1) for i in range(count-1)]
            available = [(a, b) for a in range(count) for b in range(a+2, count)]
            rng.shuffle(available)
            edges += available[:min(30-len(edges), count//2)]
            raw = spec('混合拓扑验证', count, edges)
            raw['relations'][0]['attrs'] = ['确认日期', '业务状态']
            yield 'mixed', f'mixed-{count}-{seed}', raw
