"""Numeric limits shared by API validation and the assistant runtime.

Keep in sync with frontend/src/limits.ts (see scripts/audit_code_health.py).
"""

# Workbench / generation describe box (also flow describe)
DESCRIBE_TEXT_MAX = 4000

# Single user message on /api/assistant/turn
ASSISTANT_MESSAGE_MAX = 200

# History items sent from the browser (AssistantHistoryItem)
ASSISTANT_CLIENT_HISTORY_TEXT_MAX = 400

# History rebuilt from session events (longer than client payload)
ASSISTANT_SESSION_HISTORY_TEXT_MAX = 800

ASSISTANT_TOPIC_MAX = 80

# Turn context: guest or client-supplied history
ASSISTANT_HISTORY_TURNS_LIMIT = 8

# Logged-in session: rebuilt from event log
ASSISTANT_SESSION_HISTORY_TURNS_LIMIT = 24

# GET /api/assistant/traces and UI execution record list
ASSISTANT_EXECUTION_RECORDS_MAX = 30

# Tool loop observation text passed back to the model
TOOL_OBSERVATION_MAX = 4000

# Shorter snippets in tool/MCP/skill error paths (matches client history item cap)
TOOL_ERROR_SNIPPET_MAX = ASSISTANT_CLIENT_HISTORY_TEXT_MAX

# MCP client payloads and registry field caps
MCP_TEXT_MAX = TOOL_OBSERVATION_MAX
MCP_REGISTRY_NAME_MAX = 80
MCP_REGISTRY_FIELD_TEXT_MAX = ASSISTANT_CLIENT_HISTORY_TEXT_MAX

# Assistant turn SSE streaming buffer
STREAM_SSE_BUFFER_MAX = 64000

# Skill import (keep frontend AssistantSkills.tsx in sync)
SKILL_MD_BYTES_MAX = 64_000
SKILL_ZIP_BYTES_MAX = 12_000_000