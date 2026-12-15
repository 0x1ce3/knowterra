"""Explicit classification and non-overlapping text budgets for the lesson audit."""

import argparse
import ast
from collections import Counter
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.knowterra.lesson_quality import PAGE_BODY_LIMITS

REGISTRY_FILE = Path(__file__).with_suffix(".json")
GRADES = ("BLOCK", "advisory")


def register_rules(entries):
    rules = {}
    for entry in entries:
        rule_id = entry.get("id")
        grade = entry.get("grade")
        if grade not in GRADES:
            raise AssertionError(f"{rule_id}: 规则必须明确标记等级 BLOCK 或 advisory")
        if not rule_id or rule_id in rules:
            raise AssertionError(f"{rule_id}: 规则 ID 缺失或重复")
        costs = entry.get("recommended_chars")
        if not isinstance(costs, dict) or any(
            page not in PAGE_BODY_LIMITS or type(chars) is not int or chars < 0 for page, chars in costs.items()
        ):
            raise AssertionError(f"{rule_id}: recommended_chars 必须为按页型登记的非负整数字数")
        rules[rule_id] = entry
    return rules


def verify_rule_sites(rules, root):
    directory = root / "backend" / "knowterra"
    observed = set()
    for name in ("lesson_quality.py", "lesson_content.py", "lesson_generation.py", "lesson_practice.py"):
        tree = ast.parse((directory / name).read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Raise) and node.exc is not None:
                observed.add(f"{name}:{node.lineno}")
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
                call = node.value
                if isinstance(call.func, ast.Attribute) and call.func.attr == "append" and call.args:
                    if ast.unparse(call.func.value) in {"warnings", "findings", "pages[page_id].review_flags", "lesson.review_flags"}:
                        observed.add(f"{name}:{node.lineno}")
            if name == "lesson_content.py" and isinstance(node, ast.Yield) and isinstance(node.value, ast.Tuple):
                observed.add(f"{name}:{node.lineno}")
    checks = "lesson_checks.py"
    for node in ast.walk(ast.parse((directory / checks).read_text(encoding="utf-8"))):
        if isinstance(node, ast.Return) and isinstance(node.value, ast.Tuple):
            observed.add(f"{checks}:{node.lineno}")
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "Concern"
                and len(node.args) > 1 and isinstance(node.args[1], ast.Constant)):
            observed.add(f"{checks}:{node.lineno}")
    # The frozen inventory also includes the union schema and recovery opening contract.
    for name, marker in (("schema.py", "blocks: list[Block]"),
                         ("lesson_recovery.py", "降级开场必须"),
                         ("lesson_verification.py", "def hold(reason)")):
        line = next(i for i, text in enumerate((directory / name).read_text(encoding="utf-8").splitlines(), 1) if marker in text)
        observed.add(f"{name}:{line}")
    registered = {entry["site"] for entry in rules.values()}
    if observed != registered:
        raise AssertionError(f"未注册规则位置：{sorted(observed - registered)}；失效注册：{sorted(registered - observed)}")


def budget_rows(rules, limits):
    for page, limit in limits.items():
        active = {rule_id: entry["recommended_chars"][page] for rule_id, entry in rules.items()
                  if entry["recommended_chars"].get(page, 0)}
        yield page, sum(active.values()), limit, active


def render_rule_table(rules):
    grades = Counter(entry["grade"] for entry in rules.values())
    lines = [
        "# 知洲 R11 规则分级与页面预算", "",
        f"规则 {len(rules)} 条，BLOCK {grades['BLOCK']}，advisory {grades['advisory']}，未标 0。", "",
        "| 规则 | 文件与行号 | 等级 | 触发条件 | recommended_chars（页型:字数） | 计量依据 |",
        "|---|---|---|---|---|---|",
    ]
    for entry in rules.values():
        chars = "、".join(f"{page}:{cost}" for page, cost in entry["recommended_chars"].items())
        lines.append(f"| {entry['id']} | {entry['site']} | {entry['grade']} | {entry['condition']} | "
                     f"{chars or '0'} | {entry['budget_basis']} |")
    lines.extend(["", "## 独立预算核对", "",
                  "按每种页型汇总生效规则的独立正文配额。计入引言、块标题、题干与选项；共用正文和互斥兜底仅在归属规则计一次。建议配额用于诊断，样本实际占用仍以渲染正文计。",
                  "", "| 页型 | 建议值合计 | 上限 | 占用率 | 贡献规则及超预算组合 |",
                  "|---|---:|---:|---:|---|"])
    for page, total, limit, active in budget_rows(rules, PAGE_BODY_LIMITS):
        parts = " + ".join(f"{rule_id} {chars}" for rule_id, chars in active.items())
        status = (f"超出 {total-limit} 字；{parts}。优先缩减重复，仍超额时拆页或调整上限。"
                  if total > limit else f"{parts}；余量 {limit-total} 字")
        lines.append(f"| {page} | {total} | {limit} | {total / limit:.1%} | {status} |")
    return "\n".join(lines) + "\n"


RULES = register_rules(json.loads(REGISTRY_FILE.read_text(encoding="utf-8")))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    verify_rule_sites(RULES, Path(__file__).resolve().parents[1])
    args.output.write_text(render_rule_table(RULES), encoding="utf-8")


if __name__ == "__main__":
    main()
