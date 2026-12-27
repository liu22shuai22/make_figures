"""Tool catalog assembled from built-in plugins."""
from .plugins import catalog_tools
from .plugins.base import ToolDefinition, edit, schema

_schema = schema

CATALOG = catalog_tools()
AGENT_EDIT_KINDS = CATALOG["draft.agent_edit"].kinds

__all__ = ["CATALOG", "AGENT_EDIT_KINDS", "ToolDefinition", "edit", "schema", "_schema"]
