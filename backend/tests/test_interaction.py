"""Action drafts are untrusted. The source pack is supplied and checked independently."""

import json
from pathlib import Path
import shutil
import subprocess
import unittest

from knowterra.interaction import OPERATIONS, Target, prepare_interaction, proposal_context
from scripts.fixtures.interaction_cases import CASES, bill, bill_steps, call, contrast, logistics, text, window, window_steps


def run(case, **kw):
    draft, target, pages = case
    return prepare_interaction(json.dumps(draft), target, pages, **kw)


class InteractionTests(unittest.TestCase):
    def accept(self, case):
        outcome = run(case)
        self.assertIsNone(outcome.reason)
        self.assertIsNotNone(outcome.lab)
        return outcome.lab.public_payload()

    def reject(self, result, reason=""):
        self.assertIsNone(result.lab)
        self.assertTrue(result.reason)
        self.assertIn(reason, result.reason)
        self.assertIsNone(result.check("increase"))
        self.assertIsNone(result.check(None))

    def test_archived_q07_fails_q11_reaches_both_rates_q06_does_not_repeat_maximum(self):
        self.reject(run(bill("q07")), "刻度 0")
        result = self.accept(bill())
        self.assertEqual(result["activity"]["values"][99:102], [["99", "49.50"], ["100", "50.00"], ["101", "50.80"]])
        self.assertEqual(result["activity"]["values"][-1], ["300", "210.00"])
        self.assertIn("90.00 元", result["checkpoint"]["explanation"])
        self.assertEqual(result["activity"]["boundaries"], [100])
        probability = self.accept(window())
        self.assertEqual(len(probability["activity"]["values"]), 751)
        self.assertIn("0.4375", probability["checkpoint"]["explanation"])
        self.assertNotIn("最大", probability["checkpoint"]["explanation"])

    def test_sparse_evidence_must_also_verify_interior_points(self):
        draft, target, pages = bill()
        facts = target["evidence"]
        facts["readings"] = {x: y for x, y in facts["readings"].items()
                             if x in {"0", "80", "99", "100", "101", "150", "300"}}
        case = draft, target, pages
        self.reject(run(case), "局部读数")
        facts["reference"] = ["add", ["div", "x", 2], ["mul", 0.3, ["max", 0, ["sub", "x", 100]]]]
        self.accept(case)
        # This fault is invisible at every supplied boundary and at the prediction points.
        draft["expression"] = ["add", draft["expression"],
                               ["max", 0, ["min", ["sub", "x", 12], ["sub", 14, "x"]]]]
        self.reject(run(case), "刻度 13")

    def test_change_in_value_and_change_in_increments_are_different_questions(self):
        self.assertTrue(run(window()).check("increase"))
        self.assertTrue(run(window_steps()).check("equal"))
        self.assertIn("+0.0005", self.accept(window_steps())["checkpoint"]["explanation"])
        case = bill_steps()
        self.assertTrue(run(case).check("increase"))
        self.assertIn("+0.80 元", self.accept(case)["checkpoint"]["explanation"])
        case[0]["target"] = "102"
        self.reject(run(case), "连续移动")

    def test_boundary_witnesses_and_capability_revocation(self):
        draft, target, pages = bill()
        for key in ["0", "80", "99", "100", "101", "150", "300"]:
            readings = target["evidence"]["readings"]
            saved = readings.pop(key)
            self.reject(run((draft, target, pages)), "分界两侧")
            readings[key] = saved
        for op in ("min", "max"):
            self.reject(run((draft, target, pages), operations=OPERATIONS - {op}), "算子")
        draft["expression"] = ["interpolate", "x", 10]
        self.reject(run((draft, target, pages)), "算子")

    def test_raw_decimal_is_preserved_before_parsing(self):
        draft, target, pages = window()
        target["evidence"].update(upper="1", step="1", precision=8, readings={"0": "0", "1": "0.00000001"})
        draft.update(target="1", expression=["mul", "x", ["sub", "TOKEN", 999999999999]])
        raw = json.dumps(draft).replace('"TOKEN"', "999999999999.00000001")
        result = prepare_interaction(raw, target, pages)
        self.assertTrue(result.check("increase"), result.reason)
        self.assertIn("0.00000001", result.lab.public_payload()["checkpoint"]["explanation"])
        for token in ("1e-9999", "Infinity", "NaN", "true"):
            self.reject(prepare_interaction(raw.replace("999999999999.00000001", token), target, pages))

    def test_reverse_equal_and_out_of_grid(self):
        draft, target, pages = window()
        draft.update(initial="0.75", target="0")
        case = draft, target, pages
        self.assertTrue(run(case).check("decrease"))
        for x in ("0.75", "0.00001", "-1", "1"):
            self.reject(run(({**draft, "target": x}, target, pages)))
        draft.update(initial="0", target="1", expression=["sub", "x", "x"])
        target["evidence"].update(upper="1", step="1", readings={"0": "0", "1": "0"})
        self.assertTrue(run(case).check("equal"))

    def test_material_and_page_are_both_required_before_showing_a_question(self):
        draft, target, pages = contrast()
        first, second = pages.keys()
        self.reject(run((draft, target, {first: pages[first]})), "来源页")
        self.reject(run((draft, target, {first: pages[second], second: pages[first]})), "来源页")
        self.reject(run((draft, {**target, "sources": target["sources"][:1]}, pages)), "两段")
        self.reject(prepare_interaction(json.dumps(draft), None, pages))
        self.reject(prepare_interaction(json.dumps(draft), {"id": "unknown"}, pages))

    def test_two_domains_and_ambiguous_condition(self):
        for factory, expected in ((contrast, "source1"), (text, "source0")):
            case = factory()
            payload = self.accept(case)
            self.assertTrue(run(case).check(expected))
            self.assertNotIn(payload["activity"]["highlight"], payload["checkpoint"]["question"])
            self.assertIn(payload["activity"]["highlight"], payload["checkpoint"]["explanation"])
            self.assertIn(payload["activity"]["contrast"], payload["checkpoint"]["explanation"])
            case[1]["evidence"].pop("contrast")
            self.reject(run(case), "对照依据")
            case[1]["evidence"].pop("criterion")
            self.assertTrue(run(case).check(expected))
        for phrase in ("幼苗", "不存在的词"):
            case = contrast()
            case[1]["evidence"]["condition"] = phrase
            self.reject(run(case), "唯一定位")

    def test_relation_direction_rebinds_question_and_grading_after_reorder_and_edge_change(self):
        draft, target, pages = call()
        case = draft, target, pages
        self.assertTrue(run(case).check("s"))
        draft["order"].reverse()
        self.assertTrue(run(case).check("s"))
        draft.update(focus="s", direction="outgoing")
        self.assertIn("「S」直接调用哪个对象", self.accept(case)["checkpoint"]["question"])
        self.assertTrue(run(case).check("p"))
        self.assertTrue(run(logistics()).check("river"))
        draft.update(focus="p", direction="incoming")
        link = target["evidence"]["links"][0]
        link.update(origin="k", span="K 直接调用 P")
        target["sources"][0]["quote"] = pages["trace", 3] = "K 直接调用 P。"
        self.assertTrue(run(case).check("k"))
        self.assertFalse(run(case).check("s"))

    def test_reject_reversed_missing_hidden_or_ambiguous_relations(self):
        draft, target, pages = call()
        case = draft, target, pages
        links = target["evidence"]["links"]
        self.reject(run(({**draft, "direction": "outgoing"}, target, pages)), "唯一对象")
        links[0].update(origin="p", destination="s")
        self.reject(run(case), "关系方向")
        links[0].update(origin="s", destination="p")
        target["sources"][0]["quote"] = pages["trace", 3] = "S 直接调用 P。K 直接调用 P。"
        self.reject(run(case), "未核对")
        links.append(dict(origin="k", destination="p", span="K 直接调用 P"))
        self.reject(run(case), "唯一对象")

    def test_draft_cannot_supply_authority_or_arbitrary_code(self):
        draft, target, pages = call()
        for patch in [{"correct_id": "k"}, {"question": "谁是被调用者？"}, {"target_id": "other"},
                      {"sources": target["sources"]}, {"evidence": target["evidence"]}, {"kind": "other"},
                      {"order": ["s", "k"]}, {"order": ["s", "s", "k"]}, {"script": "alert(1)"}]:
            self.reject(run(({**draft, **patch}, target, pages)))
        for raw in (None, "", " " * 8193, '{"kind":"relation",' + json.dumps(draft)[1:], "[" * 2000 + "]" * 2000):
            self.reject(prepare_interaction(raw, target, pages))
        self.reject(run((dict(target_id="trace", kind="need_evidence"), target, pages)), "不足")

    def test_context_exposes_capabilities_not_answer_keys_or_reference_formulas(self):
        for case in CASES:
            _, target, _ = case()
            ctx = proposal_context(Target.model_validate(target), operations=OPERATIONS - {"min"})
            serialized = json.dumps(ctx)
            for key in ("readings", "links", "reference", "condition", "correct_id", "criterion"):
                self.assertNotIn(f'"{key}"', serialized)
            self.assertEqual(ctx["target_id"], target["id"])
            if ctx["kind"] == "range":
                self.assertNotIn("min", ctx["operators"])

    def test_long_valid_sources_and_no_state_mutation(self):
        for factory in CASES:
            case = factory()
            _, target, pages = case
            source = target["sources"][0]
            quote = ("旁注。" * 150) + source["quote"]
            source["quote"] = pages[source["material_id"], source["page"]] = quote
            target["goal"] = "查阅。" * 200
            result = run(case)
            self.assertIsNotNone(result.lab, result.reason)
            item = result.lab.public_payload()
            correct = item["checkpoint"]["correct_id"]
            item["checkpoint"]["correct_id"] = "fake"
            self.assertTrue(result.check(correct))
            self.assertIsNone(result.check("fake"))
            self.assertIsNone(result.check(None))

    @unittest.skipUnless(shutil.which("node"), "Node required to compare the actual TypeScript reader")
    def test_reader_and_server_agree_on_every_choice_and_skip(self):
        if int(subprocess.check_output(["node", "-p", "process.versions.node.split('.')[0]"])) < 24:
            self.skipTest("Native TypeScript test uses Node 24")
        pairs = []
        for factory in CASES:
            lab = run(factory()).lab
            block = lab.public_payload()
            pairs.append([block, [[key, lab.check(key)] for key in
                                  [None, *(o["id"] for o in block["checkpoint"]["options"])]]])
        js = """
          import {readFileSync} from 'node:fs'
          import {strict as assert} from 'node:assert'
          import {evaluatePrediction} from './frontend/src/lib/interaction.ts'
          for (const [lab, cases] of JSON.parse(readFileSync(0,'utf8'))) {
            for (const [key, answer] of cases) {
              const result = evaluatePrediction(lab, key)
              assert.equal(result?.result, answer === null ? 'skipped' : answer ? 'correct' : 'incorrect', lab.title)
            }
          }
        """
        process = subprocess.run(["node", "--input-type=module", "-e", js], input=json.dumps(pairs),
                                 cwd=Path(__file__).resolve().parents[2], capture_output=True, text=True)
        self.assertEqual(process.returncode, 0, process.stderr)


if __name__ == "__main__":
    unittest.main()
