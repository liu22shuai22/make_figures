"""Column layout for shared use cases, with a path search for lines that must go around.

With use cases in one column and actors on both sides, straight links stay clear when
neighbouring actors share neighbouring cases. Links that break this order are left out
and then led through any free corridor, for example behind another actor.
"""
import heapq
import math

import numpy as np

CELL = 0.1
CLEARANCE = 0.14


def _distance_to_line(xs, ys, line):
    ax, ay, bx, by = line
    dx, dy = bx - ax, by - ay
    squared = dx * dx + dy * dy
    t = np.clip(((xs - ax) * dx + (ys - ay) * dy) / squared, 0, 1) if squared else 0.0
    return np.hypot(xs - ax - t * dx, ys - ay - t * dy)


def find_path(start, target, lines, near_start, ellipses, rects, region):
    """Return points from start to the target ellipse, or None when it is walled in.

    near_start holds lines leaving the same point; they only block away from it.
    region is (left, top, right, bottom), the area the line may use.
    """
    left, top, right, bottom = region
    xs = np.arange(left, right + CELL, CELL)
    ys = np.arange(top, bottom + CELL, CELL)
    gx, gy = np.meshgrid(xs, ys)
    blocked = np.zeros(gx.shape, dtype=bool)
    for line in lines:
        blocked |= _distance_to_line(gx, gy, line) < CLEARANCE
    from_start = np.hypot(gx - start[0], gy - start[1])
    for line in near_start:
        blocked |= (_distance_to_line(gx, gy, line) < CLEARANCE) & (from_start > 0.45)
    for x, y, w, h in ellipses:
        blocked |= ((gx - x) / (w / 2 + CLEARANCE)) ** 2 + ((gy - y) / (h / 2 + CLEARANCE)) ** 2 < 1
    for x, y, w, h in rects:
        blocked |= (np.abs(gx - x) < w / 2 + 0.08) & (np.abs(gy - y) < h / 2 + 0.08)
    tx, ty, tw, th = target
    blocked &= ~(from_start < CELL)
    goal = (((gx - tx) / (tw / 2 + 0.1)) ** 2 + ((gy - ty) / (th / 2 + 0.1)) ** 2 < 1) & ~blocked

    def cell(point):
        return (min(len(ys) - 1, max(0, round((point[1] - top) / CELL))),
                min(len(xs) - 1, max(0, round((point[0] - left) / CELL))))

    source = cell(start)
    steps = [(dy, dx, math.hypot(dx, dy)) for dy in (-1, 0, 1) for dx in (-1, 0, 1) if dx or dy]
    best = np.full(blocked.shape, math.inf)
    best[source] = 0.0
    parent = {}
    queue = [(0.0, source)]
    found = None
    while queue:
        cost, here = heapq.heappop(queue)
        if cost > best[here]:
            continue
        if goal[here]:
            found = here
            break
        row, col = here
        for dy, dx, length in steps:
            r, c = row + dy, col + dx
            if not (0 <= r < len(ys) and 0 <= c < len(xs)) or blocked[r, c]:
                continue
            value = cost + length * CELL
            if value < best[r, c] - 1e-9:
                best[r, c] = value
                parent[r, c] = here
                heapq.heappush(queue, (value, (r, c)))
    if found is None:
        return None
    cells = [found]
    while cells[-1] in parent:
        cells.append(parent[cells[-1]])
    points = [start, *((float(xs[c]), float(ys[r])) for r, c in reversed(cells[:-1]))]

    def visible(a, b):
        samples = max(2, int(math.dist(a, b) / (CELL / 2)) + 1)
        t = np.linspace(0, 1, samples)
        rows = np.clip(np.rint((a[1] + (b[1] - a[1]) * t - top) / CELL).astype(int), 0, len(ys) - 1)
        cols = np.clip(np.rint((a[0] + (b[0] - a[0]) * t - left) / CELL).astype(int), 0, len(xs) - 1)
        return not blocked[rows, cols].any()

    path, index = [points[0]], 0
    while index < len(points) - 1:
        index = next(k for k in range(len(points) - 1, index, -1)
                     if k == index + 1 or visible(points[index], points[k]))
        path.append(points[index])
    return path


def column_order(cases, actors, links, deps, *, seed=0, steps=4000):
    """Return (case order, side per actor, links to lead around) with few order conflicts."""
    rng = np.random.default_rng(seed)
    la = np.array([a for a, _ in links], dtype=int)
    lc = np.array([c for _, c in links], dtype=int)
    da = np.array([a for a, _ in deps], dtype=int)
    db = np.array([b for _, b in deps], dtype=int)
    member = np.zeros((actors, cases))
    member[la, lc] = 1
    member /= np.maximum(member.sum(1, keepdims=True), 1)
    first, second = np.triu_indices(len(links), 1)

    def clashes(order, side):
        rank = np.empty(cases)
        rank[order] = np.arange(cases)
        # A median keeps one far-away link from dragging the actor out of its group.
        height = np.array([np.median(rank[lc[la == a]]) if (la == a).any() else 0.0 for a in range(actors)])
        a, b = la[first], la[second]
        same = (side[a] == side[b]) & (a != b)
        gap = height[a] - height[b] + 1e-3 * (a - b)
        return rank, same & (gap * (rank[lc[first]] - rank[lc[second]]) < 0)

    def led_around(clash):
        around = []
        while clash.any():
            load = np.bincount(first[clash], minlength=len(links)) + np.bincount(second[clash], minlength=len(links))
            worst = int(load.argmax())
            around.append(worst)
            clash = clash & (first != worst) & (second != worst)
        return around

    def cost(order, side):
        rank, clash = clashes(order, side)
        around = led_around(clash)
        # Only the ends of the column are open to a line that comes from outside.
        depth = sum(min(rank[lc[i]], cases - 1 - rank[lc[i]]) for i in around)
        apart = np.abs(rank[da] - rank[db]) - 1
        reach = np.abs(rank[lc] - (member @ rank)[la])
        return 2.0 * len(around) + 0.6 * depth + 0.1 * clash.sum() + 3.0 * np.minimum(apart, 3).sum() + 0.02 * reach.sum()

    graph = np.zeros((cases, cases))
    for a in range(actors):
        linked = lc[la == a]
        graph[np.ix_(linked, linked)] += 1
    graph[da, db] += 2
    graph[db, da] += 2
    np.fill_diagonal(graph, 0)
    vectors = np.linalg.eigh(np.diag(graph.sum(1)) - graph)[1]
    order = np.argsort(vectors[:, min(1, cases - 1)], kind="stable")
    rank = np.empty(cases)
    rank[order] = np.arange(cases)
    side = np.empty(actors, dtype=int)
    side[np.argsort(member @ rank, kind="stable")] = np.where(np.arange(actors) % 2, 1, -1)
    current = cost(order, side)
    best = (current, order, side)
    for step in range(steps):
        trial, trial_side = order, side
        if rng.random() < 0.8:
            size = int(rng.integers(1, 4))
            start = int(rng.integers(0, max(1, cases - size + 1)))
            block, rest = order[start:start + size], np.delete(order, np.s_[start:start + size])
            if rng.random() < 0.3:
                block = block[::-1]
            trial = np.insert(rest, int(rng.integers(0, len(rest) + 1)), block)
        else:
            trial_side = side.copy()
            trial_side[rng.integers(actors)] *= -1
        value = cost(trial, trial_side)
        temperature = 1.5 * (0.03 / 1.5) ** (step / steps)
        if value <= current or rng.random() < math.exp((current - value) / temperature):
            order, side, current = trial, trial_side, value
            if value < best[0]:
                best = (value, order, side)
    _, order, side = best
    _, clash = clashes(order, side)
    return [int(i) for i in order], [int(i) for i in side], led_around(clash)
