import io
import json
import sqlite3
from contextlib import closing, redirect_stderr, redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from scripts.audit_lesson_backlog import audit, main, markdown


REF = {"material_id": "slides", "page": 2}


def node(identifier, **fields):
    return dict(id=identifier, title=identifier, summary="不应输出摘要", source_refs=[REF], **fields)


def lesson(**fields):
    return dict(pages=[dict(id=kind, title="图示", introduction="不应输出正文", kind=kind, sources=[REF])
                       for kind in ("hook", "formal", "close")], **fields)


class LessonBacklogTests(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "复核 #1.sqlite3"
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT, definition TEXT)")
            db.execute("CREATE TABLE lesson_jobs (project_id TEXT, node_id TEXT, error TEXT, error_status INTEGER)")

    def save(self, *nodes, pid="p", jobs=()):
        project = dict(title="原课", description="测试", regions=[
            dict(id="r", title="章节", summary="本章概述", nodes=nodes)])
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("INSERT INTO projects VALUES (?, ?, ?)", (pid, "原课", json.dumps(project)))
            db.executemany("INSERT INTO lesson_jobs VALUES (?, ?, ?, ?)", [(pid, *job) for job in jobs])

    def test_pages_count_once_despite_overlapping_status_flags(self):
        sample = lesson(status="partial", generation_stats={"withheld_pages": 2}, reviewed_by_teacher=True)
        sample["pages"][0].update(placeholder=True, degraded=True, review_flags=["W1 L3：无法连接模型服务"])
        sample["pages"][1].update(placeholder=True, degraded=True, review_flags=["W1 L3：正文推理待核对"])
        degraded = lesson()
        degraded["pages"][2]["degraded"] = True
        self.save(node("insert-code", lesson=degraded), node("a", lesson=sample))
        data = audit(self.db)
        totals, project = data["totals"], data["projects"][0]
        self.assertEqual((totals["ready"], totals["partial"]), (0, 2))
        self.assertEqual((totals["placeholder_pages"], totals["hook_placeholders"]), (2, 1))
        self.assertEqual((totals["degraded_pages"], totals["affected_pages"]), (3, 3))
        self.assertEqual(totals["withheld_pages"], 2)
        self.assertEqual(project["nodes"][0]["stored_status"], "ready")
        self.assertEqual(project["nodes"][0]["content_status"], "partial")
        plan = project["review_order"]
        self.assertEqual([x["action"] for x in plan], ["核对推理", "补开场", "核对降级"])
        self.assertEqual(plan[0]["sources"], [REF])
        self.assertIn("保护原版", markdown(data))

    def test_pending_practice_legacy_and_reference_are_not_missing_lessons(self):
        self.save(node("old", blocks=[dict(type="text", title="旧课", text="原文")]),
                  node("later", lesson=lesson(practice_pending=True)),
                  node("ref", teaching_role="reference"), node("outline", teaching_role="container"),
                  node("todo", teaching_role="review"), node("missing"))
        self.save(node("missing", lesson=lesson()), pid="second")
        data = audit(self.db)
        totals = data["totals"]
        self.assertEqual((totals["nodes"], totals["teachable"], totals["ready"], totals["missing"]), (7, 4, 3, 1))
        for key in ("practice_pending", "legacy", "reference", "container", "review"):
            self.assertEqual(totals[key], 1)
        self.assertEqual(data["projects"][0]["review_order"], [dict(node_id="missing", action="核查缺课")])
        self.assertFalse(data["projects"][1]["review_order"])

    def test_legacy_practice_failure_is_neither_a_page_issue_nor_deferred_practice(self):
        self.save(node("quiz", lesson=lesson(source="scripted", status="partial",
                                              review_flags=["练习生成未完成，已保留全部讲解。"])))
        data = audit(self.db)
        self.assertEqual(data["totals"]["practice_only"], 1)
        self.assertEqual(data["totals"]["affected_pages"], 0)
        self.assertEqual(data["totals"]["practice_pending"], 0)
        self.assertEqual(data["projects"][0]["review_order"][0]["action"], "仅补测验")

    def test_failed_job_reasons_are_redacted_and_separate_from_page_issues(self):
        self.save(node("a", lesson=lesson(practice_pending=True)), node("b"),
                  jobs=[("a#practice", "secret1 组装校验失败", 422), ("b", "鉴权失败 secret2", 502),
                        ("b#experiment", None, 502)])
        data = audit(self.db)
        self.assertEqual(data["totals"]["failed_jobs"], 2)
        self.assertEqual(data["totals"]["pending_with_error"], 1)
        self.assertEqual(data["totals"]["affected_pages"], 0)
        self.assertEqual([j["category"] for j in data["projects"][0]["failed_jobs"]], ["校验未通过", "鉴权失败"])
        for text in (json.dumps(data, ensure_ascii=False), markdown(data)):
            self.assertNotIn("secret", text)
            self.assertNotIn("不应输出", text)

    def test_old_schema_missing_jobs_is_unknown_and_status_only_hold_is_visible(self):
        self.save(node("a", lesson=lesson(generation_stats={"withheld_pages": 1})))
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("DROP TABLE lesson_jobs")
        data = audit(self.db)
        self.assertIsNone(data["totals"]["failed_jobs"])
        self.assertIsNone(data["totals"]["pending_with_error"])
        self.assertEqual(data["totals"]["affected_pages"], 0)
        self.assertEqual(data["projects"][0]["review_order"], [dict(node_id="a", action="核对推理")])

    def test_cli_read_only_without_model_config_and_never_overwrites_files(self):
        self.save(node("a"))
        original = self.db.read_bytes()
        target = self.db.parent / "预览.md"
        stream = io.StringIO()
        args = ["--db", str(self.db), "--out", str(target)]
        with patch("knowterra.model.Settings.from_environment", side_effect=AssertionError), redirect_stdout(stream):
            self.assertEqual(main(args), 0)
        self.assertIn("核查缺课", target.read_text(encoding="utf-8"))
        paired = target.with_suffix(".json")
        self.assertEqual(json.loads(paired.read_text(encoding="utf-8")), audit(self.db))
        target.unlink()
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            main(args)
        self.assertFalse(target.exists())
        self.assertEqual(original, self.db.read_bytes())
        absent = self.db.parent / "absent.db"
        with self.assertRaises(FileNotFoundError):
            audit(absent)
        self.assertFalse(absent.exists())
