"""Exercise the production render entry with frozen new specs and real PNGs."""
import json
import time
from pathlib import Path
from io import BytesIO
from PIL import Image
import er_generator as er
from benchmarks.er_unseen_fixtures import fixtures
from layout_budget import er_layout_budget
from layout_quality import layout_quality


def summarize_file():
    destination = Path('benchmarks/er_unseen.json')
    report = json.loads(destination.read_text(encoding='utf-8'))
    rows = report['cases']
    report['summary'] = dict(completed=len(rows), failed=sum('error' in row for row in rows),
        zeroConflicts=sum('error' not in row and all(row['quality'].get(k) == 0
                         for k in ('overlaps', 'hits', 'crossings', 'labelConflicts')) for row in rows),
        withReferences=sum(row.get('referenceCount', 0) > 0 for row in rows),
        maxReferences=max((row.get('referenceCount', 0) for row in rows), default=0))
    destination.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')


def main():
    root = Path('benchmarks/unseen')
    root.mkdir(exist_ok=True)
    entries = list(fixtures())
    # Freeze every input before evaluation, including any later rejected cases.
    for name, raw in entries:
        (root/f'{name}.json').write_text(json.dumps(raw, ensure_ascii=False, indent=2), encoding='utf-8')
    rows = []
    for index, (name, raw) in enumerate(entries):
        started = time.monotonic()
        ratio = [None, (16, 9), (4, 3)][index % 3]
        row = dict(id=name, entities=len(raw['entities']), relations=len(raw['relations']), ratio=ratio)
        try:
            model = er.normalize_spec(raw, report_isolated=False)
            output = er.render_spec(model, only='er', image_format='png', canvas_ratio=ratio,
                                    **er_layout_budget(model))[0]
            layout = output['layout']
            with Image.open(BytesIO(output['content'])) as picture:
                picture.verify()
            with Image.open(BytesIO(output['content'])) as picture:
                row['pixels'] = list(picture.size)
                row['ratioCorrect'] = not ratio or abs(picture.width/picture.height-ratio[0]/ratio[1]) < .003
            row['quality'] = layout_quality(layout.get('quality'))
            row['referenceCount'] = layout.get('referenceCount', 0)
            row['countsPreserved'] = len(layout['entities']) == len(raw['entities']) and len(layout['relations']) == len(raw['relations'])
            (root/f'{name}.png').write_bytes(output['content'])
        except Exception as error:
            row['error'] = f'{type(error).__name__}: {error}'
        row['seconds'] = round(time.monotonic()-started, 3)
        rows.append(row)
        Path('benchmarks/er_unseen.json').write_text(json.dumps(dict(cases=rows, planned=len(entries)), ensure_ascii=False, indent=2), encoding='utf-8')
        print(name, row, flush=True)
    summarize_file()


if __name__ == '__main__':
    main()
