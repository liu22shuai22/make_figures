"""Report-only ER layout benchmark at the existing Web search budgets."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import platform
from statistics import median
from time import perf_counter, monotonic
import er_generator as er
from benchmarks.er_fixtures import fixtures
from benchmark_usecase import fixture_digest
from layout_quality import layout_quality


def measure(group, name, raw):
    started = perf_counter()
    row = {'group': group, 'id': name}
    try:
        model = er.normalize_spec(raw, report_isolated=False)
        row['counts'] = {'entities': len(model['ents']), 'relations': len(model['rels'])}
        from layout_budget import er_layout_budget
        policy = er_layout_budget(model)
        budget = policy['layout_budget']
        row['budget'] = {'effort': policy['effort'], 'timeLimit': policy['time_limit'], 'layoutBudget': budget, 'parallel': False}
        # Font setup and image encoding are excluded, like benchmark_usecase.
        _, scene = er.layout_overview(model, effort=policy['effort'], seed=0, time_limit=policy['time_limit'], parallel=False,
                                      render_deadline=monotonic() + budget)
        quality = layout_quality(scene.get('quality'))
        if scene.get('pen') is not None:
            quality['pen'] = float(scene['pen'])
        overlaps, hits, crossings, _ = er.overview_quality(scene, scene['paths'])
        quality.update(overlaps=int(overlaps), hits=int(hits), crossings=int(crossings))
        row.update(quality=quality, bends=sum(map(er._path_bends, scene['paths'])), motif=scene.get('motif'))
        x0, x1, y0, y1 = er._diagram_extents(scene['boxes'], scene['paths'], scene.get('labels', []))
        area = (x1 - x0) * (y1 - y0)
        # Bounding-box occupancy is a repeatable whitespace proxy, not aesthetic truth.
        row['geometry'] = {'width': round(x1-x0, 4), 'height': round(y1-y0, 4),
                           'area': round(area, 4),
                           'longestPath': round(max((sum(math.dist(a,b) for a,b in zip(p,p[1:]))
                                                     for p in scene['paths']), default=0), 4),
                           'boxOccupancy': round(sum(b[2]*b[3] for b in scene['boxes']) / area, 4) if area else None}
    except er.SpecError as error:
        row.update(error=str(error), errorType='SpecError', quality=layout_quality(getattr(error, 'layout_quality', None)))
    except (ValueError, RuntimeError) as error:
        row.update(error=str(error), errorType=type(error).__name__, quality=layout_quality())
    row['seconds'] = round(perf_counter() - started, 4)
    return row


def summarize(rows):
    times = sorted(r['seconds'] for r in rows)
    clean = [r for r in rows if 'error' not in r and all(r['quality'].get(k) == 0
             for k in ('overlaps', 'hits', 'crossings', 'labelConflicts'))]
    n = len(rows)
    return {'runs': n, 'completed': sum('error' not in r for r in rows), 'zeroConflicts': len(clean),
            'zeroConflictRate': round(len(clean) / n, 4) if n else 0,
            'specErrors': sum(r.get('errorType') == 'SpecError' for r in rows),
            'specErrorRate': round(sum(r.get('errorType') == 'SpecError' for r in rows) / n, 4) if n else 0,
            'medianSeconds': round(median(times), 4) if times else 0,
            'p95Seconds': times[math.ceil(.95 * n)-1] if times else 0}


def compare(baseline, report):
    for key in ('fixtureDigest', 'repeats', 'profile'):
        if baseline.get(key) != report.get(key):
            raise ValueError(f'基准 {key} 不一致，不能直接比较')
    if baseline['environment'] != report['environment']:
        print('环境或字体不同，耗时不可直接比较。')
    for group, summary in report['summary'].items():
        old = baseline['summary'][group]
        print(f"{group}: 零冲突 {old['zeroConflicts']}/{old['runs']} → {summary['zeroConflicts']}/{summary['runs']}；"
              f"SpecError {old['specErrors']} → {summary['specErrors']}；"
              f"P95 {old['p95Seconds']:.3f}s → {summary['p95Seconds']:.3f}s")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=Path(__file__).resolve().parent / 'benchmarks/er_baseline.json')
    parser.add_argument('--baseline', type=Path)
    parser.add_argument('--repeats', type=int, default=1)
    parser.add_argument('--font')
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error('--repeats 必须至少为 1')
    if args.baseline and args.baseline.resolve() == args.output.resolve():
        parser.error('比较基准时请用 --output 指定另一个报告文件，避免覆盖基准')
    entries = list(fixtures())
    er.init_font(args.font)
    rows = []
    try:
        for repeat in range(args.repeats):
            for group, name, raw in entries:
                row = dict(measure(group, name, raw), repeat=repeat+1)
                rows.append(row)
                print(f"{group}/{name}: {row['seconds']:.3f}s {row.get('error') or row['quality']}", flush=True)
    finally:
        er.plt.close(er._fig0)
        er._fig0 = er._renderer = None
    groups = list(dict.fromkeys(group for group, _, _ in entries))
    report = {'fixtureDigest': fixture_digest(entries), 'repeats': args.repeats, 'profile': 'web-layout-only-v1',
              'environment': {'system': platform.system(), 'python': platform.python_version(),
                              'matplotlib': er.matplotlib.__version__, 'font': Path(er.FP.get_file() or '').name},
              'layoutSources': {'er_generator.py': hashlib.sha256(Path(er.__file__).read_bytes()).hexdigest()},
              'summary': {'all': summarize(rows), **{g: summarize([r for r in rows if r['group'] == g]) for g in groups}},
              'cases': rows, 'reportOnly': True}
    if args.baseline:
        compare(json.loads(args.baseline.read_text(encoding='utf-8')), report)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf-8')
    for group, summary in report['summary'].items():
        print(group, summary, flush=True)
    return 0  # report-only: measured layout failures do not fail CI


if __name__ == '__main__':
    raise SystemExit(main())
