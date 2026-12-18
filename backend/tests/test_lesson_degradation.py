"""Exercise the actual lesson orchestrator with faults injected at the model boundary."""

import json
import unittest
from unittest.mock import patch

from backend.knowterra import lesson_generation as generation, lesson_script
from backend.knowterra.model import Settings, StreamDeadlineError
from backend.knowterra.schema import Node, SourcePage
from backend.knowterra.store import MaterialRecord


class FullLessonFaultInjectionTests(unittest.TestCase):
    def run_fault(self, fail):
        ref = {"material_id": "ppt", "page": 3}
        node = Node(id="fault-injection", title="按层编号", summary="按层给树的结点编号。", source_refs=[ref])
        material = MaterialRecord("ppt", "课件.pdf", "pdf", [SourcePage(number=3, text="规则是从根结点开始按层编号。")])
        script = {"claim": "用层次确定编号。", "prereq": [], "exit_hook": "对照原图复习。", "beats": [
            {"action": kind, "purpose": "核对树的编号。", "source_refs": [ref],
             "fact_ids": ["fact-1"] if kind in {"formal", "demo"} else []}
            for kind in ("hook", "formal", "demo", "close")
        ]}
        calls = []

        def provider(_settings, messages):
            prompt = messages[0]["content"]
            if prompt.startswith(generation.EXTRACTION):
                calls.append("evidence")
                return json.dumps({"facts": [{"id": "fact-1", "detail": material.pages[0].text,
                                               "source": ref, "text_lines": [1]}]})
            self.assertTrue(prompt.startswith(generation._PAGE_FORMAT), "partial 微课不应调用练习模型")
            calls.append("page")
            if isinstance(fail, Exception):
                raise fail
            return fail

        with (patch.object(generation, "complete", side_effect=provider),
              patch.object(lesson_script, "complete", return_value=json.dumps(script)) as script_request):
            lesson = generation.generate_lesson(Settings(scripted_lessons=True), "stub", node, [material], {})
        script_request.assert_called_once()
        self.assertEqual(calls.count("page"), 4 if isinstance(fail, Exception) else 12)
        self.assertTrue(3 <= len(lesson.pages) <= 6)
        self.assertEqual(lesson.status.value, "partial")
        self.assertFalse(lesson.practice)
        for page in lesson.pages:
            self.assertTrue(page.blocks)
            self.assertTrue(all(block.text.strip() for block in page.blocks if block.type == "text"))
            self.assertTrue(any(flag.startswith("W1 L3") for flag in page.review_flags))
        self.assertEqual(len(lesson.pages[0].blocks[0].options), 2)

    def test_empty_array_returns_readable_partial(self):
        self.run_fault("[]")

    def test_invalid_json_returns_readable_partial(self):
        self.run_fault("{broken")

    def test_stream_deadline_returns_readable_partial(self):
        self.run_fault(StreamDeadlineError())

    def test_w2_missing_summary_does_not_break_last_resort_page(self):
        node = Node.model_construct(id="old", title="旧课件", summary="", source_refs=[])
        page = generation.placeholder_page("hook", 1, [], "缺少原文", node)
        self.assertTrue(page.placeholder and page.degraded)
        self.assertIn("旧课件", page.blocks[0].options[0])
        self.assertEqual(len(page.blocks[0].options), 2)

    def test_w2_review_page_reassigns_only_to_matching_content(self):
        draft = {"question": "完全二叉树如何编号？", "options": ["按层", "随机"], "answer_index": 0,
                 "explanation": "按层编号。", "feedback": ["按层定位。", "随机会改变位置。"], "review_page": "wrong"}
        pages = {"wrong": "兄弟表示需要两个指针。", "formal": "完全二叉树按从上到下编号。"}
        question = generation._read_practice_question(draft, pages)
        self.assertEqual(question.review_page, "formal")
        with self.assertRaisesRegex(ValueError, "三字实词"):
            generation._read_practice_question(draft, {"wrong": pages["wrong"]})
        with self.assertRaisesRegex(ValueError, "含正确项"):
            generation._read_practice_question({**draft, "feedback": [None, "随机会改变位置。"]}, pages)

    def test_w2_normalizes_auditable_code_and_prediction_without_guessing(self):
        raw = {"blocks": [
            {"type": "code", "source": "ppt:3", "source_lines": [1, 2]},
            {"type": "prediction", "prompt": "编号从几开始？", "options": ["1", "2"], "answer_index": 0},
            {"type": "steps", "steps": [{"title": str(i), "text": "核对"} for i in range(9)]},
        ]}
        fixed, flags = generation.normalize_failed_draft(raw)
        self.assertEqual(fixed["code"]["source"], {"material_id": "ppt", "page": 3})
        self.assertEqual(fixed["blocks"][0]["type"], "text")
        self.assertEqual(fixed["blocks"][1]["answer_index"], 0)
        self.assertEqual([block["type"] for block in fixed["blocks"][2:]], ["steps", "steps"])
        self.assertEqual([len(block["steps"]) for block in fixed["blocks"][2:]], [5, 4])
        self.assertTrue(fixed["blocks"][3]["title"].endswith("（续）"))
        self.assertIn("写页：步骤块已拆分", flags)
        fixed, flags = generation.normalize_failed_draft({"blocks": [
            {"type": "prediction", "question": "开始编号？", "options": ["1", "2"], "answer": "1"},
            {"type": "text", "title": "位置", "text": "从左到右按层编号。"},
        ]})
        self.assertEqual([block["type"] for block in fixed["blocks"]], ["text"])
        self.assertIn("写页：预测块缺答案下标", flags)

    def test_split_preserves_body_order_and_next_node_on_same_kind(self):
        from backend.knowterra.lesson_quality import claim_similarity, page_body_size, validate_page_quality
        from backend.knowterra.schema import Lesson, LessonPage
        original = LessonPage.model_validate({
            "id": "close-5", "kind": "close", "title": "结论", "introduction": "给定一棵树。",
            "claim": "记录两个关系。", "next_node_id": "next", "sources": [{"material_id": "ppt", "page": 3}],
            "blocks": [
                {"type": "text", "title": "第一部分", "text": "甲" * 210},
                {"type": "text", "title": "第二部分", "text": "乙" * 190},
            ],
        })
        first, second = generation.split_page(original, 220)
        self.assertEqual(first.blocks + second.blocks, original.blocks)
        self.assertEqual(first.introduction, original.introduction)
        self.assertIn("第二部分", second.introduction)
        self.assertTrue(15 <= len(second.introduction) <= 40)
        self.assertEqual(first.claim, original.claim)
        self.assertLess(claim_similarity(second.claim, first.claim), .75)
        self.assertIsNone(first.next_node_id)
        self.assertEqual(second.next_node_id, "next")
        self.assertEqual(first.sources, second.sources)
        self.assertFalse(first.degraded or second.degraded or first.placeholder or second.placeholder)
        self.assertLessEqual(page_body_size(first), 1.15 * 220)
        self.assertLessEqual(page_body_size(second), 1.6 * 220)
        self.assertLess(abs(sum(map(page_body_size, (first, second))) - page_body_size(original)) / page_body_size(original), .05)
        self.assertEqual(Lesson(pages=[first, second]).pages, [first, second])
        validate_page_quality(first, [], "总目标", None)
        validate_page_quality(second, [first], "总目标", None)

    def test_split_text_keeps_every_sentence_and_warns_for_unbreakable_long_sentence(self):
        from backend.knowterra.lesson_quality import body_chars, validate_page_quality
        from backend.knowterra.schema import LessonPage
        body = ("甲" * 124 + "。") + ("乙" * 120 + "；")
        original = LessonPage(id="formal", kind="formal", title="规则", introduction="读一遍规则。",
                              blocks=[{"type": "text", "title": "位置规则", "text": body}])
        self.assertIn("Q25", " ".join(validate_page_quality(original, [], "", None)))
        fitted = generation.split_text_blocks(original)
        self.assertEqual([block.title for block in fitted.blocks], ["位置规则", "位置规则"])
        self.assertEqual("".join(block.text for block in fitted.blocks), body)
        self.assertTrue(all(body_chars(block.text) <= 240 for block in fitted.blocks))
        validate_page_quality(fitted, [], "", None)

    def test_advisory_budget_even_above_three_times_target(self):
        from backend.knowterra.lesson_quality import validate_page_quality
        from backend.knowterra.schema import LessonPage
        blocks = [{"type": "text", "title": "结论", "text": "乙" * 95}]
        page = LessonPage(id="close", kind="close", title="规则", introduction="甲" * 150, blocks=blocks)
        self.assertTrue(any("Q05" in item for item in validate_page_quality(page, [], "", None)))
        long_page = page.model_copy(update={"introduction": "甲" * 700})
        self.assertIn("超过建议预算的三倍", " ".join(validate_page_quality(long_page, [], "", None)))

    def test_split_preserves_decimals_math_and_code(self):
        from backend.knowterra.schema import LessonPage
        for value in ("本次读数是 3.14 米，换算成厘米为 314 厘米。", "$x=3.14,y=2$。", "`a.b();` 调用方法。",
                      "先把树画出来。\n```tree\n A\n/ \\\nB C\n```"):
            body = "甲" * 228 + value + "接着核对单位。"
            original = LessonPage(id="demo", kind="demo", title="核对", introduction="看输入。",
                                  blocks=[{"type": "text", "title": "读数", "text": body}])
            fitted = generation.split_text_blocks(original)
            self.assertTrue(any(value in block.text for block in fitted.blocks))
            self.assertEqual("".join(b.text for b in fitted.blocks), body)

    def test_page_generation_splits_locally_and_moves_linked_original_code(self):
        code = "int search() { return 1; }"
        ref = {"material_id": "ppt", "page": 3}
        node = Node(id="positions", title="位置", summary="用编号定位。", source_refs=[ref])
        beat = lesson_script.Beat(action="demo", purpose="走一遍。", source_refs=[ref])
        script = lesson_script.LessonScript.model_construct(claim="学会定位。")
        raw = {
            "title": "操作实例", "introduction": "从一个编号开始。", "fact_ids": [],
            "code": {"source": ref, "text": code},
            "blocks": [
                *[{"type": "text", "title": f"实例 {i}", "text": "甲" * 230} for i in range(3)],
                {"type": "text", "title": "代码部分", "text": "对照原代码。" + "乙" * 220},
                {"type": "steps", "title": "逐行验证", "steps": [
                    {"title": "先定位", "text": "乙" * 120},
                    {"title": "再核对", "text": "丙" * 100},
                ]},
            ],
        }
        stats = generation.LessonGenerationStats()
        overflow = []
        with patch.object(generation, "complete", return_value=json.dumps(raw)) as provider:
            first = generation.generate_page(Settings(), node, script, beat, None, number=3,
                sources=[], facts=[], snippets={("ppt", 3): code}, images={}, neighbors={},
                prior=[], review_flags=[], stats=stats, split_pages=overflow)
        provider.assert_called_once()
        second, = overflow
        self.assertIsNone(first.code)
        self.assertEqual(second.code.text, code)
        self.assertEqual(stats.split_pages, 1)
        self.assertIn("代码部分", second.introduction)
        self.assertEqual(stats.body_chars_after - stats.body_chars_before, len(second.introduction))
        self.assertEqual(stats.page_retries, 0)

    def test_w2_6_page_cap_keeps_oversize_screen_instead_of_placeholder(self):
        from backend.knowterra.lesson_quality import page_body_size
        ref = {"material_id": "ppt", "page": 3}
        node = Node(id="max-pages", title="编号", summary="按层编号。", source_refs=[ref])
        beat = lesson_script.Beat(action="formal", purpose="编号说明。", source_refs=[ref])
        script = lesson_script.LessonScript.model_construct(claim="学习编号。")
        raw = {"title": "编号说明", "introduction": "核对课件。", "fact_ids": [],
               "blocks": [{"type": "text", "title": f"编号 {i}", "text": "甲" * 220} for i in range(4)]}
        stats = generation.LessonGenerationStats()
        with patch.object(generation, "complete", return_value=json.dumps(raw)) as provider:
            page = generation.generate_page(Settings(), node, script, beat, None, number=2,
                sources=[], facts=[], snippets={("ppt", 3): "按层编号。"}, images={}, neighbors={},
                prior=[], review_flags=[], stats=stats, split_pages=None)
        self.assertEqual(provider.call_count, 1)
        self.assertFalse(page.placeholder)
        self.assertEqual(stats.oversized_pages, 1)
        self.assertIn("本节内容较长，可在本屏内滚动阅读。", page.review_flags)
        self.assertGreater(page_body_size(page), 500)
