"""Compile a bounded, single-variable JSON expression into exact decimal display pairs."""

from collections.abc import Callable
from fractions import Fraction
import operator
import re


_OPERATORS = {
    "add": operator.add,
    "sub": operator.sub,
    "mul": operator.mul,
    "div": operator.truediv,
    "min": min,
    "max": max,
}
OPERATIONS = frozenset(_OPERATORS)
_MAX_LEVELS = 16
_MAX_NODES = 127
_MAX_BITS = 256
_MAX_POINTS = 1001
_DIGITS = 12
_LIMIT = 10 ** _DIGITS
_DECIMAL = re.compile(r"-?(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,12})?")


def parse_number(value: str) -> Fraction:
    """Read a plain, signed ASCII decimal with up to 12 digits on each side of the point."""
    if type(value) is not str or not _DECIMAL.fullmatch(value):
        raise ValueError("请输入十进制数，整数和小数各至多 12 位。")
    return Fraction(value)


def _constant(value: object) -> Fraction:
    # A decimal token can travel as {"decimal":"..."} without a JSON float round-trip.
    if type(value) is dict and value.keys() == {"decimal"}:
        return parse_number(value["decimal"])
    # Check the magnitude before converting potentially huge integers to text.
    if type(value) in (int, float) and -_LIMIT < value < _LIMIT:
        number = Fraction(str(value))  # Use the decimal literal, not the binary float ratio.
        if _LIMIT % number.denominator == 0:
            return number
    raise ValueError("表达式只接受变量 x 或有限数字常量，整数和小数各至多 12 位。")


def _compile(expression: object, operations: frozenset[str]) -> Callable[[Fraction], Fraction]:
    if (type(operations) is not frozenset or len(operations) > len(_OPERATORS)
            or any(type(op) is not str or op not in _OPERATORS for op in operations)):
        raise ValueError("允许的算子集合无效。")
    remaining = _MAX_NODES

    def visit(node: object, level: int) -> Callable[[Fraction], Fraction]:
        nonlocal remaining
        remaining -= 1
        if level > _MAX_LEVELS or remaining < 0:
            raise ValueError("表达式层数或节点数超限。")
        if type(node) is str and node == "x":
            return lambda x: x
        if type(node) is not list:
            number = _constant(node)
            return lambda x: number
        if len(node) != 3 or type(node[0]) is not str or len(node[0]) != 3 or node[0] not in operations:
            raise ValueError("表达式必须使用获准的二元算子。")
        operation = _OPERATORS[node[0]]
        left = visit(node[1], level + 1)
        right = visit(node[2], level + 1)

        def evaluate(x: Fraction) -> Fraction:
            result = operation(left(x), right(x))
            if result.numerator.bit_length() > _MAX_BITS or result.denominator.bit_length() > _MAX_BITS:
                raise ValueError("表达式中间数值超限。")
            return result

        return evaluate

    return visit(expression, 1)


def _fixed(value: Fraction, precision: int) -> str:
    # ROUND_HALF_UP on the exact ratio, with a single rounding step even for recurring decimals.
    scale = 10 ** precision
    units, remainder = divmod(abs(value.numerator) * scale, value.denominator)
    if 2 * remainder >= value.denominator:
        units += 1
    whole, fraction = divmod(units, scale)
    if whole >= _LIMIT:
        raise ValueError("显示结果的整数部分超出 12 位。")
    sign = "-" if value.numerator < 0 and units else ""
    digits = f".{fraction:0{precision}d}" if precision else ""
    return f"{sign}{whole}{digits}"


def compile_range(
    expression: object, *, lower: str, upper: str, step: str, precision: int, operations: frozenset[str]
) -> list[tuple[str, str]]:
    """Evaluate every selectable point, rejecting the entire program if any point fails."""
    if type(precision) is not int or not 0 <= precision <= 8:
        raise ValueError("显示精度须为 0 至 8 的整数。")
    start, stop, delta = map(parse_number, (lower, upper, step))
    if start >= stop or delta <= 0:
        raise ValueError("下限须小于上限，步长须为正。")
    intervals = (stop - start) / delta
    if intervals.denominator != 1 or intervals.numerator >= _MAX_POINTS:
        raise ValueError("步长须恰好到达上限，含两端最多 1001 个点。")

    evaluate = _compile(expression, operations)
    pairs = []
    x = start
    for _ in range(intervals.numerator + 1):
        label = _fixed(x, _DIGITS).rstrip("0").rstrip(".")
        try:
            pairs.append((label, _fixed(evaluate(x), precision)))
        except ZeroDivisionError as exc:
            raise ValueError(f"x={label} 时除数为零。") from exc
        x += delta
    return pairs
