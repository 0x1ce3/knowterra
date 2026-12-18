"""Review one teaching action without losing late evidence or paying once per screen."""
import json
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from knowterra.lesson_teaching import delivery_advisories
from knowterra.lesson_verification import Verification
from knowterra.model import ModelError, Settings
from knowterra.quality import regenerate_page
from knowterra.schema import GenerationStats, Lesson, continuation_page_id
from test_lesson_reading import issues, paragraph, screen, walk
from test_lesson_verification import CODE, LONG


def part(index, *blocks, kind="formal", **kwargs):
    root = f"{kind}-1"
    pid = root if index == 1 else continuation_page_id(root, index)
    return screen(*blocks, kind=kind, pid=pid, continuation_of=root if index > 1 else None, **kwargs)


class ContinuationReviewTests(TestCase):
    def test_third_screen_supplies_the_definition_and_the_formula(self):
        start = part(1, paragraph("调用栈就像一摞盘子。"))
        middle = part(2, paragraph("最近压上的盘子最先拿走。"))
        end = part(3, dict(type="formula", title="栈深度", latex="s=1",
                           text="调用栈是保存未完成调用的结构。盘子不代表地址。因为只有第一次调用，s 取 1。" + LONG))
        guide = SimpleNamespace(level="leaf", modes={"a": ("formula",)})
        script = SimpleNamespace(beats=[SimpleNamespace(action="formal", fact_ids=["a"])])
        pages = [start, middle, end]
        self.assertFalse(issues(*pages, prerequisites=["调用栈"]))
        self.assertFalse(delivery_advisories(guide, script, pages))
        for bad_end in (end.model_copy(update={"degraded": True}),
                        end.model_copy(update={"id": "formal-2", "continuation_of": None})):
            bad = [start, middle, bad_end]
            self.assertIn("先备知识", issues(*bad, prerequisites=["调用栈"]))
            self.assertIn("未检出公式块", delivery_advisories(guide, script, bad)[0])
        jump = part(4, walk("进入下一个函数。", "显然到达终点。"))
        self.assertIn(jump.id + "：初读核对 · 推理跳步", issues(*pages, jump))

    def test_pointer_order_check_crosses_a_continuation_boundary(self):
        save, move = "保存原来的 p。", "将 p 移到后继。"
        for first, second, valid in [(save, move, True), (move, save, False)]:
            start = part(1, paragraph(LONG))
            middle = part(2, walk("确认指针有效。", first), code=CODE)
            end = part(3, walk(second, "再次检查指针。"))
            gate = Verification(Settings(), GenerationStats(), [])
            with patch("knowterra.lesson_verification.complete") as call:
                result = gate.check(end, {}, [start, middle], "沿链表访问")
                call.assert_not_called()
            if valid:
                self.assertIs(result, end)
            else:
                self.assertIsNone(result)
                self.assertIn(end.id + "：正文复核 · 指针步骤冲突", gate.flags[-1])
                # Different procedures must remain independent.
                end.blocks[0].title = "另一段算法"
                self.assertIs(gate.check(end, {}, [start, middle], "访问"), end)

    def test_check_late_instruction_against_code_shown_only_on_the_first_screen(self):
        node = SimpleNamespace(title="指针", summary="按原码确认执行顺序。")
        for text, wrong in [("先保存旧的 p，再让 p 指向后继。", False),
                            ("先让 p 指向后继，再保存旧的 p。", True)]:
            pages = [part(1, paragraph(LONG), code=CODE), part(2, paragraph("检查是否有后继。")),
                     part(3, paragraph(text))]
            gate = Verification(Settings(), GenerationStats(), [])
            result = gate.screens(pages, {}, [], "访问", node, 1, retained_ids=set())
            self.assertEqual(result[-1].placeholder, wrong)
            self.assertIsNone(result[-1].code)
            if wrong:
                self.assertIn(result[-1].id + "：正文复核 · 指针次序", gate.flags[-1])

    def test_withheld_final_screen_keeps_its_anchor_and_rejects_a_wrong_result(self):
        pages = [part(1, paragraph("开始计数。")), part(2, paragraph("起点为三。"))]
        node = SimpleNamespace(title="移位", summary="在起点增加两个位置。")
        sources = {("intro", 1): "3+2=5"}
        for value, wrong in [(5, False), (6, True)]:
            end = part(3, paragraph(LONG + f"3+2={value}。"))
            gate = Verification(Settings(), GenerationStats(), [])
            result = gate.screen(end, sources, pages, "加法", node, 1)
            self.assertEqual(result.placeholder, wrong)
            self.assertEqual((result.id, result.continuation_of, result.sources), (end.id, end.continuation_of, end.sources))
            Lesson(pages=[*pages, result], status="partial" if wrong else "ready")
            if wrong:
                self.assertIn(end.id + "：正文复核 · 原式冲突", gate.flags[-1])

    def test_multiple_risks_do_not_gain_repair_calls_when_split(self):
        cfg = Settings(model="mock", url="https://example.invalid", key="mock")
        node = SimpleNamespace(title="列式", summary="检查每个等式。")
        for outputs, expected in [((5, 9), [False] * 4), ((6, 8), [False, True, False, True])]:
            pages = [part(1, paragraph("比较两次向前移动。")), part(2, paragraph(f"3+2={outputs[0]}。")),
                     part(3, paragraph(LONG)), part(4, paragraph(f"5+4={outputs[1]}。"))]
            gate = Verification(cfg, GenerationStats(), [])
            with patch("knowterra.lesson_verification.complete") as call:
                result = gate.screens(pages, {("intro", 1): "两次移动。"}, [], "比较", node, 1, retained_ids=set())
                call.assert_not_called()
            self.assertEqual([p.placeholder for p in result], expected)
            self.assertEqual([p.id for p in result], [p.id for p in pages])
            self.assertEqual(gate.stats.withheld_pages, sum(expected))
            if any(expected):
                for page in (pages[1], pages[3]):
                    self.assertTrue(any(note.startswith(page.id + "：") for note in gate.flags))

    def test_repair_between_kept_pages_checks_its_right_edge_without_rewriting_neighbors(self):
        node = SimpleNamespace(title="指针", summary="按原码确认执行顺序。")
        save, move = "保存原来的 p。", "将 p 移到后继。"
        for first, second, valid in [(save, move, True), (move, save, False)]:
            pages = [part(1, paragraph(LONG), code=CODE), part(2, walk("确认指针有效。", first)),
                     part(3, walk(second, "再次检查指针。"))]
            gate = Verification(Settings(), GenerationStats(), [])
            retained = {p.id: p.model_dump_json() for p in pages[::2]}
            result = gate.screens(pages, {}, [], "访问", node, 1, retained_ids=set(retained))
            self.assertEqual(result[1].placeholder, not valid)
            self.assertEqual({p.id: p.model_dump_json() for p in result[::2]}, retained)
            if not valid:
                self.assertIn(pages[1].id + "：正文复核 · 指针步骤冲突", gate.flags[-1])

    def test_teacher_rewrite_cannot_break_the_next_screen_or_rewrite_it(self):
        pages = [part(1, paragraph(LONG), code=CODE), part(2, walk("读出当前结点。", "检查后继。")),
                 part(3, walk("保存原来的 p。", "将 p 移到后继。"))]
        lesson = Lesson(pages=pages)
        before = lesson.model_dump_json()
        middle = pages[1]
        for change, valid in [("确认当前地址仍然有效。", True), ("将 p 移到后继。", False)]:
            body = dict(title=middle.title, introduction=middle.introduction, claim=middle.claim,
                        block_texts={"0": ["读出当前结点。", change]})
            with patch("knowterra.quality.complete", return_value=json.dumps(body)) as call:
                if valid:
                    revised = regenerate_page(Settings(), lesson, middle.id)
                    self.assertEqual(revised.pages[1].blocks[0].steps[-1].text, change)
                    self.assertEqual(revised.pages[::2], pages[::2])
                else:
                    with self.assertRaises(ModelError):
                        regenerate_page(Settings(), lesson, middle.id)
                call.assert_called_once()
                self.assertEqual(lesson.model_dump_json(), before)

    def test_one_grounded_check_for_all_screens_and_no_second_reserve(self):
        cfg = Settings(model="mock", url="https://example.invalid", key="mock")
        sources = {("intro", 1): "节奏组合", ("intro", 2): "说明" * 700 + "两个八分音符合计一拍"}
        verdict = dict(decision="pass", basis="两个半拍合为一拍", evidence="八分音符合计",
                       checks=[dict(case="两个半拍", result="合计为一拍", supported=True)], replacement=None)
        for quote, valid in [("八分音符合计", True), ("八分音符三拍", False)]:
            gate = Verification(cfg, GenerationStats(verification_calls=2), [])
            pages = [part(1, paragraph("一拍分成两半。")), part(2, paragraph("取两个半拍。")),
                     part(3, paragraph("两个八分音符合计必然为一拍。"))]
            # Local pagination may preserve the same source-list object.
            for p in pages[1:]:
                p.sources = pages[0].sources
            with patch("knowterra.lesson_verification.supports_maas_lesson_streaming", return_value=True), \
                    patch("knowterra.lesson_verification.complete",
                          return_value=json.dumps(dict(verdict, evidence=quote))) as call:
                self.assertEqual(gate.verify_application(pages, sources, "节拍"), valid)
                request = json.loads(call.call_args.args[1][1]["content"])
                self.assertEqual(request["待证断言"], ["两个八分音符合计必然为一拍。"])
                self.assertEqual(len(request["页内情境（待核，不可作证据）"]), 3)
                if not valid:
                    self.assertIn(pages[-1].id, gate.flags[-1])
                for p in pages:
                    self.assertEqual([r.page for r in p.sources], [1, 2] if valid else [1])
                Lesson.model_validate({"pages": [p.model_dump() for p in pages]})
                self.assertFalse(gate.verify_application([pages[-1]], sources, "节拍"))
                call.assert_called_once()
