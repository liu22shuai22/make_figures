"""Public E-R representation and web limits shared by HTTP and assistant tools."""

WEB_MAX_ENTITIES = 24
WEB_MAX_RELATIONS = 40


def validate_web_spec(model):
    from er_generator import SpecError, SpecSizeError

    entities, relations = model["ents"], model["rels"]
    if len(entities) > WEB_MAX_ENTITIES or len(relations) > WEB_MAX_RELATIONS:
        raise SpecSizeError(f"一次最多绘制 {WEB_MAX_ENTITIES} 个实体和 {WEB_MAX_RELATIONS} 条联系"
                            f"（实际生成 {len(entities)} 个实体和 {len(relations)} 条联系）")
    named_attributes = [(entity["name"], [name for name, _ in entity["attrs"]]) for entity in entities]
    named_attributes.extend((relation["name"], relation["attrs"]) for relation in relations)
    for name, attrs in named_attributes:
        if len(attrs) > 12:
            raise SpecError(f"「{name}」有 {len(attrs)} 个属性，最多可有 12 个（含主键）")
        for label in [name, *attrs]:
            if len(label) > 24 or not label.isprintable():
                raise SpecError("实体、联系及属性名称须为 1–24 个可显示字符")
    for relation in relations:
        if any(card not in {"1", "m", "n", "p"} for _, card in relation["ends"]):
            raise SpecError(f"联系“{relation['name']}”的基数须为 1、m、n 或 p")


def public_spec(model):
    names = [entity["name"] for entity in model["ents"]]
    return {
        "title": model["title"],
        "entities": [
            {"name": entity["name"], "attrs": [{"name": name, "pk": pk} for name, pk in entity["attrs"]]}
            for entity in model["ents"]
        ],
        "relations": [
            {"name": relation["name"], "entities": [names[index] for index, _ in relation["ends"]],
             "card": [card for _, card in relation["ends"]], "attrs": relation["attrs"]}
            for relation in model["rels"]
        ],
    }


