"""Small, source-independent checks. Unsupported notation is never executed or guessed."""
from __future__ import annotations

import ast
from dataclasses import dataclass
from fractions import Fraction
import operator
import re

from .lesson_derivations import derivation_error
from .lesson_logic import logic_error, endpoint_error
from .lesson_consistency import condition_error, symbol_error, premise_error, quiz_error, checked_hints, dependency_error

_NUM = r"[+-]?\d{1,12}(?:\.\d{1,8})?"
_UNITS = {
    "mm": ("长度", 1), "cm": ("长度", 10), "m": ("长度", 1000), "km": ("长度", 1000000),
    "ms": ("时间", 1), "s": ("时间", 1000), "min": ("时间", 60000), "h": ("时间", 3600000),
    "mg": ("质量", 1), "g": ("质量", 1000), "kg": ("质量", 1000000),
    "mA": ("电流", 1), "A": ("电流", 1000), "mV": ("电压", 1), "V": ("电压", 1000),
    "m/s": ("速度", 18), "km/h": ("速度", 5),
    "B": ("字节", 1), "KiB": ("字节", 1024), "MiB": ("字节", 1048576),
    "mm²": ("面积", 1), "cm²": ("面积", 100), "m²": ("面积", 1000000), "km²": ("面积", 10**12),
}
_UNIT = "(?:" + "|".join(sorted(_UNITS, key=len, reverse=True)) + ")"
_CONVERSION = re.compile(rf"(?<![\w.+*/^-])({_NUM})\s*({_UNIT})\s*=\s*({_NUM})\s*({_UNIT})(?![a-zA-Z²³/^*])", re.ASCII)
_CHAIN = re.compile(r"(?<![a-zA-Z0-9.*/^+-])[-+0-9.(][0-9.+*/() =-]{1,170}(?![0-9.=*/^%+-])")
_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv}
_WRONG = re.compile(r"错误(?:做法|示范|示例|解法|推导|答案|步骤)|错法|误以为|误写|误算|反例|错在|不正确|不能写成|不能认为")
_ROOT = re.compile(r"(?:分母|除数)(?:为|是|等于)\s*(?:0|零)(?:时)?[，, ]*(?:也|仍|依然)?(?:可以|能|可)(?:直接)?(?:相除|除|约分|计算)")
_NEGATIVE = re.compile(rf"(?<![\w+-])-(\d{{0,6}})([a-zA-Z])\s*([<>≤≥])\s*({_NUM})\s*(?:⇒|=>|推出|得到|所以|故|→|\\Rightarrow)\s*\2\s*([<>≤≥])\s*({_NUM})(?![.0-9/+*^-])", re.ASCII)
_START = r"(?<![\w.²³)}\]α-ω+*/^-])"
_SQUARED = re.compile(
    rf"{_START}\((-?\d{{0,6}})([a-zA-Z])([+-]\d{{1,8}})\)(?:²|\^2|\^\{{2\}})"
    rf"(?:([+-]\d{{0,6}})\2)?([+-]\d{{1,8}})?=({_NUM})"
    rf"(?:⇒|=>|推出|得到|所以|故|→|\\Rightarrow)\2=({_NUM})(?![\w.²³+*/^-])", re.ASCII)
_POLYNOMIAL = re.compile(
    rf"{_START}(-?\d{{0,6}})([a-zA-Z])(?:(²|\^2|\^\{{2\}})(?:([+-]\d{{0,6}})\2)?)?([+-]\d{{1,8}})?=({_NUM})"
    rf"(?:⇒|=>|推出|得到|所以|故|→|\\Rightarrow)\2=({_NUM})(?![\w.²³+*/^-])", re.ASCII)
_POWER = re.compile(r"(?<![\w.^])(\d{1,6})\^(?:\{(\d{1,2})\}|(\d{1,2}))(?![\w.^])", re.ASCII)
_EXPONENTS = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹", "0123456789")
_AFFINE = re.compile(rf"{_START}(-?\d{{0,6}})\((-?\d{{0,6}})([a-zA-Z])([+-]\d{{1,8}})\)"
                     rf"(?:/([1-9]\d{{0,5}}))?([+-]\d{{1,6}})?=({_NUM})"
                     rf"(?:⇒|=>|推出|得到|所以|故|→|\\Rightarrow)\3=({_NUM})(?![\w.+*/^-])", re.ASCII)
_INDEX = re.compile(r"(?:长度为|长度是|长度等于)\s*(\d{1,7})\s*的数组[^。；\n]{0,32}?(?:合法下标|最大下标|最后一个下标)(?:为|是)\s*(-?\d{1,7})(?![\d.+-])")
_QUOTE = re.compile(r"(?:课件原文|课件原句|课件明确写道|原文写道)(?:为|是|中|写道)?[：:\s]*[「“]([^」”]{4,180})[」”]")
_RISK = re.compile(r"(?:两边|两侧)(?:同时|都|各)?(?:除以|约去)\s*[a-zA-Zα-ω]|"
                   r"(?:课件|原文)(?:明确|已经|直接)?(?:保证|断言|证明|指出)[^。]{0,45}(?:总是|任何|任意|一定|永远|无条件|必然|所有|一切)|"
                   r"(?:约去|消去)\s*(?:公共因子|公因式|分母)\s*[a-zA-Zα-ω]")
_SWAP = re.compile(r"\b([a-zA-Z_]\w*)\s*=\s*([a-zA-Z_]\w*)\s*;\s*\2\s*=\s*\2\s*->\s*(\w+)\s*;")
_DIGITS = "零一二三四五六七八九"
_COUNT = r"(?:[一二三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九]|\d{1,5})"
_RATIO = re.compile(rf"([一-鿿A-Za-z]{{1,12}}?)(?:等于|是|为)([一-鿿A-Za-z]{{1,12}})的({_COUNT})倍")
_PARTS = re.compile(rf"([一-鿿A-Za-z]{{1,12}}?)相当于({_COUNT})份([一-鿿A-Za-z]{{1,12}})")
_TOTAL = re.compile(rf"(?<![负零百千万点十\d])({_COUNT})(米|千米|厘米|毫米|秒|分钟|小时|克|千克|升|毫升|元|页)"
                    rf"[，,]\s*(?:再|又)(?:走|跑|用|花|加|读|行驶|增加|加入)了?({_COUNT})\2"
                    rf"[，,]\s*(?:一共|共计|总计|合计)(?:走|跑|用|花|读|行驶|为)?了?({_COUNT})\2(?![每/平方])")


@dataclass(frozen=True)
class Concern:
    field: str
    quote: str
    rule: str
    reason: str
    evidence: str = ""
    needs_judgment: bool = False


def prose(page):
    """Addressable strings only. No questions, answers, source code or graph mutations."""
    for key in ("title", "introduction", "claim"):
        if value := getattr(page, key):
            yield key, value
    for i, block in enumerate(page.blocks):
        key = f"blocks.{i}"
        if block.type != "prediction" and getattr(block, "title", ""):
            yield key + ".title", block.title
        if block.type in {"text", "formula"}:
            yield key + ".text", block.text
            if block.type == "formula":
                yield key + ".latex", block.latex
        elif block.type in {"steps", "diagram"}:
            attr = "steps" if block.type == "steps" else "items"
            for j, step in enumerate(getattr(block, attr)):
                yield f"{key}.{attr}.{j}.title", step.title
                yield f"{key}.{attr}.{j}.text", step.text
    if page.code:
        for i, note in enumerate(page.code.notes):
            yield f"code.notes.{i}.detail", note.detail
    for i, image in enumerate(page.images):
        yield f"images.{i}.caption", image.caption
        for j, note in enumerate(image.notes):
            yield f"images.{i}.notes.{j}.detail", note.detail


def _number(expr):
    """Interpret at most 64 nodes of plain arithmetic using exact fractions."""
    if not expr or len(expr) > 100 or not re.fullmatch(r"[0-9.()+*/ -]+", expr):
        return None
    try:
        root = ast.parse(expr, mode="eval").body
    except (ValueError, SyntaxError, RecursionError):
        return None
    if sum(1 for _ in ast.walk(root)) > 64:
        return None

    def value(node):
        if isinstance(node, ast.Constant):
            raw = ast.get_source_segment(expr, node)
            if re.fullmatch(_NUM, raw or ""):
                return Fraction(raw)
        elif isinstance(node, ast.UnaryOp) and type(node.op) in (ast.USub, ast.UAdd):
            return value(node.operand) * (-1 if isinstance(node.op, ast.USub) else 1)
        elif isinstance(node, ast.BinOp) and type(node.op) in _OPS:
            return _OPS[type(node.op)](value(node.left), value(node.right))
        raise ValueError

    try:
        return value(root)
    except ValueError:
        return None


def _power(match):
    base, exponent = int(match[1]), int(match[2] or match[3])
    if (not base and not exponent) or exponent > 12 or base ** exponent >= 10**12:
        return match[0]
    return str(base ** exponent)


def _numeric_notation(text):
    """Normalize complete numeric operations before finding either side of an equality."""
    text = re.sub(r"(?<=\d)[⁰¹²³⁴⁵⁶⁷⁸⁹]+", lambda m: "^" + m[0].translate(_EXPONENTS), text)
    text = _POWER.sub(_power, text.translate(str.maketrans("×÷−＝（）", "*/-=()")))
    text = re.sub(r"(?<=[0-9)])\s*(?:[·⋅∙]|\\cdot(?![A-Za-z]))\s*(?=[(0-9])", "*", text)
    # A coordinate in a function label must not become the first operand.
    text = re.sub(r"(?<![\w.])[a-zA-Z]\(\s*[-0-9., ]+\)\s*=(?!=)", " ", text, flags=re.ASCII)
    return text


def _numeric_chains(text):
    # A matched number may still be part of a radical, product, function or exponent.
    # Never compare such a fragment with the other side of the equality.
    for match in _CHAIN.finditer(text):
        left = text[:match.start()].rstrip()
        right = text[match.end():].lstrip()
        if re.search(r"[+*/^_{}√∛∜∑∏∫·⋅∙×÷⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺α-ω\\-]$|(?:sin|cos|tan|log|ln)$", left):
            continue
        if re.match(r"[a-zA-Zα-ω⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺·⋅∙×÷^_\\%°!]", right):
            continue
        if match[0].strip().startswith(("+", "-", "(")) and re.search(r"[a-zA-Z0-9)]$", left):
            continue
        yield match


def _count(raw):
    if raw.isdecimal():
        return int(raw)
    if "十" in raw:
        tens, ones = raw.split("十")
        return _DIGITS.index(tens or "一") * 10 + _DIGITS.index(ones or "零")
    return _DIGITS.index(raw.replace("两", "二"))


_PAIR = re.compile(r"(?:比较|对比|依次考察|分别记为)([一-鿿A-Za-z]{1,12}?)(?:和|与|、)([一-鿿A-Za-z]{1,12})[。；，,]\s*$")
_PRONOUN = re.compile(rf"(前者|后者)(?:足足有|相当于|等于|是|为)(前者|后者)的({_COUNT})倍")


def resolve_ratios(text):
    def resolve(match):
        pair = _PAIR.search(text[max(0, match.start()-40):match.start()])
        names = {"前者": pair[1], "后者": pair[2]} if pair else {"前者": "前者", "后者": "后者"}
        return f"{names[match[1]]}是{names[match[2]]}的{match[3]}倍"
    return _PRONOUN.sub(resolve, text)


def ratios(text):
    """Compare only the same two explicitly named quantities, in the same direction."""
    for clause in re.split(r"[。；，,\n]", resolve_ratios(text)):
        match = _RATIO.fullmatch(clause.strip())
        if match:
            yield (match[1], match[2]), _count(match[3]), match[0]
        elif match := _PARTS.fullmatch(clause.strip()):
            yield (match[1], match[3]), _count(match[2]), match[0]


def arithmetic(text):
    for match in _TOTAL.finditer(text):
        first, unit, extra, total = match.groups()
        actual = _count(first) + _count(extra)
        if actual != _count(total):
            return "合计复算", f"两次同单位数量相加应为 {actual} {unit}。"
    if not any(op in text for op in ("=", "＝", "/", "÷", "\\", "除数", "分母", "⇒", "→", "推出", "所以", "得到", "故")):
        return None
    text = text.translate(str.maketrans("×÷−＝", "*/-=")).replace(r"\times", "*").replace(r"\div", "/")
    # A ratio sign between numbers denotes division. Don't reinterpret clock times.
    text = re.sub(r"(?<=\d)\s*∶\s*(?=\d)", "/", text)
    text = re.sub(r"\\(le|ge)q?\b", lambda m: "≤" if m[1] == "le" else "≥", text)
    text = re.sub(r"[，,]\s*(?=推出|得到|所以|故)", "", text)
    text = re.sub(r"\\(?:d|t)?frac\{([+-]?\d+)\}\{([+-]?\d+)\}", r"(\1/\2)", text)
    if _ROOT.search(text) or re.search(r"\\(?:d|t)?frac\{[^{}]+\}\{\s*[+-]?0(?:\.0+)?\s*\}"
                                      r"|[a-zA-Zα-ω]\s*/\s*0(?![\d.a-zA-Z])"
                                      r"|/\s*\(\s*([a-zA-Zα-ω])\s*-\s*\1\s*\)", text):
        return "零分母", "除数为零时除法无定义。"
    for match in _CONVERSION.finditer(text):
        a, unit, b, other = match.groups()
        dim, factor = _UNITS[unit]
        dim2, factor2 = _UNITS[other]
        if dim != dim2 or Fraction(a) * factor != Fraction(b) * factor2:
            return "单位换算", f"核对{dim}与{dim2}，基准倍率分别为 {factor} 和 {factor2}。"
    for match in _NEGATIVE.finditer(text):
        factor, name, sign, rhs, new, result = match.groups()
        k = int(factor or 1)
        if k and (new != dict(zip("<>≤≥", "><≥≤"))[sign] or Fraction(result) * (-k) != Fraction(rhs)):
            return "不等号方向", f"两边除以 {-k}，{name} 的不等号必须反向，边界也要同时相除。"
    def coefficient(raw):
        return -1 if raw == "-" else 1 if raw in ("", "+") else int(raw)

    for match in _SQUARED.finditer(text.replace(" ", "")):
        inner, name, offset, linear, constant, rhs, result = match.groups()
        value = Fraction(result)
        lhs = (coefficient(inner) * value + int(offset)) ** 2 + int(constant or 0)
        if linear:
            lhs += coefficient(linear) * value
        if lhs != Fraction(rhs):
            return "代回原式", f"把 {name}={result} 代入括号平方，左边为 {lhs}，右边为 {rhs}。"
    for match in _AFFINE.finditer(text.replace(" ", "")):
        outer, inner, name, offset, divisor, extra, rhs, answer = match.groups()
        lhs = coefficient(outer) * (coefficient(inner) * Fraction(answer) + int(offset)) / int(divisor or 1) + int(extra or 0)
        if lhs != Fraction(rhs):
            return "代回原式", f"把 {name}={answer} 代回含括号的原式，左边为 {lhs}，右边为 {rhs}。"
    for match in _POLYNOMIAL.finditer(text.replace(" ", "")):
        coeff, name, square, linear, offset, rhs, result = match.groups()
        value = Fraction(result)
        lhs = coefficient(coeff) * value ** (2 if square else 1) + int(offset or 0)
        if linear:
            lhs += coefficient(linear) * value
        if lhs != Fraction(rhs):
            return "代回原式", f"把 {name}={result} 代回，左边为 {lhs}，右边为 {rhs}。"
    text = _numeric_notation(text)
    # Keep both operands in labelled products such as 密度0.25×区间长度2=0.5.
    text = re.sub(r"(?<=\d)\s*\*\s*(?:区间长度|长度|概率密度|密度)\s*(?=\d)", "*", text)
    text = re.sub(r"(?<=\d)\s*/\s*(?:总人数|总件数|总数|总面积|总量)\s*(?=\d)", "/", text)
    for match in _numeric_chains(text):
        raw = match[0].strip()
        if "=" not in raw and "/" not in raw:
            continue
        parts = raw.split("=")
        try:
            values = [_number(part.strip()) for part in parts]
        except ZeroDivisionError:
            return "零分母", "分母复算为零，不能执行除法。"
        if None not in values and len(set(values)) > 1:
            if (len(values) == 2 and re.search(r"近似|四舍五入|忽略.{0,4}误差|保留.{1,3}位", text)
                    and re.fullmatch(_NUM, parts[1].strip())):
                precision = len(parts[1].strip().partition(".")[2])
                if abs(values[0] - values[1]) <= Fraction(1, 2 * 10**precision):
                    continue
            return "等式复算", "等号两侧逐项复算为 " + "、".join(map(str, values)) + "。"
    return None


def equation_answers(stem, options):
    """Evaluate direct numeric root choices only, never optimize or select a branch."""
    if re.search(r"最|不是|不满足|不可能|正根|负根|取值范围|大于|小于|[<>≥≤]|之和|之积|的和|平方和|相加|倒数|相反数", stem):
        return None
    text = re.sub(r"\s+", "", stem).replace("−", "-").replace("＝", "=")
    found = re.search(r"(?:方程|满足|^)([a-zA-Z0-9^{}²().+\-=/]+=[+\-]?\d+(?:\.\d+)?)(?![a-zA-Z0-9.*/+-])", text)
    if not found or not re.search(r"解|满足|根|成立", text):
        return None
    equation = found[1]
    names = set(re.findall("[a-zA-Z]", equation))
    if len(names) != 1:
        return None
    name = names.pop()
    solutions = []
    for i, option in enumerate(options):
        value = option.replace(" ", "").replace("−", "-").removeprefix(name + "=")
        statement = f"{equation}⇒{name}={value}"
        if not any(pattern.fullmatch(statement) for pattern in (_SQUARED, _POLYNOMIAL, _AFFINE)):
            return None
        if not arithmetic(statement):
            solutions.append(i)
    return solutions


def _tree_issue(tree, text):
    for parent, direction, child in re.findall(
            r"([a-zA-Z0-9]+)的?([左右])(?:孩子|子结点|子节点)(?:是|为|指向)([a-zA-Z0-9]+|空)", text.replace(" ", "")):
        if parent in tree.children and (child in tree.children or child == "空"):
            actual = tree.children[parent][direction == "右"] or "空"
            if actual != child:
                return f"组件中 {parent} 的{direction}孩子为 {actual}。"
    if not all(re.fullmatch("[A-Z]", name) for name in tree.children):
        return
    if tree.labels:
        return
    if tree.mode == "stack" and tree.default_order == "in":
        text = re.sub(r"(?:出栈|打印)(?:序列|顺序)", "中序序列", text)
    if tree.mode == "leaves":
        text = re.sub(r"叶[结节]点(?:输出|打印)(?:序列|顺序)?", "叶序列", text)
    match = re.search(r"(先序|前序|中序|后序|叶)(?:遍历)?(?:输出|结果|序列|顺序)(?:为|是|[：:])\s*([A-Z][A-Z、，, ]*)", text)
    if not match:
        return
    sequence = re.sub(r"[^A-Z]", "", match[2])
    if (match[1] != "叶" and len(sequence) != len(tree.children)) or not set(sequence) <= tree.children.keys():
        return
    def order(name):
        if not name:
            return ""
        left, right = map(order, tree.children[name])
        if match[1] == "叶":
            return left + right or name
        if match[1] == "后序":
            return left + right + name
        return left + name + right if match[1] == "中序" else name + left + right
    if (expected := order(tree.root)) != sequence:
        return f"按组件左右边重算，{match[1]}结果为 {expected}。"


def reversed_pointer(code, line):
    match = _SWAP.search(code)
    if match:
        var = re.escape(match[2])
        if re.search(rf"先(?:让|将|把)?\s*{var}\s*(?:指向|移到|移动到|改为|更新为)(?:它的|其)?(?:后继|下一个|下一)"
                     rf"[^。；]{{0,18}}(?:再|然后|随后)(?:保存|记录|保留|备份)(?:原来|旧|之前)(?:的)?\s*{var}\b", line, re.ASCII):
            return match[0]


def unjustified_root(text):
    return (re.search(r"舍(?:去|弃)|丢弃|排除|只取", text)
            and re.search(r"[正负]根|另一个根|另一解", text)
            and not re.search(r"非负|非正|为正|为负|定义域|取值范围|不满足|不能为负|大于零|小于零|[<>≤≥]\s*0", text))


def _calculations(text):
    """Compare identical numeric inputs, not nearby answers or unrelated examples."""
    for line in re.split(r"[。；\n]", text):
        if "=" not in line or _WRONG.search(line) or re.search("约等|近似|四舍五入|保留.{1,3}位|[？?]", line):
            continue
        line = _numeric_notation(line)
        for match in _numeric_chains(line):
            parts = match[0].replace(" ", "").split("=")
            if (len(parts) != 2 or not re.fullmatch(_NUM, parts[1])
                    or not re.fullmatch(r"\d{1,8}[+*/-]\d{1,8}", parts[0])
                    or re.search(r"[\w+*/^-]$", line[:match.start()].rstrip(), re.ASCII)
                    or re.match(r"[a-zA-Z%]", line[match.end():])):
                continue
            yield parts[0], Fraction(parts[1]), match[0].strip()


def _filled_binary_levels(tree):
    level = [tree.root]
    while level:
        children = [child for node in level for child in tree.children[node] if child is not None]
        if children and (len(children) != 2 * len(level) or any(len(tree.children[n]) != 2 for n in level)):
            return False
        level = children
    return True


def _tree_count_conflict(page):
    """Compare two explicit last-level populations under a shared, full upper tree."""
    text = "\n".join(value for _, value in prose(page))
    if not re.search(r"(?:两棵树|二者)(?:的)?[结节]点数(?:量)?(?:相同|一样|相等)(?:[。；，,\n]|$)", text):
        return
    # Only compare if both examples explicitly share the same height and level origin.
    height = re.search(r"(?:两棵树|两树)高度(?:都是|均为|同为)\s*([2-9])\s*[（(]层\s*0\s*(?:到|至)\s*层\s*(\d)\s*[）)]", text)
    if not height or int(height[1]) != int(height[2]) + 1:
        return
    level = int(height[2])
    labels = r"树[甲乙丙丁A-Z]"
    sizes = {}
    for m in re.finditer(rf"({labels})[：:]\s*([^。\n]+)", text):
        line = m[2]
        upper = re.match(r"((?:层\s*\d\s*[、,，]?\s*)+)(?:全满|均满)[；;，,]\s*", line)
        if not upper or [int(i) for i in re.findall(r"\d", upper[1])] != list(range(level)):
            continue
        last = line[upper.end():]
        count = re.match(rf"层\s*{level}\s*(?:只有|仅有|共有)({_COUNT})个[结节]点[，,；;]?", last)
        if count:
            bottom = _count(count[1])
        elif re.match(rf"层\s*{level}\s*只有最[左右](?:边)?的?位置有[结节]点", last):
            bottom = 1
        elif count := re.match(rf"层\s*{level}\s*只有最[左右](?:边)?的?({_COUNT})个位置有[结节]点", last):
            bottom = _count(count[1])
        else:
            continue
        if bottom > 2**level:
            return
        size = 2**level - 1 + bottom
        if m[1] in sizes and sizes[m[1]] != size:
            return
        sizes[m[1]] = size
    if len(sizes) == 2 and len(set(sizes.values())) == 2:
        return "、".join(f"{label}有{size}个结点" for label, size in sizes.items()) + "，结点数不相同。"


def _diagram_issue(page, trees, snippets):
    if reason := _tree_count_conflict(page):
        yield "示例计数", reason
    for block in page.blocks:
        if (block.type in {"tree-representation", "binary-traversal"}
                and re.search(r"(?:^|[：:，, ])(?:最)?底层(?:结点|节点)?中间(?:留空|有空位|有缺口)$", block.title)
                and _filled_binary_levels(block)):
            yield "底层空位", "图中每层均已填满，与标题中间留空的说法冲突。"
    for tree in trees:
        if tree.mode != "leaves" and re.search(r"(?:输出|打印|统计|判定|检查)(?:所有|全部)?叶[结节]点", tree.title):
            yield "叶结点实验", "只输出左右孩子均为空的结点，须使用 leaves 模式。"
        if page.code and len(trees) == 1 and tree.mode == "stack" and tree.default_order == "in":
            # One explicit C loop only. A recursive routine or a fragment cannot establish this order.
            code = re.sub(r"/\*.*?\*/|//[^\n]*", "", page.code.text, flags=re.S)
            pushes = re.findall(r"\bPush\s*\(\s*(\w+)\s*,\s*(\w+)\s*\)", code)
            if len(pushes) == 1 and len(re.findall(r"\bprintf\s*\(", code)) == 1:
                stack, var = map(re.escape, pushes[0])
                pop = re.search(rf"\b{var}\s*=\s*Pop\s*\(\s*{stack}\s*\)", code)
                output = re.search(rf"\bprintf\s*\([^;]*,\s*{var}\s*->\s*Data\s*\)", code)
                left = re.search(rf"\b{var}\s*=\s*{var}\s*->\s*Left\b", code)
                if pop and output and left and output.start() < left.start() < pop.start():
                    yield "源码打印次序", "源码在左移前就打印，实验却在出栈后打印，请核对遍历方式。"
    for image in page.images:
        for note in image.notes:
            if not re.fullmatch("[红绿蓝]线右端", note.label):
                continue
            expected = re.search("实线右端在横轴(上方|下方|附近)", note.detail)
            if not expected:
                continue
            for _, statement in prose(page):
                if _WRONG.search(statement) or statement.endswith(("?", "？")):
                    continue
                for side in re.findall(note.label[0] + r"色?(?:实线|线|曲线)(?:的)?右端点?(?:位于|在)横轴(上方|下方|附近)", statement):
                    if side != expected[1]:
                        yield "坐标方位", note.detail
        data = image.reading
        if not data:
            continue
        if data.kind == "tree":
            if data.points:
                for parent, pair in data.children.items():
                    for side, child in enumerate(pair):
                        if child and ((data.points[child][0] - data.points[parent][0]) * (2 * side - 1) < 0):
                            yield "原图左右", f"{parent} 与 {child} 的横坐标和左右边不符。"
            for tree in trees:
                if tree.children.keys() == data.children.keys() and (
                        data.root != tree.root or data.children != tree.children):
                    yield "原图树结构", "原图识读与实验的根或左右孩子不一致。"
        elif data.kind == "ratio" and data.relation:
            source = snippets.get((image.source.material_id, image.source.page), "")
            for pair, value, excerpt in ratios(data.relation):
                if any(names == pair and v != value for names, v, _ in ratios(source)):
                    yield "倍率图文", f"原图识读「{excerpt}」与同页文字不符。"
        elif data.kind == "current":
            for _, text in prose(page):
                if _WRONG.search(text) or re.search(r"[?？]|假如|如果|反向|反转", text):
                    continue
                for direction in re.findall(r"(?:磁场方向|磁场|dB)(?:为|是|指向)?(垂直纸面向[里外])", text):
                    if data.direction and direction != data.direction:
                        yield "电流元方向", f"按图中电流元与位矢的叉积，方向应为{data.direction}。"
                # A schematic need not be to scale. Only compare claims about a measured angle.
                for angle in re.findall(r"(?:从图中|图上)量得(?:的)?夹角(?:约为|为|约)?(\d{1,3})[°度]", text):
                    if data.angle is not None and abs(int(angle) - data.angle) > 5:
                        yield "图上夹角", f"由图上两个矢量量得约 {data.angle}°，需核对标注。"


def operator_rows(pages):
    """Recognize only unambiguous operator determinants with simple variables."""
    found = set()
    for page in pages:
        if page.placeholder:
            continue
        for b in page.blocks:
            if b.type != "formula":
                continue
            for body in re.findall(r"\\begin\{vmatrix\}(.*?)\\end\{vmatrix\}", b.latex, re.S):
                rows = [row.split("&") for row in re.split(r"\\\\", body) if row.strip()]
                if len(rows) != 3 or any(len(row) != 3 for row in rows):
                    continue
                axes = [re.fullmatch(r"(?:\\partial|∂)\s*_?\s*(?:\{([a-zA-Z])\}|([a-zA-Z]))", x.strip())
                        for x in rows[1]]
                fields = tuple(x.strip() for x in rows[2])
                if not all(axes) or not all(re.fullmatch("[a-zA-Z]", f) for f in fields):
                    continue
                coords = tuple(m[1] or m[2] for m in axes)
                if len(set(coords + fields)) == 6:
                    found.add((coords, fields))
    return next(iter(found)) if len(found) == 1 else None


def cofactor_guide(rows):
    axes, fields = rows
    def derivative(i, j):
        return f"∂{fields[j]}/∂{axes[i]}"
    coefficients = [derivative(i, j) + " − " + derivative(j, i) for i, j in ((1, 2), (2, 0), (0, 1))]
    return ("仅在沿用相同行列式时，沿首行展开，三个带符号的余子式依次是"
            + "、".join(coefficients) + "。算子作用在右侧函数上，按余子式交叉求导。")


def operator_conflict(page, prior):
    rows = operator_rows([*prior, page])
    if not rows:
        return None
    axes, fields = rows
    for field, text in prose(page):
        if not text or field.endswith(".latex") or page.kind == "counter":
            continue
        if field.startswith("blocks.") and _WRONG.search(page.blocks[int(field.split(".")[1])].title or ""):
            continue
        for sentence in re.split(r"[。\n！？]", text):
            if (_WRONG.search(sentence) or re.search(r"不能|不可|不要|并非|不是|误把|散度|反例|错误", sentence)
                    or "展开" not in sentence and "配对" not in sentence):
                continue
            compact = re.sub(r"\s+", "", sentence)
            diagonal = all(f"∂{axis}作用于{f}" in compact for axis, f in zip(axes, fields))
            reversed_ops = any(f"{fields[i]}·∂{axes[j]}" in compact and f"{fields[j]}·∂{axes[i]}" in compact
                               for i, j in ((0, 1), (1, 2), (2, 0)))
            if diagonal or reversed_ops:
                return Concern(field, sentence, "算子行列式展开", cofactor_guide(rows))
    return None


def inspect_page(page, snippets, prior=()):
    """Return independently reproducible contradictions and narrowly selected semantic risks."""
    if page.placeholder:
        return []
    sources = [snippets.get((ref.material_id, ref.page), "") for ref in page.sources]
    sources = [s for s in sources if s.strip()]
    code = page.code.text if page.code else "\n".join(sources) if len(sources) == 1 else ""
    trees = [b for b in page.blocks if b.type == "binary-traversal"]
    issues = []
    if issue := operator_conflict(page, prior):
        issues.append(issue)
    for label, reason in _diagram_issue(page, trees, snippets):
        issues.append(Concern("title", "图与实验", "媒体冲突", label + " · " + reason, reason))
    sources.extend(image.reading.relation for image in page.images if image.reading and image.reading.relation)
    for i, block in enumerate(page.blocks):
        if block.type == "prediction":
            if error := quiz_error(block, []):
                issues.append(Concern(f"blocks.{i}.explanation", block.explanation, "原式冲突", error))
            if block.hints and checked_hints(block, block.hints) != block.hints:
                issues.append(Concern(f"blocks.{i}.hints", "提示与题目不符", "原式冲突", "请重新核对错项提示。"))
        if block.type == "formula" and not _WRONG.search(block.title):
            if reason := symbol_error(block.latex, block.text):
                issues.append(Concern(f"blocks.{i}.text", block.text, "原式冲突", reason, block.latex))
        if block.type == "steps" and not _WRONG.search(block.title):
            for first, second in zip(block.steps, block.steps[1:]):
                joined = f"{first.title} {first.text} {second.title} {second.text}"
                if _WRONG.search(joined) or re.search("[?？]", joined):
                    continue
                pair = "先" + first.text.rstrip("。；") + "，再" + second.text
                if orig := reversed_pointer(code, pair):
                    issues.append(Concern(f"blocks.{i}", "跨步骤指针", "指针步骤冲突", joined, orig))
    calculations = None
    statements = []
    for field, text in prose(page):
        block = page.blocks[int(field.split(".")[1])] if field.startswith("blocks.") else None
        if block and _WRONG.search(block.title):
            continue
        if block and block.type in {"steps", "diagram"} and field.count(".") == 4:
            part = (block.steps if block.type == "steps" else block.items)[int(field.split(".")[3])]
            if _WRONG.search(part.title):
                continue
        for sentence, resolved in zip(re.split(r"[。；\n]", text), re.split(r"[。；\n]", resolve_ratios(text))):
            if sentence.endswith(("？", "?")) and not _WRONG.search(sentence) and (error := premise_error(sentence)):
                issues.append(Concern(field, sentence, "原式冲突", error))
            if (not sentence or _WRONG.search(sentence) or sentence.endswith(("？", "?"))
                    or re.search(r"无定义|没有意义|不可计算|不能除以|(?:是|为)错误|不成立|(?:结果)?不存在$", sentence)):
                continue
            args = field, sentence
            if "显" in sentence or "不含" in sentence:
                statements.append(sentence)
            if error := condition_error(sentence, page.title + (page.claim or "") + text):
                issues.append(Concern(*args, "原式冲突", error))
            if reason := derivation_error(sentence):
                issues.append(Concern(*args, "学科推导", reason))
            if "倍" in sentence or "相当于" in sentence:
                for pair, multiplier, _ in ratios(resolved):
                    if set(pair) & {"前者", "后者"}:
                        continue
                    for source in sources:
                        for names, value, excerpt in ratios(source):
                            if names == pair and value != multiplier:
                                issues.append(Concern(*args, "倍率冲突", "原文与讲解给出了不同倍数。", excerpt))
            if note := arithmetic(sentence):
                issues.append(Concern(*args, *note))
            if "=" in sentence:
                for lhs, answer, _ in _calculations(sentence):
                    if calculations is None:
                        calculations = [entry for source in sources for entry in _calculations(source)]
                    for expr, original, excerpt in calculations:
                        if expr == lhs and answer != original:
                            issues.append(Concern(*args, "原式冲突", "原页相同算式的结果不同，须核对上下文。", excerpt))
                            break
            if match := _INDEX.search(sentence):
                size, index = map(int, match.groups())
                if ("从0开始" in text.replace(" ", "") or "从零开始" in text) and (
                        not 0 <= index < size or ("合法下标" not in match[0] and index != size - 1)):
                    issues.append(Concern(*args, "下标越界", f"从零编号的 {size} 个元素不能访问下标 {index}。"))
            if orig := reversed_pointer(code, sentence):
                issues.append(Concern(*args, "指针次序", "先保存原指向，再移动指针。", orig))
            if len(trees) == 1 and (proof := _tree_issue(trees[0], sentence)):
                issues.append(Concern(*args, "树结构", proof))
            if match := _QUOTE.search(sentence):
                if sources and not any("".join(match[1].split()) in "".join(s.split()) for s in sources):
                    issues.append(Concern(*args, "引文冲突", "所引原句未在本页可读原文中找到。", sources[0][:180]))
            if _RISK.search(sentence) or unjustified_root(sentence):
                issues.append(Concern(*args, "高风险推理", "独立核对适用范围、非零条件、遗漏的解或无依据推广。",
                                      needs_judgment=True))
    if conflict := dependency_error(statements):
        issues.append(Concern("claim", "变量依赖", "原式冲突", conflict))
    # A heading such as "常见误解" does not make the author's subsequent
    # explanation exempt. Inspect the full field before trusting a summary.
    for field, text in prose(page):
        if issue := endpoint_error(text):
            issues.append(Concern(*(field, text), "端点代入", issue))
        for sentence in re.split(r"(?<=[。！？\n])", text):
            if reason := logic_error(sentence):
                issues.append(Concern(*(field, sentence), "量词推理", reason))
    return issues
