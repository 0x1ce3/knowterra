"""Offline checks for independent goals, source-bound explanations and lazy generation."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from knowterra.course_audit import course_audit, coverage_advisories, inventory, page_checklist
from knowterra.lesson_generation import generate_lesson, _lesson_content_fingerprint
from knowterra.model import Settings
from knowterra.schema import Lesson
from test_maas_routing_and_cache import _make_mock_responder, _sample_material, _sample_node
from test_semantic_outline import deck, draft, generate, node


def panel(text, title, body=None, source=1, **attrs):
    materials = [deck(text, "补充材料")]
    definition, _ = generate(materials, draft(node("item", title, [1, 2])))
    target = definition._nodes_by_id()["item"]
    if body is not None:
        page = dict(id="p", title=title, introduction=title,
                    sources=[dict(material_id="intro", page=source)],
                    blocks=[dict(type="text", title=title, text=body)])
        target.lesson = Lesson.model_validate({"pages": [{**page, **attrs}]})
    return {x["text"]: x for x in course_audit(materials, definition)["items"] if x["page"] == 1}


class TeachingCoverageTests(TestCase):
    def test_parallel_terms_and_teacher_summary_are_not_equivalent_to_teaching(self):
        items = panel("条件：连续性、单值性、有限性", "连续性与单值性",
                      "连续性要求函数在相邻位置的取值平滑衔接。单值性。")
        self.assertEqual(items["连续性"]["lesson_status"], "evidence")
        self.assertEqual(items["连续性"]["lesson_page"], "p")
        self.assertEqual(items["单值性"]["lesson_status"], "mention")
        self.assertEqual(items["有限性"]["status"], "uncovered")
        self.assertEqual(items["有限性"]["lesson_status"], "missing")

    def test_pending_not_missing_and_quiz_or_wrong_source_cannot_certify(self):
        self.assertEqual(panel("连续性", "连续性")["连续性"]["lesson_status"], "pending")
        for kwargs in (dict(source=2), dict(placeholder=True), dict(degraded=True),
                       dict(blocks=[dict(type="prediction", title="连续性", question="连续性是什么意思？",
                                         options=["甲","乙"], answer_index=0, explanation="连续性表示不能突变。")])):
            item = panel("连续性", "连续性", "连续性表示邻近的函数值不会发生跳变。", **kwargs)["连续性"]
            self.assertEqual(item["lesson_status"], "missing")

    def test_alias_must_be_explicit_and_preserve_distinct_qualifiers(self):
        items = panel("Min-heap(小顶堆): smallest first\nMax-heap(大顶堆): largest first", "小顶堆",
                      "小顶堆要求父结点不大于任何一个孩子。")
        self.assertEqual(items["Min-heap"]["alias"], "小顶堆")
        self.assertEqual(items["Min-heap"]["lesson_status"], "evidence")
        self.assertEqual(items["Max-heap"]["status"], "uncovered")
        self.assertEqual(items["Max-heap"]["line"], 2)
        self.assertEqual(panel("散列，又称哈希。", "哈希")["散列"]["status"], "matched")
        self.assertNotIn("alias", inventory([deck("树形结构（有序树）")])[0])

    def test_english_heading_requires_translation_evidence(self):
        item = panel("Breadth First Search Tree (BFS Tree)", "广度优先搜索")["Breadth First Search Tree"]
        self.assertEqual(item["status"], "translation")
        self.assertEqual(item["alias"], "BFS Tree")
        self.assertEqual(panel("Find an element", "查找元素")["Find an element"]["status"], "translation")

    def test_substring_is_not_a_goal(self):
        for term, longer in [("速度", "加速度"), ("连续性", "非连续性"), ("平衡树", "非平衡树")]:
            item = panel("条件："+term, longer, longer+"表示需要另作解释的概念。")[term]
            self.assertNotEqual(item["status"], "matched")
            self.assertEqual(item["lesson_status"], "missing")

    def test_same_page_number_in_another_file_cannot_supply_body(self):
        files = [deck("连续性",key="a"),deck("连续性",key="b")]
        d, _ = generate(files, draft(node("x","连续性",[1])), draft(node("y","连续性",[2])), {})
        for n in d._nodes_by_id().values():
            if n.level == "leaf" and n.source_refs[0].material_id == "a":
                n.lesson = Lesson.model_validate({"pages":[dict(id="p", title="定义", introduction="条件",
                    sources=[dict(material_id="a", page=1)], blocks=[dict(type="text", title="定义",
                    text="连续性表示函数值在这里不能突然跳变。")])]})
        rows = course_audit(files, d)["items"]
        self.assertEqual({i["material_id"]:i["lesson_status"] for i in rows}, {"a":"evidence","b":"pending"})

    def test_long_enumeration_kept_by_audit_without_growing_prompt_forever(self):
        names = [name+"条件" for name in "甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥"]
        m = deck("条件："+"、".join(names))
        self.assertEqual([x["text"] for x in inventory([m])], names)
        hints = page_checklist(m.pages[0])
        self.assertLessEqual(len(hints), 13)
        self.assertIn("全文", hints[-1])

    def test_terms_beyond_hint_budget_are_still_checked_against_body(self):
        names = [a+b+"条件" for a in "甲乙丙丁戊己庚辛壬癸" for b in "子丑寅卯辰巳午未申酉戌亥"]
        text = "条件：" + "、".join(names)
        m = deck(text)
        self.assertEqual([x["text"] for x in inventory([m])], names)
        hints = page_checklist(m.pages[0])
        self.assertNotIn(names[-1], hints)
        n = _sample_node("m")
        n.title = names[-1]
        lesson = Lesson.model_validate({"pages":[dict(id="p", title="示例", introduction="示例",
            sources=[dict(material_id="m", page=1)], blocks=[dict(type="text", title="定义", text="其他内容")])]})
        flags = coverage_advisories(n, lesson, [dict(material_id="m", page=1, text=text,
                                                     filename="demo.pdf", 候选目标=hints)])
        self.assertIn(names[-1], flags[0])

    def test_cache_binds_tail_media_and_image(self):
        with TemporaryDirectory() as tmp:
            settings = Settings(database=Path(tmp)/"db", vision=True)
            materials = _sample_material("m")
            page = materials[0].pages[0]
            page.text = "x" * 4100
            def fingerprint():
                return _lesson_content_fingerprint(settings, _sample_node("m"), materials,
                                                   separate_practice=True, project_id="p")[0]
            keys = [fingerprint()]
            page.text += "重要条件"
            keys.append(fingerprint())
            page.media = ["figure"]
            keys.append(fingerprint())
            png = Path(tmp)/"course-assets/p/m/1.png"
            png.parent.mkdir(parents=True)
            for image in (b"one", b"two"):
                png.write_bytes(image)
                keys.append(fingerprint())
            self.assertEqual(len(set(keys)), 5)

    def test_hints_only_use_requested_pages_no_extra_calls_and_preview_first(self):
        materials = _sample_material("m")
        page = materials[0].pages[0]
        page.text += "\n" + "x" * 4096 + "\n条件：慢开始、拥塞避免、超时恢复"
        materials.append(deck("不可串入的其他课件", key="other"))
        n = _sample_node("m")
        n.summary += "，包括超时恢复。"
        calls, events = [], []
        mock = _make_mock_responder("m", 1, [])
        def respond(config, messages):
            payload = json.loads(messages[1]["content"])
            calls.append(payload)
            events.append(payload.get("本拍目标","模型"))
            return mock(config, messages)
        with patch("knowterra.lesson_generation.complete", side_effect=respond), \
             patch("knowterra.lesson_script.complete", side_effect=respond):
            result = generate_lesson(Settings(scripted_lessons=True), "proj", n, materials, {},
                                     separate_practice=True, on_page_ready=lambda pg,*_:events.append(pg.id))
        self.assertEqual(result.status, "ready")
        self.assertTrue(result.practice_pending)
        self.assertNotIn("不可串入", str(calls))
        self.assertIn("超时恢复", calls[0]["课件依据"][0]["lines"][-1]["text"])
        self.assertIn("超时恢复", calls[0]["课件依据"][0]["候选目标"])
        self.assertIn("超时恢复", calls[1]["课件出处"][0]["候选目标"])
        delivered = [p for p in calls if "本拍课件" in p]
        self.assertEqual(len(delivered), 5)
        self.assertEqual(sum("超时恢复" in p["本拍课件"][0].get("候选目标", []) for p in delivered), 1)
        self.assertLess(events.index("hook-1"), events.index("说明慢开始与拥塞避免规则"))
        self.assertTrue(any("超时恢复" in msg for msg in result.review_flags))
        # Each of the two predictions is solved independently and its rationale checked.
        self.assertEqual(sum("选项" in p for p in calls), 4)
        self.assertEqual(len(calls), 2 + 5 + 2 * 2)
