"""Flowchart draft operations."""
from ..base import Plugin
from ...ops import flow

PLUGIN = Plugin(
    name="ops-flow",
    kind="flow",
    ops=flow,
    ui_cards=("changeset",),
)
