"""Split render time into process start, fonts, layout, encoding, and collision scoring.

Does not overwrite benchmarks/er_baseline.json. Report-only.
"""
import argparse
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
from time import perf_counter

from benchmarks.er_fixtures import fixtures as er_fixtures
from benchmarks.usecase_fixtures import fixtures as usecase_fixtures


ROOT = Path(__file__).resolve().parent
CASES = (
    ('er-small', 'er', 'examples/course-selection.json'),
    ('er-chain', 'er', None),
    ('er-stress', 'er', None),
    ('usecase-small', 'usecase', 'examples/library-usecase.json'),
    ('usecase-dense', 'usecase', None),
)


def load_case(case_id, kind, path):
    if path:
        return json.loads((ROOT / path).read_text(encoding='utf-8'))
    if kind == 'er':
        wanted = {'er-chain': 'chain-8', 'er-stress': 'hub-20-30'}[case_id]
        return next(raw for _, name, raw in er_fixtures() if name == wanted)
    return next(raw for _, name, raw in usecase_fixtures() if name == 'dense-shared-24-cases')


def wrap_timer(module, name, bucket, key):
    original = getattr(module, name)

    def wrapped(*args, **kwargs):
        started = perf_counter()
        try:
            return original(*args, **kwargs)
        finally:
            bucket[key] = bucket.get(key, 0.0) + (perf_counter() - started)

    setattr(module, name, wrapped)
    return original


def measure_inprocess(kind, spec):
    os.environ.setdefault('MPLBACKEND', 'Agg')
    import api
    import er_generator as er
    import usecase_generator as uc

    phases = {}
    started = perf_counter()
    api.check_render_fonts()
    er.init_font(None)
    phases['fontSeconds'] = round(perf_counter() - started, 4)

    layout_bucket = {}
    originals = [
        (er, 'layout_overview', wrap_timer(er, 'layout_overview', layout_bucket, 'layout')),
        (uc, 'layout_usecase', wrap_timer(uc, 'layout_usecase', layout_bucket, 'layout')),
    ]
    request = {'kind': kind, 'spec': spec, 'format': 'png', 'aspect': 'auto'}
    started = perf_counter()
    try:
        if kind == 'usecase':
            payload = api.render_usecase_in_worker(request)
        else:
            payload = api.render_in_worker(request)
    finally:
        for module, name, original in originals:
            setattr(module, name, original)
    total = perf_counter() - started
    layout_seconds = layout_bucket.get('layout', 0.0)
    encode_seconds = max(0.0, total - layout_seconds)

    collision = {}
    scoring_originals = [
        (er, 'collisions', wrap_timer(er, 'collisions', collision, 'collisions')),
        (er, '_path_crosses', wrap_timer(er, '_path_crosses', collision, 'pathCrosses')),
        (er, 'overview_quality', wrap_timer(er, 'overview_quality', collision, 'overviewQuality')),
        (er, 'layout_overview', wrap_timer(er, 'layout_overview', collision, 'layout')),
        (uc, 'layout_usecase', wrap_timer(uc, 'layout_usecase', collision, 'layout')),
    ]
    try:
        if kind == 'usecase':
            api.render_usecase_in_worker(request)
        else:
            api.render_in_worker(request)
    finally:
        for module, name, original in scoring_originals:
            setattr(module, name, original)
    scoring = collision.get('collisions', 0.0) + collision.get('pathCrosses', 0.0) + collision.get('overviewQuality', 0.0)
    wrapped_layout = collision.get('layout', 0.0)
    row = {
        **phases,
        'inprocessSeconds': round(total, 4),
        'layoutSeconds': round(layout_seconds, 4),
        'encodeSeconds': round(encode_seconds, 4),
        'collisionSeconds': round(collision.get('collisions', 0.0), 4),
        'pathCrossSeconds': round(collision.get('pathCrosses', 0.0), 4),
        'overviewQualitySeconds': round(collision.get('overviewQuality', 0.0), 4),
        'scoringShareOfLayout': round(scoring / wrapped_layout, 4) if wrapped_layout else None,
        'layoutQuality': payload.get('layoutQuality'),
    }
    if 'error' in payload:
        row['error'] = payload['error']
    else:
        row['pngBytes'] = len(payload['overview']['url'])
    return row


def measure_subprocess(kind, spec):
    import api
    request = api.render_request_body(spec, 'png', kind=kind)
    started = perf_counter()
    spawn_started = perf_counter()
    proc = subprocess.Popen(api.render_worker_command(), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE,
                            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0) if sys.platform == 'win32' else 0)
    spawn_seconds = perf_counter() - spawn_started
    try:
        stdout, stderr = proc.communicate(request, timeout=api.RENDER_WORKER_TIMEOUT)
    except subprocess.TimeoutExpired:
        proc.kill()
        stdout, stderr = proc.communicate()
        return {'error': 'timeout', 'spawnSeconds': round(spawn_seconds, 4),
                'subprocessSeconds': round(perf_counter() - started, 4)}
    elapsed = perf_counter() - started
    payload = json.loads(stdout.decode('utf-8')) if stdout else {}
    return {
        'spawnSeconds': round(spawn_seconds, 4),
        'subprocessSeconds': round(elapsed, 4),
        'workerExit': proc.returncode,
        'workerError': payload.get('error'),
        'stderrTail': stderr[-400:].decode('utf-8', errors='replace') if proc.returncode else '',
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'benchmarks/render_phases.json')
    parser.add_argument('--skip-subprocess', action='store_true')
    args = parser.parse_args()
    rows = []
    for case_id, kind, path in CASES:
        spec = load_case(case_id, kind, path)
        row = {'id': case_id, 'kind': kind}
        print(f'profiling {case_id}...', flush=True)
        row.update(measure_inprocess(kind, spec))
        if not args.skip_subprocess:
            row.update(measure_subprocess(kind, spec))
            if row.get('subprocessSeconds') and row.get('inprocessSeconds'):
                row['processOverheadSeconds'] = round(row['subprocessSeconds'] - row['inprocessSeconds'], 4)
        rows.append(row)
        print(json.dumps(row, ensure_ascii=False), flush=True)
    report = {
        'profile': 'render-phases-v1',
        'environment': {'system': platform.system(), 'python': platform.python_version()},
        'cases': rows,
        'reportOnly': True,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
