import json
import unittest
from copy import deepcopy
from unittest.mock import patch

from backend.tests.content_fixtures import CLOSE_BLOCKS, DEMO_INTRO, EXAMPLE_TEXT, FORMAL_BLOCKS, FORMAL_INTRO, HOOK

from backend.knowterra import lesson_generation as generation
from backend.knowterra.lesson_script import generate_script
from backend.knowterra.model import ModelError, Settings
from backend.knowterra.schema import Node, SourcePage
from backend.knowterra.store import MaterialRecord


class ScriptedLessonTests(unittest.TestCase):
    def setUp(self):
        self.settings = Settings(url="http://model.invalid/v1", model="mock", scripted_lessons=True)
        self.src = {"material_id": "definition", "page": 3}
        self.code = {"material_id": "code", "page": 3}
        self.node = Node(id="linked", title="二叉链表", summary="理解孩子引用。", source_refs=[self.src, self.code])
        self.materials = [
            MaterialRecord("definition", "定义.pdf", "pdf", [SourcePage(number=3, text="结点有左右孩子指针。")]),
            MaterialRecord("code", "代码.pdf", "pdf", [SourcePage(number=3, text="Node *left;")]),
        ]
        self.evidence = {"facts": [
            {"id": "rule", "kind": "concept", "detail": "左右孩子各有指针。", "source": self.src, "text_lines": [1],
             "formal_quotes": {"definition": "结点有左右孩子指针。"}},
            {"id": "code", "kind": "code", "detail": "left 存左孩子的地址。", "source": self.code, "text_lines": [1]},
        ]}
        self.script = {
            "claim": "左右两个指针让我们分别找到两个孩子。", "prereq": ["指针"], "exit_hook": "你现在能从根顺着左引用找到孩子。",
            "beats": [
                self.beat("hook", self.src, []),
                self.beat("formal", self.src, ["rule"]),
                self.beat("demo", self.code, ["code"]),
                self.beat("close", self.src, []),
            ],
        }

    @staticmethod
    def beat(action, ref, ids):
        return {"action": action, "purpose": f"完成 {action} 的目标。", "source_refs": [ref], "fact_ids": ids}

    def test_pages_receive_only_their_sources_and_retry_without_rewriting_other_pages(self):
        page_calls = []

        def reply(_config, messages):
            prompt = messages[0]["content"]
            if prompt == generation.EXTRACTION:
                return json.dumps(self.evidence)
            if prompt in (generation._QUIZ_AUDIT, generation._PRACTICE_AUDIT):
                self.assertNotIn("answer_index", messages[1]["content"])
                body = json.loads(messages[1]["content"]).get("本页讲解")
                return json.dumps({**(dict(skill="概念辨析", in_scope=True, evidence=body[:20]) if body else {}), "verdicts": [
                    {"correct": True, "basis": "左引用保存左侧结点。"},
                    {"correct": False, "basis": "右引用保存另一侧结点。"},
                ]})
            if not prompt.startswith(generation._PAGE_FORMAT):
                item = {
                    "question": "另一棵树的左引用指向 P，应怎样找到它？",
                    "options": ["读左引用", "读右引用"], "answer_index": 0,
                    "explanation": "用保存的左孩子地址定位。", "review_page": "demo-3",
                    "feedback": {"0": "左引用可以定位左侧孩子。", "1": "右引用会走向另一侧。"},
                }
                return json.dumps({"practice": [[item, {**item, "question": "左右孩子都有时，有几条下行边？",
                                                         "options": ["2", "1"]}]]})
            payload = json.loads(messages[1]["content"])
            action = payload["本拍目标"].split()[1]
            page_calls.append((action, payload))
            fact_ids = [fact["id"] for fact in payload["本拍核对事实"]]
            draft = {"title": "看看孩子怎么找", "introduction": HOOK,
                     "claim": f"{action} 的摘要。后一句不应传到下一页。", "fact_ids": fact_ids, "blocks": []}
            if action == "formal":
                draft.update(introduction=FORMAL_INTRO, blocks=FORMAL_BLOCKS)
                if len(messages) == 2:
                    draft["fact_ids"] = []
            if action == "close":
                draft.update(introduction="接下来把观察套到另一张图。", blocks=CLOSE_BLOCKS)
            if action == "demo":
                draft["introduction"] = DEMO_INTRO + "左引用指向左侧的孩子，左右孩子各自有地址。"
                draft["blocks"] = [
                    {"type": "text", "title": "旧定义", "text": EXAMPLE_TEXT},
                    {"type": "steps", "title": "沿地址走", "steps": [
                        {"title": "找到起点", "text": "把当前节点作为起点。"},
                        {"title": "读指针", "text": "跟着左引用走。"},
                    ]},
                    {"type": "prediction", "title": "预测哪条边", "question": "左引用为空时还能继续向左吗？",
                     "options": ["能", "不能"], "answer_index": 1, "explanation": "没有保存任何地址。"},
                ]
            return json.dumps(draft)

        with (
            patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(self.script)),
            patch("backend.knowterra.lesson_generation.complete", side_effect=reply),
        ):
            lesson = generation.generate_lesson(self.settings, "course", self.node, self.materials, {})

        self.assertEqual([action for action, _ in page_calls], ["hook", "formal", "formal", "demo", "close"])
        self.assertEqual([page.kind for page in lesson.pages], ["hook", "formal", "demo", "close"])
        self.assertEqual([page.stage for page in lesson.pages], ["why", "what", "interact", "warning"])
        self.assertEqual(page_calls[3][1]["上一拍一句话"], "formal 的摘要。")
        self.assertEqual([source["text"] for source in page_calls[3][1]["本拍课件"]], ["Node *left;"])
        self.assertEqual(lesson.pages[1].blocks[0].title, "层次位置决定编号")
        self.assertEqual(page_calls[1][1]["本拍核对事实"][0]["formal_quotes"], {"definition": "结点有左右孩子指针。"})
        self.assertEqual(page_calls[3][1]["已用素材"][1]["块"][0]["标题"], "层次位置决定编号")
        self.assertEqual(lesson.pages[2].code.text, "Node *left;")
        self.assertEqual(lesson.practice[0][0].review_page, "demo-3")
        self.assertTrue(any("demo-3：演示页第一块" in flag for flag in lesson.review_flags))
        self.assertEqual(lesson.practice[0][0].feedback, ["左引用可以定位左侧孩子。", "右引用会走向另一侧。"])

    def test_additional_beats_are_valid_but_missing_facts_still_block(self):
        facts = {
            item["id"]: (self.node.source_refs[index], item["detail"])
            for index, item in enumerate(self.evidence["facts"])
        }
        oversized = deepcopy(self.script)
        oversized["beats"][1:1] = [self.beat("intuition", self.src, ["rule"])]
        oversized["beats"].insert(-1, self.beat("counter", self.code, ["code"]))
        missing = deepcopy(self.script)
        missing["beats"][2] = self.beat("demo", self.src, ["rule"])
        with patch("backend.knowterra.lesson_script.complete",
                   return_value=json.dumps(oversized)) as request:
            result = generate_script(self.settings, self.node, self.materials, {}, facts=facts)
        request.assert_called_once()
        self.assertEqual(len(result.beats), len(oversized["beats"]))
        with patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(missing)) as request:
            with self.assertRaises(ModelError) as error:
                generate_script(self.settings, self.node, self.materials, {}, facts=facts)
        self.assertEqual(request.call_count, 3)
        self.assertIn("脚本遗漏事实", request.call_args.args[1][-2]["content"])
        self.assertIn("脚本遗漏事实：code", str(error.exception.__cause__))

    def test_distinct_formal_beats_keep_their_facts_and_origins(self):
        refs = [self.node.source_refs[0], self.node.source_refs[1]]
        facts = {"rule": (refs[0], "不同指针有不同含义。"), "code": (refs[1], "按引用定位。")}
        draft = {**self.script, "beats": [
            self.beat("hook", self.src, []),
            self.beat("formal", self.src, ["rule"]),
            self.beat("formal", self.code, ["code"]),
            self.beat("demo", self.code, ["code"]),
            self.beat("counter", self.src, ["rule"]),
            self.beat("close", self.src, []),
        ]}
        with patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(draft)) as provider:
            script = generate_script(self.settings, self.node, self.materials, {}, facts=facts, require_counter=True)
        provider.assert_called_once()
        self.assertEqual([beat.action for beat in script.beats], ["hook", "formal", "formal", "demo", "counter", "close"])
        self.assertEqual([b.fact_ids for b in script.beats[1:3]], [["rule"], ["code"]])
        self.assertEqual([b.source_refs for b in script.beats[1:3]], [[refs[0]], [refs[1]]])

    def test_sibling_diagram_repairs_false_fact_without_dropping_id(self):
        false = {"id": "fact-6", "kind": "boundary", "source": {"material_id": "tree-representation-slides", "page": 16},
                 "detail": "D 的 NextSibling 为 N；叶子结点 F、G、I、J、K、L、M 的 FirstChild 和 NextSibling 均为 N。"}
        plan = generation.EvidencePlan.model_validate({"facts": [false]})
        generation._retain_sibling_diagram_fact(plan)
        self.assertEqual([fact.id for fact in plan.facts], ["fact-6"])
        self.assertIn("I.NextSibling=J", plan.facts[0].detail)
        self.assertIn("K.NextSibling=L", plan.facts[0].detail)

    def test_explicit_redundant_fact_keeps_reason_without_masking_a_missing_fact(self):
        ref = self.node.source_refs[0]
        facts = {"rule": (ref, "左引用找到左孩子。"), "duplicate": (ref, "沿左引用抵达左孩子。")}
        draft = {**self.script, "beats": [
            self.beat("hook", self.src, []),
            self.beat("formal", self.src, ["rule"]),
            self.beat("demo", self.src, ["rule"]),
            self.beat("close", self.src, []),
        ], "redundant_facts": [{"fact_id": "duplicate", "covered_by": "rule", "reason": "两条都说明左引用的位置。"}]}
        with patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(draft)) as provider:
            script = generate_script(self.settings, self.node, self.materials, {}, facts=facts)
        provider.assert_called_once()
        self.assertEqual(script.redundant_facts[0].covered_by, "rule")
        with patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(draft)), self.assertRaises(ModelError) as err:
            generate_script(self.settings, self.node, self.materials, {}, facts=facts,
                            protected_fact_ids=frozenset({"duplicate"}))
        self.assertIn("冗余声明无效", str(err.exception.__cause__))

    def test_same_title_with_different_fact_ids_retains_all_three_formal_beats(self):
        ref = self.node.source_refs[0]
        facts = {f"rule-{i}": (ref, "位置关系。") for i in range(3)}
        draft = {**self.script, "beats": [
            self.beat("hook", self.src, []),
            *(self.beat("formal", self.src, [key]) for key in facts),
            self.beat("demo", self.src, ["rule-0"]),
            self.beat("counter", self.src, ["rule-1"]),
            self.beat("close", self.src, []),
        ]}
        with patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(draft)) as provider:
            script = generate_script(self.settings, self.node, self.materials, {}, facts=facts, require_counter=True)
        provider.assert_called_once()
        self.assertEqual(len(script.beats), 7)
        self.assertEqual([beat.fact_ids for beat in script.beats[1:4]], [[key] for key in facts])
