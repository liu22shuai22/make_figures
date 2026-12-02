"""Paired ratio evaluation on fixed fixtures; real layout, no model calls."""
import json
import time
from pathlib import Path

import er_generator as er
from benchmarks.er_generalization_fixtures import fixtures
from benchmark_usecase import fixture_digest
from er_aspect import fit_overview_ratio, frame_metrics, compact_branches, reinsert_nodes
from layout_budget import er_layout_budget


def main():
    entries = list(fixtures())
    rows = []
    er.init_font(None)
    try:
        for group, name, raw in entries:
            model = er.normalize_spec(raw, report_isolated=False)
            policy = er_layout_budget(model)
            model, scene = er.layout_overview(model, effort=policy['effort'], seed=0,
                time_limit=policy['time_limit'], parallel=False,
                render_deadline=time.monotonic()+policy['layout_budget'])
            for label, ratio in [('16:9', 16/9), ('4:3', 4/3), ('auto', None)]:
                started = time.monotonic()
                display = scene.get('display_model', model)
                base = fit_overview_ratio(display, scene, ratio, started+.35) if ratio else scene
                fitted = reinsert_nodes(display, base, ratio, time.monotonic()+1.0)
                before, after = frame_metrics(base, ratio or 1), frame_metrics(fitted, ratio or 1)
                metric = 0 if ratio else 1
                quality = tuple(map(int, er.overview_quality(fitted, fitted['paths'])[:3]))
                labels = er._cardinality_conflicts(fitted['boxes'], fitted['paths'], fitted['labels'])
                rows.append(dict(group=group, id=name, ratio=label, before=before, after=after,
                                 frameReduction=1-after[metric]/before[metric],
                                 conflicts=[*quality, int(labels)],
                                 bendsBefore=sum(map(er._path_bends, base['paths'])),
                                 bendsAfter=sum(map(er._path_bends, fitted['paths'])),
                                 seconds=time.monotonic()-started))
            print(name, 'done', flush=True)
    finally:
        er.plt.close(er._fig0)
        er._fig0 = er._renderer = None
    summary = dict(runs=len(rows), improved=sum(r['frameReduction'] > 1e-6 for r in rows),
                   zeroConflicts=sum(not any(r['conflicts']) for r in rows),
                   regressions=sum(r['frameReduction'] < -1e-6 or r['bendsAfter'] > r['bendsBefore'] for r in rows))
    report = dict(fixtureDigest=fixture_digest(entries), reportOnly=True, summary=summary, cases=rows)
    Path('benchmarks/er_reinsert.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(summary, flush=True)


if __name__ == '__main__':
    main()

