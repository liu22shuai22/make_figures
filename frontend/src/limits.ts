/**
 * Shared numeric limits — keep in sync with assistant/limits.py (scripts/audit_code_health.py).
 */
export const DESCRIBE_TEXT_MAX = 4000
/** @deprecated use DESCRIBE_TEXT_MAX */
export const DESCRIBE_LIMIT = DESCRIBE_TEXT_MAX

export const ASSISTANT_MESSAGE_MAX = 200
export const ASSISTANT_CLIENT_HISTORY_TEXT_MAX = 400
export const ASSISTANT_EXECUTION_RECORDS_MAX = 30

export const ASSISTANT_STREAM_PREVIEW_TEXT_MAX = 16000

export const SKILL_MD_BYTES_MAX = 64000
export const SKILL_ZIP_BYTES_MAX = 12_000_000