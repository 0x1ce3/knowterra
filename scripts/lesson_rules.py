"""Explicit classification and non-overlapping text budgets for the lesson audit."""

import argparse
import ast
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.knowterra.lesson_quality import PAGE_BODY_LIMITS

REGISTRY_FILE = Path(__file__).with_suffix(".json")
GRADES = ("BLOCK", "advisory")


def register_rules(entries):
    rules = {}
    sites = set()
    for entry in entries:
        rule_id = entry.get("id")
        grade = entry.get("grade")
        if grade not in GRADES:
            raise AssertionError(f"{rule_id}: 规则必须明确标记等级 BLOCK 或 advisory")
        if not rule_id or rule_id in rules:
            raise AssertionError(f"{rule_id}: 规则 ID 缺失或重复")
        site = entry.get("site")
        if not site or site in sites:
            raise AssertionError(f"{rule_id}: 规则位置缺失或重复 {site}")
        sites.add(site)
        if not entry.get("anchor"):
            raise AssertionError(f"{rule_id}: 缺少规则锚点")
        costs = entry.get("recommended_chars")
        if not isinstance(costs, dict) or any(
            page not in PAGE_BODY_LIMITS or type(chars) is not int or chars < 0 for page, chars in costs.items()
        ):
            raise AssertionError(f"{rule_id}: recommended_chars 必须为按页型登记的非负整数字数")
        rules[rule_id] = entry
    return rules


def collect_rule_sites(root):
    """Inventory for manual review, never rewrite the frozen registry on verification.

    File and line alone miss two rules trading places or a condition changing
    in situ. Bind each entry to the enclosing function, nearest guard and
    audited statement. Source spans avoid Python-version-specific AST dumps.
    """
    directory = root / "backend" / "knowterra"
    observed = {}

    def record(node):
        site = f"{name}:{node.lineno}"
        owner = []
        guard = None
        parent = parents.get(node)
        while parent is not None:
            if isinstance(parent, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                owner.append(parent.name)
            elif guard is None and isinstance(parent, ast.If):
                guard = parent.test
            parent = parents.get(parent)
        parts = []
        for item in (guard, node):
            if item is not None:
                parts.extend(line.strip() for line in lines[item.lineno-1:item.end_lineno])
        fingerprint = sha256("\n".join(parts).encode("utf-8")).hexdigest()[:16]
        if site in observed:
            raise AssertionError(f"{site}: 同一行有多个规则站点，请分行")
        observed[site] = ".".join(reversed(owner)) + "#" + fingerprint

    for name in ("lesson_quality.py", "lesson_content.py", "lesson_generation.py", "lesson_practice.py",
                 "lesson_checks.py", "schema.py", "lesson_recovery.py", "lesson_verification.py"):
        source = (directory / name).read_text(encoding="utf-8")
        lines = source.splitlines()
        tree = ast.parse(source)
        parents = {child: parent for parent in ast.walk(tree) for child in ast.iter_child_nodes(parent)}
        # Only the page union, fallback opening contract and withholding hook
        # belong to this inventory in these three modules.
        marker = {"schema.py": "blocks: list[Block]", "lesson_recovery.py": "降级开场必须",
                  "lesson_verification.py": "def hold(reason)"}.get(name)
        if marker:
            matches = [i for i, line in enumerate(lines, 1) if marker in line]
            if len(matches) != 1:
                raise AssertionError(f"{name}: 规则标记缺失或重复 {marker}")
            anchor, = (n for n in ast.walk(tree) if isinstance(n, ast.stmt) and n.lineno == matches[0])
            record(anchor)
            continue
        for node in ast.walk(tree):
            if name == "lesson_checks.py":
                if isinstance(node, ast.Return) and isinstance(node.value, ast.Tuple):
                    record(node)
                if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "Concern"
                        and len(node.args) > 1 and isinstance(node.args[1], ast.Constant)):
                    record(node)
                continue
            if isinstance(node, ast.Raise) and node.exc is not None:
                record(node)
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
                call = node.value
                if isinstance(call.func, ast.Attribute) and call.func.attr == "append" and call.args:
                    if ast.unparse(call.func.value) in {"warnings", "findings", "pages[page_id].review_flags", "lesson.review_flags"}:
                        record(node)
            if name == "lesson_content.py" and isinstance(node, ast.Yield) and isinstance(node.value, ast.Tuple):
                record(node)
    return observed


def verify_rule_sites(rules, root):
    anchors = collect_rule_sites(root)
    observed = set(anchors)
    registered = {entry["site"] for entry in rules.values()}
    if len(registered) != len(rules):
        raise AssertionError("规则位置重复")
    if observed != registered:
        # Suggest moves only when the statement and its enclosing guard still match.
        moves = []
        for rule_id, entry in rules.items():
            if entry["site"] in observed:
                continue
            candidates = [s for s in observed - registered if anchors[s] == entry["anchor"]]
            if len(candidates) == 1:
                moves.append(f"{rule_id} → {candidates[0]}")
        raise AssertionError(f"未注册规则位置：{sorted(observed - registered)}；"
                             f"失效注册：{sorted(registered - observed)}；请核对移动候选：{moves}")

    mismatches = [f"{rule_id} {r['site']} → {anchors[r['site']]}" for rule_id, r in rules.items()
                  if anchors[r["site"]] != r["anchor"]]
    if mismatches:
        raise AssertionError(f"规则锚点变化，请核对触发条件及等级：{mismatches}")


def budget_rows(rules, limits):
    for page, limit in limits.items():
        active = {rule_id: entry["recommended_chars"][page] for rule_id, entry in rules.items()
                  if entry["recommended_chars"].get(page, 0)}
        yield page, sum(active.values()), limit, active


def render_rule_table(rules):
    grades = Counter(entry["grade"] for entry in rules.values())
    lines = [
        "# 知洲微课规则分级与页面预算", "",
        f"规则 {len(rules)} 条，BLOCK {grades['BLOCK']}，advisory {grades['advisory']}，未标 0。", "",
        "| 规则 | 文件与行号 | 等级 | 触发条件 | recommended_chars（页型:字数） | 计量依据 | 函数与校验指纹 |",
        "|---|---|---|---|---|---|---|",
    ]
    for entry in rules.values():
        chars = "、".join(f"{page}:{cost}" for page, cost in entry["recommended_chars"].items())
        lines.append(f"| {entry['id']} | {entry['site']} | {entry['grade']} | {entry['condition']} | "
                     f"{chars or '0'} | {entry['budget_basis']} | {entry['anchor']} |")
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
    parser.add_argument("output", help="verify 仅核验，或指定 Markdown 输出路径")
    args = parser.parse_args()
    verify_rule_sites(RULES, Path(__file__).resolve().parents[1])
    # Freeze bytes identically on Windows and Linux. A literal "verify" is
    # read-only even if the working directory already contains such a file.
    table = render_rule_table(RULES).encode("utf-8")
    if args.output != "verify":
        Path(args.output).write_bytes(table)
    print(f"RULES OK: {len(RULES)} SHA: {sha256(table).hexdigest()}")


if __name__ == "__main__":
    main()
