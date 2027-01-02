"""Straight-line use-case placement for graphs the constructive layouts cannot clear.

Every node moves at once under one cost: node overlaps, lines through nodes and
nearly coincident lines are far more expensive than a clean crossing. Runs are
seeded and bounded by iteration count, so results do not depend on machine speed
unless the caller's deadline expires first.
"""
import math
import time

import numpy as np

NODE_OVERLAP = 60.0
NODE_HIT = 25.0
SHALLOW = 8.0
CROSSING = 2.0
START_TEMPERATURE = 0.6
RING_STEPS = 3000


class _Problem:
    def __init__(self, case_sizes, actor_sizes, links, deps, *, spacing):
        self.cases, self.actors = len(case_sizes), len(actor_sizes)
        self.size = np.array([*case_sizes, *actor_sizes], dtype=float)
        edges = [(self.cases + a, c) for a, c in links] + list(deps)
        self.a = np.array([e[0] for e in edges], dtype=int)
        self.b = np.array([e[1] for e in edges], dtype=int)
        self.links = len(links)
        self.spacing = spacing
        n, m = len(self.size), len(edges)
        self.ni, self.nj = np.triu_indices(n, 1)
        self.need = (self.size[self.ni] + self.size[self.nj]) / 2 + spacing
        ei, ej = np.triu_indices(m, 1)
        shared = ((self.a[ei] == self.a[ej]) | (self.a[ei] == self.b[ej])
                  | (self.b[ei] == self.a[ej]) | (self.b[ei] == self.b[ej]))
        self.ei, self.ej = ei[~shared], ej[~shared]
        self.si, self.sj = ei[shared], ej[shared]
        self.radius = self.size / 2 + 0.10
        self.foreign = np.ones((m, n), dtype=bool)
        self.foreign[np.arange(m), self.a] = False
        self.foreign[np.arange(m), self.b] = False

    def cost(self, pos):
        delta = np.abs(pos[self.ni] - pos[self.nj])
        depth = np.min(self.need - delta, axis=1)
        depth = depth[depth > 0]
        total = NODE_OVERLAP * (len(depth) * 0.2 + depth.sum())

        p, q = pos[self.a], pos[self.b]
        d = q - p
        length = np.hypot(d[:, 0], d[:, 1]) + 1e-9
        # Lines through unrelated nodes, in coordinates where each node is a unit disc.
        start = (p[:, None] - pos[None]) / self.radius[None]
        step = d[:, None] / self.radius[None]
        t = np.clip(-(start * step).sum(2) / ((step * step).sum(2) + 1e-12), 0, 1)
        nearest = start + step * t[..., None]
        distance = np.sqrt((nearest * nearest).sum(2))
        inside = (distance < 1) & self.foreign
        total += NODE_HIT * (inside.sum() * 0.4 + (1 - distance[inside]).sum())

        if len(self.ei):
            i, j = self.ei, self.ej
            cross = d[i, 0] * d[j, 1] - d[i, 1] * d[j, 0]
            r = p[j] - p[i]
            safe = np.where(np.abs(cross) < 1e-9, 1e-9, cross)
            u = (r[:, 0] * d[j, 1] - r[:, 1] * d[j, 0]) / safe
            v = (r[:, 0] * d[i, 1] - r[:, 1] * d[i, 0]) / safe
            hit = (u > 0) & (u < 1) & (v > 0) & (v < 1)
            sine = np.abs(cross[hit]) / (length[i[hit]] * length[j[hit]])
            total += CROSSING * hit.sum() + SHALLOW * np.clip(0.35 - sine, 0, None).sum() / 0.35
        if len(self.si):
            i, j = self.si, self.sj
            dot = (d[i] * d[j]).sum(1) * np.where((self.a[i] == self.a[j]) | (self.b[i] == self.b[j]), 1, -1)
            sine = np.abs(d[i, 0] * d[j, 1] - d[i, 1] * d[j, 0]) / (length[i] * length[j])
            total += SHALLOW * np.clip(0.12 - sine[dot > 0], 0, None).sum() / 0.12
        extent = pos.max(0) - pos.min(0)
        return float(total + 0.10 * length.sum() + 0.15 * (extent[0] / 1.5 + extent[1]))

    def crossings(self, pos):
        p, d = pos[self.a], pos[self.b] - pos[self.a]
        i, j = self.ei, self.ej
        cross = d[i, 0] * d[j, 1] - d[i, 1] * d[j, 0]
        r = p[j] - p[i]
        safe = np.where(np.abs(cross) < 1e-9, 1e-9, cross)
        u = (r[:, 0] * d[j, 1] - r[:, 1] * d[j, 0]) / safe
        v = (r[:, 0] * d[i, 1] - r[:, 1] * d[i, 0]) / safe
        return int(((u > 0) & (u < 1) & (v > 0) & (v < 1)).sum())

    def settle_actors(self, pos, side):
        """Keep actors outside the system boundary on their chosen side."""
        cases = pos[:self.cases, 0]
        half = self.size[:self.cases, 0] / 2
        left, right = (cases - half).min() - 1.35, (cases + half).max() + 1.35
        width = self.size[self.cases:, 0] / 2
        pos[self.cases:, 0] = np.where(side < 0, left - width, right + width)


def _ring_order(problem, links, deps, rng):
    """Order use cases on a ring: spectral angle first, then swaps that remove crossings."""
    n, cases = len(problem.size), problem.cases
    laplacian = np.zeros((n, n))
    for a, b in zip(problem.a, problem.b):
        laplacian[a, b] = laplacian[b, a] = -1
    np.fill_diagonal(laplacian, -laplacian.sum(1))
    vectors = np.linalg.eigh(laplacian)[1]
    second = vectors[:cases, min(2, n - 1)]
    order = np.argsort(np.arctan2(second, vectors[:cases, min(1, n - 1)]), kind="stable")
    angle = np.linspace(0, 2 * math.pi, cases, endpoint=False)
    ring = np.stack([np.sin(angle), -np.cos(angle)], 1)
    mean = np.zeros((problem.actors, cases))
    for a, c in links:
        mean[a, c] = 1
    mean /= np.maximum(mean.sum(1, keepdims=True), 1)

    def place(sequence):
        pos = np.zeros((n, 2))
        pos[sequence] = ring
        centers = mean @ pos[:cases]
        norm = np.hypot(centers[:, 0], centers[:, 1])[:, None]
        pos[cases:] = centers / np.maximum(norm, 1e-6) * 1.35
        return pos

    best = problem.crossings(place(order))
    for _ in range(RING_STEPS):
        i, j = rng.integers(cases, size=2)
        trial = np.insert(np.delete(order, i), j, order[i]) if rng.random() < 0.5 else order.copy()
        if trial is not order and np.array_equal(trial, order):
            trial[[i, j]] = trial[[j, i]]
        value = problem.crossings(place(trial))
        if value <= best:
            order, best = trial, value
    return place(order)


def arrange(case_sizes, actor_sizes, links, deps, *, seed=0, iterations=9000, spacing=0.45, deadline=math.inf):
    """Return (use-case positions, actor positions) as plain float pairs."""
    problem = _Problem(case_sizes, actor_sizes, links, deps, spacing=spacing)
    rng = np.random.default_rng(seed)
    n, cases = len(problem.size), problem.cases
    pos = _ring_order(problem, links, deps, rng)
    pos *= cases * (problem.size[:cases, 1].max() + spacing + 0.2) / math.pi
    side = np.where(pos[cases:, 0] < 0, -1, 1)
    problem.settle_actors(pos, side)
    current = problem.cost(pos)
    best, best_pos = current, pos.copy()
    hot, cold = START_TEMPERATURE, 0.05
    for step in range(iterations):
        if step % 64 == 0 and time.monotonic() >= deadline:
            break
        progress = step / iterations
        temperature = hot * (cold / hot) ** progress
        trial, trial_side = pos.copy(), side
        kind = rng.random()
        if kind < 0.30 and cases > 1:
            i, j = rng.choice(cases, 2, replace=False)
            trial[[i, j]] = trial[[j, i]]
        elif kind < 0.40 and problem.actors > 1:
            i, j = rng.choice(problem.actors, 2, replace=False)
            trial[[cases + i, cases + j]] = trial[[cases + j, cases + i]]
            trial_side = side.copy()
            trial_side[[i, j]] = trial_side[[j, i]]
        elif kind < 0.48 and problem.actors:
            i = rng.integers(problem.actors)
            trial_side = side.copy()
            trial_side[i] = -trial_side[i]
        else:
            i = rng.integers(n)
            reach = 2.5 * (1 - progress) + 0.12
            trial[i] += rng.normal(0, reach, 2)
        problem.settle_actors(trial, trial_side)
        value = problem.cost(trial)
        if value <= current or rng.random() < math.exp((current - value) / temperature):
            pos, side, current = trial, trial_side, value
            if value < best:
                best, best_pos = value, trial.copy()
    points = [(float(x), float(y)) for x, y in best_pos]
    return points[:cases], points[cases:]
