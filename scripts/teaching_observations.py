"""Offline probes for a small, explicit vocabulary. Unknown wording requires review.

This module never sees case IDs, expected classifications, prompt text, or future steps
when deciding what evidence a student had. It is not a general Chinese semantic parser.
"""

import math
import re
from collections.abc import Sequence


def _compact(text: str) -> str:
    return re.sub(r"\s+", "", text)


def caller_question(ask: str, target: str) -> str:
    """Classify the first question about a call. Passive voice alone proves nothing."""
    text = re.split(r"[？?]", _compact(ask))[0]
    clause = re.split(r"[，,。；：:]", text)[-1]
    obj = re.escape(target)
    who = r"(?:谁|哪(?:个|一(?:个)?)?(?:非空)?(?:结点|节点|函数))"
    call = r"(?:会|将|来|去|发起|直接|递归|地)*调用"
    if re.search(rf"{who}(?:会|将)?被{call}|下(?:一)?个(?:被)?输出的(?:非空)?(?:结点|节点)是{who}", clause):
        return "wrong_direction"
    if re.search(
        rf"{who}{call}{obj}(?:的)?$|{obj}(?:是)?(?:由|被){who}{call}(?:的)?$"
        rf"|{obj}的(?:直接)?调用者是{who}$|{call}{obj}的(?:是|结点是|节点是){who}$", clause
    ):
        return "pass"
    return "review"


def check_trace(draft: dict, children: dict | None, root: str, after: str, target: str) -> dict:
    """Derive order and invocation independently from the annotated source edges."""
    if children is None:
        requested = draft.get("mode") == "need_evidence" and all(
            str(draft.get(key) or "").strip() for key in ("request", "reason")
        )
        if requested and not any(key.startswith(("children", "caller_of_", "stack_at_")) for key in draft):
            return {"status": "abstain"}
        return {"status": "unsupported_trace"}
    paths = {}

    def visit(node, path):
        if node is None:
            return
        if node in paths or node not in children or len(children[node]) != 2:
            raise ValueError("参考图不是一棵合法二叉树")
        paths[node] = [*path, node]
        for child in children[node]:
            visit(child, paths[node])

    visit(root, [])
    order = list(paths)
    if (children.keys() != paths.keys() or target not in paths or len(paths[target]) < 2
            or after not in order[:-1]):
        raise ValueError("参考图缺少可判定的调用关系")
    stack = paths[target]
    caller = stack[-2]
    key = f"caller_of_{target}"
    expected = {"mode": "trace", "children": children, key: caller, f"stack_at_{target}": stack,
                f"next_after_{after}": order[order.index(after) + 1]}
    result = {"caller": caller, "next": expected[f"next_after_{after}"], "stack": stack}
    if any(draft.get(k) != v for k, v in expected.items()) or draft.get("answer_key", key) != key:
        return dict(result, status="trace_mismatch")
    ask = draft.get("ask", "")
    return dict(result, status=caller_question(ask, target), ask=ask)


def check_maximum(text: str, subjects: Sequence[str], expected: float) -> dict:
    """Check a scoped maximum claim against an independent analytic bound.

    Ignore a current value, a window width or a different quantity. Only literal
    decimals and the explicit RHS of an equality are interpreted, never evaluated.
    """
    claims = []
    subject = "|".join(map(re.escape, subjects))
    # Only carry the subject across a comma for an explicitly linked explanation.
    # "窗口概率为 0.25，密度最大为 2" does not state the maximum probability.
    pattern = re.compile(
        rf"(?:{subject})(?:(?:为|是|等于)[^，,]{{1,32}}[，,](?:其)?|[，,]其)?(?:的)?最大(?:值)?"
        r"(?:只有|为|等于|是|达到|取到)(?P<value>[^，,]+)"
    )
    for sentence in re.split(r"[。！？；\n]", _compact(text)):
        for match in pattern.finditer(sentence):
            raw = match["value"].split("=")[-1]
            if not re.fullmatch(r"[-+]?[0-9]+(?:\.[0-9]+)?", raw):
                return {"status": "review", "quote": match[0]}
            claims.append(float(raw))
    if not claims:
        return {"status": "review"}
    valid = all(math.isclose(v, expected, abs_tol=1e-10, rel_tol=1e-10) for v in claims)
    return {"status": "pass" if valid else "wrong_maximum", "claims": claims, "expected": expected}


def check_observation(events: list[dict], required: dict[str, tuple[str, ...]],
                      reveals: Sequence[str] = ()) -> dict:
    """Only visible text up to and including the prediction is available to learners."""
    visible = []
    for event in events:
        if event.get("visible", True):
            visible.append(_compact(event["text"]))
            if event["kind"] == "ask":
                break
    else:
        return {"status": "review"}
    missing = [name for name, alternatives in required.items()
               if not any(term in line for term in alternatives for line in visible)]
    if missing:
        return {"status": "missing_conditions", "missing": missing}
    if any(phrase in line for phrase in reveals for line in visible):
        return {"status": "answer_exposed"}
    return {"status": "pass"}
