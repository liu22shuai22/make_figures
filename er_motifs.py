"""Finite whole-topology motifs; geometry proposals, never quality certificates.

Mixed/unknown graphs intentionally return no match and keep the general search.
Coordinates are drawing inches and account for measured node widths.
"""
from dataclasses import dataclass
import math
from itertools import product
import time


@dataclass(frozen=True)
class MotifMatch:
    motif_id: str
    entities: tuple[int, ...]
    relations: tuple[int, ...]


def detect_motifs(model) -> list[MotifMatch]:
    n, rels = len(model['ents']), model['rels']
    if not rels:
        return []
    ends = [tuple(e for e, _ in r['ends']) for r in rels]
    kind = None
    if n == 1 and all(r['self'] for r in rels):
        kind = 'self-loop'
    elif n == 2 and all(len(e) == 2 and set(e) == {0, 1} for e in ends):
        kind = 'binary-1' if len(rels) == 1 else 'binary-parallel'
    elif len(rels) == 1 and n >= 3 and len(ends[0]) == n and set(ends[0]) == set(range(n)):
        kind = 'n-ary'
    return [MotifMatch(kind, tuple(range(n)), tuple(range(len(rels))))] if kind else []


def apply_motif_layout(model, match):
    """Propose complete coordinates or None. Renderer must validate all geometry."""
    if match not in detect_motifs(model):
        return None
    # Runtime import avoids a module cycle and uses the active font dimensions.
    import er_generator as er
    widths = model['ent_w']
    rel_widths = model.get('rel_w') or [max(er.DW, 1.4 * er.tw(r['name']) + .14) for r in model['rels']]
    attr_widths = model['attr_w']
    points = {}
    if match.motif_id in ('binary-1', 'binary-parallel'):
        count = len(match.relations)
        step = er.DH + 0.65
        radius = max(widths) / 2 + max(rel_widths) / 2 + 0.7 + count * 0.12
        points.update({('e', 0): (-radius, 0), ('e', 1): (radius, 0)})
        for k in match.relations:
            points['d', k] = (0, (k - (count - 1) / 2) * step)
    elif match.motif_id == 'n-ary':
        radius = max(widths) / 2 + max(rel_widths) / 2 + 0.9
        for i in match.entities:
            angle = math.pi / 2 + i * 2 * math.pi / len(widths)
            points['e', i] = (radius * math.cos(angle), radius * math.sin(angle))
        points['d', 0] = (0, 0)
    elif match.motif_id == 'self-loop':
        # Up to four disjoint quadrants; larger families use the general search.
        if len(match.relations) > 4:
            return None
        points['e', 0] = (0, 0)
        for k, (sx, sy) in zip(match.relations, ((1, 1), (-1, -1), (-1, 1), (1, -1))):
            x, y = sx * (widths[0] / 2 + rel_widths[k] / 2 + 0.65), sy * (er.EH + er.DH + 0.6)
            points['d', k] = (x, 0)
            points['bend', k] = (x, y)
    else:
        return None
    # Attribute clusters extend outwards in an unused sector; width-aware fan.
    for k, widths_k in enumerate(attr_widths):
        if not widths_k:
            continue
        x, y = points['d', k]
        if match.motif_id == 'n-ary':
            # The three entities occupy 90/210/330 degrees; the lower sector is free.
            side = -1
        else:
            side = 1 if y >= 0 else -1
        total = sum(widths_k) + 0.18 * (len(widths_k) - 1)
        left = x - total / 2
        for i, width in enumerate(widths_k):
            points['a', k, i] = (left + width / 2, y + side * (er.DH / 2 + er.AH / 2 + 0.65))
            left += width + 0.18
    return points


def _self_candidates(model):
    """Distinct entity ports and outward attribute fans, bounded to four sides."""
    import er_generator as er
    count = len(model['rels'])
    if count > 4:
        return
    for gap, compact, curve in product((.38, .65), (False, True), (0, .6, 1.0)):
        if not compact and curve:
            continue
        points, ports = {('e', 0): (0, 0)}, {}
        for k in range(count):
            # Opposite sides first; three/four loops occupy distinct sides.
            angle = (0, math.pi, math.pi/2, -math.pi/2)[k]
            ux, uy = round(math.cos(angle)), round(math.sin(angle))
            vx, vy = -uy, ux
            ew, rw = model['ent_w'][0], model['rel_w'][k]
            widths = model['attr_w'][k]
            # Side-facing clusters stack by ellipse height, not text width.
            # Top/bottom clusters retain width-aware horizontal fans.
            spans = [er.AH] * len(widths) if compact and ux else widths
            spacing = .08 if compact else .18
            spread = sum(spans) + spacing * max(0, len(widths)-1)
            distance = (ew/2 + rw/2 if ux else er.EH/2 + er.DH/2) + gap
            # Attribute fans on adjacent sides need separate sectors.
            distance += max(0, spread/2 - .6) if count > 2 and not compact else 0
            if compact and uy and count > 2:
                side_height = max((len(a)*(er.AH+spacing) for a in model['attr_w'][:2]), default=0)
                distance = max(distance, side_height/2 + er.DH/2 + .3)
            dx, dy = distance*ux, distance*uy
            points['d', k] = (dx, dy)
            points['bend', k] = (dx, dy)  # topology placeholder, replaced by explicit ports
            for end, sign in enumerate((-1, 1)):
                ports[k, end] = (ux*ew/2 + vx*sign*(ew*.26 if uy else er.EH*.26),
                                 uy*er.EH/2 + vy*sign*(ew*.26 if uy else er.EH*.26))
            cursor = -spread/2
            for i, width in enumerate(widths):
                span = spans[i]
                tangent = cursor + span/2
                outward = (rw/2 + (max(widths)/2 if compact else width/2) if ux else er.DH/2 + er.AH/2) + (1.0 if compact else .45)
                if compact and ux and spread:
                    outward -= curve*max(widths)*(abs(tangent)/(spread/2))**1.5
                points['a', k, i] = (dx+ux*outward+vx*tangent, dy+uy*outward+vy*tangent)
                cursor += span+spacing
        yield points, ports


def choose_motif_scene(model, connections, page_width=None):
    """Return only a fully checked proposal; None means full general fallback."""
    import er_generator as er
    model = dict(model, rel_w=[max(er.DW, 1.4 * er.tw(r['name']) + .14) for r in model['rels']])
    candidates = []
    for match in detect_motifs(model):
        proposals = [(apply_motif_layout(model, match), None)]
        if match.motif_id == 'self-loop':
            proposals.extend(_self_candidates(model))
        for points, ports in proposals:
            if points is None:
                continue
            scene = er._planar_scene(model, points, connections)
            if ports:
                ends = {}
                diamonds = {b[5]: b for b in scene['boxes'] if b[4] == 'd'}
                for i, (k, entity, _) in enumerate(connections):
                    if entity < 0:
                        continue
                    end = ends.get(k, 0)
                    ends[k] = end+1
                    port = ports[k, end]
                    start = er._edge_port(points['d', k], port, diamonds[k])
                    scene['paths'][i] = (start, port)
            if not er._clear_planar_geometry(scene):
                continue
            labels = er.layout_cardinality_labels(model, scene, scene['paths'])
            if er._cardinality_conflicts(scene['boxes'], scene['paths'], labels):
                continue
            left, right, *_ = er._diagram_extents(scene['boxes'], scene['paths'], labels)
            if page_width is not None and right - left > page_width:
                continue
            scene.update(labels=labels, motif=match.motif_id,
                         quality=dict(planar=True, overlaps=0, boxHits=0, lineConflicts=0, labelConflicts=0))
            candidates.append(scene)
    return min(candidates, key=lambda s: er.overview_quality(s, s['paths'], page_width)[3]
               + 2*sum(map(er._path_bends, s['paths']))) if candidates else None


def compact_self_clusters(model, scene, deadline, page_width=None):
    """Move a relation and its attribute fan together; preserve entity ports.

    Search starts from the checked general scene, so a failed move loses nothing.
    Every accepted step must reduce area without adding bends or any conflict.
    """
    import er_generator as er
    if len(model['ents']) != 1 or not all(r['self'] for r in model['rels']):
        return scene
    def metrics(s):
        x0, x1, y0, y1 = er._diagram_extents(s['boxes'], s['paths'], s['labels'])
        return (x1-x0)*(y1-y0), sum(map(er._path_bends, s['paths']))
    best = scene
    for _ in range(3):
        changed = False
        for k in range(len(model['rels'])):
            d = next(b for b in best['boxes'] if b[4:] == ('d', k))
            ex, ey = best['ents'][0][:2]
            for fraction, axis in product((.25, .12, .06), ('both', 'x', 'y')):
                if time.monotonic() >= deadline:
                    return best
                dx, dy = fraction*(ex-d[0]), fraction*(ey-d[1])
                if axis == 'x':
                    dy = 0
                elif axis == 'y':
                    dx = 0
                trial = dict(best)
                trial['boxes'] = [(b[0]+dx, b[1]+dy, *b[2:]) if b[4] in ('d', 'a') and b[5] == k else b
                                  for b in best['boxes']]
                trial['paths'], trial['segs'] = [], []
                for seg, path in zip(best['segs'], best['paths']):
                    if seg[4] != k:
                        trial['segs'].append(seg)
                        trial['paths'].append(path)
                        continue
                    entity = seg[5] >= 0
                    trial['segs'].append((seg[0]+dx, seg[1]+dy,
                                          seg[2] if entity else seg[2]+dx,
                                          seg[3] if entity else seg[3]+dy, *seg[4:]))
                    trial['paths'].append(tuple((x, y) if entity and i == len(path)-1 else (x+dx, y+dy)
                                                for i, (x, y) in enumerate(path)))
                    if entity and len(path) > 2:
                        moved = list(trial['paths'][-1])
                        if abs(path[-2][1]-path[-1][1]) < 1e-6:
                            moved[-2] = (moved[-2][0], moved[-1][1])
                        elif abs(path[-2][0]-path[-1][0]) < 1e-6:
                            moved[-2] = (moved[-1][0], moved[-2][1])
                        trial['paths'][-1] = tuple(moved)
                if not er._clear_planar_geometry(trial):
                    continue
                trial['labels'] = er.layout_cardinality_labels(model, trial, trial['paths'])
                if er._cardinality_conflicts(trial['boxes'], trial['paths'], trial['labels']):
                    continue
                if page_width is not None:
                    x0, x1, *_ = er._diagram_extents(trial['boxes'], trial['paths'], trial['labels'])
                    if x1-x0 > page_width:
                        continue
                area, bends = metrics(trial)
                old_area, old_bends = metrics(best)
                if area < old_area-1e-6 and bends <= old_bends:
                    # Final drawing uses boxes/paths. Avoid retaining obsolete seed coordinates.
                    trial.pop('positions', None)
                    trial['motif'] = 'self-cluster-compaction'
                    best, changed = trial, True
                    break
        if not changed:
            break
    return best


def manual_self_scene(model, base, positions, relation_positions, attribute_positions=None):
    """Rebase checked motif geometry, retaining its fans and distinct ports."""
    import er_generator as er
    if len(model['ents']) != 1 or not all(r['self'] for r in model['rels']):
        return None
    old_entity = base['ents'][0]
    ex, ey = positions[0]
    entity_delta = ex-old_entity[0], ey-old_entity[1]
    shifts = {}
    for b in base['boxes']:
        if b[4] == 'd':
            x, y = relation_positions.get(b[5], b[:2])
            shifts[b[5]] = x-b[0], y-b[1]
    scene = dict(base)
    scene['ents'] = [(ex, ey, *old_entity[2:])]
    scene['boxes'] = []
    for b in base['boxes']:
        dx, dy = entity_delta if b[4] == 'e' else shifts[b[5]]
        scene['boxes'].append((b[0]+dx,b[1]+dy,*b[2:]))
    if attribute_positions is not None:
        counts = {}
        for bi, k, _ in scene['attrs']:
            index = counts.get(k, 0)
            counts[k] = index+1
            scene['boxes'][bi] = (*attribute_positions[k][index], *scene['boxes'][bi][2:])
    scene['paths'], scene['segs'] = [], []
    diamonds = {b[5]: b for b in scene['boxes'] if b[4] == 'd'}
    attr_indices = {}
    for seg, path in zip(base['segs'], base['paths']):
        dx, dy = shifts[seg[4]]
        entity = seg[5] >= 0
        tx, ty = entity_delta if entity else (dx, dy)
        scene['segs'].append((seg[0]+dx,seg[1]+dy,seg[2]+tx,seg[3]+ty,*seg[4:]))
        moved = [(x+dx,y+dy) for x,y in path]
        moved[-1] = (path[-1][0]+tx,path[-1][1]+ty)
        # Preserve the original distinct entity port; reclip only the diamond start.
        moved[0] = er._edge_port(diamonds[seg[4]][:2], moved[1], diamonds[seg[4]])
        scene['paths'].append(tuple(moved))
        if not entity and attribute_positions is not None:
            k = seg[4]
            index = attr_indices.get(k, 0)
            attr_indices[k] = index+1
            point = attribute_positions[k][index]
            box_index = [bi for bi, rel, _ in scene['attrs'] if rel == k][index]
            target = scene['boxes'][box_index]
            source = diamonds[k]
            scene['segs'][-1] = (*source[:2], *point, k, -1)
            scene['paths'][-1] = er._visible_path((source[:2], tuple(point)), source, target)
    scene.pop('positions', None)
    scene['P'] = positions
    scene['labels'] = er.layout_cardinality_labels(model, scene, scene['paths'])
    if (not er._clear_planar_geometry(scene)
            or er._cardinality_conflicts(scene['boxes'], scene['paths'], scene['labels'])):
        raise er.SpecError('微调后连线或标注产生冲突，请减小移动距离或恢复自动排版')
    scene['manual_preserved'] = True
    return scene
