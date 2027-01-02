"""Skill package schema: review, diagram agent, and general agent (Claude-compatible)."""
from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .catalog import CATALOG
from .plugins import runtime_tools

AGENT_PRODUCT_TOOLS = frozenset({
    'draft.propose_rename',
    'draft.propose_attribute',
    'draft.propose_delete_attribute',
    'draft.propose_cardinality',
    'draft.propose_link',
    'draft.propose_node',
    'draft.open_review',
})
_RUNTIME = runtime_tools()
AGENT_PAPER_TOOLS = frozenset(name for name in _RUNTIME if name.startswith('paper.'))
AGENT_REF_TOOLS = frozenset(name for name in _RUNTIME if name.startswith('skill.'))
AGENT_LIT_TOOLS = frozenset(name for name in _RUNTIME if name == 'lit.fetch')
AGENT_RUNTIME_TOOLS = frozenset({'finish'}) | _RUNTIME
ALLOWED_AGENT_TOOLS = AGENT_PRODUCT_TOOLS | AGENT_RUNTIME_TOOLS
DIAGRAM_KINDS = frozenset({'er', 'usecase', 'sequence', 'flow'})
_SCRIPT_SUFFIXES = ('.py', '.js', '.mjs', '.sh')


def entrypoint_path_ok(path: str) -> bool:
    text = path.replace('\\', '/').strip().lstrip('/')
    if not text or '..' in text.split('/') or not all(part for part in text.split('/')):
        return False
    if text.startswith('scripts/'):
        return True
    if text.startswith('references/') and '/scripts/' in text:
        lower = text.lower()
        return lower.endswith(_SCRIPT_SUFFIXES) and not lower.endswith('.ps1')
    return False


class SkillPermissions(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    exec: bool = False
    network: bool = False


class SkillEntrypoint(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    path: str = Field(min_length=1, max_length=240)
    runtime: str = Field(default='sh', min_length=1, max_length=32)

    @field_validator('path')
    @classmethod
    def scripts_only(cls, value: str) -> str:
        text = value.replace('\\', '/').strip().lstrip('/')
        if not entrypoint_path_ok(text):
            raise ValueError('entrypoints.path 须为 scripts/ 或 references/**/scripts/*.{py,js,sh}')
        return text

    @field_validator('runtime')
    @classmethod
    def known_runtime(cls, value: str) -> str:
        allowed = {'sh', 'bash', 'python', 'python3', 'node', 'nodejs'}
        key = value.strip().lower()
        if key not in allowed:
            raise ValueError('runtime 仅支持 sh/bash/python/node')
        return 'node' if key == 'nodejs' else ('python' if key == 'python3' else key)


class SkillPackage(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    schema_version: Literal[1, 2] = 1
    id: str = Field(pattern=r'^[a-z][a-z0-9-]{2,63}$')
    name: str = Field(min_length=1, max_length=60)
    version: str = Field(pattern=r'^\d+\.\d+\.\d+$')
    description: str = Field(min_length=1, max_length=1024)
    diagram_kind: Literal['er', 'usecase', 'sequence', 'flow'] | None = None
    triggers: list[str] = Field(min_length=1, max_length=8)
    instructions: str = Field(min_length=1, max_length=48000)
    tool: Literal['draft.review_skill'] = 'draft.review_skill'
    mode: Literal['review', 'agent'] = 'review'
    tools: list[str] = Field(default_factory=list, max_length=32)
    permissions: SkillPermissions = Field(default_factory=SkillPermissions)
    entrypoints: list[SkillEntrypoint] = Field(default_factory=list, max_length=64)
    has_scripts: bool = False

    @field_validator('triggers')
    @classmethod
    def trigger_lengths(cls, value: list[str]) -> list[str]:
        if any(not t.strip() or len(t) > 60 for t in value):
            raise ValueError('触发词长度须为 1–60 字')
        return value

    @model_validator(mode='after')
    def validate_mode(self):
        if self.mode == 'review':
            if self.diagram_kind is None:
                raise ValueError('review 模式必须指定 diagram_kind')
            if self.tools or self.entrypoints or self.permissions.exec or self.has_scripts:
                raise ValueError('review 模式不能声明 tools / entrypoints / exec')
            if self.permissions.network:
                raise ValueError('review 模式不能声明 network')
            return self
        if self.schema_version < 2:
            object.__setattr__(self, 'schema_version', 2)
        unknown = [name for name in self.tools if name not in ALLOWED_AGENT_TOOLS]
        if unknown:
            raise ValueError(f'未知或未允许的工具：{", ".join(unknown)}')
        if 'sandbox.exec' in self.tools and not self.permissions.exec:
            raise ValueError('tools 含 sandbox.exec 时 permissions.exec 必须为 true')
        if self.permissions.exec and 'sandbox.exec' not in self.tools:
            object.__setattr__(self, 'tools', [*self.tools, 'sandbox.exec'])
        if 'lit.fetch' in self.tools and not self.permissions.network:
            raise ValueError('tools 含 lit.fetch 时 permissions.network 必须为 true')
        if self.permissions.network and 'lit.fetch' not in self.tools:
            object.__setattr__(self, 'tools', [*self.tools, 'lit.fetch'])
        product = [name for name in self.tools if name in AGENT_PRODUCT_TOOLS]
        if self.diagram_kind is not None and not product and not self.permissions.exec and self.tools:
            pass
        if self.diagram_kind is not None and not product and not self.permissions.exec and not self.tools:
            pass
        for name in product:
            tool = CATALOG.get(name)
            if tool is None:
                raise ValueError(f'未知工具：{name}')
            if self.diagram_kind is not None and tool.kinds and self.diagram_kind not in tool.kinds:
                raise ValueError(f'工具 {name} 与 diagram_kind={self.diagram_kind} 不匹配')
            if self.diagram_kind is None and tool.kinds:
                pass
        paths = {item.path for item in self.entrypoints}
        if len(paths) != len(self.entrypoints):
            raise ValueError('entrypoints 路径重复')
        return self

    @property
    def is_general(self) -> bool:
        return self.diagram_kind is None
