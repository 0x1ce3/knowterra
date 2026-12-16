from dataclasses import replace
from datetime import datetime, timedelta
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.knowterra.main import create_app
from backend.knowterra.model import ROOT, Settings
from backend.knowterra.schema import LessonStatus, ProjectDefinition
from backend.knowterra.store import Store
from backend.knowterra.tree_course import TREE_ID


def lesson(score, weak_pages):
    return {
        "pages": [{"id": "rule", "stage": "what", "title": "拥塞窗口的规则", "introduction": "先观察发送窗口的大小。"}],
        "quality": {
            **dict.fromkeys(("restate", "exemplify", "distinguish", "predict", "transfer"), score),
            "evidence": {k: [{"page_id": "rule", "quote": "先观察发送窗口的大小。"}]
                         for k in ("restate", "exemplify", "distinguish", "predict", "transfer")},
            "total": 5 * score, "weak_pages": weak_pages, "reason": "需要更明确的调节条件。",
        },
        "practice": [[{
            "question": "检测到拥塞时怎样调整发送窗口？", "options": ["增大窗口", "减小窗口"],
            "answer_index": 1, "explanation": "缩小窗口能降低在途数据量。", "review_page": "rule",
            "feedback": ["拥塞时增大会推高在途量。", None],
        }]],
    }


def definition():
    return ProjectDefinition.model_validate({
        "title": "计算机网络", "description": "学习拥塞与流量控制。",
        "regions": [{"id": "transport", "title": "传输层", "summary": "先判断调节条件，再计算窗口。",
                     "nodes": [
                         {"id": "tcp", "title": "拥塞控制", "summary": "判断窗口调整方向。",
                          "source_pages": [1], "lesson": lesson(4, ["rule"])},
                         {"id": "flow", "title": "流量控制", "summary": "区分接收窗口的量。",
                          "source_pages": [1], "lesson": lesson(3, [])},
                         {"id": "pending", "title": "可靠传输", "summary": "核对确认机制。",
                          "source_pages": [1]},
                     ]}],
    })


class TeacherWorkbenchTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.database = Path(tmp.name) / "class.sqlite3"
        self.store = Store(self.database)
        self.settings = Settings(database=self.database)

    def make_project(self):
        self.store.initialize()
        return self.store.create_project(definition(), [])

    def test_legacy_database_migration_keeps_default_rows_and_result_bytes(self):
        old_result = '[ {"correct": false, "selected_option": 0} ]'
        with self.store.connection() as db:
            db.executescript("""
                CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, format TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, definition TEXT NOT NULL);
                CREATE TABLE progress (project_id TEXT, node_id TEXT, explored INTEGER, mastered INTEGER,
                    attempts INTEGER, selected_option INTEGER, PRIMARY KEY (project_id, node_id));
                CREATE TABLE lesson_attempts (project_id TEXT, node_id TEXT, set_index INTEGER, result TEXT);
                """)
            db.execute("INSERT INTO projects (id,title,format,definition) VALUES ('old','Old','custom',?)",
                       (definition().model_dump_json(),))
            db.execute("INSERT INTO progress VALUES ('old','tcp',1,0,3,0)")
            db.execute("INSERT INTO lesson_attempts (rowid,project_id,node_id,set_index,result) VALUES (7,'old','tcp',0,?)",
                       (old_result,))
        self.store.initialize()
        self.store.initialize()
        self.assertEqual(self.store.progress("old")["tcp"],
                         {"explored": True, "mastered": False, "attempts": 3, "selected_option": 0})
        self.assertEqual(self.store.lesson_attempt("old", "tcp", 0), json.loads(old_result))
        self.assertEqual(self.store.wrong_answer_counts("old"), {"tcp": 1})
        self.assertIsNone(self.store.lesson_attempt("old", "tcp", 0, learner_id="other"))
        self.assertEqual(self.store.progress("old", "other"), {})
        with self.store.connection() as db:
            row = db.execute("SELECT rowid, result, learner_id FROM lesson_attempts WHERE project_id = 'old'").fetchone()
            self.assertEqual(tuple(row), (7, old_result, "default"))
            self.assertEqual(tuple(db.execute("SELECT * FROM progress WHERE project_id = 'old'").fetchone()),
                             ("old", "tcp", 1, 0, 3, 0))

    def test_progress_practice_results_and_review_are_isolated(self):
        pid = self.make_project()
        project = f"/api/projects/{pid}"
        node = f"{project}/nodes/tcp"
        with TestClient(create_app(self.settings)) as client:
            self.assertEqual(client.post(f"{node}/progress?learner_id=lea", json={"action": "open"},
                                         headers={"X-Learner-Id": "ignored"}).status_code, 200)
            ana = {"X-Learner-Id": "ana"}
            self.assertEqual(client.post(f"{node}/practice/0", headers=ana, json={"options": [0]}).status_code, 200)
            self.assertIsNone(client.get(f"{node}/practice/0").json()["result"])
            self.assertFalse(client.get(f"{node}/practice/0", headers=ana).json()["result"][0]["correct"])
            self.assertEqual(client.get(f"{node}/lesson-review", headers=ana).json()["state"], "review")
            self.assertEqual(client.get(f"{node}/lesson-review?learner_id=lea").json()["state"], "learning")
            self.assertEqual(client.get(f"{node}/lesson-review").json()["state"], "unseen")
            self.assertEqual(client.post(f"{node}/practice/0?learner_id=lea", json={"options": [1]}).status_code, 200)
            named = client.get(f"{project}?learner_id=lea").json()
            self.assertTrue(named["progress"]["tcp"]["mastered"])
            self.assertEqual(named["regions"][0]["nodes"][0]["weak_count"], 0)
            self.assertEqual(client.get(project, headers=ana).json()["regions"][0]["nodes"][0]["weak_count"], 1)
            self.assertEqual(client.get(project).json()["progress"], {})
            self.assertEqual(client.get(project, headers={"X-Learner-Id": "ignored"}).json()["progress"], {})
            status = client.get(f"{node}/lesson-job", headers=ana).json()
            self.assertFalse(status["project"]["progress"]["tcp"]["mastered"])

    def test_publish_is_persisted_and_idempotent_in_custom_and_builtin_projects(self):
        pid = self.make_project()
        with TestClient(create_app(self.settings)) as client:
            custom = f"/api/projects/{pid}/nodes"
            self.assertEqual(client.post(f"{custom}/pending/lesson/publish").status_code, 404)
            bundled = ProjectDefinition.model_validate_json(self.store.get_project(TREE_ID)["definition"])
            bundled_node = next(node.id for region in bundled.regions for node in region.nodes if node.lesson)
            targets = [(pid, "tcp"), (TREE_ID, bundled_node)]
            for project, node in targets:
                url = f"/api/projects/{project}/nodes/{node}/lesson/publish"
                response = client.post(url)
                self.assertEqual(response.status_code, 200, response.text)
                published = response.json()
                self.assertTrue(published["reviewed_by_teacher"])
                self.assertEqual(datetime.fromisoformat(published["published_at"]).utcoffset(), timedelta(0))
                self.assertEqual(published, client.post(url).json())
                self.store.initialize()
                persisted = ProjectDefinition.model_validate_json(self.store.get_project(project)["definition"])
                saved = next(item.lesson for region in persisted.regions for item in region.nodes if item.id == node)
                self.assertTrue(saved.reviewed_by_teacher)
                self.assertEqual(saved.published_at, published["published_at"])

    def test_stale_evidence_and_incomplete_scores_are_never_complete_assessments(self):
        self.store.initialize()
        graph = definition()
        tcp, flow, _ = graph.regions[0].nodes
        tcp.lesson.pages[0].introduction = "已改为不同的讲解，原始评分证据不再成立。"
        flow.lesson.quality.transfer = flow.lesson.quality.total = None
        flow.lesson.quality.evidence.pop("transfer")
        flow.lesson.quality.weak_pages = ["rule"]
        pid = self.store.create_project(graph, [])
        with TestClient(create_app(self.settings)) as client:
            base = f"/api/projects/{pid}"
            data = client.get(base + "/analytics").json()
            self.assertEqual([(r["quality_status"], r["quality_total"]) for r in data["node_heatmap"]],
                             [("stale", None), ("incomplete", None), ("unscored", None)])
            self.assertEqual([p["node_id"] for p in data["low_quality_pages"]], ["flow"])
            self.assertEqual(data["low_quality_lessons"], [])
            self.assertIsNone(client.get(base + "/nodes/tcp/lesson-quality").json()["quality"])
            self.assertIsNone(client.get(base).json()["regions"][0]["nodes"][0]["lesson"]["quality"])

    def test_unresolved_reasoning_blocks_publication_without_changing_other_nodes(self):
        self.store.initialize()
        graph = definition()
        target = graph._nodes_by_id()["tcp"].lesson
        target.status = LessonStatus.partial
        target.generation_stats.withheld_pages = 1
        target.review_flags = ["rule：正文复核 · 待核 · 等式复算"]
        pid = self.store.create_project(graph, [])
        with TestClient(create_app(self.settings)) as client:
            url = f"/api/projects/{pid}/nodes"
            self.assertEqual(client.post(f"{url}/tcp/lesson/publish").status_code, 409)
            self.assertEqual(client.post(f"{url}/flow/lesson/publish").status_code, 200)
            row = self.store.get_project(pid)
            current = ProjectDefinition.model_validate_json(row["definition"])._nodes_by_id()["tcp"].lesson
            self.assertFalse(current.reviewed_by_teacher)
            self.assertEqual(current.review_flags, target.review_flags)

    def test_rewriting_a_published_page_clears_review_of_the_old_content(self):
        pid = self.make_project()
        node = f"/api/projects/{pid}/nodes/tcp"
        revised = definition().regions[0].nodes[0].lesson
        revised.pages[0].introduction = "遇到拥塞时，先看在途数据量。"
        revised.reviewed_by_teacher = True
        revised.published_at = "2026-12-10T00:00:00+00:00"
        configured = replace(self.settings, url="http://model.invalid", model="mock")
        with patch("backend.knowterra.main.regenerate_page", return_value=revised):
            with TestClient(create_app(configured)) as client:
                self.assertEqual(client.post(f"{node}/lesson/publish").status_code, 200)
                response = client.post(f"{node}/lesson/pages/rule/regenerate")
        self.assertEqual(response.status_code, 200, response.text)
        lesson = response.json()["regions"][0]["nodes"][0]["lesson"]
        self.assertFalse(lesson["reviewed_by_teacher"])
        self.assertIsNone(lesson["published_at"])

    def test_class_heatmap_quality_queue_and_top_five_misconceptions(self):
        pid = self.make_project()
        self.store.update_progress(pid, "tcp", "mark")
        wrong = [{"correct": False, "review_page": "rule", "hint": "把拥塞当成畅通。"}]
        self.store.save_lesson_attempt(pid, "tcp", 0, wrong, learner_id="ana")
        self.store.save_lesson_attempt(pid, "tcp", 0, [{"correct": True}], learner_id="ana")
        self.store.save_lesson_attempt(pid, "tcp", 0, [*wrong, *wrong, {"correct": False},
            *({"correct": False, "review_page": "rule", "explanation": f"错因{index}"} for index in range(6))
        ], learner_id="lea")
        # An attempts-only learner counts toward the class even without a progress row.
        with self.store.connection() as db:
            db.execute("INSERT INTO lesson_attempts (project_id,node_id,set_index,result,learner_id) VALUES (?,?,?,?,?)",
                       (pid, "tcp", 0, '[{"correct":true}]', "history-only"))
        project = f"/api/projects/{pid}"
        with TestClient(create_app(self.settings)) as client:
            published = client.post(f"{project}/nodes/tcp/lesson/publish").json()
            response = client.get(f"{project}/analytics")
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        self.assertEqual(data["learner_count"], 4)
        self.assertEqual(data["node_heatmap"][0], {
            "node_id": "tcp", "title": "拥塞控制", "level": "leaf",
            "explored_count": 2, "mastered_count": 1, "explored_rate": 0.5, "mastered_rate": 0.25,
            "avg_attempts": 1.0, "wrong_count": 10, "quality_total": 20,
            "content_status": "ready", "quality_status": "scored", "practice_pending": False, "practice_only": False,
            "reviewed_by_teacher": True, "published_at": published["published_at"],
        })
        self.assertEqual(data["node_heatmap"][-1]["avg_attempts"], 0.0)
        self.assertEqual([(page["node_id"], page["page_id"], page["quality_total"]) for page in data["low_quality_pages"]],
                         [("tcp", "rule", 20)])
        self.assertEqual(data["low_quality_lessons"], [{
            "node_id": "flow", "node_title": "流量控制", "quality_total": 15, "reason": "需要更明确的调节条件。",
        }])
        self.assertEqual(data["node_heatmap"][-1]["content_status"], "missing")
        self.assertEqual(data["node_heatmap"][-1]["quality_status"], "unscored")
        mistakes = data["top_misconceptions"]
        self.assertEqual(len(mistakes), 5)
        self.assertEqual(mistakes[0], {"node_id": "tcp", "node_title": "拥塞控制", "review_page": "rule",
                                       "hint": "把拥塞当成畅通。", "count": 3})
        self.assertEqual([item["hint"] for item in mistakes[1:]], ["错因0", "错因1", "错因2", "错因3"])

    def test_analytics_empty_class_has_zero_rates(self):
        pid = self.make_project()
        with TestClient(create_app(self.settings)) as client:
            result = client.get(f"/api/projects/{pid}/analytics").json()
        self.assertEqual(result["learner_count"], 0)
        self.assertEqual(result["top_misconceptions"], [])
        for row in result["node_heatmap"]:
            for key in ("explored_rate", "mastered_rate", "avg_attempts"):
                self.assertEqual(row[key], 0.0)

    def test_seed_cli_is_idempotent_and_reset_only_clears_target_demo_learners(self):
        pid = self.make_project()
        other = self.store.create_project(definition(), [])
        self.store.save_lesson_attempt(pid, "tcp", 0, [{"correct": True}])
        self.store.update_progress(pid, "tcp", "mark", learner_id="real-student")
        self.store.update_progress(other, "tcp", "mark", learner_id="demo-stu-01")
        command = [sys.executable, str(ROOT / "scripts" / "seed_demo_class.py"),
                   "--db", str(self.database), "--project", pid]
        for run in range(2):
            subprocess.run(command + ["--count", "30"], check=True, capture_output=True)
            with self.store.connection() as db:
                names = db.execute("SELECT DISTINCT learner_id FROM learner_progress WHERE project_id = ? ORDER BY 1",
                                   (pid,)).fetchall()
            self.assertEqual([row[0] for row in names], [f"demo-stu-{index:02}" for index in range(1, 31)] + ["real-student"])
            result = self.store.class_analytics(pid)
            if run == 0:
                seeded = result
            else:
                self.assertEqual(result, seeded)
        self.assertEqual(seeded[0], 32)
        self.assertTrue(seeded[2])
        self.assertNotEqual(seeded[1]["tcp"]["mastered"], seeded[1]["tcp"]["explored"])
        subprocess.run(command + ["--reset"], check=True, capture_output=True)
        self.assertEqual(self.store.class_analytics(pid)[0], 2)
        self.assertTrue(self.store.progress(pid, "real-student"))
        self.assertTrue(self.store.lesson_attempt(pid, "tcp", 0)[0]["correct"])
        self.assertTrue(self.store.progress(other, "demo-stu-01"))
