"""Acceptance pairs for first-read checks, old maps and page-local revision."""
import json
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from knowterra.course_audit import course_audit
from knowterra.lesson_reading import (
    clean_labels, reading_findings, reading_guidance, refresh_reading, required_terms,
)
from knowterra.model import ModelError, Settings
from knowterra.quality import regenerate_page
from knowterra.schema import Lesson, LessonPage
from test_semantic_outline import deck, draft, generate, node


REF = dict(material_id="intro", page=1)


def paragraph(text):
    return dict(type="text", title="辨认条件", text=text)


def screen(*blocks, intro="看这个例子。", pid="formal-1", kind="formal", **kw):
    return LessonPage(id=pid, title="对照操作", introduction=intro, kind=kind, sources=[REF],
                      claim="条件改变后要重新判断。", blocks=list(blocks), **kw)


def walk(*parts, diagram=False):
    items = [dict(title=f"位置{i}", text=part) for i, part in enumerate(parts)]
    if diagram:
        return dict(type="diagram", title="两种状态", layout="compare", items=items)
    return dict(type="steps", title="顺序", steps=items)


def issues(*pages, prerequisites=()):
    return "\n".join(reading_findings(Lesson(pages=list(pages), reading_prerequisites=prerequisites)))


class FirstReadTests(TestCase):
    def test_prompts_follow_the_local_evidence(self):
        def guidance(text, kind="concept"):
            return reading_guidance("formal", [SimpleNamespace(detail=text, kind=kind, excerpt="")], [])
        self.assertIn("编号起点", guidance("用下标求孩子的位置"))
        self.assertIn("旧指向", guidance("p->next", "code"))
        self.assertIn("保持不变", guidance("波函数中的变量代换"))
        self.assertIn("列名", guidance("观察图", "figure"))
        self.assertNotIn("指向", guidance("波函数中的变量代换"))
        self.assertNotIn("编号", guidance("分类依据"))
        self.assertEqual(reading_guidance("hook", [], []), "")

    def test_analogy_and_prerequisite_with_continuation(self):
        start = screen(paragraph("调用栈就像叠盘子。"))
        terms = ["调用栈", "返回地址"]
        flags = issues(start, prerequisites=terms)
        for phrase in ("类比边界", "先备知识", "前置缺口", "返回地址", "formal-1", "叠盘子"):
            self.assertIn(phrase, flags)
        end = screen(paragraph("调用栈是保存未完成调用的结构。返回地址是回来后继续执行的位置。但盘子没有地址。"),
                     pid="formal-1-continued")
        self.assertEqual(issues(start, end, prerequisites=terms), "")
        context = {"chapter_glossary": [dict(title="返回地址", defined_terms=["调用栈"])]}
        self.assertEqual(required_terms(terms, context), ["返回地址"])

    def test_first_use_cannot_be_explained_only_after_the_operation(self):
        first = screen(paragraph("借助「偏导数」直接求解。先计算 RTT。"))
        later = screen(paragraph("偏导数是固定其他变量后的变化率。往返时间（RTT）是一次发出到返回的时长。"),
                       pid="demo-2", kind="demo")
        flags = issues(first, later)
        self.assertIn("先备知识", flags)
        self.assertIn("缩写", flags)
        self.assertEqual(issues(later), "")

    def test_subscript_basis_and_variable_meaning(self):
        def formula(text):
            return screen(dict(type="formula", title="左孩子的下标", latex="j=2i", text=text))
        flags = issues(formula("直接可得。"))
        self.assertIn("下标来源", flags)
        self.assertIn("符号含义", flags)
        self.assertIn("公式依据", flags)
        self.assertEqual(issues(formula(
            "从一开始按层给完全二叉树编号。i 是父位置，j 是左孩子位置。因为前面每个父位置各占两个孩子位置，"
            "根占第一格，所以数过前 i 减一个父位置的孩子后，下一格就是 i 的两倍。只有存在这个位置才有左孩子。")), "")

    def test_pointer_and_change_of_variables(self):
        code = dict(source=REF, text="q = p->next;\np = q;")
        self.assertIn("指针顺序", issues(screen(paragraph("沿链表移动。"), code=code)))
        self.assertEqual(issues(screen(paragraph("先检查 p 非空，再把后继保存到 q，最后用 q 更新 p。"), code=code)), "")
        self.assertIn("代换前提", issues(screen(paragraph("作代换就能分开两边。"))))
        self.assertEqual(issues(screen(paragraph("令新变量为位置减去位移。作代换时保持时间不变。"))), "")

    def test_visible_graph_and_missing_reference(self):
        self.assertIn("图文位置", issues(screen(paragraph("如图所示，左边先处理。"))))
        image = dict(source=REF, caption="两个队列", notes=[dict(label="队尾", detail="在此进入。", x=30, y=40)])
        self.assertIn("图文对应", issues(screen(paragraph("分批运行。"), images=[image])))
        self.assertEqual(issues(screen(paragraph("图中的队尾在右侧，箭头表示进入方向。"), images=[image])), "")

    def test_no_duplicate_replay_or_unjustified_jump(self):
        steps = walk("装入起点。", "显然到达终点。")
        first = screen(steps)
        again = screen(steps, pid="demo-2", kind="demo")
        flags = issues(first, again)
        self.assertIn("推理跳步", flags)
        self.assertIn("demo-2：初读核对 · 重复演算", flags)
        self.assertEqual(issues(screen(walk("装入起点。", "因为只有一条边通向终点，所以沿它移动。"))), "")

    def test_remove_only_editorial_prefixes(self):
        raw = dict(title="【formal】数组", introduction="本拍目标：用原始输入比较。",
                   blocks=[walk("【demo】取数。", "鼓点中本拍与下一拍之间有停顿。"),
                           dict(type="formula", latex="x", title="位置", text="原文说“本拍目标：取样”。")],
                   code=dict(text="本拍目标：保留课件原文。"))
        clean_labels(raw)
        self.assertEqual(raw["title"], "数组")
        self.assertEqual(raw["introduction"], "用原始输入比较。")
        self.assertEqual(raw["blocks"][0]["steps"][0]["text"], "取数。")
        self.assertIn("本拍与下一拍", raw["blocks"][0]["steps"][1]["text"])
        self.assertIn("本拍目标", raw["blocks"][1]["text"])
        self.assertIn("本拍目标", raw["code"]["text"])

    def test_single_rewrite_rechecks_steps_and_preserves_neighbors(self):
        for diagram in (False, True):
            page = screen(walk("第一种情况。", "直接可得新位置。", diagram=diagram))
            later = screen(paragraph("换一种输入。"), kind="demo", pid="demo-2")
            lesson = Lesson(pages=[page, later], review_flags=["以前的记录"])
            refresh_reading(lesson)
            before = lesson.model_dump_json()
            changes = dict(title=page.title, introduction=page.introduction, claim=page.claim,
                           block_texts={"0": ["第一种情况。", "因为前面已有两人，排在他们后面就是第三位。"]})
            with patch("knowterra.quality.complete", return_value=json.dumps(changes)) as call:
                revised = regenerate_page(Settings(), lesson, page.id)
            if not diagram:
                self.assertIn("推理跳步", str(json.loads(call.call_args.args[1][1]["content"])["初读核对"]))
            self.assertNotIn("推理跳步", str(revised.review_flags))
            self.assertIn("以前的记录", revised.review_flags)
            self.assertEqual(revised.pages[1], later)
            items = revised.pages[0].blocks[0].items if diagram else revised.pages[0].blocks[0].steps
            self.assertEqual(items[1].title, "位置1")
            self.assertIn("第三位", items[1].text)
            changes["block_texts"]["0"].pop()
            with patch("knowterra.quality.complete", return_value=json.dumps(changes)), self.assertRaises(ModelError):
                regenerate_page(Settings(), lesson, page.id)
            self.assertEqual(lesson.model_dump_json(), before)


class OldMapTests(TestCase):
    def test_known_pair_retains_body_evidence_but_qualifier_mismatch_does_not(self):
        files = [deck("Elastic Collision")]
        item = node("x", "弹性碰撞", [1])
        item["summary"] = "弹性碰撞（Elastic Collision）保持系统总动能。"
        graph, _ = generate(files, draft(item))
        target = graph._nodes_by_id()["x"]
        for raw, expected in [("Elastic Collision", "evidence"), ("Inelastic Collision", "missing")]:
            target.lesson = Lesson(pages=[screen(paragraph(f"弹性碰撞（{raw}）是指碰撞前后总动能不变的碰撞。"))])
            row = next(r for r in course_audit(files, graph)["items"] if r["kind"] == "concept")
            self.assertEqual(row["lesson_status"], expected)

    def audit(self, raw, title, text, page=1, degraded=False):
        files = [deck(raw, "测试资料")]
        graph, _ = generate(files, draft(node("x", title, [1, 2])))
        target = graph._nodes_by_id()["x"]
        if text:
            lesson_page = screen(paragraph(text), degraded=degraded)
            lesson_page.sources[0].page = page
            target.lesson = Lesson(pages=[lesson_page])
        return next(r for r in course_audit(files, graph)["items"] if r["kind"] == "concept" and r["text"] == raw)

    def test_cited_definition_can_explain_an_old_map_without_changing_the_map(self):
        raw = "Elastic Collision"
        text = "弹性碰撞（Elastic Collision）是指碰撞前后总动能不变的碰撞。"
        row = self.audit(raw, "弹性碰撞", text)
        self.assertEqual((row["status"], row["lesson_status"], row["lesson_page"]), ("taught", "evidence", "formal-1"))
        for other in ("", "弹性碰撞（Elastic Collision）。", text.replace("Elastic", "Inelastic")):
            self.assertEqual(self.audit(raw, "弹性碰撞", other)["status"], "translation")
        for kwargs in (dict(page=2), dict(degraded=True)):
            self.assertEqual(self.audit(raw, "弹性碰撞", text, **kwargs)["status"], "translation")

    def test_subtopic_needs_its_own_explanation(self):
        raw = "低温气体扩散"
        self.assertEqual(self.audit(raw, "气体扩散", "气体扩散是指气体分子逐渐散开。")["status"], "uncovered")
        self.assertEqual(self.audit(raw, "气体扩散", raw+"是指气体在较低温度下逐渐散开的过程。")["status"], "taught")
