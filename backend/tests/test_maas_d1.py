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
