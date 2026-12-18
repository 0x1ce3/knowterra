import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import teaching_pilot as pilot


class TeachingPilotTest(unittest.TestCase):
    def test_alternative_inputs_exclude_transfer_key_and_share_context(self):
        content = [{"type": "text", "text": "原图资料"}]
        direct = pilot.prompt(content, "B")
        demo = pilot.prompt(content, "C")
        self.assertEqual(demo[1], direct[1])
        self.assertEqual(demo[0]["content"], direct[0]["content"] + "\n" + pilot.DEMO)
        revision = pilot.prompt(content, "D", "冻结稿", "审阅意见")
        self.assertIn("冻结稿", revision[1]["content"][1]["text"])
        self.assertEqual(len(content), 1)
        for q in pilot.CHALLENGES.values():
            self.assertNotIn(q, json.dumps([direct, demo, revision], ensure_ascii=False))

    def test_readable_denominator_and_tokens(self):
        rows = [dict(stage="writing", readable=True, rejected="x", input_chars=50, images=1, tokens=100),
                dict(stage="writing", readable=False, input_chars=40, images=0, tokens=None),
                dict(stage="check", readable=True, input_chars=10, images=0, tokens=30)]
        counts = pilot.measure(rows)
        self.assertEqual((counts["rejected"], counts["readable_pages"]), (1, 1))
        self.assertIsNone(counts["total_tokens"])
        self.assertEqual(pilot.measure(rows[:1])["total_tokens"], 100)

    def test_failed_sample_not_replaced_or_exported(self):
        labels = {"tree": {"甲": "A", "乙": "B"}}
        arms = {"A": {"pages": [], "reason": "内部日志"}, "B": {"pages": pilot.prose("## 小例子\n</script>正文", "备用")}}
        with patch("scripts.teaching_reader._math_assets", return_value=""):
            html = pilot.bundle({"tree": {"arms": arms, "title": "树"}}, {"tree": {"sources": []}}, labels, "BATCH")
        self.assertIn("小例子", html)
        self.assertNotIn("内部日志", html)
        self.assertNotIn("</script>正文", html)
        self.assertNotIn('"label": "甲"', html)
        self.assertIn('"label": "乙"', html)
        self.assertIsNone(pilot.bundle({}, {}, labels, "BATCH"))

    def test_four_treatments_and_shared_revision_with_no_live_calls(self):
        from types import SimpleNamespace
        cfg = pilot.model.Settings(budget=pilot.model.RequestBudget(8))
        case = dict(config=cfg, node=SimpleNamespace(title="测试"), neighbors={}, materials=[],
                    hierarchy={}, project_id="project", source_digest="s", packet_hash="h", content=[])
        seq = iter(["直接", "原始示范稿", "修改建议", "定稿"])
        def send(settings, messages, remaining=None):
            settings.budget.reserve()
            return next(seq)
        with TemporaryDirectory() as td, patch.object(pilot, "check_commit"), \
                patch.object(pilot.model, "_send_completion", side_effect=send) as sm, \
                patch.object(pilot.gen, "generate_lesson", side_effect=pilot.model.ModelError("出题前失败")):
            out = Path(td) / "tree"
            run, stop = pilot.experiment("tree", case, out, "fake")
            self.assertFalse(stop)
            self.assertEqual(run["arms"]["A"]["status"], "failed")
            self.assertEqual(run["arms"]["D"]["sent"], 2)
            self.assertEqual(run["arms"]["D"]["pages"][0]["body"], "定稿")
            self.assertIn("原始示范稿", str(sm.call_args_list[-1]))
            self.assertIn("修改建议", str(sm.call_args_list[-1]))
            self.assertEqual(pilot.read(out / "reply-04.json")["commit"], "fake")
