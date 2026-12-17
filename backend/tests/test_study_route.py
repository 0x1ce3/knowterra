import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch

from knowterra.lesson_queue import LessonQueue
from knowterra.lesson_generation import _writing_images, EvidenceFact
from knowterra.lesson_script import _expand_proposal
from knowterra.lesson_verification import Verification, categorical_claim, checked_verdict, conditions, proof_task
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
    def test_universal_claims_cannot_skip_an_alternative(self):
        for sentence in ("拍点不稳或声音全一样长，都缺条件。", "分母为零或者定义域外输入，都不能代入。"):
            claims = conditions([screen(paragraph(sentence),kind="close")])
            self.assertEqual(len(claims),2)
            self.assertFalse(any("或" in c for c in claims))
        for advice in ("只有一个日期时，要看它修饰的是哪件事。", "检验必要条件",
                       "用两个实例检验“两者必然相同”或“两者必然不同”的预设。",
                       "如果认定“两者必然不同”，第一份就会判错。"):
            self.assertFalse(conditions([screen(paragraph(advice),kind="close")]))
        for rule in ("只有一个日期时，必须指事件日期。", "只有一个日期才能登记。",
                     "反驳“两者必然不同”后，就能得出两者必然相同。", "实际两者必然不同。"):
            self.assertTrue(conditions([screen(paragraph(rule),kind="close")]))
        note = "分母为零或者超出范围，须检查定义。"
        self.assertFalse(conditions([screen(paragraph(note),kind="close")]))

        caution = "不能因为第一个人参加就推断第二个人参加。"
        self.assertFalse(conditions([screen(paragraph(caution),kind="close")]))
        self.assertTrue(conditions([screen(paragraph("两人的选择不能相同。"),kind="close")]))

    def test_keep_scope_and_direction_and_exclude_refuted_claims(self):
        statement = "同一正数作分子时，只有分母相同，两个商才相等。"
        task = proof_task(statement)
        self.assertEqual(task["固定条件"], "同一正数作分子时")
        self.assertIn("同一个 k", task["代数约束"])
        different = proof_task("两个分子同为正数时，只有分母相同，两个商才相等。")
        self.assertIn("可以不同", different["代数约束"])
        self.assertEqual((task["假设"], task["需推出"]), ("两个商相等","分母相同"))
        self.assertEqual(proof_task("只有一条路。"), "只有一条路。")
        for note in ("不能一律默认相同。", "不是必须不同。", "不能默认二者必然相等。"):
            self.assertFalse(categorical_claim([screen(paragraph(note),kind="close")]))
            self.assertTrue(categorical_claim([screen(paragraph(note+statement),kind="close")]))

    def test_transfer_reserve_is_only_available_once(self):
        gate = Verification(Settings(url="http://model.invalid",model="mock"), GenerationStats(verification_calls=2), [])
        pages = [screen(paragraph("从三开始加二得到五。"),kind="transfer")]
        with patch("knowterra.lesson_verification.complete",return_value=answer()) as call:
            self.assertTrue(gate.verify_application(pages, SOURCES, "求和"))
            self.assertFalse(gate.verify_application(pages, SOURCES, "求和"))
            self.assertEqual(call.call_count,1)

    def test_distinct_derivations_get_independent_checks_and_continuations_share_one(self):
        cfg = Settings(url="https://api.modelarts-maas.com/openai/v1", model="openpangu-2.1-pro")
        gate = Verification(cfg, GenerationStats(verification_calls=2), [])
        value = json.loads(answer())
        value["checks"] = [dict(case="从三开始向前移动", result="前进两个位置得到五", supported=True)]
        sources = {key: "题设" * 950 + source for key, source in SOURCES.items()}
        with patch("knowterra.lesson_verification.conditions", return_value=["待核对"]), \
                patch("knowterra.lesson_verification.complete", side_effect=[json.dumps(value), "{}"]) as call:
            first = screen(paragraph("三加二得到五。"), pid="formal-3")
            second = screen(paragraph("先定位起点。"), pid="formal-4")
            end = screen(paragraph("再增加两步。"), pid="formal-4-continued")
            self.assertTrue(gate.verify_application([first], sources, "求和"))
            self.assertFalse(gate.verify_application([second, end], sources, "求和"))
            self.assertFalse(gate.verify_application([end], sources, "求和"))
            self.assertEqual(call.call_count, 2)

    def test_definition_repair_does_not_exhaust_demo_or_transfer(self):
        gate = Verification(Settings(url="https://api.modelarts-maas.com/openai/v1", model="openpangu-2.1-pro"), GenerationStats(verification_calls=2), [])
        demo = [screen(paragraph("只有分母相同才相等。"),kind="demo")]
        transfer = [screen(paragraph("从三开始加二得到五。"),kind="transfer")]
        with patch("knowterra.lesson_verification.conditions", side_effect=[["待核对"], ["待核对"]]), \
                patch("knowterra.lesson_verification.complete",side_effect=[answer(), answer()]) as call:
            self.assertFalse(gate.verify_application(demo, SOURCES, "求和"))
            self.assertFalse(gate.verify_application(demo, SOURCES, "求和"))
            self.assertTrue(gate.verify_application(transfer, SOURCES, "求和"))
            self.assertEqual(call.call_count, 2)

    def test_every_assertion_needs_an_independent_check(self):
        page = screen(paragraph("只有分母相同才相等。只有分子不同才会改变。"), kind="formal")
        self.assertEqual(len(conditions([page])), 2)
        valid = dict(case="取相等的两个正整数", result="代回后满足全部条件", supported=True)
        for checks in ([], [valid], [valid, dict(valid, supported=False)], [valid, dict(valid, case="")]):
            with self.assertRaises(ValueError):
                checked_verdict(json.dumps(dict(json.loads(answer()), checks=checks)), 2)
        data = dict(json.loads(answer()), checks=[valid, dict(valid, case="取不同的两个正整数")])
        self.assertEqual(checked_verdict(json.dumps(data), 2).decision, "pass")

    def test_short_heading_preserves_definition_but_not_incidental_mentions(self):
        for original, expected in [("向量场\n与路径的选择无关的场满足上述条件。", [1, 2]),
                                   ("下一讲讨论向量场\n其余内容留给第二部分介绍。", [2])]:
            node = target("a", "向量场、环路与积分", 1, anchor="沿闭路的积分定理")
            node["summary"] = "环路判别"
            obj = project(node)
            classify(obj, source_index(materials(original, "沿闭路的积分定理和证明")))
            self.assertEqual(obj._nodes_by_id()["a"].source_pages, expected)

    def test_broken_formula_and_relocated_pages_need_long_evidence_per_page(self):
        goal = target("a", "曲线积分", 1, teaching_role="review", anchor="计算曲面交线的积分")
        goal.update(source_pages=[1, 2], source_refs=[dict(material_id="m", page=i) for i in [1, 2]])
        pages = source_index(materials("先给出定义", "求∫\n取指定方向的第一条路径\n由平面与球面的交线给出",
                                       "计算曲面交线的积分\n由圆柱面和球面共同确定"))
        for pairs, passed in [
            ([(2, 1), (3, 1), (3, 2)], False),
            ([(2, 1), (2, 2), (2, 3), (3, 1), (3, 1)], False),
            ([(2, 1), (2, 2), (2, 3), (3, 1), (3, 2)], True),
        ]:
            nodes = project(goal)._nodes_by_id()
            sources = [dict(material_id="m", page=p, line=i) for p, i in pairs]
            apply_review(nodes, pages, [dict(id="a", decision="teach", sources=sources)])
            self.assertEqual(nodes["a"].source_pages, [2, 3] if passed else [1, 2])
            self.assertEqual(nodes["a"].teaching_role, "lesson" if passed else "review")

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
        self.assertFalse(lecture_order([m, replace(materials("第2十讲 地形")[0], id="other")]))

    def test_summary_counterexamples_check_even_when_claim_is_safe(self):
        snippets = {("intro", 1): "发生次数相同而总数不同时，两组频率可能不同。"}
        for sentence, decision in [
            ("只有总次数相同，频率才一定相等。", "uncertain"),
            ("两组发生次数同为正数时，只有总次数相同，频率才相等。", "uncertain"),
            ("两组发生次数相同且为正数时，只有总次数相同，频率才相等。零次时均为零。", "pass"),
        ]:
            pages = [screen(paragraph(sentence), kind="close")]
            self.assertTrue(categorical_claim(pages))
            gate = Verification(Settings(url="http://model.invalid", model="mock"), GenerationStats(), [])
            with patch("knowterra.lesson_verification.complete",
                       return_value=answer(decision, evidence="两组频率可能不同")) as call:
                self.assertEqual(gate.verify_application(pages, snippets, "比较频率"), decision == "pass")
                self.assertIn("零值", call.call_args.args[1][0]["content"])
                self.assertEqual(gate.stats.withheld_pages, int(decision != "pass"))
        self.assertFalse(categorical_claim([screen(paragraph("可以先从图中读出长度。"), kind="close")]))

    def test_added_constraint_in_explanation_or_counterexample(self):
        for kind in ("formal", "counter"):
            for statement, decision in [
                ("要成立，必须出现不同的时值。", "uncertain"),
                ("只有各项长度都相同才称为等长组合。", "pass"),
            ]:
                pages = [screen(paragraph(statement), kind=kind)]
                self.assertTrue(categorical_claim(pages))
                gate = Verification(Settings(url="http://model.invalid", model="mock"), GenerationStats(), [])
                with patch("knowterra.lesson_verification.complete", return_value=answer(decision)):
                    self.assertEqual(gate.verify_application(pages, SOURCES, "比较组合"), decision == "pass")
                self.assertEqual(gate.stats.withheld_pages, int(decision != "pass"))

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
    async def test_four_fast_clicks_keep_started_work_and_resume_background(self):
        starts = []
        release = asyncio.Event()

        async def prepare(pid, key):
            starts.append(key)
            if key == "1":
                await release.wait()

        queue = LessonQueue(prepare)
        keys = [("p", str(i)) for i in range(1, 8)]
        try:
            queue.enqueue(keys)
            for key in [*keys[3:], keys[-1]]:
                queue.request(key, retry=False)
            await asyncio.wait_for(queue.jobs[keys[4]].done.wait(), 2)
            self.assertEqual(starts, ["1", "4", "7", "6", "5"])
            release.set()
            await asyncio.wait_for(asyncio.gather(*(job.done.wait() for job in queue.jobs.values())), 2)
            self.assertEqual(starts, ["1", "4", "7", "6", "5", "2", "3"])
        finally:
            await queue.close()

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
