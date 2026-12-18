import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from backend.knowterra import lesson_generation as gen
from backend.knowterra.lesson_checks import inspect_page
from backend.knowterra.lesson_consistency import checked_hints, quiz_error, repair_drift
from backend.knowterra.lesson_practice import bind_solution
from backend.knowterra.lesson_quality import QuizVerdictError, validate_quiz_verdicts
from backend.knowterra.lesson_verification import checked_verdict, Verification
from backend.knowterra.schema import LessonPage, LessonQuestion, PredictionBlock


def page(text, **kw):
    return LessonPage(id="demo-3", title="独立核算", kind="demo", introduction=text, **kw)


def product():
    return LessonQuestion(question="已知 U=12，I=3，求 P=?", options=["36", "15"],
                          answer_index=0, explanation="代入原式，12×3=36。",
                          feedback=["按乘法计算。", "你把两个因子相加了。"], review_page="demo-3")


class ConsistencyTests(unittest.TestCase):
    def test_quantum_explicit_and_indirect_dependence(self):
        body = "氢原子分离变量后，m_l 一起进入 Θ 和 R 的方程。"
        self.assertTrue(inspect_page(page(body), {}))
        self.assertFalse(inspect_page(page("氢原子分离变量后，m_l² 出现在 Φ 和 Θ 方程，"
                                          "R 方程不含 m_l。允许的取值却受 l 约束。" * 40), {}))

    def test_previews_withhold_only_disputed_screen(self):
        stats = gen.LessonGenerationStats()
        checks = Verification(gen.Settings(), stats, [])
        p = page("氢原子球坐标下，若势能还依赖角度，乘积形式不再够用。")
        good = page("分离变量时，在乘积非零处相除，零点代回原方程。" * 30)
        with patch.object(checks, "_judge", side_effect=AssertionError):
            self.assertIsNone(checks.check(p, {}, [], "分离变量"))
            self.assertIsNotNone(checks.check(good, {}, [], "分离变量"))
        self.assertEqual(stats.withheld_pages, 1)

    def test_counterexample_review(self):
        def review(case, result):
            return checked_verdict(json.dumps(dict(decision="pass", basis=result, evidence="分离变量法",
                replacement=None, checks=[dict(case=case, result=result, supported=True)])), 1)
        with self.assertRaisesRegex(ValueError, "不足以"):
            review("分离变量时势能同时依赖 r 与 θ", "代入后 Θ 方程混入 r，无法分离。")
        self.assertEqual(review("分离变量取 U(r,θ)=V(r)+W(θ)/r²",
            "非零处相除，乘 r² 得 r²V(r)+W(θ)，分别归入两项。").decision, "pass")
        self.assertFalse(inspect_page(page("球坐标下具体取 U(r,θ)=r cosθ，乘 r² 后 r³cosθ 无法分组。" * 20), {}))

    def test_false_premise(self):
        q = product()
        q.question = "改成 U(r,θ) 后分离在哪一步失效？"
        self.assertIn("预设", quiz_error(q, []))
        q.question = "改成 U(r,θ) 后能否判断仍可分离？"
        self.assertIsNone(quiz_error(q, []))

    def test_seam_and_convergence(self):
        for bad in ["只要函数连续，就一定收敛。", "端点级数和一定是端点函数值。",
                    "跳跃接缝取 f(π+)+f(-π+) 的平均。", "左右极限分别为4和0，级数和为8。"]:
            with self.subTest(bad=bad):
                self.assertTrue(inspect_page(page("分段光滑函数的傅里叶级数。" + bad), {}))
        self.assertFalse(inspect_page(page("分段光滑周期延拓，跳跃接缝取 f(π-)+f(-π+) 的平均。"
                                          "左右极限分别为4和0，级数和为2。端点赋值为8。" * 30), {}))

    def test_new_notation_in_formula(self):
        block = dict(type="formula", title="核对依赖", latex="D=vt", text="右端不含 t。")
        self.assertTrue(inspect_page(page("等速。", blocks=[block]), {}))
        block["text"] = "右端含有 t。固定速度，再改变时间观察变化。" * 50
        self.assertFalse(inspect_page(page("等速。", blocks=[block]), {}))

    def test_blind_solver_right_key_wrong_basis(self):
        q = product()
        q.question = "氢原子分离变量后，m_l 出现在哪里？"
        rows = [dict(correct=True, basis="Φ 与 Θ 方程含 m_l²。"),
                dict(correct=False, basis="m_l仅来自方位角分离，不出现在Θ或R方程。")]
        with self.assertRaisesRegex(QuizVerdictError, "选项 2") as err:
            validate_quiz_verdicts(q, rows)
        self.assertEqual(err.exception.verdicts, rows)
        rows[1]["basis"] = "代回后 Θ 方程仍然出现 m_l²，R 方程不显含它。"
        validate_quiz_verdicts(q, rows)

    def test_assembly_and_bound_solution(self):
        q = product()
        quote = "功率公式 P=UI。"
        lesson = SimpleNamespace(pages=[page(quote)], practice=[[q]])
        rows = [dict(correct=True, basis="电压乘电流。"), dict(correct=False, basis="不能相加。")]
        q.explanation *= 50
        bind_solution(q, quote, quote, "基础运算", rows)
        gen._validate_practice(lesson)
        q.answer_index = 1
        for run in [lambda: bind_solution(q, quote, quote, "基础运算", rows), lambda: gen._validate_practice(lesson)]:
            with self.assertRaisesRegex(ValueError, "乘积式"):
                run()

    def test_wrong_feedback_and_cross_option(self):
        q = product()
        for text in ("该项正确。", "12×3=15。", "故选B。"):
            q.feedback[1] = text
            self.assertIsNotNone(quiz_error(q, []))
        q.feedback[1] = "误写成 12×3=15。回到乘法再算一次。" * 20
        self.assertIsNone(quiz_error(q, []))
        self.assertTrue(quiz_error(q, ["正确答案是36。", "最终答案为15。"]))

    def test_hints_parallel_to_options_no_extra_call(self):
        q = PredictionBlock(type="prediction", title="预判", question="3+4等于几？",
                            options=["7", "19"], answer_index=0, explanation="3+4=7。")
        hint = "从3开始向前走4步，你停在哪个数上？"
        responses = [dict(verdicts=[dict(correct=True, basis="3+4=7"), dict(correct=False, basis="19偏大")]),
                     dict(consistent=True, basis="3+4=7", hints=[None, hint])]
        with patch.object(gen, "complete", side_effect=map(json.dumps, responses)) as model:
            gen._audit_prediction(gen.Settings(), q, body="沿数轴走。")
        self.assertEqual(model.call_count, 2)
        self.assertNotIn("沿数轴", str(model.call_args_list[0]))
        self.assertIn("沿数轴", str(model.call_args_list[1]))
        self.assertEqual(q.hints, [None, hint])
        self.assertFalse(inspect_page(page("保留长讲解。" * 50, blocks=[q]), {}))
        poisoned = q.model_copy(update={"hints": [None, "3+4=19，对吗？"]})
        self.assertTrue(inspect_page(page("从缓存恢复。", blocks=[poisoned]), {}))
        for hints in [[hint], [None, "你知道正确答案是7吗？"], [None, "3+4=19，明白了吗？"]]:
            self.assertFalse(checked_hints(q, hints))
        q.answer_index = 1
        self.assertTrue(inspect_page(page("检查。", blocks=[q]), {}))

    def test_approved_but_false_explanation(self):
        q = PredictionBlock(type="prediction", title="复算", question="3+4等于几？",
                            options=["7", "19"], answer_index=0, explanation="3+4=19，所以选7。")
        with patch.object(gen, "complete", return_value=json.dumps({"consistent": True, "basis": "结果正确。"})):
            with self.assertRaisesRegex(ValueError, "等号"):
                gen._check_prediction_explanation(gen.Settings(), q, None)
            q.explanation = "从3开始向前移动四个单位，3+4=7。" * 24
            gen._check_prediction_explanation(gen.Settings(), q, None)

    def test_preserve_prediction_subject(self):
        q = PredictionBlock(type="prediction", title="预判", question="3+4等于几？",
                            options=["7", "19"], answer_index=0, explanation="3+4=7。")
        self.assertFalse(repair_drift(q, q))
        self.assertTrue(repair_drift(SimpleNamespace(title="分离变量", question="m_l 在哪里？", explanation="核对 Θ。"),
                                     SimpleNamespace(question="在拉普拉斯方程中，常数出现在哪里？")))

    def test_unseen_symbols_across_steps_and_options(self):
        q = product()
        bad = ["Z 表达式显含 k。", "Z 表达式不含 k。"]
        good = [bad[0], "代入 k=1 后，Z 表达式不含 k。" * 25]
        for values, blocked in [(bad, True), (good, False)]:
            self.assertEqual(bool(quiz_error(q, values)), blocked)
            self.assertEqual(bool(inspect_page(page("".join(values)), {})), blocked)

    def test_page_retry_before_audit(self):
        ref = gen.SourceRef(material_id="slides", page=2)
        node = gen.Node(id="wave", title="球坐标分离变量", summary="核对分离常数。", source_refs=[ref])
        script = gen.LessonScript.model_construct(claim="比较三个方程。", next_node_id=None)
        beat = gen.Beat(action="demo", purpose="逐式核对变量。", source_refs=[ref])
        good = dict(title="分离常数", introduction="球坐标下比较三个方程。", fact_ids=[],
                    blocks=[dict(type="text", title="核对依赖", text="球坐标下，R 方程不显含 m_l。")])
        bad = {**good, "introduction":"球坐标下，m_l 进入 R 的方程。"}
        stats = gen.LessonGenerationStats()
        with patch.object(gen, "complete", side_effect=map(json.dumps, [bad, good])) as model:
            result = gen.generate_page(gen.Settings(), node, script, beat, None, number=2, sources=[],
                facts=[], snippets={("slides", 2): "比较三个常微分方程。"}, images={}, neighbors={},
                prior=[], review_flags=[], stats=stats)
        self.assertEqual(result.introduction, good["introduction"])
        self.assertEqual(stats.page_retries, 1)
        self.assertEqual(model.call_count, 2)
        self.assertIn("显含", model.call_args.args[1][-1]["content"])
