import json
import unittest
from unittest.mock import patch

from knowterra.lesson_checks import inspect_page
from knowterra.lesson_derivations import topology_error
from knowterra.lesson_transfer import validate_links, review_errors
from knowterra.lesson_verification import Verification
from knowterra.schema import GenerationStats, LessonPage
from knowterra.model import Settings


class SubjectReview(unittest.TestCase):
    def test_explicit_claims(self):
        for valid, invalid in [
            ("取 a=(0,0,xy)，rot rot a=(0,0,0)", "取 a=(0,0,xy)，rot rot a=(0,0,−2y)"),
            ("取 F=(0,yz,x²)，curl curl F=(0,0,-1)", "取 F=(0,yz,x²)，curl curl F=(0,0,-2)"),
            ("平面 z=0 上以原点为圆心", "平面 z=1 上以原点为圆心"),
            ("平面 x=-2 内以(-2,0,0)为圆心", "平面 x=-2 内圆心位于原点"),
            ("f 只要求连续，因此可以对其原函数求导", "f 只要求连续，因此可以对 f 求导"),
            ("位于原点的点电荷在原点以外旋度为零", "位于原点的点电荷在原点处旋度为零"),
        ]:
            for text, expected in ((valid, False), (invalid, True)):
                page = LessonPage(id="demo", kind="demo", title="推导", introduction=text)
                self.assertEqual(any(x.rule == "学科推导" for x in inspect_page(page, {})), expected, text)
        stem = "贯穿管道能否阻止闭曲面收缩？"
        self.assertTrue(topology_error(stem, "管道相当于一个空洞。"))
        self.assertFalse(topology_error(stem, "贯通孔与封闭内腔不同。"))

    def test_assess_real_decision(self):
        stem = "风速仪贴围栏测量，探头全部朝外，哪一份通量报告可信？"
        links = [dict(fact="贴围栏测量", means="整个边界"), dict(fact="朝外", means="外法向")]
        proof = dict(links=links, change="全部反向，通量符号相反")
        validate_links(proof, stem)
        for invalid in [[], links[:1]*2, [links[0], dict(fact="朝内", means="负方向")]]:
            with self.assertRaises(ValueError):
                validate_links(dict(proof, links=invalid), stem)
        row = dict(valid=True, reason="边界方向一致")
        self.assertEqual(review_errors(dict(reviews=[row]), 1), [])
        self.assertEqual(review_errors(dict(reviews=[dict(row, valid=False)]), 1), [(0, row["reason"])])
        with self.assertRaises(ValueError):
            review_errors(dict(reviews=[]), 1)

    def test_borrow_only_allowed_definition_and_attach_it(self):
        page = LessonPage(id="close", kind="close", title="节拍", introduction="两个八分音符合计必然为一拍。",
                          sources=[dict(material_id="a", page=2)])
        raw = dict(decision="pass", basis="两个半拍合为一拍", evidence="八分音符合计",
                   checks=[dict(case="两个半拍", result="合计为一拍", supported=True)], replacement="")
        for material, expected in [("b", False), ("a", True)]:
            sample = page.model_copy(deep=True)
            with patch("knowterra.lesson_verification.supports_maas_lesson_streaming", return_value=True), \
                    patch("knowterra.lesson_verification.complete", return_value=json.dumps(raw)):
                v = Verification(Settings(model="m", url="https://example.com", key="secret"), GenerationStats(), [])
                result = v.verify_application([sample], {("a", 2): "节奏组合", (material, 3): "两个八分音符合计一拍"}, "节拍")
            self.assertEqual(result, expected)
            self.assertEqual([ref.page for ref in sample.sources], [2, 3] if expected else [2])

    def test_blind_transfer_audit_without_word_overlap(self):
        from knowterra import lesson_generation as gen
        cfg = Settings(url="https://api.modelarts-maas.com/openai/v1", model="openpangu-2.1-pro")
        stem = "探头沿围栏逐段安装，每一段朝场外，如何累计？"
        raw = dict(question=stem, options=["各段读数乘段长求和","简单相加","取平均"],
                   feedback=["考虑了各段长度","忽略段长","少了长度因子"], review_page="rule",
                   answer_index=0, explanation="各段读数乘段长得到各段总量，再求和。")
        evidence = "外法向通量按弧长积分"
        page = {"rule": evidence}
        audit = dict(skill="情境迁移", evidence=evidence, in_scope=True,
                     verdicts=[dict(correct=i==0,basis=v) for i,v in enumerate(raw["feedback"])],
                     mapping=dict(scene="探头", change="改成向内安装则应变号",
                                  links=[dict(fact="沿围栏逐段安装",means="边界分段"),dict(fact="朝场外",means="外法向")]))
        q = gen._read_practice_question(raw, page, semantic=True)
        with patch.object(gen, "complete", return_value=json.dumps(audit)) as call:
            gen.verify_single_answer(cfg,q,body=evidence,transfer_slot=True)
            self.assertNotIn("answer_index",str(call.call_args))
            self.assertEqual(q.skill,"情境迁移")
        audit["mapping"]["links"][0]["fact"]="根本没有的条件"
        with patch.object(gen, "complete", return_value=json.dumps(audit)), self.assertRaises(ValueError):
            gen.verify_single_answer(cfg,q,body=evidence,transfer_slot=True)

    def test_scope_and_unit_conflicts(self):
        from knowterra.lesson_derivations import application_error
        self.assertTrue(application_error("甲、乙应该采用哪套方案？","满足条件时数值相等"))
        self.assertFalse(application_error("甲、乙应该采用哪套方案？","甲缺少边界"))
        self.assertTrue(application_error("由无人机速度推断气流。",""))
        self.assertFalse(application_error("无人机速度由随风漂移决定，测风设备记录气流。",""))
        self.assertTrue(application_error("每秒排水两升，求总水量。","由排水强度计算。"))
        self.assertFalse(application_error("每秒排水两升，持续三秒，求总水量。","时间乘速率"))

    def test_single_claim_can_use_multiple_cases_but_every_case_must_pass(self):
        from knowterra.lesson_verification import checked_verdict
        case = dict(case="周一发生当天登记", result="同日记录也满足要求", supported=True)
        raw = dict(decision="pass", basis="日期无须不同", evidence="可相同也可不同",
                   checks=[case, dict(case, case="周二补记前一天的事件")])
        self.assertEqual(checked_verdict(json.dumps(raw), 1).decision, "pass")
        raw["checks"][1]["supported"] = False
        with self.assertRaises(ValueError):
            checked_verdict(json.dumps(raw), 1)

    def test_throttled_author_reuses_input_once(self):
        from knowterra import lesson_generation as gen
        cfg = Settings(url="https://api.modelarts-maas.com/openai/v1", model="openpangu-2.1-pro")
        stats = GenerationStats()
        with patch.object(gen, "sleep"), patch.object(gen, "complete", side_effect=[gen.ModelError("slow", 429), "ok"]):
            self.assertEqual(gen._author_call(cfg, [], stats), "ok")
        self.assertEqual(stats.practice_calls, 2)
        with patch.object(gen, "complete", side_effect=gen.ModelError("timeout", 504)) as call:
            with self.assertRaises(gen.ModelError):
                gen._author_call(cfg, [], stats)
            self.assertEqual(call.call_count, 1)

    def test_transfer_checks_the_physical_object_and_quantifier(self):
        from knowterra.lesson_derivations import application_error
        bad = [
            ("完整封口的检测膜罩住从地面到天花板的玻璃柜", "内部有空洞，所以无法收拢"),
            ("测量厚度沿路线前进方向的分量", "方向分量可以累加"),
            ("这条曲线的环流量是零", "环流量为0才可推断内部无旋涡"),
        ]
        good = [
            ("完整封口的检测膜罩住悬浮在舱内的玻璃柜", "内部有空洞，所以无法收拢"),
            ("测量厚度梯度沿路线前进方向的分量", "方向分量可以累加"),
            ("这条曲线的环流量是零", "环流量为0不能说明内部无旋涡"),
            ("区域内任意闭路环流量都为零", "环流量为零说明内部无旋"),
        ]
        for stem, explanation in bad:
            self.assertTrue(application_error(stem, explanation), stem)
        for stem, explanation in good:
            self.assertFalse(application_error(stem, explanation), stem)

    def test_average_and_point_values_and_curl_assumptions(self):
        from knowterra.lesson_derivations import application_error
        question = "轮廓各处每米读数原为4，总量增加6，每米读数变为多少？"
        reason = "总量除以周长20，得到4.3。"
        self.assertTrue(application_error(question, reason))
        self.assertFalse(application_error(question.replace("每米读数变为", "每米平均读数变为"), reason))
        self.assertFalse(application_error(question.replace("增加6", "增加6，变化后仍均匀"), reason))
        self.assertFalse(application_error(question, "总量除以周长只能确定平均值。"))
        field = "箭头平滑，沿任意闭合路线累加是否为零？"
        self.assertTrue(application_error(field, "旋度为零，但区域有洞。"))
        self.assertFalse(application_error(field, "未给出旋度为零，平滑不能保证无旋。"))
        self.assertFalse(application_error(field.replace("平滑", "平滑且无旋"), "旋度为零，但区域有洞。"))

    def test_verdict_preserves_full_counterexample_and_rejects_two_keys(self):
        from knowterra.lesson_quality import validate_quiz_verdicts, OptionVerdict
        from knowterra.schema import Quiz
        q = Quiz(question="选哪项？", options=["原样方", "拆分样方"], answer_index=0, explanation="需保持等面积。")
        basis = "拆分后出现样方数确为7、总数为14，但题干要求按分布普遍程度验收，频度定义要求各样方面积相同；拆分后小片区面积是其余片区的一半，面积不一致，不能直接用7÷14作为频度，需先调整样方面积。"
        self.assertEqual(OptionVerdict(correct=False, basis=basis).basis, basis)
        rows = [dict(correct=True, basis="面积一致"), dict(correct=False, basis=basis)]
        validate_quiz_verdicts(q, rows)
        rows[1]["correct"] = True
        with self.assertRaises(ValueError):
            validate_quiz_verdicts(q, rows)
        with self.assertRaises(ValueError):
            OptionVerdict(correct=False, basis="甲"*241)

    def test_conflicting_judgment_needs_a_new_blind_solution(self):
        from knowterra import lesson_generation as gen
        cfg = Settings(url="https://api.modelarts-maas.com/openai/v1", model="openpangu-2.1-pro")
        body = "总次数相同，发生次数相同，则频率相等。"
        draft = dict(question="两组都是六次中出现四次，频率如何？",
                     options=["相等", "不等"], answer_index=0, review_page="rule",
                     explanation="两个比值相同。", feedback=["分子与分母都对应相同。", "二者都是三分之二。"])
        q = gen._read_practice_question(draft, {"rule":body}, semantic=True)
        def reply(first, basis):
            return json.dumps(dict(skill="概念辨析", evidence=body, in_scope=True,
                              verdicts=[dict(correct=first,basis=basis), dict(correct=False,basis="比值完全相同")]))
        bad = reply(False, "均为三分之二，故此项正确。")
        good = reply(True, "均为三分之二。")
        with patch.object(gen,"complete",side_effect=[bad,good]) as calls:
            gen.verify_single_answer(cfg,q,body=body)
            self.assertEqual(calls.call_count,2)
            self.assertNotIn("answer_index",str(calls.call_args))
        with patch.object(gen,"complete",side_effect=[bad,bad]), self.assertRaises(ValueError):
            gen.verify_single_answer(cfg,q,body=body)

    def test_extra_solver_notes_never_override_a_blind_verdict(self):
        from knowterra.lesson_transfer import audit_fields
        raw = dict(verdicts=[dict(correct=False,basis="遗漏一组"),dict(correct=True,basis="有四组")],
                   skill="基础运算", evidence="分组计数", in_scope=True)
        self.assertEqual(audit_fields(dict(raw, conclusion="应选第二项", 算式="2+2=4")),raw)
        for note in ("应选第一项", "选A。", "没有正确选项"):
            with self.assertRaises(ValueError):
                audit_fields(dict(raw, conclusion=note))
        self.assertIn("answer_index",audit_fields(dict(raw,answer_index=1)))
        self.assertIn("conclusion",audit_fields(dict(raw,conclusion={"choice":1})))

    def test_only_use_option_level_objections_for_rejection(self):
        from knowterra.lesson_transfer import design_for, DESIGN
        yes = dict(valid=True,reason="推导可以验证")
        no = dict(valid=False,reason="把面偷换成线")
        self.assertEqual(review_errors(dict(reviews=[yes,no,yes]),1),[(0,no["reason"])])
        with self.assertRaises(ValueError):
            review_errors(dict(reviews=[yes,yes,yes]),1)
        self.assertEqual(review_errors(dict(reviews=[yes]),1),[])
        self.assertEqual(design_for("事件日期与记录日期"), DESIGN)
        self.assertIn("二维表面",design_for("闭曲面能在其中收缩为一点"))
        self.assertNotIn("二维表面",design_for("闭合路径上的环流量"))

    def test_combination_alone_allows_repetition(self):
        from knowterra.lesson_verification import excludes_repetition
        material = ["节奏是声音长短的组合。"]
        claim = ["声音全一样长，都缺条件。"]
        self.assertTrue(excludes_repetition(claim, material))
        self.assertFalse(excludes_repetition(["声音全一样长也可以组成节奏。"], material))
        self.assertFalse(excludes_repetition(claim, material + ["这次任务要求至少两种时值。"]))

    def test_physical_balance_and_sampling_assumptions(self):
        from knowterra.lesson_derivations import application_error
        stem = "边界每米装有流量计，内部总产气速率减半，流出速率如何变化？"
        self.assertTrue(application_error(stem,"总产气速率等于总流出速率。"))
        self.assertFalse(application_error("稳态且只有此出口。" + stem,"总产气速率等于总流出速率。"))
        self.assertFalse(application_error(stem,"无法确定，可能发生积存。"))
        self.assertTrue(application_error("等面积网格，网格划分与首批相同，两格面积是其余的两倍。","不宜比较"))
        self.assertFalse(application_error("等面积网格，第二批网格数量相同，两格面积是其余的两倍。","不宜比较"))

    def test_repeated_calculation_ignores_irrelevant_counts(self):
        from knowterra.lesson_transfer import repeated_calculation
        from knowterra.schema import Quiz
        def sample(text):
            return Quiz(question=text, options=["0.375","0.5"], answer_index=0, explanation="3÷8")
        first = sample("8个样方，2、5、7有，5有4株，频度是多少？")
        same = sample("调查8个样方，样方2、5、7有，5有6株，按定义计算，频度是多少？")
        self.assertEqual(repeated_calculation([first,same])[0][0],1)
        different = sample("8个样方，1、5、7有，频度是多少？")
        self.assertEqual(repeated_calculation([first,different]),[])

    def test_positive_counts_are_not_necessarily_equal(self):
        from knowterra.lesson_verification import equates_positive_counts, conditions
        def claims(text):
            page = LessonPage(id="test",kind="formal",title="比值",introduction=text)
            return conditions([page])
        statement="两组发生次数同为正数时，只有总次数相同，频率才相等。"
        self.assertTrue(equates_positive_counts(claims(statement)))
        self.assertFalse(equates_positive_counts(claims(statement.replace("同为正数","相同且为正数"))))
        self.assertFalse(equates_positive_counts(claims("固定分子后，"+statement)))

    def test_converses_and_moving_boundaries(self):
        from knowterra.lesson_verification import unsupported_converse
        from knowterra.lesson_derivations import application_error
        bad = "只有当发生次数和试验总次数都分别相同时，两组频率才一定相同；只保证发生次数相同，频率可能不同。"
        self.assertTrue(unsupported_converse([bad], "频率为发生次数除以试验总次数。"))
        self.assertFalse(unsupported_converse(["若发生次数和试验总次数分别相同，两组频率一定相同。"], ""))
        beat = "要得到稳定拍点，拍点间隔必须相等。"
        source = "先稳定拍点。等时间隔的拍点给出参照。"
        self.assertTrue(unsupported_converse([beat], source))
        self.assertFalse(unsupported_converse([beat], source + "稳定拍点要求间隔相等。"))
        self.assertFalse(unsupported_converse(["等时间隔的拍点可以给出参照。"],source))
        self.assertTrue(application_error("边界线整体向外扩1米。", "面积增加1平方米。"))
        self.assertFalse(application_error("边界线整体向外扩1米。", "信息不足，无法确定面积增加多少。"))
        self.assertFalse(application_error("边界线向外扩，面积由1变成2平方米。", "面积增加1平方米。"))

    def test_wrong_option_feedback_cannot_invent_scaling_law(self):
        from knowterra.lesson_derivations import ambiguous_scaling
        stem = "将高度函数整体乘2，向外斜率如何改变？"
        self.assertTrue(ambiguous_scaling(stem, ["斜率乘2。","4倍对应平方缩放。"]))
        self.assertTrue(ambiguous_scaling(stem, ["若改为平方缩放，两边会同为4倍。"]))
        self.assertFalse(ambiguous_scaling(stem, ["线性算子只引入一次系数2，不能变为4倍。"]))
        self.assertFalse(ambiguous_scaling(stem, ["平方缩放未必变为4倍。"]))
        self.assertFalse(ambiguous_scaling("边长变为两倍，面积怎样变化？", ["4倍对应平方缩放。"]))
