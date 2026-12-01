"""Web ER budgets: share one deadline between search, bounded retry and verification."""


def er_layout_budget(model):
    entities, relations = len(model['ents']), len(model['rels'])
    attrs = sum(len(r['attrs']) for r in model['rels'])
    if entities <= 4 and relations <= 4 and attrs <= 12:
        return dict(effort=.35, time_limit=3.0, layout_budget=20.0, parallel=False)
    if entities <= 12 and relations <= 16 and attrs <= 48:
        return dict(effort=.5, time_limit=4.0, layout_budget=20.0, parallel=False)
    if entities <= 20 and relations <= 30 and attrs <= 100:
        return dict(effort=.8, time_limit=7.0, layout_budget=32.0, parallel=False)
    return dict(effort=1.0, time_limit=10.0, layout_budget=38.0, parallel=False)
