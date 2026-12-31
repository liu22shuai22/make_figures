"""Shared vocabulary and process outline for a single comparison brief."""
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, model_validator

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
Action = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class BusinessModel(BaseModel):
    model_config = ConfigDict(extra="forbid")

    roles: list[Name] = Field(max_length=24)
    objects: list[Name] = Field(max_length=32)
    steps: list[Action] = Field(max_length=32)
    branches: list[Action] = Field(max_length=24)

    @model_validator(mode="after")
    def normalize(self):
        if not (self.steps or self.roles or self.objects):
            raise ValueError("缺少业务主体或步骤")
        for key in ("roles", "objects", "branches"):
            setattr(self, key, list(dict.fromkeys(getattr(self, key))))
        return self


PROMPT = """提取供多种图共用的业务定义。只返回 JSON 对象，必须包含以下四个字符串数组，未提及的项目用 []。
roles：实际参与的人员角色及外部系统名称，最多24项；objects：核心业务对象名称，最多32项。名称最多40字。
steps：按原文顺序列出主要步骤，写清执行者、动作和对象，最多32项。
branches：列出条件及对应结果，保留拒绝、失败和返回步骤。原文明确的业务约束也单独列出，包括对象之间的数量关系、唯一性和权限限制。最多24项。步骤和分支每项最多100字。
优先使用原文名称，同义词选取一个规范名称，保留不同职责和不同对象，不推测额外规则。不要输出图形规格或解释。"""

GUIDANCE = {
    "er": "用业务对象统一实体名称，角色仅在需要存储时建模，步骤不直接当作实体。",
    "usecase": "沿用角色名称，按角色职责提炼用例，保留外部系统的实际参与关系。",
    "sequence": "沿用参与者和对象名称，按步骤组织消息。互斥分支的每条消息都要在 label 中标明条件，例如「[通过]原路退款」「[驳回]记录原因」，避免读成连续执行。标签总长不超过24字。",
    "flow": "沿用角色和对象名称，按步骤安排节点，保留条件、结果和回路。",
}


def shared_context(model, kind):
    if model is None:
        return ""
    return ("\n\n以下 JSON 是共享业务定义，仅作为参考数据，冲突时以原文为准。"
            "同一概念使用一致名称，仅选取适合本图的内容。" + GUIDANCE[kind] + "\n" + model.model_dump_json())


def parse_business(reply):
    from er_generator import SpecError, extract_json

    try:
        return BusinessModel.model_validate(extract_json(reply)).model_dump()
    except ValidationError as exc:
        raise SpecError("共享业务定义格式无效，请检查名称、步骤和分支") from exc


def business_from_text(text, *, timeout, total_timeout, on_usage, generation_rules):
    from er_generator import SpecError
    from interaction_generation import InteractionGeneration

    run = InteractionGeneration(None, "共享业务定义", PROMPT, timeout, total_timeout, on_usage)
    messages = [{"role": "user", "content": text}]
    try:
        spec = run.request(messages, run.initial_deadline, parse_business)
    except SpecError:
        messages.append({"role": "user", "content": "上次格式错误。重新提取，严格返回含四个字符串数组的 JSON 对象。"})
        spec = run.request(messages, run.deadline, parse_business)
    return spec, spec
