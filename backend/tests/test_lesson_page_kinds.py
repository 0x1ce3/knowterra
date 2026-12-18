import unittest

from pydantic import ValidationError

from backend.knowterra.schema import Lesson, LessonPage, LessonPageKind, Node


def pages(*kinds: LessonPageKind | None) -> list[dict]:
    return [
        {"id": f"page-{index}", "title": "观察下标", "introduction": "先找到父节点的位置。",
         "kind": kind, "sources": [{"material_id": "slides", "page": 3}]}
        for index, kind in enumerate(kinds)
    ]


class LessonPageKindTests(unittest.TestCase):
    def test_requires_kind_order_and_single_opening_and_close(self):
        with self.assertRaisesRegex(ValidationError, "按规定顺序"):
            Lesson.model_validate({"pages": pages("formal", "hook", "demo")})
        for repeated in (("hook", "hook"), ("close", "close")):
            with self.subTest(repeated=repeated), self.assertRaisesRegex(ValidationError, "最多出现"):
                Lesson.model_validate({"pages": pages(*repeated)})
        lesson = Lesson.model_validate({"pages": pages("formal", "formal", "demo", "demo")})
        self.assertEqual([page.kind for page in lesson.pages], ["formal", "formal", "demo", "demo"])

    def test_close_must_be_last_and_formula_in_intuition_only_warns(self):
        for following in ("demo", None):
            with self.subTest(following=following), self.assertRaisesRegex(ValidationError, "收束页必须"):
                Lesson.model_validate({"pages": pages("hook", "close", following)})
        for fields in (
            {"blocks": [{"type": "formula", "title": "编号", "latex": "2i", "text": "左孩子的位置。"}]},
            {"latex": "2i"},
        ):
            with self.subTest(fields=fields), self.assertLogs("backend.knowterra.schema", level="WARNING") as log:
                page = LessonPage.model_validate({**pages("intuition")[0], **fields, "claim": "先理解编号。"})
                self.assertEqual(page.kind, "intuition")
                self.assertEqual(page.claim, "先理解编号。")
            self.assertIn("含公式或 LaTeX", log.output[0])

    def test_long_lessons_keep_level_minima_and_legacy_lessons_still_load(self):
        base = {"id": "index", "title": "下标", "summary": "通过下标看父子关系。",
                "source_refs": [{"material_id": "slides", "page": 3}]}
        kinds = ("hook", *["intuition"] * 2, *["formal"] * 6, *["demo"] * 4,
                 "counter", "counter", "transfer", "transfer", "close")
        for level, minimum in (("domain", 3), ("chapter", 4), ("section", 6), ("leaf", 3)):
            with self.subTest(level=level):
                for size in (minimum, len(kinds)):
                    node = Node.model_validate({**base, "level": level, "lesson": {"pages": pages(*kinds[:size])}})
                    self.assertEqual([p.kind for p in node.lesson.pages], list(kinds[:size]))
                with self.assertRaisesRegex(ValidationError, f"{level} 层微课至少须有 {minimum} 页"):
                    Node.model_validate({**base, "level": level, "lesson": {"pages": pages(*kinds[:minimum-1])}})
        legacy = {"lesson": {"pages": [{**pages(None)[0], "stage": "why"}]}}
        old_node = Node.model_validate({**base, **legacy})
        self.assertEqual(old_node.level, "leaf")
        self.assertIsNone(old_node.lesson.pages[0].kind)
        self.assertEqual(old_node.lesson.pages[0].stage, "why")
