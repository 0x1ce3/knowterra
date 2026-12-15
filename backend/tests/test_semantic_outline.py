"""Offline contracts for concept-led outlines. No course-specific imports."""
import json
import unittest
from unittest.mock import patch

from knowterra import model
from knowterra.schema import SourcePage
from knowterra.semantic_outline import chapter_header, teaching_units
from knowterra.store import MaterialRecord


def deck(*texts, key="intro"):
    return MaterialRecord(key.lower(), key + ".pptx", "pptx", [
        SourcePage(number=i, text=text) for i, text in enumerate(texts, 1)])


def node(key, title, pages, level="leaf", parent=None, heading=None):
    return dict(id=key, title=title, level=level, summary="独立目标 " + title,
                parent_id=parent, source_pages=pages, headings=[heading] if heading else [])


def draft(*nodes):
    return dict(title="课程", description="原始分类", edges=[],
                regions=[dict(id="r", title="教材主题", summary="路线", nodes=nodes)])


def generate(materials, *responses):
    with patch.object(model, "complete", side_effect=list(map(json.dumps, responses))) as calls:
        course = model.generate_project(model.Settings(), materials)
    return course, calls


class SemanticOutlineTests(unittest.TestCase):
    def rejects(self, material, raw, reason):
        with self.assertRaisesRegex(model.ModelError, reason):
            generate([material], raw, raw)

    def test_split_and_join_use_chapter_content_not_filenames(self):
        items = [deck("目录\n第1章 树\n第2章 图", "第1章 树", "第2章 图", key="chapter99"),
                 deck("第2章 图", "最短路径", key="unrelated")]
        result, calls = generate(items,
            draft(node("t", "树", [1], "chapter"), node("a", "树高", [2], parent="t")),
            draft(node("g", "图", [3], "chapter"), node("b", "最短路径", [4, 5], parent="g")),
            {"domains": [{"title": "课程", "chapter_ids": ["ppt-1-1-t", "ppt-2-1-g"]}], "title": "课程"})
        self.assertEqual(calls.call_count, 3)
        self.assertEqual([m.title for m in result.exploration_map.children], ["树", "图"])
        refs = result._nodes_by_id()["ppt-2-2-b"].source_refs
        self.assertEqual([(r.material_id, r.page) for r in refs], [("unrelated", 1), ("unrelated", 2)])
        self.assertNotIn("chapter99", calls.call_args_list[0].args[1][1]["content"])

    def test_multiple_chapters_in_a_single_deck_and_split_header(self):
        items = [deck("Chapter 1\nOptics", "薄透镜", "第2章 波动", "衍射")]
        course, _ = generate(items,
            draft(node("c", "光学", [1], "chapter"), node("a", "薄透镜", [2], parent="c")),
            draft(node("c", "波动", [3], "chapter"), node("b", "衍射", [4], parent="c")), {})
        self.assertEqual([m.title for m in course.exploration_map.children], ["光学", "波动"])

    def test_distinct_units_and_ambiguous_chapter_lists(self):
        self.assertIsNone(chapter_header("Chapter 3.1 Graphs"))
        self.assertIsNone(chapter_header("第1章介绍了树的概念。"))
        self.assertIsNone(chapter_header("目录\n第1章 树\n第2章 图"))
        index, _ = model._build_material_source_index([
            deck("Chapter4. Trees", "Chapter4. Graphs", "Chapter 5. Graphs")])
        self.assertEqual([u.title for u in teaching_units(index)], ["Trees", "Graphs", "Graphs"])

    def test_same_page_and_duplicated_number_keep_independent_targets(self):
        first, second = "5.2 Binary Tree ADT", "5.2 Binary Tree Traversals"
        m = deck(f"Chapter 5. Binary Trees\n{first}\n{second}")
        a = node("a", "二叉树抽象数据类型", [1], heading=first)
        b = node("b", "二叉树遍历", [1], heading=second)
        result, _ = generate([m], draft(a, b))
        self.assertEqual(result._nodes_by_id()["b"].outline_headings, [second])
        self.rejects(m, draft(a), "原目录未绑定")
        self.rejects(m, draft(a, {**b, "headings": [first]}), "重复挂载")
        self.rejects(m, draft({**a, "headings": [first, second]}), "不同目录目标")
        self.rejects(m, draft(a, {**b, "headings": ["5.2 伪造"]}), "原目录中找不到")

    def test_exact_parent_classification(self):
        m = deck("目录\n1.1 传播模型\n1.1.1 单缝衍射\n1.2 波粒二象性")
        a = node("a", "传播模型", [1], "section", heading="1.1 传播模型")
        b = node("b", "单缝衍射", [1], parent="a", heading="1.1.1 单缝衍射")
        c = node("c", "波粒二象性", [1], "section", heading="1.2 波粒二象性")
        result, _ = generate([m], draft(a, b, c))
        self.assertEqual(result.ancestors("b")[0].id, "a")
        self.rejects(m, draft(a, {**b, "parent_id": "c"}, c), "必须属于")

    def test_unnumbered_classification_and_feedback(self):
        m = deck("本章目录\n弹性碰撞\n非弹性碰撞")
        a = node("a", "弹性碰撞", [1], heading="弹性碰撞")
        b = node("b", "非弹性碰撞", [1], heading="非弹性碰撞")
        result, calls = generate([m], draft(a), draft(a, b))
        self.assertIn("非弹性碰撞", calls.call_args.args[1][-1]["content"])
        self.assertEqual(len(result._nodes_by_id()), 2)

    def test_title_only_cover_is_linked_without_swallowing_content(self):
        good = draft(node("a", "相位差", [2]))
        good["title"] = "波的叠加"
        result, calls = generate([deck("3.2 波的叠加", "相位差")], good)
        self.assertEqual(calls.call_count, 1)
        self.assertEqual(result._nodes_by_id()["a"].source_pages, [1, 2])
        self.rejects(deck("3.2 波的叠加\n干涉条件", "相位差"), good, "来源未归属")

    def test_channel_normalization_preserves_explicit_grouping(self):
        unit = model.Unit(("1", "波动"), {10: (None, None)})
        child = node("b", "相位", [11], parent="a")
        raw = json.loads(json.dumps(draft(child)))
        raw["regions"][0].update(id="a", title="波动")
        model._normalize_chapter_container(raw, unit)
        self.assertEqual(raw["regions"][0]["nodes"][0]["source_pages"], [10])
        flat = {"regions": [node("a", "波动", [10], "chapter"), child]}
        model._normalize_chapter_container(flat, unit)
        self.assertEqual(flat["regions"][0]["nodes"][1], child)
        other = draft(node("b", "相位", [11], parent="missing"))
        model._normalize_chapter_container(other, unit)
        self.assertEqual(len(other["regions"][0]["nodes"]), 1)

    def test_no_index_missing_last_page_requires_retry(self):
        m = deck("光电效应", "逸出功", "反向截止电压")
        a = node("a", "光电效应", [1, 2])
        b = node("b", "反向截止电压", [3])
        self.rejects(m, draft(a), "来源未归属.*3")
        result, calls = generate([m], draft(a), draft(a, b))
        self.assertIn("来源未归属", calls.call_args.args[1][-1]["content"])
        self.assertIsNone(result.exploration_map)

    def test_guide_cannot_hide_media_formula_or_code(self):
        for example in ("", "int count(Tree t) {", r"\frac{1}{2}"):
            m = deck("研究方法", example, "对照实验")
            m.pages[1].visual_only = not example
            a = node("course", "研究方法", [1, 2], "chapter")
            b = node("compare", "对照实验", [3], parent="course")
            self.rejects(m, draft(a, b), "需要关联到具体知识点")
            result, _ = generate([m], draft(a, {**b, "source_pages": [2, 3]}))
            self.assertEqual(result._nodes_by_id()["compare"].source_refs[0].page, 2)

    def test_no_filename_page_buckets_or_pointless_layers(self):
        m = deck("二叉树", key="Chapter5-1")
        for title in ["第 1–10 页", "Chapter5-1", "Chapter5-1.pptx", "概述", "内容"]:
            self.rejects(m, draft(node("a", title, [1])), "具体知识概念")
        a = node("a", "二叉树", [1], "chapter")
        self.rejects(m, draft(a, node("b", "二叉树", [1], parent="a")), "父子同名")
        result, _ = generate([m], draft(a, node("b", "二叉搜索树", [1], parent="a")))
        self.assertEqual(result.ancestors("b")[0].title, "二叉树")

    def test_distinguish_identical_names_under_different_parents(self):
        a = node("a", "顺序表", [1], "section")
        b = node("b", "链表", [1], "section")
        child = node("i", "插入", [1], parent="a")
        other = node("j", "插入", [1], parent="b")
        result, _ = generate([deck("对比")], draft(a, b, child, other))
        self.assertEqual(result.ancestors("j")[0].id, "b")
        self.rejects(deck("对比"), draft(a, b, child, {**other, "parent_id": "a"}), "重复节点")

    def test_storage_partitions_never_generate_landing_maps(self):
        nodes = [node("ch", "信号处理", [1], "chapter")]
        nodes.extend(node(f"s{i}", f"滤波方案 {i}", [1], parent="ch") for i in range(31))
        raw = draft(*nodes)
        raw["edges"] = [dict(source="s1", target="s28", label="比较")]
        result, _ = generate([deck("信号处理")], raw)
        self.assertEqual(len(result.regions), 2)
        self.assertEqual(len(result.exploration_map.children), 1)
        branch = result.exploration_map.children[0]
        self.assertEqual(branch.node_ids, [n["id"] for n in nodes])
        self.assertEqual(branch.children, [])
        self.assertEqual(result.edges[0].target, "s28")

    def test_full_text_or_explicit_capacity_error(self):
        index, _ = model._build_material_source_index([deck("甲" * 32000 + "不可漏掉", "乙")])
        first, _, tail = model._file_outline_context(index)
        self.assertEqual((first + tail).count("甲"), 32000)
        self.assertIn("不可漏掉", tail)
        with patch.object(model, "complete") as request, self.assertRaisesRegex(model.ModelError, "容量"):
            model.generate_project(model.Settings(), [deck("甲" * 110000)])
        request.assert_not_called()

    def test_semantic_family_keeps_sources_order_and_dependencies(self):
        files = [deck(f"第{i}章 {title}", title+"的解释", key=f"d{i}")
                 for i, title in enumerate(["背景", "折射", "反射", "电场"], 1)]
        drafts = [draft(node("c", title, [2*i-1], "chapter"),
                        node("t", title+"定律", [2*i], parent="c"))
                  for i, title in enumerate(["背景", "折射", "反射", "电场"], 1)]
        group = dict(title="光的传播", relation="shared_concept", summary="光在介质分界面上会怎样传播？",
                     chapter_ids=["ppt-3-1-c", "ppt-2-1-c"], evidence_ids=["ppt-2-2-t", "ppt-3-2-t"])
        result, calls = generate(files, *drafts, dict(domains=[group], edges=[
            dict(source="ppt-1-2-t", target="ppt-2-2-t", label="先修")]))
        roots = result.exploration_map.children
        self.assertEqual([m.title for m in roots], ["背景", "光的传播", "电场"])
        self.assertEqual([m.title for m in roots[1].children], ["折射", "反射"])
        self.assertEqual([n.title for n in result.ancestors("ppt-3-2-t")], ["光的传播", "反射"])
        sources = result._nodes_by_id()[roots[1].id].source_refs
        self.assertEqual({r.material_id for r in sources}, {"d2", "d3"})
        self.assertEqual([(r.material_id, r.page) for r in sources[:2]], [("d2", 2), ("d3", 2)])
        self.assertEqual(len(result.edges), 1)
        self.assertEqual(calls.call_count, 5)
        messages = calls.call_args.args[1]
        self.assertIn("shared_problem", messages[0]["content"])
        self.assertEqual(json.loads(messages[1]["content"])[3]["chapter_id"], "ppt-2-1-c")

    def test_no_group_by_dependency_unknown_duplicate_or_missing_evidence(self):
        from knowterra.semantic_outline import knowledge_domains
        chapters = {k: model.Node(id=k, title=k, level="chapter", summary=k, source_pages=[1]) for k in "abc"}
        owners = {"p":"a", "q":"b", "r":"c"}
        group = dict(title="传播", summary="共同分析波的传播", relation="shared_problem",
                     chapter_ids=["a","b"], evidence_ids=["p","q"])
        def accepted(*groups):
            return knowledge_domains(list(groups), chapters, owners, ["物理"])
        self.assertEqual(accepted(group)[0]["chapter_ids"], ["a","b"])
        for change in [dict(relation="prerequisite"), dict(relation="application"),
                       dict(title="物理"), dict(title="a"), dict(title="第 1–5 页"),
                       dict(chapter_ids=["a","missing"]), dict(chapter_ids=["a","a"]),
                       dict(evidence_ids=["p"]), dict(evidence_ids=["p","r"]), dict(evidence_ids=["p",{}])]:
            with self.subTest(change=change):
                self.assertFalse(accepted({**group, **change}))
        other = dict(group, title="光学", chapter_ids=["b","c"], evidence_ids=["q","r"])
        self.assertEqual(accepted(group, other), accepted(other, group))
        self.assertFalse(accepted(group, other))
        self.assertFalse(accepted(group, dict(chapter_ids=["a"])))
        self.assertTrue(accepted(group, dict(chapter_ids=["c"])))
