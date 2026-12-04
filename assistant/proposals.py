"""Versioned, validated edit suggestions. No executable instructions or credentials."""
import hashlib
import json
import re
from typing import Literal
from uuid import uuid4
from pydantic import BaseModel, ConfigDict, Field, StrictInt, model_validator

Operation = Literal['rename', 'add_attribute', 'delete_attribute', 'usecase_link', 'usecase_node', 'cardinality']


class EditChoice(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    target: str = Field(max_length=100)
    oldName: str = Field(min_length=1, max_length=24)
    newName: str = Field(max_length=24)
    owner: str | None = Field(default=None, max_length=56)
    kind: str | None = None
    pk: bool | None = None
    actorKind: Literal['primary', 'secondary'] | None = None


class CardinalityChoice(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    relationIndex: StrictInt = Field(ge=0)
    endpointIndex: StrictInt = Field(ge=0, le=1)
    card: Literal['1', 'm', 'n', 'p']


class EditSuggestion(BaseModel):
    model_config = ConfigDict(extra='forbid')
    version: Literal[1] = 1
    id: str = Field(default_factory=lambda: uuid4().hex)
    operation: Operation
    draft_version: str
    diagram_kind: Literal['er', 'usecase', 'sequence']
    choices: list[EditChoice | CardinalityChoice] = Field(min_length=1, max_length=200)

    @model_validator(mode='after')
    def validate_operation(self):
        rename_target = {'er': r'(?:entity|relation):\d+(?::attr:\d+)?',
                         'usecase': r'(?:actor|usecase):\d+',
                         'sequence': r'(?:participant|message):\d+'}[self.diagram_kind]
        if self.diagram_kind == 'sequence' and self.operation != 'rename':
            raise ValueError('Unsupported sequence operation')
        patterns = {'rename': rename_target,
                    'add_attribute': r'(?:entity|relation):\d+',
                    'delete_attribute': r'(?:entity|relation):\d+:attr:\d+',
                    'usecase_link': r'link:(?:add|delete):\d+:\d+',
                    'usecase_node': r'node:(?:actor|usecase):\d+'}
        for choice in self.choices:
            if self.operation == 'cardinality':
                if not isinstance(choice, CardinalityChoice):
                    raise ValueError('Invalid cardinality choice')
            elif not isinstance(choice, EditChoice) or not re.fullmatch(patterns[self.operation], choice.target):
                raise ValueError('Invalid edit target')
            elif self.operation != 'delete_attribute' and not choice.newName.strip():
                raise ValueError('Missing new name')
        return self


def normalize_suggestions(ctx, result):
    version = hashlib.sha256(json.dumps(ctx.spec, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    values = [(a['type'], a.get('choices')) for a in result.actions if a.get('type') in {'rename', 'add_attribute', 'delete_attribute', 'usecase_link', 'usecase_node'}]
    if result.cardinality and result.cardinality.get('choices'):
        values.append(('cardinality', result.cardinality['choices']))
    result.edits = [EditSuggestion(operation=operation, draft_version=version, diagram_kind=ctx.diagram_kind,
                                   choices=choices).model_dump(exclude_none=True) for operation, choices in values if choices]
    return result
