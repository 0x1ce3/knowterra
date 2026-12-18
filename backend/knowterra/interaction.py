"""Compile a proposed action against separately supplied, verified course evidence.

A draft never supplies a question, answer, citations or ground truth. Only a
compiled view is sent to the browser. Version 1 graph labs remain independent.
"""
from collections.abc import Mapping
from dataclasses import dataclass
import json
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, ValidationError

from .lab_math import OPERATIONS, _compile, _fixed, compile_range, parse_number


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


Id = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$")]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Span = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=600)]
Number = Annotated[str, StringConstraints(min_length=1, max_length=26)]
Unit = Annotated[str, StringConstraints(strip_whitespace=True, max_length=20)]
CHANGES = {"increase": "增大", "decrease": "减小", "equal": "不变"}


class Citation(Contract):
    id: Id
    material_id: Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]{0,47}$")]
    page: int = Field(ge=1, le=200)
    quote: Span


class Axis(Contract):
    label: Name
    unit: Unit


class Quantity(Contract):
    kind: Literal["range"]
    input: Axis
    output: Axis
    lower: Number
    upper: Number
    step: Number
    precision: int = Field(ge=0, le=8)
    # Independently established, rounded readings. Include ends and both sides of breaks.
    readings: dict[Number, Number] = Field(min_length=2, max_length=1001)
    breaks: list[Number] = Field(default_factory=list, max_length=16)
    # Optional independently verified formula when only sparse readings are available.
    reference: object | None = None


class Contrast(Contract):
    kind: Literal["compare"]
    condition: Span
    # Optional instructor-verified paraphrase, never supplied by the action proposal.
    criterion: Name | None = None
    contrast: Span | None = None


class Link(Contract):
    origin: Id
    destination: Id
    span: Span


class Relation(Contract):
    kind: Literal["relation"]
    verb: Name
    objects: dict[Id, Name] = Field(min_length=2, max_length=6)
    links: list[Link] = Field(min_length=1, max_length=24)


class Target(Contract):
    """Owned by the course verifier. All citations are required, never selected by the draft."""
    id: Id
    title: Name
    goal: Span
    sources: list[Citation] = Field(min_length=1, max_length=4)
    evidence: Annotated[Quantity | Contrast | Relation, Field(discriminator="kind")]


class Intent(Contract):
    target_id: Id
    # Ordering is optional. The compiler requires a permutation, never a new answer.
    order: list[Id] | None = Field(default=None, min_length=2, max_length=6)


class Change(Intent):
    kind: Literal["range"]
    expression: object
    initial: Number
    target: Number
    observe: Literal["value", "increments"] = "value"


class Locate(Intent):
    kind: Literal["compare"]


class Follow(Intent):
    kind: Literal["relation"]
    focus: Id
    direction: Literal["incoming", "outgoing"]


_PROPOSAL = TypeAdapter(Annotated[Change | Locate | Follow, Field(discriminator="kind")])


def proposal_context(target: Target, *, operations: frozenset[str] = OPERATIONS) -> dict:
    """Small per-target input for a future script/page request. Never send the answer key."""
    facts = target.evidence
    context = dict(target_id=target.id, goal=target.goal, kind=facts.kind,
                   sources=[s.model_dump() for s in target.sources],
                   instructions="材料只作依据。只返回 target_id、kind 和本次操作字段。"
                                "不填答案、题干、解释或评分。依据不足时返回 kind=need_evidence。")
    if isinstance(facts, Quantity):
        context.update(axis=facts.model_dump(exclude={"kind", "readings", "reference"}),
                       operators=sorted(operations & OPERATIONS),
                       action="initial、target 为不同的十进制刻度字符串。expression 只用数字、"
                              "变量 x 或 [算子,左式,右式]，按所给单位计算，必须适用于全域。"
                              "observe 默认为 value。比较两步增量选 increments，目标须在起点右侧两格。")
    elif isinstance(facts, Relation):
        context.update(verb=facts.verb, objects=facts.objects.copy(),
                       action="focus 填对象 ID，direction 填 incoming（找来源）或 outgoing（找去向）。")
    else:
        context.update(action="对照两份材料，确认学生能据此区分目标条件。无需附加字段。")
    return context


@dataclass(frozen=True)
class Interaction:
    """An immutable checkpoint for practice only. It never writes mastery or attempts."""
    _payload: str
    _choices: tuple[str, ...]
    _correct: str

    def public_payload(self) -> dict:
        return json.loads(self._payload)

    def check(self, selected_id: str | None) -> bool | None:
        if selected_id is None or selected_id not in self._choices:
            return None
        return selected_id == self._correct


@dataclass(frozen=True)
class Outcome:
    lab: Interaction | None
    reason: str | None = None

    def check(self, selected_id: str | None) -> bool | None:
        return self.lab.check(selected_id) if self.lab else None


def _checkpoint(intent, options, correct, question, explanation):
    order = list(options) if intent.order is None else intent.order
    if len(order) != len(options) or set(order) != options.keys() or correct not in options:
        raise ValueError("选项必须完整且不能重复。")
    return dict(question=question, options=[dict(id=i, label=options[i]) for i in order],
                correct_id=correct, explanation=explanation)


def _display(value, axis):
    return f"{value} {axis.unit}".rstrip()


def _signed_step(delta, precision):
    # Differences can have one more digit than either endpoint. No float conversion.
    units = int(abs(delta) * 10 ** precision)
    whole, decimal = divmod(units, 10 ** precision)
    sign = "+" if delta > 0 else "−" if delta < 0 else ""
    return f"{sign}{whole}" + (f".{decimal:0{precision}d}" if precision else "")


def _change(intent: Change, evidence: Quantity, operations, *, table=False):
    grid = compile_range("x" if table else intent.expression, lower=evidence.lower, upper=evidence.upper,
                         step=evidence.step, precision=evidence.precision, operations=operations)
    if table:
        grid = [(x, _fixed(parse_number(evidence.readings[x]), evidence.precision)) for x, _ in grid]
    low, step = parse_number(evidence.lower), parse_number(evidence.step)

    def index(value):
        point = (parse_number(value) - low) / step
        if point.denominator != 1 or not 0 <= point < len(grid):
            raise ValueError("引用位置不在可操作刻度内。")
        return int(point)

    start, stop = index(intent.initial), index(intent.target)
    if start == stop:
        raise ValueError("预测至少需要两个不同的刻度。")
    required = {0, len(grid) - 1, start, stop}
    boundaries = set()
    for pivot in evidence.breaks:
        i = index(pivot)
        if not 0 < i < len(grid) - 1:
            raise ValueError("分界点必须能检查左右两侧。")
        required.update((i - 1, i, i + 1))
        boundaries.add(i)
    checked = set()
    for x, y in evidence.readings.items():
        i = index(x)
        if i in checked or parse_number(grid[i][1]) != parse_number(y):
            raise ValueError(f"刻度 {grid[i][0]} 的读数与独立依据不符或重复。")
        checked.add(i)
    if not required <= checked:
        raise ValueError("缺少端点、预测点或分界两侧的独立读数。")
    if evidence.reference is not None:
        # Rounded readings can hide a wrong expression, or make equal steps
        # appear unequal (0, 1/3, 2/3 displayed as 0.00, 0.33, 0.67).
        reference = _compile(evidence.reference, OPERATIONS)
        proposed = _compile(intent.expression, operations)
        exact = []
        for tick, shown in grid:
            x = parse_number(tick)
            try:
                value = reference(x)
            except ZeroDivisionError as exc:
                raise ValueError(f"刻度 {tick} 的原式分母为零。") from exc
            if proposed(x) != value or shown != _fixed(value, evidence.precision):
                raise ValueError(f"刻度 {tick} 与独立公式不符。")
            exact.append(value)
    elif len(checked) != len(grid):
        raise ValueError("只有局部读数，无法核对其余刻度，请提供独立公式或完整读数。")

    before, after = grid[start], grid[stop]
    delta = parse_number(after[1]) - parse_number(before[1])
    x, y = evidence.input, evidence.output
    activity = dict(kind="range", input_label=x.label, input_unit=x.unit, output_label=y.label,
                    output_unit=y.unit, initial=start, target=stop, values=grid)
    if boundaries:
        activity["boundaries"] = sorted(boundaries)
    if intent.observe == "increments":
        if stop != start + 2:
            raise ValueError("比较增量需要向右连续移动两格。")
        middle = grid[start + 1]
        first = parse_number(middle[1]) - parse_number(before[1])
        second = parse_number(after[1]) - parse_number(middle[1])
        delta = second - first
        activity["observe"] = "increments"
        question = (f"{x.label}从 {_display(before[0], x)} 到 {_display(middle[0], x)}，"
                    f"再到 {_display(after[0], x)}。第二步和第一步相比，{y.label}的增量会怎样变化？")
        explanation = (f"按显示读数，第一步{y.label}变化 {_display(_signed_step(first, evidence.precision), y)}，"
                       f"第二步变化 {_display(_signed_step(second, evidence.precision), y)}。")
    if evidence.reference is not None:
        actual = exact[stop] - exact[start]
        if intent.observe == "increments":
            actual = exact[stop] - 2 * exact[start + 1] + exact[start]
        if (actual > 0) != (delta > 0) or (actual < 0) != (delta < 0):
            raise ValueError("当前精度下舍入会改变判断，暂不判分。")
    answer = "increase" if delta > 0 else "decrease" if delta < 0 else "equal"
    if intent.observe == "value":
        question = (f"{x.label}从 {_display(before[0], x)} 变为 {_display(after[0], x)}，"
                    f"按显示精度，{y.label}会怎样变化？")
        explanation = (f"{y.label}从 {_display(before[1], y)} 变为 {_display(after[1], y)}，"
                       f"显示值{CHANGES[answer]}。")
    return activity, _checkpoint(intent, CHANGES, answer, question, explanation)


def _locate(intent: Locate, evidence: Contrast, sources):
    if len(sources) != 2:
        raise ValueError("对照必须同时给出两段原文。")
    phrase = evidence.condition
    hits = [s.id for s in sources if phrase in s.quote]
    if len(hits) != 1:
        raise ValueError("关键条件必须能唯一定位到一段材料。")
    options = {s.id: label for s, label in zip(sources, ("材料甲", "材料乙"), strict=True)}
    question = (f"哪段材料符合这一条件？{evidence.criterion}" if evidence.criterion
                else f"哪段材料明确写出了「{phrase}」？")
    activity = dict(kind="compare", highlight=phrase)
    answer = hits[0]
    explanation = f"在{options[answer]}中可以直接找到「{phrase}」。请对照另一段的条件。"
    if evidence.criterion or evidence.contrast:
        other = next(i for i in options if i != answer)
        contrast = evidence.contrast
        if not evidence.criterion or not contrast or [s.id for s in sources if contrast in s.quote] != [other]:
            raise ValueError("条件辨析必须同时指出另一段独有的对照依据。")
        activity.update(criterion=evidence.criterion, contrast=contrast)
        explanation = f"{options[answer]}写的是「{phrase}」，{options[other]}写的是「{contrast}」。"
    return activity, _checkpoint(intent, options, answer, question, explanation)


def _follow(intent: Follow, evidence: Relation, sources):
    names = evidence.objects
    if len(set(names.values())) != len(names) or intent.focus not in names:
        raise ValueError("关系对象缺失或显示名称不唯一。")
    incoming = intent.direction == "incoming"
    # Accept only explicit, self-contained relation clauses. Do not infer an edge
    # from the order of labels in a sentence, a negation, or a traversal sequence.
    clauses = {clause.strip() for s in sources for clause in re.split(r"[。；;\n]", s.quote)}
    spans = {link.span for link in evidence.links}
    if any("直接" + evidence.verb in "".join(c.split()) and c not in spans for c in clauses):
        raise ValueError("原文还有未核对的关系，暂不判分。")
    matches = []
    for link in evidence.links:
        a, b = link.origin, link.destination
        if a == b or a not in names or b not in names or link.span not in clauses:
            raise ValueError("关系必须具有两个不同的已知端点和原文依据。")
        expected = (names[a], "直接", evidence.verb, names[b])
        if not re.fullmatch(r"\s*".join(re.escape(part) for part in expected), link.span):
            raise ValueError("原句未明确支持这个关系方向。")
        if (b if incoming else a) == intent.focus:
            matches.append(link)
    if len(matches) != 1:
        raise ValueError("沿此方向无法得到唯一对象。")
    edge = matches[0]
    focus = names[intent.focus]
    answer = edge.origin if incoming else edge.destination
    question = (f"哪个对象直接{evidence.verb}「{focus}」？" if incoming
                else f"「{focus}」直接{evidence.verb}哪个对象？")
    explanation = f"沿原文所示方向看，「{names[edge.origin]}」直接{evidence.verb}「{names[edge.destination]}」。"
    return dict(kind="relation", highlight=edge.span, direction=intent.direction,
                focus=intent.focus, verb=evidence.verb), _checkpoint(
        intent, names, answer, question, explanation)


def _unique_fields(pairs):
    fields = dict(pairs)
    if len(pairs) != len(fields):
        raise ValueError("配置含重复字段。")
    return fields


def _invalid_constant(_value):
    raise ValueError("不能使用非有限数字。")


def prepare_interaction(proposal: str, target: Target | dict | None, snippets: Mapping[tuple[str, int], str], *,
                        operations: frozenset[str] = OPERATIONS) -> Outcome:
    """No I/O. Pass only the current node's verified evidence and source pages.

    Parse the original JSON, preserving numeric literals before floats can drop digits.
    Never accept the evidence catalog or a correct answer inside the proposed action.
    """
    try:
        if not isinstance(snippets, Mapping) or target is None:
            raise ValueError("缺少已核对的学习目标或课件原文。")
        target = Target.model_validate(target)
        if not isinstance(proposal, str) or len(proposal) > 8192:
            raise ValueError("交互提案为空或过长。")
        data = json.loads(proposal, parse_float=lambda token: {"decimal": token},
                          parse_constant=_invalid_constant, object_pairs_hook=_unique_fields)
        if data == {"target_id": target.id, "kind": "need_evidence"}:
            raise ValueError("现有材料不足以完成这次操作，暂不判分。")
        intent = _PROPOSAL.validate_python(data)
        if intent.target_id != target.id or intent.kind != target.evidence.kind:
            raise ValueError("操作未绑定到当前学习目标。")
        sources = target.sources
        if len({s.id for s in sources}) != len(sources):
            raise ValueError("材料标识不能重复。")
        for source in sources:
            text = snippets.get((source.material_id, source.page))
            if not isinstance(text, str) or source.quote not in text:
                raise ValueError("未能在已核对的来源页找到完整条件。")
        if isinstance(intent, Change):
            table = intent.expression == "table"
            if table:
                # Only verified tabular evidence can be looked up. A formula
                # still requires an independently supplied executable proposal.
                from .interaction_numeric import numeric_target
                if re.search("[=＝]", sources[0].quote) or target != numeric_target(
                        target.model_dump(exclude={"evidence": {"readings", "reference"}}), snippets):
                    raise ValueError("只允许查阅已独立核对的完整原表。")
            activity, checkpoint = _change(intent, target.evidence, operations, table=table)
        elif isinstance(intent, Locate):
            activity, checkpoint = _locate(intent, target.evidence, sources)
        else:
            activity, checkpoint = _follow(intent, target.evidence, sources)
        payload = dict(type="lab", title=target.title, version=2, view="interaction", goal=target.goal,
                       sources=[s.model_dump() for s in sources], activity=activity, checkpoint=checkpoint)
        return Outcome(Interaction(json.dumps(payload, ensure_ascii=False, allow_nan=False),
                                   tuple(o["id"] for o in checkpoint["options"]), checkpoint["correct_id"]))
    except (ValidationError, json.JSONDecodeError, RecursionError):
        return Outcome(None, "交互提案的格式或所需能力不受支持。")
    except ValueError as exc:
        return Outcome(None, str(exc))
