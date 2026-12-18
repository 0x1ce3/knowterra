"""Build local, unscored coaching from the verified state, never from a supplied answer key."""

from functools import lru_cache
import json
from typing import Literal

from pydantic import Field

from .interaction import Contract, Target, prepare_interaction, _unique_fields


class Excerpt(Contract):
    material_id: str
    page: int = Field(ge=1, le=200)
    text: str = Field(min_length=1, max_length=3000)


class InteractionSpec(Contract):
    version: Literal[2]
    target: Target
    proposal: str = Field(min_length=2, max_length=8192)
    snippets: list[Excerpt] = Field(min_length=1, max_length=4)

    def compiled(self) -> str:
        # Rehydrating a project happens on every progress update. Cache immutable
        # bytes by the full versioned program AND evidence, never by node title.
        raw = self.model_dump_json()
        if len(raw) > 90000:
            raise ValueError("实验依据超出单项容量。")
        return _compile_snapshot(raw)


def _coaching(block):
    task, question = block["activity"], block["checkpoint"]
    labels = {o["id"]: o["label"] for o in question["options"]}
    answer = question["correct_id"]
    wrong = [key for key in labels if key != answer]
    if task["kind"] == "range":
        values = task["values"]
        start, stop = task["initial"], task["target"]
        x, y = task["input_label"], task["output_label"]

        def reading(i):
            return f"{values[i][0]} {task['input_unit']}".strip(), f"{values[i][1]} {task['output_unit']}".strip()

        left, a = reading(start)
        right, b = reading(stop)
        if task.get("observe") == "increments":
            center, c = reading(start + 1)
            why = (f"把三次{x}读数排成一行，{left} → {center} → {right}。对应的{y}是 {a} → {c} → {b}。"
                   f"第一步用中间值减起点，第二步用终点减中间值。题目比较的是这两个差，单看最后一次总量判断不了。")
            hints = {
                "equal": f"两次{x}各走一格，{y}的变化量就一定相同吗？先看 {center} 附近，前后两步分别用了什么条件？",
                "decrease": f"按你的判断，从 {center} 到 {right} 的差应当更小。两步都用后一个读数减前一个，保留正负号再比较。",
                "increase": f"只看最后一次{y}的大小，能判断第二步的增量更大吗？分别写下终点减中点、中点减起点，保留正负号。",
            }
            transfer = "换一组读数，再想想题目问的是总量还是变化量。"
        else:
            why = (f"先固定材料里的其他条件，只把{x}由 {left} 换成 {right}。"
                   f"将两个输入分别代入同一规则或查找对应行，{y}读数分别是 {a}、{b}。"
                   "看第二个读数减第一个读数的符号，不能直接把输入的变化方向当成结论。")
            hints = {
                "equal": f"哪些条件保持了不变？分别把 {left} 和 {right} 放回原文，{y}的计算里有没有用到变化的量？",
                "decrease": f"按这个判断，第二个读数应当小于 {a}。先核对 {right} 对应的条件，有没有把前后两个值减反？",
                "increase": f"先遮住{x}的大小，只看{y}。你能用材料里的计算或表格证明终点读数高于 {a} 吗？",
            }
            transfer = "换一对输入，先独立计算两个读数，再判断方向。"
    elif task["kind"] == "compare":
        other = wrong[0]
        difference = task.get("contrast")
        why = (f"把两段里相同的背景先划掉。{labels[answer]}中的「{task['highlight']}」"
               + (f"和{labels[other]}中的「{difference}」是判断分开的地方。" if difference else
                  f"在{labels[other]}中没有原样出现。")
               + "这只说明这两段记录能支持什么，未写明的条件不能自行补上。")
        hints = {other: (f"你判断时有没有注意「{difference}」？用自己的话说说，这个条件和题目要求的条件能互换吗？"
                         if difference and len(difference) <= 100 else
                         "试着在这段里逐字指出支持题意的一句。两段有哪些词看起来很像，却限定了不同的情况？")}
        transfer = "换一个需要核对的条件，重新定位原句。"
    else:
        focus, verb = labels[task["focus"]], task["verb"]
        incoming = task["direction"] == "incoming"
        a, b = (labels[answer], focus) if incoming else (focus, labels[answer])
        why = (f"把「{task['highlight']}」写成 {a} → {b}。箭尾发起“{verb}”，箭头指向接收方。"
               f"从「{focus}」{'逆着箭头找源头' if incoming else '顺着箭头找去向'}，只跨一条边就停。")
        hints = {key: (f"「{focus}」是题目给出的定位点。找到“{verb}”这个动作，题目还缺的是哪一端？"
                       if key == task["focus"] else
                       f"试着读成「{labels[key] if incoming else focus} 直接{verb} {focus if incoming else labels[key]}」。"
                       "原文有这一步吗，还是只在前后出现过？")
                 for key in wrong}
        transfer = "把查找方向换过来，再沿原文走一步。"
    if len(why) > 600:
        why = ("把两段中标出的条件逐一对齐。只有原文明确写出的部分才能用作依据。" if task["kind"] == "compare"
               else "核对高亮的原句，辨认动作的发起方和接收方。顺着箭头找去向，逆着箭头找来源，只走一步。")
    return {"why": why, "hints": {key: hints[key] for key in wrong}, "transfer": transfer}


def _variation(spec, pages, block):
    """One recomputed task, no nested activity or copied grading index."""
    task = block["activity"]
    data = json.loads(spec.proposal, object_pairs_hook=_unique_fields, parse_float=lambda token: {"decimal": token})
    data.pop("order", None)
    target = spec.target
    if task["kind"] == "range":
        values = task["values"]
        start, stop = task["initial"], task["target"]
        if task.get("observe") == "increments" and len(values) >= 4:
            pos = start - 1 if start else 1
            data.update(initial=values[pos][0], target=values[pos + 2][0])
        else:
            pos = (start + stop) // 2
            if pos in {start, stop}:
                pos = next((i for i in (0, len(values) - 1) if i not in {start, stop}), start)
            data.update(observe="value", initial=values[stop][0], target=values[pos][0])
        goal = "仍按同一份材料，换一组输入，先在纸上独立判断。"
    elif task["kind"] == "compare":
        other = task.get("contrast")
        if not other:
            return None
        # Change the evidence sought, not just option order. No unverified paraphrase.
        target = target.model_copy(update={"evidence": target.evidence.model_copy(
            update={"criterion": None, "contrast": None, "condition": other})})
        goal = "换一个观察条件，从两段原文中重新定位。"
    else:
        data.update(focus=block["checkpoint"]["correct_id"],
                    direction="outgoing" if task["direction"] == "incoming" else "incoming")
        goal = "调换已知端点，换个方向找直接相邻的对象。"
    result = prepare_interaction(json.dumps(data), target, pages)
    if not result.lab:
        return None
    return {**result.lab.public_payload(), "title": {"range": "换一组读数", "relation": "反向追踪",
                                                  "compare": "换一个条件"}[task["kind"]], "goal": goal}


@lru_cache(maxsize=32)
def _compile_snapshot(raw: str) -> str:
    spec = InteractionSpec.model_validate_json(raw)
    pages = {(s.material_id, s.page): s.text for s in spec.snippets}
    if len(spec.snippets) != len(pages) or set(pages) != {(s.material_id, s.page) for s in spec.target.sources}:
        raise ValueError("实验材料必须逐页对应。")
    result = prepare_interaction(spec.proposal, spec.target, pages)
    if not result.lab:
        raise ValueError(result.reason)
    block = result.lab.public_payload()
    block["teaching"] = _coaching(block)
    if variant := _variation(spec, pages, block):
        block["variant"] = variant
    else:
        block["teaching"].pop("transfer")
    return json.dumps(block, ensure_ascii=False, separators=(",", ":"))
