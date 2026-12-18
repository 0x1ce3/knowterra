"""Select bounded teaching instructions from verified facts. No model calls or new facts."""
from __future__ import annotations

from dataclasses import dataclass
import re
from typing import TYPE_CHECKING

from .course_audit import mentions_hint, relevant_hint
from .schema import Node, SourceRef, page_root_id
from .source_cues import source_cues

if TYPE_CHECKING:
    from .lesson_generation import EvidencePlan, EvidenceFact
    from .lesson_script import Beat, LessonScript


# The model may suggest a key, never a component specification or executable code.
METHODS = {
    "concept": ("概念", "用正例与只差一个条件的反例说明定义边界", "text"),
    "structure": ("结构", "画清对象关系，区分逻辑关系和实际存储，再看一次操作的代价", "diagram"),
    "algorithm": ("算法", "给输入，逐步对照状态变化、继续条件和停止理由，预测下一步", "steps"),
    "code": ("代码", "对照原行追踪变量前后值、指针或调用栈与输出，解释执行顺序", "steps"),
    "formula": ("公式", "先定符号、取值域和几何或数量含义，再逐步说明变形依据和失效条件", "formula"),
    "physics": ("物理", "从情境和假设建模，说明方向、参照系或约定，核对单位和极限", "steps"),
    "proof": ("证明", "分开前提与结论，逐步列出推理依据，去掉关键条件检验反例", "steps"),
    "engineering": ("工程", "固定需求与资源约束，比较候选方案、成本和失效场景，说明取舍", "diagram"),
}
_SIGNALS = (
    ("proof", r"证明|反证|归纳假设|充分必要|充要条件|prove\b|proof\b"),
    ("engineering", r"方案|选型|权衡|取舍|工程约束|trade.?off|design choice"),
    ("physics", r"势场|量子|波函数|定态|能量|磁场|电场|力矩|受力|电流|动量|加速度|热力学|光速|振动|场强|速度方向|wave function|magnetic field"),
    ("formula", r"公式|方程|积分|求导|变量代换|分离变量|导数|分母|下标|推导|[∫∇∑∂]|\\(?:frac|sqrt)|\w\s*=\s*[^=>]"),
    ("code", r"代码|源码|调用栈|指针赋值|变量值|执行语句|->|\b(?:return|while|printf)\b"),
    ("algorithm", r"算法|遍历|递归|入队|出队|压栈|出栈|弹栈|迭代|排序|循环|每轮|algorithm|traversal"),
    ("structure", r"结构|存储|结点|节点|链表|数组|指针|父子|邻接|映射关系|linked list|storage"),
)
_PATTERNS = [(key, re.compile(pattern, re.I)) for key, pattern in _SIGNALS]
_OVERVIEW = {"domain", "chapter"}
_INTERMEDIATE = {"formal", "demo", "counter", "transfer"}


def _modes(fact: EvidenceFact) -> tuple[str, ...]:
    """Resolve each fact on its own evidence. Never flatten a mixed node to its title."""
    choices = []
    if fact.kind == "code":
        choices.append("code")
    if fact.method in METHODS and fact.method != "concept":
        choices.append(fact.method)
    for key, pattern in _PATTERNS:
        if pattern.search(fact.detail):
            choices.append(key)
    if not choices and fact.excerpt:
        choices.extend(key for key, p in _PATTERNS if p.search(fact.excerpt))
    return tuple(dict.fromkeys(choices or ["concept"]))


@dataclass(frozen=True)
class TeachingPlan:
    level: str
    modes: dict[str, tuple[str, ...]]
    prerequisites: tuple[str, ...]
    confusions: tuple[str, ...]
    difficulty: str
    media: dict[str, str]
    traversal_ids: frozenset[str]
    interaction_facts: tuple[str, ...] = ()

    @classmethod
    def build(cls, node: Node, evidence: EvidencePlan, sources: list[dict], *, interactive=False):
        modes = {fact.id: _modes(fact) for fact in evidence.facts}
        # Estimate teaching burden, not learner ability. Long or mixed solutions need smaller steps.
        distinct = {key for keys in modes.values() for key in keys}
        load = len(evidence.prerequisites) + int(bool(evidence.likely_confusions))
        load += int(bool({"proof", "formula", "code"} & distinct)) + int(len(distinct) > 1)
        difficulty = ("概览" if node.level in _OVERVIEW else "进阶" if load >= 3 else "基础")
        tables = {(s["material_id"], s["page"]) for s in sources if "表格待核" in s.get("候选目标", [])}
        media = {}
        for fact in evidence.facts:
            if fact.kind == "figure":
                media[fact.id] = "对照原图的对象、位置和方向，说明关系；无可靠坐标不标点"
            elif (fact.source.material_id, fact.source.page) in tables and (
                    " | " in (fact.excerpt or "") or "表" in fact.detail):
                media[fact.id] = "读取原表行列、量纲和数值，比较同一条件下的变化"
        traversal_ids = frozenset(f.id for f in evidence.facts
                                  if "二叉树" in node.title + f.detail and "遍历" in node.title + f.detail
                                  and set(modes[f.id]) & {"algorithm", "code"})
        interaction_facts = ()
        if interactive and evidence.interaction and node.level not in _OVERVIEW:
            from .lesson_interactions import cited_fact_ids
            interaction_facts = cited_fact_ids(evidence.interaction, evidence.facts)
        return cls(node.level, modes, tuple(evidence.prerequisites), tuple(evidence.likely_confusions),
                   difficulty, media, traversal_ids, interaction_facts)

    def outline(self):
        keys = dict.fromkeys(k for values in self.modes.values() for k in values)
        guidance = {METHODS[k][0]: METHODS[k][1] for k in keys}
        if self.level == "chapter":
            guidance = "按分支比较目标与先后，只举小例，详细演算留给下层"
        elif self.level == "domain":
            guidance = "用核心问题串起各章和学习路线，不展开下层步骤"
        return {
            "难度": self.difficulty,
            "前置知识": self.prerequisites,
            "易混点": self.confusions,
            "逐项目标": {fid: [METHODS[k][0] for k in modes] for fid, modes in self.modes.items()},
            "组织方式": guidance,
            "媒介": self.media,
            **({"互动安排": {"事实": self.interaction_facts,
                           "做法": "将这些事实和对应出处放进同一 demo。先给观察条件，留一步给学生独立预测。"}}
               if self.interaction_facts else {}),
        }

    def page(self, beat: Beat, script: LessonScript):
        if beat.action in {"hook", "close"}:
            return None
        if beat.action == "intuition":
            return {"重点": "用已知场景铺垫，说明类比在哪里失效，不提前给演算"}
        if self.level in _OVERVIEW:
            return {"层级": self.level, "重点": self.outline()["组织方式"],
                    "建议组件": "diagram" if beat.action in {"formal", "counter"} else "steps"}
        kinds = {}
        for fid in beat.fact_ids:
            for key in self.modes.get(fid, ()):
                kinds.setdefault(key, []).append(fid)
        rows = []
        for key, ids in kinds.items():
            name, action, component = METHODS[key]
            if component == "diagram" and beat.action not in {"formal", "demo", "counter"}:
                component = "steps"
            rows.append([ids, name, action, component])
        result = {"难度": self.difficulty, "事实与教法": rows}
        if beat.action == "demo" and self.traversal_ids.intersection(beat.fact_ids):
            result["同步演示"] = "左右子树和输入可核实时优先 binary-traversal，缺树形则用 steps，勿猜图"
        if media := {fid: self.media[fid] for fid in beat.fact_ids if fid in self.media}:
            result["媒介"] = media
        if beat.action == "formal":
            result["先备"] = list(dict.fromkeys([*script.prereq, *self.prerequisites]))[:6]
        if beat.action in {"demo", "counter"} and self.confusions:
            result["易混点"] = list(self.confusions[:3])
        if self.difficulty == "进阶":
            result["步幅"] = "先补所需前提，一次只变一个条件，交代中间状态"
        return result


def is_goal(label: str, node: Node):
    return (not label.startswith(("目录，", "另有候选", "推断待核：", "纯图待核"))
            and label not in {"图形待核", "表格待核", "公式待核", "代码待核"}
            and relevant_hint(label, node))


def supplement(node: Node, sources: list[dict], script: LessonScript, facts: dict[str, EvidenceFact]):
    """Attach a missing source to an existing teaching beat once, without making up fact IDs."""
    if node.level in _OVERVIEW:
        return []
    flags = []
    for source in sources:
        if source.get("visual_only"):
            continue
        ref = SourceRef(material_id=source["material_id"], page=source["page"])
        labels = [label for label in source.get("候选目标", []) if is_goal(label, node)]
        if not labels:
            continue
        eligible = [beat for beat in script.beats if beat.action in _INTERMEDIATE]
        if any(ref in beat.source_refs for beat in eligible):
            continue
        choices = [beat for beat in eligible if len(beat.source_refs) < 12]
        if not choices:
            flags.append(f"正文待核 · {source['filename']} 第 {ref.page} 页 · 补讲{'、'.join(labels)}")
            continue
        def priority(beat):
            text = " ".join([beat.purpose, *(facts[k].detail for k in beat.fact_ids)])
            return (mentions_hint(labels, text), beat.action == "formal", -len(beat.source_refs))
        max(choices, key=priority).source_refs.append(ref)
    return flags


def review_cues(node, routed, script, facts, images):
    """Route source checks to a relevant beat only. A cue cannot claim a fact ID."""
    if node.level in _OVERVIEW:
        return []
    flags = []
    seen, cache = set(), {}
    for number, beat in sorted(enumerate(script.beats, 1), key=lambda b: b[1].action != "demo"):
        if beat.action not in _INTERMEDIATE:
            continue
        for src in routed[number]:
            pair = src["material_id"], src["page"]
            local = [facts[k] for k in beat.fact_ids
                     if (facts[k].source.material_id, facts[k].source.page) == pair]
            if pair not in cache:
                cache[pair] = source_cues(src["text"])
            for cue in cache[pair]:
                key = pair, cue.label
                if key in seen or not any(cue.label in f.detail or cue.line in f.text_lines for f in local):
                    continue
                seen.add(key)
                if "失真" in cue.basis and pair not in images:
                    src["原图限制"] = "公式提取失真，缺少清晰原图，勿还原或宣称已核实推导。"
                    flags.append(f"正文待核 · {src['filename']} 第 {pair[1]} 页 · {cue.label}（缺清晰原图）")
                else:
                    src.setdefault("核对任务", []).append(f"{cue.hint}，核清再说明依据，不得冒充原文")
    return flags


def delivery_advisories(teaching: TeachingPlan, script: LessonScript, pages):
    """Check the delivered screens, including continuations, without rewriting the lesson."""
    if teaching.level in _OVERVIEW:
        return []
    flags = []
    by_action = {}
    for page in pages:
        if not (page.placeholder or page.degraded):
            by_action.setdefault((page.kind, page_root_id(page)), []).append(page)
    for number, beat in enumerate(script.beats, 1):
        if beat.action not in _INTERMEDIATE:
            continue
        pid = f"{beat.action}-{number}"
        screens = by_action.get((beat.action, pid))
        if not screens:
            continue
        modes = {key for fid in beat.fact_ids for key in teaching.modes.get(fid, ())}
        types = {b.type for p in screens for b in p.blocks}
        if beat.action == "demo" and modes & {"code", "algorithm", "proof"}:
            if not ({"steps", "binary-traversal"} & types or any(p.trace for p in screens)):
                flags.append(f"{pid}：补查逐步状态或推理依据。")
        if beat.action in {"formal", "demo"} and "formula" in modes and "formula" not in types:
            flags.append(f"{pid}：核对公式、变量含义和成立前提，未检出公式块。")
    return flags
