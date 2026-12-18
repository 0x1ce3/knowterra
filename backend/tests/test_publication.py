"""Student delivery, historical publications and generation using an isolated database."""
import json
import os
from pathlib import Path
import secrets
from tempfile import TemporaryDirectory
from threading import Event
from time import monotonic, sleep
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from knowterra.classroom import hash_password
from knowterra.example import CHAIN_LAB
from knowterra.lab import LabBlock
from knowterra.main import create_app
from knowterra.model import Settings
from knowterra.schema import Lesson, LessonQuestion, ProjectDefinition
from knowterra.store import Store


def sample():
    return Lesson.model_validate({
        "source": "scripted", "goal": "识别插入顺序。", "practice_pending": True,
        "pages": [{"id": "chain", "title": "保留后继", "stage": "interact",
                   "introduction": "把 X 插入 A 与 B 之间，先保存 B。"}],
    })


def with_question(*_):
    return sample().model_copy(update={"practice_pending": False, "practice": [[LessonQuestion(
        question="插入后 A 的直接后继是谁？", options=["B", "X"], answer_index=1,
        explanation="A 指向 X，X 指向原来的 B。", review_page="chain", feedback=["B 是原后继。", None],
    )]]})


class PublicationTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.password = secrets.token_urlsafe(20)
        cls.encoded = hash_password(cls.password)

    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.settings = Settings(database=root / "sample.db", url="https://model.invalid", model="mock")
        self.store = Store(self.settings.database)
        self.store.initialize()
        self.pid = self.store.create_project(ProjectDefinition.model_validate({
            "title": "线性结构", "description": "学习插入顺序。",
            "regions": [{"id": "chapter", "title": "插入", "summary": "练习引用。",
                         "nodes": [{"id": name, "title": name if name != "list" else "单链表插入",
                                    "summary": "保持顺序。", "source_pages": [1],
                                    "lesson": sample() if name == "list" else None}
                                   for name in ["list", "background", "foreground", "following"]]}],
        }), [])
        self.path = f"/api/projects/{self.pid}"
        self.base = self.path + "/nodes/list"
        roster = root / "roster.json"
        roster.write_text(json.dumps({"users": [
            {"username": name, "learner_id": name, "role": role,
             "projects": [self.pid], "password_hash": self.encoded}
            for name, role in [("reader", "student"), ("staff", "teacher"), ("owner", "owner")]
        ]}), encoding="utf-8")
        self.enterContext(patch.dict(os.environ, {"KNOWTERRA_CLASSROOM_FILE": str(roster)}))
        self.client = self.enterContext(TestClient(create_app(self.settings), base_url="https://testserver"))
        self.login("staff")

    def login(self, who):
        reply = self.client.post("/api/identity/login", json={"username": who, "password": self.password})
        self.assertEqual(reply.status_code, 200, reply.text)

    def lesson(self):
        return self.client.get(self.path).json()["regions"][0]["nodes"][0]["lesson"]

    def report(self):
        result = self.client.get(self.base + "/lesson/versions")
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def publish(self):
        result = self.client.post(self.base + "/lesson/publish", params={"expected": self.report()["revision"]})
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()["published_at"]

    def wait_for(self, url, done):
        deadline = monotonic() + 6
        while monotonic() < deadline:
            response = self.client.get(url)
            if done(response):
                return response
            sleep(.02)
        self.fail(f"Timeout waiting for {url}, HTTP {response.status_code}, {response.text[:100]}")

    def test_deferred_questions_old_receipt_and_release_rollback(self):
        self.assertEqual(self.client.post(self.base + "/lesson/publish").status_code, 409)
        first = self.publish()
        self.assertEqual(first, self.publish())
        self.assertEqual(len(self.report()["versions"]), 1)
        old_revision = self.report()["revision"]
        self.login("reader")
        self.assertEqual(self.client.get(self.base + "/lesson/versions").status_code, 403)
        with patch("knowterra.main.generate_lesson_practice", side_effect=with_question) as mock:
            path = self.base + "/practice-job"
            self.assertEqual(self.client.post(path + "?background=true").status_code, 202)
            self.wait_for(path, lambda r: r.status_code == 409)
            self.assertEqual(self.client.get(path + "?wait=true").json()["code"], "awaiting_review")
            self.assertEqual(self.client.post(path).status_code, 409)
            self.assertEqual(mock.call_count, 1)
        self.assertEqual(self.lesson()["practice_count"], 0)
        self.assertEqual(self.lesson()["published_at"], first)
        self.login("staff")
        self.assertFalse(self.lesson()["reviewed_by_teacher"])
        row = self.client.get(self.path + "/analytics").json()["node_heatmap"][0]
        self.assertTrue(row["has_published_version"])
        self.assertFalse(row["reviewed_by_teacher"])
        self.assertEqual(self.report()["question_count"], 1)
        self.assertTrue(self.report()["questions_changed"])
        self.assertEqual(self.report()["versions"][0]["scope"], "body")
        self.assertEqual(self.client.post(self.base + "/lesson/publish?expected=" + old_revision).status_code, 409)
        rollback = self.base + "/lesson/versions/1/rollback"
        self.assertEqual(self.client.post(rollback, params={"expected": self.report()["revision"]}).status_code, 409)
        second = self.publish()
        self.login("reader")
        practice = self.base + "/practice/0"
        key = self.client.get(practice).json()["draft_key"]
        attempt = {"draft_key": key, "options": [1], "submission_id": "reader-1"}
        answer = self.client.post(practice, json=attempt)
        self.assertEqual(answer.status_code, 200, answer.text)
        self.login("staff")
        self.assertEqual(self.client.post(rollback + "?expected=" + old_revision).status_code, 409)
        self.assertEqual(self.client.post(rollback, params={"expected": self.report()["revision"]}).status_code, 200)
        self.store.initialize()
        history = self.report()["versions"]
        self.assertEqual([item["version"] for item in history], [3, 2, 1])
        self.assertEqual(history[0]["restored_from"], 1)
        self.assertEqual(history[1]["published_at"], second)
        self.login("reader")
        self.assertEqual(self.lesson()["practice_count"], 0)
        self.assertEqual(self.client.post(practice, json=attempt).json(), answer.json())
        self.assertEqual(self.client.post(practice, json={**attempt, "submission_id": "new"}).status_code, 409)
        previous = self.client.get(self.base + "/submission-history").json()["submissions"]
        self.assertEqual(len(previous), 1)
        self.assertEqual(previous[0]["published_at"], second)
        self.assertEqual(previous[0]["questions"][0]["options"], ["B", "X"])
        self.assertEqual(self.store.progress(self.pid, "reader")["list"]["attempts"], 1)

    def test_lab_and_rewrite_do_not_replace_released_pages(self):
        self.publish()
        self.login("reader")
        path = self.base + "/lesson-job?experiment=true"
        with patch("knowterra.main.generate_lab", return_value=LabBlock.model_validate(CHAIN_LAB)):
            self.assertEqual(self.client.post(path).status_code, 202)
            self.wait_for(path, lambda r: r.json().get("awaiting_review"))
        self.assertEqual(self.lesson()["pages"][0]["blocks"], [])
        self.login("staff")
        change = self.report()["pages"][0]
        self.assertEqual(change["change"], "changed")
        self.assertIn("交互实验", change["after"])
        self.assertNotIn("交互实验", change["before"])
        self.assertFalse(self.lesson()["reviewed_by_teacher"])
        second = self.publish()
        def rewrite(_, lesson, *args, **kwargs):
            draft = lesson.model_copy(deep=True)
            draft.pages[0].introduction = "先保留原后继，再把前驱连向新节点。"
            return draft
        with patch("knowterra.main.regenerate_page", side_effect=rewrite):
            response = self.client.post(self.base + "/lesson/pages/chain/regenerate")
            self.assertEqual(response.status_code, 200, response.text[:120])
        self.assertFalse(self.lesson()["reviewed_by_teacher"])
        self.login("reader")
        delivered = self.lesson()
        self.assertEqual(delivered["published_at"], second)
        self.assertEqual(delivered["pages"][0]["introduction"], sample().pages[0].introduction)
        self.assertEqual(delivered["pages"][0]["blocks"][0]["type"], "lab")

    def test_classroom_prefetch_and_priority_share_generation_and_preview(self):
        self.login("reader")
        started, clicked, release = Event(), Event(), Event()
        calls = []
        def write(_, pid, node, *args, on_page_ready, **kwargs):
            calls.append(node.id)
            lesson = sample()
            on_page_ready(lesson.pages[0], 1, 1)
            if node.id in ("background", "foreground"):
                (started if node.id == "background" else clicked).set()
                release.wait(8)
            return lesson
        foreground = self.path + "/nodes/foreground/lesson-job"
        with patch("knowterra.main.generate_lesson", side_effect=write):
            try:
                self.assertEqual(self.client.post(self.path + "/lesson-prefetch").status_code, 202)
                self.assertTrue(started.wait(3))
                for _ in range(2):
                    self.assertEqual(self.client.post(foreground).status_code, 202)
                self.assertTrue(clicked.wait(3))
                preview = self.wait_for(foreground, lambda r: r.json().get("ready_pages") == 1)
                self.assertEqual(preview.json()["preview_pages"][0]["title"], "保留后继")
                self.assertIsNone(self.client.get(self.path).json()["regions"][0]["nodes"][2]["lesson"])
            finally:
                release.set()
            self.wait_for(self.path + "/lesson-prefetch", lambda r: r.json()["ready"] == 4)
            self.assertCountEqual(calls, ["foreground", "background", "following"])
            self.assertEqual(self.client.get(foreground).json()["state"], "ready")

    def test_analytics_excludes_staff_demo_and_unassigned_learners_without_erasing_them(self):
        for name in ["default", "reader", "staff", "demo-stu-01", "elsewhere"]:
            self.store.save_lesson_attempt(self.pid, "list", 0, [
                {"correct": False, "hint": name, "selected_option": 0},
            ], learner_id=name)
        report = self.client.get(self.path + "/analytics").json()
        self.assertEqual(report["learner_count"], 1)
        self.assertEqual(report["node_heatmap"][0]["wrong_count"], 1)
        self.assertEqual([m["hint"] for m in report["top_misconceptions"]], ["reader"])
        self.assertEqual(self.store.class_analytics(self.pid)[0], 5)

    def test_owner_cannot_delete_course_after_activity(self):
        self.login("owner")
        self.store.update_progress(self.pid, "list", "open", learner_id="reader")
        self.assertEqual(self.client.delete(self.path).status_code, 409)
        self.assertIn("list", self.store.progress(self.pid, "reader"))
        self.assertIsNotNone(self.store.get_project(self.pid))

    def test_owner_can_remove_an_empty_course(self):
        self.login("owner")
        self.assertEqual(self.client.delete(self.path).status_code, 200)
        self.assertIsNone(self.store.get_project(self.pid))

    def test_local_legacy_draft_fingerprint_locates_but_cannot_submit(self):
        from hashlib import sha256
        with patch.dict(os.environ, {"KNOWTERRA_CLASSROOM_FILE": ""}):
            with TestClient(create_app(self.settings)) as local:
                row = self.store.get_project(self.pid)
                draft = ProjectDefinition.model_validate_json(row["definition"])
                draft.regions[0].nodes[0].lesson = with_question()
                self.assertTrue(self.store.update_definition(self.pid, row["definition"], draft))
                path = self.base + "/practice/0"
                form = local.get(path).json()
                q = form["questions"][0]
                fingerprint = sha256(json.dumps([
                    "default", self.pid, "list", 0, 0, [(q["question"], q["options"])]
                ]).encode()).hexdigest()
                self.assertEqual(form["legacy_draft_key"], fingerprint)
                self.assertEqual(local.post(path, json={"submission_id": "legacy", "draft_key": fingerprint,
                                                        "options": [0]}).status_code, 409)
                self.assertEqual(self.store.progress(self.pid), {})
        self.assertNotIn("legacy_draft_key", self.client.get(path).json())

    def test_legacy_publication_import_stable_and_cas_rejects_stale_release(self):
        current = self.store.get_project(self.pid)["definition"]
        draft = ProjectDefinition.model_validate_json(current)
        item = draft.regions[0].nodes[0].lesson
        item.reviewed_by_teacher, item.published_at = True, "2026-01-01T00:00:00+00:00"
        self.assertTrue(self.store.update_definition(self.pid, current, draft))
        self.store.initialize()
        self.store.initialize()
        self.assertFalse(self.store.update_definition(self.pid, current, draft, publication=("list", "staff", None)))
        history = self.report()["versions"]
        self.assertEqual(len(history), 1)
        self.assertEqual(history[0]["actor"], "legacy")
        self.assertEqual(history[0]["published_at"], item.published_at)
