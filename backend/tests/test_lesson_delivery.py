"""Offline page recovery through the same queue and persistence used by a student."""
from contextlib import ExitStack
import json
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from knowterra.lesson_generation import generate_lesson
from knowterra.main import create_app
from knowterra.model import ModelError, Settings
from knowterra.lesson_status import PRACTICE_INCOMPLETE, practice_only
from knowterra.schema import LessonQuality, LessonQuestion, LessonStatus, ProjectDefinition, QUALITY_DIMENSIONS
from knowterra.store import Store
from test_maas_routing_and_cache import _make_mock_responder, _sample_material, _sample_node


class LessonDeliveryTests(TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        root = self.stack.enter_context(TemporaryDirectory())
        self.settings = Settings(database=Path(root) / "test.db", scripted_lessons=True,
                                 url="http://model.invalid", model="offline")
        self.store = Store(self.settings.database)
        self.store.initialize()
        self.node = _sample_node("m")
        self.materials = _sample_material("m")
        responder = _make_mock_responder("m", 1, [])
        with patch("knowterra.lesson_generation.complete", side_effect=responder), patch(
                "knowterra.lesson_script.complete", side_effect=responder):
            self.lesson = self.node.lesson = generate_lesson(
                Settings(scripted_lessons=True), "test", self.node, self.materials, {}, separate_practice=True)
        self.assertEqual(self.lesson.status, "ready")
        self.target = self.lesson.pages[2]
        self.target.degraded = True
        self.target.review_flags = ["W1 L1：移除无效块", "预测题未通过独立核验，已保留其余讲解。"]
        self.lesson.review_flags.extend(f"{self.target.id}：{f}" for f in self.target.review_flags)
        self.lesson.first_practice_revision = 3
        self.draft = dict(title=self.target.title, introduction="从窗口 1 出发，门限为 4。窗口达到 4 后，下一轮怎样增长？",
                          claim=self.target.claim, block_texts={})

    def start(self):
        graph = ProjectDefinition.model_validate(dict(title="网络", description="传输层", regions=[
            dict(id="net", title="流量", summary="拥塞控制", nodes=[self.node])]))
        self.pid = self.store.create_project(graph, self.materials)
        self.project = f"/api/projects/{self.pid}"
        self.base = self.project + "/nodes/" + self.node.id
        self.chapter = self.project + "/chapters/net/orchestrate"
        def mock(target, **kwargs):
            return self.stack.enter_context(patch("knowterra." + target, **kwargs))

        self.full = mock("main.generate_lesson", side_effect=AssertionError("must not rebuild a readable draft"))
        self.score = mock("main.score_lesson", return_value=LessonQuality(
            **dict.fromkeys(QUALITY_DIMENSIONS), total=None, source="scripted", weak_pages=[], reason="无有效引文。"))
        self.writer = mock("quality.complete", return_value=json.dumps(self.draft))
        self.audit = mock("lesson_generation._audit_prediction")
        self.check = mock("lesson_verification.complete", return_value=json.dumps(
            dict(decision="pass", basis="窗口到达门限后改为线性增长。", evidence="慢开始门限", replacement=None)))
        self.client = self.stack.enter_context(TestClient(create_app(self.settings)))

    def stored(self):
        return ProjectDefinition.model_validate_json(self.store.get_project(self.pid)["definition"]).regions[0].nodes[0].lesson

    def test_readable_partial_is_consistent_and_retry_replaces_only_the_target(self):
        self.start()
        old = self.stored()
        job = self.client.get(self.base + "/lesson-job").json()
        self.assertEqual(job["lesson_status"], "partial")
        self.assertEqual(job["project"]["regions"][0]["nodes"][0]["lesson"]["status"], "partial")
        self.assertEqual(self.client.post(self.base + "/lesson-job").json()["lesson_status"], "partial")
        self.assertEqual(self.client.get(self.project + "/lesson-prefetch").json()["partial"], 1)
        chapter = self.client.get(self.chapter).json()
        self.assertEqual(chapter["summary"]["ready"], 0)
        self.assertEqual(chapter["chapter_glossary"], [])
        self.assertEqual(chapter["nodes"][0]["lesson_status"], "partial")
        self.assertEqual(self.client.get(self.base + "/lesson-quality").json()["status"], "partial")
        self.assertEqual(self.client.post(self.base + "/lesson/publish").status_code, 409)
        row = self.client.get(self.project + "/analytics").json()["node_heatmap"][0]
        self.assertEqual((row["content_status"], row["practice_pending"]), ("partial", True))
        self.assertEqual(self.stored(), old)
        self.writer.assert_not_called()
        result = self.client.post(self.base + "/lesson")
        self.assertEqual(result.status_code, 200, result.text[:260])
        new = self.stored()
        self.assertEqual([a.id for a, b in zip(old.pages, new.pages, strict=True)
                          if a.model_dump_json() != b.model_dump_json()], [self.target.id])
        self.assertFalse(new.pages[2].degraded)
        self.assertTrue(new.practice_pending)
        self.assertEqual(new.first_practice_revision, 3)
        self.assertEqual(new.generation_stats, old.generation_stats)
        self.assertFalse(any("W1 L1" in flag for flag in new.review_flags))
        self.assertEqual(self.client.post(self.base + "/lesson-job?retry=true").json()["lesson_status"], "ready")
        self.assertEqual(self.client.get(self.project + "/lesson-prefetch").json()["ready"], 1)
        self.assertEqual(self.client.get(self.chapter).json()["summary"]["ready"], 1)
        self.assertEqual(self.client.post(self.base + "/lesson/publish").status_code, 200)
        self.writer.assert_called_once()
        self.audit.assert_called_once()
        self.check.assert_called_once()
        self.full.assert_not_called()

    def test_failed_proof_or_unchanged_response_keeps_original_and_reports_failure(self):
        self.start()
        previous = self.store.get_project(self.pid)["definition"]
        self.check.return_value = json.dumps(dict(decision="pass", evidence="课件没有这句", basis="无法定位原文引用。"))
        for draft in [self.draft, {**self.draft, "introduction": self.target.introduction}]:
            self.writer.return_value = json.dumps(draft)
            self.assertEqual(self.client.post(self.base + "/lesson").status_code, 502)
            job = self.client.get(self.base + "/lesson-job").json()
            self.assertIn("原页已保留", job["error"])
            self.assertEqual(job["lesson_status"], "partial")
            self.assertEqual(self.store.get_project(self.pid)["definition"], previous)
        self.check.assert_called_once()

    def test_protected_lesson_is_readable_but_never_rescheduled(self):
        self.lesson.reviewed_by_teacher = True
        self.start()
        self.assertEqual(self.client.post(self.base + "/lesson").status_code, 200)
        response = self.client.post(self.chapter).json()
        self.assertEqual(response["skipped_protected"], [self.node.id])
        self.assertEqual(response["queued_nodes"], [])
        self.assertFalse(response["skipped_ready"])
        self.writer.assert_not_called()
        self.full.assert_not_called()

    def test_unrecognized_recovery_cannot_be_rubber_stamped(self):
        self.target.review_flags = ["缺少源码"]
        self.start()
        self.assertEqual(self.client.post(self.base + "/lesson").status_code, 409)
        self.writer.assert_not_called()

    def test_missing_material_preserves_draft(self):
        self.materials[0].pages[0].text = ""
        self.start()
        before = self.stored()
        self.assertEqual(self.client.post(self.base + "/lesson").status_code, 409)
        self.assertEqual(self.stored(), before)
        self.writer.assert_not_called()

    def test_chapter_retries_degradation_but_rejected_prediction_keeps_draft(self):
        self.start()
        self.audit.side_effect = ValueError("存在多个正确选项")
        old = self.stored()
        with patch("knowterra.lesson_generation.complete", return_value="{}"):
            self.assertEqual(self.client.post(self.chapter).json()["queued_nodes"], [self.node.id])
            for _ in range(100):
                job = self.client.get(self.chapter).json()["nodes"][0]
                if job["state"] == "failed":
                    break
                time.sleep(0.01)
            self.assertEqual(job["state"], "failed")
            self.audit.assert_called_once()
        self.assertEqual(self.stored(), old)
        self.full.assert_not_called()

    def test_inline_quiz_retry_is_atomic_and_never_rewrites_pages(self):
        self.lesson.status = LessonStatus.partial
        self.lesson.practice_pending = False
        self.lesson.review_flags = [PRACTICE_INCOMPLETE, "练习失败原因：迁移测验未通过组装校验。"]
        self.assertFalse(practice_only(self.lesson))  # A degraded page still needs attention.
        self.target.degraded = False
        self.target.review_flags = []
        self.assertTrue(practice_only(self.lesson))
        self.start()
        old = self.stored()
        self.assertTrue(self.client.get(self.project + "/analytics").json()["node_heatmap"][0]["practice_only"])
        self.assertIn("测验", self.client.post(self.base + "/lesson/publish").json()["detail"])
        changed = old.model_copy(deep=True)
        changed.practice = [[LessonQuestion(
            question="窗口为 4 且门限为 4，按本例再经过一轮无丢包传输后窗口是多少？",
            options=["5", "8"], answer_index=0, explanation="窗口等于门限，按本例改为每轮加一。",
            feedback=["正确，已经进入拥塞避免阶段。", "这里已达到门限，不能继续翻倍。"],
            review_page=self.target.id,
        )]]
        invalid = changed.model_copy(deep=True)
        invalid.pages[0].title = "这不应写入"
        with patch("knowterra.main.generate_lesson_practice", side_effect=[
                ModelError("核题失败"), invalid, changed]) as provider:
            for code in (502, 409, 200):
                self.assertEqual(self.client.post(self.base + "/lesson").status_code, code)
                if code != 200:
                    self.assertEqual(self.stored(), old)
            self.assertEqual(self.client.post(self.base + "/lesson").status_code, 200)
            self.assertEqual(provider.call_count, 3)
        new = self.stored()
        self.assertEqual(new.status, "ready")
        self.assertEqual(new.pages, old.pages)
        self.assertEqual(new.first_practice_revision, old.first_practice_revision)
        self.assertEqual(new.practice, changed.practice)
        self.assertNotIn(PRACTICE_INCOMPLETE, new.review_flags)
        self.writer.assert_not_called()
        self.full.assert_not_called()
