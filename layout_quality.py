"""Stable, JSON-native quality vocabulary; unknown measurements are null, never zero."""
import math


def layout_quality(raw=None):
    raw = raw or {}
    aliases = {'overlaps': 'overlaps', 'hits': 'boxHits', 'crossings': 'lineConflicts',
               'pen': 'pen', 'labelConflicts': 'labelConflicts'}
    result = {}
    for key, alias in aliases.items():
        value = raw.get(key, raw.get(alias))
        result[key] = float(value) if value is not None and math.isfinite(float(value)) else None
        if result[key] is not None and result[key].is_integer():
            result[key] = int(result[key])
    return result
