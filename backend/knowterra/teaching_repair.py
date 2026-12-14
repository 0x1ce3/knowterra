"""Offline, reversible repair for a single local course. Default action is a dry run.

python -m knowterra.teaching_repair DATABASE PROJECT [--review answers.json] [--apply | --rollback]
Stop writers before applying. Backups stay in the same local SQLite database.
"""
import argparse
import json
from pathlib import Path
from uuid import uuid4

from .atlas_recipes import project_world
from .model import _map_from_hierarchy
from .schema import ProjectDefinition
from .store import Store
from .teaching import apply_review, can_teach, classify, key, link_orphan_examples, source_index

_TABLES = ("lesson_jobs", "lesson_evidence", "progress", "learner_progress", "lesson_attempts")


def revision(original, materials, answers=()):
    draft = original.model_copy(deep=True)
    pages = source_index(materials)
    doubts = classify(draft, pages)
    apply_review(doubts, pages, answers)
    link_orphan_examples(draft)
    before = original._nodes_by_id()
    invalidated, protected, moved = [], [], []
    for n in draft._nodes_by_id().values():
        old = before[n.id]
        if n.parent_id != old.parent_id:
            moved.append(n.id)
        if n.source_refs != old.source_refs or (not can_teach(n) and (can_teach(old) or n.lesson)):
            invalidated.append(n.id)
            if old.lesson and (old.lesson.published_at or old.lesson.reviewed_by_teacher):
                protected.append(n.id)
            n.lesson = n.quiz = None
            n.blocks = []
    if moved:
        draft.exploration_map = None
        draft = _map_from_hierarchy(draft)
    draft = ProjectDefinition.model_validate_json(draft.model_dump_json())
    owned = {key(r) for n in draft._nodes_by_id().values() for r in n.source_refs}
    original_owned = {key(r) for n in before.values() for r in n.source_refs}
    lost = original_owned - owned - {key(r) for r in draft.reference_pages}
    return draft, {"invalidated": invalidated, "moved": moved, "protected": protected,
                   "review": [n.id for n in doubts.values() if not can_teach(n)], "lost": sorted(lost)}


def _rows(db, project, affected):
    return {table: [dict(r) for r in db.execute(f"SELECT * FROM {table} WHERE project_id=?", (project,))
                    if r["node_id"].split("#", 1)[0] in affected] for table in _TABLES}


def repair(store, project, answers=(), *, apply=False):
    if store.backend != "sqlite":
        raise ValueError("此工具仅处理本地 SQLite 工程")
    row = store.get_project(project)
    if not row or row["format"] != "custom":
        raise ValueError("请选择已上传的课程")
    original = ProjectDefinition.model_validate_json(row["definition"])
    draft, report = revision(original, store.list_material_records(project), answers)
    report["changed"] = draft != original
    if not apply or not report["changed"]:
        return report
    if report["lost"]:
        raise ValueError("修订会遗漏原页，需复核后再应用")
    draft.atlas_world = project_world(draft, project, original.atlas_world)
    updated = draft.model_dump_json()
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""CREATE TABLE IF NOT EXISTS teaching_revisions (
            revision_id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            previous TEXT NOT NULL, candidate TEXT NOT NULL, history TEXT NOT NULL, applied INTEGER NOT NULL)""")
        if db.execute("SELECT definition FROM projects WHERE id=?", (project,)).fetchone()[0] != row["definition"]:
            raise ValueError("工程已变化，请重新检查")
        history = _rows(db, project, set(report["invalidated"]))
        if any(not job["error"] for job in history["lesson_jobs"]):
            raise ValueError("仍有未结束的任务，请在队列空闲后重试")
        token = uuid4().hex
        report["revision"] = token
        db.execute("INSERT INTO teaching_revisions VALUES (?,?,?,?,?,?)",
                   (token, project, row["definition"], updated, json.dumps(history), int(not report["protected"])))
        if report["protected"]:
            return report  # separate unpublished proposal only
        for table, saved in history.items():
            db.executemany(f"DELETE FROM {table} WHERE project_id=? AND node_id=?",
                           [(project, node_id) for node_id in {item["node_id"] for item in saved}])
        db.execute("UPDATE projects SET definition=? WHERE id=?", (updated, project))
    return report


def rollback(store, project, token):
    if store.backend != "sqlite":
        raise ValueError("仅支持本地 SQLite")
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM teaching_revisions WHERE revision_id=? AND project_id=? AND applied=1",
                         (token, project)).fetchone()
        if not row:
            raise ValueError("没有可回滚的修订")
        old = ProjectDefinition.model_validate_json(row["previous"])._nodes_by_id()
        new = ProjectDefinition.model_validate_json(row["candidate"])._nodes_by_id()
        changed = {k for k in old if old[k].source_refs != new[k].source_refs or not can_teach(new[k])}
        if any(_rows(db, project, changed).values()):
            raise ValueError("修订后已有学习记录或任务，不能直接回滚")
        if not db.execute("UPDATE projects SET definition=? WHERE id=? AND definition=?",
                          (row["previous"], project, row["candidate"])).rowcount:
            raise ValueError("修订后已有新内容，不能直接回滚")
        history = json.loads(row["history"])
        for table in _TABLES:
            for item in history[table]:
                columns = [column[1] for column in db.execute(f"PRAGMA table_info({table})")]
                db.execute(f"INSERT INTO {table} VALUES ({','.join('?' for _ in columns)})",
                           [item[k] for k in columns])
        db.execute("UPDATE teaching_revisions SET applied=0 WHERE revision_id=?", (token,))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("project")
    parser.add_argument("--review", type=Path)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--apply", action="store_true")
    action.add_argument("--rollback")
    args = parser.parse_args()
    local = Store(args.database.resolve(strict=True), database_url="")
    if args.rollback:
        rollback(local, args.project, args.rollback)
    else:
        verified = json.loads(args.review.read_text(encoding="utf8"))["answers"] if args.review else []
        print(json.dumps(repair(local, args.project, verified, apply=args.apply), ensure_ascii=False))
