"""Sequence draft operations."""
from ..base import Plugin
from ...ops import sequence

PLUGIN = Plugin(
    name="ops-sequence",
    kind="sequence",
    ops=sequence,
    ui_cards=("changeset",),
)
