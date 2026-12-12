"""Safe local ER layout micro-benchmark (audit-only). Uses short time_limit; no DB."""
from __future__ import annotations

import json
import statistics
import time
from pathlib import Path

import er_generator as er
from er_generator import layout_er, normalize_spec

OUT = Path(__file__).with_name("er_layout_bench.json")
SIZES = [4, 8, 12, 16]
REPS = 5
WARMUP = 1
TIME_LIMIT = 2.0  # hard safety cap per call
EFFORT = 0.35


def make_model(n: int):
    entities = [{"name": f"E{i}", "attrs": ["*id", "name"]} for i in range(n)]
    relations = []
    for i in range(n - 1):
        relations.append({
            "name": f"R{i}",
            "a": f"E{i}",
            "b": f"E{i + 1}",
            "card": ["1", "m"],
            "attrs": [],
        })
    model = normalize_spec({"title": f"bench-{n}", "entities": entities, "relations": relations})
    # Match layout_overview preparation so layout_er has required widths.
    return dict(
        model,
        ent_w=[max(er.tw(e["name"]) + 0.34, 0.62) for e in model["ents"]],
        attr_w=[[er.tw(a) + 0.26 for a in r["attrs"]] for r in model["rels"]],
    )


def main():
    er.init_font(None)
    samples = []
    summary = []
    for n in SIZES:
        model = make_model(n)
        for _ in range(WARMUP):
            layout_er(model, effort=EFFORT, time_limit=TIME_LIMIT, parallel=False, _retry=False)
        times = []
        ok = True
        for rep in range(REPS):
            t0 = time.perf_counter()
            scene = layout_er(model, effort=EFFORT, time_limit=TIME_LIMIT, parallel=False, _retry=False)
            dt = (time.perf_counter() - t0) * 1000
            times.append(dt)
            if not scene or "P" not in scene:
                ok = False
            samples.append({"n": n, "m": n - 1, "rep": rep, "ms": dt, "pen": scene.get("pen") if scene else None})
        times_sorted = sorted(times)
        row = {
            "n": n,
            "relations": n - 1,
            "median_ms": round(statistics.median(times_sorted), 3),
            "min_ms": round(times_sorted[0], 3),
            "max_ms": round(times_sorted[-1], 3),
            "ok": ok,
            "time_limit_s": TIME_LIMIT,
            "effort": EFFORT,
        }
        summary.append(row)
        print(json.dumps(row, ensure_ascii=False))
    OUT.write_text(
        json.dumps(
            {
                "entry": "er_generator.py::layout_er",
                "sizes": SIZES,
                "reps": REPS,
                "warmup": WARMUP,
                "time_limit_s": TIME_LIMIT,
                "effort": EFFORT,
                "note": "Capped time_limit; empirical growth may flatten near budget.",
                "summary": summary,
                "samples": samples,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
