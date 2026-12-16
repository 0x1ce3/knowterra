from hashlib import sha256
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from scripts.accept_step2 import RULE_TABLE_SHA256
from scripts.lesson_rules import RULES, budget_rows, register_rules, render_rule_table, verify_rule_sites

ROOT = Path(__file__).resolve().parents[2]


class LessonRuleRegistryTests(unittest.TestCase):
    def test_missing_grade_is_rejected_during_registration(self):
        with self.assertRaisesRegex(AssertionError, "Q01.*明确标记等级"):
            register_rules([{"id": "Q01", "recommended_chars": {}}])

    def test_budget_sums_independent_constraints_and_reports_overage(self):
        rules = register_rules([
            {**RULES["Q03"], "recommended_chars": {"hook": 100}},
            {**RULES["G13"], "recommended_chars": {"hook": 85}},
        ])
        row, = budget_rows(rules, {"hook": 150})
        self.assertEqual(row, ("hook", 185, 150, {"Q03": 100, "G13": 85}))
        self.assertIn("超出 35 字；Q03 100 + G13 85", render_rule_table(rules))

    def test_frozen_registry_covers_live_sites_and_acceptance_digest(self):
        verify_rule_sites(RULES, ROOT)
        self.assertEqual(sha256(render_rule_table(RULES).encode("utf-8")).hexdigest(), RULE_TABLE_SHA256)

    def test_duplicate_site_cannot_hide_under_a_new_id(self):
        with self.assertRaisesRegex(AssertionError, "位置缺失或重复"):
            register_rules([RULES["Q01"], {**RULES["Q01"], "id": "Q99"}])

    def test_unregistered_and_stale_sites_are_rejected_with_move_hint(self):
        wrong = {**RULES, "Q01": {**RULES["Q01"], "site": "lesson_quality.py:0"}}
        with self.assertRaisesRegex(AssertionError, r"未注册规则位置.*失效注册.*Q01 → lesson_quality"):
            verify_rule_sites(wrong, ROOT)

    def test_unchanged_line_numbers_cannot_hide_a_rule_swap(self):
        wrong = {**RULES, "Q01": {**RULES["Q01"], "site": RULES["Q02"]["site"]},
                 "Q02": {**RULES["Q02"], "site": RULES["Q01"]["site"]}}
        with self.assertRaisesRegex(AssertionError, "锚点变化.*Q01.*Q02"):
            verify_rule_sites(wrong, ROOT)

    def test_cli_verify_is_read_only_and_legacy_export_is_reproducible(self):
        with TemporaryDirectory() as temp:
            directory = Path(temp)
            sentinel = directory / "verify"
            sentinel.write_bytes(b"keep")
            cmd = [sys.executable, str(ROOT / "scripts" / "lesson_rules.py")]
            verified = subprocess.run([*cmd, "verify"], cwd=directory, capture_output=True, check=True)
            self.assertIn(f"RULES OK: {len(RULES)} SHA: {RULE_TABLE_SHA256}".encode(), verified.stdout)
            self.assertEqual(sentinel.read_bytes(), b"keep")
            self.assertEqual(list(directory.iterdir()), [sentinel])
            subprocess.run([*cmd, "table.md"], cwd=directory, capture_output=True, check=True)
            self.assertEqual((directory / "table.md").read_bytes(), render_rule_table(RULES).encode("utf-8"))
