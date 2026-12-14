"""Paired C.5 fixtures. PNG headers simulate sizes, not live image recognition."""
import base64
import struct
from unittest import TestCase

from knowterra.lesson_checks import inspect_page
from knowterra.lesson_generation import EvidenceFact, _resolve_code_lines
from knowterra.lesson_media import bind_media
from knowterra.lesson_verification import Verification
from knowterra.model import Settings
from knowterra.schema import GenerationStats
from test_lesson_reading import REF, paragraph, screen, walk
from test_lesson_verification import CODE, LONG, TREE

KEY = ("intro", 1)
PNG = base64.b64encode(struct.pack(">8sI4sII", b"\x89PNG\r\n\x1a\n", 13, b"IHDR", 800, 400)).decode()
CURRENT = dict(kind="current", points=dict(origin=[20, 60], tip=[60, 60], field=[40, 20]))
IMAGE = dict(kind="tree", root="B", children=TREE["children"], points=dict(A=[20, 80], B=[50, 20], C=[80, 80]))


def read(diagram, *blocks, text=LONG, png=PNG):
    page = screen(*blocks, intro=text, images=[dict(source=REF, caption="对照原图")])
    fact = EvidenceFact(id="fig", kind="figure", detail="对照图中对象", source=REF, diagram=diagram)
    flags = []
    bind_media(page, [EvidenceFact.model_validate_json(fact.model_dump_json())], {KEY: png}, flags)
    return page


class LessonMediaTests(TestCase):
    def test_source_offsets_cannot_be_forged(self):
        lines = "代码标题\nint x;\nprint(x);\nint x;"
        for raw, expected in [(dict(source_lines=[2, 3]), 2), (dict(text="print(x);"), 3),
                              (dict(text="int x;"), None), (dict(text="x;"), None)]:
            code = dict(source=REF, first_line=42, **raw)
            page = dict(code=code, images=[dict(reading=CURRENT)])
            _resolve_code_lines({"pages": [page]}, {KEY: lines})
            self.assertEqual(code["first_line"], expected)
            self.assertNotIn("reading", page["images"][0])

    def pair(self, valid, bad, rule, source=""):
        self.assertEqual(inspect_page(valid, {KEY: source}), [])
        self.assertIn(rule, [issue.rule for issue in inspect_page(bad, {KEY: source})])

    def test_cross_step_pointer_and_equation(self):
        first, second = "保存原来的 p。", "将 p 移到后继。"
        self.pair(screen(walk(first, second), code=CODE, intro=LONG),
                  screen(walk(second, first), code=CODE, intro=LONG), "指针步骤冲突")
        self.pair(screen(paragraph("3(2x-4)/2+1=7 ⇒ x=4"), intro=LONG),
                  screen(paragraph("3(2x-4)/2+1=7 ⇒ x=5"), intro=LONG), "代回原式")

    def test_check_the_whole_polynomial_not_its_suffix(self):
        for form in ("x²-5x+6=0", "x^2-5x+6=0", "x^{2}-5x+6=0", "x²+x-12=0"):
            self.pair(screen(paragraph(form + " ⇒ x=3"), intro=LONG),
                      screen(paragraph(form + " ⇒ x=4"), intro=LONG), "代回原式")
        self.assertFalse(inspect_page(screen(paragraph("(x+1)²-5x+1=0 ⇒ x=2")), {}))

    def test_left_right_and_modes(self):
        wrong = dict(TREE, children={**TREE["children"], "B": ["C", "A"]})
        self.pair(read(IMAGE, TREE), read(IMAGE, wrong), "媒体冲突")
        self.pair(read(IMAGE, TREE), read(dict(IMAGE, points={**IMAGE["points"], "A": [70, 80]}), TREE), "媒体冲突")
        leaves = dict(TREE, mode="leaves", title="输出所有叶结点")
        self.pair(read(IMAGE, leaves), read(IMAGE, dict(leaves, mode="orders")), "媒体冲突")
        self.pair(read(IMAGE, leaves, paragraph("叶结点输出为 AC")), read(IMAGE, leaves, paragraph("叶结点输出为 ABC")), "树结构")
        stack = dict(TREE, mode="stack", default_order="in")
        for action in ("打印序列", "出栈顺序"):
            self.pair(read(IMAGE, stack, paragraph(action+"为 ABC")), read(IMAGE, stack, paragraph(action+"为 BAC")), "树结构")

    def test_stack_code_print_before_descent_is_not_inorder(self):
        stack = dict(TREE, mode="stack", default_order="in")
        output = 'printf("%d", T->Data);'
        move = 'T=T->Left; } T = Pop(S);'
        prefix = 'while(T){ Push(S,T); /* 模拟 printf(T) */ '
        self.pair(screen(stack, intro=LONG, code=dict(source=REF, text=prefix + move + output)),
                  screen(stack, intro=LONG, code=dict(source=REF, text=prefix + output + move)), "媒体冲突")

    def test_aspect_ratio_and_direction(self):
        page = read(dict(CURRENT, direction="垂直纸面向里", angle=88), paragraph("磁场方向垂直纸面向外"))
        self.assertEqual(page.images[0].reading.angle, 45)
        self.assertEqual(len(page.images[0].notes), 3)
        self.pair(page, read(CURRENT, paragraph("磁场方向垂直纸面向里")), "媒体冲突")
        self.pair(read(CURRENT, paragraph("图上量得夹角约为45°")), read(CURRENT, paragraph("图上量得夹角为90°")), "媒体冲突")
        self.assertFalse(inspect_page(read(CURRENT, paragraph("若电流反向，磁场方向垂直纸面向里。题给夹角为90°。")), {}))
        other = dict(CURRENT, points={**CURRENT["points"], "field": [40, 100]})
        self.assertEqual(read(other).images[0].reading.direction, "垂直纸面向里")
        flat = dict(CURRENT, points={**CURRENT["points"], "field": [40, 60]})
        self.assertIsNone(read(flat).images[0].reading.direction)

    def test_no_invented_coordinates(self):
        for page in [read(CURRENT, png=""), read(CURRENT, png="bad"),
                     read(dict(CURRENT, points={"tip": [20, 50]})),
                     read(dict(CURRENT, points={**CURRENT["points"], "origin": [101, 0]})),
                     read(dict(CURRENT, points={**CURRENT["points"], "field": [20, 60]}))]:
            self.assertIsNone(page.images[0].reading)
            self.assertFalse(page.images[0].notes)

    def test_ratio_three_evidence_conditions_before_preview(self):
        good, bad = "甲是乙的两倍。", "甲是乙的三倍。"
        figure = dict(kind="ratio", relation=good)
        self.pair(read(figure, paragraph("甲相当于两份乙。")), read(figure, paragraph("甲相当于三份乙。")), "倍率冲突")
        self.pair(read(figure, paragraph(good)), read(figure, paragraph(bad)), "倍率冲突")
        self.pair(read(figure, paragraph(good)), read(dict(figure, relation=bad), paragraph(good)), "媒体冲突", good)
        for diagram, source, expected, flag in [(None, "", True, "倍率待核"), (figure, "", True, ""),
                                                 (figure, bad, False, "媒体冲突")]:
            flags = []
            stats = GenerationStats()
            page = read(diagram, paragraph(good))
            result = Verification(Settings(), stats, flags).check(page, {KEY: source}, [], "数量关系")
            self.assertEqual(result is not None, expected)
            self.assertIn(flag, str(flags))
            if diagram and expected:
                self.assertEqual(flags, [])
            self.assertEqual(stats.verification_calls, 0)
