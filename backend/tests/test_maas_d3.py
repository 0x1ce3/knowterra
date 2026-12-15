"""Offline replays of D.2 failures, with no paid model calls."""
import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from backend.knowterra import lesson_generation as generation, lesson_script, model
from backend.knowterra.lesson_exercises import executable_groups
from backend.knowterra.schema import LessonPage
from test_semantic_outline import deck

MAAS = model.Settings(url="https://api.modelarts-maas.com/openai/v1", model="OpenPangu-2.1-pro")


class DefinitionOrderTests(TestCase):
    def test_bottom_first_requires_both_affirmative_conditions(self):
        def build(sentence):
            page = SimpleNamespace(kind="formal", id="formal-2", sources=[object()], placeholder=False,
                                   degraded=False, introduction=sentence, claim=None, blocks=[], code=None)
            return executable_groups([page], "判断完全二叉树")

        rule = "底层节点靠左连续、其余各层全满的二叉树是完全二叉树"
        groups = build("由此可见，" + rule + "。")
        self.assertEqual([len(g) for g in groups], [2, 2])
        self.assertTrue(all(q.evidence == rule and q.review_page == "formal-2" for g in groups for q in g))
        for invalid in (rule.replace("靠左", "靠右"), rule.replace("全满", "未满"),
                        "有人说" + rule, rule + "吗？", rule + "？", rule.replace("、其余各层全满", "")):
            self.assertIsNone(build(invalid))


class SourceSplitTests(TestCase):
    def test_only_direct_child_duplicates_may_relieve_parent_overflow(self):
        original = json.dumps({"regions": [{"id": "r", "nodes": [
            {"id": "s", "source_pages": list(range(1, 12))}, {"id": "other", "source_pages": [1]}]}]})
        child = dict(id="c", region="r", title="子问题", summary="独立推导", parent_id="s", source_pages=[12, 13])
        patch_data = dict(links=[dict(id="s", source_pages=[12, 13, 14])], add=[child])
        result = model._apply_source_patch(original, patch_data, {12, 13, 14})
        parent, _, added = result["regions"][0]["nodes"]
        self.assertEqual(parent["source_pages"], [*range(1, 12), 14])
        self.assertEqual(added["source_pages"], [12, 13])
        for replacement in (dict(parent_id="other"), dict(source_pages=[12])):
            with self.assertRaisesRegex(ValueError, "引用超过"):
                model._apply_source_patch(original, {**patch_data, "add": [{**child, **replacement}]}, {12, 13, 14})


class JointPlanningTests(TestCase):
    def plan(self, level, change=None):
        ref = model.SourceRef(material_id="intro", page=2)
        n = model.Node(id="order", title="顺序", level=level, summary="比较保存顺序。", source_refs=[ref])
        actions = ["formal", "demo", "counter"] + (["transfer"] if level == "section" else [])
        plan = dict(claim="堆栈与队列的取出次序不同。", hook="取文件", exit_hook="判断取出顺序。",
                    steps=[dict(action=a, purpose="取出并记录", fact_ids=["f1"]) for a in actions])
        facts = dict(f1=(ref, "核对顺序"))
        conventional = lesson_script._expand_proposal(plan, n, facts, [], [])
        if change:
            change(plan)
        with patch.object(lesson_script, "complete", return_value=json.dumps(conventional)) as call:
            result = lesson_script.generate_script(
                MAAS, n, [deck("无关", "核对顺序")], {}, facts=facts, proposal=plan,
                prerequisites=("存入",), confusions=("先后混淆",), teaching=Mock(outline=lambda: {}))
        self.assertEqual(call.call_count, int(bool(change)))
        self.assertTrue(all(b.source_refs == [ref] for b in result.beats))
        self.assertEqual([b.action for b in result.beats], ["hook", *actions, "close"])
        return result

    def test_valid_plan_does_not_resend_sources(self):
        for level in ("leaf", "section"):
            script = self.plan(level)
            self.assertEqual(script.prereq, ["存入"])
            self.assertEqual(script.beats[3].misconception, "先后混淆")
            self.assertEqual(script.beats[0].fact_ids, [])

    def test_fallback_on_bad_plan_only(self):
        for change in (lambda p: p.update(next_node_id="missing"),
                       lambda p: p["steps"].pop(),
                       lambda p: p["steps"][0].update(fact_ids=["new"]),
                       lambda p: p["steps"][0].update(fact_ids=["f1", "f1"]),
                       lambda p: p["steps"][1].update(source_refs=[dict(material_id="intro", page=1)])):
            self.plan("section", change)


class RecoveryTests(TestCase):
    def test_reject_tree_contradiction_before_prediction(self):
        for child in ("F", "空"):
            tree = dict(type="binary-traversal", title="顺序", root="B", mode="orders",
                        children={"B": ["D", "F"], "D": [None, None], "F": ["E", None], "E": [None, None]})
            page = LessonPage(id="demo-3", kind="demo", title="遍历", introduction="按先序遍历逐个调用。",
                              sources=[dict(material_id="intro", page=2)],
                              blocks=[tree, dict(type="text", title="回溯", text=f"B 的右孩子为{child}。")])
            if child == "空":
                with self.assertRaisesRegex(ValueError, "B 的右孩子为 F"):
                    generation._check_demo_tree(page, {})
            else:
                generation._check_demo_tree(page, {})

    def test_causal_control_repeated(self):
        body = "电子通过双缝，观察累计分布。"
        q = SimpleNamespace(question="颗粒逐个通过，如何验证碰撞假说？",
                            options=["稀释至逐个通过", "改变颜色"], answer_index=0, explanation="控制变量。")
        with self.assertRaises(ValueError):
            generation._check_transfer_mechanism(q, dict(scene="颗粒"), body)
        q.question = "大量颗粒同时通过，如何验证碰撞假说？"
        generation._check_transfer_mechanism(q, dict(scene="颗粒"), body)

    def test_retry_only_the_throttled_check(self):
        busy = model.ModelError("busy", 429)
        for final in ("ok", busy):
            stats = generation.LessonGenerationStats()
            with patch.object(generation, "sleep") as wait, patch.object(generation, "complete", side_effect=[busy, final]) as send:
                if final is busy:
                    with self.assertRaises(model.ModelError):
                        generation._prediction_call(MAAS, [], stats)
                else:
                    self.assertEqual(generation._prediction_call(MAAS, [], stats), "ok")
                wait.assert_called_once_with(5)
                self.assertEqual(stats.fast_model_calls, send.call_count)
                self.assertEqual(send.call_count, 2)

    def test_slots_released_after_transport_failure(self):
        barrier = Barrier(4, timeout=4)
        release = Barrier(4, timeout=4)

        def busy(*args):
            barrier.wait()
            release.wait()
            raise model.ModelError("busy", 429)

        with ThreadPoolExecutor(max_workers=3) as pool, patch.object(model, "_send_completion", side_effect=busy):
            pending = [pool.submit(model.complete, MAAS, []) for _ in range(3)]
            barrier.wait()
            with self.assertRaisesRegex(model.ModelError, "等待模型空位"):
                model.complete(model.replace(MAAS, review_timeout=0.02), [])
            release.wait()
            for job in pending:
                with self.assertRaisesRegex(model.ModelError, "busy"):
                    job.result()
        with patch.object(model, "_send_completion", return_value="ok"):
            self.assertEqual(model.complete(MAAS, []), "ok")
