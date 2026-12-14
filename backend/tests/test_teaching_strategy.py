"""Offline checks of the evidence -> script -> page contract, including mixed lessons."""
import json
from unittest import TestCase
from unittest.mock import patch

from knowterra.course_audit import course_audit, inventory, page_checklist
from knowterra.lesson_checks import cofactor_guide, inspect_page, operator_rows
from knowterra.lesson_generation import (
    EvidenceFact, EvidencePlan, _lesson_content_fingerprint, _route_checklist, _source_checks, generate_lesson,
)
from knowterra.lesson_script import Beat, LessonScript, generate_script
from knowterra.lesson_teaching import METHODS, TeachingPlan, delivery_advisories, review_cues, supplement
from knowterra.model import Settings
from knowterra.schema import LessonPage, SourceRef
from knowterra.source_cues import source_cues
from test_maas_routing_and_cache import _make_mock_responder, _sample_material, _sample_node
from test_semantic_outline import deck, draft, generate, node


class TeachingTests(TestCase):
    def test_operator_cofactors_use_actual_rows_and_ignore_counterexamples(self):
        formula = dict(type="formula", title="三阶行列式", text="沿第一行展开",
                       latex=r"\begin{vmatrix}a&b&c\\\partial_u&\partial_{v}&\partial_w\\H&J&K\end{vmatrix}")
        prior = [LessonPage(id="formal-2", title="展开", introduction="计算", kind="formal", blocks=[formula])]
        self.assertIn("∂K/∂v − ∂J/∂w、∂H/∂w − ∂K/∂u、∂J/∂u − ∂H/∂v", cofactor_guide(operator_rows(prior)))
        def screen(text, title="分量计算"):
            return LessonPage(id="demo-3", title="展开", introduction="计算", kind="demo",
                              blocks=[dict(type="text", title=title, text=text)])
        for bad in ("按列配对：∂u 作用于 H，∂v 作用于 J，∂w 作用于 K。",
                    "展开第一列得到 (J·∂w−K·∂v)a。"):
            self.assertEqual(inspect_page(screen(bad), {}, prior)[0].rule, "算子行列式展开")
            self.assertFalse(inspect_page(screen(bad, "错误示例"), {}, prior))
            self.assertFalse(inspect_page(screen(bad), {}))
        self.assertFalse(inspect_page(screen("沿首行展开，第一项为 a(∂K/∂v − ∂J/∂w)。"), {}, prior))

    def setUp(self):
        self.node = _sample_node("m")
        self.ref = self.node.source_refs[0]
        self.src = self.ref.model_dump()
        self.materials = _sample_material("m")

    def fact(self, name, detail, **kwargs):
        return EvidenceFact(id=name, detail=detail, source=kwargs.pop("source", self.ref), **kwargs)

    def beat(self, action, *ids):
        return Beat(action=action, purpose="观察下一步", source_refs=[self.ref], fact_ids=list(ids))

    def script(self):
        return LessonScript(claim="根据输入判断下一步", prereq=["输入"], exit_hook="改变输入再试",
                            beats=[self.beat("hook"), self.beat("formal","a"),
                                   self.beat("demo","b"), self.beat("close")])

    def test_each_goal_has_a_supported_method_and_components_are_local(self):
        details = ["可逆性", "链表的逻辑结构", "迭代至收敛", "调用栈与局部变量", "积分变量代换",
                   "受力方向", "证明充要条件", "带宽和成本的取舍"]
        facts = [self.fact(k, detail) for k, detail in zip(METHODS, details, strict=True)]
        plan = TeachingPlan.build(self.node, EvidencePlan(facts=facts), [])
        for key in METHODS:
            self.assertIn(key, plan.modes[key])
        guide = plan.page(self.beat("formal", "proof","structure"), self.script())
        self.assertEqual({r[1] for r in guide["事实与教法"]}, {"证明", "结构"})
        self.assertEqual({r[3] for r in guide["事实与教法"]}, {"steps", "diagram"})
        self.assertNotIn("diagram", str(plan.page(self.beat("transfer", "structure"), self.script())))
        self.assertIsNone(plan.page(self.beat("hook"), self.script()))
        self.assertIsNone(plan.page(self.beat("close"), self.script()))

    def test_mixed_physics_overview_and_private_component_rejection(self):
        plan = EvidencePlan(facts=[self.fact("field", "磁场方向和积分上下限", method={"html":"custom"}),
                                   self.fact("x", "说明预算限制", method="engineering")],
                            prerequisites=["向量"], likely_confusions=["把标量当成矢量"])
        self.assertIsNone(plan.facts[0].method)
        for level in ("leaf","section","chapter","domain"):
            teaching = TeachingPlan.build(self.node.model_copy(update={"level":level}), plan, [])
            guide = teaching.page(self.beat("demo","field"),self.script())
            self.assertEqual(teaching.modes["x"], ("engineering",))
            if level in ("leaf","section"):
                self.assertEqual(guide["难度"], "进阶")
                self.assertEqual({r[1] for r in guide["事实与教法"]}, {"物理","公式"})
                self.assertEqual(guide["易混点"], plan.likely_confusions)
                self.assertNotIn("custom",str(guide))
            else:
                self.assertNotIn("事实与教法",guide)
                self.assertEqual(guide["层级"],level)
        basic = TeachingPlan.build(self.node, EvidencePlan(facts=[self.fact("x","可逆性")]), [])
        self.assertEqual(basic.difficulty, "基础")

    def test_table_and_figure_hints_do_not_cross_source_or_beat(self):
        plan = EvidencePlan(facts=[self.fact("a","表中三组电压",excerpt="U | I"),
                                   self.fact("b","几何位置",kind="figure")])
        guide = TeachingPlan.build(self.node, plan, [{**self.src,"候选目标":["表格待核"]}])
        self.assertIn("行列",guide.page(self.beat("formal","a"),self.script())["媒介"]["a"])
        self.assertNotIn("原图",str(guide.page(self.beat("formal","a"),self.script())))
        self.assertIn("原图",guide.page(self.beat("demo","b"),self.script())["媒介"]["b"])

    def test_traversal_component_needs_matching_content_and_demo(self):
        plan = EvidencePlan(facts=[self.fact("a","二叉树的遍历"), self.fact("b","队列的基本操作")])
        guide = TeachingPlan.build(self.node,plan,[])
        self.assertIn("binary-traversal", guide.page(self.beat("demo","a"),self.script())["同步演示"])
        self.assertNotIn("同步演示", guide.page(self.beat("formal","a"),self.script()))
        self.assertNotIn("同步演示", guide.page(self.beat("demo","b"),self.script()))

    def test_same_citation_different_facts_repaired_without_new_call(self):
        self.node.source_refs.append(SourceRef(material_id="m",page=2))
        materials = [deck("颜色和方向", "循环体",key="m")]
        plan = EvidencePlan(facts=[self.fact("a","颜色"),self.fact("b","方向"),
                                   self.fact("c","循环次数",source=self.node.source_refs[1],kind="code"),
                                   self.fact("d","光速")])
        raw = self.script().model_dump()
        raw["redundant_facts"]=[dict(fact_id="d",covered_by="a",reason="同页")]
        with patch("knowterra.lesson_script.complete",return_value=json.dumps(raw)) as call:
            script=generate_script(Settings(),self.node,materials,{},
                facts={f.id:(f.source,f.detail) for f in plan.facts},teaching=TeachingPlan.build(self.node,plan,[]))
        call.assert_called_once()
        self.assertFalse(script.redundant_facts)
        self.assertIn("d",script.beats[1].fact_ids)
        self.assertIn("c",script.beats[2].fact_ids)
        self.assertIn(self.node.source_refs[1],script.beats[2].source_refs)
        self.assertFalse(script.beats[0].fact_ids)

    def test_missing_goal_is_added_once_only_to_its_node(self):
        self.node.title="线性无关性"
        ref=SourceRef(material_id="other",page=1)
        self.node.source_refs.append(ref)
        source=dict(**ref.model_dump(),text="性质：线性无关性、正交性",filename="a.pdf",
                    候选目标=["正交性","线性无关性"])
        facts={key:self.fact(key,"向量组") for key in ("a","b")}
        script=self.script()
        for _ in range(2):
            self.assertFalse(supplement(self.node,[source],script,facts))
        self.assertEqual(script.beats[1].source_refs.count(ref),1)
        by_beat=_route_checklist([source],script,facts,self.node)
        self.assertEqual(by_beat[2][0]["补讲目标"],["线性无关性"])
        self.assertFalse(by_beat[3])

    def test_cues_require_multiple_independent_signals(self):
        for side, word in (("left","左"),("right","右")):
            code=f"while(cursor) {{ /* store */\n trail.push(cursor);\n cursor = cursor->{side}; }}"
            cue=source_cues(code)[0]
            self.assertEqual((cue.label,cue.line),(f"沿{word}分支压栈",2))
            self.assertIn("推断待核",page_checklist(deck(code).pages[0])[0])
            item=next(i for i in inventory([deck(code)]) if i.get("inference"))
            self.assertEqual(item["line"],2)
        for s in ["// while(p){ Push(s,p);p=p->Left;", "while(p){Push(s,q);p=p->Left;",
                  "Push(s,p);p=p->Left;", "u(x,t)=X(x)+T(t)", "f(x,t)=F(x)G(x)", "势场与时间无关"]:
            self.assertEqual(source_cues(s),[])
        self.assertEqual(source_cues("u(r,t) = R(r) * T(t)")[0].label,"分离变量")

    def test_source_check_reaches_only_its_beat_and_missing_image_is_flagged(self):
        for damaged in (False,True):
            text="( ) ( ) ( ),Φ r t r F t\uf079=\n与时间无关\ndr dt" if damaged else "u(r,t)=R(r)T(t)"
            source=dict(**self.src, text=text, filename="a.pdf",候选目标=page_checklist(deck(text).pages[0]))
            facts=dict(a=self.fact("a","取值范围"), b=self.fact("b","方程",text_lines=[1]))
            script=self.script()
            routed=_route_checklist([source],script,facts,self.node)
            flags=review_cues(self.node,routed,script,facts,{})
            self.assertNotIn("核对任务", routed[2][0])
            if damaged:
                self.assertIn("缺清晰原图",flags[0])
                self.assertNotIn("核对任务",routed[3][0])
            else:
                self.assertFalse(flags)
                self.assertIn("分离变量",routed[3][0]["核对任务"][0])

    def test_ambiguous_glossary_is_never_exported_to_a_new_context(self):
        for other, matched in (("补充资料",True),("Closure (闭包)",False)):
            files=[deck("Closure (闭合性)",other,"Closure")]
            graph,_=generate(files,draft(node("x","闭合性",[1,2,3])))
            rec=next(r for r in course_audit(files,graph)["items"] if r["page"]==3)
            self.assertEqual(rec["status"]=="matched", matched)
        files=[deck("Closure (闭合性)",key="a"),deck("Closure",key="b")]
        graph,_=generate(files,draft(node("x","闭合性",[1])),draft(node("y","闭合性",[2])),{})
        rec=next(r for r in course_audit(files,graph)["items"] if r["material_id"]=="b")
        self.assertEqual(rec["status"],"translation")

    def test_cache_is_sensitive_to_the_scope_and_glossary(self):
        def key(**kwargs):
            return _lesson_content_fingerprint(Settings(),self.node,self.materials,separate_practice=True,**kwargs)[0]
        self.assertEqual(len({key(),key(hierarchy_context={"ancestors":["甲"]}),
                              key(hierarchy_context={"ancestors":["乙"]}),
                              key(chapter_context={"chapter_glossary":[{"title":"定义"}]})}),4)

    def test_new_outline_binds_verbatim_translation_but_not_a_different_qualifier(self):
        files = [deck("Elastic Collision\nInelastic Collision: deformation")]
        item = node("x", "弹性碰撞", [1])
        item["summary"] = "弹性碰撞（Elastic Collision）保持系统总动能。"
        graph, calls = generate(files, draft(item))
        calls.assert_called_once()
        graph._nodes_by_id()["x"].lesson = self._chinese_lesson()
        rows = {r["text"]:r for r in course_audit(files, graph)["items"]}
        self.assertEqual(rows["Elastic Collision"]["lesson_status"], "evidence")
        self.assertEqual(rows["Inelastic Collision"]["lesson_status"], "unassigned")
        graph._nodes_by_id()["x"].summary = "这里比较 Elastic Collision 的情形。"
        self.assertNotEqual(course_audit(files, graph)["items"][0]["lesson_status"], "evidence")

    @staticmethod
    def _chinese_lesson():
        from knowterra.schema import Lesson
        return Lesson.model_validate({"pages":[dict(id="p",title="碰撞",introduction="观察小球",
            sources=[dict(material_id="intro",page=1)],
            blocks=[dict(type="text",title="判断",text="弹性碰撞要求碰撞前后系统总动能保持不变。")])]})

    def test_delivery_checks_ignore_placeholder_and_accept_continuation(self):
        evidence = EvidencePlan(facts=[self.fact("a","公式推导"), self.fact("b","算法步骤")])
        guide = TeachingPlan.build(self.node, evidence, [])
        page = LessonPage(id="formal-2", title="速度", introduction="速度的方向", kind="formal")
        formula = dict(type="formula", title="速度", latex="v=x/t", text="时间间隔非零")
        extra = LessonPage(id="formal-2-continued", title="速度", introduction="代入", kind="formal", blocks=[formula])
        self.assertEqual(len(delivery_advisories(guide,self.script(),[page])),1)
        self.assertFalse(delivery_advisories(guide,self.script(),[page,extra]))
        self.assertFalse(delivery_advisories(guide,self.script(),[page.model_copy(update={"placeholder":True})]))

    def test_checks_only_carry_verbatim_local_evidence(self):
        source = {("m", 2): "材料：观察值只保留整数，小数部分直接截去。"}
        self.assertEqual(_source_checks(["数位「观察值只保留整数」", "按四舍五入法处理",
                                        "取整「小数部分向上取整」"], source), ["观察值只保留整数"])

    def test_single_pass_integration_and_foreground_preview(self):
        calls, events = [],[]
        mock=_make_mock_responder("m",1,[])
        def respond(settings,messages):
            payload=json.loads(messages[1]["content"])
            calls.append(payload)
            return mock(settings,messages)
        with patch("knowterra.lesson_generation.complete",side_effect=respond), patch(
                "knowterra.lesson_script.complete",side_effect=respond):
            lesson=generate_lesson(Settings(scripted_lessons=True),"p",self.node,self.materials,{},
                                   separate_practice=True,on_page_ready=lambda p,*_:events.append((p.id,len(calls))))
        self.assertEqual((lesson.status,len(calls),events[0]),("ready",11,("hook-1",5)))
        self.assertEqual(calls[1]["教学策略"]["前置知识"],["往返时间 RTT"])
        pages=[p for p in calls if "本拍课件" in p]
        self.assertEqual(pages[1]["本页教法"]["先备"],["往返时间 RTT"])
        self.assertIn("易混点",pages[2]["本页教法"])
        self.assertTrue(all("本页核对原句" not in page for page in pages))
        self.assertNotIn("本页教法",pages[0])
        self.assertNotIn("本页教法",pages[-1])
        self.assertTrue(lesson.practice_pending)
