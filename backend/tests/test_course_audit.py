"""Independent checks for source loss, ambiguous merges and graph integrity."""
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pptx import Presentation
from pptx.util import Inches

from knowterra import model
from knowterra.course_audit import course_audit, inventory
from knowterra.documents import extract_document
from knowterra.main import create_app
from knowterra.schema import ProjectDefinition
from knowterra.store import Store
from test_semantic_outline import deck, draft, generate, node


def chapter(title, topic, page):
    return draft(node("c", title, [page], "chapter"), node("x", topic, [page+1], parent="c"))


def proposal(kind, *ids):
    return dict(relation=kind, node_ids=list(ids))


class ReconcileTests(unittest.TestCase):
    def test_interleaved_unnumbered_units_preserve_original_order_and_rewire_edges(self):
        files = [deck("波动（上）", "相位", key="a"), deck("几何光学", "折射", key="b"),
                 deck("波动（下）", "相干条件", key="c")]
        result, calls = generate(files, chapter("波动（上）", "相位", 1), chapter("几何光学", "折射", 3),
            chapter("波动（下）", "相干条件", 5),
            dict(edges=[dict(source="ppt-2-2-x", target="ppt-3-1-c", label="应用")]))
        self.assertEqual(calls.call_count, 4)
        self.assertIn("reconciliations", calls.call_args.args[1][0]["content"])
        self.assertEqual([m.title for m in result.exploration_map.children], ["波动", "几何光学"])
        self.assertEqual([n.title for n in result.direct_children("ppt-1-1-c")], ["相位", "相干条件"])
        self.assertEqual(result.edges[0].target, "ppt-1-1-c")
        self.assertEqual(result.outline_decisions[0]["action"], "merge")
        ProjectDefinition.model_validate_json(result.model_dump_json())

    def test_alias_needs_original_text_in_both_files_and_no_parent_conflict(self):
        files = [deck("散列（上）", "散列函数，又称哈希函数。", key="a"),
                 deck("散列（下）", "哈希函数", key="b")]
        drafts = [chapter("散列（上）", "散列函数", 1), chapter("散列（下）", "哈希函数", 3)]
        response = dict(reconciliations=[proposal("synonym","ppt-2-2-x","ppt-1-2-x")])
        result, _ = generate(files, *drafts, response)
        leaf = result._nodes_by_id()["ppt-1-2-x"]
        self.assertEqual([(r.material_id, r.page) for r in leaf.source_refs], [("a",2),("b",2)])
        self.assertEqual(result.node_counts_by_level()["leaf"], 1)
        self.assertIn("哈希函数", leaf.summary)
        self.assertEqual(len([x for x in result.outline_decisions if x["action"]=="merge"]), 2)
        files[0].pages[1].text = "散列函数和哈希函数"
        kept, _ = generate(files, *drafts, response)
        self.assertEqual(kept.node_counts_by_level()["leaf"], 2)
        self.assertTrue(any(x["action"]=="review" for x in kept.outline_decisions))

    def test_distinct_chapters_with_alias_wording_never_collapse(self):
        files = [deck("第1章 散列", "探查", key="a"), deck("第2章 哈希", "查找", key="b")]
        result, _ = generate(files, chapter("散列","探查",1), chapter("哈希","查找",3),
                             {"reconciliations":[proposal("synonym","ppt-1-1-c","ppt-2-1-c")]})
        self.assertEqual(result.node_counts_by_level()["chapter"],2)
        self.assertIn("分类冲突",result.outline_decisions[0]["reason"])

    def test_conflicting_claims_or_edges_are_not_rewritten(self):
        materials = [deck("波动（上）","反射",key="a"),deck("波动（下）","共振",key="b")]
        drafts = [chapter("波动（上）","反射",1),chapter("波动（下）","共振",3)]
        for response in [
            dict(reconciliations=[proposal("continuation","ppt-1-1-c","ppt-2-1-c"),
                                  proposal("synonym","ppt-1-1-c","ppt-2-2-x")]),
            dict(edges=[dict(source="ppt-1-1-c",target="ppt-2-1-c",label="先修")]),
        ]:
            result, _ = generate(materials,*drafts,response)
            self.assertEqual(result.node_counts_by_level()["chapter"],2)
            self.assertEqual(len(result.edges),len(response.get("edges",[])))
            self.assertEqual(result.outline_decisions[0]["action"],"review")

    def test_colliding_children_roll_back_the_whole_rewrite(self):
        files=[deck("光学（上）","例题",key="a"),deck("光学（下）","例题",key="b")]
        result,_=generate(files,chapter("光学（上）","例题",1),chapter("光学（下）","例题",3),{})
        self.assertEqual(len(result._nodes_by_id()),4)
        self.assertEqual(len(course_audit(files,result)["duplicate_candidates"]),1)
        self.assertFalse(any(d["action"]=="merge" for d in result.outline_decisions))

    def test_explicit_alias_in_source_can_recover_an_absent_reduce(self):
        files=[deck("散列，又称哈希。","散列函数",key="a"),deck("哈希","冲突处理",key="b")]
        result,_=generate(files,chapter("散列","散列函数",1),chapter("哈希","冲突处理",3),{})
        self.assertEqual(result.node_counts_by_level()["chapter"],1)
        self.assertEqual([n.title for n in result.direct_children("ppt-1-1-c")],["散列函数","冲突处理"])
        files[0].pages[0].text="散列与哈希"
        result,_=generate(files,chapter("散列","散列函数",1),chapter("哈希","冲突处理",3),
                          dict(reconciliations=[proposal("synonym","ppt-1-1-c","ppt-2-1-c")]))
        self.assertEqual(result.node_counts_by_level()["chapter"],2)

    def test_overflow_does_not_trim_citations(self):
        files=[deck("光学（上）",*(["波动"]*7),key="a"),deck("光学（下）",*(["几何"]*7),key="b")]
        drafts=[draft(node("c",title,list(range(i,i+7)),"chapter"),node("x",goal,[i+7],parent="c"))
                for title,goal,i in [("光学（上）","波动",1),("光学（下）","几何",9)]]
        result,_=generate(files,*drafts,{})
        self.assertEqual(sum(len(n.source_refs) for n in result._nodes_by_id().values()),16)
        self.assertIn("容量",result.outline_decisions[0]["reason"])


class InventoryTests(unittest.TestCase):
    def test_composed_titles_require_every_qualifier_and_the_same_source(self):
        for title, target, expected in [
                ("Balanced Binary Trees", "平衡二叉树", "matched"),
                ("Balanced Binary Trees", "二叉树", "translation"),
                ("Weighted Directed Graphs", "带权有向图", "matched"),
                ("Weighted Directed Graphs", "有向图", "translation"),
                ("Traversing Sparse Arrays", "稀疏数组遍历", "matched"),
                ("Binary Search", "二叉搜索", "translation")]:
            with self.subTest(title=title, target=target):
                files = [deck(title + "\nA technical description of the operation.")]
                definition, _ = generate(files, draft(node("a", target, [1])))
                item = next(i for i in course_audit(files, definition)["items"] if i["text"] == title)
                self.assertEqual(item["status"], expected)
                self.assertNotEqual(item.get("lesson_status"), "evidence")

    def test_independent_checklist_detects_same_page_omission_despite_full_page_coverage(self):
        files=[deck("条件：有限性、连续性、单值性")]
        checklist=[dict(material_id="intro",page=1,text=t) for t in ("有限性","连续性","单值性")]
        self.assertEqual({x["text"] for x in inventory(files)},{"有限性","连续性","单值性"})
        result,_=generate(files,draft(node("a","有限性",[1]),node("b","连续性",[1])))
        report=course_audit(files,result,checklist)
        self.assertEqual(report["pages"],report["referenced_pages"])
        self.assertEqual([x["text"] for x in report["items"] if x["status"]=="uncovered" and x["kind"]=="manual"],["单值性"])
        whole,_=generate(files,draft(node("a","有限性",[1]),node("b","连续性",[1]),node("c","单值性",[1])))
        self.assertNotIn("uncovered",course_audit(files,whole,checklist)["counts"])
        with self.assertRaisesRegex(ValueError,"未命中原文"):
            course_audit(files,whole,[dict(material_id="intro",page=1,text="伪造")])

    def test_media_and_same_page_multiple_concepts_are_distinct(self):
        files=[deck("有限性、连续性、单值性\nx = 1\nint f(){\n甲 | 乙", "无文字")]
        files[0].pages[0].media=["figure","table"]
        files[0].pages[1].visual_only=True
        items=inventory(files)
        self.assertEqual({x["kind"] for x in items},{"concept","code","formula","table","figure","visual_only"})
        self.assertEqual([x["text"] for x in items if x["kind"]=="concept"],["有限性","连续性","单值性"])
        result,_=generate(files,draft(node("n","有限性",[1,2])))
        self.assertEqual(course_audit(files,result)["counts"]["uncovered"],2)
        self.assertTrue(all(x["status"]=="review" for x in course_audit(files,result)["items"]
                            if x["kind"]!="concept"))

    def test_directory_only_conflict_and_independent_provenance(self):
        files=[deck("目录\n1.1 力矩\n1.2 势能","1.1 力的作用\n方向与大小")]
        raw=draft(node("n","力矩",[1,2],heading="1.1 力矩"),node("b","势能",[1],heading="1.2 势能"))
        raw["outline_decisions"]=[dict(action="merge",target_id="x")]
        result,_=generate(files,raw)
        self.assertEqual(len(result.outline_decisions),1)
        self.assertIn("仅目录提及",result._nodes_by_id()["b"].summary)
        report=course_audit(files,result)
        self.assertEqual(report["counts"]["mention_only"],1)
        self.assertEqual(report["conflicts"][0]["page"],2)
        files[0].pages[1].text="1.1 力矩 (2)"
        self.assertFalse(course_audit(files,result)["conflicts"])

    def test_mixed_pptx_extraction_preserves_media(self):
        from pptx.enum.shapes import MSO_SHAPE
        slides=Presentation()
        slide=slides.slides.add_slide(slides.slide_layouts[6])
        size=(Inches(1),)*4
        slide.shapes.add_textbox(*size).text="双缝干涉"
        slide.shapes.add_shape(MSO_SHAPE.RECTANGLE,*size)
        slide.shapes.add_table(2,2,*size).table.cell(0,0).text="概率"
        b=BytesIO()
        slides.save(b)
        _,pages=extract_document("图表.pptx",b.getvalue())
        self.assertIn("双缝干涉",pages[0].text)
        self.assertEqual(pages[0].media,["figure","table"])

    def test_audit_api_reopens_saved_project_without_loading_it_in_the_map(self):
        files=[deck("目录\n1.1 速度\n1.2 加速度")]
        result,_=generate(files,draft(node("v","速度",[1],heading="1.1 速度"),
                                      node("a","加速度",[1],heading="1.2 加速度")))
        with TemporaryDirectory() as folder:
            path=Path(folder)/"course.db"
            with TestClient(create_app(model.Settings(database=path))) as client:
                pid=Store(path).create_project(result,files)
                api=f"/api/projects/{pid}"
                with patch.object(model,"complete",side_effect=AssertionError("必须离线")):
                    self.assertNotIn("outline_decisions",client.get(api).json())
                    info=client.get(api+"/knowledge-audit").json()
                    self.assertEqual(info["counts"]["mention_only"],2)
                    self.assertEqual(len(info["decisions"]),2)
                    self.assertEqual(client.get("/api/projects/absent/knowledge-audit").status_code,404)
