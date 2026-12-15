"""Paired valid/invalid fixtures for the C.4 screen gate and six C.3 misses."""
import json
from unittest import TestCase
from unittest.mock import Mock, patch

from knowterra.lesson_checks import inspect_page
from knowterra.lesson_generation import generate_lesson
from knowterra.lesson_verification import Verification
from knowterra.model import ModelError, Settings
from knowterra.quality import regenerate_page
from knowterra.schema import GenerationStats, Lesson
from test_lesson_reading import REF, issues, paragraph, screen, walk
from test_maas_routing_and_cache import _make_mock_responder, _sample_material, _sample_node

SOURCES = {("intro", 1): "一次增加两个位置，起点为三。两边同除以 x 时必须先确认 x 非零。"}
CODE = dict(source=REF, text="q = p;\np = p->next;")
TREE = dict(type="binary-traversal", title="一棵树", mode="orders", root="B",
            children={"B": ["A", "C"], "A": [None, None], "C": [None, None]})
LONG = "先把已知条件列在纸上，保留每个中间状态。改变输入之后，再检查原有条件是否仍满足。" * 4
PAIRS = [
    ("等式复算", "3÷1500000 = 1∶50000", "3÷1500000 = 1∶500000"),
    ("等式复算", "2 ∶ 3 = 5 ∶ 6", "2 ∶ 3 = 4 ∶ 6"),
    ("等式复算", "先算 3+2=6，然后写出正确答案 5。", "先算 3+2=5，再用 5-2=3 复核。"),
    ("等式复算", "1+2=4=3", "0.1+0.2=0.3"),
    ("等式复算", "3^{3}=9", "3^{3}=27"),
    ("等式复算", "4^2=8", "4^2=16"),
    ("等式复算", "u(1,2)=1²·2²+1³·2=4+2=7", "u(1,2)=1²·2²+1³·2=4+2=6"),
    ("等式复算", "2³⋅3²=71", "2³⋅3²=72"),
    ("等式复算", r"2^{3}\cdot 3^2 = 71", r"2^{3}\cdot 3^2 = 72"),
    ("合计复算", "先读十二页，又读了两页，共计十三页", "先读十二页，又读了两页，共计十四页"),
    ("单位换算", "3 m² = 300 cm²", "3 m² = 30000 cm²"),
    ("代回原式", "-3(a-2)=6 ⇒ a=4", "-3(a-2)=6 ⇒ a=0"),
    ("零分母", "1/(3-3)", "1/(3-2)=1"),
    ("零分母", "4/(n-n)", "当 n 大于 1，计算 4/(n-1)"),
    ("零分母", r"\frac{x}{0}", r"\frac{x}{10}"),
    ("零分母", "分母为零时仍可以约分", "分母为零时不能约分"),
    ("单位换算", "3.2 km = 320 m", "3.2 km = 3200 m"),
    ("单位换算", "3 m = 3 s", "3 min = 180 s"),
    ("单位换算", "10 m/s = 30 km/h", "10 m/s = 36 km/h"),
    ("单位换算", "2 MiB = 2000 KiB", "2 MiB = 2048 KiB"),
    ("等式复算", "忽略极小误差，1/3=0.3133", "忽略极小误差，1/3=0.3333"),
    ("不等号方向", "-3x<6 ⇒ x<-2", "-3x<6 ⇒ x>-2"),
    ("代回原式", "x-3=2 ⇒ x=-1", "x-3=2 ⇒ x=5"),
    ("代回原式", "-x=2 ⇒ x=2", "-x=2 ⇒ x=-2"),
    ("代回原式", "由等式 -x = 2，得到 x = 2", "由等式 -x = 2，得到 x = -2"),
    ("下标越界", "从零开始，长度为 5 的数组最大下标是 5", "从零开始，长度为 5 的数组最大下标是 4"),
    ("下标越界", "从零开始，长度为 5 的数组最大下标是 3", "从零开始，长度为 5 的数组合法下标是 3"),
    ("引文冲突", "课件原文为「一次增加五个位置」", "课件原文为「一次增加两个位置」"),
    ("高风险推理", "化简后取正根，舍去负根。", "长度非负，因此舍去负根。"),
    ("高风险推理", "课件证明任何输入都一定有唯一解。", "补充示例只讨论给定输入的解。"),
]


def answer(decision="pass", replacement=None, evidence="一次增加两个位置"):
    return json.dumps(dict(decision=decision, replacement=replacement, evidence=evidence,
                           basis="从三开始增加两个位置得到五，代回复核差为二。"), ensure_ascii=False)


class VerificationTests(TestCase):
    def gate(self, configured=False):
        settings = Settings(url="http://model.invalid", model="mock") if configured else Settings()
        return Verification(settings, GenerationStats(), [])

    def compare(self, rule, bad, good):
        self.assertIn(rule, [i.rule for i in inspect_page(bad, SOURCES)])
        self.assertIsNone(self.gate().check(bad, SOURCES, [], "目标"))
        self.assertIs(self.gate().check(good, SOURCES, [], "目标"), good)

    def test_paired_local_contracts(self):
        for rule, bad, good in PAIRS:
            with self.subTest(rule=rule, text=bad):
                self.compare(rule, screen(paragraph(bad)), screen(paragraph(LONG + good)))

    def test_tree_and_pointer_order(self):
        for bad, good in (("B 的左孩子是 C", "B 的左孩子是 A"),
                          ("后序遍历结果为 A A B", "后序遍历结果为 A C B"),
                          ("中序遍历结果为 B A C", "中序遍历结果为 A B C")):
            self.compare("树结构", screen(TREE, paragraph(bad)), screen(TREE, paragraph(LONG + good)))
        wrong = screen(paragraph("先让 p 指向后继，再保存旧的 p。"), code=CODE)
        good = screen(paragraph(LONG + "先保存旧的 p，再让 p 指向后继。"), code=CODE)
        self.compare("指针次序", wrong, good)
        self.assertIn("指针顺序", issues(wrong))
        self.assertNotIn("指针顺序", issues(good))

    def test_unsupported_expressions_and_explicit_mistakes(self):
        for text in ("√9=3", "x·2=6", "π⋅2=6.28", "x² + 1 = 2", "2⁻¹=0.5", "sin 0=0"):
            self.assertFalse(inspect_page(screen(paragraph(text)), SOURCES), text)

        for text in ("当 x = 1 时，x + 1 = 2", "t - 2 = 3", "x^2=4", "1/0 无定义", "4/0 不存在。", "2+2=5？",
                     "错误做法是 1+1=3。正确计算为 1+1=2。", "2/3≈0.6667", "9.8 m/s²"):
            self.assertFalse(inspect_page(screen(paragraph(text)), SOURCES), text)

    def test_six_previous_misses_with_positive_controls(self):
        def formula(text):
            return screen(dict(type="formula", title="相位", latex=r"\theta=\omega t", text=text))
        for key, bad, good in [
            ("先备知识", "先求哈密顿量的本征态，然后展开初态。",
             "哈密顿量是描述系统能量的算符。本征态是算符作用后只差一个倍数的状态。先求哈密顿量的本征态，然后展开初态。"),
            ("推理跳步", "化简后取正根，舍去负根。", "因为长度非负，舍去负根。"),
            ("类比边界", "栈就像一摞盘子。但请先记住下一个问题。", "栈就像一摞盘子，但这个类比不能描述内存地址。"),
        ]:
            self.assertIn(key, issues(screen(paragraph(bad))))
            self.assertNotIn(key, issues(screen(paragraph(good))))
        self.assertIn("符号含义", issues(formula("当 t 为时间时，按定义计算。")))
        self.assertNotIn("符号含义", issues(formula("当角速度固定，ω 表示角速度，t 表示时间，θ 表示角位移。")))
        first = screen(walk("把 A 压入栈。", "打印 A。"))
        def next_page(name):
            return screen(walk("先将 A 压栈。", f"输出 {name}。"), pid="demo-2", kind="demo")
        self.assertIn("重复演算", issues(first, next_page("A")))
        self.assertNotIn("重复演算", issues(first, next_page("B")))
        # The sixth counterexample (pointer order) is exercised at both levels above.

    def test_independent_repair_budget_and_local_recheck(self):
        gate = self.gate(True)
        original = screen(walk("已知起点为三。", "计算 3+2=6。"), paragraph("保留这一段。"))
        saved = original.model_dump_json()
        with patch("knowterra.lesson_verification.complete", side_effect=[
                answer("repair", "计算 3+2=5"), answer()]) as call:
            page = gate.check(original, SOURCES, [], "检查位置")
            self.assertIsNotNone(page)
            self.assertEqual(page.blocks[0].steps[1].text, "计算 3+2=5。")
            self.assertEqual(page.blocks[1], original.blocks[1])
            self.assertEqual(page.sources, original.sources)
            self.assertIsNone(gate.check(original, SOURCES, [], "检查位置"))
            self.assertEqual((call.call_count, gate.stats.verified_repairs, gate.stats.withheld_pages), (2, 1, 1))
            self.assertNotIn("3+2=6", call.call_args.args[1][1]["content"])
        self.assertEqual(original.model_dump_json(), saved)
        self.assertIn("复检通过", gate.flags[0])

    def test_failure_is_local_and_cannot_be_overruled_by_model(self):
        wrong = screen(paragraph("3+2=6。"))
        for responses in ([answer()], [answer("repair", "3+2=7")], [answer("repair", "3+2=5"), answer("uncertain")],
                          [answer("repair", "答案正确")], [answer("repair", "1+2=3")],
                          [answer("repair", "3+2=5", "伪造的引文")], ["{}"], [ModelError("timeout")]):
            gate = self.gate(True)
            with patch("knowterra.lesson_verification.complete", side_effect=responses):
                self.assertIsNone(gate.check(wrong, SOURCES, [], "位置"))
            self.assertEqual(gate.stats.withheld_pages, 1)
            self.assertIn("待核", gate.flags[-1])

    def test_conflicting_courseware_shows_both_sides(self):
        for source, body in (("一次增加两个位置", "课件原文为「一次增加五个位置」"), ("3+2=6", "3+2=6"),
                             ("3+2=6", "3+2=5")):
            gate = self.gate(True)
            with patch("knowterra.lesson_verification.complete") as call:
                self.assertIsNone(gate.check(screen(paragraph(body)), {("intro", 1): source}, [], "核对"))
                call.assert_not_called()
            self.assertIn(body, gate.flags[0])
            self.assertIn(source, gate.flags[0])
            self.assertIn("第 1 页", gate.flags[0])
        legal = screen(paragraph(LONG + "3+2=5。"))
        self.assertIs(self.gate().check(legal, {("intro", 1): "3+2=5。3+3=6。"}, [], "核对"), legal)

    def test_compare_explicit_ratios_only_when_objects_and_context_match(self):
        src = {("intro", 1): "宽度是高度的两倍。"}
        bad = screen(paragraph("宽度为高度的三倍。"))
        good = screen(paragraph(LONG + "宽度等于高度的2倍。"))
        self.assertIsNone(self.gate().check(bad, src, [], "检查倍数"))
        self.assertIs(self.gate().check(good, src, [], "检查倍数"), good)
        self.assertFalse(inspect_page(bad, {("other", 1): "宽度是高度的两倍。"}))
        self.assertFalse(inspect_page(bad, {("intro", 1): "高度是宽度的两倍。"}))
        review = self.gate()
        self.assertIs(review.check(good, {}, [], "检查倍数"), good)
        self.assertIn("倍率待核", review.flags[0])

    def test_guarded_semantic_pass_requires_source_and_reason(self):
        page = screen(paragraph("已知 x 非零，两边同时除以 x，得到同解方程。"))
        for evidence, passed in (("必须先确认 x 非零", True), ("教材没有出现的文字", False)):
            gate = self.gate(True)
            response = json.dumps(dict(decision="pass", basis="条件已排除零，等式两边同除可逆。", evidence=evidence))
            with patch("knowterra.lesson_verification.complete", return_value=response):
                self.assertEqual(gate.check(page, SOURCES, [], "同解变形") is page, passed)
            self.assertEqual(gate.stats.verification_calls, 1)

    def test_errors_never_preview_or_cache(self):
        events = []
        store = Mock()
        store.lesson_cache.return_value = None
        store.lesson_evidence.return_value = None
        responder = _make_mock_responder("m", 1, [])

        def bad_middle(settings, messages):
            body = json.loads(responder(settings, messages))
            if "发送端用两个变量" in body.get("introduction", ""):
                body["blocks"][0]["text"] = "在这一步 3+2=8。"
            return json.dumps(body, ensure_ascii=False)

        with patch("knowterra.lesson_generation.complete", side_effect=bad_middle), patch(
                "knowterra.lesson_script.complete", side_effect=bad_middle):
            lesson = generate_lesson(Settings(scripted_lessons=True), "p", _sample_node("m"),
                                     _sample_material("m"), {}, separate_practice=True, evidence_store=store,
                                     on_page_ready=lambda p,*_: events.append(p.id))
        self.assertEqual(lesson.status, "partial")
        self.assertTrue(lesson.pages[1].placeholder)
        self.assertFalse(lesson.practice_pending)
        self.assertEqual(lesson.generation_stats.withheld_pages, 1)
        self.assertNotIn("formal-2", events)
        self.assertIn("demo-3", events)
        self.assertIn("close-5", events)
        store.save_lesson_cache.assert_not_called()

    def test_only_verified_correction_is_previewed(self):
        responder = _make_mock_responder("m", 1, [])
        seen = {}

        def service(settings, messages):
            body = json.loads(responder(settings, messages))
            if "发送端用两个变量" in body.get("introduction", ""):
                body["blocks"][0]["text"] = "补充示例，窗口从两段翻倍。2×2=5。"
            return json.dumps(body, ensure_ascii=False)

        def verdict(decision, replacement=None):
            return json.dumps(dict(decision=decision, replacement=replacement, evidence="慢开始",
                                   basis="两段翻倍即两个二相加，得到四段。"))

        with patch("knowterra.lesson_generation.complete", side_effect=service), patch(
                "knowterra.lesson_script.complete", side_effect=service), patch(
                "knowterra.lesson_verification.complete", side_effect=[verdict("repair", "2×2=4"), verdict("pass")]):
            result = generate_lesson(Settings(scripted_lessons=True, url="http://model.invalid", model="mock"),
                                     "p", _sample_node("m"), _sample_material("m"), {}, separate_practice=True,
                                     on_page_ready=lambda p,*_: seen.update({p.id: p.blocks[0].model_dump()}))
        self.assertEqual(result.status, "ready")
        self.assertIn("2×2=4", seen["formal-2"]["text"])
        self.assertEqual(result.generation_stats.verification_calls, 2)
        self.assertEqual(result.generation_stats.verified_repairs, 1)
        self.assertEqual(len(seen), 5)

    def test_teacher_rewrite_rejects_new_contradictions_without_touching_original(self):
        page = screen(paragraph("3+2=5。"))
        lesson = Lesson(pages=[page])
        original = lesson.model_dump_json()
        for value in ("3+2=6。", "正确结果为 3+2=5。"):
            body = dict(title=page.title, introduction=page.introduction, claim=page.claim, block_texts={"0":value})
            with patch("knowterra.quality.complete", return_value=json.dumps(body)):
                if "6" in value:
                    with self.assertRaises(ModelError):
                        regenerate_page(Settings(), lesson, page.id)
                else:
                    revised = regenerate_page(Settings(), lesson, page.id)
                    self.assertEqual(revised.pages[0].blocks[0].text, value)
            self.assertEqual(lesson.model_dump_json(), original)
