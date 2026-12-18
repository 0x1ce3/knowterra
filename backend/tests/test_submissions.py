"""C03/C04 regressions. Each case uses an isolated, disposable database."""

import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier, Event
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.knowterra.classroom import hash_password
from backend.knowterra.main import _tutor_pedagogy, create_app
from backend.knowterra.model import Settings
from backend.knowterra.schema import Quiz
from backend.knowterra.store import Store
from backend.knowterra.submissions import locked_project
from backend.tests import test_cloud_adapters as cloud
from backend.tests.test_teacher_workbench import definition


class SubmissionTests(TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {"KNOWTERRA_DATABASE_URL": "", "KNOWTERRA_CLASSROOM_FILE": ""}))
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.settings = Settings(database=self.root / "submissions.db")
        self.store = Store(self.settings.database)
        self.store.initialize()
        self.document = definition()
        self.lesson = self.document._nodes_by_id()["tcp"].lesson
        item = self.lesson.practice[0][0]
        item.option_basis = ["发送更多会加剧拥塞。", "减速可以缓解拥塞。"]
        self.lesson.practice.append([item.model_copy(update={"question": "链路持续拥塞时，怎样调整发送窗口？",
                                                            "skill": "情境迁移"})])
        self.quiz = Quiz(question="拥塞时必须增大发送窗口吗？", options=["是", "否"], answer_index=1,
                         explanation="拥塞时应减速。")
        self.document._nodes_by_id()["pending"].quiz = self.quiz
        self.pid = self.store.create_project(self.document, [])
        self.project = f"/api/projects/{self.pid}"
        self.node = self.project + "/nodes/tcp"
        self.quiz_path = self.project + "/nodes/pending/progress"
        self.history_path = self.node + "/submission-history"
        self.client = self.enterContext(TestClient(create_app(self.settings)))

    def save(self):
        before = self.store.get_project(self.pid)["definition"]
        self.assertTrue(self.store.update_definition(self.pid, before, self.document))

    def practice(self, index=0, learner="default"):
        return self.client.get(f"{self.node}/practice/{index}", params={"learner_id": learner}).json()

    def send(self, payload, index=0, learner="default"):
        return self.client.post(f"{self.node}/practice/{index}", params={"learner_id": learner}, json=payload)

    def question_payload(self, index=0, answer=0, sid="submission-A", learner="default"):
        return {"options": [answer], "submission_id": sid, "draft_key": self.practice(index, learner)["draft_key"]}

    def test_ten_parallel_submissions_and_lost_response_replay_count_once(self):
        payload = self.question_payload()
        barrier = Barrier(10)

        def worker(_):
            barrier.wait(timeout=10)
            response = self.send(payload)
            self.assertEqual(response.status_code, 200, response.text)
            return response.json()

        with ThreadPoolExecutor(max_workers=10) as pool:
            responses = list(pool.map(worker, range(10)))
        self.assertTrue(all(result == responses[0] for result in responses))
        self.assertEqual(responses[0]["progress"]["attempts"], 1)
        self.assertEqual(self.store.wrong_answer_counts(self.pid), {"tcp": 1})
        self.assertEqual(self.store.class_analytics(self.pid)[3][0]["count"], 1)
        self.assertEqual(self.send({**payload, "options": [1]}).status_code, 409)
        self.assertEqual(self.send({**payload, "visited_pages": ["rule"]}).status_code, 409)
        fixed = self.send({**payload, "options": [1], "submission_id": "correction"}).json()["progress"]
        self.assertEqual((fixed["attempts"], fixed["assessment"]["first_passes"], fixed["assessment"]["corrected"]),
                         (2, 0, 1))
        self.assertEqual(self.send(payload).json(), responses[0])
        self.assertEqual(self.store.progress(self.pid)["tcp"]["attempts"], 2)
        self.assertEqual(len(self.client.get(self.history_path).json()["submissions"]), 2)
        self.assertEqual(self.client.get(self.history_path + "?learner_id=other").json()["submissions"], [])

    def test_learner_group_and_request_shape_are_bound_and_unrelated_attempts_are_valid(self):
        payload = self.question_payload()
        self.assertEqual(self.send(payload, 1).status_code, 409)
        self.assertEqual(self.send(payload, learner="other").status_code, 409)
        for invalid in ({"submission_id": ""}, {"submission_id": None}, {"draft_key": None},
                        {"submission_id": "X" * 129}, {"draft_key": "not-a-key"}):
            with self.subTest(invalid=invalid):
                self.assertEqual(self.send({**payload, **invalid}).status_code, 422)
        self.assertEqual(self.send(payload).status_code, 200)
        self.assertEqual(self.send(self.question_payload(1), 1).status_code, 409)
        other = self.question_payload(answer=1, learner="other")
        self.assertEqual(self.send(other, learner="other").status_code, 200)
        self.assertEqual(self.store.wrong_answer_counts(self.pid, "other"), {})
        self.assertEqual(self.store.wrong_answer_counts(self.pid, "default"), {"tcp": 1})

    def test_group_revision_reorder_basis_and_publication_changes_reject_stale_forms(self):
        original = self.question_payload(1, 1)
        first = self.send(original, 1).json()
        self.assertEqual(self.send(self.question_payload(0, 1, "pass-other")).json()["progress"]["mastered"], True)
        self.lesson.first_practice_revision += 1
        self.save()
        self.assertEqual(self.send(self.question_payload(0, 1, "bad") | {"draft_key": "0" * 64}).status_code, 409)
        self.assertIsNone(self.practice()["result"])
        self.assertEqual(self.practice(1)["result"], first["result"])
        question = self.lesson.practice[1][0]
        before = question.model_dump(mode="json")
        for attr, change in (("options", list(reversed(question.options))), ("answer_index", 0),
                             ("question", "窗口大小触及上界时还能增大吗？"),
                             ("option_basis", ["已到上界。", "仍有空间。"]), ("explanation", "须先检查上界。")):
            with self.subTest(change=attr):
                stale = self.question_payload(1, 1, "expired")
                setattr(question, attr, change)
                self.save()
                self.assertEqual(self.send(stale, 1).status_code, 409)
                self.assertIsNone(self.practice(1)["result"])
        self.assertEqual(self.send(original, 1).json(), first)
        old = self.client.get(self.history_path).json()["submissions"]
        self.assertEqual(len(old), 2)
        self.assertEqual(old[-1]["questions"], [before])
        self.assertEqual(old[-1]["result"], first["result"])
        self.assertEqual(old[-1]["result"][0]["basis"], before["option_basis"][1])
        self.assertEqual(self.store.progress(self.pid)["tcp"]["attempts"], 2)
        self.assertTrue(self.store.progress(self.pid)["tcp"]["mastered"])
        summary = self.client.get(self.project).json()["progress"]["tcp"]
        self.assertTrue(summary["historical_mastered"])
        self.assertFalse(summary["mastered"])
        self.assertEqual(summary["assessment"]["attempted"], 0)
        current = self.question_payload(1, 0, "release-test")
        self.lesson.published_at = "2026-12-16T08:10:00+00:00"
        self.save()
        self.assertEqual(self.send(current, 1).status_code, 409)
        current = self.question_payload(1, 0, "new")
        self.assertEqual(self.send(current, 1).status_code, 200)
        self.assertEqual(self.client.get(self.history_path).json()["submissions"][0]["published_at"],
                         self.lesson.published_at)
        self.lesson.practice.pop()
        self.save()
        self.assertEqual(self.send({**current, "submission_id": "removed"}, 1).status_code, 409)

    def test_tutor_uses_matching_group_only_even_if_page_and_correct_index_are_unchanged(self):
        node = self.document._nodes_by_id()["tcp"]
        question = self.lesson.practice[1][0]
        original = self.question_payload(1)
        self.assertEqual(self.send(original, 1).status_code, 200)
        context = _tutor_pedagogy(self.store, self.pid, node, "rule")
        self.assertEqual(context["recent_wrong_answers"][0]["question"], question.question)
        self.assertEqual(context["recent_wrong_answers"][0]["selected_option_text"], question.options[0])
        question.question = "接收窗口为零时还可以继续发送吗？"
        self.save()
        self.assertEqual(_tutor_pedagogy(self.store, self.pid, node, "rule")["recent_wrong_answers"],
                         [{"stale": True, "review_page": "rule"}])
        self.assertNotIn("recent_wrong_answers", _tutor_pedagogy(self.store, self.pid, node, "rule", "other"))
        self.assertEqual(self.send(self.question_payload(1, sid="different"), 1).status_code, 200)
        recent, stale = _tutor_pedagogy(self.store, self.pid, node, "rule")["recent_wrong_answers"]
        self.assertEqual(recent["question"], question.question)
        self.assertEqual(stale, {"stale": True, "review_page": "rule"})

    def test_replacement_committed_while_submission_waits_is_checked_before_grading(self):
        original = self.question_payload(1)
        waiting = Event()

        def before_lock(*args):
            waiting.set()
            return locked_project(*args)

        self.lesson.practice[1][0].question = "丢包与接收窗口变小的含义一样吗？"
        with patch("backend.knowterra.store.locked_project", side_effect=before_lock), ThreadPoolExecutor(1) as pool:
            with self.store.connection() as editor:
                editor.execute("BEGIN IMMEDIATE")
                editor.execute("UPDATE projects SET definition=? WHERE id=?", (self.document.model_dump_json(), self.pid))
                submission = pool.submit(self.send, original, 1)
                self.assertTrue(waiting.wait(5))
            self.assertEqual(submission.result(timeout=10).status_code, 409)
        self.assertEqual(self.store.progress(self.pid), {})
        self.assertEqual(self.client.get(self.history_path).json()["submissions"], [])
        self.assertEqual(self.send(self.question_payload(1), 1).json()["progress"]["attempts"], 1)

    def test_quiz_retry_reorder_and_legacy_local_client(self):
        quiz = self.client.get(self.project).json()["regions"][0]["nodes"][2]["quiz"]
        self.assertNotIn("answer_index", quiz)
        payload = {"action": "answer", "option": 0, "draft_key": quiz["draft_key"], "submission_id": "single"}
        first = self.client.post(self.quiz_path, json=payload).json()
        self.assertFalse(first["correct"])
        self.assertEqual(first["progress"]["attempts"], 1)
        self.assertEqual(self.client.post(self.quiz_path, json=payload).json(), first)
        self.assertEqual(self.client.post(self.quiz_path, json={**payload, "option": 1}).status_code, 409)
        self.assertEqual(self.store.wrong_answer_counts(self.pid), {"pending": 1})
        self.assertEqual(self.store.class_analytics(self.pid)[2], {"pending": 1})
        self.quiz.options.reverse()
        self.quiz.answer_index = 0
        self.save()
        self.assertEqual(self.client.post(self.quiz_path, json={**payload, "submission_id": "other"}).status_code, 409)
        self.assertEqual(self.client.post(self.quiz_path, json=payload).json(), first)
        history = self.client.get(self.project + "/nodes/pending/submission-history").json()["submissions"]
        self.assertEqual(len(history), 1)
        self.assertIsNone(history[0]["set_index"])
        self.assertEqual(history[0]["questions"][0]["options"], quiz["options"])
        self.assertEqual(self.client.post(self.quiz_path, json={"action": "answer", "option": 0}).status_code, 200)
        self.assertEqual(self.send({"options": [1]}).status_code, 200)

    def test_pre_upgrade_record_stays_byte_identical_and_is_not_rematched_after_replacement(self):
        raw = '[ { "correct" : true, "selected_option" : 1 } ]'
        with self.store.connection() as db:
            db.execute("""INSERT INTO lesson_attempts (project_id,node_id,set_index,result)
                          VALUES (?, 'tcp', 1, ?)""", (self.pid, raw))
        self.store.initialize()
        self.assertEqual(self.practice(1)["result"], json.loads(raw))
        self.lesson.practice[1][0].question = "题目已改成另外一种情境。"
        self.save()
        self.store.initialize()
        self.assertIsNone(self.practice(1)["result"])
        history = self.client.get(self.history_path).json()["submissions"]
        self.assertFalse(history[0]["original_available"])
        self.assertIsNone(history[0]["questions"])
        self.assertEqual(history[0]["result"], json.loads(raw))
        with self.store.connection() as db:
            self.assertEqual(db.execute("SELECT result FROM lesson_attempts WHERE project_id=?", (self.pid,)).fetchone()[0], raw)

    def test_legacy_single_group_wrong_answer_without_page_or_hint_is_reviewable(self):
        with self.store.connection() as db:
            db.execute("""INSERT INTO lesson_attempts (project_id,node_id,set_index,result)
                          VALUES (?, 'flow', 0, ?)""", (self.pid, '[{"correct":false,"selected_option":0}]'))
        self.store.initialize()
        path = self.project + "/nodes/flow"
        self.assertEqual(self.client.get(path + "/lesson-review").json(),
                         {"state": "review", "page": None, "hint": None})
        history = self.client.get(path + "/submission-history").json()["submissions"]
        self.assertEqual(history[0]["result"], [{"correct": False, "selected_option": 0}])
        self.assertFalse(history[0]["original_available"])

    def test_receipt_failure_rolls_back_score_progress_and_attempt(self):
        payload = self.question_payload()
        with patch("backend.knowterra.store.write_receipt", side_effect=RuntimeError("forced rollback")):
            with self.assertRaisesRegex(RuntimeError, "forced rollback"):
                self.send(payload)
        self.assertFalse(self.store.progress(self.pid))
        self.assertFalse(self.store.wrong_answer_counts(self.pid))
        self.assertEqual(self.client.get(self.history_path).json()["submissions"], [])
        self.assertEqual(self.send(payload).json()["progress"]["attempts"], 1)

    def test_classroom_requires_both_fields_for_practice_and_quiz(self):
        roster = self.root / "roster.json"
        password = "offline-fixture-only"
        roster.write_text(json.dumps({"users": [{"username": "amy", "learner_id": "u1", "role": "student",
            "projects": [self.pid], "password_hash": hash_password(password)}]}), encoding="utf8")
        with patch.dict(os.environ, {"KNOWTERRA_CLASSROOM_FILE": str(roster)}):
            classroom = create_app(self.settings)
        with TestClient(classroom, base_url="https://testserver") as client:
            login = client.post("/api/identity/login", json={"username": "amy", "password": password})
            self.assertEqual(login.status_code, 200, login.text)
            path = self.node + "/practice/0"
            self.assertEqual(client.post(path, json={"options": [0]}).status_code, 422)
            self.assertEqual(client.post(self.quiz_path, json={"action": "answer", "option": 0}).status_code, 422)
            key = client.get(path).json()["draft_key"]
            payload = {"submission_id": "first", "draft_key": key, "options": [0]}
            self.assertEqual(client.post(path, json=payload).status_code, 200)
            self.assertEqual(len(client.get(self.history_path).json()["submissions"]), 1)
            self.assertEqual(client.get(self.history_path + "?learner_id=default").status_code, 403)
        self.assertFalse(self.client.get(self.history_path).json()["submissions"])

    def test_mock_postgres_replays_with_project_lock_and_preserves_result(self):
        statements = cloud.CloudAdapterTests.mock_driver(self)
        execute = cloud.MockPostgres.execute
        locks = []

        def pg_execute(conn, statement, params=None):
            if statement.endswith(" FOR UPDATE"):
                locks.append(statement)
                statement = statement.removesuffix(" FOR UPDATE")
            return execute(conn, statement, params)

        with patch.object(cloud.MockPostgres, "execute", pg_execute), patch.dict(os.environ,
                {"KNOWTERRA_DATABASE_URL": cloud.DSN}), TestClient(create_app(self.settings)) as client:
            store = Store(self.settings.database)
            pid = store.create_project(self.document, [])
            path = f"/api/projects/{pid}/nodes/tcp/practice/1"
            key = client.get(path).json()["draft_key"]
            payload = {"options": [0], "submission_id": "retry", "draft_key": key}
            first = client.post(path, json=payload)
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(client.post(path, json=payload).json(), first.json())
            self.assertEqual(store.wrong_answer_counts(pid), {"tcp": 1})
            self.assertEqual(len(store.submission_history(pid, "tcp", "default")), 1)
            self.assertEqual(len(locks), 2)
            self.assertTrue(statements)
