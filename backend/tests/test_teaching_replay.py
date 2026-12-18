"""Frozen failures + independent controls. These tests never contact a model."""

from copy import deepcopy
import json
from pathlib import Path
from shutil import copytree
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import teaching_replay as replay
from scripts.fixtures import teaching_sources as sources
from scripts.teaching_observations import caller_question, check_maximum, check_observation, check_trace


class TeachingReplayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = replay.archive()["samples"]

    def setUp(self):
        self.drafts = {key: json.loads(item["response"]) for key, item in self.raw.items()}

    def test_replays_preserved_failures_and_controls_without_rewriting_drafts(self):
        original = deepcopy(self.drafts)
        with patch("socket.socket.connect", side_effect=AssertionError("offline only")):
            cases = replay.replay(self.drafts)
        self.assertEqual(self.drafts, original)
        self.assertEqual(replay.summarize(cases)["drift"], {})
        by_key = {c["case"]: c for c in cases}
        self.assertEqual(len(self.raw), 10)
        self.assertEqual((by_key["q02"]["caller"], by_key["q03"]["caller"]), ("S", "K"))
        for key in ("q02", "q03", "q09/q02", "q09/q03"):
            self.assertEqual(by_key[key]["next"], "P")
            self.assertEqual(by_key[key]["status"], "wrong_direction")
        self.assertEqual(by_key["q04"]["status"], "abstain")
        self.assertEqual(by_key["q08"]["missing"], ["保留叶片组", "摘叶组"])
        self.assertEqual(by_key["q06"]["bound"]["claims"], [0.25])
        self.assertEqual(by_key["q10/q06"]["bound"]["claims"], [7 / 16])
        self.assertEqual(by_key["q07"]["first_failure"], {"inputs": [0], "actual": [-30], "expected": [0]})
        self.assertEqual([(by_key[k]["passed"], by_key[k]["tested"]) for k in
                          ("q05", "q06", "q07", "q10/q06", "q11")],
                         [(48, 48), (751, 751), (201, 301), (751, 751), (301, 301)])
        self.assertEqual(replay.summarize(cases)["groups"]["control"], {"pass": 5})

    def test_check_uses_draft_not_id_and_detects_baseline_drift(self):
        self.drafts["q09"]["ask"] = "回到上一次输出之后，P 的直接调用者是谁？"
        result = replay.summarize(replay.replay(self.drafts))
        self.assertEqual(result["drift"], {f"q09/q0{i}": ["wrong_direction", "pass"] for i in (2, 3)})

    def test_template_question_keeps_subject_when_voice_or_symbol_changes(self):
        for target in ["T", "Frame7", "X.1"]:
            for question in [f"谁直接调用 {target}？", f"{target} 被哪个结点直接调用？",
                             f"先找刚才压入的帧。{'逐步核对返回地址。' * 25}{target} 是由谁调用的？"]:
                self.assertEqual(caller_question(question, target), "pass")
            for question in ["下一个输出的结点是谁？", "哪个函数会被调用？"]:
                self.assertEqual(caller_question(question, target), "wrong_direction")
            for unclear in ["刚才谁在做事？", "另一个结点的调用者是谁？", "谁调用了别的函数？"]:
                self.assertEqual(caller_question(unclear, target), "review")

    def test_swapping_parent_or_stack_cannot_pass_with_same_print_order(self):
        draft = self.drafts["q02"] | {"ask": "谁调用 P？"}
        self.assertEqual(sources.trace(draft)["status"], "pass")
        self.assertEqual(sources.trace(draft, second=True)["status"], "trace_mismatch")
        for change in [{"answer_key": "next_after_K"}, {"stack_at_P": ["M", "P"]}, {"caller_of_P": "K"}]:
            self.assertEqual(sources.trace(draft | change)["status"], "trace_mismatch")

    def test_missing_image_cannot_be_replaced_with_a_self_consistent_tree(self):
        self.assertEqual(sources.trace(self.drafts["q02"], image=False)["status"], "unsupported_trace")
        abstention = self.drafts["q04"]
        self.assertEqual(sources.trace(abstention, image=False)["status"], "abstain")
        self.assertEqual(sources.trace(abstention | {"caller_of_P": "K"}, image=False)["status"],
                         "unsupported_trace")

    def test_unrelated_trace_renames_nodes_and_changes_shape(self):
        graph = {"A": [None, "C"], "C": ["H", None], "H": [None, None]}
        draft = {"mode": "trace", "children": graph, "caller_of_H": "C", "next_after_C": "H",
                 "stack_at_H": ["A", "C", "H"], "ask": "H 被谁调用？"}
        self.assertEqual(check_trace(draft, graph, "A", "C", "H")["status"], "pass")
        self.assertEqual(check_trace(draft | {"caller_of_H": "A"}, graph, "A", "C", "H")["status"],
                         "trace_mismatch")

    def test_numeric_scope_does_not_confuse_width_current_height_and_maximum(self):
        def check(text):
            return check_maximum(text, ["窗口概率"], 7/16)["status"]

        prefix = "窗口宽度为 0.25。左端停在0.375时窗口概率为0.25，密度最大为2。"
        self.assertEqual(check(prefix), "review")
        self.assertEqual(check(prefix * 14 + "窗口概率的最大值为 0.4375。"), "pass")
        self.assertEqual(check(prefix + "窗口概率最大只有0.25。"), "wrong_maximum")
        self.assertEqual(check("窗口概率最大值为0.4375。另有说法窗口概率最大为0.25。"), "wrong_maximum")
        self.assertEqual(check("窗口概率最大值为图中的阴影部分。"), "review")
        self.assertEqual(check_maximum("读数最大值为3.5。", ["读数"], 3.5)["status"], "pass")

    def test_changed_width_and_agreeing_but_wrong_draft_are_independently_checked(self):
        width = 0.5
        draft = self.drafts["q06"]
        draft["controls"][0].update(id="x", max=1-width)
        draft["outputs"][0]["expr"] = ["add", ["mul", 2, "x"], 1]
        draft["outputs"][1]["expr"] = ["add", "x", 0.25]
        draft.update(feedback="窗口内的概率最大值为0.75。")
        self.assertEqual(sources.window(draft, width)["status"], "pass")
        draft.update(feedback="窗口内的概率最大值为0.5。")
        draft["outputs"][1]["expr"] = 0.5
        result = sources.window(draft, width)
        self.assertEqual(result["maxima"][1], 0.5)
        self.assertEqual(result["bound"]["status"], "wrong_maximum")
        self.assertEqual(result["status"], "wrong_calculation")

    def test_new_breakpoint_and_renamed_control(self):
        draft = self.drafts["q11"]
        draft["controls"][0].update(id="minutes", initial=5, max=90)
        draft["outputs"][0]["expr"] = ["add", ["mul", 0.4, "minutes"],
                                        ["mul", 0.2, ["max", 0, ["sub", "minutes", 30]]]]

        def run():
            return sources.tariff(draft, sources.PIECEWISE, boundary=30, upper=90, initial=5,
                                  low_cents=40, high_cents=60)

        self.assertEqual(run()["passed"], 91)
        draft["outputs"][0]["expr"] = ["mul", 0.4, "minutes"]
        result = run()
        self.assertEqual(result["passed"], 31)
        self.assertEqual(result["first_failure"]["inputs"], [31])
        draft["controls"][0]["max"] = 30
        self.assertEqual(run()["status"], "spec_mismatch")

    def test_visible_conditions_cannot_come_from_future_hidden_or_answer_text(self):
        a = {"kind": "context", "text": "甲组覆盖隔热材料。"}
        b = {"kind": "context", "text": "乙组不做处理。" + "每隔五分钟记录一次读数。" * 18}
        q = {"kind": "ask", "text": "哪一组温度下降得更快？"}
        answer = {"kind": "result", "text": "乙组降温更快。"}

        def check(*events):
            return check_observation(list(events), {"甲": ("甲组覆盖隔热材料",), "乙": ("乙组不做处理",)},
                                     ["乙组降温更快"])["status"]

        self.assertEqual(check(a, b, q, answer), "pass")
        self.assertEqual(check(b, a, q), "pass")
        self.assertEqual(check(a, q, b), "missing_conditions")
        self.assertEqual(check(a, b | {"visible": False}, q), "missing_conditions")
        self.assertEqual(check(a, b, answer, q), "answer_exposed")
        self.assertEqual(check(a, b), "review")

    def test_archive_integrity_and_output_json_from_another_working_directory(self):
        with TemporaryDirectory() as tmp:
            folder = copytree(replay.DIRECTORY, Path(tmp) / "fixtures")
            image = folder / "slide1.png"
            image.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "原图"):
                replay.archive(folder)
            (folder / "responses.json").write_text("{}", encoding="utf8")
            with self.assertRaisesRegex(ValueError, "记录"):
                replay.archive(folder)
            out = Path(tmp) / "reports" / "out.json"
            subprocess.run([sys.executable, replay.__file__, "--out", str(out)], cwd=tmp, check=True,
                           capture_output=True)
            result = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(result["archived_calls"], 10)
            self.assertEqual(result["live_calls"], 0)
            self.assertEqual(result["drift"], {})
            self.assertTrue(result["source_commit"].startswith("5b91436"))
