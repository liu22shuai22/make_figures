"""Manuscript tools used by Skill Agent."""
from ..base import Plugin

PLUGIN = Plugin(
    name="paper",
    runtime_tools=("paper.list", "paper.open", "paper.create", "paper.write", "paper.append"),
)
