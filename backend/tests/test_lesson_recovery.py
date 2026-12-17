import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.tests.content_fixtures import CLOSE_BLOCKS, DEMO_INTRO, EXAMPLE_TEXT, FORMAL_BLOCKS, FORMAL_INTRO, HOOK, question_variants
from backend.knowterra import lesson_generation as generation, quality
from backend.knowterra.main import create_app
from backend.knowterra.model import ModelError, Settings, StreamDeadlineError
from backend.knowterra.schema import Lesson, LessonPage, LessonQuality, Node, ProjectDefinition, SourcePage
from backend.knowterra.store import MaterialRecord, Store
from scripts.generation_report import generation_report


def text(title, body="看清当前的位置。"):
    return {"type": "text", "title": title, "text": body}


FORMULA = {"type": "formula", "title": "算式", "latex": "2i", "text": "序号的计算。"}
STEPS = {"type": "steps", "title": "跟着编号走", "steps": [
    {"title": "找到位置", "text": "定位结点 B。"},
    {"title": "找孩子", "text": "读取 B 的左引用。"},
]}
PREDICTION = {"type": "prediction", "title": "预测", "question": "会走向哪边？",
              "options": ["左", "右"], "answer_index": 0, "explanation": "私有预测解析"}
REF = {"material_id": "course", "page": 6}
QUIZ = {"question": "编号 2 的左孩子是哪个编号？", "options": ["3", "4", "5"], "answer_index": 1,
        "explanation": "私有练习解析", "review_page": "demo-3",
        "feedback": ["先定位当前编号", "左孩子的编号等于两倍。", "这是右孩子"]}
CLAIMS = {
    "hook": "看不到箭头时找孩子会卡住。",
    "formal": "每个位置都对应一个结点编号。",
    "demo": "从 B 出发能顺着左侧找到 C。",
    "close": "你能自己核对算出的目标位置。",
}
OPTIONS = [{"correct": True, "basis": "也是符合题意的结果。"},
           {"correct": True, "basis": "目标位置。"}, {"correct": False, "basis": "这是右孩子。"}]


class LessonRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.node = Node(id="positions", title="树的位置关系", summary="用下标找到孩子。", source_refs=[REF])
        self.materials = [MaterialRecord("course", "树.pdf", "pdf", [SourcePage(number=6, text="结点按层编号。")])]
        self.settings = Settings(url="http://mock.invalid/v1", model="mock", scripted_lessons=True)
        self.script = {"claim": "先定位，再判断位置是否有效。", "prereq": [], "exit_hook": "用另一个输入验证。",
                       "beats": [
                           {"action": action, "purpose": action, "source_refs": [REF],
                            "fact_ids": [] if action in {"hook", "close"} else ["index"]}
                           for action in CLAIMS
                       ]}

    def generate(self, fault, *, script_replies=None):
        def complete(_settings, messages):
            prompt = messages[0]["content"]
            if prompt == generation.EXTRACTION:
                return json.dumps({"facts": [{"id": "index", "kind": "concept",
                                  "detail": "结点按层编号。", "source": REF, "text_lines": [1]}]})
            if prompt in (generation._QUIZ_AUDIT, generation._PRACTICE_AUDIT):
                verdicts = OPTIONS if fault == "two-correct" else [{**v, "correct": index == 1} for index, v in enumerate(OPTIONS)]
                body = json.loads(messages[1]["content"]).get("本页讲解")
                return json.dumps({"verdicts": verdicts, **(dict(skill="基础运算", in_scope=True, evidence=body[:20]) if body else {})})
            if not prompt.startswith(generation._PAGE_FORMAT):
                return json.dumps({"practice": [question_variants(QUIZ)]} if "2 组" in prompt else QUIZ)
            action = json.loads(messages[1]["content"])["本拍目标"]
            draft = {"title": "跟着这棵树", "introduction": HOOK if action == "hook" else "看三格位置。",
                     "claim": CLAIMS[action], "blocks": [], "fact_ids": [] if action in {"hook", "close"} else ["index"]}
            if action == "formal":
                draft.update(introduction=FORMAL_INTRO, blocks=list(FORMAL_BLOCKS))
                if fault == "duplicate-formula":
                    draft["blocks"] += [FORMULA, {**FORMULA, "title": "另一个算式"}]
            if action == "demo" and fault == "stream-deadline":
                raise StreamDeadlineError()
            if action == "demo":
                draft.update(introduction=DEMO_INTRO + "然后专门核对左孩子的编号。", blocks=[text("例子定位", EXAMPLE_TEXT), STEPS, PREDICTION])
                if fault == "missing-prediction":
                    draft["blocks"].pop()
            if action == "close":
                draft.update(introduction="现在把这趟路线收到一条规则里。", blocks=list(CLOSE_BLOCKS))
                if fault == "thin-close":
                    draft["blocks"].pop()
                    draft["introduction"] = HOOK
            if action in {"hook", "close"} and fault == f"{action}-invalid-type":
                draft["blocks"] = [{"type": "unknown", "title": "invalid"}]
            if action == "hook" and fault == "question-claim":
                draft["claim"] = "父子从哪里找？"
            return json.dumps(draft)

        with (patch.object(generation, "complete", side_effect=complete),
              patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(self.script),
                    side_effect=script_replies)):
            return generation.generate_lesson(self.settings, "course", self.node, self.materials, {})

    def test_editorial_findings_are_persisted_without_retries(self):
        for fault, page_id, advice in (
            ("missing-prediction", "demo-3", "可点击的预测"),
            ("duplicate-formula", "formal-2", "公式指纹"),
            ("thin-close", "close-4", "分别组织"),
            ("question-claim", "hook-1", "宜为陈述句"),
        ):
            with self.subTest(fault=fault):
                lesson = self.generate(fault)
                self.assertEqual(lesson.status.value, "ready")
                self.assertEqual(lesson.generation_stats.page_retries, 0)
                self.assertTrue(any(advice in flag for page in lesson.pages if page.id == page_id
                                    for flag in page.review_flags))

    def test_ambiguous_practice_keeps_a_partial_lesson(self):
        lesson = self.generate("two-correct")
        self.assertEqual(lesson.status.value, "partial")
        self.assertIn("练习：练习唯一解或反馈", lesson.generation_stats.blocked_reasons)
        self.assertFalse(lesson.practice)

    def test_failed_hook_keeps_a_grounded_observation_in_partial_lesson(self):
        lesson = self.generate("hook-invalid-type")
        hook = lesson.pages[0]
        self.assertEqual(lesson.status.value, "partial")
        self.assertTrue(hook.placeholder)
        self.assertIn("第 6 页", hook.blocks[0].question)
        self.assertEqual(hook.blocks[0].options[0], "结点按层编号。")
        self.assertEqual(len(hook.blocks[0].options), 2)

    def test_legal_model_outputs_have_no_degraded_pages(self):
        lesson = self.generate(None)
        self.assertEqual(lesson.status.value, "ready")
        self.assertEqual(lesson.generation_stats.script_attempts, 1)
        self.assertEqual(lesson.generation_stats.page_retries, 0)
        self.assertEqual(lesson.generation_stats.assembly_retries, 0)
        self.assertEqual(lesson.generation_stats.degraded_pages, 0)
        self.assertTrue(lesson.practice)

    def test_script_retry_reaches_a_ready_lesson_without_counting_as_page_retry(self):
        lesson = self.generate(None, script_replies=["无效脚本", json.dumps(self.script)])
        self.assertEqual(lesson.status.value, "ready")
        self.assertEqual(lesson.generation_stats.script_attempts, 2)
        self.assertEqual(lesson.generation_stats.page_retries, 0)
        self.assertEqual(lesson.generation_stats.assembly_retries, 0)
        self.assertEqual(lesson.generation_stats.blocked_reasons, {"脚本：微课脚本结构": 1})

    def test_unavailable_model_with_readable_sources_retains_a_source_review_page(self):
        with patch.object(generation, "complete", side_effect=ModelError("请求超时", 504)):
            lesson = generation.generate_lesson(self.settings, "course", self.node, self.materials, {})
        self.assertEqual(lesson.status.value, "partial")
        self.assertGreaterEqual(len(lesson.pages), 2)
        self.assertEqual(lesson.generation_stats.degraded_pages, 1)
        self.assertEqual(lesson.generation_stats.partial_lessons, 1)
        self.assertEqual([page.kind for page in lesson.pages if not page.placeholder], ["formal"])
        self.assertTrue(all((page.blocks or page.kind == "hook") and page.sources for page in lesson.pages))
        Node.model_validate({**self.node.model_dump(), "lesson": lesson})

    def test_stream_deadline_in_evidence_keeps_source_and_is_not_cached(self):
        with patch.object(generation, "complete", side_effect=StreamDeadlineError()):
            lesson = generation.generate_lesson(self.settings, "course", self.node, self.materials, {})
        self.assertEqual(lesson.status.value, "partial")
        self.assertIn("脚本：证据流式读取超时", lesson.generation_stats.blocked_reasons)
        self.assertTrue(any(not page.placeholder and page.sources for page in lesson.pages))
        self.assertTrue(any("结点按层编号。" in getattr(block, "text", "")
                            for page in lesson.pages for block in page.blocks))

    def test_stream_deadline_on_one_page_preserves_the_other_pages(self):
        baseline = self.generate(None)
        lesson = self.generate("stream-deadline")
        self.assertEqual(lesson.status.value, "partial")
        self.assertIn("写页：本页流式读取超时", lesson.generation_stats.blocked_reasons)
        self.assertEqual([page.id for page in lesson.pages if page.placeholder], ["demo-3"])
        self.assertEqual([page for page in lesson.pages if page.id != "demo-3"],
                         [page for page in baseline.pages if page.id != "demo-3"])

    def test_no_material_keeps_the_full_placeholder(self):
        lesson = generation.generate_lesson(self.settings, "course", self.node, [], {})
        self.assertTrue(all(page.placeholder for page in lesson.pages))
        self.assertEqual(lesson.generation_stats.degraded_pages, 0)

    def test_assembly_media_gaps_only_degrade_the_owning_page(self):
        claims = {**CLAIMS, "counter": "挪动空位会使真实位置改变。"}
        drafts = [
            LessonPage.model_validate({
                "id": f"{kind}-{number}", "kind": kind, "stage": generation.PAGE_STAGES[kind],
                "title": "用一组新输入核对", "introduction": intro, "claim": claims[kind],
                "blocks": blocks, "sources": [REF],
            })
            for number, (kind, intro, blocks) in enumerate([
                ("hook", HOOK, []),
                ("formal", FORMAL_INTRO, FORMAL_BLOCKS),
                ("demo", DEMO_INTRO, [text("例子输入", EXAMPLE_TEXT), STEPS, PREDICTION]),
                ("counter", DEMO_INTRO, [STEPS]),
                ("close", "现在把这趟路线收到一条规则里。", CLOSE_BLOCKS),
            ], 1)
        ]
        node = self.node.model_copy(update={"id": "traversal-leaves"})
        for kind in ("code", "figure"):
            with self.subTest(missing=kind):
                plan = generation.EvidencePlan.model_validate({"facts": [{
                    "id": "fact-2", "kind": kind, "source": REF, "detail": "沿子树核对。", "excerpt": "结点按层编号。",
                }]})
                beats = [{"action": draft.kind, "purpose": draft.kind, "source_refs": [REF],
                          "fact_ids": ["fact-2"] if draft.kind == "demo" else []} for draft in drafts]
                script = generation.LessonScript.model_validate({**self.script, "beats": beats})
                stats = generation.GenerationStats()
                with (
                    patch.object(generation, "generate_script", return_value=script),
                    patch.object(generation, "generate_page", side_effect=[page.model_copy(deep=True) for page in drafts]),
                ):
                    lesson = generation._generate_scripted_lesson(
                        self.settings, node, self.materials, {}, plan, [], {("course", 6): "结点按层编号。"}, {},
                        stats=stats, separate_practice=False,
                    )
                self.assertEqual(lesson.status.value, "partial")
                self.assertEqual([p.id for p in lesson.pages], [p.id for p in drafts])
                self.assertEqual([p.id for p in lesson.pages if p.degraded], ["demo-3"])
                self.assertFalse(any(p.placeholder for p in lesson.pages))
                self.assertIn("fact-2", lesson.pages[2].review_flags[0])
                self.assertEqual([p for p in lesson.pages if p.id != "demo-3"], [p for p in drafts if p.id != "demo-3"])

    def test_scripted_assembly_keeps_extra_beats_and_still_flags_empty_blocks(self):
        valid = self.generate(None)
        too_many = valid.model_dump()
        first = too_many["pages"][1]
        second = too_many["pages"][2]
        too_many["pages"].insert(2, {**first, "id": "formal-other"})
        too_many["pages"].insert(4, {**second, "id": "demo-other"})
        too_many["pages"].insert(1, {**first, "kind": "intuition", "id": "intuition-extra"})
        loaded = Node.model_validate({**self.node.model_dump(), "lesson": too_many})
        self.assertEqual(loaded.lesson.model_dump(), too_many)
        empty = valid.pages[1].model_copy(update={"blocks": []})
        self.assertIn("至少保留一个", " ".join(generation.validate_page_quality(empty, [], valid.goal, None)))

    def test_evidence_cache_survives_job_completion_and_hits_on_second_generation(self):
        ready = self.generate(None)
        with tempfile.TemporaryDirectory() as directory:
            store = Store(Path(directory) / "cache.sqlite3")
            store.initialize()
            project_id = store.create_project(ProjectDefinition.model_validate_json(
                store.get_project("tree-representation")["definition"]
            ), [])
            response = json.dumps({"facts": [{"id": "p", "detail": "结点按层编号。", "source": REF, "text_lines": [1]}]})
            with (
                patch.object(generation, "complete", return_value=response) as provider,
                patch.object(generation, "_generate_scripted_lesson", return_value=ready),
                self.assertLogs("backend.knowterra.lesson_generation", level="INFO") as log,
            ):
                generation.generate_lesson(self.settings, project_id, self.node, self.materials, {}, evidence_store=store)
                store.complete_lesson_job(project_id, self.node.id)
                generation.generate_lesson(self.settings, project_id, self.node, self.materials, {}, evidence_store=store)
            provider.assert_called_once()
            cache = [message.split("signature=")[-1] for message in log.output if "lesson_evidence" in message]
            self.assertEqual(len(cache), 3)
            self.assertEqual(len(set(cache)), 1)

    def test_same_answer_type_remains_advisory_after_independent_validation(self):
        lesson = self.generate(None).model_copy(update={"practice": []})
        quiz = {**QUIZ, "options": ["3", "4", "5"]}
        second = {**quiz, "question": "编号 5 的左孩子编号是多少？", "options": ["9", "10", "11"]}
        script = generation.LessonScript.model_validate(self.script)
        stats = generation.GenerationStats()

        def response(_settings, messages):
            if messages[0]["content"] == generation._PRACTICE_AUDIT:
                return json.dumps({"skill": "基础运算", "in_scope": True,
                                   "evidence": json.loads(messages[1]["content"])["本页讲解"][:20], "verdicts": [
                    {"correct": False, "basis": "不等于两倍。"},
                    {"correct": True, "basis": "等于结点编号的两倍。"},
                    {"correct": False, "basis": "这是右孩子。"},
                ]})
            return json.dumps({"practice": [[quiz, second]]})

        with patch.object(generation, "complete", side_effect=response) as provider:
            result = generation._generate_scripted_practice(self.settings, script, lesson, stats)
        self.assertEqual(provider.call_count, 3)
        self.assertEqual(len(result.practice[0]), 2)
        self.assertTrue(any("正确答案的取值类型少于两种" in flag for flag in result.review_flags))
        self.assertNotIn("练习：练习组装", stats.blocked_reasons)
        self.assertEqual(result.status.value, "ready")

    def test_score_is_strict_and_does_not_include_answer_fields(self):
        lesson = self.generate(None)
        main_quote = {"page_id": "demo-3", "quote": lesson.pages[2].claim}
        hook_quote = {"page_id": "hook-1", "quote": lesson.pages[0].introduction}
        evidence = {key: [main_quote] for key in quality.RUBRIC}
        evidence["restate"] = [hook_quote, main_quote]
        result = {"restate": 3, "exemplify": 3, "distinguish": 3, "predict": 3, "transfer": 3,
                  "weak_pages": ["demo-3"], "reason": "少了一个不同条件的演示。", "evidence": evidence}
        with patch.object(quality, "complete", return_value=json.dumps(result)) as provider:
            score = quality.score_lesson(self.settings, lesson)
            self.assertEqual(score.total, 15)
        self.assertTrue(quality.has_current_score(lesson.model_copy(update={"quality": score})))
        self.assertFalse(quality.has_current_score(lesson.model_copy(update={
            "quality": score.model_copy(update={"evidence": {}}),
        })))
        payload = provider.call_args.args[1][1]["content"]
        for answer in ("answer_index", "私有预测解析", "私有练习解析", "先定位当前编号"):
            self.assertNotIn(answer, payload)
        bad = {**evidence, "restate": [main_quote],
               "predict": [{"page_id": "demo-3", "quote": "这段内容根本不在原课里。"}]}
        with patch.object(quality, "complete", return_value=json.dumps({**result, "evidence": bad})):
            rating = quality.score_lesson(self.settings, lesson)
            self.assertIsNone(rating.restate)
            self.assertIsNone(rating.predict)
            self.assertIsNone(rating.total)
            self.assertEqual(rating.transfer, 3)
        with patch.object(quality, "complete", return_value=json.dumps({**result, "transfer": 9})):
            with self.assertRaises(ModelError):
                quality.score_lesson(self.settings, lesson)

    def test_rewrite_preserves_long_claim_and_conditions(self):
        original = self.generate(None)
        claim = ("在一棵从一开始按层序连续编号的完全二叉树中，只要目标结点不是根结点，"
                 "就能把它的编号除以二并向下取整找到双亲，换成从零开始的编号时，"
                 "即使树的形状完全相同，也必须先换算编号才能沿用这个判断。")
        self.assertGreater(len(claim), 80)
        payload = {"title": "换个编号再找双亲", "introduction": "先确认根的编号。",
                   "claim": claim, "block_texts": {}}
        with patch.object(quality, "complete", return_value=json.dumps(payload)) as complete:
            revised = quality.regenerate_page(self.settings, original, "close-4")
        self.assertNotIn("绝对上限 80 字", complete.call_args.args[1][0]["content"])
        self.assertEqual(revised.pages[-1].claim, claim)

    def test_single_page_rewrite_is_atomic_and_exact_for_other_pages(self):
        original = self.generate(None)
        before = original.model_dump_json()
        payload = {"title": "把位置用到另一棵树", "introduction": "拿另一组编号自己验证。",
                   "claim": "改变编号顺序会改变位置关系。", "block_texts": {}}
        with patch.object(quality, "complete", return_value=json.dumps(payload)):
            result = quality.regenerate_page(self.settings, original, "close-4", node=self.node, materials=self.materials)
        self.assertEqual(original.model_dump_json(), before)
        self.assertEqual([p.model_dump_json() for p in original.pages[:-1]],
                         [p.model_dump_json() for p in result.pages[:-1]])
        self.assertNotEqual(result.pages[-1].model_dump_json(), original.pages[-1].model_dump_json())
        with (
            patch.object(quality, "complete", return_value=json.dumps({
                **payload, "introduction": "参照课件第 3 页，用 i <= n 核对编号。",
            })),
            self.assertLogs("backend.knowterra.quality", level="WARNING") as log,
        ):
            with_advisories = quality.regenerate_page(
                self.settings, original, "close-4", node=self.node, materials=self.materials,
            )
        for rule in ("R5", "R6"):
            self.assertTrue(any(flag.startswith(rule) for flag in with_advisories.pages[-1].review_flags))
            self.assertTrue(any(flag.startswith(f"close-4：{rule}") for flag in with_advisories.review_flags))
            self.assertTrue(any(f"close-4：{rule}" in message for message in log.output))
        with patch.object(quality, "complete", return_value=json.dumps({**payload, "claim": "怎么找？"})):
            rewritten = quality.regenerate_page(self.settings, original, "close-4")
        self.assertTrue(any("宜为陈述句" in flag for flag in rewritten.review_flags))
        self.assertEqual(original.model_dump_json(), before)

    def test_report_reads_saved_attempts_and_does_not_count_partials_as_success(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "data.sqlite3"
            store = Store(path)
            store.initialize()
            store.record_generation("course", "positions", self.generate(None))
            store.record_generation("course", "positions", self.generate("close-invalid-type"))
            report = generation_report(path)
        for expected in ("| final_ready_rate | 1 | 2 | 50.0% |", "positions | ready | 1 | 0 | 0 | 0 | 0 | 0",
                         "positions | partial | 1 | 0 | 2 | 0 | 0 | 1", "写页：讲解页结构 ×3"):
            self.assertIn(expected, report)


    def test_three_failed_script_attempts_return_a_grounded_lesson_for_any_level(self):
        evidence = {"facts": [{"id": "p", "kind": "concept", "detail": "结点按层编号。",
                              "source": REF, "text_lines": [1]}]}
        for level in ("leaf", "section"):
            with (
                self.subTest(level=level),
                patch.object(generation, "complete", return_value=json.dumps(evidence)) as page_provider,
                patch("backend.knowterra.lesson_script.complete", return_value="坏 JSON") as script_provider,
            ):
                node = self.node.model_copy(update={"level": level})
                lesson = generation.generate_lesson(self.settings, "course", node, self.materials, {})
                self.assertEqual(script_provider.call_count, 3)
                self.assertEqual(page_provider.call_count, 1)
                self.assertEqual(len(lesson.pages), 3 if level == "leaf" else 6)
                self.assertEqual([page.kind for page in lesson.pages if not page.placeholder], ["formal"])
                self.assertTrue(all((page.blocks or page.kind == "hook") and "由事实直接拼装" in page.review_flags for page in lesson.pages))
                self.assertTrue(any("结点按层编号。" in block.text for block in lesson.pages[1].blocks))
                self.assertEqual(len(lesson.pages[0].blocks[0].options), 2)
                self.assertEqual(lesson.generation_stats.script_attempts, 3)
                self.assertEqual(lesson.generation_stats.partial_lessons, 1)
                self.assertEqual(lesson.generation_stats.degraded_pages, 1)
                self.assertEqual(lesson.generation_stats.blocked_reasons["脚本：微课脚本结构"], 3)
                Node.model_validate({**node.model_dump(), "lesson": lesson})

    def test_score_provenance_is_assigned_by_application_and_comparisons_are_opt_in(self):
        lesson = self.generate(None)
        verdict = LessonQuality(restate=3, exemplify=3, distinguish=3, predict=3, transfer=3,
                                total=15, weak_pages=[], reason="给出三分。", source="legacy")
        with patch.object(quality, "complete", return_value=verdict.model_dump_json()) as provider:
            for source in ("builtin", "legacy"):
                with self.assertRaises(ModelError):
                    quality.score_lesson(self.settings, lesson.model_copy(update={"source": source}))
            provider.assert_not_called()
            result = quality.score_lesson(self.settings, lesson)
            self.assertEqual(result.source, "scripted")
            result = quality.score_lesson(self.settings, lesson.model_copy(update={"source": "builtin"}), comparison=True)
            self.assertEqual(result.source, "builtin")

    def test_builtin_course_has_provenance_in_persisted_data(self):
        with tempfile.TemporaryDirectory() as directory:
            store = Store(Path(directory) / "builtin.sqlite3")
            store.initialize()
            course = ProjectDefinition.model_validate_json(store.get_project("tree-representation")["definition"])
            lessons = [node.lesson for region in course.regions for node in region.nodes if node.lesson]
            self.assertTrue(lessons)
            self.assertEqual({lesson.source for lesson in lessons}, {"builtin"})

    def test_partial_lesson_is_persisted_and_retry_can_finish_it(self):
        partial = self.generate("close-invalid-type")
        ready = self.generate(None)
        rating = LessonQuality(restate=3, exemplify=3, distinguish=3, predict=3, transfer=3,
                               total=15, weak_pages=[], reason="形式明确。", source="scripted")
        with tempfile.TemporaryDirectory() as directory:
            database = Path(directory) / "course.sqlite3"
            store = Store(database)
            store.initialize()
            chapter = self.node.model_copy(update={"level": "chapter", "parent_id": "tree-domain"})
            domain = Node(id="tree-domain", level="domain", title="树结构", summary="树结构总览。", source_refs=[REF])
            child = Node(id="child-topic", parent_id=chapter.id, title="下标边界", summary="定位孩子。", source_refs=[REF])
            definition = ProjectDefinition.model_validate({
                "title": "树", "description": "树的位置与孩子。",
                "regions": [{"id": "r", "title": "树", "summary": "树的位置。", "nodes": [chapter, domain, child]}],
            })
            pid = store.create_project(definition, self.materials)
            settings = replace(self.settings, database=database)
            base = f"/api/projects/{pid}/nodes/{self.node.id}"
            with (patch("backend.knowterra.main.generate_lesson", side_effect=[partial, ready]) as provider,
                  patch("backend.knowterra.main.score_lesson", return_value=rating),
                  TestClient(create_app(settings)) as client):
                response = client.post(f"{base}/lesson")
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(client.get(f"{base}/lesson-job").json()["lesson_status"], "partial")
                lesson = response.json()["regions"][0]["nodes"][0]["lesson"]
                self.assertTrue(lesson["pages"][-1]["placeholder"])
                self.assertIn("部分内容待完善", lesson["pages"][-1]["introduction"])
                response = client.post(f"{base}/lesson")
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(client.get(f"{base}/lesson-job").json()["lesson_status"], "ready")
                self.assertEqual(provider.call_count, 2)
                self.assertEqual(provider.call_args.kwargs["hierarchy_context"],
                                 {"level": "chapter", "ancestors": ["树结构"], "direct_children": ["下标边界"]})
                self.assertEqual(client.get(f"{base}/lesson-quality").status_code, 200)
            self.assertIn("50.0%", generation_report(database))

    def _w1_repair(self, kind, page, *, node=None, excerpts=None, budget=None):
        node = node or self.node
        return generation.recover_page(
            [(page, "测试夹具触发写页失败")], kind=kind, budget=budget,
            node=node, refs=node.source_refs, excerpts=excerpts or ["结点按层编号。"], allowed_images=set(),
            prepare=LessonPage.model_validate,
            validate=lambda candidate: generation.validate_page_quality(candidate, [], self.script["claim"], None),
        )

    def _w1_page(self, kind, blocks, introduction="先依据图中的编号核对。"):
        return {"id": f"{kind}-1", "kind": kind, "title": "核对课件中的条件",
                "introduction": introduction, "sources": [REF], "claim": CLAIMS.get(kind, CLAIMS["formal"]),
                "blocks": blocks}

    def test_w1_strips_illegal_hook_block_and_preserves_text(self):
        question = {**PREDICTION, "question": "编号 2 等于两倍的 1 吗？"}
        draft = self._w1_page("hook", [text("核对位置", "编号从 1 开始。"), question, FORMULA], HOOK)
        result = self._w1_repair("hook", draft)
        self.assertTrue(result.degraded)
        self.assertFalse(result.placeholder)
        self.assertIn("L1", result.review_flags[0])
        self.assertEqual([block.type for block in result.blocks], ["text", "prediction"])
        self.assertEqual(result.blocks[0].text, "编号从 1 开始。")

    def test_w1_replenishes_short_opening_and_revalidates(self):
        question = {**PREDICTION, "question": "编号 2 能否用于核对位置？"}
        draft = self._w1_page("hook", [question], "对照纸上的编号。")
        result = self._w1_repair("hook", draft)
        self.assertGreaterEqual(len("".join(result.introduction.split())), 80)
        self.assertTrue(result.blocks)
        self.assertTrue(result.degraded)
        self.assertFalse(result.placeholder)
        self.assertIn("L2", result.review_flags[0])

    def test_w1_replaces_vague_question_with_grounded_leaf_scenario(self):
        node = self.node.model_copy(update={"id": "traversal-leaves"})
        draft = self._w1_page("hook", [{**PREDICTION, "question": "B 会不会被打印？"}], HOOK)
        result = self._w1_repair("hook", draft, node=node, excerpts=["输出叶结点：左右子树必须同时为空。"])
        question = result.blocks[0]
        self.assertIn("右孩子是 C", question.question)
        self.assertEqual(question.options[question.answer_index], "不会")
        self.assertTrue(result.degraded)
        self.assertFalse(result.placeholder)

    def test_w25_recovery_does_not_delete_repeated_source_text_to_fit_budget(self):
        statement = "位置编号从一开始，按从上到下、从左到右的顺序决定。"
        draft = self._w1_page("formal", [text("编号顺序", statement * 30)])
        repaired = self._w1_repair("formal", draft, budget=500)
        self.assertEqual("".join(block.text for block in repaired.blocks), statement * 30)
        self.assertIn("滚动阅读", " ".join(repaired.review_flags))
        result = self._w1_repair("formal", draft, budget=1000)
        self.assertEqual("".join(block.text for block in result.blocks), statement * 30)

    def test_w1_three_unusable_attempts_keep_hook_and_formal_nonempty(self):
        from backend.knowterra.lesson_script import Beat
        for kind in ("hook", "formal"):
            beat = Beat(action=kind, purpose="对照原文复习。", source_refs=[REF])
            with self.subTest(kind=kind), patch.object(generation, "complete", return_value="[]") as provider:
                result = generation.generate_page(
                    self.settings, self.node, generation.LessonScript.model_validate(self.script), beat, None,
                    number=1, sources=[], facts=[], snippets={("course", 6): "结点按层编号。"},
                    images={}, neighbors={}, prior=[], review_flags=[], stats=generation.GenerationStats(),
                )
                self.assertEqual(provider.call_count, 3)
                self.assertTrue(result.placeholder and result.degraded)
                self.assertTrue(result.blocks)
                self.assertIn("第 6 页", result.introduction)
                self.assertTrue(any("W1 L3" in flag for flag in result.review_flags))
                self.assertEqual(result.blocks[0].type, "prediction" if kind == "hook" else "text")
                if kind == "hook":
                    self.assertIn("第 6 页", result.blocks[0].question)
                    self.assertEqual(len(result.blocks[0].options), 2)

    def test_w1_historical_child_sibling_snapshots_still_validate(self):
        paths = [Path(".data/ab") / name / "child_sibling-lesson.json"
                 for name in ("r12/retry-child", "r13/run2")]
        if any(not path.exists() for path in paths):
            self.skipTest("本地 r12/r13 验收快照未随仓库分发")
        for path in paths:
            original = Lesson.model_validate_json(path.read_text(encoding="utf-8"))
            for index, page in enumerate(original.pages):
                with self.subTest(snapshot=path, page=page.id):
                    generation.validate_page_quality(page, original.pages[:index], original.goal, None)

    def test_w26_long_steps_are_split_into_balanced_blocks(self):
        from backend.knowterra.lesson_recovery import split_steps_blocks

        for count, expected in ((9, [5, 4]), (16, [8, 8]), (17, [6, 6, 5]), (57, [8] + [7] * 7)):
            flags = []
            steps = [{"title": f"第 {i} 步", "text": "核对课件原图。"} for i in range(count)]
            blocks = split_steps_blocks([{"type": "steps", "title": "跟做", "steps": steps}], flags)
            with self.subTest(count=count):
                self.assertEqual([len(block["steps"]) for block in blocks], expected)
                self.assertEqual([s for block in blocks for s in block["steps"]], steps)
                self.assertTrue(blocks[-1]["title"].endswith("（续）") if len(blocks) > 1 else True)
                self.assertEqual(flags, ["写页：步骤块已拆分"])

    def test_no_split_destination_keeps_oversize_close_screen_with_flag(self):
        from backend.knowterra.lesson_quality import page_body_size
        from backend.knowterra.lesson_script import Beat

        statement = "收束时把两个指针关系合起来看，并不需要逐字重复主张。" * 12
        raw = {"title": "这节怎么收", "introduction": "回看本页结论。", "fact_ids": [],
               "claim": "同层结点按从左到右的顺序相连。",
               "blocks": [{"type": "text", "title": "关系一", "text": statement},
                          {"type": "text", "title": "关系二", "text": statement}]}
        stats = generation.GenerationStats()
        beat = Beat(action="close", purpose="收束。", source_refs=[REF])
        with patch.object(generation, "complete", return_value=json.dumps(raw)) as provider:
            page = generation.generate_page(
                self.settings, self.node, generation.LessonScript.model_validate(self.script), beat, None,
                number=6, sources=[], facts=[], snippets={("course", 6): "结点按层编号。"},
                images={}, neighbors={}, prior=[], review_flags=[], stats=stats, split_pages=None,
            )
        self.assertEqual(provider.call_count, 1)
        self.assertFalse(page.placeholder)
        self.assertEqual(stats.oversized_pages, 1)
        self.assertEqual(stats.body_chars_before, None)
        self.assertIn("本节内容较长，可在本屏内滚动阅读。", page.review_flags)
        self.assertGreater(page_body_size(page), 220)


class ContinuationTests(unittest.TestCase):
    def test_split_does_not_cut_teaching_text_to_make_room_for_bridge(self):
        source = LessonPage(id="close-5", kind="close", title="总结", introduction="条件如下。",
                            blocks=[text("前", "甲" * 200), {"type": "steps", "title": "后续核对", "steps": [
                                {"title": "条件一", "text": "乙" * 160},
                                {"title": "条件二", "text": "丙" * 174},
                            ]}])
        # Keep both steps together even if the resulting screen needs to scroll.
        left, right = generation.split_page(source, 220)
        self.assertEqual(left.blocks + right.blocks, source.blocks)
        self.assertGreater(generation.page_body_size(right), 1.6 * 220)
        self.assertEqual(source.blocks[1].steps[0].text, "乙" * 160)

    def test_continuation_prefers_whole_phrase_or_generic_intro_over_a_truncated_word(self):
        from backend.knowterra.lesson_recovery import _continuation_intro

        complete_phrase = _continuation_intro("代码书写细节：核对原图中的左右孩子指针", 20)
        self.assertIn("「代码书写细节」", complete_phrase)
        generic = _continuation_intro("特别长而没有任何可分割标点的连续主题标题", 18)
        self.assertEqual(generic, "承接上一屏，继续看这里的要点。")
        self.assertTrue(15 <= len(complete_phrase) <= 20)
        self.assertTrue(15 <= len(generic) <= 18)
