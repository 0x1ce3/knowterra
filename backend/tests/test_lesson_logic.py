"""Offline adversarial pairs for 1.6B. No PDF names, online provider or live store."""
import json
from fractions import Fraction
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from knowterra.lesson_checks import inspect_page
from knowterra.lesson_consistency import checked_hints, quiz_error
from knowterra.lesson_generation import generate_lesson, generate_lesson_practice
from knowterra.lesson_logic import countermodel, endpoint_error, logic_error, pending, scoped_claims
from knowterra.lesson_status import publication_issue
from knowterra.lesson_verification import Verification, conditions, separate_alternatives
from knowterra.model import Settings, ModelError
from knowterra.schema import GenerationStats, Quiz, SourceRef
from knowterra.teaching import evidence_issue
from test_continuation_review import part
from test_lesson_reading import paragraph, screen
from test_lesson_verification import LONG
from test_maas_routing_and_cache import _make_mock_responder, _sample_material, _sample_node

CFG = Settings(url="https://api.modelarts-maas.com/openai/v1", model="deepseek-v4.1-flash-1017")
NODE = SimpleNamespace(title="调度", summary="分清每项和全部任务。")
SOURCE = {("intro", 1): "任意任务可各自选择时间。固定同一个时刻时需同时可用。"}
SWAP = "∀t∃sP(t,s)⇒∃s∀tP(t,s)"
VALID = "∃s∀tP(t,s)⇒∀t∃sP(t,s)"
BAD = "将“存在一个时刻”改为“每个时刻”会削弱条件。"
GOOD = "将“存在一个时刻”改为“每个时刻”会加强条件。"


def audit(*results):
    return json.dumps(dict(decision="pass" if all(results) else "uncertain",
                           basis="核对定义的固定条件与变化范围。", evidence="固定同一个时刻",
                           checks=[dict(id=i, case=f"断言{i}：逐个核对调度前提",
                                        result="保持相同条件核对成功" if value else "所需前提没有找到",
                                        supported=value)
                                   for i, value in enumerate(results, 1)]))


class LogicTests(TestCase):
    def test_finite_countermodel_is_an_actual_witness(self):
        relation, left, right = countermodel("∀k∃a", "∃a∀k", ("k", "a"))
        self.assertEqual((left, right), (True, False))
        self.assertTrue(all(any((k, a) in relation for a in range(2)) for k in range(2)))
        self.assertFalse(any(all((k, a) in relation for k in range(2)) for a in range(2)))
        self.assertIsNone(countermodel("∃a∀k", "∀k∃a", ("k", "a")))
        self.assertIsNone(countermodel("∀k∃a", "∃a∀k", ("k", "a", "z")))

    def test_negation_swap_and_latex_in_an_unseen_relation(self):
        for wrong, valid in [
            (SWAP, VALID),
            ("¬(∀a∃bR(a,b))⇔∀a∃b¬R(a,b)", "¬(∀a∃bR(a,b))⇔∃a∀b¬R(a,b)"),
            ("∃vH(v)的否定是∀vH(v)", "∃vH(v)的否定是∀v¬H(v)"),
            (r"\forall i \exists j B(i,j)\Rightarrow\exists j\forall i B(i,j)",
             r"\exists j\forall i B(i,j)\Rightarrow\forall i \exists j B(i,j)"),
            (BAD, GOOD), ("把每个数据包换成某个数据包会增强要求。", "把每个数据包换成某个数据包会减弱要求。"),
        ]:
            with self.subTest(wrong=wrong):
                self.assertTrue(inspect_page(screen(paragraph(LONG + wrong)), SOURCE))
                self.assertFalse(inspect_page(screen(paragraph(LONG + valid)), SOURCE))

    def test_explicit_corrections_and_negative_context_are_not_assertions(self):
        for text in ("误以为" + BAD, "将存在改成所有不会削弱要求。", "在蕴含式的前件，把存在改成所有会削弱命题。",
                     "把存在改成所有就削弱要求吗？", "若集合只有一个元素，" + SWAP):
            self.assertFalse(logic_error(text), text)

    def test_moving_gap_and_moving_witness_are_distinct(self):
        for i in (2, 13, 101):
            # Constant in space. Uniform error 1/n tends to zero, but a
            # fresh positive threshold can be met arbitrarily late.
            n = i + 1
            self.assertGreaterEqual(Fraction(1, n), Fraction(1, 2*n))
        for s in ("每个 k 各配一个误差门槛，那只是逐点不收敛的写法。",
                  "阈值随 m 变化，意味着不一致收敛。", "对任意大的误差能越界，就能推出每个点都不收敛。"):
            self.assertTrue(logic_error(s), s)
        for s in ("先固定一个正数 δ，见证点随 m 改变。", "阈值随 m 变化，不能说明逐点不收敛。",
                  "若有统一正下界，误差门槛随 k 改变也足以推出不一致收敛。"):
            self.assertFalse(inspect_page(screen(paragraph(LONG + s)), SOURCE))

    def test_exact_substitution_and_no_division_assumptions(self):
        for t, index, v in [("y", "j", 3), ("r", "k", -2)]:
            prefix = f"v_{index}({t})={t}^{index}({v}-{t})。"
            gap = f"T_{index}({v})-T({v})="
            self.assertTrue(inspect_page(screen(paragraph(LONG + prefix + gap + "2")), SOURCE))
            self.assertFalse(inspect_page(screen(paragraph(LONG + prefix + gap + "0")), SOURCE))
            self.assertFalse(endpoint_error(prefix.rstrip("。") + f"/({v}-{t})。" + gap + "3"))

    def test_only_closed_laws_and_conflicting_analogies(self):
        for text in ("¬(∀xP(x))⇔∃x¬P(x)∧Q(x)", "¬(∀xP(y))⇔∀xP(y)",
                     "停机表示每个线程都已结束；未停机的否定表示每个线程都已结束。",
                     "停机表示每个线程都已结束；停机的否定表示存在一个线程仍在运行。"):
            self.assertFalse(inspect_page(screen(paragraph(LONG + text)), SOURCE))
        self.assertTrue(logic_error("停机表示每个线程都已结束；未停机的否定表示存在一个线程仍在运行。"))

    def test_fixed_gap_with_a_moving_location_has_exact_witnesses(self):
        # On [0,1), x^n tends to zero pointwise. At x_n=1-1/(2n),
        # Bernoulli's inequality gives x_n^n >= 1/2 for every n >= 1.
        for n in (1, 2, 11, 37, 111):
            x = 1 - Fraction(1, 2*n)
            self.assertTrue(0 <= x < 1)
            self.assertGreaterEqual(x ** n, Fraction(1, 2))
        self.assertFalse(inspect_page(screen(paragraph(
            LONG + "固定 ε=1/2，点随 n 改变，取 x_n=1-1/(2n)，偏差至少为 1/2。")), SOURCE))

    def test_disputed_title_is_only_retained_for_audit(self):
        from test_source_corrections import build, deck, draft, node
        for title, held in [(BAD, True), (GOOD, False)]:
            raw = draft(dict(node("calendar", title, [1]), summary=LONG))
            project = build(deck("比较任务调度条件的强弱。"), raw)
            item = project._nodes_by_id()["calendar"]
            self.assertEqual(item.teaching_role == "review", held)
            if held:
                self.assertNotIn(title, item.title + item.summary)
                self.assertEqual(project.outline_decisions[-1]["sources"][0]["title"], title)
            else:
                self.assertEqual(item.title, title)

    def test_scopes_do_not_cross_an_example_file_or_gap(self):
        first = part(1, paragraph(LONG + "预先固定一个可用时刻。"))
        claim = "只要都处于空闲，就能同时启动。"
        for index, intro, mid, inherit in [(2, "", "intro", True), (3, "", "intro", False),
                                           (2, "另设两条链路。", "intro", False), (2, "", "other", False)]:
            second = part(index, paragraph(intro + claim), kind="close")
            first.id, first.kind = "close-1", "close"
            second.sources = [SourceRef(material_id=mid, page=1)]
            rows = scoped_claims([first, second], [claim], separate_alternatives)
            self.assertEqual(("close-1", "blocks.0.text") in rows[0][-1], inherit)
        other = part(2, paragraph("重新设定时钟。" + claim), kind="close")
        first.blocks[0].text += claim
        self.assertEqual(conditions([first, other]).count(claim), 2)

    def test_cross_screen_context_and_partial_review(self):
        a = part(1, paragraph(LONG + "先固定同一个时刻。"), kind="close")
        b = part(2, paragraph("只要都处于空闲，就能同时启动。"), kind="close")
        c = part(3, paragraph("补充示例。只有空闲才能启动。"), kind="close")
        gate = Verification(CFG, GenerationStats(), [])
        with patch("knowterra.lesson_verification.complete", return_value=audit(True, False)) as call:
            self.assertFalse(gate.verify_application([a, b, c], SOURCE, "同步"))
            payload = json.loads(call.call_args.args[1][1]["content"])
            self.assertEqual([x["id"] for x in payload["页内情境（待核，不可作证据）"]], [a.id, b.id, c.id])
            self.assertIn("close-1/blocks.0.text", payload["断言定位"][0]["前置片段"])
            self.assertEqual(payload["断言定位"][1]["前置片段"], [])
            checked = gate.isolate([a, b, c], NODE, 1, set())
            self.assertEqual([pending(s) for s in checked], [False, False, True])
            self.assertEqual(gate.stats.withheld_pages, 1)
            self.assertEqual(call.call_count, 1)

    def test_reviewer_with_invalid_example_is_not_a_proof(self):
        page = screen(paragraph(LONG + "只有给出区间才可确定性质。"))
        for answer in (1, 0):
            data = json.loads(audit(True))
            data["checks"][0]["case"] = "断言1：举例取v_j(y)=y^j(3-y)"
            data["checks"][0]["result"] = f"T_j(3)-T(3)={answer}。"
            gate = Verification(CFG, GenerationStats(), [])
            with patch("knowterra.lesson_verification.complete", return_value=json.dumps(data)):
                self.assertEqual(gate.verify_application([page], SOURCE, "级数"), answer == 0)

    def test_unlocalized_dispute_cannot_approve_siblings(self):
        pages = [part(1, paragraph("只有给出区间才可确定性质。")), part(2, paragraph("只有输入正数才保留。"))]
        for change in ("id", "source", "truncated", "global"):
            data = json.loads(audit(True, False))
            if change == "id":
                data["checks"][1]["id"] = 1
            if change == "source":
                data["evidence"] = "不存在的依据"
            if change == "truncated":
                data["checks"].pop()
            if change == "global":
                data["checks"][1]["supported"] = True
            gate = Verification(CFG, GenerationStats(), [])
            with patch("knowterra.lesson_verification.complete", return_value=json.dumps(data)):
                self.assertFalse(gate.verify_application(pages, SOURCE, "问题"))
                self.assertTrue(all(pending(p) for p in gate.isolate(pages, NODE, 1, set())))

    def test_dependency_and_question_remain_closed(self):
        a = part(1, paragraph(LONG + BAD))
        b = part(2, paragraph("因此可以按前面的结论分配资源。"))
        c = part(3, paragraph("另设一组有三个进程的输入。"))
        gate = Verification(Settings(), GenerationStats(), [])
        checked = gate.screens([a, b, c], SOURCE, [], "调度", NODE, 1, retained_ids=set())
        self.assertEqual([pending(p) for p in checked], [True, True, False])
        self.assertNotIn(BAD, checked[0].blocks[0].text)
        self.assertIn(LONG, checked[0].blocks[0].text)
        self.assertTrue(checked[1].placeholder)
        self.assertEqual(gate.stats.withheld_pages, 2)
        self.assertEqual(a.blocks[0].text, LONG + BAD)

    def test_no_bad_goal_answer_or_hint(self):
        self.assertTrue(evidence_issue(NODE, [], BAD))
        self.assertFalse(evidence_issue(NODE, [], LONG + GOOD))
        q = Quiz(question="下列哪项正确？", options=[BAD, GOOD], answer_index=0, explanation=LONG)
        self.assertTrue(quiz_error(q, []))
        q.answer_index = 1
        self.assertFalse(quiz_error(q, []))
        self.assertTrue(quiz_error(q, [BAD]))
        q.explanation = BAD
        self.assertTrue(quiz_error(q, []))
        q.explanation = LONG
        self.assertFalse(checked_hints(q, [BAD.rstrip("。") + "？", None]))
        q.question = "下列哪项错误？"
        q.answer_index = 0
        self.assertFalse(quiz_error(q, []))

    def test_preview_final_and_resume_agree_without_new_review_calls(self):
        store = Mock()
        store.lesson_cache.return_value = store.lesson_evidence.return_value = None
        previews = []
        settings = Settings(scripted_lessons=True)
        responder = _make_mock_responder("m", 1, [])
        node = _sample_node("m")

        def service(cfg, msgs):
            value = json.loads(responder(cfg, msgs))
            if "发送端用两个变量" in value.get("introduction", ""):
                value["blocks"][0]["text"] = LONG + (GOOD if node.lesson else BAD)
            return json.dumps(value, ensure_ascii=False)

        def build():
            return generate_lesson(settings, "p", node, _sample_material("m"), {}, separate_practice=True,
                                   evidence_store=store, on_page_ready=lambda p, *_: previews.append(p.model_dump_json()))

        with patch("knowterra.lesson_generation.complete", side_effect=service), \
                patch("knowterra.lesson_script.complete", side_effect=service), \
                patch("knowterra.lesson_verification.complete") as verify:
            draft = build()
            self.assertEqual(draft.status, "partial")
            self.assertFalse(draft.practice_pending)
            self.assertTrue(publication_issue(draft))
            self.assertNotIn(BAD, str(previews))
            self.assertNotIn(BAD, str(draft.pages))
            self.assertIn(LONG, str(previews))
            self.assertIn(LONG, str(draft.pages))
            store.save_lesson_cache.assert_not_called()
            with self.assertRaises(ModelError):
                generate_lesson_practice(settings, draft, "补题")
            node.lesson = draft
            store.lesson_evidence.return_value = draft._pending_checkpoint[1]
            final = build()
            self.assertEqual(final.status, "ready", final.review_flags[:2])
            self.assertIn(GOOD, str(final.pages))
            self.assertEqual(final.generation_stats.resumed_pages, len(draft.pages)-1)
            self.assertFalse(publication_issue(final))
            verify.assert_not_called()
