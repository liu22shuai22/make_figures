"""Verify conflict rejection using the real dense fixture and rendering worker."""
import json
from pathlib import Path
import tempfile
from time import perf_counter
from unittest.mock import patch

from fastapi.testclient import TestClient
import api
import auth
import request_limits
from benchmarks.usecase_fixtures import fixtures


def main():
    raw = next(raw for _, name, raw in fixtures() if name == 'dense-shared-24-cases')
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        with (patch.object(auth, 'DB_PATH', root / 'auth.db'),
              patch.object(request_limits, 'DB_PATH', root / 'limits.db')):
            auth._init_table()
            headers = {'Authorization': 'Bearer ' + auth.open_session('stage2-gate-test')}
            with TestClient(api.app) as client:
                started = perf_counter()
                response = client.post('/api/render-usecase?format=png', headers=headers, json=raw)
                payload = response.json()
                report = {'id': 'dense-shared-24-cases', 'status': response.status_code,
                          'seconds': round(perf_counter() - started, 3),
                          'layoutQuality': payload.get('layoutQuality'), 'detail': payload.get('detail'),
                          'hasOverview': 'overview' in payload}
    Path('benchmarks/usecase_stage2_gate_retest.json').write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False))
    assert report['status'] == 422, report
    assert not report['hasOverview'], report
    assert any((report['layoutQuality'].get(key) or 0) > 0
               for key in ('overlaps', 'hits', 'crossings', 'labelConflicts')), report


if __name__ == '__main__':
    main()
