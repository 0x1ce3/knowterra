"""Offline integration of independently checked interactions with progressive lessons."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from backend.knowterra import lesson_generation as generation
from backend.knowterra.quality import regenerate_page
from backend.knowterra.model import Settings
from backend.knowterra.schema import Lesson, Node, SourcePage
from backend.knowterra.store import MaterialRecord, Store


FORMULA = "y=2*x+1；0≤x≤4"
RULE = {"kind": "range", "input": {"label": "x", "unit": ""}, "output": {"label": "y", "unit": ""},
        "lower": "0", "upper": "4", "step": "1", "precision": 2}
CHANGE = {"target_id": "probe", "kind": "range", "initial": "0", "target": "2",
          "expression": ["add", ["mul", "x", 2], 1]}
BEATS = ["hook", "formal", "demo", "close"]
DEMO_TEXT = "先确定两个观察位置，再回到同一段材料，按原文逐项核对。"


def labs(pages):
    return [block for page in pages for block in page.blocks if block.type == "lab"]


class LessonInteractionTests(unittest.TestCase):
    def generate(self, *, enabled=True, text=FORMULA, evidence=RULE, action=CHANGE,
                 citations=None, forged=None, store=None, material_id="slides", number=1, withheld=False):
        """Only model replies are fixtures. Run real extraction, script, page and lesson checks."""
        ref = {"material_id": material_id, "page": number}
        settings = Settings(url="http://model.invalid/v1", model="offline", scripted_lessons=True,
                            interactive_lessons=enabled)
        node = Node(id="probe", title="对照实验", summary="在同一份记录中核对条件和结果。",
                    source_refs=[ref], teaching_role="lesson")
        material = MaterialRecord(material_id, "记录.pdf", "pdf", [SourcePage(number=number, text=text)])
        fact = {"id": "core", "detail": text, "source": ref, "text_lines": list(range(1, len(text.splitlines()) + 1))}
        proposal = {"id": "probe", "title": "回到原文试一次", "goal": "比较条件变化前后能得到什么结论。",
                    "sources": citations if citations is not None else [{"id": "a", **ref, "quote": text}],
                    "evidence": evidence}
        script = {
            "claim": "同一份记录里，判断结果之前需要先把条件对齐。",
            "prereq": [], "exit_hook": "换一个条件独立验证。",
            "beats": [{"action": action, "purpose": action, "source_refs": [ref],
                       "fact_ids": [] if action in {"hook", "close"} else ["core"]} for action in BEATS],
        }
        self.calls, self.previews, self.targets = [], [], {}

        def plan(_settings, messages):
            self.calls.append("script")
            self.script_hint = json.loads(messages[1]["content"])["教学策略"].get("互动安排")
            return json.dumps(script)

        def complete(_settings, messages):
            prompt = messages[0]["content"]
            payload = json.loads(messages[1]["content"])
            if prompt.startswith(generation.EXTRACTION):
                self.calls.append("evidence")
                self.assertEqual("可选互动取证" in payload, enabled)
                if enabled:
                    self.assertIn("interaction", payload["可选互动取证"])
                # Return an unsolicited interaction even when switched off.
                return json.dumps({"facts": [fact], "interaction": proposal})
            self.assertTrue(prompt.startswith(generation._PAGE_FORMAT), prompt[:80])
            beat = payload["本拍目标"]
            self.calls.append(beat)
            if "互动目标" in payload:
                self.assertIn("interaction_action", prompt)
                self.assertNotIn("预测题另写独立 prediction 块", prompt)
                self.targets[beat] = payload["互动目标"]
            body = {
                "hook": "同一组观察记录，两位同学选了不同的位置，为什么会有不同的结果？",
                "formal": "核对这份记录时，先找适用范围，再找决定结果的条件。",
                "demo": DEMO_TEXT,
                "close": "下一次遇到相似记录，先圈出其中改变的条件，再用原文检验自己的判断。",
            }[beat]
            draft = {"title": "核对观察记录", "claim": body.rstrip("？") + "。", "introduction": "从原始记录开始。",
                     "blocks": [{"type": "text", "title": "观察输入", "text": body}],
                     "fact_ids": [f["id"] for f in payload["本拍核对事实"]]}
            if beat == "demo":
                if forged:
                    draft["blocks"].append(forged)
                if action is not None:
                    draft["interaction_action"] = action
            return json.dumps(draft, ensure_ascii=False)

        def preview(page, completed, total):
            # Snapshot at callback time, not references that could be mutated after assembly.
            self.previews.append((page.model_copy(deep=True), completed, total, len(self.calls)))

        with (patch.object(generation, "complete", side_effect=complete),
              patch("backend.knowterra.lesson_script.complete", side_effect=plan)):
            result = generation.generate_lesson(settings, "course-" + material_id, node, [material], {},
                                                separate_practice=True, evidence_store=store,
                                                on_page_ready=preview)
        self.assertEqual(result.status.value, "partial" if withheld else "ready", result.review_flags)
        self.assertEqual(result.practice_pending, not withheld)
        self.assertFalse(result.practice)
        self.assertEqual([page.kind for page in result.pages], BEATS)
        if withheld:
            return result
        self.assertEqual([item[0].kind for item in self.previews], BEATS)
        self.assertTrue(all(not p.placeholder and not p.degraded for p in result.pages))
        self.assertIn(DEMO_TEXT, [b.text for b in result.pages[2].blocks if b.type == "text"])
        if not result.generation_stats.cache_hit:
            self.assertEqual(self.calls, ["evidence", "script", *BEATS])
            self.assertEqual([item[1:] for item in self.previews], [(i, 4, i + 2) for i in range(1, 5)])
        return result

    def test_optional_interaction_uses_existing_calls_and_preview_contains_validated_lab(self):
        plain = self.generate(enabled=False)
        self.assertEqual(plain.generation_stats.interaction_status, "off")
        self.assertIsNone(self.script_hint)
        self.assertFalse(labs(plain.pages))
        self.assertFalse(self.targets)
        baseline = self.calls, self.previews[0][3]
        lesson = self.generate()
        self.assertEqual(lesson.generation_stats.interaction_status, "accepted")
        self.assertEqual(self.script_hint["事实"], ["core"])
        self.assertEqual(set(self.script_hint), {"事实", "做法"})
        self.assertEqual((self.calls, self.previews[0][3]), baseline)
        self.assertEqual(set(self.targets), {"demo"})
        self.assertEqual(self.targets["demo"]["target_id"], "probe")
        for private in ("readings", "reference", "correct_id"):
            self.assertNotIn(private, json.dumps(self.targets))
        [block] = labs(lesson.pages)
        public = block.public_payload()
        self.assertEqual(labs([self.previews[2][0]])[0].public_payload(), public)
        self.assertEqual(labs(Lesson.model_validate_json(lesson.model_dump_json()).pages)[0].public_payload(), public)
        self.assertEqual(public["version"], 2)
        self.assertEqual(public["checkpoint"]["correct_id"], "increase")
        self.assertEqual(set(public["teaching"]["hints"]), {"equal", "decrease"})
        self.assertNotEqual(public["teaching"]["hints"]["equal"], public["teaching"]["hints"]["decrease"])
        self.assertEqual(public["variant"]["checkpoint"]["correct_id"], "decrease")
        self.assertNotIn("spec", public)
        self.assertNotIn("variant", public["variant"])

    def test_bad_expression_or_untrusted_answer_keeps_prose_without_retry_or_preview_leak(self):
        # An expression can agree on the question and endpoints but fail at an intermediate tick.
        wrong = ["add", CHANGE["expression"], ["max", 0, ["min", ["sub", "x", 2], ["sub", 4, "x"]]]]
        for action in ({**CHANGE, "expression": wrong}, {**CHANGE, "correct_id": "increase"},
                       {**CHANGE, "target_id": "other"}, {"kind": "need_evidence", "target_id": "probe"}, None):
            with self.subTest(action=action):
                result = self.generate(action=action)
                self.assertEqual(result.generation_stats.interaction_status, "declined")
                self.assertTrue(any("互动未判分" in flag for flag in result.review_flags))
                self.assertFalse(labs(result.pages))
                self.assertFalse(labs([p for p, *_ in self.previews]))

    def test_increment_hint_does_not_assume_the_readings_increase(self):
        for text, expression in ((FORMULA, CHANGE["expression"]),
                                 ("y=4-2*x；0≤x≤4", ["sub", 4, ["mul", 2, "x"]])):
            with self.subTest(formula=text):
                action = {**CHANGE, "expression": expression, "observe": "increments"}
                [block] = labs(self.generate(text=text, action=action).pages)
                task = block.public_payload()
                self.assertEqual(task["checkpoint"]["correct_id"], "equal")
                hint = task["teaching"]["hints"]["increase"]
                self.assertIn("正负", hint)
                self.assertNotIn("最后一次y更大", hint)
                self.assertNotIn("走得更远", hint)
                self.assertNotIn("哪一步跨过了", task["teaching"]["transfer"])

    def test_measured_values_need_no_fitted_formula_and_no_invented_units(self):
        text = "时间(s) | 电压(V)\n0 | 0\n1 | 3\n2 | 1\n3 | 5\n4 | 2"
        evidence = {**RULE, "input": {"label": "时间", "unit": "s"}, "output": {"label": "电压", "unit": "V"}}
        action = {**CHANGE, "expression": "table"}
        [block] = labs(self.generate(text=text, evidence=evidence, action=action).pages)
        result = block.public_payload()
        self.assertEqual(result["activity"]["output_unit"], "V")
        self.assertEqual([float(y) for x, y in result["activity"]["values"]], [0, 3, 1, 5, 2])
        self.assertEqual(result["checkpoint"]["correct_id"], "increase")
        self.assertEqual(result["variant"]["checkpoint"]["correct_id"], "increase")
        incorrect = {**evidence, "output": {"label": "电压", "unit": "mV"}}
        self.assertFalse(labs(self.generate(text=text, evidence=incorrect, action=action).pages))

    def test_comparison_needs_both_distinct_conditions_before_teaching_the_difference(self):
        a = "第一次试验在静止空气中测量。"
        b = "第二次试验在流动空气中测量。"
        ref = {"material_id": "slides", "page": 1}
        kwargs = dict(text=a + "\n" + b, citations=[{"id": "still", **ref, "quote": a},
                                                   {"id": "wind", **ref, "quote": b}],
                      action={"target_id": "probe", "kind": "compare"})
        evidence = {"kind": "compare", "condition": "流动空气", "contrast": "静止空气"}
        [block] = labs(self.generate(**kwargs, evidence=evidence).pages)
        lesson = block.public_payload()
        self.assertEqual(lesson["checkpoint"]["correct_id"], "wind")
        self.assertEqual(lesson["variant"]["checkpoint"]["correct_id"], "still")
        self.assertEqual([item["quote"] for item in lesson["sources"]], [a, b])
        for label in ("流动空气", "静止空气"):
            self.assertIn(label, lesson["teaching"]["why"])
        for contrast in ("空气中", "无风环境", "流动空气", None):
            with self.subTest(contrast=contrast):
                invalid = self.generate(**kwargs, evidence={**evidence, "contrast": contrast})
                self.assertFalse(labs(invalid.pages))

    def test_compare_cannot_strip_negation_or_partial_numbers_from_either_side(self):
        a, b = "第一种实验不需要光照。", "第二种实验必须在明亮环境下进行，保持 125℃。"
        refs = [{"material_id": "slides", "id": key, "page": 1, "quote": phrase}
                for key, phrase in zip("ab", [a, b], strict=True)]
        for left, right, valid in (("不需要光照", "明亮环境", True), ("需要光照", "明亮环境", False),
                                   ("不需要光照", "125℃", True), ("不需要光照", "25℃", False),
                                   ("不需要光照", "12", False), ("明亮环境", "需要光照", False)):
            result = self.generate(text=a + b, citations=refs,
                                   evidence={"kind": "compare", "condition": left, "contrast": right},
                                   action={"target_id": "probe", "kind": "compare"})
            self.assertEqual(bool(labs(result.pages)), valid, (left, right))

    def test_verb_negation_cannot_be_absorbed_by_an_object_label(self):
        for name, valid in (("A", True), ("A不", False), ("A并未", False), ("A无法", False)):
            sentence = name + "直接调用B"
            result = self.generate(text=sentence,
                evidence={"kind": "relation", "verb": "调用", "objects": {"a": name, "b": "B"},
                          "links": [{"origin": "a", "destination": "b", "span": sentence}]},
                action={"target_id": "probe", "kind": "relation", "focus": "a", "direction": "outgoing"})
            self.assertEqual(bool(labs(result.pages)), valid, name)

    def test_relation_reverses_direction_for_retest_and_rejects_unreported_edge(self):
        routes = ["A 直接调用 B", "B 直接调用 C"]
        links = [{"origin": "a", "destination": "b", "span": routes[0]},
                 {"origin": "b", "destination": "c", "span": routes[1]}]
        evidence = {"kind": "relation", "verb": "调用", "objects": {"a": "A", "b": "B", "c": "C"},
                    "links": links}
        action = {"target_id": "probe", "kind": "relation", "focus": "b", "direction": "outgoing"}
        text = "。".join(routes) + "。"
        [block] = labs(self.generate(text=text, evidence=evidence, action=action).pages)
        lab = block.public_payload()
        self.assertEqual(lab["checkpoint"]["correct_id"], "c")
        self.assertEqual(lab["variant"]["checkpoint"]["correct_id"], "b")
        self.assertEqual(lab["variant"]["activity"]["direction"], "incoming")
        self.assertNotEqual(lab["teaching"]["hints"]["a"], lab["teaching"]["hints"]["b"])
        # The selected quote remains intact but the same source now gives a second valid destination.
        source = {"id": "a", "material_id": "slides", "page": 1, "quote": text}
        conflict = self.generate(text=text + "\nB 直接调用 A。", evidence=evidence, action=action, citations=[source])
        self.assertFalse(labs(conflict.pages))

    def test_script_hint_groups_two_sources_only_when_both_facts_are_present(self):
        a, b = ({"material_id": mid, "page": 1} for mid in ("first", "second"))
        node = Node(id="probe", title="辨认条件", summary="对齐两份观察记录。", source_refs=[a, b])
        facts = [dict(id=name, source=ref, detail=text, excerpt=text) for name, ref, text in
                 [("cool", a, "甲组温度为18度。"), ("warm", b, "乙组温度为24度。")]]
        raw = {"sources": [{"id": f["id"], **f["source"], "quote": f["excerpt"]} for f in facts]}
        def outline(items):
            evidence = generation.EvidencePlan(facts=items, interaction=raw)
            return generation.TeachingPlan.build(node, evidence, [], interactive=True).outline()
        self.assertEqual(outline(facts)["互动安排"]["事实"], ("cool", "warm"))
        self.assertNotIn("互动安排", outline(facts[:1]))
        raw["sources"][1]["page"] = "1"
        self.assertNotIn("互动安排", outline(facts))

    def test_wrong_source_and_self_certified_readings_are_not_used(self):
        source = {"id": "a", "material_id": "slides", "page": 1, "quote": FORMULA}
        for change in ({"material_id": "outside"}, {"page": 2}, {"quote": FORMULA.replace("+1", "+2")}):
            with self.subTest(change=change):
                result = self.generate(citations=[{**source, **change}])
                self.assertIsNone(self.script_hint)
                self.assertFalse(self.targets)
                self.assertFalse(labs(result.pages))
        self.assertFalse(labs(self.generate(evidence={**RULE, "readings": {"0": "1", "2": "5"}}).pages))

    def test_verified_lab_cannot_move_to_a_page_with_different_sources(self):
        lesson = self.generate()
        data = lesson.model_dump(mode="json")
        data["pages"][2]["sources"][0]["page"] = 2
        with self.assertRaisesRegex(ValueError, "互动材料"):
            Lesson.model_validate(data)

    def test_declined_lesson_page_does_not_count_or_preview_an_accepted_interaction(self):
        with (patch.object(generation, "supports_maas_lesson_streaming", return_value=True),
              patch.object(generation, "categorical_claim", side_effect=lambda pages: pages[0].kind == "demo"),
              patch.object(generation.Verification, "verify_application", return_value=False) as verifier):
            result = self.generate(withheld=True)
        verifier.assert_called_once()
        self.assertTrue(result.pages[2].placeholder)
        self.assertEqual([p.kind for p, *_ in self.previews], ["hook", "formal", "close"])
        self.assertFalse(labs(result.pages))
        self.assertEqual(result.generation_stats.interaction_status, "declined")

    def test_valid_lab_in_model_blocks_cannot_bypass_source_verification(self):
        [valid] = labs(self.generate().pages)
        # A fully valid snapshot from a different course refers to the same page *number*.
        result = self.generate(text="仅凭这里的资料无法获取数值。", forged=valid.model_dump(mode="json"), action=None)
        self.assertFalse(labs(result.pages))
        self.assertFalse(labs([p for p, *_ in self.previews]))

    def test_teacher_rewrite_preserves_original_formula_and_hides_private_data(self):
        lesson = self.generate(text=FORMULA.replace("≤", "<="))
        page = lesson.pages[2]
        [before] = labs([page])
        response = dict(title=page.title, claim=page.claim, introduction="先观察起点和终点的记录。", block_texts={})
        with patch("backend.knowterra.quality.complete", return_value=json.dumps(response)) as call:
            revised = regenerate_page(Settings(), lesson, page.id)
        self.assertEqual(labs(revised.pages)[0].model_dump_json(), before.model_dump_json())
        self.assertEqual(revised.pages[2].introduction, response["introduction"])
        self.assertNotIn("readings", call.call_args.args[1][1]["content"])
        self.assertNotIn("proposal", call.call_args.args[1][1]["content"])

    def test_cross_upload_cache_rebinds_sources_before_preview_and_respects_disabled_mode(self):
        with TemporaryDirectory() as tmp:
            store = Store(Path(tmp) / "lessons.sqlite3", database_url="")
            store.initialize()
            original = self.generate(store=store)
            [before] = labs(original.pages)
            reused = self.generate(store=store, material_id="new", number=7)
            self.assertTrue(reused.generation_stats.cache_hit)
            self.assertEqual(reused.generation_stats.interaction_status, "resumed")
            self.assertFalse(self.calls)
            for pages in (reused.pages, [p for p, *_ in self.previews]):
                [block] = labs(pages)
                rendered = block.public_payload()
                for task in (rendered, rendered["variant"]):
                    [source] = task["sources"]
                    self.assertEqual((source["material_id"], source["page"], source["quote"]), ("new", 7, FORMULA))
            self.assertEqual(before.spec.target.sources[0].material_id, "slides")
            disabled = self.generate(store=store, enabled=False, material_id="disabled")
            self.assertFalse(disabled.generation_stats.cache_hit)
            self.assertFalse(labs(disabled.pages))

    def test_forged_cached_quote_never_reaches_the_new_uploads_preview(self):
        with TemporaryDirectory() as tmp:
            store = Store(Path(tmp) / "lessons.sqlite3", database_url="")
            store.initialize()
            self.generate(store=store)
            load = store.lesson_cache

            def poisoned(fingerprint):
                envelope = json.loads(load(fingerprint))
                # Both copied excerpts agree with each other, but not with the actual upload.
                [spec] = [block["spec"] for page in envelope["lesson"]["pages"]
                          for block in page["blocks"] if block["type"] == "lab"]
                wrong = FORMULA.replace("+1", "-1")
                spec["target"]["sources"][0]["quote"] = wrong
                spec["snippets"][0]["text"] = wrong
                return json.dumps(envelope)

            with patch.object(store, "lesson_cache", side_effect=poisoned) as lookup:
                fresh = self.generate(store=store, material_id="other")
            lookup.assert_called_once()
            self.assertFalse(fresh.generation_stats.cache_hit)
            [block] = labs([p for p, *_ in self.previews])
            self.assertEqual(block.public_payload()["sources"][0]["quote"], FORMULA)
