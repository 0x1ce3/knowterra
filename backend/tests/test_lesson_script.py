import json
import unittest
from copy import deepcopy
from unittest.mock import patch

from backend.knowterra.lesson_script import fallback_script, generate_script
from backend.knowterra.model import ModelError, Settings
from backend.knowterra.schema import Node, SourcePage, SourceRef
from backend.knowterra.store import MaterialRecord


class LessonScriptTests(unittest.TestCase):
    def setUp(self):
        self.settings = Settings(url="http://model.invalid/v1", model="mock")
        self.first = {"material_id": "storage", "page": 3}
        self.second = {"material_id": "comparison", "page": 3}
        self.node = Node(id="storage", title="顺序存储", summary="从父下标推到孩子下标。",
                         source_refs=[self.first, self.second])
        self.materials = [
            MaterialRecord("storage", "存储.pdf", "pdf", [
                SourcePage(number=3, text="编号从 1 开始。"),
                SourcePage(number=4, text="本节点未引用的课件页。"),
            ]),
            MaterialRecord("comparison", "对比.pdf", "pdf", [SourcePage(number=3, text="稀疏的树会占用空位。")]),
            MaterialRecord("foreign", "其他教材.pdf", "pdf", [SourcePage(number=3, text="无关课件的同号页。")]),
        ]
        self.neighbors = {"sparse": "稀疏二叉树"}
        self.fixture = {
            "claim": "连续编号能用父位置推算孩子位置。",
            "prereq": ["按层编号"],
            "beats": [
                {"action": "hook", "purpose": "提出从父位置找到孩子的问题。", "source_refs": [self.first]},
                {"action": "formal", "purpose": "用从 1 开始的编号推导下标。", "source_refs": [self.first]},
                {"action": "demo", "purpose": "比较连续编号与带空位的编号。", "source_refs": [self.second],
                 "misconception": "以为所有树的编号都没有空位。"},
            ],
            "exit_hook": "下一步看稀疏二叉树如何留下空位。",
        }

    def generate(self):
        return generate_script(self.settings, self.node, self.materials, self.neighbors)

    def test_generates_ordered_script_with_only_the_nodes_cited_pages(self):
        with patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(self.fixture)) as request:
            script = self.generate()
        request.assert_called_once()
        messages = request.call_args.args[1]
        supplied = json.loads(messages[1]["content"])
        self.assertEqual(supplied["相邻节点"], self.neighbors)
        self.assertEqual([(item["material_id"], item["page"]) for item in supplied["课件出处"]],
                         [("storage", 3), ("comparison", 3)])
        self.assertEqual(script.beats[2].source_refs[0].model_dump(), self.second)
        self.assertEqual([beat.action for beat in script.beats], ["hook", "formal", "demo"])

    def test_retries_invalid_json_or_out_of_order_beats_once(self):
        reversed_fixture = {**self.fixture, "beats": list(reversed(self.fixture["beats"]))}
        for first in ("未返回 JSON", json.dumps(reversed_fixture)):
            with self.subTest(first=first):
                with patch("backend.knowterra.lesson_script.complete",
                           side_effect=[first, json.dumps(self.fixture)]) as request:
                    script = self.generate()
                self.assertEqual(request.call_count, 2)
                self.assertIn("上一版脚本未通过校验", request.call_args.args[1][-1]["content"])
                self.assertEqual(script.claim, self.fixture["claim"])

    def test_fallback_script_keeps_contradictions_and_pages_grounded_in_verified_facts(self):
        facts = {
            "fact-1": (SourceRef(**self.first), "编号从 1 开始。"),
            "fact-2": (SourceRef(**self.second), "稀疏的树会占用空位。"),
            "fact-3": (SourceRef(**self.first), "不满的最后一层编号不连续。"),
        }
        script = fallback_script(self.node, facts, {"fact-1": "concept", "fact-2": "example", "fact-3": "boundary"},
                                 self.neighbors, require_counter=True)
        self.assertIsNotNone(script)
        self.assertEqual([beat.action for beat in script.beats], ["hook", "formal", "demo", "counter", "close"])
        self.assertEqual(script.next_node_id, "sparse")
        self.assertTrue(all(beat.source_refs for beat in script.beats))
        self.assertEqual({fact_id for beat in script.beats for fact_id in beat.fact_ids}, set(facts))
        self.assertIn("稀疏二叉树", script.exit_hook)

    def test_rejects_an_uncited_document_with_the_same_page_number_after_two_attempts(self):
        invalid = deepcopy(self.fixture)
        invalid["beats"][0]["source_refs"] = [{"material_id": "foreign", "page": 3}]
        with patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(invalid)) as request:
            with self.assertRaisesRegex(ModelError, "未通过结构或出处校验") as error:
                self.generate()
        self.assertEqual(request.call_count, 2)
        self.assertIn("第 1 拍引用了未提供的出处 foreign 第 3 页", str(error.exception.__cause__))


    def test_restores_omitted_fact_to_matching_intermediate_beat(self):
        for matching_counter in (True, False):
            with self.subTest(matching_counter=matching_counter):
                draft = deepcopy(self.fixture)
                hook, formal, demo = draft["beats"]
                if matching_counter:
                    hook["fact_ids"] = ["boundary"]
                formal["fact_ids"] = ["rule"]
                demo["fact_ids"] = ["example"]
                counter = {"action": "counter", "purpose": "对照边界。",
                           "source_refs": [self.first if matching_counter else self.second],
                           "fact_ids": ["rule" if matching_counter else "example"]}
                close = {"action": "close", "purpose": "收束。", "source_refs": [self.first]}
                draft["beats"] = [hook, formal, demo, counter, close]
                facts = {
                    "rule": (SourceRef(**self.first), "编号规则"),
                    "example": (SourceRef(**self.second), "编号示例"),
                    "boundary": (SourceRef(**self.first), "编号边界"),
                }
                with patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(draft)) as request:
                    result = generate_script(self.settings, self.node, self.materials, self.neighbors, facts=facts,
                                             fact_kinds={"boundary": "boundary"}, require_counter=True)
                request.assert_called_once()
                owner = next(beat for beat in result.beats if "boundary" in beat.fact_ids)
                self.assertEqual(owner.action, "counter" if matching_counter else "formal")

    def test_missing_fact_with_no_eligible_source_still_rejects(self):
        draft = deepcopy(self.fixture)
        hook, formal, demo = draft["beats"]
        hook["source_refs"] = [self.second]
        for beat in (formal, demo):
            beat.update(source_refs=[self.first], fact_ids=["rule"])
        draft["beats"].append({"action": "close", "purpose": "收束。", "source_refs": [self.second]})
        facts = {"rule": (SourceRef(**self.first), "规则"),
                 "boundary": (SourceRef(**self.second), "边界")}
        with patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(draft)) as request:
            with self.assertRaises(ModelError) as error:
                generate_script(self.settings, self.node, self.materials, self.neighbors, facts=facts)
        self.assertEqual(request.call_count, 3)
        self.assertIn("脚本遗漏事实：boundary", str(error.exception.__cause__))


    def test_section_requires_counter_and_transfer_even_with_only_concept_facts(self):
        node = self.node.model_copy(update={"level": "section"})
        ref = SourceRef(**self.first)
        facts = {"rule": (ref, "只使用已核对的编号规则。"), "application": (ref, "编号用于定位。")}
        fallback = fallback_script(node, facts, {"rule": "concept", "application": "concept"}, self.neighbors)
        self.assertEqual([beat.action for beat in fallback.beats], ["hook", "formal", "demo", "counter", "transfer", "close"])
        valid = fallback.model_dump(mode="json")
        for missing, replacement in (("counter", "intuition"), ("transfer", "intuition")):
            with self.subTest(missing=missing):
                draft = deepcopy(valid)
                beat = next(beat for beat in draft["beats"] if beat["action"] == missing)
                draft["beats"].remove(beat)
                draft["beats"].insert(1, {**beat, "action": replacement})
                with patch("backend.knowterra.lesson_script.complete",
                           side_effect=[json.dumps(draft), json.dumps(valid)]) as request:
                    outcome = generate_script(self.settings, node, self.materials, self.neighbors, facts=facts)
                self.assertEqual(request.call_count, 2)
                self.assertEqual(outcome.model_dump(mode="json"), valid)

    def test_domain_and_leaf_allow_separate_intuition_and_transfer(self):
        ref = SourceRef(**self.first)
        facts = {"rule": (ref, "编号从一开始。")}
        for level in ("domain", "leaf"):
            with self.subTest(level=level):
                node = self.node.model_copy(update={"level": level})
                actions = ("hook", "intuition", "formal", "demo", "transfer", "close")
                beats = [{"action": action, "purpose": action, "source_refs": [self.first],
                          "fact_ids": [] if action in {"hook", "close"} else ["rule"]} for action in actions]
                draft = {**self.fixture, "beats": beats}
                with patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(draft)) as request:
                    script = generate_script(self.settings, node, self.materials, self.neighbors, facts=facts)
                request.assert_called_once()
                self.assertEqual([b.action for b in script.beats], list(actions))
                self.assertIn("中间动作可按需要连续出现", request.call_args.args[1][0]["content"])

    def test_long_script_keeps_goals_conditions_and_misconceptions_without_extra_requests(self):
        facts = {"rule": (SourceRef(**self.first), "编号从一开始。")}
        long_text = "编号从一开始，只有存在该孩子时才能读出对应位置。" * 13
        actions = ["hook", "intuition", *(["formal"] * 8), *(["demo"] * 6), "counter", "transfer", "close"]
        beats = [dict(action=a, purpose=f"步骤{i}。" + long_text, source_refs=[self.first],
                      misconception=long_text, fact_ids=[] if a in {"hook", "close"} else ["rule"])
                 for i, a in enumerate(actions)]
        draft = dict(claim=long_text, exit_hook=long_text, prereq=[], beats=beats)
        with patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(draft)) as request:
            script = generate_script(self.settings, self.node, self.materials, {}, facts=facts, require_counter=True)
        request.assert_called_once()
        self.assertEqual(script.model_dump()["beats"], beats)
        self.assertEqual((script.claim, script.exit_hook), (long_text, long_text))
        for broken, reason in (
            ([beats[0], *beats], "最多出现"),
            ([*beats, beats[-1]], "最多出现"),
            ([*beats[:4], {**beats[4], "source_refs": [self.second]}, *beats[5:]], "缺少已核对的出处"),
            ([b for b in beats if b["action"] != "counter"], "反例"),
            ([*beats[:-1], beats[0]], "顺序"),
        ):
            with self.subTest(reason=reason), patch("backend.knowterra.lesson_script.complete",
                    return_value=json.dumps({**draft, "beats": broken})), self.assertRaises(ModelError) as error:
                generate_script(self.settings, self.node, self.materials, {}, facts=facts, require_counter=True)
            self.assertIn(reason, str(error.exception.__cause__))

    def test_fallback_partitions_references_without_slicing_away_facts(self):
        facts = {f"rule-{i}": (SourceRef(material_id="book", page=i), f"规则{i}") for i in range(1, 42)}
        script = fallback_script(self.node, facts, {}, {}, require_counter=True)
        self.assertEqual({key for beat in script.beats for key in beat.fact_ids}, set(facts))
        for beat in script.beats:
            self.assertLessEqual(len(beat.source_refs), 12)
            for key in beat.fact_ids:
                self.assertIn(facts[key][0], beat.source_refs)
