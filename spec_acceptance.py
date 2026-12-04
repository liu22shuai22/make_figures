"""Read-only acceptance, independent of layout and external model availability.

Accepted means drawable structure and no omission found in explicit typed lists;
it does not prove arbitrary prose coverage or unique business correctness.
"""
from assistant.skill_review import declared_omissions, structural_findings
from er_generator import SpecError, normalize_spec
from sequence_generator import normalize_sequence_spec, public_sequence_spec, validate_sequence_workflow
from usecase_generator import normalize_usecase_spec, public_usecase_spec, validate_usecase_workflow


SCOPE = "仅检查结构与原文明示对象列表；不代表全部业务需求已覆盖或设计唯一正确。"


def accept_spec(text: str, spec: dict, kind: str = "er") -> dict:
    if kind not in {"er", "usecase", "sequence"}:
        raise ValueError("unsupported diagram kind")
    findings = []
    rejected = False
    try:
        if kind == "usecase":
            model = normalize_usecase_spec(spec)
            validate_usecase_workflow(model)
            public = public_usecase_spec(model)
        elif kind == "sequence":
            model = normalize_sequence_spec(spec)
            validate_sequence_workflow(model)
            public = public_sequence_spec(model)
        else:
            model = normalize_spec(spec, report_isolated=False)
            names = [entity["name"] for entity in model["ents"]]
            public = {"entities": [{"name": name} for name in names],
                      "relations": [{"name": r["name"],
                                     "entities": [names[i] for i, _ in r["ends"]]}
                                    for r in model["rels"]]}
        # Inspect the input too: use-case normalization deduplicates names.
        findings = [f.model_copy(update={"category": "structure"}).model_dump()
                    for f in structural_findings(spec, kind)]
        rejected = bool(findings)
        if kind == "er":
            seen = set()
            for relation in model["rels"]:
                signature = relation["name"], tuple(sorted(relation["ends"])), tuple(sorted(relation["attrs"]))
                if signature in seen:
                    findings.append({"disposition": "issue", "category": "structure",
                                     "object": relation["name"], "evidence_source": "draft",
                                     "message": "存在完全重复的联系，请核对。",
                                     "evidence": f"联系「{relation['name']}」的名称、端点、基数和属性完全重复。"})
                seen.add(signature)
    except SpecError as error:
        public = None
        rejected = True
        findings.append({"disposition": "issue", "category": "structure", "object": "规格",
                         "message": "规格未通过本地结构校验。", "evidence": str(error),
                         "evidence_source": "draft"})
    if public is not None and kind != "sequence":
        findings.extend(f.model_dump() for f in declared_omissions(public, kind, text))
    return {"status": "rejected_structure" if rejected else "needs_confirm" if findings else "accepted",
            "findings": findings, "scope": SCOPE}


def add_semantic_findings(local: dict, findings: list) -> dict:
    """Semantic suggestions may add confirmations, never replace local evidence."""
    additions = [f.model_copy(update={"disposition": "confirm"}).model_dump() for f in findings]
    return {**local, "status": "needs_confirm" if additions and local["status"] == "accepted" else local["status"],
            "findings": [*local["findings"], *additions]}
