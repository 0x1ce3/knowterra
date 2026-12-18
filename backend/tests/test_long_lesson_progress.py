"""Long lessons must survive storage, delivery and versioned practice submissions."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.knowterra.main import create_app
from backend.knowterra.model import Settings
from backend.knowterra.schema import Lesson, LessonPage, LessonQuestion, ProjectDefinition
from backend.knowterra.store import Store
from backend.tests.test_pedagogy_and_exploration import REF, material, node, project


def long_lesson():
    steps = [
        ("hook", "稀疏树", "只有右孩子时，左侧的空位能删去吗？"),
        ("formal", "编号起点", "根结点占据下标 1。"),
        ("formal", "编号次序", "按层从上到下，同层从左到右编号。"),
        ("formal", "保留空位", "缺失的结点也预留位置，后面的结点不前移。"),
        ("formal", "左孩子", "下标为 i 的结点，其左孩子位置为 2i。"),
        ("formal", "右孩子", "右孩子位置紧邻左孩子位置，下标为 2i+1。"),
        ("formal", "存在条件", "下标只给出位置，沿边走之前要确认孩子存在。"),
        ("demo", "第一步", "根只有右孩子，保留位置 2，沿右边到 3。"),
        ("demo", "第二步", "从 3 沿左边到 2×3=6。"),
        ("demo", "第三步", "从 6 沿右边到 2×6+1=13。"),
        ("demo", "第四步", "从 13 沿右边到 2×13+1=27。"),
        ("demo", "第五步", "从 27 沿左边到 2×27=54。"),
        ("demo", "第六步", "54 只有右孩子，保留空位 108，沿右边到 109。"),
        ("close", "核对路径", "先确认边存在，再按左右方向计算下标，不能跳过空位。"),
    ]
    pages = [LessonPage(id=f"page-{i}", kind=kind, title=title, introduction=text, sources=[REF])
             for i, (kind, title, text) in enumerate(steps, 1)]
    question = LessonQuestion(
        question="根下标为 1，位置 54 只有右孩子，它的下标是多少？",
        options=["108", "109"], answer_index=1, explanation="右孩子下标为 2×54+1=109。",
        feedback=["108 是左孩子的空位。", "右孩子的位置比左孩子大一。"],
        review_page="page-13", evidence=pages[12].introduction,
    )
    return Lesson(source="scripted", goal="沿二叉树路径计算存储位置。", pages=pages, practice=[[question]])


class LongLessonProgressTests(TestCase):
    def test_reopen_lesson_review_late_page_and_keep_first_attempt_after_correction(self):
        self.enterContext(patch.dict(os.environ, {"KNOWTERRA_DATABASE_URL": "", "KNOWTERRA_CLASSROOM_FILE": ""}))
        settings = Settings(database=Path(self.enterContext(TemporaryDirectory())) / "lesson.sqlite3")
        store = Store(settings.database)
        store.initialize()
        lesson = long_lesson()
        definition = project([("trees", [node("array", title="二叉树顺序存储", lesson=lesson)])])
        pid = store.create_project(definition, [material("\n".join(p.introduction for p in lesson.pages))])
        saved = store.get_project(pid)["definition"]
        self.assertEqual(ProjectDefinition.model_validate_json(saved)._nodes_by_id()["array"].lesson, lesson)

        base = f"/api/projects/{pid}"
        path = base + "/nodes/array"
        practice = path + "/practice/0"
        with TestClient(create_app(settings)) as client:
            delivered = client.get(base).json()["regions"][0]["nodes"][0]["lesson"]
            self.assertEqual(delivered["pages"], [p.model_dump(mode="json") for p in lesson.pages])
            payload = {"draft_key": client.get(practice).json()["draft_key"], "submission_id": "first",
                       "options": [0], "visited_pages": [p["id"] for p in delivered["pages"]]}
            response = client.post(practice, json=payload)
            self.assertEqual(response.status_code, 200, response.text)
            first = response.json()["result"]
            self.assertFalse(first[0]["correct"])
            self.assertEqual(first[0]["evidence"], lesson.pages[12].introduction)
            # A truncated visit list would send the learner back to an allegedly unread page.
            self.assertIn("你选了", first[0]["supplement"])

        with TestClient(create_app(settings)) as client:
            self.assertEqual(client.get(practice).json()["result"], first)
            self.assertEqual(client.get(path + "/lesson-review").json()["page"], "page-13")
            # The last visit is part of the persisted request identity, even beyond page 12.
            changed = client.post(practice, json={**payload, "visited_pages": payload["visited_pages"][:-1]})
            self.assertEqual(changed.status_code, 409, changed.text)
            fixed = client.post(practice, json={**payload, "submission_id": "retry", "options": [1]})
            self.assertEqual(fixed.status_code, 200, fixed.text)
            self.assertTrue(fixed.json()["result"][0]["correct"])
            progress = client.get(base).json()["progress"]["array"]
            self.assertEqual(progress["attempts"], 2)
            self.assertTrue(progress["mastered"])
            history = client.get(path + "/submission-history").json()["submissions"]
            self.assertEqual({r["submission_id"]: r["result"] for r in history},
                             {"first": first, "retry": fixed.json()["result"]})
        self.assertEqual(store.get_project(pid)["definition"], saved)
