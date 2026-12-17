"""One-off: build en->ja map for appLocale (requires network)."""
from __future__ import annotations

import json
import re
import time
from pathlib import Path

try:
    from deep_translator import GoogleTranslator
except ImportError:
    raise SystemExit("pip install deep-translator")

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "src" / "appLocale.ts"
OUT = ROOT / "src" / "generated" / "enJa.json"

text = APP.read_text(encoding="utf-8")
start = text.index("en: {")
end = text.rindex("} as const")
block = text[start:end]
strs = sorted({m.group(1).replace("\\'", "'") for m in re.finditer(r"'((?:\\'|[^'])*)'", block)})
print("strings", len(strs))

t = GoogleTranslator(source="en", target="ja")
mapping: dict[str, str] = {}
for i, s in enumerate(strs):
    if not s.strip() or re.match(r"^[A-Za-z0-9_.· \-+/:()]+$", s) and " " not in s.strip():
        mapping[s] = s
        continue
    if s in mapping:
        continue
    for attempt in range(3):
        try:
            mapping[s] = t.translate(s[:4500])
            break
        except Exception as e:
            print("retry", attempt, s[:40], e)
            time.sleep(1.5 * (attempt + 1))
    else:
        mapping[s] = s
    if (i + 1) % 25 == 0:
        print("done", i + 1, "/", len(strs))
        time.sleep(0.4)

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(mapping, ensure_ascii=False, indent=2), encoding="utf-8")
print("wrote", OUT)