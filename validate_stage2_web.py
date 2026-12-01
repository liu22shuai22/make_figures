"""Manual stage-2 acceptance: real ASGI routes and rendering subprocesses, no model service."""
import base64
import json
from pathlib import Path
import tempfile
from time import perf_counter
from unittest.mock import patch
from fastapi.testclient import TestClient
import api
import auth
import request_limits
from benchmarks.er_fixtures import fixtures


def main():
    output = Path('benchmarks/stage2_web')
    output.mkdir(parents=True, exist_ok=True)
    results = []
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        with patch.object(auth, 'DB_PATH', root / 'auth.db'), patch.object(request_limits, 'DB_PATH', root / 'limits.db'):
            auth._init_table()
            headers = {'Authorization': 'Bearer ' + auth.open_session('stage2-validation')}
            with TestClient(api.app) as client:
                for group, name, raw in fixtures():
                    if group != 'stress':
                        continue
                    start = perf_counter()
                    response = client.post('/api/render?format=png', headers=headers, json=raw)
                    payload = response.json()
                    row = {'id': name, 'status': response.status_code, 'seconds': round(perf_counter() - start, 3),
                           'layoutQuality': payload.get('layoutQuality'), 'detail': payload.get('detail')}
                    if response.status_code == 200:
                        data = base64.b64decode(payload['overview']['url'].split(',', 1)[1])
                        assert data.startswith(b'\x89PNG\r\n\x1a\n')
                        (output / (name + '.png')).write_bytes(data)
                        row['pngBytes'] = len(data)
                    results.append(row)
                    print(json.dumps(row, ensure_ascii=False), flush=True)
    (output / 'report.json').write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
    if any(r['status'] != 200 or any(r['layoutQuality'].get(k) != 0 for k in ('overlaps', 'hits', 'crossings', 'labelConflicts')) for r in results):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
