"""Local regression contracts; no network, user database or course IDs."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from knowterra import model, lesson_generation as generation
from knowterra.main import create_app
from knowterra.schema import ProjectDefinition, SourcePage
from knowterra.store import MaterialRecord, Store
from knowterra.teaching import (apply_review, binding, classify, evidence_issue, reference_only,
                                source_index, link_orphan_examples)
from knowterra.teaching_repair import repair, rollback

COVER = "数学分析三\n张老师\n某大学 数学学院\n2026年"
BOOK = ["高斯公式\n计算封闭球面外侧通量", "Stokes公式\n光滑曲面边界方向服从右手系\n数学分析 1 / 2"]


def materials(*pages):
    return [MaterialRecord("m", "lesson.pdf", "pdf", [SourcePage(number=i, text=text)
                                                      for i, text in enumerate(pages, 1)])]


def target(i, title, number, **kwargs):
    return dict(id=i, title=title, summary=title + "的主要内容", source_pages=[number],
                source_refs=[dict(page=number, material_id="m")], **kwargs)


def project(*nodes):
    return ProjectDefinition.model_validate(dict(title="课程", description="课程目标", hierarchy_version=2,
        regions=[dict(id="unit", title="学习内容", summary="单元", nodes=nodes)]))


class TeachingTests(unittest.TestCase):
    def test_review_validates_each_excerpt_before_coalescing_a_page(self):
        pages = source_index(materials("只记录可观察行为。对同一事件独立编码，再核对不同意见。"))
        graph = project(target("code", "独立编码", 1, anchor="未经核对的引文"))
        doubts = classify(graph, pages)
        node = doubts["code"]
        first = dict(material_id="m", page=1, quote="对同一事件独立编码")
        second = dict(first, quote="两人必须意见相同")
        answer = dict(id="code", decision="teach", sources=[first, second])
        apply_review(doubts, pages, [answer])
        self.assertEqual(node.teaching_role, "review")
        second["quote"] = "再核对不同意见"
        apply_review(doubts, pages, [answer])
        self.assertEqual(node.teaching_role, "lesson")
        self.assertEqual(node.anchor, first["quote"])
        self.assertEqual(len(node.source_refs), 1)
        self.assertEqual(node.source_pages, [1])

    def test_mirrored_regions_require_identical_ownership(self):
        outline = dict(regions=[dict(id="unit", nodes=["n"])],
                       regions_full=[dict(id="unit", nodes_detail=[target("n", "引入", 1)])])
        conflict = json.loads(json.dumps(outline))
        conflict["regions_full"][0]["nodes_detail"][0]["id"] = "other"
        with self.assertRaises(ValueError):
            model._resolve_node_table(conflict)
        model._resolve_node_table(outline)
        self.assertEqual(outline["regions"][0]["nodes"][0]["title"], "引入")

    def test_definition_anchor_does_not_displace_a_real_example_on_next_page(self):
        pages = source_index(materials("定义：样本中位数是有序序列的中间值",
                                       "五名运动员的个人成绩排序后取第三位。"))
        ex = target("v", "中位数示例", 2, anchor="有序序列的中间值")
        ex["summary"] = "五名运动员的个人成绩排序后，求样本中位数。"
        graph = project(ex)
        self.assertFalse(classify(graph, pages))
        self.assertEqual(graph._nodes_by_id()["v"].source_pages, [1,2])
        ex["summary"] = "取序列中间的数"
        other = project(ex)
        self.assertFalse(classify(other, pages))
        self.assertEqual(other._nodes_by_id()["v"].source_pages, [1])


    def test_unfamiliar_relation_preserves_explanation_without_inventing_dependency(self):
        from knowterra.schema import Edge
        edge = Edge(source="a", target="b", label="两种表示的比较", relation="compare")
        self.assertEqual((edge.relation, edge.label), ("related", "两种表示的比较"))
        with self.assertRaises(ValueError):
            Edge(source="a", target="b", label="比较", relation=[])

    def test_legacy_mismatch_needs_independent_review_and_positive_pair(self):
        ms = materials(*BOOK)
        p = project(target("a","曲面的定向",1),target("b","另一个目标",2))
        a = p._nodes_by_id()["a"]
        a.summary = "光滑曲面边界方向服从右手系"
        pages = source_index(ms)
        self.assertTrue(binding(a,pages)[1])
        self.assertEqual(list(classify(p,pages)),["a"])
        a.source_refs[0].page = 2
        self.assertFalse(binding(a,pages)[1])

    def test_protected_lesson_is_only_a_proposal(self):
        with TemporaryDirectory() as tmp:
            store = Store(Path(tmp) / "test.db", database_url="")
            store.initialize()
            p = project(target("intro", "课程导览", 1), target("topic", "原理", 2))
            intro = p._nodes_by_id()["intro"]
            intro.lesson = generation._source_review_lesson(intro, intro.source_refs, [COVER], "待复核")
            intro.lesson.reviewed_by_teacher = True
            pid = store.create_project(p, materials(COVER, "原理及其应用"))
            previous = store.get_project(pid)["definition"]
            result = repair(store, pid, apply=True)
            self.assertEqual(result["protected"], ["intro"])
            self.assertEqual(store.get_project(pid)["definition"], previous)

    def test_model_may_reference_its_own_node_table_without_losing_targets(self):
        ms = materials("原文：当地简报报道了一个事件。", "研讨：怎样区分结论与事实？")
        data = project(target("a", "原文证据", 1), target("b", "辨析主张", 2)).model_dump()
        data["nodes"] = data["regions"][0]["nodes"]
        data["regions"][0]["nodes"] = ["b", "a"]
        with patch.object(model, "complete", return_value=json.dumps(data)) as call:
            result = model.generate_project(model.Settings(), ms)
        self.assertEqual(call.call_count, 1)
        self.assertEqual(list(result._nodes_by_id()), ["b", "a"])
        for bad in (["a"], ["a","a"], ["a","c"]):
            data["regions"][0]["nodes"] = bad
            with self.assertRaises(ValueError):
                model._resolve_node_table(json.loads(json.dumps(data)))

    def test_math_escape_preserves_structure_and_rejects_truncation(self):
        raw = r'{"claim":"A\{0\}","other":"a\\b"}'
        self.assertEqual(model._read_outline(raw), dict(claim=r"A\{0\}", other=r"a\b"))
        with self.assertRaises(ValueError):
            model._read_outline(raw[:-1])

    def test_short_joint_import_preserves_same_number_across_files(self):
        ms = materials("进阶应用：依据定义计算结果。") + materials("基础定义：原始输入与结果的关系。")
        ms[1] = MaterialRecord("second", "first.pdf", "pdf", ms[1].pages)
        data = project(target("a", "基础定义", 2), target("b", "进阶应用", 1)).model_dump()
        data["edges"] = [dict(source="a", target="b", relation="prerequisite", label="依据定义")]
        cfg = model.Settings(model="deepseek-v4.1-flash-1017", url="https://api.modelarts-maas.com/openai/v1")
        with patch.object(model, "complete", return_value=json.dumps(data)) as call:
            built = model.generate_project(cfg, ms)
        self.assertEqual(call.call_count, 1)
        self.assertEqual([(r.material_id, r.page) for n in built._nodes_by_id().values()
                          for r in n.source_refs], [("second", 1), ("m", 1)])
        self.assertEqual(built.edges[0].relation, "prerequisite")

    def test_unfamiliar_workshop_credits_and_mixed_intro(self):
        ms = materials("资料整理工作坊\n内部试讲版 · 林老师\n研修组 · 春季",
                       "同一访谈中，如何保留原句与解释的差异？", "致谢\n研修组志愿者")
        data = project(target("a", "访谈记录", 2, teaching_role="lesson",
                              anchor="保留原句与解释的差异")).model_dump()
        data["archive"] = [dict(source=i, role="credits", reason="署名", quote=q) for i, q in
                           enumerate(["内部试讲版", "同一访谈", "研修组志愿者"], 1)]
        cfg = model.Settings(url="https://unused.invalid", model="test")
        with patch.object(model, "complete", return_value=json.dumps(data)) as call:
            built = model.generate_project(cfg, ms)
        self.assertEqual(call.call_count, 1)
        self.assertEqual([r.page for r in built.reference_pages], [1, 3])
        self.assertEqual(built._nodes_by_id()["a"].teaching_role, "lesson")
        data["archive"][0]["quote"] = "未见的引文"
        with patch.object(model, "complete", side_effect=[json.dumps(data), json.dumps(dict(
                archive=[dict(source=1, role="credits", quote="内部试讲版", reason="封面")]))]) as call:
            built = model.generate_project(cfg, ms)
        self.assertEqual(call.call_count, 2)
        self.assertEqual([r.page for r in built.reference_pages], [1, 3])

    def test_reference_proposal_cannot_hide_a_formula_or_diagram(self):
        from knowterra.teaching import archival_decisions
        ms = materials("频率等于事件次数除以总次数", "示意图", "讲座安排\n周三下午")
        ms[0].pages[1].visual_only = True
        idx, _ = model._build_material_source_index(ms)
        refs = archival_decisions([dict(source=i, role="administration", quote=page.text[:3],
                                        reason="资料") for i, (_, page) in idx.items()], idx)
        self.assertEqual([r.page for r in refs], [3])

    def test_teaching_first_page_and_plain_credits(self):
        for s in (COVER, "目录\n1.1 图论\n1.2 树", "谢谢大家！", "主讲教师：王教授\n统计学"):
            self.assertTrue(reference_only(SourcePage(number=1, text=s)), s)
        for s in ("封面设计\n如何组织标题与署名？", "定义：连通图", COVER + "\n求解 x=4",
                  "表示关系\n图解", "某大学 2026年\n例题：给定一棵树"):
            self.assertFalse(reference_only(SourcePage(number=1, text=s)), s)
        self.assertFalse(reference_only(SourcePage(number=1, text=COVER, visual_only=True)))
        with patch.object(model, "complete") as call:
            with self.assertRaisesRegex(model.ModelError, "正文"):
                model.generate_project(model.Settings(url="https://unused.invalid", model="test"), materials(COVER))
            call.assert_not_called()

    def test_archival_coverage_and_teachable_parent(self):
        data = project(target("a", "原理", 2, level="section", teaching_role="lesson"),
                       target("b", "应用", 3, parent_id="a")).model_dump()
        ms = materials(COVER, "原理与定义\n课件 1 / 2", "应用案例")
        with patch.object(model, "complete", return_value=json.dumps(data)) as call:
            cfg = model.Settings(model="deepseek-v4.1-flash-1017", url="https://api.modelarts-maas.com/openai/v1")
            built = model.generate_project(cfg, ms)
        self.assertEqual(call.call_count, 1)
        self.assertFalse(call.call_args.args[0].disable_thinking)
        self.assertEqual([p.page for p in built.reference_pages], [1])
        self.assertEqual(ms[0].pages[1].printed_number, 1)
        self.assertEqual(built._nodes_by_id()["a"].teaching_role, "lesson")

    def test_exact_anchor_file_scope_cross_page_and_ambiguity(self):
        n = project(target("s", "曲面", 1, anchor="边界方向服从右手系"))._nodes_by_id()["s"]
        pages = source_index(materials(*BOOK))
        self.assertEqual(binding(n, pages)[0], ("m", 2))
        self.assertTrue(binding(n, {("m", 1):pages["m", 1], ("other", 2):pages["m", 2]})[1])
        self.assertIsNone(binding(n, {**pages, ("m", 3):pages["m", 2]})[0])
        n.source_refs.append(n.source_refs[0].model_copy(update={"page": 2}))
        self.assertEqual(binding(n, pages), (None, ""))

    def test_policy_blocks_unrelated_plan_before_preview_or_cache(self):
        n = project(target("s", "Stokes公式", 1))._nodes_by_id()["s"]
        issue = "本页标题为高斯公式，未出现 Stokes 公式"
        self.assertTrue(evidence_issue(n, [issue]))
        self.assertFalse(evidence_issue(n, ["Stokes公式将边界曲线积分转为曲面积分"]))
        self.assertFalse(evidence_issue(n.model_copy(update={"title":"高斯与Stokes公式比较"}), [issue]))
        settings = model.Settings(scripted_lessons=True)
        with patch.object(generation, "complete", return_value='{"decision":"review","reason":"目标错配"}') as call:
            with self.assertRaises(generation.TeachingConflict):
                generation.generate_lesson(settings, "p", n, materials(BOOK[0]), {}, on_page_ready=self.fail)
            self.assertEqual(call.call_count, 1)
            with self.assertRaises(generation.TeachingConflict):
                generation.generate_lesson(settings, "p", n, materials(COVER), {})
            self.assertEqual(call.call_count, 1)

    def test_review_requires_source_and_keeps_siblings(self):
        p = project(target("a", "高斯", 1), target("s", "曲面", 1, anchor="虚构引文待核验"))
        pages = source_index(materials(*BOOK))
        doubts = classify(p, pages)
        self.assertEqual(list(doubts), ["s"])
        source = dict(material_id="m", page=2, quote="无关虚构文字")
        answer = dict(id="s", decision="teach", sources=[source])
        apply_review(doubts, pages, [answer])
        self.assertEqual(doubts["s"].teaching_role, "review")
        source["quote"] = "光滑曲面边界方向"
        apply_review(doubts, pages, [answer])
        self.assertEqual(doubts["s"].source_pages, [2])
        self.assertEqual(doubts["s"].teaching_role, "lesson")

    def test_orphan_only_when_neighbors_agree(self):
        p = project(target("a", "运算", 1, level="section"),
                    target("b", "常数运算", 2, parent_id="a"),
                    target("c", "常数运算例题", 3), target("d", "总结", 4, parent_id="a"),
                    target("e", "其他例题", 3))
        link_orphan_examples(p)
        self.assertEqual(p._nodes_by_id()["c"].parent_id, "a")
        self.assertIsNone(p._nodes_by_id()["e"].parent_id)

    def test_repair_dry_run_reopen_and_rollback(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "course.db"
            store = Store(path, database_url="")
            store.initialize()
            p = project(target("intro", "课程导览", 1), target("topic", "原理", 2))
            ms = materials(COVER, "原理及其应用")
            pid = store.create_project(p, ms)
            before = store.get_project(pid)["definition"]
            self.assertEqual(repair(store, pid)["invalidated"], ["intro"])
            self.assertEqual(store.get_project(pid)["definition"], before)
            with store.connection() as db:
                db.execute("INSERT INTO progress(project_id,node_id,explored) VALUES (?,?,1)", (pid, "intro"))
            change = repair(store, pid, apply=True)
            self.assertFalse(repair(store, pid, apply=True)["changed"])
            self.assertNotIn("intro", store.progress(pid))
            self.assertEqual(store.progress(pid), {})
            with TestClient(create_app(model.Settings(database=path))) as client:
                api = f"/api/projects/{pid}"
                self.assertEqual(client.get(api + "/lesson-prefetch").json()["idle"], 1)
                self.assertEqual(client.post(api + "/nodes/intro/lesson-job").status_code, 422)
                self.assertEqual(client.post(api + "/nodes/topic/lesson-job").status_code, 503)
            rollback(store, pid, change["revision"])
            self.assertEqual(store.get_project(pid)["definition"], before)
            self.assertTrue(store.progress(pid)["intro"]["explored"])

    def test_queue_and_restart_exclude_archives_and_containers(self):
        with TemporaryDirectory() as tmp:
            store = Store(Path(tmp) / "test.db", database_url="")
            store.initialize()
            p = project(target("intro", "课程导览", 1, teaching_role="reference"),
                        target("a", "课程内容", 2, teaching_role="container", level="section"),
                        target("b", "知识点", 2, teaching_role="lesson", parent_id="a"),
                        target("c", "待核题", 3, teaching_role="review"))
            pid = store.create_project(p, materials(COVER, "定义", "例题"), schedule_lessons=True)
            self.assertEqual([r["node_id"] for r in store.load_lesson_jobs() if r["project_id"] == pid], ["b"])
