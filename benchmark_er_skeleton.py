"""Paired geometry evaluation of reference/attribute leaf compaction."""
import json
import time
from pathlib import Path
import er_generator as er
from er_aspect import compact_reference_leaves, reinsert_nodes, frame_metrics
from benchmarks.er_generalization_fixtures import fixtures as existing
from benchmarks.er_unseen_fixtures import fixtures as unseen
from layout_budget import er_layout_budget
from er_skeleton import choose_balanced_skeleton


def main():
    entries = [(name, raw) for _, name, raw in existing()] + list(unseen())
    entries.sort(key=lambda entry: entry[0] != 'new-20-911')
    rows = []
    er.init_font(None)
    try:
        for name, raw in entries:
            row = dict(id=name)
            try:
                model = er.normalize_spec(raw, report_isolated=False)
                policy = er_layout_budget(model)
                deadline = time.monotonic()+policy['layout_budget']
                model, scene = er.layout_overview(model, effort=policy['effort'], seed=0,
                    time_limit=policy['time_limit'], parallel=False, render_deadline=deadline)
                display = scene.get('display_model', model)
                base = reinsert_nodes(display, scene, None, min(deadline, time.monotonic()+1))
                base = compact_reference_leaves(display, base, time.monotonic()+1)
                fitted = choose_balanced_skeleton(model, base, None, time.monotonic()+2)
                final_display = fitted.get('display_model', model)
                def semantic_ends(drawing):
                    return [[(drawing['ents'][entity].get('reference_to', entity), card)
                             for entity, card in relation['ends']] for relation in drawing['rels']]
                row.update(eligible=len(display['ents']) > len(model['ents']),
                           adopted=fitted is not base,
                           referencesBefore=len(display['ents'])-len(model['ents']),
                           referencesAfter=len(final_display['ents'])-len(model['ents']),
                           semanticsPreserved=semantic_ends(final_display)==semantic_ends(model))
                row.update(before=frame_metrics(base, 1), after=frame_metrics(fitted, 1),
                    conflicts=[*map(int, er.overview_quality(fitted, fitted['paths'])[:3]),
                        int(er._cardinality_conflicts(fitted['boxes'], fitted['paths'], fitted['labels']))],
                    bendsBefore=sum(map(er._path_bends, base['paths'])),
                    bendsAfter=sum(map(er._path_bends, fitted['paths'])),
                    countsPreserved=(len(fitted['boxes']) == len(base['boxes']) and len(fitted['paths']) == len(base['paths'])
                        and [s[4:] for s in fitted['segs']] == [s[4:] for s in base['segs']]))
                if name == 'new-20-911':
                    er.draw_er(model, base, 'benchmarks/unseen/skeleton-before.png', canvas_ratio=(4,3))
                    er.draw_er(model, fitted, 'benchmarks/unseen/skeleton-after.png', canvas_ratio=(4,3))
            except Exception as error:
                row['error'] = f'{type(error).__name__}: {error}'
            rows.append(row)
            Path('benchmarks/er_skeleton_final.json').write_text(json.dumps(dict(planned=len(entries), cases=rows), ensure_ascii=False, indent=2), encoding='utf-8')
            print(name, row, flush=True)
    finally:
        er.plt.close(er._fig0)
        er._fig0 = er._renderer = None


if __name__ == '__main__':
    main()

