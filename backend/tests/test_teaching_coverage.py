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
        self.assertEqual(items["有限性"]["lesson_status"], "unassigned")
        self.assertEqual(items["有限性"]["node_ids"], [])

    def test_pending_not_missing_and_quiz_or_wrong_source_cannot_certify(self):
        self.assertEqual(panel("连续性", "连续性")["连续性"]["lesson_status"], "pending")
        for kwargs in (dict(source=2), dict(placeholder=True), dict(degraded=True),
                       dict(blocks=[dict(type="prediction", title="连续性", question="连续性是什么意思？",
                                         options=["甲","乙"], answer_index=0, explanation="连续性表示不能突变。")])):
            item = panel("连续性", "连续性", "连续性表示邻近的函数值不会发生跳变。", **kwargs)["连续性"]
            self.assertEqual(item["lesson_status"], "missing")

    def test_verified_goal_without_a_mention_is_missing(self):
        item = panel("速度", "速度", "加速度表示速度随时间变化的快慢。")["速度"]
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
            self.assertEqual(item["lesson_status"], "unassigned")

    def test_list_punctuation_and_nouns_generalize_beyond_the_fixture(self):
        for text in ("性质：自反性，对称性，传递性", "关系的性质：自反性、对称性和传递性",
                     "自反性、对称性以及传递性", "性质:自反性；对称性；传递性"):
            self.assertEqual(page_checklist(deck(text).pages[0]), ["自反性", "对称性", "传递性"])
        self.assertEqual(page_checklist(deck("存储结构：顺序存储和链式存储").pages[0]), ["顺序存储", "链式存储"])
        for text in ("时间与空间的权衡", "当速度改变，物体具有加速度", "Last In, First Out"):
            self.assertEqual(len(inventory([deck(text)])), 1)
        for text in ("图", "栈", "树", "力"):
            self.assertEqual(page_checklist(deck(text).pages[0]), [text])
        self.assertEqual(page_checklist(deck("受力分析\n甲\n乙\n丙").pages[0]), ["受力分析"])

    def test_definition_children_not_synonyms(self):
        self.assertEqual(page_checklist(deck("氢气是一种可燃气体。").pages[0]), ["氢气", "可燃气体"])
        self.assertEqual(page_checklist(deck("策略：先进先出、后进先出").pages[0]), ["先进先出", "后进先出"])
        for verb in ("是指", "定义为", "指的是"):
            text = "速度" + verb + "物体位置随时间的变化率。"
            self.assertEqual(page_checklist(deck(text).pages[0]), ["速度"])
            self.assertEqual(panel(text, "速度", text)["速度"]["lesson_status"], "evidence")
        for title in ("排序（Quicksort）", "查找（Binary Search）", "二叉树（BST）", "树（Binary Tree）"):
            self.assertFalse(any(x.get("alias") for x in inventory([deck(title)])))
        for text, expected in (("栈（Stack）", "Stack"), ("Depth First Search: (深度优先搜索)", "深度优先搜索"),
                               ("Queue（队列）", "队列"), ("Binary Tree (二叉树)", "二叉树"),
                               ("Virtual Reality (VR)", "VR")):
            self.assertEqual(inventory([deck(text)])[0]["alias"], expected)

    def test_code_comments_are_not_semicolon_separated_terms(self):
        page = deck("Elem current; // cursor\ncount++; // more\nelse return false;").pages[0]
        self.assertEqual(page_checklist(page), ["代码待核"])

    def test_paired_inputs_and_question_conditions_are_not_individual_synonyms(self):
        hints = page_checklist(deck("温度和湿度测量值可以计算露点\n能否准确预测下一次降雨？").pages[0])
        self.assertIn("温度和湿度", hints)
        self.assertIn("准确预测", hints)
        self.assertNotIn("温度和湿", hints)

    def test_compound_name_must_match_a_complete_heading(self):
        files = [deck("Datalink")]
        for heading, expected in [("1.2 Data Link", "matched"), ("1.2 Data Link Layer", "translation")]:
            graph, _ = generate(files, draft(node("x", "链路", [1])))
            graph._nodes_by_id()["x"].outline_headings = [heading]
            self.assertEqual(course_audit(files, graph)["items"][0]["status"], expected)

    def test_exam_and_empty_claims_are_not_explanations(self):
        for text in ("连续性是本节课的重要知识点。", "连续性是考试中经常涉及的问题。", "连续性是错误的说法。"):
            self.assertEqual(panel("连续性", "连续性", text)["连续性"]["lesson_status"], "mention")
        for text in ("所谓连续性，就是当自变量趋近该点时，函数值趋近该点的函数值。",
                     "这里所说的连续性要求函数在这里没有突然跳变。"):
            self.assertEqual(panel("连续性", "连续性", text)["连续性"]["lesson_status"], "evidence")

    def test_unassigned_and_ambiguous_never_borrow_sibling_evidence(self):
        for text in (None, "连续性要求邻近的函数值不会突变。"):
            item = panel("条件：连续性、单值性", "单值性", text)["连续性"]
            self.assertEqual((item["node_ids"], item["lesson_status"]), ([], "unassigned"))
            self.assertNotIn("lesson_page", item)
        files = [deck("弹性模量")]
        graph, _ = generate(files, draft(node("x","弹性模量",[1]), node("y","弹性模量的测量",[1])))
        row = course_audit(files, graph)["items"][0]
        self.assertEqual(set(row["node_ids"]), {"x","y"})
        self.assertEqual(row["lesson_status"], "ambiguous")

    def test_unsupported_concept_is_not_routed_to_unrelated_formal_beat(self):
        from knowterra.lesson_generation import _route_checklist
        from knowterra.lesson_script import Beat
        n = _sample_node("m")
        n.title = "单值性"
        beat = Beat(action="formal", purpose="解释单值性与加速度", source_refs=[n.source_refs[0]])
        from types import SimpleNamespace
        src = dict(**n.source_refs[0].model_dump(), 候选目标=["连续性", "速度", "单值性", "图形待核"])
        result = _route_checklist([src], SimpleNamespace(beats=[beat]), {}, n)
        self.assertEqual(result[1][0]["候选目标"], ["单值性", "图形待核"])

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
