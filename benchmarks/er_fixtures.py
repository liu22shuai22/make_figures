"""Fixed ER inputs, independent of model services and search implementation."""
import json
from pathlib import Path


def spec(title, count, edges, attrs=0):
    return {'title': title,
            'entities': [{'name': f'实体{i+1}', 'attrs': ['*编号', '名称']} for i in range(count)],
            'relations': [{'name': f'联系{i+1}', 'entities': [f'实体{j+1}' for j in edge],
                           'card': ['n'] * len(edge), 'attrs': [f'属性{k+1}' for k in range(attrs)]}
                          for i, edge in enumerate(edges)]}


def fixtures():
    root = Path(__file__).resolve().parents[1]
    for path in sorted((root / 'examples').glob('*.json')):
        raw = json.loads(path.read_text(encoding='utf-8'))
        if 'entities' in raw and 'relations' in raw:
            yield 'regression', path.stem, raw
    for count in (1, 2):
        yield 'motif-self-loop', f'self-loop-{count}', spec('自联系', 1, [(0, 0)] * count)
    for attrs in (0, 2):
        yield 'motif-binary-1', f'binary-1-{attrs}', spec('单二元联系', 2, [(0, 1)], attrs)
    for count in (2, 3):
        yield 'motif-binary-parallel', f'binary-parallel-{count}', spec('平行联系', 2, [(0, 1)] * count)
    # Existing grammar supports at most 3 ends. Do not benchmark unsupported 4-ary as layout failure.
    for attrs in (0, 2):
        yield 'motif-n-ary', f'n-ary-3-attrs-{attrs}', spec('多元联系', 3, [(0, 1, 2)], attrs)
    yield 'motif-star-entity', 'star-7', spec('星型', 7, [(0, i) for i in range(1, 7)])
    yield 'motif-chain', 'chain-8', spec('链状', 8, [(i, i+1) for i in range(7)])
    yield 'motif-attr-heavy-rel', 'heavy-10', spec('联系属性密集', 2, [(0, 1)], 10)
    yield 'evaluation', 'medium-12', spec('中型网状', 12, [(i, i+1) for i in range(11)] + [(0, 4), (4, 8), (8, 0)])
    yield 'stress', 'hub-20-30', spec('高连接压力', 20, [(0, i) for i in range(1, 20)] + [(i, i+1) for i in range(1, 12)])
    yield 'stress', 'mesh-20-30', spec('网状压力', 20, [(i, i+1) for i in range(19)] + [(i, i+5) for i in range(11)])
