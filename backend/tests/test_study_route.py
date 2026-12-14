import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch

from knowterra.lesson_queue import LessonQueue
from knowterra.lesson_generation import _writing_images, EvidenceFact
from knowterra.lesson_script import _expand_proposal
from knowterra.lesson_verification import Verification
from knowterra.model import Settings
from knowterra.schema import Edge, GenerationStats, SourceRef
from knowterra.store import Store
from knowterra.study_route import lecture_order, study_route
from knowterra.teaching import apply_review, classify, source_index
from test_lesson_reading import paragraph, screen
from test_lesson_verification import SOURCES, answer
from test_teaching import materials, project, target


def graph():
    return project(target("later", "应用", 3, teaching_role="lesson"),
                   target("earlier", "定义", 1, teaching_role="lesson"),
                   target("parallel", "另一种方法", 2, teaching_role="lesson"),
                   target("hold", "待核", 1, teaching_role="review"))


class RouteTests(TestCase):
    def test_text_framing_omits_repeated_images_without_stripping_visual_evidence(self):
        image = {("m", 1): "original"}
        text = {("m", 1): "完整的文字说明包含足够的上下文。" * 10}
        fact = EvidenceFact(id="a", detail="单位换算", source=SourceRef(material_id="m", page=1), text_lines=[1])
        self.assertFalse(_writing_images("close", image, [fact], text, {}))
        self.assertEqual(_writing_images("demo", image, [fact], text, {}), image)
        self.assertEqual(_writing_images("hook", image, [fact], {}, {}), image)
        fact.kind = "figure"
        self.assertEqual(_writing_images("hook", image, [fact], text, {}), image)

    def test_source_order_typed_edges_cycles_and_stable_ties(self):
        p = graph()
        self.assertEqual(study_route(p)["ids"], ["earlier", "parallel", "later"])
        p.edges = [
            Edge(source="later", target="earlier", relation="prerequisite", label="先认识输入"),
            Edge(source="earlier", target="later", relation="sequence", label="顺序冲突"),
            Edge(source="later", target="parallel", relation="parallel", label="可并行"),
        ]
        result = study_route(p)
        self.assertEqual(result["ids"], ["parallel", "later", "earlier"])
        self.assertEqual(result["conflicts"], ["earlier", "later"])
        self.assertEqual(result["parallel"]["later"], ["parallel"])
        self.assertEqual(result["reasons"]["earlier"], "先认识输入")

    def test_lecture_number_beats_reverse_upload_and_conflicting_soft_edge(self):
        from dataclasses import replace
        m = materials("第二讲 外业")[0]
        f = replace(materials("第一讲 内业")[0], id="a")
        p = graph()
        p._nodes_by_id()["earlier"].source_refs[0].material_id = "a"
        p.lecture_order = lecture_order([m, f])
        p.edges = [Edge(source="later", target="earlier", relation="sequence", label="后讲在前")]
        self.assertEqual(study_route(p)["ids"][0], "earlier")
        self.assertEqual(lecture_order([m, replace(m, id="other")]), {})
        self.assertFalse(lecture_order([m, replace(materials("未编号")[0], id="other")]))

    def test_line_locator_checks_physical_page_and_rejects_bad_quotes(self):
        p = project(target("tag", "主题分析", 1, anchor="没有这个引文"))
        pages = source_index(materials("主题分析\n\n保留受访者原话，再加解释。"))
        doubts = classify(p, pages)
        def check(**kw):
            apply_review(doubts, pages, [dict(id="tag", decision="teach", sources=[dict(material_id="m",page=1,**kw)])])
        check(line=2)
        check(line=3, quote="杜撰的文字")
        check(line=4)
        self.assertEqual(doubts["tag"].teaching_role, "review")
        check(line=3)
        self.assertEqual(doubts["tag"].teaching_role, "lesson")
        self.assertEqual(doubts["tag"].anchor, "保留受访者原话，再加解释。")

    def test_flexible_proposal_must_still_cover_the_evidence(self):
        n = graph()._nodes_by_id()["earlier"]
        facts = {"a": (SourceRef(material_id="m",page=1), "识别输入")}
        data = dict(claim="输入的单位必须统一后才能比较", hook="两组记录能否相除",
                    exit_hook="核对每组的单位", steps=[dict(action=k, purpose="演示并解释", fact_ids=["a"])
                                                     for k in ("formal","demo")])
        self.assertEqual(len(_expand_proposal(data,n,facts,[],[])["beats"]), 4)
        with self.assertRaises(ValueError):
            _expand_proposal(data,n,{**facts, "b":facts["a"]},[],[])

    def test_independent_transfer_review_must_ground_both_screens(self):
        screens = [screen(paragraph("起点为三。"),kind="transfer"),
                   screen(paragraph("一次增加两个位置到五。"),kind="transfer")]
        for output, expected in [(answer("uncertain"), False), (answer(evidence="虚构的依据"), False),
                                 (answer(), True)]:
            gate = Verification(Settings(url="http://model.invalid",model="mock"), GenerationStats(), [])
            with patch("knowterra.lesson_verification.complete",return_value=output) as call:
                self.assertEqual(gate.verify_application(screens,SOURCES,"求位置"), expected)
                data = json.loads(call.call_args.args[1][1]["content"])
                self.assertEqual(len(data["example"]), 2)
                self.assertEqual(gate.stats.withheld_pages, 0 if expected else 2)


class RestoredRouteTests(IsolatedAsyncioTestCase):
    async def test_route_persisted_and_promotable_after_restart(self):
        with TemporaryDirectory() as base:
            store = Store(Path(base)/"route.sqlite3")
            store.initialize()
            pid = store.create_project(graph(),materials("定义","方法","应用"),schedule_lessons=True)
            keys = [r["node_id"] for r in store.load_lesson_jobs()]
            self.assertEqual(keys,["earlier","parallel","later"])
            starts = []
            release = asyncio.Event()
            async def record(project_id, key):
                starts.append(key)
                await release.wait()
            q = LessonQueue(record,store)
            try:
                q.restore()
                first=q.request((pid,"later"),retry=False)
                self.assertIs(q.request((pid,"later"),retry=False),first)
                await asyncio.sleep(0)
                self.assertEqual(starts,["earlier","later"])
                release.set()
                await asyncio.wait_for(q.jobs[pid,"parallel"].done.wait(),2)
                self.assertEqual(starts,["earlier","later","parallel"])
            finally:
                await q.close()
