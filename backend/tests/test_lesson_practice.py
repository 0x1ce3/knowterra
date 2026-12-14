"""C.6 paired checks, mock independent solver, queue and learner-isolation tests."""
import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.knowterra import lesson_generation as gen
from backend.knowterra.lesson_checks import inspect_page
from backend.knowterra.lesson_practice import (
    SKILLS, feedback_for, plan_skills, trace_question, validate_mix, validate_solution,
)
from backend.knowterra.lesson_queue import LessonQueue
from backend.knowterra.lesson_verification import Verification
from backend.knowterra.main import create_app
from backend.knowterra.model import ModelError, Settings
from backend.knowterra.schema import GenerationStats, Lesson, LessonPage, LessonQuestion
from backend.knowterra.store import Store
from backend.knowterra.traversal_course import traversal_project
from test_pedagogy_and_exploration import material, node, project, REF


QUOTE = "非完全二叉树用数组存储时要为缺失的孩子保留空槽。"
BODY = QUOTE + "根下标取 1，左孩子是父下标的两倍，右孩子还要加一。"
LONG = "先检查编号起点，再看孩子的方向。保留空槽后，不要把后面的结点向前挪动。" * 5


def example(**updates):
    return LessonQuestion.model_validate({
        "question": "非完全二叉树根下标为 1，只有右孩子。右孩子下标是多少？",
        "options": ["2", "3"], "answer_index": 1, "explanation": "左侧空槽仍占位置，右孩子下标为 2×1+1=3。",
        "feedback": ["把空槽挤掉了，2 是左孩子的位置。", "保留左侧空槽，右孩子编号加一。"],
        "review_page": "rule", **updates,
    })


def course(**updates):
    return Lesson.model_validate({"source": "scripted", "goal": "掌握非完全二叉树的存储。",
        "pages": [dict(id="rule", title="空槽与位置", kind="formal", claim=QUOTE, introduction=BODY + LONG,
                       sources=[REF]),
                  dict(id="demo", title="单侧子树", kind="demo", introduction="以一棵只有右孩子的树为例。", sources=[REF]),
                  dict(id="end", title="小结", kind="close", introduction="先定编号起点。", sources=[REF])], **updates})


def audit(**updates):
    return {"skill": "基础运算", "in_scope": True, "evidence": QUOTE,
            "verdicts": [dict(correct=False, basis="左孩子占据下标 2。"), dict(correct=True, basis="右孩子位置加一。")],
            **updates}


class PracticeChecks(TestCase):
    def test_scope_feedback_proof_and_solver_are_independent(self):
        for bad in [audit(in_scope=False), audit(in_scope=1), audit(skill="猜测"),
                    audit(evidence="这是从别的材料里找到的。"), audit(evidence="孩子")]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                validate_solution(example(), bad, BODY + LONG)
            validate_solution(example(), audit(), BODY + LONG)
        for wrong in [example(feedback=["请再想想。", "请再想想！"]), example(explanation="2×1+1=4"),
                      example(question="前者足足有后者的三倍。非完全二叉树要留几个空槽？")]:
            with self.assertRaises(ValueError):
                validate_solution(wrong, audit(), BODY + LONG)
            validate_solution(example(), audit(), BODY + LONG)
        item = example()
        with patch.object(gen, "complete", return_value=json.dumps(audit())) as solve:
            gen.verify_single_answer(Settings(), item, body=BODY)
        content = json.loads(solve.call_args.args[1][1]["content"])
        self.assertEqual(set(content), {"本页讲解", "题面", "选项"})
        self.assertEqual(item.evidence, QUOTE)
        self.assertEqual(item.skill, "基础运算")
        self.assertEqual(len(item.option_basis), 2)
        with patch.object(gen, "complete", return_value=json.dumps({"verdicts": audit()["verdicts"]})):
            with self.assertRaises(ValueError):
                gen.verify_single_answer(Settings(), example(), body=BODY)

    def test_equation_and_multiple_roots(self):
        for form in ["(x+1)²−5x+1=0", "(x+1)^{2}-5x+1=0", "(x+1)^2-5x+1=0"]:
            good = course().pages[0]
            good.introduction = LONG + form + " ⇒ x=2"
            self.assertFalse(inspect_page(good, {}))
            good.introduction = LONG + form + " ⇒ x=4"
            self.assertEqual(inspect_page(good, {})[0].rule, "代回原式")
            for options in (["1", "2"], ["4", "5"], ["2", "4"]):
                with self.assertRaisesRegex(ValueError, "代入"):
                    validate_solution(example(question=f"哪个数满足方程{form}？", options=options), audit(), BODY)
            validate_solution(example(question=f"哪个数满足方程{form}？", options=["4", "2"]), audit(), BODY)

    def test_explicit_and_missing_antecedents(self):
        original = {("slides", 1): "直径是半径的两倍。"}
        page = course().pages[0]
        page.introduction = LONG + "比较直径和半径。前者足足有后者的三倍。"
        self.assertEqual(inspect_page(page, original)[0].rule, "倍率冲突")
        page.introduction = LONG + "比较半径和直径。后者是前者的两倍。"
        self.assertFalse(inspect_page(page, original))
        flags = []
        page.introduction = "前者足足有后者的三倍。"
        self.assertIsNotNone(Verification(Settings(), GenerationStats(), flags).check(page, original, [], "比较"))
        self.assertIn("比较对象不明", str(flags))
        validate_solution(example(explanation="比较直径和半径。前者是后者的两倍。"), audit(), BODY)
        for number in ("两", "三"):
            q = example(explanation=f"比较直径和半径。前者是后者的{number}倍。")
            evidence = "直径是半径的两倍。"
            if number == "两":
                validate_solution(q, audit(evidence=evidence), evidence + LONG)
            else:
                with self.assertRaisesRegex(ValueError, "倍数"):
                    validate_solution(q, audit(evidence=evidence), evidence + LONG)

    def test_mixed_practice_and_stale_quote(self):
        questions = [example(skill=s, question=q) for s, q in zip(SKILLS, [
            "非完全二叉树为什么保留空槽？", "右孩子下标是多少？", "入队后先处理谁？", "哪一步挤掉了空槽？",
            "如果编号从零开始，规则怎样变？", "仓库货架按树形编码，缺左货架如何定位右侧？"])]
        validate_mix([questions[:2], questions[2:4] + questions[4:]])
        with self.assertRaisesRegex(ValueError, "换数字"):
            validate_mix([[example(question="第 2 个位置的编号是多少？"), example(question="请问第三个位置的编号应为几？")]])
        validate_mix([[example(question="第二个位置的编号是多少？"), example(question="第二个位置为何空缺？")]])
        for replacement in (questions[0].model_copy(update={"question": "第 2 个位置？"}),
                            questions[0].model_copy(update={"question": "第 17 个位置？"})):
            with self.assertRaisesRegex(ValueError, "换数字"):
                validate_mix([[replacement, example(question="第 2 个位置？")]])
        with self.assertRaisesRegex(ValueError, "能力"):
            validate_mix([[questions[0], questions[1].model_copy(update={"skill": "概念辨析"})], questions[4:]])
        with self.assertRaisesRegex(ValueError, "陌生场景"):
            validate_mix([questions[:2], questions[2:4]])
        lesson = course(practice=[[example(evidence=QUOTE)]])
        gen._validate_practice(lesson)
        lesson.pages[0].claim = lesson.pages[0].introduction = "新的讲解"
        with self.assertRaisesRegex(ValueError, "核题依据"):
            gen._validate_practice(lesson)
        self.assertEqual(plan_skills(course().pages)[1][-1], "情境迁移")

    def test_trace_positions_and_clock(self):
        nodes = traversal_project()._nodes_by_id()
        for name, expected in [("inorder-stack", "D，输出为空"), ("level-order", "C、D、F")]:
            probe = trace_question(nodes[name].lesson.pages)
            self.assertEqual(probe.options[probe.answer_index], expected)
            self.assertEqual(probe.review_page, "lab")
            self.assertEqual(len(set(probe.feedback)), len(probe.options))
        page = LessonPage(id="one", title="单侧子树", introduction=LONG, blocks=[
            dict(type="binary-traversal", title="只向左走", mode="stack", default_order="in",
                 root="R", children={"R": ["L", None], "L": [None, None]})])
        probe = trace_question([page])
        self.assertIn("L，输出为空", probe.options)
        page.blocks[0].children["R"] = (None, "L")
        self.assertIsNone(trace_question([page]))

    def test_invalid_shape_and_bounded_valid_generation(self):
        drafts = [[example(question="非完全二叉树为什么留空槽？"), example()],
                  [example(question="非完全二叉树若从零编号，左孩子的下标规则怎样变？"),
                   example(question="仓库用非完全二叉树编号，右侧货架怎样定位？")]]
        skills = dict(zip((q.question for group in drafts for q in group), ["概念辨析", "基础运算", "条件变化", "情境迁移"]))
        def answer(settings, messages):
            if messages[0]["content"] == gen._PRACTICE_AUDIT:
                return json.dumps(audit(skill=skills[json.loads(messages[1]["content"])["题面"]]))
            return json.dumps({"practice": [[item.model_dump() for item in row] for row in drafts]})
        with patch.object(gen, "complete", side_effect=answer) as provider:
            ready = gen.generate_lesson_practice(Settings(), course(practice_pending=True), "空槽")
        self.assertEqual(provider.call_count, 5)
        self.assertFalse(ready.practice_pending)
        self.assertEqual(ready.generation_stats.fast_model_calls, 4)
        self.assertEqual(ready.generation_stats.practice_calls, 5)
        for invalid in ([], [[{}]], [[{}] * 10] * 10, [[{}, {}]]):
            with patch.object(gen, "complete", return_value=json.dumps({"practice": invalid})) as provider:
                with self.assertRaises(ModelError):
                    gen.generate_lesson_practice(Settings(), course(practice_pending=True), "空槽")
                self.assertEqual(provider.call_count, 2)

    def test_definition_supplement_uses_only_unread_existing_material(self):
        lesson = course(reading_prerequisites=["空槽"])
        lesson.pages[0].introduction = "空槽是为缺失孩子保留的位置。" + BODY
        first = feedback_for(lesson, [example()], [0], set(), [])[0]
        reread = feedback_for(lesson, [example()], [0], {"rule"}, [])[0]
        self.assertIn("空槽是", first["supplement"])
        self.assertIn("你选了", reread["supplement"])
        lesson.pages[0].introduction = BODY
        self.assertNotIn("先补一个定义", feedback_for(lesson, [example()], [0], set(), [])[0]["supplement"])


class PracticeAPI(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.db = Path(directory.name) / "lesson.db"
        self.store = Store(self.db)
        self.store.initialize()
        self.settings = Settings(database=self.db, model="mock", url="http://example.invalid/v1", scripted_lessons=True)

    def save(self, lesson):
        definition = project([("area", [node("basic", title="二叉树"), node("array", lesson=lesson)])],
                             edges=[("basic", "array")])
        return self.store.create_project(definition, [material()])

    def test_mastery_requires_current_groups_and_keeps_first_attempt(self):
        question = example()
        transfer = example(question="把非完全二叉树改为货架编号，右孩子下标是多少？")
        validate_solution(question, audit(), BODY)
        validate_solution(transfer, audit(skill="情境迁移"), BODY)
        lesson = course(practice=[[question], [transfer]])
        pid = self.save(lesson)
        base = f"/api/projects/{pid}"
        path = base + "/nodes/array"
        with TestClient(create_app(self.settings)) as client:
            def submit(group, answer, learner="a"):
                response = client.post(f"{path}/practice/{group}", json={"options": [answer]},
                                       headers={"X-Learner-Id": learner})
                self.assertEqual(response.status_code, 200, response.text)
                return response.json()["progress"]

            a = {"X-Learner-Id": "a"}
            first = submit(0, 1)
            self.assertTrue(first["explored"])
            self.assertFalse(first["mastered"])
            self.assertIsNone(first["assessment"]["transfer"])
            self.assertTrue(first["assessment"]["has_transfer"])
            self.assertEqual(first["assessment"]["group_states"], ["passed", "unseen"])
            self.assertFalse(submit(1, 0)["mastered"])
            self.assertFalse(submit(0, 1)["mastered"])
            self.assertEqual(client.get(path + "/lesson-review", headers=a).json()["state"], "review")
            self.assertFalse(submit(1, 1, "b")["mastered"])
            self.assertTrue(submit(0, 1, "b")["mastered"])
            fixed = submit(1, 1)
            self.assertTrue(fixed["mastered"])
            self.assertFalse(fixed["assessment"]["first_transfer"])
            self.assertEqual(fixed["assessment"]["corrected"], 1)
            self.assertEqual(fixed["assessment"]["group_states"], ["passed", "passed"])
            self.assertEqual(client.get(base, headers=a).json()["progress"]["array"], fixed)
            missed = submit(1, 0)
            self.assertFalse(missed["mastered"])
            self.assertTrue(missed["historical_mastered"])
            row = next(r for r in client.get(base + "/analytics").json()["node_heatmap"] if r["node_id"] == "array")
            self.assertEqual((row["mastered_count"], row["transfer_count"], row["transfer_attempted"]), (1, 1, 2))
            self.assertEqual((row["first_pass_count"], row["first_transfer_count"]), (1, 1))
            lesson.first_practice_revision += 1
            summary, _ = self.store.assessments(pid, {"array": lesson}, "b")["array", "b"]
            self.assertFalse(summary["mastered"])
            self.assertEqual(summary["attempted"], 1)

    def test_answers_hidden_and_private_remediation_respects_mastery(self):
        item = example()
        validate_solution(item, audit(), BODY)
        pid = self.save(course(practice=[[item]]))
        self.store.update_progress(pid, "basic", "answer", correct=True, learner_id="experienced")
        original = self.store.get_project(pid)["definition"]
        path = f"/api/projects/{pid}/nodes/array/practice/0"
        with TestClient(create_app(self.settings)) as client:
            questions = client.get(path).json()["questions"]
            self.assertEqual(set(questions[0]), {"question", "options", "review_page", "skill"})
            def attempt(learner, pages, selected=0):
                result = client.post(path, headers={"X-Learner-Id": learner},
                                     json={"options": [selected], "visited_pages": pages})
                self.assertEqual(result.status_code, 200, result.text)
                return result.json()["result"][0]
            first = attempt("new", [])
            self.assertEqual(first["prerequisite"], "basic")
            self.assertEqual(first["evidence"], QUOTE)
            self.assertIsNone(client.get(path, headers={"X-Learner-Id": "experienced"}).json()["result"])
            self.assertIn("先看", attempt("experienced", [])["supplement"])
            self.assertIn("你选了", attempt("experienced", ["rule"])["supplement"])
            self.assertTrue(attempt("experienced", ["rule"], 1)["correct"])
            self.assertEqual(client.get(path, headers={"X-Learner-Id": "new"}).json()["result"], [first])
        self.assertEqual(self.store.get_project(pid)["definition"], original)

    def test_background_and_foreground_share_work_and_reject_stale_pages(self):
        pid = self.save(course(practice_pending=True))
        base = f"/api/projects/{pid}/nodes/array/practice-job"
        started, release = Event(), Event()
        def delayed(settings, lesson, goal):
            started.set()
            release.wait(5)
            return course(practice=[[example()]])
        with patch("backend.knowterra.main.generate_lesson_practice", side_effect=delayed) as build:
            with TestClient(create_app(self.settings)) as client:
                try:
                    self.assertEqual(client.post(base+"?background=true").status_code, 202)
                    self.assertTrue(started.wait(3))
                    client.post(base)
                    row = self.store.get_project(pid)
                    self.assertIn(QUOTE, client.get(f"/api/projects/{pid}").text)
                    definition = project([("area", [node("array", lesson=course(practice_pending=True))])])
                    definition.regions[0].nodes[0].lesson.pages[0].introduction = "教师刚刚更新讲解。"
                    self.assertTrue(self.store.update_definition(pid, row["definition"], definition))
                finally:
                    release.set()
                for _ in range(100):
                    job = client.get(base).json()
                    if job["state"] == "failed":
                        break
                    Event().wait(.01)
                self.assertIn("讲解已更新", job["error"])
                self.assertEqual(build.call_count, 1)


class ReadingQueue(IsolatedAsyncioTestCase):
    async def test_reading_job_uses_next_background_slot_and_leaves_foreground_free(self):
        release = asyncio.Event()
        async def work(project_id, node_id):
            if node_id == "first":
                await release.wait()
        queue = LessonQueue(work)
        try:
            queue.enqueue([("p", "first"), ("p", "next")])
            queue.enqueue([("p", "quiz")], reading=True)
            urgent = queue.request(("p", "urgent"), retry=False)
            await asyncio.wait_for(urgent.done.wait(), 2)
            self.assertEqual(queue.jobs["p", "quiz"].state, "queued")
            release.set()
            await queue.jobs["p", "first"].done.wait()
            self.assertNotEqual(queue.jobs["p", "quiz"].state, "queued")
        finally:
            await queue.close()
