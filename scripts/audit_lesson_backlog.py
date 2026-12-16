"""Preview lesson repairs from a local SQLite snapshot. No application startup or model calls."""

import argparse
from collections import Counter
from contextlib import closing
from html import escape
import json
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from knowterra.lesson_status import content_status, practice_only, protected_lesson, quality_status
from knowterra.schema import ProjectDefinition
from knowterra.study_route import teaching_nodes
from knowterra.teaching import can_teach


# Order is for a human reviewing one project, not a replacement generation queue.
PRIORITIES = ("核对推理", "补开场", "核查缺课", "补占位", "核对降级", "仅补测验", "核查整节")
COUNTS = {
    "nodes": "节点", "teachable": "可学", "ready": "就绪", "partial": "待补",
    "missing": "缺课", "legacy": "旧块", "reference": "资料", "container": "目录",
    "review": "归属待核", "placeholder_pages": "占位页", "hook_placeholders": "占位开场",
    "degraded_pages": "降级页", "withheld_pages": "推理待核记录", "affected_pages": "去重问题页",
    "practice_pending": "待组题", "pending_with_error": "其中组题失败", "failed_jobs": "全部失败任务",
    "practice_only": "待补中仅缺测验",
}


def _reason(message: str) -> str:
    # The original provider error may contain credentials, URLs or quoted course content.
    for marker, category in (
        ("鉴权", "鉴权失败"), ("无法连接", "连接失败"), ("暂不可用", "服务不可用"),
        ("超时", "超时"), ("校验", "校验未通过"), ("正文推理待核对", "推理待核"),
    ):
        if marker in message:
            return category
    return "其他"


def _failures(db, project_id):
    # Older projects may predate persistent jobs or error_status.
    columns = {row[1] for row in db.execute("PRAGMA table_info(lesson_jobs)")}
    if "error" not in columns:
        return None
    status = "error_status" if "error_status" in columns else "NULL"
    jobs = []
    for key, error, code in db.execute(
        f"SELECT node_id, error, {status} FROM lesson_jobs "
        "WHERE project_id=? AND error IS NOT NULL AND error<>'' ORDER BY node_id", (project_id,)
    ):
        node_id, _, kind = key.partition("#")
        jobs.append(dict(node_id=node_id, kind=kind or "lesson", error_status=code, category=_reason(error)))
    return jobs


def _inspect(project, failures):
    counts = Counter(dict.fromkeys(COUNTS, 0))
    nodes, plan = [], []
    # Preserve the order of prerequisites within each priority band.
    ordered = teaching_nodes(project)
    counts["teachable"] = len(ordered)
    counts["failed_jobs"] = len(failures or ())
    practice_errors = {job["node_id"] for job in failures or () if job["kind"] == "practice"}
    for node in [*ordered, *(n for n in project._nodes_by_id().values() if not can_teach(n))]:
        lesson = node.lesson
        state = content_status(node) if can_teach(node) else node.teaching_role
        legacy = state == "ready" and lesson is None
        pending = bool(lesson and lesson.practice_pending)
        withheld = lesson.generation_stats.withheld_pages if lesson else 0
        row = dict(
            node_id=node.id, title=node.title, content_status=state,
            stored_status=lesson.status.value if lesson else None, legacy=legacy,
            protected=protected_lesson(lesson), quality_status=quality_status(lesson) if lesson else None,
            sources=[ref.model_dump() for ref in node.source_refs], source_pages=node.source_pages,
            practice_pending=pending, withheld_pages=withheld, pages=[],
        )
        nodes.append(row)
        counts["nodes"] += 1
        counts[state] += 1
        counts["legacy"] += int(legacy)
        if not can_teach(node):
            continue
        counts["practice_only"] += int(practice_only(lesson))
        counts["practice_pending"] += int(pending)
        counts["pending_with_error"] += int(pending and node.id in practice_errors)
        counts["withheld_pages"] += withheld

        for page in lesson.pages if lesson else ():
            # Only count retained screens here. A withheld split draft may have collapsed
            # to a single placeholder, so generation_stats.withheld_pages is separate.
            flags = [name for name in ("placeholder", "degraded") if getattr(page, name)]
            if any("正文推理待核对" in f for f in page.review_flags) or page.title == "本页推理待核对":
                flags.append("withheld")
            if not flags:
                continue
            hook = page.kind == "hook" or (page.kind is None and page.stage == "why")
            counts["placeholder_pages"] += int(page.placeholder)
            counts["hook_placeholders"] += int(page.placeholder and hook)
            counts["degraded_pages"] += int(page.degraded)
            counts["affected_pages"] += 1
            if "withheld" in flags:
                action = "核对推理"
            elif hook:
                action = "补开场"
            else:
                action = "补占位" if page.placeholder else "核对降级"
            reasons = sorted({_reason(f) for f in page.review_flags if f.startswith("W1 L3")})
            item = dict(page_id=page.id, kind=page.kind or page.stage, flags=flags,
                        sources=[ref.model_dump() for ref in page.sources], reasons=reasons)
            row["pages"].append(item)
            plan.append(dict(node_id=node.id, action=action, **item))
        if state == "missing":
            plan.append(dict(node_id=node.id, action="核查缺课"))
        elif withheld and not any("withheld" in page["flags"] for page in row["pages"]):
            plan.append(dict(node_id=node.id, action="核对推理"))
        elif state == "partial" and not row["pages"]:
            plan.append(dict(node_id=node.id, action="仅补测验" if practice_only(lesson) else "核查整节"))
    plan.sort(key=lambda item: PRIORITIES.index(item["action"]))
    return dict(counts=counts, nodes=nodes, failed_jobs=failures, review_order=plan)


def audit(database: Path) -> dict:
    """Read one consistent snapshot, without Store startup, migrations or cloud configuration."""
    projects = []
    totals = Counter(dict.fromkeys(COUNTS, 0))
    uri = database.resolve(strict=True).as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        for key, title, raw in db.execute("SELECT id, title, definition FROM projects ORDER BY id"):
            try:
                definition = ProjectDefinition.model_validate_json(raw)
            except ValueError:
                raise ValueError(f"项目 {key} 的定义无法校验，未生成部分统计。") from None
            report = _inspect(definition, _failures(db, key))
            projects.append(dict(project_id=key, title=title, **report))
            totals.update(report["counts"])
    if any(p["failed_jobs"] is None for p in projects):
        for counts in [totals, *(p["counts"] for p in projects)]:
            counts["failed_jobs"] = counts["pending_with_error"] = None
    return {"totals": totals, "projects": projects}


def _cell(value) -> str:
    if value is None:
        return "—"
    return escape(" ".join(str(value).splitlines())).replace("|", "&#124;")


def _table(headers, rows):
    return ["| " + " | ".join(headers) + " |", "|" + "---|" * len(headers),
            *("| " + " | ".join(map(_cell, row)) + " |" for row in rows), ""]


def markdown(data):
    lines = [
        "# 知洲 · 旧课补全预览", "",
        "只读本地快照，未调用模型、入队或改课。按课程列出建议核对顺序，同优先级按学习路线排序。已审核或发布的课只在副本核查。", "",
        "旧块计入就绪。待补含旧版组题失败的微课，标为仅补测验。资料、目录和归属待核不计入可学。待组题单列，失败任务仅含库中仍保留的错误，缺表显示 —。", "",
        "占位和降级可重叠，问题页按工程、节点、页 ID 去重。推理待核记录取生成统计，可能涉及已合并的草稿，不能与问题页相加。", "",
    ]
    for keys in (list(COUNTS)[:9], list(COUNTS)[9:]):
        rows = [[p["title"], *(p["counts"][k] for k in keys)] for p in data["projects"]]
        rows.append(["合计", *(data["totals"][k] for k in keys)])
        lines.extend(_table(["课程", *(COUNTS[k] for k in keys)], rows))

    labels = {"placeholder": "占位", "degraded": "降级", "withheld": "待核"}
    for p in data["projects"]:
        lines.extend([f"## {_cell(p['title'])} · {_cell(p['project_id'])}", ""])
        nodes = {node["node_id"]: node for node in p["nodes"]}
        if p["review_order"]:
            rows = []
            for order, item in enumerate(p["review_order"], 1):
                key = item["node_id"]
                node = nodes[key]
                flags = [labels[f] for f in item.get("flags", [])]
                if node["protected"]:
                    flags.append("保护原版")
                refs = "、".join(f"{r['material_id']} / {r['page']}" for r in item.get("sources", []))
                if not refs:
                    original = "、".join(f"{r['material_id']} / {r['page']}" for r in node["sources"])
                    refs = "节点 " + (original or "、".join(map(str, node["source_pages"])))
                rows.append([order, node["title"], key, item.get("page_id"), item["action"],
                             "、".join(flags + item.get("reasons", [])), refs or "—"])
            lines.extend(_table(["顺序", "节点", "节点 ID", "页 ID", "动作", "标记", "材料 / 原页"], rows))
        else:
            lines.extend(["未发现需补写的正文标记。", ""])
        for label, keys in (
            ("旧内容块", [k for k, n in nodes.items() if n["legacy"]]),
            ("归属待核", [k for k, n in nodes.items() if n["content_status"] == "review"]),
            ("待组题", [k for k, n in nodes.items() if n["practice_pending"]]),
        ):
            if keys:
                lines.append(f"- {label}　{'、'.join(keys)}")
        lines.append("")
        if p["failed_jobs"]:
            lines.extend(_table(["失败任务节点", "类型", "状态码", "历史分类"],
                                [(job["node_id"], job["kind"], job["error_status"], job["category"])
                                 for job in p["failed_jobs"]]))
    return "\n".join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", required=True, type=Path, help="只读 SQLite 文件")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--out", type=Path, help="新建 .md 与同名 .json，拒绝覆盖现有文件")
    mode.add_argument("--json", action="store_true", help="标准输出 JSON，默认输出 Markdown")
    args = parser.parse_args(argv)
    try:
        data = audit(args.db)
        encoded = json.dumps(data, ensure_ascii=False, indent=2)
        if not args.out:
            print(encoded if args.json else markdown(data))
        else:
            path = args.out
            if path.suffix.lower() != ".md":
                parser.error("--out 需要 .md 文件名")
            pair = path.with_suffix(".json")
            if path.exists() or pair.exists():
                parser.error("输出文件已存在，请更换名称。")
            path.parent.mkdir(parents=True, exist_ok=True)
            for dest, text in ((path, markdown(data)), (pair, encoded)):
                with dest.open("x", encoding="utf-8") as f:
                    f.write(text + "\n")
                print(dest)
    except (ValueError, OSError, sqlite3.Error) as error:
        parser.exit(1, f"盘点失败，原库未修改。{error}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
