"""UI-9.3D.1 offline regressions. All model transports are replaced."""
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import httpx

from backend.knowterra import model
from backend.knowterra.lesson_generation import _lesson_content_fingerprint
from backend.knowterra.lesson_quality import validate_quiz_verdicts
from backend.knowterra.schema import Quiz
from scripts.audit_maas_paths import observe_api, observe_cache, observe_validation
from test_pedagogy_and_exploration import SETTING, node, material


class AcceptancePaths(TestCase):
    def test_priority_model_and_incomplete_lesson(self):
        with TemporaryDirectory() as folder:
            result = observe_api(replace(SETTING, database=Path(folder) / "test.db"))
        self.assertEqual(result["partial_counts"]["partial"], 1)
        self.assertEqual(result["partial_counts"]["ready"], 0)
        self.assertEqual(result["partial_publish"][0], 409)
        self.assertEqual(result["after_import"]["counts"]["ready"], 3)
        self.assertEqual(result["after_import"]["writes"], [(n, "map-selection") for n in "abc"])
        self.assertEqual(result["after_import"], result["after_reopen_request"])
        self.assertEqual(result["unwritten_project"]["writes"][-2:], [("x", "mock"), ("y", "mock")])

    def test_cache_before_preview_and_dependencies(self):
        with TemporaryDirectory() as folder:
            cfg = replace(SETTING, database=Path(folder) / "test.db")
            from backend.knowterra.store import Store
            Store(cfg.database).initialize()
            result = observe_cache(cfg)
        self.assertEqual(result["valid"], {"regenerated": False, "preview_conflicts": []})
        self.assertEqual(result["conflict"], {"regenerated": True, "preview_conflicts": []})

        def key(**kwargs):
            return _lesson_content_fingerprint(cfg, node("n"), [material()], separate_practice=True, **kwargs)[0]

        self.assertNotEqual(key(), key(neighbors={"b": "新的终点"}))
        self.assertNotEqual(key(), key(neighbor_claims={"b": "新的结论"}))

    def test_symbol_and_unit_aware_choices(self):
        verdicts = [{"correct": i == 2, "basis": "根据给定结果逐项核对。"} for i in range(3)]

        def check(a, b):
            q = Quiz(question="求结果", options=[a, b, "0"], answer_index=2, explanation="计算得零。")
            validate_quiz_verdicts(q, verdicts)

        for pair in [("-3", "3"), ("(1,2)", "(2,1)"), ("[1,2]", "(1,2]"), ("1m", "1mm"),
                     ("1m", "1M"), ("2%", "2"), ("x²", "x2"), ("1/2", "2/1")]:
            check(*pair)
        for pair in [("3", "３"), ("1.00", "1"), ("−1", "-1"), ("序号是 3", "位于３号格")]:
            with self.assertRaisesRegex(ValueError, "重复或等价"):
                check(*pair)

    def test_unverified_answer_and_truncated_output(self):
        result = observe_validation(SETTING)
        self.assertTrue(result["tutor_saw_tail"])
        self.assertFalse(result["tutor_invalid_source"]["retained_claim"])
        self.assertEqual(result["json_length"], "rejected")
        with patch.object(model, "complete", return_value='{"text":"明确答案","citations":[1]}'):
            answer = model.tutor_answer(SETTING, "课", None, [material()], "依据", [])
            self.assertEqual(answer.text, "明确答案")
            self.assertEqual(answer.citations[0].page, 1)

    def test_request_limit_shared_across_models_counts_failures(self):
        cfg = replace(SETTING, fast_model="fast", budget=model.RequestBudget(2))
        response = {"choices": [{"finish_reason": "stop", "message": {"content": "完整"}}]}
        with patch.object(httpx.HTTPTransport, "handle_request", side_effect=[
            httpx.Response(429), httpx.Response(200, json=response)
        ]) as send:
            with self.assertRaises(model.ModelError):
                model.complete(cfg, [])
            self.assertEqual(model.complete(model.route_settings(cfg, "fast"), []), "完整")
            with self.assertRaisesRegex(model.ModelError, "上限"):
                model.complete(cfg, [])
        self.assertEqual(send.call_count, 2)

    def test_compare_explicit_populations(self):
        from backend.knowterra.lesson_checks import inspect_page
        from backend.knowterra.schema import LessonPage

        def issues(amount, claim):
            page = LessonPage(id="pair", title="比较树", kind="counter", introduction=(
                "两棵树高度都是 3（层 0 到层 2）。"
                "树甲：层 0、层 1 全满，层 2 只有最右边的位置有结点。"
                f"树乙：层 0、层 1 全满，层 2 只有最左边的{amount}个位置有结点。"
                f"两棵树的结点数{claim}。"))
            return [i.reason for i in inspect_page(page, {}) if i.rule == "媒体冲突"]

        self.assertIn("5个结点", issues("两", "相同")[0])
        self.assertFalse(issues("一", "相同"))
        self.assertFalse(issues("两", "不同"))

    def test_preorder_solver_skips_no_right_child_and_declines_ambiguity(self):
        from backend.knowterra.lesson_practice import explicit_preorder
        from backend.knowterra.lesson_quality import validate_quiz_verdicts
        q = Quiz(question="在一棵目录树中，t是根结点；t的左孩子是p、右孩子是r；p的右孩子是q；"
                          "其余为空。按先序遍历，第3个被访问的结点是哪个？",
                 options=["p", "r", "q"], answer_index=2, explanation="依次访问 t、p、q、r。")
        verdict = explicit_preorder(q)
        validate_quiz_verdicts(q, verdict)
        with self.assertRaisesRegex(ValueError, "不一致"):
            validate_quiz_verdicts(q.model_copy(update={"answer_index": 1}), verdict)
        for change in ["先序", "其余为空。", "右孩子是q"]:
            self.assertIsNone(explicit_preorder(q.model_copy(update={"question": q.question.replace(change, "")})))

    def test_chapter_only_patches_missing_source_and_rechecks_ownership(self):
        import json
        from test_semantic_outline import node as topic, draft
        from backend.knowterra.schema import SourcePage
        mat = replace(material(), pages=[SourcePage(number=i, text=f"窗口控制与流量第{i}步") for i in (1, 2)])
        unit = model.teaching_units(model._build_material_source_index([mat])[0])[0]
        initial = draft(topic("w", "窗口控制", [1]))
        for source in (2, 1, 99):
            correction = {"links": [{"id": "w", "source_pages": [source]}]}
            with patch.object(model, "complete", side_effect=[json.dumps(initial), json.dumps(correction)]) as request:
                def generate():
                    return model._request_outline(model.Settings(), [], unit.pages, unit=unit, per_file=True)
                if source == 2:
                    result = generate()
                    self.assertEqual(result._nodes_by_id()["w"].source_pages, [1, 2])
                else:
                    with self.assertRaises(model.ModelError):
                        generate()
                self.assertNotIn("第1步", request.call_args.args[1][-1]["content"])
                self.assertIn("第2步", request.call_args.args[1][-1]["content"])

    def test_chapter_reuse_rebinds_sources_and_rejects_ambiguous_summary(self):
        from backend.knowterra.schema import SourcePage
        from test_semantic_outline import draft, node as topic
        from unittest.mock import Mock
        import json

        first, second = "5.1 Arrays", "5.2 Lists"
        page = SourcePage(number=1, text=f"Chapter 5. Data types\n{first}\n{second}")
        parent = topic("c", "数据类型", [1], level="chapter")
        parent["headings"] = [first, second]
        raw = draft(parent, topic("a", "数组", [1], parent="c", heading=first),
                    topic("b", "链表", [1], parent="c", heading=second))
        cfg = replace(SETTING, chapters=model.ChapterCache())
        provider = Mock(return_value=json.dumps(raw))

        def generate(mid, prompt):
            m = replace(material(), id=mid, pages=[page])
            unit = model.teaching_units(model._build_material_source_index([m])[0])[0]
            with patch.object(model, "complete", provider):
                return model._request_outline(cfg, [{"role": "user", "content": prompt}], unit.pages,
                                              unit=unit, per_file=True)

        self.assertFalse(generate("x", "same")._nodes_by_id()["c"].outline_headings)
        self.assertEqual(generate("y", "same")._nodes_by_id()["a"].source_refs[0].material_id, "y")
        self.assertEqual(provider.call_count, 1)
        raw["regions"][0]["nodes"] = raw["regions"][0]["nodes"][:-1]
        provider.return_value = json.dumps(raw)
        with self.assertRaises(model.ModelError):
            generate("z", "new")
