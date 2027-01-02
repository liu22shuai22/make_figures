"""Ratio-aware geometry candidates. Node sizes and font sizes never distort."""
import math
import time


def compact_reference_leaves(model, scene, deadline, ratio=None):
    """Bring reference leaves and relationship attributes near their parent.

    Unlike area-only search, shorten interior leaves even if they don't define
    the bounding frame. All connections remain in the same diagram.
    """
    import er_generator as er
    best = scene
    for _ in range(2):
        _, edges = er._overview_edges(best)
        adjacency = {}
        for index, (_, _, source, target, _) in enumerate(edges):
            adjacency.setdefault(source[:2], []).append((index, target))
            adjacency.setdefault(target[:2], []).append((index, source))
        leaves = [b for b in best['boxes'] if b[4] == 'a' or
                  (b[4] == 'e' and 'reference_to' in model['ents'][b[5]])]
        leaves.sort(key=lambda b: -sum(math.dist(a, c) for i, _ in adjacency.get(b[:2], [])
                                      for a, c in zip(best['paths'][i], best['paths'][i][1:])))
        changed = False
        for leaf in leaves:
            if len(adjacency.get(leaf[:2], [])) != 1:
                continue
            index, parent = adjacency[leaf[:2]][0]
            # Re-fetch boxes/edges: preceding accepted moves changed geometry.
            boxes, current_edges = er._overview_edges(best)
            leaf = next(b for b in boxes if b[4:] == leaf[4:] and b[:2] == leaf[:2])
            edge = current_edges[index]
            parent = edge[2] if edge[3][:2] == leaf[:2] else edge[3]
            angle = math.atan2(leaf[1]-parent[1], leaf[0]-parent[0])
            before = frame_metrics(best, ratio or 1)
            old_bends = sum(map(er._path_bends, best['paths']))
            for theta in [angle] + [i*math.pi/8 for i in range(16)]:
                if time.monotonic() >= deadline:
                    return best
                ux, uy = math.cos(theta), math.sin(theta)
                distance = min((parent[2]+leaf[2])/(2*abs(ux)) if abs(ux) > 1e-6 else math.inf,
                               (parent[3]+leaf[3])/(2*abs(uy)) if abs(uy) > 1e-6 else math.inf)+.25
                point = (parent[0]+distance*ux, parent[1]+distance*uy)
                trial = er._transform_overview(best, lambda p: point if tuple(p) == leaf[:2] else tuple(p))
                _, new_edges = er._overview_edges(trial)
                source, target = new_edges[index][2:4]
                trial['paths'] = list(best['paths'])
                trial['paths'][index] = er._visible_path((source[:2], target[:2]), source, target)
                if not er._clear_planar_geometry(trial):
                    continue
                trial['labels'] = er.layout_cardinality_labels(model, trial, trial['paths'])
                if er._cardinality_conflicts(trial['boxes'], trial['paths'], trial['labels']):
                    continue
                after = frame_metrics(trial, ratio or 1)
                if (after[1] <= before[1]+1e-6 and after[2] < before[2]-1e-6
                        and (ratio is None or after[0] <= before[0]+1e-6)
                        and sum(map(er._path_bends, trial['paths'])) <= old_bends):
                    best, changed = trial, True
                    break
        if not changed:
            break
    return best


def compact_chain_nodes(model, scene, deadline, ratio=None):
    """Shorten degree-2 chain segments without moving reference leaves.

    Long entity-relation chains stay readable only when interior nodes sit near
    the segment between their neighbors. Every accepted move keeps zero conflicts.
    """
    import er_generator as er
    best = scene
    for _ in range(3):
        _, edges = er._overview_edges(best)
        adjacency = {}
        for index, (_, _, source, target, _) in enumerate(edges):
            adjacency.setdefault(source[:2], []).append((index, target))
            adjacency.setdefault(target[:2], []).append((index, source))
        nodes = []
        for box in best['boxes']:
            if box[4] == 'a':
                continue
            if box[4] == 'e' and 'reference_to' in model['ents'][box[5]]:
                continue
            if len(adjacency.get(box[:2], [])) != 2:
                continue
            nodes.append(box)
        nodes.sort(key=lambda b: -sum(math.dist(a, c) for i, _ in adjacency.get(b[:2], [])
                                      for a, c in zip(best['paths'][i], best['paths'][i][1:])))
        changed = False
        for box in nodes:
            if time.monotonic() >= deadline:
                return best
            origin = tuple(box[:2])
            neighbors = [target[:2] for _, target in adjacency.get(origin, [])]
            if len(neighbors) != 2:
                continue
            mid = ((neighbors[0][0] + neighbors[1][0]) / 2, (neighbors[0][1] + neighbors[1][1]) / 2)
            before = frame_metrics(best, ratio or 1)
            old_bends = sum(map(er._path_bends, best['paths']))
            group = [box] + ([b for b in best['boxes'] if b[4] == 'a' and b[5] == box[5]] if box[4] == 'd' else [])
            for fraction in (0.35, 0.55, 0.75, 1.0):
                if time.monotonic() >= deadline:
                    return best
                point = (origin[0] + (mid[0] - origin[0]) * fraction,
                         origin[1] + (mid[1] - origin[1]) * fraction)
                dx, dy = point[0] - origin[0], point[1] - origin[1]
                moves = {tuple(item[:2]): (item[0] + dx, item[1] + dy) for item in group}
                trial = er._transform_overview(best, lambda p: moves.get(tuple(p), tuple(p)))
                _, old_edges = er._overview_edges(best)
                _, new_edges = er._overview_edges(trial)
                paths = []
                moved = set(moves)
                for path, old, new in zip(best['paths'], old_edges, new_edges):
                    source, target = new[2], new[3]
                    sm, tm = tuple(old[2][:2]) in moved, tuple(old[3][:2]) in moved
                    if sm == tm:
                        paths.append(tuple((x + dx, y + dy) for x, y in path) if sm else path)
                    elif len(path) == 2:
                        paths.append(er._visible_path((source[:2], target[:2]), source, target))
                    else:
                        start = (path[0][0] + dx, path[0][1] + dy) if sm else path[0]
                        end = (path[-1][0] + dx, path[-1][1] + dy) if tm else path[-1]
                        paths.append((start, *path[1:-1], end))
                trial['paths'] = paths
                if not er._clear_planar_geometry(trial):
                    continue
                trial['labels'] = er.layout_cardinality_labels(model, trial, trial['paths'])
                if er._cardinality_conflicts(trial['boxes'], trial['paths'], trial['labels']):
                    continue
                after = frame_metrics(trial, ratio or 1)
                if (after[2] < before[2] - 1e-6 and after[1] <= before[1] + 1e-6
                        and (ratio is None or after[0] <= before[0] + 1e-6)
                        and sum(map(er._path_bends, trial['paths'])) <= old_bends):
                    best, changed = trial, True
                    break
        if not changed:
            break
    return best


def frame_metrics(scene, ratio):
    import er_generator as er
    x0,x1,y0,y1 = er._diagram_extents(scene['boxes'], scene['paths'], scene['labels'])
    width, height = x1-x0, y1-y0
    framed_area = max(width/ratio, height)**2*ratio
    length = sum(sum(math.dist(a,b) for a,b in zip(p,p[1:])) for p in scene['paths'])
    return float(framed_area), float(width*height), float(length)


def fit_overview_ratio(model, scene, ratio, deadline):
    import er_generator as er
    best = scene
    original = frame_metrics(scene, ratio)
    bends = sum(map(er._path_bends, scene['paths']))
    x0,x1,y0,y1 = er._diagram_extents(scene['boxes'], scene['paths'], scene['labels'])
    current = (x1-x0)/(y1-y0)
    # Reductions first: avoid spreading nodes merely to fill the requested frame.
    for rotated in (False, True):
        oriented_ratio = 1/current if rotated else current
        factors = [(1,1), (min(1,ratio/oriented_ratio),1),
                   (1,min(1,oriented_ratio/ratio)),
                   (.8,1), (1,.8), (.65,1), (1,.65), (.85,.85)]
        for sx,sy in factors:
            if time.monotonic() >= deadline:
                return best
            def transform(point):
                x,y = point
                if rotated:
                    x,y = -y,x
                return sx*x,sy*y
            trial = er._transform_overview(scene, transform)
            if sum(map(er._path_bends, trial['paths'])) > bends or not er._clear_planar_geometry(trial):
                continue
            trial['labels'] = er.layout_cardinality_labels(model, trial, trial['paths'])
            if er._cardinality_conflicts(trial['boxes'],trial['paths'],trial['labels']):
                continue
            score = frame_metrics(trial, ratio)
            # Improve fixed-page readable scale while bounding density and long lines.
            if (score[0] < frame_metrics(best,ratio)[0]-1e-6
                    and score[1] <= original[1]*1.1 and score[2] <= original[2]*1.1):
                trial['aspectOptimized'] = True
                best = trial
    return best


def reinsert_nodes(model, scene, ratio, deadline):
    """Reinsert individual entities / relation fans and exchange entity slots.

    Connections keep their original meaning; every accepted drawing is checked.
    Used only by automatic layout, within the remaining render deadline.
    """
    import er_generator as er
    best = scene
    original = frame_metrics(scene, ratio or 1)
    metric = 0 if ratio else 1
    bends = sum(map(er._path_bends, scene['paths']))

    def proposal(moves):
        trial = er._transform_overview(best, lambda p: moves.get(tuple(p), tuple(p)))
        _, old_edges = er._overview_edges(best)
        _, new_edges = er._overview_edges(trial)
        paths = []
        for path, old, new in zip(best['paths'], old_edges, new_edges):
            source, target = new[2], new[3]
            if old[2][:2] == source[:2] and old[3][:2] == target[:2]:
                paths.append(path)
            else:
                middle = tuple(moves.get(tuple(p), tuple(p)) for p in path[1:-1])
                paths.append(er._visible_path((source[:2], *middle, target[:2]), source, target))
        trial['paths'] = paths
        return trial

    for _ in range(3):
        _, edges = er._overview_edges(best)
        neighbors = {}
        for _, _, source, target, _ in edges:
            neighbors.setdefault(source[:2], []).append(target[:2])
            neighbors.setdefault(target[:2], []).append(source[:2])
        boxes = best['boxes']
        nodes = [b for b in boxes if b[4] in ('e', 'd')]
        cx = sum(b[0] for b in nodes)/len(nodes)
        cy = sum(b[1] for b in nodes)/len(nodes)
        nodes.sort(key=lambda b: -math.dist(b[:2], (cx, cy)))
        accepted = False
        for box in nodes:
            origin = tuple(box[:2])
            adjacent = neighbors.get(origin, [])
            if not adjacent:
                continue
            ax = sum(p[0] for p in adjacent)/len(adjacent)
            ay = sum(p[1] for p in adjacent)/len(adjacent)
            group = [box] + ([b for b in boxes if b[4] == 'a' and b[5] == box[5]] if box[4] == 'd' else [])
            candidates = []
            # A simultaneous exchange can change node order without passing
            # through an occupied slot as coordinate descent would do.
            if box[4] == 'e':
                candidates.extend({origin: tuple(other[:2]), tuple(other[:2]): origin}
                                  for other in nodes if other[4] == 'e' and other[5] > box[5])
            targets = [(origin[0]+(ax-origin[0])*f, origin[1]+(ay-origin[1])*f)
                       for f in (.25, .5, .75)]
            # Reinsert on different sides of the neighborhood, keeping fan
            # members together rather than rotating text or resizing shapes.
            radius = max(box[2], box[3])+.3
            targets += [(ax+radius*math.cos(i*math.pi/4), ay+radius*math.sin(i*math.pi/4)) for i in range(8)]
            for tx, ty in targets:
                candidates.append({tuple(b[:2]): (b[0]+tx-origin[0], b[1]+ty-origin[1]) for b in group})
            for moves in candidates:
                if time.monotonic() >= deadline:
                    return best
                trial = proposal(moves)
                if sum(map(er._path_bends, trial['paths'])) > bends or not er._clear_planar_geometry(trial):
                    continue
                trial['labels'] = er.layout_cardinality_labels(model, trial, trial['paths'])
                if er._cardinality_conflicts(trial['boxes'], trial['paths'], trial['labels']):
                    continue
                score = frame_metrics(trial, ratio or 1)
                if (score[metric] < frame_metrics(best, ratio or 1)[metric]-1e-6
                        and score[1] <= original[1] and score[2] <= original[2]+1e-6):
                    best, accepted = trial, True
                    break
            if accepted:
                break
        if not accepted:
            break
    return best


def compact_branches(model, scene, ratio, deadline):
    """Move connected branches as rigid groups; never resize or split nodes."""
    import er_generator as er
    best = scene
    original = frame_metrics(scene, ratio or 1)
    bends = sum(map(er._path_bends, scene['paths']))

    def cost(candidate):
        metrics = frame_metrics(candidate, ratio or 1)
        return metrics[0] if ratio else metrics[1]

    for _ in range(2):
        centers = {tuple(b[:2]): tuple(b[:2]) for b in best['boxes']}
        links = [(tuple(s[:2]), tuple(s[2:4])) for s in best['segs']]
        groups = [(anchor, group) for anchor, _, group in er._bridge_branches(centers, links)]
        groups += er._pivot_groups(centers, links)
        changed = False
        for anchor, members in groups:
            if time.monotonic() >= deadline:
                return best
            group = set(members)
            cx = sum(p[0] for p in group)/len(group)
            cy = sum(p[1] for p in group)/len(group)
            for fraction in (.2, .4, .6):
                for axis in ('both', 'x', 'y', -45, 45, -90, 90, 180):
                    if time.monotonic() >= deadline:
                        return best
                    dx = (anchor[0]-cx)*fraction if axis != 'y' else 0
                    dy = (anchor[1]-cy)*fraction if axis != 'x' else 0
                    if isinstance(axis, int):
                        angle = math.radians(axis)
                        vx, vy = cx-anchor[0], cy-anchor[1]
                        radius = 1-fraction
                        dx = anchor[0]+radius*(vx*math.cos(angle)-vy*math.sin(angle))-cx
                        dy = anchor[1]+radius*(vx*math.sin(angle)+vy*math.cos(angle))-cy
                    def move(point):
                        return (point[0]+dx, point[1]+dy) if tuple(point) in group else tuple(point)
                    trial = er._transform_overview(best, move)
                    _, old_edges = er._overview_edges(best)
                    _, new_edges = er._overview_edges(trial)
                    paths = []
                    for path, old, new in zip(best['paths'], old_edges, new_edges):
                        source, target = old[2], old[3]
                        ns, nt = new[2], new[3]
                        sm, tm = tuple(source[:2]) in group, tuple(target[:2]) in group
                        if sm == tm:
                            paths.append(tuple((x+dx, y+dy) for x,y in path) if sm else path)
                        elif len(path) == 2:
                            paths.append(er._visible_path((ns[:2], nt[:2]), ns, nt))
                        else:
                            start = (path[0][0]+dx, path[0][1]+dy) if sm else path[0]
                            end = (path[-1][0]+dx, path[-1][1]+dy) if tm else path[-1]
                            paths.append((start, *path[1:-1], end))
                    trial['paths'] = paths
                    if sum(map(er._path_bends, paths)) > bends or not er._clear_planar_geometry(trial):
                        continue
                    trial['labels'] = er.layout_cardinality_labels(model, trial, paths)
                    if er._cardinality_conflicts(trial['boxes'], paths, trial['labels']):
                        continue
                    metrics = frame_metrics(trial, ratio or 1)
                    if (cost(trial) < cost(best)-1e-6 and metrics[1] <= original[1]
                            and metrics[2] <= original[2]+1e-6):
                        best, changed = trial, True
                        # Group coordinates came from the previous scene. Rebuild
                        # them before another accepted move.
                        break
                else:
                    continue
                break
            if changed:
                break
        if not changed:
            break
    return best
