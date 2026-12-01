"""Paired ablation of dense search, using real layout workers, no model/API mocks."""
import argparse
import contextlib
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch

from benchmarks.usecase_generalization_fixtures import fixtures


def summarize_pairs(pairs):
    summary = {mode: {'completed': 0, 'drawable': 0, 'timeouts': 0, 'errors': 0}
               for mode in ('control', 'candidate')}
    summary.update(geometryImproved=0, geometryUnchanged=0, geometryWorsened=0,
                   individualMeasureWorse=0, areaIncreased=0, comparablePairs=0)
    for pair in pairs:
        for mode in ('control', 'candidate'):
            row = pair[mode]
            summary[mode]['completed'] += 'quality' in row
            summary[mode]['drawable'] += bool(row.get('drawable'))
            summary[mode]['timeouts'] += 'timeoutSeconds' in row
            summary[mode]['errors'] += 'error' in row and 'timeoutSeconds' not in row
        old, new = pair['control'], pair['candidate']
        if 'quality' not in old or 'quality' not in new:
            continue
        summary['comparablePairs'] += 1
        def geometric(row):
            q = row['quality']
            return q['overlaps'], q['boxHits'] + q['lineConflicts']
        key = ('geometryImproved' if geometric(new) < geometric(old) else
               'geometryWorsened' if geometric(new) > geometric(old) else 'geometryUnchanged')
        summary[key] += 1
        summary['individualMeasureWorse'] += any(new['quality'][k] > old['quality'][k] for k in old['quality'])
        summary['areaIncreased'] += new['area'] > old['area']
    return summary


def worker(name, mode, safe_compression=False):
    import er_generator as er
    import usecase_generator as uc
    uc.USECASE_SAFE_COMPRESSION = safe_compression
    from benchmark_usecase import measure
    group, _, raw = next(entry for entry in fixtures() if entry[1] == name)
    with contextlib.redirect_stdout(io.StringIO()):
        er.init_font(None)
        # Deliberately disable only the new search for the control group.
        # Everything else (geometry, validation, routing) remains the real engine.
        with (patch.object(uc, '_dense_usecase_candidates', side_effect=lambda model, scene, **kw: scene)
              if mode == 'control' else contextlib.nullcontext()):
            row = measure(group, name, raw)
    if 'quality' in row:
        row['area'] = round(row['width'] * row['height'], 3)
        row['drawable'] = not any(row['quality'].values())
    print(json.dumps(row, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--worker', nargs=2, metavar=('CASE', 'MODE'))
    parser.add_argument('--output', type=Path, default=Path('benchmarks/usecase_generalization.json'))
    parser.add_argument('--safe-compression', action='store_true')
    args = parser.parse_args()
    if args.worker:
        worker(*args.worker, safe_compression=args.safe_compression)
        return
    entries = list(fixtures())
    report = {'fixtureDigest': hashlib.sha256(json.dumps(entries, ensure_ascii=False, sort_keys=True).encode()).hexdigest(),
              'sourceDigest': hashlib.sha256(Path('usecase_generator.py').read_bytes()).hexdigest(),
              'control': 'dense search disabled; all other code unchanged', 'pairs': [], 'reportOnly': True,
              'safeCompression': args.safe_compression}
    for index, (_, name, _) in enumerate(entries):
        pair = {'id': name}
        for mode in (('control', 'candidate') if index % 2 == 0 else ('candidate', 'control')):
            try:
                command = [sys.executable, '-X', 'utf8', __file__, '--worker', name, mode]
                if args.safe_compression:
                    command.append('--safe-compression')
                result = subprocess.run(command,
                                        capture_output=True, text=True, encoding='utf-8', timeout=55)
                if result.returncode:
                    row = {'error': 'layout worker failed', 'returncode': result.returncode}
                else:
                    row = json.loads(result.stdout)
            except subprocess.TimeoutExpired:
                row = {'error': 'layout worker timed out', 'timeoutSeconds': 55}
            pair[mode] = row
            print(json.dumps({'id': name, 'mode': mode, **row}, ensure_ascii=False), flush=True)
        report['pairs'].append(pair)
        report['summary'] = summarize_pairs(report['pairs'])
        args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
