"""Offline replay of the interview's numeric drafts against independent sample values."""

import math
import operator
from collections.abc import Callable, Mapping, Set


_OPERATIONS = {
    "add": operator.add,
    "sub": operator.sub,
    "mul": operator.mul,
    "div": operator.truediv,
    "min": min,
    "max": max,
}
_MAX_LEVELS = 16  # The original interview checker counted the root as level one.
_MAX_NODES = 511


def _number(value: object) -> float:
    if type(value) not in (int, float):  # JSON booleans are not numbers.
        raise ValueError("数值必须是整数或浮点数。")
    try:
        result = float(value)
    except OverflowError as exc:
        raise ValueError("数值超出浮点范围。") from exc
    if not math.isfinite(result):
        raise ValueError("数值必须有限。")
    return result


def _valid_name(name: object) -> bool:
    return isinstance(name, str) and name.isascii() and name.isalpha() and name.islower()


def evaluate(expr: object, variables: Mapping[str, float], *, ops: Set[str]) -> float:
    """Evaluate one bounded JSON expression using only the operators allowed for this draft."""
    if not isinstance(ops, Set) or not ops <= _OPERATIONS.keys():
        raise ValueError("允许的算子集合无效。")
    if not isinstance(variables, Mapping) or not all(map(_valid_name, variables)):
        raise ValueError("变量名必须是小写英文字母。")
    values = {key: _number(value) for key, value in variables.items()}
    remaining = _MAX_NODES

    def visit(node: object, level: int) -> float:
        nonlocal remaining
        remaining -= 1
        if level > _MAX_LEVELS or remaining < 0:
            raise ValueError("表达式层数或节点数超限。")
        if isinstance(node, str):
            if node not in values:
                raise ValueError("表达式引用了未声明的变量。")
            return values[node]
        if not isinstance(node, list):
            return _number(node)
        if len(node) != 3 or not isinstance(node[0], str) or node[0] not in ops:
            raise ValueError("表达式必须使用获准的二元算子。")
        op, left, right = node
        a = visit(left, level + 1)
        b = visit(right, level + 1)
        if op == "div" and b == 0:
            raise ValueError("除数不能为零。")
        return _number(_OPERATIONS[op](a, b))

    return visit(expr, 1)


def check_samples(
    draft: dict,
    input_grid: list[tuple[float, ...]],
    expected: Callable[..., list[float]],
    *,
    ops: Set[str],
) -> dict:
    """Replay in control order. Maxima describe actual outputs on the supplied grid only."""
    if not isinstance(draft, dict) or not isinstance(input_grid, list) or not input_grid:
        raise ValueError("回放需要草稿和非空样本。")
    controls, outputs = draft.get("controls"), draft.get("outputs")
    if not isinstance(controls, list) or not controls or not isinstance(outputs, list) or not outputs:
        raise ValueError("草稿必须包含非空控件列表和输出列表。")
    names = [control.get("id") if isinstance(control, dict) else None for control in controls]
    if not all(map(_valid_name, names)) or len(set(names)) != len(names):
        raise ValueError("控件 ID 必须为互不重复的小写英文字母串。")
    if any(not isinstance(output, dict) or "expr" not in output for output in outputs):
        raise ValueError("每个输出都需要表达式。")

    passed = 0
    first_failure = None
    maxima = [-math.inf] * len(outputs)
    for inputs in input_grid:
        if not isinstance(inputs, tuple) or len(inputs) != len(names):
            raise ValueError("样本输入与控件数量不符。")
        variables = dict(zip(names, map(_number, inputs), strict=True))
        reference = expected(*inputs)
        if not isinstance(reference, list) or len(reference) != len(outputs):
            raise ValueError("参考值与草稿输出数量不符。")
        target = [_number(value) for value in reference]
        actual = [evaluate(output["expr"], variables, ops=ops) for output in outputs]
        maxima = [max(m, a) for m, a in zip(maxima, actual, strict=True)]
        if all(math.isclose(a, b, rel_tol=1e-10, abs_tol=1e-10) for a, b in zip(actual, target, strict=True)):
            passed += 1
        elif first_failure is None:
            first_failure = {"inputs": list(inputs), "expected": target, "actual": actual}
    return {"tested": len(input_grid), "passed": passed, "first_failure": first_failure, "maxima": maxima}
