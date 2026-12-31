"""UML 时序图：自然语言 → 规格 → 出图。

复用 er_generator 的字体、LLM 调用与异常类型。
"""
from __future__ import annotations

from io import BytesIO
import json
import math
import os
import time

import matplotlib.pyplot as plt
from matplotlib.patches import Ellipse, FancyBboxPatch, Polygon, Rectangle

import er_generator as er
from interaction_generation import InteractionGeneration
from er_generator import (
    LLMConnectionClosedError,
    LLMTimeoutError,
    LLMUpstreamUnavailableError,
    SpecError,
    SpecSizeError,
    _canvas_dimensions,
    extract_json,
    init_font,
    safe,
)

MAX_PARTICIPANTS = 12
MAX_MESSAGES = 36
MAX_LABEL = 24

MESSAGE_TYPES = {"sync", "async", "return"}

SEQUENCE_SYSTEM_PROMPT = """你是软件交互设计专家。用户会用自然语言描述一次交互过程，请据此设计 UML 时序图规格。
【只输出一个 JSON 对象】，不要解释，不要 Markdown 代码块。格式：
{
  "title": "场景名称",
  "participants": [
    {"id": "p1", "name": "用户", "kind": "actor"},
    {"id": "p2", "name": "系统", "kind": "object"}
  ],
  "messages": [
    {"from": "p1", "to": "p2", "label": "提交请求", "type": "sync"},
    {"from": "p2", "to": "p1", "label": "返回结果", "type": "return"}
  ]
}
设计规则：
1. participants.kind 只能是 actor（角色/人）或 object（系统/对象/服务）。
2. messages.type 只能是 sync（同步调用，实线实心箭头）、async（异步，实线开口箭头）、return（返回，虚线箭头）。
3. from / to 必须引用 participants.id；允许自调用（from 与 to 相同）。
4. 按时间顺序排列 messages；通常 2–8 个参与者、3–20 条消息。
5. 名称与标签一律中文，每个不超过 24 个字；id 用 p1、p2… 全局唯一。
6. 不要输出片段框（alt/loop）、销毁、创建线等进阶符号。
示例需求：用户登录，前端把账号密码交给后端，后端查库后返回令牌，前端再提示成功。
示例输出：
{"title":"用户登录","participants":[{"id":"p1","name":"用户","kind":"actor"},{"id":"p2","name":"前端","kind":"object"},{"id":"p3","name":"后端","kind":"object"},{"id":"p4","name":"数据库","kind":"object"}],"messages":[{"from":"p1","to":"p2","label":"输入账号密码","type":"sync"},{"from":"p2","to":"p3","label":"登录请求","type":"sync"},{"from":"p3","to":"p4","label":"查询用户","type":"sync"},{"from":"p4","to":"p3","label":"用户记录","type":"return"},{"from":"p3","to":"p2","label":"返回令牌","type":"return"},{"from":"p2","to":"p1","label":"登录成功","type":"return"}]}"""

SEQUENCE_WEB_RULES = f"""网页绘图硬性约束：
- 参与者最多 {MAX_PARTICIPANTS} 个，消息最多 {MAX_MESSAGES} 条。
- 名称与标签 1–{MAX_LABEL} 个可显示字符；参与者 id 唯一。
- 至少 2 个参与者、1 条消息。
- 输出紧凑 JSON，省略缩进与换行。"""


def _text(value) -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, (int, float)) and math.isfinite(value):
        return str(value).strip()
    return ""


def _label_ok(name: str) -> bool:
    return bool(name) and name.isprintable() and len(name) <= MAX_LABEL


def _parse_participant_kind(value) -> str:
    raw = _text(value).lower()
    if raw in {"actor", "角色", "用户", "人", "参与者"}:
        return "actor"
    return "object"


def _parse_message_type(value) -> str:
    raw = _text(value).lower()
    aliases = {
        "sync": "sync", "同步": "sync", "call": "sync", "request": "sync",
        "async": "async", "异步": "async", "signal": "async",
        "return": "return", "返回": "return", "reply": "return", "response": "return",
    }
    return aliases.get(raw, "sync")


def normalize_sequence_spec(raw):
    if not isinstance(raw, dict):
        raise SpecError("时序图规格必须是 JSON 对象")

    participants_raw = raw.get("participants") or raw.get("lifelines")
    messages_raw = raw.get("messages")
    if not isinstance(participants_raw, list) or not participants_raw:
        raise SpecError("时序图至少需要 1 个参与者（participants）")
    if not isinstance(messages_raw, list) or not messages_raw:
        raise SpecError("时序图至少需要 1 条消息（messages）")

    participants = []
    index_by_id = {}
    index_by_name = {}
    for item in participants_raw:
        if isinstance(item, (str, int, float)):
            name = _text(item)
            participant_id = f"p{len(participants) + 1}"
            kind = "object"
        elif isinstance(item, dict):
            name = _text(item.get("name") or item.get("label"))
            participant_id = _text(item.get("id") or item.get("key")) or f"p{len(participants) + 1}"
            kind = _parse_participant_kind(item.get("kind") or item.get("type"))
        else:
            continue
        if not name:
            continue
        if not _label_ok(name):
            raise SpecError(f"参与者名「{name}」须为 1–{MAX_LABEL} 个可显示字符")
        if participant_id in index_by_id:
            raise SpecError(f"参与者 id「{participant_id}」重复")
        if name in index_by_name:
            continue
        index_by_id[participant_id] = len(participants)
        index_by_name[name] = len(participants)
        participants.append({"id": participant_id, "name": name, "kind": kind})

    if len(participants) < 2:
        raise SpecError("时序图至少需要 2 个参与者")
    if len(participants) > MAX_PARTICIPANTS:
        raise SpecSizeError(f"参与者最多 {MAX_PARTICIPANTS} 个，当前 {len(participants)} 个")

    def resolve(ref: str) -> int:
        if ref in index_by_id:
            return index_by_id[ref]
        if ref in index_by_name:
            return index_by_name[ref]
        raise SpecError(f"消息引用了不存在的参与者「{ref or '?'}」")

    messages = []
    for item in messages_raw:
        if isinstance(item, dict):
            src = _text(item.get("from") or item.get("source") or item.get("sender"))
            dst = _text(item.get("to") or item.get("target") or item.get("receiver"))
            label = _text(item.get("label") or item.get("name") or item.get("text"))
            msg_type = _parse_message_type(item.get("type") or item.get("kind"))
        elif isinstance(item, (list, tuple)) and len(item) >= 2:
            src, dst = _text(item[0]), _text(item[1])
            label = _text(item[2]) if len(item) >= 3 else ""
            msg_type = _parse_message_type(item[3]) if len(item) >= 4 else "sync"
        else:
            continue
        if not label:
            raise SpecError("每条消息都需要 label")
        if not _label_ok(label):
            raise SpecError(f"消息标签「{label}」须为 1–{MAX_LABEL} 个可显示字符")
        if msg_type not in MESSAGE_TYPES:
            raise SpecError(f"消息类型「{msg_type}」无效")
        messages.append({
            "from": resolve(src),
            "to": resolve(dst),
            "label": label,
            "type": msg_type,
        })

    if not messages:
        raise SpecError("messages 解析后为空")
    if len(messages) > MAX_MESSAGES:
        raise SpecSizeError(f"消息最多 {MAX_MESSAGES} 条，当前 {len(messages)} 条")

    touched = {m["from"] for m in messages} | {m["to"] for m in messages}
    for index, participant in enumerate(participants):
        if index not in touched:
            raise SpecError(f"参与者「{participant['name']}」没有任何消息，请删除或补消息")

    title = _text(raw.get("title")) or "时序图"
    if not _label_ok(title):
        raise SpecError(f"标题须为 1–{MAX_LABEL} 个可显示字符")

    return {"title": title, "participants": participants, "messages": messages}


def public_sequence_spec(model):
    participants = model["participants"]
    return {
        "kind": "sequence",
        "title": model["title"],
        "participants": [
            {"id": p["id"], "name": p["name"], "kind": p["kind"]} for p in participants
        ],
        "messages": [
            {
                "from": participants[m["from"]]["id"],
                "to": participants[m["to"]]["id"],
                "label": m["label"],
                "type": m["type"],
            }
            for m in model["messages"]
        ],
    }


def validate_sequence_workflow(model):
    if len(model["participants"]) < 2:
        raise SpecError("时序图至少需要 2 个参与者")
    if not model["messages"]:
        raise SpecError("时序图至少需要 1 条消息")


def _parse_generated_sequence(reply: str):
    data = extract_json(reply)
    model = normalize_sequence_spec(data)
    validate_sequence_workflow(model)
    return model, public_sequence_spec(model)


def sequence_from_text(text, args=None, *, timeout=90, total_timeout=120, on_usage=None, generation_rules="", context_suffix=""):
    prompt = SEQUENCE_SYSTEM_PROMPT
    if generation_rules:
        prompt = prompt + "\n\n" + generation_rules
    request = {"role": "user", "content": "请为下面的交互生成 UML 时序图规格：\n\n" + text + context_suffix}
    generation = InteractionGeneration(args, "时序图", prompt, timeout, total_timeout, on_usage)
    try:
        return generation.request([request], generation.initial_deadline, _parse_generated_sequence)
    except SpecError as error:
        validation_error = str(error)
        if generation.deadline - time.monotonic() <= 1:
            raise
        print(f"时序图规格未通过校验（{validation_error}），正在结合原需求修正……", flush=True)
        correction = json.dumps({"error": validation_error, "previousOutput": generation.last_reply[:24_000]}, ensure_ascii=False)
        repair_messages = [request, {"role": "user", "content":
            "上一次规格未通过校验。根据原需求修正以下数据，输出完整 JSON。"
            "保留正确的参与者与消息顺序，补齐引用，不得编造无关对象。\n" + correction}]
        try:
            return generation.request(
                repair_messages, generation.deadline, _parse_generated_sequence)
        except SpecError as repair_error:
            raise SpecError(f"修正规格仍未通过校验：{repair_error}（首次校验：{validation_error}）") from repair_error
        except (LLMConnectionClosedError, LLMTimeoutError, LLMUpstreamUnavailableError) as repair_error:
            raise SpecError(f"模型规格未通过校验：{validation_error}。修正请求未完成：{repair_error}") from repair_error


# 角色头：小人+脚下名；对象框：扁矩形，与小人垂直居中
SEQ_ACTOR_HEAD_HEIGHT = 0.95
SEQ_OBJECT_HEAD_HEIGHT = 0.48


def _participant_head_size(participant):
    name = participant["name"]
    text_w = er.tw(name)
    if participant["kind"] == "actor":
        return max(text_w, 0.7), SEQ_ACTOR_HEAD_HEIGHT
    return max(text_w + 0.55, 1.15), SEQ_OBJECT_HEAD_HEIGHT


def read_sequence_positions(spec, model):
    """positions：参与者名 → [x, y]；手动微调只锁住水平位置。"""
    if not isinstance(spec, dict) or "positions" not in spec:
        return None
    positions = spec["positions"]
    names = [participant["name"] for participant in model["participants"]]
    if not isinstance(positions, dict) or set(positions.keys()) != set(names):
        raise SpecError("布局坐标必须与当前参与者一一对应")
    ordered = {}
    for name in names:
        point = positions[name]
        if (not isinstance(point, list) or len(point) != 2
                or any(type(value) not in (int, float) or not -48 <= value <= 48 for value in point)):
            raise SpecError(f"「{name}」的布局坐标无效")
        ordered[name] = (float(point[0]), float(point[1]))
    return ordered


def layout_sequence(model, positions=None):
    participants = model["participants"]
    messages = model["messages"]
    heads = [_participant_head_size(p) for p in participants]

    # Keep each caption in a single gap, even for calls spanning multiple lifelines.
    captions = []
    glyphs = {}
    for message in messages:
        label = message["label"]
        for char in label:
            if char not in glyphs:
                glyphs[char] = er.tw(char)
        remaining = sum(glyphs[char] for char in label)
        lines = [""]
        width = 0
        for char in label:
            target = remaining / max(1, math.ceil(remaining / 2.35))
            if lines[-1] and (width + glyphs[char] > 2.35 or
                              (remaining > 2.35 and width + glyphs[char] / 2 > target + 1e-8)):
                remaining -= width
                lines.append("")
                width = 0
            lines[-1] += char
            width += glyphs[char]
        height = max(0.26, len(lines) * er.FONT_SIZE * 1.35 / 72)
        captions.append(("\n".join(lines), max(map(er.tw, lines)) + 0.1, height))

    self_space = {}
    for message, (_, width, _) in zip(messages, captions):
        src = message["from"]
        if src == message["to"]:
            self_space[src] = max(self_space.get(src, 1.05), width + 0.36)
    self_side = {}
    if positions:
        xs = [positions[p["name"]][0] for p in participants]
        for src, need in self_space.items():
            # Respect the physical order after a drag, including reversed columns.
            choices = []
            for sign in (1, -1):
                gap = min((sign * (x - xs[src]) for x in xs if sign * (x - xs[src]) > 0), default=None)
                choices.append((gap is not None and gap < need, gap is None, -(gap or 0), -sign))
            self_side[src] = -min(choices)[-1]
    else:
        gaps = [max(1.35, (a[0] + b[0]) / 2 + 0.55) for a, b in zip(heads, heads[1:])]
        spans = []
        for message, (_, width, _) in zip(messages, captions):
            left, right = sorted((message["from"], message["to"]))
            if left == right:
                continue
            spans.append((right - left, left, right, width + 0.36))
        for _, left, right, need in sorted(spans):
            slot = max(range(left, right), key=lambda i: (gaps[i], -abs(2 * i + 1 - left - right)))
            gaps[slot] = max(gaps[slot], need)
        for src, need in sorted(self_space.items(), key=lambda item: -item[1]):
            slots = [i for i in (src, src - 1) if 0 <= i < len(gaps)]
            if not slots:
                self_side[src] = 1
                continue
            slot = min(slots, key=lambda i: max(0, need - gaps[i]))
            self_side[src] = 1 if slot == src else -1
            gaps[slot] = max(gaps[slot], need)
        xs = [0.0]
        for gap in gaps:
            xs.append(xs[-1] + gap)

    max_h = max(h for _, h in heads)
    head_bottom = 0.62 + max_h
    head_cy = head_bottom - max_h / 2
    message_ys, label_boxes = [], []
    cursor = head_bottom
    for message, (_, width, height) in zip(messages, captions):
        src, dst = message["from"], message["to"]
        self_call = src == dst
        if self_call:
            cx = xs[src] + self_side[src] * max(0.35, 0.18 + width / 2)
        else:
            left, right = sorted((xs[src], xs[dst]))
            stops = sorted(x for x in xs if left <= x <= right)
            mid = (left + right) / 2
            inset = width / 2 + 0.16
            centers = [min(b - inset, max(a + inset, mid))
                       for a, b in zip(stops, stops[1:]) if b - a >= 2 * inset]
            cx = min(centers, key=lambda x: abs(x - mid), default=mid)
        top = cursor + 0.14
        y = top + height + 0.06 + (0.08 if self_call else 0)
        message_ys.append(y)
        label_boxes.append((cx, top + height / 2, width, height))
        cursor = y + (0.16 if self_call else 0)
    life_end = cursor + 0.55

    # Simple activation segments: while a sync call is outstanding to a participant
    activations = []  # (participant_index, y_start, y_end)
    stacks = {i: [] for i in range(len(participants))}
    for index, message in enumerate(messages):
        y = message_ys[index]
        src, dst = message["from"], message["to"]
        if message["type"] == "return":
            if stacks[src]:
                start = stacks[src].pop()
                if y - start >= 0.18:
                    activations.append((src, start, y))
        elif src != dst:
            stacks[dst].append(y)
    for participant_index, stack in stacks.items():
        for start in stack:
            if life_end - start >= 0.18:
                activations.append((participant_index, start, life_end - 0.15))

    pad = 0.45
    loop_ends = {src: xs[src] + sign * 0.7 for src, sign in self_side.items()}
    x_min = min([x - w / 2 for x, (w, _) in zip(xs, heads)] + list(loop_ends.values())
                + [cx - width / 2 for cx, _, width, _ in label_boxes]) - pad
    x_max = max(
        [x + w / 2 for x, (w, _) in zip(xs, heads)]
        + list(loop_ends.values())
        + [cx + lw / 2 for cx, _, lw, _ in label_boxes]
    ) + pad
    title_width = er.tw(model["title"]) * (er.FONT_SIZE + 1) / er.FONT_SIZE + 2 * pad
    extra = max(0, title_width - (x_max - x_min)) / 2
    x_min -= extra
    x_max += extra
    y_min = 0.0
    y_max = life_end + pad

    # 质量：参与者头重叠、标签撞头、邻近行标签冲突
    head_boxes = [(xs[i], head_cy, w, h) for i, (w, h) in enumerate(heads)]

    def _overlap(a, b, gap=0.04):
        ax, ay, aw, ah = a
        bx, by, bw, bh = b
        return abs(ax - bx) < (aw + bw) / 2 - gap and abs(ay - by) < (ah + bh) / 2 - gap

    overlaps = sum(
        1
        for i in range(len(head_boxes))
        for j in range(i + 1, len(head_boxes))
        if _overlap(head_boxes[i], head_boxes[j])
    )
    box_hits = sum(
        1
        for label in label_boxes
        for head in head_boxes
        if _overlap(label, head, gap=0.02)
    )
    label_conflicts = sum(
        1
        for i in range(len(label_boxes))
        for j in range(i + 1, len(label_boxes))
        if _overlap(label_boxes[i], label_boxes[j], gap=0.05)
    )
    # 同跨度相邻消息行过近，视为连线拥挤
    line_conflicts = 0
    for i in range(len(messages)):
        for j in range(i + 1, len(messages)):
            if abs(message_ys[i] - message_ys[j]) >= 0.35:
                continue
            a, b = messages[i], messages[j]
            if a["from"] == a["to"] or b["from"] == b["to"]:
                continue
            if sorted((a["from"], a["to"])) == sorted((b["from"], b["to"])):
                line_conflicts += 1

    return {
        "xs": xs,
        "heads": heads,
        "head_bottom": head_bottom,
        "head_cy": head_cy,
        "message_ys": message_ys,
        "life_end": life_end,
        "activations": activations,
        "label_boxes": label_boxes,
        "loop_ends": loop_ends,
        "captions": [text for text, _, _ in captions],
        "bounds": (x_min, y_min, x_max, y_max),
        "title_y": 0.2,
        "sequenceQuality": {
            "overlaps": int(overlaps),
            "boxHits": int(box_hits),
            "lineConflicts": int(line_conflicts),
            "labelConflicts": int(label_conflicts),
        },
    }


def _draw_arrow(ax, x0, y0, x1, y1, *, dashed=False, open_head=False, lw=er.LINE_W):
    style = (0, (3, 2)) if dashed else "solid"
    ax.plot([x0, x1], [y0, y1], color="black", lw=lw, linestyle=style, zorder=3,
            solid_capstyle="round")
    dx, dy = x1 - x0, y1 - y0
    length = math.hypot(dx, dy) or 1.0
    ux, uy = dx / length, dy / length
    size = 0.11
    left = (x1 - ux * size - uy * size * 0.55, y1 - uy * size + ux * size * 0.55)
    right = (x1 - ux * size + uy * size * 0.55, y1 - uy * size - ux * size * 0.55)
    if open_head:
        ax.plot([left[0], x1, right[0]], [left[1], y1, right[1]], color="black", lw=lw, zorder=4)
    else:
        ax.add_patch(Polygon([(x1, y1), left, right], closed=True, fc="black", ec="black", lw=0, zorder=4))


def _draw_actor_head(ax, cx, cy, w, h, name, lw):
    """倒置坐标系：较小 y 在上方；名称写在脚下，整体与对象框垂直居中。"""
    top = cy - h / 2
    bottom = cy + h / 2
    head_r = 0.085
    head_cy = top + head_r + 0.04
    neck = head_cy + head_r
    hip = neck + 0.22
    foot = hip + 0.18
    label_y = min(foot + 0.06, bottom - 0.26)
    ax.add_patch(Ellipse((cx, head_cy), head_r * 2, head_r * 2,
                         fc="white", ec="black", lw=lw, zorder=5))
    ax.plot([cx, cx], [neck, hip], color="black", lw=lw, zorder=5)
    ax.plot([cx - 0.15, cx + 0.15], [neck + 0.07, neck + 0.07], color="black", lw=lw, zorder=5)
    ax.plot([cx, cx - 0.11], [hip, foot], color="black", lw=lw, zorder=5)
    ax.plot([cx, cx + 0.11], [hip, foot], color="black", lw=lw, zorder=5)
    ax.text(cx, label_y, name, fontproperties=er.FP, fontsize=er.FONT_SIZE,
            ha="center", va="top", zorder=6)


def draw_sequence(model, scene, out, image_format="png", canvas_ratio=None):
    x0, y0, x1, y1 = scene["bounds"]
    Wd, Hd = x1 - x0, y1 - y0
    content_frame = {"x": x0, "y": y0, "width": Wd, "height": Hd}
    target_width, target_height, render_dpi = _canvas_dimensions(Wd, Hd, image_format, canvas_ratio)
    x0 -= (target_width - Wd) / 2
    y0 -= (target_height - Hd) / 2
    Wd, Hd = target_width, target_height

    fig = plt.figure(figsize=(Wd, Hd), dpi=render_dpi)
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_xlim(x0, x0 + Wd)
    ax.set_ylim(y0 + Hd, y0)
    ax.axis("off")
    lw = er.LINE_W

    ax.text((x0 + x0 + Wd) / 2, scene["title_y"], model["title"], fontproperties=er.FP,
            fontsize=er.FONT_SIZE + 1, ha="center", va="center", zorder=1)

    xs = scene["xs"]
    heads = scene["heads"]
    head_cy = scene["head_cy"]
    life_end = scene["life_end"]

    for index, participant in enumerate(model["participants"]):
        cx = xs[index]
        w, h = heads[index]
        cy = head_cy
        if participant["kind"] == "actor":
            _draw_actor_head(ax, cx, cy, w, h, participant["name"], lw)
        else:
            ax.add_patch(FancyBboxPatch(
                (cx - w / 2, cy - h / 2), w, h,
                boxstyle="round,pad=0.02,rounding_size=0.04",
                fc="white", ec="black", lw=lw, zorder=5,
            ))
            ax.text(cx, cy, participant["name"], fontproperties=er.FP, fontsize=er.FONT_SIZE,
                    ha="center", va="center", zorder=6)
        ax.plot([cx, cx], [cy + h / 2 + 0.02, life_end], color="black", lw=lw,
                linestyle=(0, (2, 2)), zorder=1)

    for participant_index, y_start, y_end in scene["activations"]:
        cx = xs[participant_index]
        aw = 0.12
        ax.add_patch(Rectangle((cx - aw / 2, y_start), aw, y_end - y_start,
                               fc="white", ec="black", lw=lw, zorder=2))

    for index, message in enumerate(model["messages"]):
        y = scene["message_ys"][index]
        src, dst = message["from"], message["to"]
        x_src, x_dst = xs[src], xs[dst]
        dashed = message["type"] == "return"
        open_head = message["type"] == "async"
        if src == dst:
            x1 = scene["loop_ends"][src]
            ax.plot([x_src, x1, x1], [y - 0.08, y - 0.08, y + 0.16],
                    color="black", lw=lw, linestyle=(0, (3, 2)) if dashed else "solid", zorder=3)
            tip = x_src + math.copysign(0.02, x1 - x_src)
            _draw_arrow(ax, x1, y + 0.16, tip, y + 0.16, dashed=dashed, open_head=open_head, lw=lw)
        else:
            # stop short of activation bar
            inset = 0.07
            if x_dst > x_src:
                x0a, x1a = x_src + inset, x_dst - inset
            else:
                x0a, x1a = x_src - inset, x_dst + inset
            _draw_arrow(ax, x0a, y, x1a, y, dashed=dashed, open_head=open_head, lw=lw)
        lx, ly, _, _ = scene["label_boxes"][index]
        ax.text(lx, ly, scene["captions"][index], fontproperties=er.FP, fontsize=er.FONT_SIZE - 1,
                ha="center", va="center", zorder=6,
                bbox=dict(boxstyle="round,pad=0.1", fc="white", ec="none", alpha=0.92))

    er.save_interaction_figure(fig, out, image_format, render_dpi)
    plt.close(fig)
    print("已生成", out, "(%.2f x %.2f 英寸)" % (Wd, Hd))

    entities = []
    for index, participant in enumerate(model["participants"]):
        w, h = heads[index]
        entities.append({
            "entity": participant["name"],
            "x": float(xs[index]),
            "y": float(head_cy),
            "width": float(w),
            "height": float(h),
        })

    # 拖拽命中区从标签顶部延伸到消息线。
    message_handles = []
    for index, message in enumerate(model["messages"]):
        cx, cy, lw, lh = scene["label_boxes"][index]
        label = (message.get("label") or "").strip() or f"消息{index + 1}"
        message_handles.append({
            "index": index,
            "name": label,
            "x": float(cx),
            "y": float((cy - lh / 2 + scene["message_ys"][index]) / 2),
            "width": float(max(lw, 0.9)),
            "height": max(0.4, scene["message_ys"][index] - cy + lh / 2),
        })

    return {
        "x": float(x0),
        "y": float(y0),
        "width": float(Wd),
        "height": float(Hd),
        "contentFrame": content_frame,
        "sequenceQuality": scene["sequenceQuality"],
        "entities": entities,
        "messages": message_handles,
        "participants": [
            {
                "id": model["participants"][i]["id"],
                "name": model["participants"][i]["name"],
                "x": float(xs[i]),
                "y": float(head_cy),
                "width": float(heads[i][0]),
                "height": float(heads[i][1]),
            }
            for i in range(len(model["participants"]))
        ],
    }


def render_sequence_spec(model, output_dir=None, *, image_format="png", font=None, dpi=300,
                         chapter="1", canvas_ratio=None, positions=None):
    validate_sequence_workflow(model)
    er.DPI = dpi
    init_font(font)
    diagrams = []

    def draw(filename, draw_image, *args, **kwargs):
        destination = os.path.join(output_dir, filename) if output_dir is not None else BytesIO()
        layout = draw_image(*args, destination, **kwargs)
        diagram = {"filename": filename, "entity": None, "layout": layout}
        if isinstance(destination, BytesIO):
            diagram["content"] = destination.getvalue()
            destination.close()
        diagrams.append(diagram)

    try:
        if output_dir is not None:
            os.makedirs(output_dir, exist_ok=True)
        scene = layout_sequence(model, positions=positions)
        # label overlap is soft; do not refuse to draw for v1
        filename = f"图{chapter}-1_{safe(model['title'] or '时序图')}时序图.{image_format}"
        draw(filename, draw_sequence, model, scene, image_format=image_format, canvas_ratio=canvas_ratio)
        return diagrams
    finally:
        plt.close(er._fig0)
        er._fig0 = er._renderer = None
