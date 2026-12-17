"""D.2 offline regressions distilled from provider responses."""
import json
from unittest import TestCase
from unittest.mock import patch

from backend.knowterra import model
from backend.knowterra.lesson_generation import _decode_evidence
from backend.knowterra.lesson_script import Beat, _normalize_beats
from test_semantic_outline import deck, draft, node


class LiveRegressions(TestCase):
    def test_reject_unfounded_mechanism_even_with_new_object(self):
        from types import SimpleNamespace
        from backend.knowterra.lesson_generation import _check_transfer_mechanism
        body = "电子逐个通过双缝，累计多次才看出整体分布。"
        q = SimpleNamespace(question="如何判断奶粉颗粒的粒度分布？", answer_index=0,
                            options=["累计多次取样", "放弃取样"], explanation="一次取样不足以反映总体。")
        mapping = dict(scene="奶粉颗粒")
        _check_transfer_mechanism(q, mapping, body)
        q.explanation = "条纹说明奶粉颗粒自身的波动性。"
        with self.assertRaises(ValueError):
            _check_transfer_mechanism(q, mapping, body)

    def test_buffer_order_needs_both_explicit_sequences(self):
        from backend.knowterra.lesson_generation import generate_lesson_practice
        from backend.knowterra.lesson_exercises import executable_groups
        from test_lesson_practice import course
        l = course(practice_pending=True, goal="堆栈和队列暂存结点")
        page = l.pages[1]
        page.blocks = []
        page.claim = "暂存结构不是细节：队列先存先取，堆栈后存先取，取出次序不同。"
        result = generate_lesson_practice(model.Settings(), l, l.goal)
        self.assertEqual(result.generation_stats.computed_questions, 4)
        q = result.practice[1][1]
        self.assertEqual(q.options[q.answer_index], "封面")
        self.assertIn(q.evidence, page.claim)
        for wrong in ("队列先存先取。", "队列后存先取，堆栈先存先取。", "队列先存先取，堆栈后存先取吗？"):
            page.claim = wrong
            self.assertIsNone(executable_groups([page], l.goal))

    def test_page_rate_limit_backs_off_once_without_replacing_the_prompt(self):
        from backend.knowterra import lesson_generation as gen
        ref = model.SourceRef(material_id="slides", page=3)
        n = model.Node(id="storage", title="位置", summary="定位结点。", source_refs=[ref])
        script = gen.LessonScript.model_construct(claim="核对位置。", next_node_id=None)
        beat = Beat(action="hook", purpose="独立求和。", source_refs=[ref])
        draft = json.dumps(dict(title="求和", introduction="先把两个位置编号相加。", fact_ids=[],
                           blocks=[dict(type="text", title="纸上的编号", text="写出编号 3 和 4。")]))
        busy = model.ModelError("busy", 429)
        for second in (busy, draft):
            stats = gen.LessonGenerationStats()
            throttled = gen.Event()
            with patch.object(gen, "sleep") as wait, patch.object(gen, "complete", side_effect=[busy, second]) as call:
                page = gen.generate_page(model.Settings(), n, script, beat, None, number=1, sources=[],
                    facts=[], snippets={("slides", 3): "位置编号可用整数表示。"}, images={}, neighbors={},
                    prior=[], review_flags=[], stats=stats, throttled=throttled)
                self.assertEqual(throttled.is_set(), second is busy)
                if throttled.is_set():
                    later = gen.generate_page(model.Settings(), n, script, beat, None, number=2, sources=[],
                        facts=[], snippets={}, images={}, neighbors={}, prior=[page], review_flags=[],
                        stats=stats, throttled=throttled)
                    self.assertTrue(later.placeholder)
            wait.assert_called_once_with(5)
            self.assertEqual(call.call_count, 2)
            self.assertEqual(call.call_args_list[0], call.call_args_list[1])
            self.assertEqual(page.placeholder or page.degraded, second is busy)

    def test_bottom_gap_claim_uses_direction(self):
        from backend.knowterra.lesson_generation import _complete_tree_claim
        claim = "底层结点数相同不够，只要底层右侧出现空缺、左侧留空，就不是完全二叉树。"
        self.assertIn("空位右边还有结点", _complete_tree_claim(claim, "完全二叉树"))
        self.assertIn("空位右边还有结点", _complete_tree_claim("若最后一层的右端有空位则不是完全二叉树", "完全二叉树"))
        valid = "底层右侧允许出现空缺。"
        self.assertEqual(valid, _complete_tree_claim(valid, "完全二叉树"))

    def test_labelled_denominator_keeps_the_numerator(self):
        from backend.knowterra.lesson_checks import arithmetic
        for expression in ["面积52/总数80", "面积52÷总人数80", "52 / 总面积 80"]:
            self.assertIsNone(arithmetic(expression+"=0.65≥0.6"))
            self.assertIsNotNone(arithmetic(expression+"=0.75"))
        self.assertIsNotNone(arithmetic("52÷总数0=0"))

    def test_only_formal_rules_can_drive_area_or_shape_variants(self):
        from backend.knowterra.lesson_generation import generate_lesson_practice
        from backend.knowterra.lesson_exercises import executable_groups
        from test_lesson_practice import course
        for goal, quote, action, answer in [
            ("完全二叉树", "完全二叉树高度 d 时除 d-1 层外全满，底层靠左连续。", "完全二叉树高度为 d。", "只增加乙组的加急席"),
            ("区间概率", "概率密度曲线下的面积就是区间概率。", "区间概率不是面积。", "右段"),
            ("完全二叉树", "完全二叉树除最后一层外各层全满，最后一层全部靠左。", "完全二叉树的最后一层可以不满。", "只增加乙组的加急席"),
        ]:
            l = course(practice_pending=True, goal=goal)
            page = l.pages[0]
            page.claim, page.introduction, page.blocks = None, quote, []
            result = generate_lesson_practice(model.Settings(), l, goal)
            self.assertEqual(result.generation_stats.computed_questions, 4)
            q = result.practice[1][1]
            self.assertEqual(q.options[q.answer_index], answer)
            self.assertIn(q.evidence, quote)
            page.introduction = action
            self.assertIsNone(executable_groups([page], goal))
            page.introduction = quote
            page.degraded = True
            self.assertIsNone(executable_groups([page], goal))

    def test_prediction_needs_both_checks_when_concurrent(self):
        from threading import Barrier
        from backend.knowterra.lesson_generation import _audit_prediction
        from backend.knowterra.schema import PredictionBlock
        q = PredictionBlock(type="prediction", title="预测", question="2 加 3 是几？",
                            options=["5", "6"], answer_index=0, explanation="2+3=5。")
        cfg = model.Settings(url="https://api.modelarts-maas.com/openai/v1", model="openpangu-2.1-pro")
        for blind, explanation in [(True, True), (False, True), (True, False)]:
            barrier = Barrier(2, timeout=3)

            def solve(settings, messages):
                barrier.wait()
                data = json.loads(messages[-1]["content"])
                if "解析" in data:
                    return json.dumps(dict(consistent=explanation, basis="核对完毕"))
                self.assertNotIn("选中项", data)
                return json.dumps(dict(verdicts=[dict(correct=blind, basis="第一项核算"),
                                                dict(correct=not blind, basis="第二项核算")]))
            with patch("backend.knowterra.lesson_generation.complete", side_effect=solve):
                if blind and explanation:
                    _audit_prediction(cfg, q)
                else:
                    with self.assertRaises(ValueError):
                        _audit_prediction(cfg, q)


    def test_course_partition_compaction_preserves_each_chapter(self):
        mapped = []
        for i in range(1, 9):
            groups = []
            for j in range(4):
                n = model.Node(id=f"c{i}-{j}", title="标题", summary="原有摘要",
                               source_refs=[dict(material_id=f"deck{i}", page=j+1)],
                               level="leaf" if j else "chapter", parent_id=f"c{i}-0" if j else None)
                groups.append(model.Region(id=f"r{i}-{j}", title=n.title, summary=n.summary, nodes=[n]))
            mapped.append((i, None, (groups, [], [groups[0].nodes[0].id])))
        self.assertEqual(model._course_regions(mapped[:1]), mapped[0][2][0])
        result = model._course_regions(mapped)
        self.assertEqual(len(result), 8)
        self.assertEqual([r.nodes for r in result], [[g.nodes[0] for g in p[2][0]] for p in mapped])

    def test_walk_without_keyed_diagram_requires_explicit_order(self):
        from backend.knowterra.lesson_exercises import executable_groups
        from test_lesson_practice import course
        page = course().pages[0]
        page.blocks = []
        page.claim = "先序遍历固定为访问根、遍历左子树、遍历右子树；访问非空结点。"
        groups = executable_groups([page], "先序遍历")
        question = groups[0][1]
        self.assertIn(question.evidence, page.claim)
        self.assertIn("以 K 为根", question.question)
        self.assertEqual(question.options[question.answer_index], "D")
        self.assertIsNone(executable_groups([page], "先序遍历和中序遍历"))
        for wrong in ("先序遍历是左子树、右子树、根。", "错误的先序遍历是根、左子树、右子树。"):
            page.claim = wrong
            self.assertIsNone(executable_groups([page], "先序遍历"))

    def test_audit_accepts_parenthesized_qualifier_not_inside_compound(self):
        from backend.knowterra.course_audit import _matches
        n = model.Node(id="walk", title="先序遍历（递归）", summary="计算加速度（瞬时）", source_pages=[1])
        self.assertTrue(_matches("先序遍历", n))
        self.assertFalse(_matches("速度", n))

    def test_rejoin_metadata_only(self):
        prefix = '{"facts":[{"id":"x"}]}'
        raw = prefix + ',"prerequisites":["a"],"likely_confusions":[]}'
        self.assertEqual(_decode_evidence(raw), dict(facts=[dict(id="x")], prerequisites=["a"], likely_confusions=[]))
        for tail in (',"facts":[]}', ',"prerequisites":[],"prerequisites":[]}', '\n修正说明', '{}'):
            with self.assertRaises(ValueError):
                _decode_evidence(prefix + tail)

    def test_normalization_only_skips_verbatim_duplicates(self):
        beats = [Beat(action=a, purpose=a, fact_ids=[a],
                      source_refs=[dict(material_id="book", page=i)])
                 for i, a in enumerate(["hook", "intuition", "formal", "demo", "counter", "close"], 1)]
        # Keep intuition and formal distinct, even if both would fit in a single sentence.
        self.assertEqual(_normalize_beats(beats), beats)
        formal = beats[2]
        self.assertEqual(_normalize_beats([formal, formal.model_copy(deep=True)]), [formal])
        for change in (dict(misconception="条件混淆"), dict(purpose="再做一个判断"), dict(fact_ids=["other"]),
                       dict(source_refs=beats[3].source_refs)):
            other = formal.model_copy(update=change)
            self.assertEqual(_normalize_beats([formal, other]), [formal, other])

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
        original = body + "电子逐个通过双缝，记录每次落点。"
        for scene in ("电子双缝实验", "电子双缝", "单次落点演示"):
            with self.assertRaises(ValueError):
                _require_transfer_mapping(dict(scene=scene, rule=rule), f"在{scene}中如何判断？", original)
        _require_transfer_mapping(dict(scene="奶粉颗粒", rule=rule), "如何判定奶粉颗粒大小分布？", original)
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

    def test_two_source_corrections_accumulate(self):
        from test_pedagogy_and_exploration import SETTING
        unit = model.teaching_units(model._build_material_source_index(
            [deck("Chapter 3 Algorithms", "查找", "顺序查找", "折半查找")])[0])[0]
        original = draft(node("ch", "算法", [1], "chapter"), node("search", "查找", [2], "section", "ch"))
        patches = [dict(links=[dict(id="search", source_pages=[p])]) for p in (3, 4)]
        with patch.object(model, "complete", side_effect=list(map(json.dumps, [original, *patches]))) as provider:
            course = model._request_outline(SETTING, [dict(role="user", content="search")],
                                            unit.pages, unit=unit, per_file=True)
        self.assertEqual(course._nodes_by_id()["search"].source_pages, [2, 3, 4])
        last = json.loads(provider.call_args.args[1][1]["content"])
        self.assertEqual(list(last["来源未归属"]), ["4"])

    def test_restore_walk_requires_correct_output_and_preserves_right_slot(self):
        from types import SimpleNamespace
        from backend.knowterra.lesson_generation import _restore_tree_walk
        from test_lesson_practice import course
        page = course().pages[1]
        fact = SimpleNamespace(source=page.sources[0], diagram=dict(kind="tree", root="X",
            children={"X": ["A", "B"], "A": [None, "C"], "B": [None, None], "C": [None, None]}))
        page.claim = "结果为 X A B C"
        _restore_tree_walk(page, "先序遍历", [fact])
        self.assertFalse(page.blocks)
        page.claim = "结果为 X A C B"
        _restore_tree_walk(page, "先序遍历", [fact])
        self.assertEqual(page.blocks[-1].children["A"], (None, "C"))
        _restore_tree_walk(page, "先序遍历", [fact])
        self.assertEqual(len(page.blocks), 1)

    def test_positive_root_is_a_choice(self):
        from backend.knowterra.lesson_generation import _normalize_amplitude_claim
        goal = "波函数归一化"
        self.assertIn("模长", _normalize_amplitude_claim("系数 A 由归一化唯一确定。", goal))
        for text in ["A 取正根时唯一确定。", "归一化无法唯一确定 A。", "模长唯一确定。"]:
            self.assertEqual(_normalize_amplitude_claim(text, goal), text)

    def test_repeated_expanded_directory_requires_full_prefix(self):
        prefix = "Examples\nRead\nCompare\nDecide"
        title = "Chapter 4 " + prefix
        for extra in (prefix + "\nInputs\nOutputs", "Examples\nRead\nDecide\nInputs\nOutputs"):
            for n in (1, 2):
                mat = deck(title, *([extra] * n))
                unit = model.teaching_units(model._build_material_source_index([mat])[0])[0]
                self.assertEqual("Inputs" in unit.section_titles, n == 2 and extra.startswith(prefix))

    def test_exact_closing_only_and_duplicate_relationships(self):
        for text in ("Thanks! Questions?\n5", "Thanks! Questions?\nHash complexity"):
            mat = deck("Chapter 2 Arrays\nTypes\nLayout", "整数", "内存", text)
            unit = model.teaching_units(model._build_material_source_index([mat])[0])[0]
            raw = draft(node("a", "元素类型", [2], "section", "chapter-arrays", "Types"),
                        node("b", "存储布局", [3], "section", "chapter-arrays", "Layout"))
            raw["edges"] = [dict(source="a", target="b", label=s) for s in ("先修", "应用")]
            with patch.object(model, "complete", return_value=json.dumps(raw)):
                def generate():
                    return model._request_outline(model.Settings(), [], unit.pages, unit=unit, per_file=True)
                if text.endswith("5"):
                    result = generate()
                    self.assertEqual(result._nodes_by_id()["chapter-arrays"].source_pages, [1, 4])
                    self.assertEqual([e.label for e in result.edges], ["先修、应用"])
                else:
                    with self.assertRaises(model.ModelError):
                        generate()

    def test_numbered_walk_must_agree_with_order(self):
        from backend.knowterra.lesson_exercises import executable_groups
        from backend.knowterra.schema import BinaryTraversalBlock
        from test_lesson_practice import course
        page = course().pages[1]
        page.introduction = "先序遍历依次访问根、左子树、右子树，编号是访问次序。"
        tree = BinaryTraversalBlock(type="binary-traversal", title="访问", mode="orders", root="R",
                children={"R": ("A", "B"), "A": (None, None), "B": (None, None)},
                labels={"R": "1", "A": "2", "B": "3"})
        page.blocks = [tree]
        self.assertIsNotNone(executable_groups([page], "先序遍历"))
        tree.labels = {"R": "1", "A": "3", "B": "2"}
        self.assertIsNone(executable_groups([page], "先序遍历"))

    def test_slide_field_is_not_a_directory_target(self):
        from types import SimpleNamespace
        from backend.knowterra.documents import shape_text
        from xml.etree.ElementTree import fromstring

        def shape(kind, value):
            element = fromstring(f'<s xmlns="urn:slide"><fld type="{kind}"/></s>')
            return SimpleNamespace(shape_type=None, has_text_frame=True, _element=element,
                                   text_frame=SimpleNamespace(text=value))

        fields = [shape("slidenum", "<编号>"), shape("literal", "<编号>"), shape("slidenum", "类别 <编号>")]
        self.assertEqual(list(shape_text(fields)), ["<编号>", "类别 <编号>"])

    def test_ordered_annotation_can_use_separate_formal_rule(self):
        from backend.knowterra.lesson_exercises import executable_groups
        from backend.knowterra.schema import BinaryTraversalBlock
        from test_lesson_practice import course
        formal, demo, _ = course().pages
        formal.introduction = "中序遍历的顺序是左子树、根、右子树。"
        demo.introduction = "圈号表示访问次序。"
        demo.blocks = [BinaryTraversalBlock(type="binary-traversal", title="核对次序", mode="orders",
                        default_order="in", root="B", children={"B": ("A", "C"), "A": (None, None),
                        "C": (None, None)}, labels={"A": "1", "B": "2", "C": "3"})]
        groups = executable_groups([formal, demo], "中序遍历")
        self.assertEqual(groups[1][1].review_page, formal.id)
        self.assertIsNone(executable_groups([demo], "中序遍历"))
