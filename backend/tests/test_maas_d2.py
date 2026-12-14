"""D.2 offline regressions distilled from provider responses."""
import json
from unittest import TestCase
from unittest.mock import patch

from backend.knowterra import model
from backend.knowterra.lesson_generation import _decode_evidence
from backend.knowterra.lesson_script import Beat, _normalize_beats
from test_semantic_outline import deck, draft, node


class LiveRegressions(TestCase):
    def test_rejoin_metadata_only(self):
        prefix = '{"facts":[{"id":"x"}]}'
        raw = prefix + ',"prerequisites":["a"],"likely_confusions":[]}'
        self.assertEqual(_decode_evidence(raw), dict(facts=[dict(id="x")], prerequisites=["a"], likely_confusions=[]))
        for tail in (',"facts":[]}', ',"prerequisites":[],"prerequisites":[]}', '\n修正说明', '{}'):
            with self.assertRaises(ValueError):
                _decode_evidence(prefix + tail)

    def test_five_beats_keep_both_goals_and_origins(self):
        def normalize(long):
            beats = [Beat(action=a, purpose=a if not long else a * 15, fact_ids=[a],
                          source_refs=[dict(material_id="book", page=i)])
                     for i, a in enumerate(["hook", "intuition", "formal", "demo", "counter", "close"], 1)]
            return _normalize_beats(beats, 5, verified_plan=True)
        short = normalize(False)
        self.assertEqual(len(short), 5)
        self.assertEqual(short[1].purpose, "intuition，formal")
        self.assertEqual(short[1].fact_ids, ["intuition", "formal"])
        self.assertEqual([r.page for r in short[1].source_refs], [2, 3])
        self.assertEqual(len(normalize(True)), 6)

    def test_bracketed_ids_must_still_belong_to_this_unit(self):
        unit = model.teaching_units(model._build_material_source_index([deck("压缩数据")])[0])[0]
        for label in ("[来源 1]", "[来源 2]", "来源 1 与 2", True):
            raw = draft(node("zip", "数据压缩", [label]))
            del raw["regions"][0]["summary"]
            with patch.object(model, "complete", return_value=json.dumps(raw)) as call:
                def generate():
                    return model._request_outline(model.Settings(), [], unit.pages, unit=unit, per_file=True)
                if label == "[来源 1]":
                    self.assertEqual(generate()._nodes_by_id()["zip"].source_pages, [1])
                    self.assertEqual(call.call_count, 1)
                else:
                    with self.assertRaises(model.ModelError):
                        generate()

    def test_long_unit_needs_a_real_owner_for_the_last_page(self):
        mat = deck("Chapter 4 Encoding", *[f"数据压缩练习 {i}" for i in range(12)])
        unit = model.teaching_units(model._build_material_source_index([mat])[0])[0]
        initial = draft(node("zip", "数据压缩", list(range(1, 14)), "section", "ch4"))
        followup = dict(region="r", id="check", title="解压验证", summary="验证数据", parent_id="zip")
        for page in (13, 99):
            correction = {"add": [dict(followup, source_pages=[page])]}
            with patch.object(model, "complete", side_effect=[json.dumps(initial), json.dumps(correction)]):
                def generate():
                    return model._request_outline(model.Settings(), [], unit.pages, unit=unit, per_file=True)
                if page == 13:
                    nodes = generate()._nodes_by_id()
                    self.assertEqual(nodes["check"].source_pages, [13])
                    self.assertEqual(nodes["zip"].parent_id, "ch4")
                else:
                    with self.assertRaises(model.ModelError):
                        generate()

    def test_recovered_chapter_can_receive_a_patch(self):
        unit = model.teaching_units(model._build_material_source_index(
            [deck("Chapter 4 Encoding", "前缀码", "总体说明")])[0])[0]
        raw = draft(node("prefix", "前缀码", [2], "section", "ch4"))
        for target in ("ch4", "ch9"):
            addition = dict(links=[dict(id=target, source_pages=[3])])
            with patch.object(model, "complete", side_effect=[json.dumps(raw), json.dumps(addition)]):
                def generate():
                    return model._request_outline(model.Settings(), [], unit.pages, unit=unit, per_file=True)
                if target == "ch4":
                    self.assertEqual(generate()._nodes_by_id()["ch4"].source_pages, [1, 3])
                else:
                    with self.assertRaises(model.ModelError):
                        generate()

    def test_executable_traversal_and_missing_rule(self):
        from backend.knowterra.lesson_exercises import executable_groups, _walk
        from backend.knowterra.lesson_practice import validate_mix
        from backend.knowterra.schema import BinaryTraversalBlock
        from test_lesson_practice import course
        page = course().pages[1]
        children = {"X": ("A", "C"), "A": (None, "B"), "C": (None, None), "B": (None, None)}
        for order, term, path, third in [
            ("pre", "先序遍历", "XABC", "展柜"), ("in", "中序遍历", "ABXC", "总单"),
            ("post", "后序遍历", "BACX", "冷柜"),
        ]:
            page.blocks = [BinaryTraversalBlock(type="binary-traversal", mode="orders", title="访问",
                           root="X", default_order=order, children=children)]
            self.assertEqual(_walk("X", children, ["pre", "in", "post"].index(order)), list(path))
            page.introduction = term + "要区分根的访问时机，左子树先于右子树。"
            groups = executable_groups([page], term)
            validate_mix(groups)
            question = groups[1][1]
            self.assertEqual(question.options[question.answer_index], third)
            self.assertIn(question.evidence, page.introduction + " 访问")
            page.introduction = "这里只展示动画。"
            self.assertIsNone(executable_groups([page], term))

    def test_probability_transfer_uses_squared_amplitude_and_width(self):
        import re
        from fractions import Fraction
        from backend.knowterra.lesson_generation import generate_lesson_practice
        from backend.knowterra.lesson_exercises import executable_groups
        from test_lesson_practice import course
        lesson = course(practice_pending=True, goal="波函数归一化")
        page = lesson.pages[0]
        page.claim = None
        page.introduction = "波函数归一化需要把模平方在全空间积分，结果为 1。"
        ready = generate_lesson_practice(model.Settings(), lesson, lesson.goal)
        self.assertEqual(ready.generation_stats.computed_questions, 4)
        self.assertEqual(ready.generation_stats.practice_calls, 0)
        transfer = ready.practice[1][1]
        k = int(re.search(r"振幅是乙的 (\d+) 倍", transfer.question)[1])
        self.assertEqual(Fraction(transfer.options[transfer.answer_index]), Fraction(k*k, k*k+k))
        self.assertEqual(len(set(transfer.feedback)), 3)
        self.assertTrue(lesson.practice_pending)
        page.introduction = "波函数归一化。"
        self.assertIsNone(executable_groups(lesson.pages, lesson.goal))

    def test_reject_parameter_change_as_evidence_of_transfer(self):
        from backend.knowterra.lesson_generation import _require_transfer_mapping
        body = "单次落点无法说明规律，多次试验呈现稳定分布。"
        rule = "多次试验呈现稳定分布"
        _require_transfer_mapping(dict(scene="产品缺陷", rule=rule), "抽检产品缺陷时应如何统计？", body)
        for scene in ("单次落点", "7个电子", "产品缺陷", None):
            with self.assertRaises(ValueError):
                _require_transfer_mapping(dict(scene=scene, rule=rule), "7个电子的单次落点有何特点？", body)
        with self.assertRaises(ValueError):
            _require_transfer_mapping(dict(scene="产品缺陷", rule="另一个规则"), "抽检产品缺陷时如何统计？", body)

    def test_conflicting_heading_is_not_new_body_evidence(self):
        from backend.knowterra.course_audit import mark_mentions
        first, second = "4.1 Encoding", "4.1 Lossless Encoding"
        material = deck(f"Chapter 4 Encoding\n{first}\n{second}", "编码实例")
        unit = model.teaching_units(model._build_material_source_index([material])[0])[0]
        raw = draft(node("ch", "编码", [1], "chapter"), node("ex", "编码方式", [2], "leaf", "ch", first))
        with patch.object(model, "complete", return_value=json.dumps(raw)):
            result = model._request_outline(model.Settings(), [], unit.pages, unit=unit, per_file=True)
        mark_mentions([material], result)
        self.assertEqual(result._nodes_by_id()["ex"].outline_headings, [first])
        extra = next(n for n in result._nodes_by_id().values() if second in n.outline_headings)
        self.assertTrue(extra.summary.startswith("仅目录提及"))
        self.assertEqual(extra.source_pages, [1])

    def test_capacity_error_retries_patch_without_rewriting_chapter(self):
        from test_pedagogy_and_exploration import SETTING
        mat = deck("Chapter 4 Encoding", *[f"算法示例 {i}" for i in range(13)])
        unit = model.teaching_units(model._build_material_source_index([mat])[0])[0]
        raw = draft(node("ch", "编码", [1], "chapter"), node("zip", "压缩", list(range(2, 13)), "section", "ch"))
        excessive = dict(links=[dict(id="zip", source_pages=[13, 14])])
        fixed = dict(links=[dict(id="zip", source_pages=[13]), dict(id="ch", source_pages=[14])])
        for final in (fixed, excessive):
            with patch.object(model, "complete", side_effect=list(map(json.dumps, (raw, excessive, final)))) as call:
                def generate():
                    return model._request_outline(SETTING, [{"role": "user", "content": str(final is fixed)}],
                                                  unit.pages, unit=unit, per_file=True)
                if final is fixed:
                    result = generate()._nodes_by_id()
                    self.assertEqual(result["ch"].source_pages, [1, 14])
                    self.assertEqual(result["zip"].source_pages, list(range(2, 14)))
                else:
                    with self.assertRaises(model.ModelError):
                        generate()
                self.assertEqual(call.call_count, 3)
                self.assertIn("slots", call.call_args.args[1][-1]["content"])

    def test_transient_audit_and_unverified_transfer_do_not_discard_siblings(self):
        from backend.knowterra import lesson_generation as gen
        from test_lesson_practice import BODY, example, audit
        settings = model.Settings(url="https://api.modelarts-maas.com/openai/v1",
                                  model=next(iter(model.MAAS_STREAMING_MODELS)))
        for response in (model.ModelError("service", 503), json.dumps(audit(skill="情境迁移"))):
            question = example()
            passed = {}
            with patch.object(gen, "complete", side_effect=[response, json.dumps(audit())]) as provider:
                gen.verify_single_answer(settings, question, body=BODY, passed=passed)
                gen.verify_single_answer(settings, question, body=BODY, passed=passed)
                self.assertEqual(question.skill, "基础运算")
                self.assertEqual(provider.call_count, 2)
