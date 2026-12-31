"""Business flowchart specification generation."""
from er_generator import SpecError, extract_json
from interaction_generation import InteractionGeneration

PROMPT = """把用户描述转为业务流程图，只返回 JSON 对象，含 title、nodes 和 edges。
nodes 按主流程排序，每项含唯一字符串 id、type（start/process/decision/end）、label。
edges 每项含 from、to、label（普通边可为空）。恰有一个开始，至少一个结束。
判断至少有两条带不同条件的出边，驳回或重试可指向前面的步骤。所有步骤均从开始可达并可到达结束。
最多 32 个节点、64 条边，节点名称最多 24 字，条件最多 16 字。"""


def parse_flow(reply):
    spec = extract_json(reply)
    if not isinstance(spec, dict):
        raise SpecError("流程规格必须是对象")
    nodes, edges = spec.get("nodes"), spec.get("edges")
    if not isinstance(nodes, list) or not 2 <= len(nodes) <= 32 or not isinstance(edges, list) or not 1 <= len(edges) <= 64:
        raise SpecError("流程需要 2–32 个节点、1–64 条连线")
    kinds = {}
    for node in nodes:
        if not isinstance(node, dict):
            raise SpecError("无效流程节点")
        key, kind, label = (node.get(field) for field in ("id", "type", "label"))
        if not isinstance(key, str) or not key.strip() or key in kinds or kind not in ("start", "process", "decision", "end"):
            raise SpecError("流程节点标识重复或类型无效")
        if not isinstance(label, str) or not 1 <= len(label.strip()) <= 24:
            raise SpecError("节点名称应为 1–24 字")
        kinds[key] = kind
    starts = [key for key in kinds if kinds[key] == "start"]
    ends = [key for key in kinds if kinds[key] == "end"]
    if len(starts) != 1 or not ends:
        raise SpecError("需要一个开始和至少一个结束")
    outgoing = {key: [] for key in kinds}
    incoming = {key: [] for key in kinds}
    for edge in edges:
        if not isinstance(edge, dict):
            raise SpecError("无效流程连线")
        a, b, label = edge.get("from"), edge.get("to"), edge.get("label", "")
        if not all(isinstance(key, str) and key in kinds for key in (a, b)) or a in ends or b in starts:
            raise SpecError("流程连线端点无效")
        if not isinstance(label, str) or len(label) > 16:
            raise SpecError("条件名称最多 16 字")
        outgoing[a].append(b)
        incoming[b].append(a)
        edge["label"] = label
    for key, kind in kinds.items():
        if kind == "decision":
            labels = [e["label"].strip() for e in edges if e["from"] == key]
            if len(labels) < 2 or "" in labels or len(set(labels)) != len(labels):
                raise SpecError("判断节点需要至少两个不同的分支条件")
    def reachable(seeds, links):
        seen = set(seeds)
        queue = list(seeds)
        while queue:
            for key in links[queue.pop()]:
                if key not in seen:
                    seen.add(key)
                    queue.append(key)
        return len(seen) == len(nodes)
    if not reachable(starts, outgoing) or not reachable(ends, incoming):
        raise SpecError("每个节点须从开始可达并能到达结束")
    title = spec.get("title") or "业务流程"
    if not isinstance(title, str):
        raise SpecError("流程标题无效")
    return {"title": title[:80], "nodes": nodes, "edges": edges}


def flow_from_text(text, *, timeout, total_timeout, on_usage, generation_rules, context_suffix=""):
    run = InteractionGeneration(None, "流程图", PROMPT, timeout, total_timeout, on_usage)
    messages = [{"role": "user", "content": text + context_suffix}]
    try:
        spec = run.request(messages, run.initial_deadline, parse_flow)
    except SpecError as error:
        messages.append({"role": "user", "content": f"按原需求修正并返回完整 JSON：{error}。上次输出：" + run.last_reply[:24000]})
        spec = run.request(messages, run.deadline, parse_flow)
    return spec, spec
