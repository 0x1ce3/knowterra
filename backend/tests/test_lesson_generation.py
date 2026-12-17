import json
import unittest
from copy import deepcopy
from unittest.mock import patch

from backend.knowterra import lesson_generation as generation
from backend.knowterra.lesson_script import Beat, LessonScript
from backend.knowterra.lesson_generation import EvidenceFact, EvidencePlan, _attach_evidence_code, _resolve_code_lines, generate_lesson
from backend.knowterra.model import ModelError, Settings
from backend.knowterra.schema import LessonCode, LessonPage, Node, PredictionBlock, SourcePage, SourceRef
from backend.knowterra.store import MaterialRecord


class LessonSourceCodeTests(unittest.TestCase):
    def test_long_adjacent_code_facts_keep_every_line_and_validate_source(self):
        ref = SourceRef(material_id="src", page=1)
        lines = [f"int value_{i} = {i}; // keep the original statement" for i in range(70)]
        source = "\n".join(lines)
        self.assertGreater(len(source), 1800)
        plan = EvidencePlan(facts=[
            EvidenceFact(id=f"code-{i}", kind="code", source=ref, detail="对照原程序。",
                         text_lines=list(range(i, i + 35))) for i in (1, 36)])
        page = LessonPage(id="demo", title="程序", introduction="先核对变量。", sources=[ref])
        snippets = {("src", 1): source}
        _attach_evidence_code({"demo": page}, {f.id: "demo" for f in plan.facts}, plan, snippets)
        self.assertEqual(page.code.text, source)
        self.assertEqual([note.line for note in page.code.notes], [1, 36])
        generation._validate_page_media(page, snippets, {}, {}, lock_to_page=True)
        with self.assertRaisesRegex(ValueError, "Code must occur"):
            generation._validate_page_media(page, {("src", 1): source[:-8]}, {}, {}, lock_to_page=True)

    def test_uses_cited_original_lines_and_preserves_original_punctuation(self):
        code = {
            "source": {"material_id": "slides", "page": 8},
            "source_lines": [2, 4],
            "text": "struct TreeNode { BinTree Left; };",
            "notes": [{"line": 2, "detail": "Left points to the left child."}],
        }
        snippets = {("slides", 8): "链表存储\nstruct TreeNode{\n    BinTree Left;\n}\nLeft Data Right"}

        _resolve_code_lines({"pages": [{"code": code}]}, snippets)

        lesson_code = LessonCode.model_validate(code)
        self.assertEqual(lesson_code.text, "struct TreeNode{\n    BinTree Left;\n}")
        self.assertEqual(lesson_code.notes[0].line, 2)

    def test_rejects_a_code_span_outside_the_cited_page(self):
        code = {"source": {"material_id": "slides", "page": 8}, "source_lines": [1, 2]}
        with self.assertRaisesRegex(ValueError, "code.source_lines"):
            _resolve_code_lines({"pages": [{"code": code}]}, {("slides", 8): "typedef BinTree Position;"})

    def test_restores_omitted_code_and_annotations_from_extracted_evidence(self):
        source = SourceRef(material_id="slides", page=8)
        plan = EvidencePlan(facts=[
            EvidenceFact(id="type", kind="code", source=source, detail="BinTree points to a node.", text_lines=[2]),
            EvidenceFact(id="alias", kind="code", source=source, detail="Position is an alias.", text_lines=[3]),
        ])
        page = LessonPage(id="rule", title="Pointer types", introduction="Follow two lines.", sources=[source])
        original = "课件标题\ntypedef struct TreeNode *BinTree;\ntypedef BinTree Position;\n下一节"

        _attach_evidence_code({"rule": page}, {"type": "rule", "alias": "rule"}, plan, {("slides", 8): original})

        self.assertIsNotNone(page.code)
        self.assertEqual(page.code.text, "typedef struct TreeNode *BinTree;\ntypedef BinTree Position;")
        self.assertEqual([note.line for note in page.code.notes], [1, 2])

    def test_prediction_keeps_three_options_and_the_correct_index(self):
        prediction = PredictionBlock(
            type="prediction", title="Next step", question="Which node replaces the root?",
            options=["the left child", "the right child", "the minimum of the right subtree"],
            answer_index=2, explanation="Choose the in-order successor.",
        )
        self.assertEqual(prediction.model_dump()["answer_index"], 2)
        self.assertEqual(len(prediction.options), 3)


class GeneratedLessonCharacterizationTests(unittest.TestCase):
    def setUp(self):
        first = SourceRef(material_id="storage", page=3)
        second = SourceRef(material_id="comparison", page=3)
        self.node = Node(id="array-index", title="数组下标映射", summary="由父下标确定孩子下标。",
                         source_refs=[first, second])
        self.materials = [
            MaterialRecord(first.material_id, "顺序存储.pdf", "pdf", [
                SourcePage(number=3, text="下标从 1 开始。父节点 i 的左孩子下标为 2i。"),
            ]),
            MaterialRecord(second.material_id, "存储比较.pdf", "pdf", [
                SourcePage(number=3, text="一般二叉树按完全二叉树编号存储时，可能留下空位置。"),
            ]),
        ]
        self.plan = {"facts": [
            {"id": "left-index", "detail": "父节点的左孩子下标为 2i。", "source": first.model_dump(), "text_lines": [1]},
            {"id": "empty-slots", "detail": "稀疏的树可能留下空位置。", "source": second.model_dump(), "text_lines": [1]},
        ]}
        self.response = {
            "goal": "能从父下标推导左孩子下标，并判断这种存储何时留下空位置。",
            "pages": [
                self.page("start", "why", "怎么找到左孩子？", first),
                self.page("rule", "what", "从 1 开始的编号", first),
                self.page("derive", "how", "空位置从哪里来", second),
                {
                    **self.page("predict", "interact", "动手算一次", first),
                    "blocks": [{
                        "type": "prediction", "title": "算出左孩子的位置",
                        "question": "父下标为 3，左孩子下标是什么？",
                        "options": ["5", "6"], "answer_index": 1, "explanation": "把父下标 3 乘以 2。",
                    }],
                },
                self.page("boundary", "warning", "每个位置都用到了吗？", second),
            ],
            "coverage": {"left-index": "rule", "empty-slots": "derive"},
            "practice": [[{
                "question": "从 1 开始存储一棵树，父节点在位置 5。左孩子应放在哪个位置？",
                "options": ["9", "10", "11"], "answer_index": 1,
                "explanation": "左孩子位置是 2 × 5，位置 11 留给右孩子。",
                "review_page": "rule", "feedback": ["把编号起点弄混了。", None, "这个下标属于右孩子。"],
            }]],
        }

    @staticmethod
    def page(page_id, stage, title, source):
        return {"id": page_id, "stage": stage, "title": title, "introduction": title,
                "sources": [source.model_dump()]}

    def generate(self, *responses):
        settings = Settings(url="http://model.invalid/v1", model="mock")
        outputs = [json.dumps(item, ensure_ascii=False) for item in (self.plan, *responses)]
        with patch("backend.knowterra.lesson_generation.complete", side_effect=outputs) as request:
            result = generate_lesson(settings, "mock-course", self.node, self.materials, {})
        return result.model_dump(mode="json"), request.call_count

    def test_long_source_quote_passes_and_blank_source_line_still_fails(self):
        first = self.materials[0].pages[0]
        original = first.text
        first.text = "\n".join([original] * 95 + ["", "结束"])
        self.plan["facts"][0]["text_lines"] = list(range(1, 96))
        with patch.object(generation, "complete", side_effect=[json.dumps(self.plan), json.dumps(self.response)]) as request:
            generate_lesson(Settings(), "mock-course", self.node, self.materials, {})
        payload = json.loads(request.call_args.args[1][1]["content"])
        quoted = payload["已核对出处的证据"]["facts"][0]["excerpt"]
        self.assertGreater(len(quoted), 1800)
        self.assertEqual(quoted, "\n".join([original] * 95))
        self.plan["facts"][0]["text_lines"] = [96]
        with self.assertRaises(ModelError) as caught:
            self.generate(self.plan)
        self.assertIn("没有可核对的正文", str(caught.exception.__cause__))

    def test_generated_pages_keep_canonical_order_beyond_twelve_pages(self):
        self.response["pages"].reverse()
        lesson, calls = self.generate(self.response)
        self.assertEqual(calls, 2)
        self.assertEqual(len(lesson["pages"]), 5)
        self.assertEqual([page["stage"] for page in lesson["pages"]], ["why", "what", "how", "interact", "warning"])

        oversized = deepcopy(self.response)
        oversized["pages"].extend(
            self.page(f"extra-{i}", "how", "分步核对", self.node.source_refs[0]) for i in range(8)
        )
        long_lesson, calls = self.generate(oversized)
        self.assertEqual(calls, 2)
        self.assertEqual(len(long_lesson["pages"]), 13)
        self.assertEqual([p["stage"] for p in long_lesson["pages"]],
                         ["why", "what", *(["how"] * 9), "interact", "warning"])

    def test_coverage_uses_material_and_page_together_and_requires_page_sources(self):
        wrong = deepcopy(self.response)
        wrong["pages"][1]["sources"] = [self.node.source_refs[1].model_dump()]
        with self.assertRaises(ModelError) as error:
            self.generate(wrong, wrong)
        self.assertIn("Fact left-index needs a lesson page citing its source", str(error.exception.__cause__))

        missing = deepcopy(self.response)
        missing["pages"][0]["sources"] = []
        with self.assertRaises(ModelError) as error:
            self.generate(missing, missing)
        self.assertIn("讲解页缺少可核对的课件出处", str(error.exception.__cause__))

        lesson, calls = self.generate(wrong, self.response)
        self.assertEqual(calls, 3)
        self.assertTrue(all(page["sources"] for page in lesson["pages"]))
        pages = {page["id"]: page for page in lesson["pages"]}
        self.assertEqual(pages["rule"]["sources"], [{"material_id": "storage", "page": 3}])
        self.assertEqual(pages["derive"]["sources"], [{"material_id": "comparison", "page": 3}])

    def test_practice_retains_review_page_and_requires_feedback_for_every_wrong_option(self):
        wrong = deepcopy(self.response)
        wrong["practice"][0][0]["feedback"][2] = None
        with self.assertRaises(ModelError) as error:
            self.generate(wrong, wrong)
        self.assertIn("Every incorrect option requires its own feedback", str(error.exception.__cause__))

        lesson, calls = self.generate(wrong, self.response)
        question = lesson["practice"][0][0]
        self.assertEqual(calls, 3)
        self.assertIn(question["review_page"], {page["id"] for page in lesson["pages"]})
        self.assertEqual(question["review_page"], "rule")
        self.assertEqual(question["feedback"], ["把编号起点弄混了。", None, "这个下标属于右孩子。"])


class QuestionAuditTests(unittest.TestCase):
    question = {"type": "prediction", "title": "核对结果", "question": "3 + 4 等于几？",
                "options": ["7", "19"], "answer_index": 0, "explanation": "3 + 4 等于 7。"}
    verdicts = [{"correct": True, "basis": "3 + 4 = 7。"}, {"correct": False, "basis": "19 不是和。"}]

    def test_practice_retry_receives_diagnostics_and_uses_default_reasoning(self):
        draft = {**self.question, "question": "位置编号 3 + 4 等于几？", "answer_index": 1,
                 "review_page": "formal-2", "feedback": ["两数相加得 7。", "19 超过求和值。"]}
        with patch.object(generation, "complete", side_effect=map(json.dumps, [
            {"verdicts": self.verdicts}, {**draft, "answer_index": 0}, {"verdicts": self.verdicts},
        ])) as request:
            result = generation._repair_practice_question(
                Settings(stream=True, disable_thinking=True), draft, "核对编号", {"formal-2": "位置编号用来定位。"})
        self.assertEqual(result.answer_index, 0)
        self.assertEqual(request.call_count, 3)
        payload = json.loads(request.call_args_list[1].args[1][1]["content"])
        self.assertEqual(payload["逐项核题"], self.verdicts)
        self.assertTrue(all(call.args[0].stream and not call.args[0].disable_thinking
                            for call in request.call_args_list))
        self.assertEqual(set(json.loads(request.call_args_list[0].args[1][1]["content"])), {"题面", "选项"})

    def generate_prediction(self, audit_responses, *, kind, explanation=None):
        ref = SourceRef(material_id="slides", page=3)
        node = Node(id="storage", title="位置", summary="定位结点。", source_refs=[ref])
        script = LessonScript.model_construct(claim="核对位置。", next_node_id=None)
        beat = Beat(action=kind, purpose="独立求和。", source_refs=[ref])
        block = {**self.question, "explanation": explanation or self.question["explanation"]}
        draft = {"title": "求和", "introduction": "先把两个位置编号相加。", "fact_ids": [],
                 "blocks": [{"type": "text", "title": "纸上的编号", "text": "写出编号 3 和 4。"}, block]}
        stats = generation.LessonGenerationStats()
        with patch.object(generation, "complete", side_effect=map(json.dumps, [draft, *audit_responses])) as request:
            page = generation.generate_page(Settings(), node, script, beat, None, number=1, sources=[],
                facts=[], snippets={("slides", 3): "位置编号可用整数表示。"}, images={}, neighbors={},
                prior=[], review_flags=[], stats=stats)
        return page, stats, request

    def test_hook_and_demo_accept_valid_prediction(self):
        for kind in ("hook", "demo"):
            with self.subTest(kind=kind):
                page, stats, request = self.generate_prediction([
                    {"verdicts": self.verdicts}, {"consistent": True, "basis": "和为 7。"},
                ], kind=kind)
                self.assertEqual(page.blocks[-1].model_dump(), self.question)
                self.assertEqual(stats.page_retries, 0)
                self.assertEqual(request.call_count, 3)

    def test_inconsistent_explanation_is_repaired_without_rewriting_the_page(self):
        page, stats, request = self.generate_prediction([
            {"verdicts": self.verdicts}, {"consistent": False, "basis": "解析同时给出 19 与 7。"}, self.question,
            {"verdicts": self.verdicts}, {"consistent": True, "basis": "和为 7。"},
        ], kind="hook", explanation="3 + 4 = 19，所以选 7。")
        self.assertEqual(page.blocks[-1].explanation, self.question["explanation"])
        self.assertEqual(stats.page_retries, 0)
        self.assertIn("解析同时给出 19 与 7", request.call_args_list[3].args[1][1]["content"])

    def test_multi_answer_prediction_cannot_escape_after_failed_repair(self):
        multiple = [{"correct": True, "basis": "独立判定为真。"}] * 2
        page, stats, request = self.generate_prediction([
            {"verdicts": multiple}, self.question, {"verdicts": multiple},
        ], kind="demo")
        self.assertEqual([block.type for block in page.blocks], ["text"])
        self.assertFalse(page.placeholder)
        self.assertEqual(stats.page_retries, 0)
        self.assertTrue(any("预测题未通过独立核验" in flag for flag in page.review_flags))
        self.assertIn("逐项核题", request.call_args_list[2].args[1][1]["content"])


class VisualPageGenerationTests(unittest.TestCase):
    ref = SourceRef(material_id="slides", page=3)
    diagram = {"type": "diagram", "title": "依次检查", "layout": "flow", "items": [
        {"title": "定位", "text": "找到当前结点。"}, {"title": "检查", "text": "分别查看左右孩子。"},
    ]}
    tree = {"type": "tree-representation", "title": "结点 A 的孩子", "root": "A",
            "children": {"A": ["B", "C"], "B": [], "C": []}}
    traversal = {"type": "binary-traversal", "title": "执行叶结点判断", "mode": "leaves", "root": "A",
                 "children": {"A": [None, "B"], "B": [None, None]}}

    def generate(self, kind, drafts, prior=()):
        beat = Beat(action=kind, purpose="理解结点的关系和判断操作。", source_refs=[self.ref])
        script = LessonScript.model_construct(claim="精确表示结点的关系。", next_node_id=None)
        node = Node(id="visual", title="结点关系", summary="跟踪关系。", source_refs=[self.ref])
        with patch.object(generation, "complete", side_effect=[json.dumps({
            "title": "理解结点", "introduction": "先对照同一组关系。", "fact_ids": [], "blocks": blocks
        }) for blocks in drafts]) as model:
            result = generation.generate_page(
                Settings(), node, script, beat, None, number=2, sources=[], facts=[],
                snippets={("slides", 3): "二叉树左右孩子必须都空才是叶结点。"}, images={}, neighbors={},
                prior=list(prior), review_flags=[], stats=generation.LessonGenerationStats(),
            )
        return result, model

    def test_all_visual_shapes_use_the_current_schema_on_three_page_kinds(self):
        for kind, block in (("formal", self.tree), ("demo", self.traversal),
                            ("counter", {**self.diagram, "layout": "compare"})):
            with self.subTest(kind=kind):
                result, model = self.generate(kind, [[block]])
                model.assert_called_once()
                self.assertEqual(result.blocks[0].type, block["type"])
                prompt = model.call_args.args[1][0]["content"]
                for example in (self.tree, self.traversal, self.diagram):
                    self.assertIn(f'"type":"{example["type"]}"', prompt)
                self.assertIn("只用于资料确实涉及", prompt)
                self.assertIn("[左,右]", prompt)

    def test_visual_aliases_restore_original_content_without_another_request(self):
        drafts = [[{**self.diagram, "layout": "compare", "type": "compare", "items": None, "steps": self.diagram["items"]},
                   {**self.tree, "challenge_node": "未知"}, {**self.traversal, "default_order": "preorder"}]]
        # Keep the two-panel alias as emitted by the provider, with the collection under steps.
        del drafts[0][0]["items"]
        result, model = self.generate("demo", drafts)
        model.assert_called_once()
        self.assertEqual(result.blocks[0].model_dump(), {**self.diagram, "layout": "compare"})
        self.assertEqual(result.blocks[1].children, self.tree["children"])
        self.assertIsNone(result.blocks[1].challenge_node)
        self.assertEqual(result.blocks[2].children["A"], (None, "B"))

    def test_invalid_tree_and_invented_code_lines_still_require_model_retry(self):
        bad_tree = {**self.tree, "children": {"A": ["B"], "B": ["A"]}, "challenge_node": "未知"}
        bad_code = {**self.traversal, "code_lines": {"check": 2}}
        for bad in (bad_tree, bad_code):
            with self.subTest(kind=bad["type"]):
                result, model = self.generate("demo", [[bad], [self.traversal]])
                self.assertEqual(model.call_count, 2)
                self.assertEqual(result.blocks[0].children, {"A": (None, "B"), "B": (None, None)})
                self.assertIsNone(result.blocks[0].code_lines)

    def test_demo_prompt_receives_prior_example_data_and_distinct_page_roles(self):
        formal, first_model = self.generate("formal", [[self.tree, self.diagram]])
        self.assertIn("最多一个极简示意", first_model.call_args.args[1][0]["content"])
        option = {"type": "steps", "title": "走一遍新输入", "steps": [
            {"title": "定位 B", "text": "先找到 B。"}, {"title": "读孩子域", "text": "按顺序查看。"},
        ]}
        demo, second_model = self.generate("demo", [[option]], [formal])
        self.assertEqual(demo.blocks[0].title, option["title"])
        messages = second_model.call_args.args[1]
        self.assertIn("尚未示范的动作", messages[0]["content"])
        used = json.loads(messages[1]["content"])["已用素材"][0]
        self.assertEqual(used["页型"], "formal")
        self.assertEqual(used["已讲示意与演算"][1]["内容"]["结点关系"]["A"], ["B", "C"])


class HierarchicalLessonGenerationTests(unittest.TestCase):
    def test_all_four_levels_ground_script_and_each_page_in_the_same_context(self):
        ref = SourceRef(material_id="slides", page=3)
        text = "左右孩子都为空时，该结点是叶结点。"
        materials = [MaterialRecord("slides", "树.pdf", "pdf", [SourcePage(number=3, text=text)])]
        context = {"ancestors": ["上层知识"], "direct_children": ["下一层知识"]}
        settings = Settings(url="http://mock.invalid/v1", model="mock", scripted_lessons=True)
        core = ("hook", "formal", "demo", "close")
        levels = {"domain": core, "chapter": core, "section": (*core[:-1], "counter", "transfer", "close"),
                  "leaf": (*core[:-1], "counter", "close")}

        for level, kinds in levels.items():
            with self.subTest(level=level):
                node = Node(id="topic", title="叶结点判断", summary=text, level=level, source_refs=[ref])
                script = {"claim": "用空孩子判断叶结点。", "prereq": [], "exit_hook": "换一组输入独立判断。",
                          "beats": [{"action": kind, "purpose": kind, "source_refs": [ref.model_dump()],
                                     "fact_ids": [] if kind in {"hook", "close"} else ["rule"]} for kind in kinds]}
                calls = []

                def respond(_settings, messages):
                    prompt = messages[0]["content"]
                    payload = json.loads(messages[1]["content"])
                    if prompt == generation.EXTRACTION:
                        return json.dumps({"facts": [{"id": "rule", "kind": "boundary" if level == "leaf" else "concept",
                                                     "source": ref.model_dump(), "detail": text, "text_lines": [1]}]})
                    calls.append((prompt, payload))
                    return json.dumps({"title": "核对一项关系", "claim": "根据具体条件判断。",
                                       "introduction": "先把当前输入列在纸上。",
                                       "fact_ids": [item["id"] for item in payload["本拍核对事实"]],
                                       "blocks": [{"type": "text", "title": "核对一个结点", "text": text}]})

                with (patch.object(generation, "complete", side_effect=respond),
                      patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(script)) as planner):
                    lesson = generate_lesson(settings, "course", node, materials, {}, separate_practice=True,
                                             hierarchy_context=context)
                self.assertEqual(lesson.status.value, "ready")
                self.assertEqual([page.kind for page in lesson.pages], list(kinds))
                planner.assert_called_once()
                planner_prompt, planner_payload = planner.call_args.args[1]
                expected = {**context, "level": level}
                self.assertEqual(json.loads(planner_payload["content"])["层级上下文"], expected)
                self.assertIn(generation.LEVEL_GUIDANCE[level], planner_prompt["content"])
                self.assertTrue(all(payload["层级上下文"] == expected and generation.LEVEL_GUIDANCE[level] in prompt
                                    for prompt, payload in calls))

    def test_hook_prompt_names_all_prediction_fields_and_never_guesses_missing_answer(self):
        case = QuestionAuditTests()
        _, _, provider = case.generate_prediction([
            {"verdicts": case.verdicts}, {"consistent": True, "basis": "和为 7。"},
        ], kind="hook")
        prompt = provider.call_args_list[0].args[1][0]["content"]
        self.assertIn('{type:"prediction",title,question,options,answer_index,explanation}', prompt)
        self.assertIn("answer_index 是从 0 开始的整数下标", prompt)

        ref = SourceRef(material_id="slides", page=3)
        node = Node(id="missing", title="位置", summary="核对位置。", source_refs=[ref])
        beat = Beat(action="hook", purpose="检查缺失字段", source_refs=[ref])
        script = LessonScript.model_construct(claim="判断位置。", next_node_id=None)
        question = {key: value for key, value in case.question.items() if key != "answer_index"}
        draft = {"title": "问题", "introduction": "写出两个编号。", "fact_ids": [],
                 "blocks": [{"type": "text", "title": "写编号", "text": "写出 3 和 4。"}, question]}
        with patch.object(generation, "complete", return_value=json.dumps(draft)) as model:
            result = generation.generate_page(Settings(), node, script, beat, None, number=1, sources=[], facts=[],
                snippets={("slides", 3): "用整数表示位置。"}, images={}, neighbors={}, prior=[], review_flags=[],
                stats=generation.LessonGenerationStats())
        model.assert_called_once()
        self.assertFalse(any(isinstance(block, PredictionBlock) for block in result.blocks))
        self.assertIn("写页：预测块缺答案下标", result.review_flags)

    def test_demo_distinguishes_leaf_mode_from_ordinary_traversal_in_the_prompt(self):
        case = VisualPageGenerationTests()
        for mode in ("leaves", "orders"):
            with self.subTest(mode=mode):
                page, model = case.generate("demo", [[{**case.traversal, "mode": mode}]])
                prompt = model.call_args.args[1][0]["content"]
                self.assertIn('凡是输出、统计或判定叶结点，mode 必须填 "leaves"，不能填 "orders"', prompt)
                self.assertEqual(page.blocks[0].mode, mode)
