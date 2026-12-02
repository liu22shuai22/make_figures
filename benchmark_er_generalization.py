"""Real layout evaluation; fixed inputs, report-only, no external model calls."""
import argparse
import json
from pathlib import Path
import er_generator as er
from benchmark_er import measure, summarize
from benchmark_usecase import fixture_digest
from benchmarks.er_generalization_fixtures import fixtures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=Path('benchmarks/er_generalization.json'))
    args = parser.parse_args()
    entries = list(fixtures())
    rows = []
    er.init_font(None)
    try:
        for group, name, raw in entries:
            row = measure(group, name, raw)
            rows.append(row)
            print(name, row.get('error') or row['quality'], row['seconds'], flush=True)
    finally:
        er.plt.close(er._fig0)
        er._fig0 = er._renderer = None
    report = {'fixtureDigest': fixture_digest(entries), 'reportOnly': True,
              'summary': {'all': summarize(rows), **{g: summarize([r for r in rows if r['group'] == g])
                                                   for g in dict.fromkeys(g for g, _, _ in entries)}},
              'cases': rows,
              'inputs': [{'group': g, 'id': n, 'spec': raw} for g, n, raw in entries]}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8')
    print(json.dumps(report['summary'], ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
