"""Ground a single numeric control in an exact, self-contained slide excerpt.

The evidence model selects a location and axes. Only this parser can supply
readings. A separate page proposal must match *all* of them before grading.
"""

import re
from typing import Literal

from pydantic import Field

from .interaction import Axis, Citation, Contract, Id, Name, Number, Span, Target
from .lab_math import OPERATIONS, compile_range, parse_number


NUMERIC_INSTRUCTION = (
    '数值型仅摘一份原页的完整两列等距表（含表头与所有行），或单变量等式及闭区间原句，例 y=2*x+1；0≤x≤4。'
    'evidence 形如 {"kind":"range","input":{"label":"x","unit":""},"output":{"label":"y","unit":""},'
    '"lower":"0","upper":"4","step":"1","precision":2}。标签、括号单位、上下界须与原文一致，无单位留空。'
    '仅支持十进制四则及简单 min/max，刻度须覆盖分界两侧。不要生成 readings、reference 或新造例题。'
)


class _Range(Contract):
    kind: Literal["range"]
    input: Axis
    output: Axis
    lower: Number
    upper: Number
    step: Number
    precision: int = Field(ge=0, le=8)
    breaks: list[Number] = Field(default_factory=list, max_length=16)


class _Selection(Contract):
    id: Id
    title: Name
    goal: Span
    sources: list[Citation] = Field(min_length=1, max_length=1)
    evidence: _Range


_PUNCT = str.maketrans("＝×·÷−（），；｜【】", "=**/-(),;|[]")
_LABEL = r"[^\W\d_]\w*"
_DECIMAL = r"[0-9]+(?:\.[0-9]+)?"
_BINARY = {"+": "add", "-": "sub", "*": "mul", "/": "div"}


def _axis(axis: Axis) -> str:
    """A unit belongs to its own axis, never to an arbitrary match elsewhere on the page."""
    if not re.fullmatch(_LABEL, axis.label) or axis.label in {"min", "max"}:
        raise ValueError("变量名须是原文中的独立标识。")
    name = re.escape(axis.label)
    if not axis.unit:
        return name
    unit = re.escape(axis.unit)
    return rf"{name}\s*(?:\(\s*{unit}\s*\)|\[\s*{unit}\s*\])"


def _table(lines, spec):
    header = lines[0].strip("|").strip()
    separator = next((c for c in ("|", "\t", ",") if c in header), None)
    delimiter = r"\s+" if separator is None else rf"\s*{re.escape(separator)}\s*"
    if not re.fullmatch(_axis(spec.input) + delimiter + _axis(spec.output), header):
        raise ValueError("无法将表头与输入、输出及单位一一对应。")
    rows = [line.strip("|").strip() for line in lines[1:]]
    if rows and separator == "|" and re.fullmatch(r":?-+:?\s*\|\s*:?-+:?", rows[0]):
        rows.pop(0)
    grid = compile_range("x", lower=spec.lower, upper=spec.upper, step=spec.step,
                         precision=0, operations=OPERATIONS)
    if len(rows) != len(grid) or spec.breaks:
        raise ValueError("表格需要逐行完整读数，不能额外推定中间分界。")
    readings = {}
    for row, (tick, _) in zip(rows, grid, strict=True):
        cells = re.split(delimiter, row)
        if len(cells) != 2 or parse_number(cells[0]) != parse_number(tick):
            raise ValueError("表格行与等距刻度不对应。")
        value = parse_number(cells[1])
        if 10 ** spec.precision % value.denominator:
            raise ValueError("指定精度会丢失原表读数。")
        readings[tick] = cells[1]
    return readings, []


class _Formula:
    """Small arithmetic grammar. No Python expressions, calls or implicit variable lookup."""

    def __init__(self, text, axis):
        # Match a full variable token before considering numeric coefficients (2x).
        token = re.compile(rf"\s*(?:({_axis(axis)})|({_DECIMAL})|(min|max|[()+*/,-]))")
        self.tokens = []
        self.pivots = set()
        cursor = 0
        while cursor < len(text):
            m = token.match(text, cursor)
            if m is None or len(self.tokens) >= 127:
                raise ValueError("原式含无法核对的符号或过长。")
            if m[1]:
                if self.tokens and isinstance(self.tokens[-1], dict):
                    if self.tokens[-2:-1] == ["/"]:
                        raise ValueError("除法与隐式乘法次序不明确。")
                    self.tokens.append("*")
                self.tokens.append("x")
            elif m[2]:
                parse_number(m[2])
                self.tokens.append({"decimal": m[2]})
            else:
                self.tokens.append(m[3])
            cursor = m.end()
        if "x" not in self.tokens:
            raise ValueError("原式没有引用输入量。")
        self.tokens.reverse()
        self.expression = self._read(0)
        if self.tokens:
            raise ValueError("无法完整解释原式。")

    def _take(self, token):
        if not self.tokens or self.tokens.pop() != token:
            raise ValueError("原式括号或参数不完整。")

    def _read(self, priority):
        item = self.tokens.pop() if self.tokens else None
        if item in ("min", "max"):
            self._take("(")
            left = self._read(0)
            self._take(",")
            right = self._read(0)
            self._take(")")
            self.pivots.add(_pivot(left, right))
            result = [item, left, right]
        elif item == "(":
            result = self._read(0)
            self._take(")")
        elif item == "-":
            result = ["sub", 0, self._read(3)]
        elif item == "x" or isinstance(item, dict):
            result = item
        else:
            raise ValueError("原式缺少操作数。")
        while self.tokens and self.tokens[-1] in ("+", "-", "*", "/"):
            op = self.tokens[-1]
            level = 1 if op in ("+", "-") else 2
            if level <= priority:
                break
            self.tokens.pop()
            result = [_BINARY[op], result, self._read(level)]
        return result


def _pivot(left, right):
    """Recognise min(x, k), max(x-k, c) and their reversed argument order."""
    if isinstance(left, dict):
        left, right = right, left
    if isinstance(right, dict):
        bound = parse_number(right["decimal"])
        if left == "x":
            return bound
        if (isinstance(left, list) and left[0] in ("add", "sub")
                and left[1] == "x" and isinstance(left[2], dict)):
            shift = parse_number(left[2]["decimal"])
            return bound - shift if left[0] == "add" else bound + shift
    raise ValueError("无法从原式确认分段位置。")


def _formula(text, spec):
    low, high = parse_number(spec.lower), parse_number(spec.upper)
    x = re.escape(spec.input.label)
    bounds = rf"(-?{_DECIMAL})\s*(?:≤|<=)\s*{x}\s*(?:≤|<=)\s*(-?{_DECIMAL})"
    interval = rf"{x}\s*∈\s*\[\s*(-?{_DECIMAL})\s*,\s*(-?{_DECIMAL})\s*\]"
    domain = rf"(?:{bounds}|{interval})"
    equation = rf"{_axis(spec.output)}\s*=\s*(.+?)"
    separator = r"\s*[,;\n]\s*"
    match = re.fullmatch(equation + separator + domain, text)
    if match:
        expression, a, b, c, d = match.groups()
    else:
        match = re.fullmatch(domain + separator + equation, text)
        if not match:
            raise ValueError("缺少完整的单变量等式、单位或闭区间。")
        a, b, c, d, expression = match.groups()
    if parse_number(a or c) != low or parse_number(b or d) != high:
        raise ValueError("操作范围与原文区间不一致。")
    formula = _Formula(expression, spec.input)
    grid = compile_range(formula.expression, lower=spec.lower, upper=spec.upper, step=spec.step,
                         precision=spec.precision, operations=OPERATIONS)
    breaks = [tick for tick, _ in grid[1:-1] if parse_number(tick) in formula.pivots]
    if len(breaks) != len(formula.pivots):
        raise ValueError("刻度不能覆盖所有公式分界及两侧。")
    if spec.breaks and [parse_number(k) for k in spec.breaks] != sorted(formula.pivots):
        raise ValueError("声明的分界与原式不一致。")
    return dict(grid), breaks, formula.expression


def numeric_target(spec: dict, snippets: dict[tuple[str, int], str]) -> Target:
    """Verify an extraction proposal against the current node's original, unsynthesised text."""
    selection = _Selection.model_validate(spec)
    axes = selection.evidence
    if axes.input.label == axes.output.label:
        raise ValueError("输入、输出标签不能相同。")
    source = selection.sources[0]
    page = snippets.get((source.material_id, source.page))
    if not isinstance(page, str) or page.count(source.quote) != 1:
        raise ValueError("原页无法唯一定位数值依据。")
    before, _, after = page.partition(source.quote)
    if before.split("\n")[-1].strip() or after.split("\n")[0].strip(" \t\r。"):
        raise ValueError("请引用完整的公式或表格行。")
    text = source.quote.translate(_PUNCT).strip().removesuffix("。").strip()
    if "=" in text:
        # Avoid selecting one of several incompatible definitions on the same page.
        if any(re.search(rf"(?<!\w){_axis(axes.output)}\s*=", rest.translate(_PUNCT)) for rest in (before, after)):
            raise ValueError("同页还有本输出量的公式，不能唯一选取。")
        readings, breaks, reference = _formula(text, axes)
    else:
        if re.match(r"^[|]?\s*-?\d", after.translate(_PUNCT).lstrip()):
            raise ValueError("原表可能还有未引用的读数。")
        readings, breaks = _table([s.strip() for s in text.splitlines()], axes)
        reference = None
    if len({parse_number(v) for v in readings.values()}) < 2:
        raise ValueError("读数没有可辨认的变化，暂不生成数值互动。")
    return Target.model_validate({**selection.model_dump(), "evidence": {
        **axes.model_dump(), "readings": readings, "breaks": breaks, "reference": reference,
    }})
