import json
import unittest
from unittest.mock import patch

from backend.tests.content_fixtures import CLOSE_BLOCKS, DEMO_INTRO, EXAMPLE_TEXT, FORMAL_BLOCKS, FORMAL_INTRO, HOOK

from backend.knowterra import lesson_generation
from backend.knowterra.lesson_checks import arithmetic, inspect_page
from backend.knowterra.lesson_quality import (
    QuizVerdictError, claim_similarity, latex_fingerprint, log_page_advisories,
    matches_next_node, validate_page_quality, validate_quiz_verdicts,
)
from backend.knowterra.model import Settings
from backend.knowterra.schema import Lesson, LessonPage, LessonQuestion, Node


def text(title, content=EXAMPLE_TEXT):
    return {"type": "text", "title": title, "text": content}


def page(kind, blocks, claim="按编号找到目标结点。", **kwargs):
    return LessonPage.model_validate({
        "id": kind, "kind": kind, "title": "讲解示例",
        "introduction": {"hook": HOOK, "demo": DEMO_INTRO, "formal": FORMAL_INTRO}.get(kind, "从三个格子开始。"),
        "claim": claim, "blocks": blocks, **kwargs,
    })


def verdicts(*values):
    return [{"correct": value, "basis": "根据结点的位置判断。"} for value in values]


class LessonQualityTests(unittest.TestCase):
    def test_density_product_checks_both_factors(self):
        self.assertIsNone(arithmetic("概率=密度0.25×区间长度2=0.5"))
        self.assertEqual(arithmetic("概率=密度0.25×区间长度2=0.4")[0], "等式复算")

    def test_tree_claim_requires_a_real_gap(self):
        tree = dict(type="tree-representation", title="错误候选：底层中间留空", root="A",
                    children={"A": ["B", "C"], "B": ["D", "E"], "C": ["F", "G"],
                              "D": [], "E": [], "F": [], "G": []})
        def conflicts(block):
            return [issue for issue in inspect_page(page("counter", [block]), {}) if issue.rule == "媒体冲突"]

        self.assertTrue(conflicts(tree))
        self.assertFalse(conflicts({**tree, "title": "底层中间留空吗？"}))
        self.assertFalse(conflicts(dict(type="binary-traversal", mode="orders", title=tree["title"], root="A",
                                        children={"A": ["B", "C"], "B": ["D", None], "C": ["E", None],
                                                  "D": [None, None], "E": [None, None]})))

    def check_page(self, target, previous=None, next_title=None):
        return validate_page_quality(target, previous or [], "一整节的主张。", next_title)

    def test_formal_rejects_numbered_titles_with_different_suffixes(self):
        blocks = [*FORMAL_BLOCKS,
                  text("1. 父子关系：父结点"),
                  text("父子关系：右孩子", CLOSE_BLOCKS[0]["text"])]
        self.assertIn("标题归一化后重复", " ".join(self.check_page(page("formal", blocks))))

    def test_formal_requires_prose_three_elements_and_limits_block_count(self):
        short = "把纸条放到格子里，再把编号写在结点上。这一段只写步骤，接下来把记录交给同桌核对。" * 3
        self.assertIn("正文缺少", " ".join(self.check_page(page("formal", [text("记录图上的编号", short)], introduction=short))))
        blocks = [*FORMAL_BLOCKS, text("甲的作用"), text("乙的位置", CLOSE_BLOCKS[0]["text"]),
                  text("丙的位置", CLOSE_BLOCKS[1]["text"])]
        self.assertIn("最多 5 个", " ".join(self.check_page(page("formal", blocks, introduction="对照课件。"))))

    def test_demo_rejects_repeated_latex_with_formatting_changes(self):
        formula = {"type": "formula", "title": "式子", "latex": r"\left( i+1\right)", "text": "用于检查。"}
        first = page("formal", [formula], claim="按层划分数组。")
        formula["latex"] = "(i + 1)"
        self.assertEqual(latex_fingerprint(first.blocks[0].latex), latex_fingerprint(formula["latex"]))
        demo = page("demo", [text("例子定位"), formula])
        self.assertIn("公式指纹", " ".join(self.check_page(demo, [first])))

    def test_demo_warns_about_same_equation_with_added_condition(self):
        first = page("formal", [{
            "type": "formula", "title": "下标规则", "latex": r"\text{left}(i)=2i",
            "text": "符号含义。",
        }], claim="按层划分数组。")
        demo = page("demo", [text("例子定位"), {
            "type": "formula", "title": "例题规则", "latex": r"\text{left}(i)=2i \ (2i\le n)",
            "text": "如果越界就停止。",
        }])
        self.assertIn("通用等式", self.check_page(demo, [first])[0])

    def test_demo_requires_example_first_and_formula_free_introduction(self):
        self.assertIn("没有定位例子", self.check_page(page("demo", [text("旧定义")]))[0])
        self.assertIn("引言建议少列公式", " ".join(self.check_page(page("demo", [text("例子定位")], introduction=DEMO_INTRO + r"用 \lfloor i/2\rfloor。"))))

    def test_claim_must_be_a_different_declarative_judgment(self):
        self.assertIn("宜为陈述句", " ".join(self.check_page(page("hook", [], "怎么定位？"))))
        first = page("formal", [text("规则")], "位置编号即结点序号，父子关系由下标算出。")
        claim = "位置编号即结点序号，父子关系由下标算出！"
        self.assertEqual(claim_similarity(first.claim, claim), 1.0)
        self.assertIn("与上一页相似度", " ".join(self.check_page(page("demo", [text("例子定位")], claim), [first])))

    def test_close_requires_the_claim_and_named_destination_in_separate_blocks(self):
        claim = "位置编号保存了结点位置。"
        close = page("close", CLOSE_BLOCKS, claim)
        self.check_page(close, next_title="结构不同的树")
        self.assertIn("标题关键词", " ".join(self.check_page(close, next_title="左右孩子")))
        pasted = [{**CLOSE_BLOCKS[0], "text": claim + claim + claim + claim}, CLOSE_BLOCKS[1]]
        self.assertIn("接近 claim", " ".join(self.check_page(page("close", pasted, claim))))

    def test_close_destination_accepts_id_or_keyword_coverage(self):
        self.assertTrue(matches_next_node("去 binary-encoding 继续。", "binary-encoding", "用二叉链式结构表示一般树"))
        self.assertTrue(matches_next_node("再看如何使用二叉链式结构。", "binary-encoding", "用二叉链式结构表示一般树"))
        self.assertFalse(matches_next_node("下一步继续。", "binary-encoding", "用二叉链式结构表示一般树"))

    def test_auditor_rejects_two_correct_choices_and_numeric_duplicates(self):
        raw = {
            "question": "下列哪个结点没有右孩子？", "options": ["结点 3", "结点 4", "结点 5"],
            "answer_index": 1, "explanation": "右孩子超出范围。", "review_page": "formal-2",
            "feedback": ["补充解释。", None, "补充解释。"],
        }
        question = LessonQuestion.model_validate(raw)
        with self.assertRaisesRegex(ValueError, "2 个正确选项"):
            validate_quiz_verdicts(question, verdicts(False, True, True))
        raw["options"] = ["序号是 3", "结点 4", "位于 ３ 号格"]
        with self.assertRaisesRegex(ValueError, "重复或等价"):
            validate_quiz_verdicts(LessonQuestion.model_validate(raw), verdicts(False, True, False))
        raw["options"] = ["区间两端 |Ψ|² 的差", "区间内 |Ψ|² 的定积分", "区间内 |Ψ|² 的最大值"]
        validate_quiz_verdicts(LessonQuestion.model_validate(raw), verdicts(False, True, False))

    def test_quiz_rewrites_twice_then_generates_replacement_and_hides_original_answer(self):
        question = {
            "question": "位置规则里哪个结点有孩子？", "options": ["根", "叶子"],
            "answer_index": 0, "explanation": "根与孩子相连。", "review_page": "formal-2",
            "feedback": ["根可以有孩子。", "叶子没有孩子。"],
        }
        actions = []

        def respond(_settings, messages):
            instruction = messages[0]["content"]
            actions.append(instruction)
            if instruction == lesson_generation._QUIZ_AUDIT:
                content = json.loads(messages[1]["content"])
                self.assertEqual(set(content), {"题面", "选项"})
                return json.dumps({"verdicts": verdicts(True, content["题面"] != "位置规则里哪项指向左侧？")})
            if instruction.startswith("丢弃此题"):
                return json.dumps({**question, "question": "位置规则里哪项指向左侧？"})
            return json.dumps(question)

        with patch.object(lesson_generation, "complete", side_effect=respond):
            accepted = lesson_generation._repair_practice_question(Settings(), question, "课节目标", {"formal-2": "位置规则与编号关联。"})
        self.assertEqual(accepted.question, "位置规则里哪项指向左侧？")
        self.assertEqual(sum(action.startswith("重写此题") for action in actions), 2)
        self.assertEqual(sum(action.startswith("丢弃此题") for action in actions), 1)

    def test_counter_keeps_verified_quotes_as_context(self):
        draft = {"blocks": [text("如何纠正")], "source_quotes": ["逐字片段"]}
        self.assertEqual(lesson_generation._prepare_counter(draft, {("ppt", 6): "逐字片段"}), [])
        self.assertEqual(len(draft["blocks"]), 1)

    def test_valid_formal_uses_specific_titles(self):
        formal = page("formal", FORMAL_BLOCKS)
        self.assertEqual(self.check_page(formal), [])
        renamed = formal.model_copy(deep=True)
        renamed.blocks[-1].title = "边界条件"
        self.assertIn("标题为栏目名", " ".join(self.check_page(renamed)))

    def test_formal_boundary_can_refer_to_the_same_formula(self):
        formula = {"type": "formula", "title": "左孩子序号", "latex": r"2i", "text": "按位置求左孩子。"}
        formal = page("formal", [
            *FORMAL_BLOCKS, formula,
            {**formula, "title": "不成立的情形", "text": "越界时这个位置没有孩子。"},
        ])
        self.assertEqual(self.check_page(formal), [])

    def test_distinct_formulas_and_same_source_page_can_coexist(self):
        src = {"material_id": "ppt", "page": 6}
        def formula(latex):
            return {"type": "formula", "title": "编号", "latex": latex, "text": "位置编号。"}
        first = page("formal", [*FORMAL_BLOCKS, formula("2i")],
                     "用层次位置表示左侧孩子。", sources=[src], stage="what")
        demo = page("demo", [text("例题输入", EXAMPLE_TEXT), formula("2i+1")],
                    sources=[src], stage="interact")
        self.assertEqual(self.check_page(demo, [first]), [])
        self.assertNotEqual(latex_fingerprint("2i"), latex_fingerprint("2i+1"))
        node = Node(id="positions", title="树的位置", summary="沿数组找孩子。", source_refs=[src],
                    lesson=Lesson(pages=[page("hook", [], sources=[src], stage="why"), first, demo]))
        self.assertEqual([p.sources[0].page for p in node.lesson.pages], [6, 6, 6])

    def test_demo_accepts_concrete_plain_text_numbers(self):
        demo = page("demo", [text("案例输入", EXAMPLE_TEXT)],
                    introduction=DEMO_INTRO + "例子用 n=9 和结点 B。")
        self.assertEqual(self.check_page(demo), [])

    def test_similarity_warning_range_and_block_boundary(self):
        first = page("hook", [], "甲乙丙丁戊己庚辛壬癸")
        for claim, expected in [("甲乙丙丁戊己庚辛壬子", 0.8), ("甲乙丙丁戊己庚辛壬癸子", 0.9)]:
            self.assertEqual(claim_similarity(first.claim, claim), expected)
            flags = self.check_page(page("close", CLOSE_BLOCKS, claim), [first])
            self.assertIn("相似度", flags[0])

    def test_long_lesson_and_intuition_symbols_are_advisory_only(self):
        intuition = page("intuition", [text("场景", r"用 k=2 继续。 $2i$")], introduction="从一组具体输入开始。")
        long_page = page("demo", [text("例子定位", "甲" * 800)], introduction="乙" * 850)
        self.assertIn("超过 240 字", " ".join(self.check_page(long_page)))
        with self.assertLogs("backend.knowterra.lesson_quality", level="INFO") as logs:
            log_page_advisories([intuition, long_page])
        self.assertIn("超过 520：是", logs.output[0])
        self.assertIn("疑似含数学符号", logs.output[1])

    def test_counter_paraphrase_and_unverified_quote_do_not_block(self):
        draft = {"blocks": [text("规则", "适用条件是序号从一开始。")],
                 "source_quotes": ["这段并非原文。"]}
        flags = lesson_generation._prepare_counter(draft, {("ppt", 6): "按编号，从 1 起算。"})
        self.assertEqual(len(flags), 1)
        self.assertEqual(draft["blocks"], [text("规则", "适用条件是序号从一开始。")])

    def test_valid_quiz_allows_distinct_numeric_options(self):
        question = LessonQuestion.model_validate({
            "question": "编号 4 的左孩子编号是多少？", "options": ["7", "8", "9"],
            "answer_index": 1, "explanation": "代入 4 得 8。", "review_page": "formal-2",
            "feedback": ["检查起始位置。", None, "这是右侧的位置。"],
        })
        validate_quiz_verdicts(question, verdicts(False, True, False))

    def test_page_content_lower_bounds_accept_long_valid_material(self):
        hook = page("hook", [], introduction=(
            "在自习室里，小林把几张写着字母的纸条依次放进盒子，试图从其中一张找到它旁边对应的那一张。"
            "他做了一个编号表，又回头对照老师画的连线：表格只能告诉他纸条在哪个格子，还是不能告诉他应该往哪边走。"
            "现在，请先找到在表格与连线之间，缺少的究竟是哪一步。"
        ))
        self.assertGreaterEqual(len(hook.introduction), 80)
        self.assertEqual(self.check_page(hook), [])
        demo = page("demo", [text("例子定位", "先把结点的编号写在纸上，每次定位时保留图的原顺序。" * 20)])
        self.assertIn("超过 240 字", " ".join(self.check_page(demo)))
        self.assertIn("少于建议的 35 字", " ".join(self.check_page(page("hook", [text("情境补充")], introduction="你在找什么？"))))
        self.assertIn("至少保留一个", " ".join(self.check_page(page("demo", []))))
class Step2ALegalSampleTests(unittest.TestCase):
    def setUp(self):
        self.source = {"material_id": "ppt", "page": 6}
        self.node = Node(id="positions", title="完全二叉树的顺序存储", summary="用编号定位结点。",
                         source_refs=[self.source])
        self.script_goal = "学会解释编号为何能够保存父子关系。"

    def validate(self, target, prior=()):
        lesson_generation._validate_page_action(target, self.node)
        return validate_page_quality(target, list(prior), self.script_goal, None, node_title=self.node.title)

    def generate(self, kind, accepted, rejected=None):
        from backend.knowterra.lesson_script import Beat, LessonScript
        from backend.knowterra.schema import GenerationStats

        beat = Beat(action=kind, purpose="讲清当前要点。", source_refs=[self.source])
        script = LessonScript.model_construct(claim=self.script_goal, next_node_id=None, exit_hook='复习适用条件。')
        flags = []
        stats = GenerationStats()
        prompts = []

        def respond(_settings, messages):
            prompts.append(tuple(msg["content"] for msg in messages))
            draft = rejected if rejected is not None and len(prompts) == 1 else accepted
            return json.dumps({**draft.model_dump(), "fact_ids": []})

        with patch.object(lesson_generation, "complete", side_effect=respond):
            result = lesson_generation.generate_page(
                Settings(), self.node, script, beat, None, number=1, sources=[], facts=[],
                snippets={("ppt", 6): "结点按层编号。"}, images={}, neighbors={}, prior=[], review_flags=flags, stats=stats,
            )
        self.assertFalse(result.degraded)
        self.assertFalse(result.placeholder)
        return result, flags, stats, prompts

    def test_legal_hook_without_optional_blocks(self):
        self.assertEqual(self.validate(page("hook", [])), [])

    def test_short_page_retry_does_not_ask_for_more_steps(self):
        for kind in ("hook", "close"):
            valid = page(kind, [text("核对条件"), text("看下一步")])
            invalid = valid.model_copy(update={"introduction": " "})
            result, _, stats, prompts = self.generate(kind, valid, invalid)
            self.assertEqual(stats.page_retries, 1)
            self.assertEqual(result.blocks, valid.blocks)
            self.assertIn(lesson_generation._SHORT_PAGE_RULES[kind], prompts[0][0])
            self.assertIn(lesson_generation._SHORT_PAGE_RULES[kind], prompts[-1][-1])
            self.assertNotIn(lesson_generation._STEP_COUNT_RULE, prompts[-1][-1])

    def test_long_complete_pages_are_kept_including_a_single_long_sentence(self):
        condition = "，".join(f"第{i}格的编号为{i}" for i in range(1, 221)) + "，最后检查有没有跳号。"
        self.assertGreater(len(condition), 1800)
        for kind in ("hook", "formal", "close"):
            with self.subTest(kind=kind):
                claimed = "编号连续的前提是" + condition
                original = page(kind, [text("编号核对", condition)], claimed)
                result, flags, stats, prompts = self.generate(kind, original)
                self.assertEqual((stats.page_retries, len(prompts)), (0, 1))
                self.assertEqual((result.claim, result.blocks[0].text), (claimed, condition))
                self.assertIn("Q25", " ".join(flags))
                self.assertIn("超过建议预算的三倍", " ".join(flags))

    def test_legal_hook_text_block_after_wrong_block_type(self):
        valid = page("hook", [text("试着在格子里定位", "桌上摆着三个盒子，若标记被擦掉，则先根据盒子的位置判断哪一个曾放在第一格。")])
        invalid = page("hook", [{"type": "formula", "title": "表达式", "text": "关系", "latex": "2i"}])
        result, _, stats, prompts = self.generate("hook", valid, invalid)
        self.assertEqual(result.blocks[0].type, "formula")
        self.assertTrue(any("悬念页优先" in flag for flag in result.review_flags))
        self.assertEqual(stats.page_retries, 0)
        self.assertIn(lesson_generation._HOOK_BLOCK_RULE, prompts[0][0])

    def test_legal_demo_with_eight_steps(self):
        steps = {"type": "steps", "title": "沿位置核对", "steps": [
            {"title": f"核对格子 {i}", "text": f"把纸条放入编号 {i} 的格子后留在原位。"} for i in range(1, 9)
        ]}
        prediction = {"type": "prediction", "title": "核对缺位", "question": "左槽为空还能走吗？",
                      "options": ["能", "不能"], "answer_index": 1, "explanation": "没有结点可达。"}
        valid = page("demo", [text("案例输入"), steps, prediction])
        invalid = valid.model_copy(deep=True)
        invalid.blocks[1].steps.append(valid.blocks[1].steps[-1])
        result, _, stats, prompts = self.generate("demo", valid, invalid)
        step_blocks = [block for block in result.blocks if block.type == "steps"]
        self.assertEqual([len(block.steps) for block in step_blocks], [5, 4])
        self.assertEqual(stats.page_retries, 0)
        self.assertIn(lesson_generation._STEP_COUNT_RULE, prompts[0][0])
        self.assertTrue(any("步骤块已拆分" in flag for flag in result.review_flags))

    def test_legal_formal_title_can_describe_a_rule_without_node_name_overlap(self):
        blocks = [{**FORMAL_BLOCKS[0], "title": "递归定义把先根固定成第一件事"}, *FORMAL_BLOCKS[1:]]
        self.assertEqual(self.validate(page("formal", blocks)), [])

    def test_legal_formal_titles_pass_retry_and_rule_has_examples(self):
        valid = page("formal", FORMAL_BLOCKS)
        invalid = page("formal", [{**FORMAL_BLOCKS[0], "title": "是什么"}, *FORMAL_BLOCKS[1:]])
        result, _, stats, prompts = self.generate("formal", valid, invalid)
        self.assertEqual(stats.page_retries, 0)
        self.assertTrue(any("标题为栏目名" in flag for flag in result.review_flags))
        for prompt in (prompts[0][0],):
            self.assertIn("结点编号就是数组下标", prompt)
            self.assertIn("普通二叉树要给缺失位置留空槽", prompt)

    def test_legal_formal_math_and_page_reference_are_flagged_once_without_retry(self):
        valid = page("formal", FORMAL_BLOCKS,
                     introduction=FORMAL_INTRO + "参考课件第 6 页，先核对 i <= n，再取 ⌊i/2⌋。")
        with self.assertLogs("backend.knowterra.lesson_generation", level="WARNING") as log:
            result, flags, stats, prompts = self.generate("formal", valid)
        self.assertEqual(stats.page_retries, 0)
        self.assertEqual(len(prompts), 1)
        self.assertIn("i ≤ n", result.introduction)
        for rule, snippet in [("R5", "数学符号"), ("R6", "课件第 6 页")]:
            self.assertEqual(sum(w.startswith(rule) and snippet in w for w in result.review_flags), 1)
            self.assertEqual(sum(f"：{rule}" in w and snippet in w for w in flags), 1)
            self.assertEqual(sum(f"：{rule}" in w and snippet in w for w in log.output), 1)

    def test_legal_distinct_formulas_can_share_the_same_source(self):
        formulas = [
            {"type": "formula", "title": "左槽下标", "latex": "2i", "text": "使用左槽位置。"},
            {"type": "formula", "title": "右槽下标", "latex": "2i+1", "text": "使用右槽位置。"},
        ]
        self.assertEqual(self.validate(page("formal", [*FORMAL_BLOCKS, *formulas], sources=[self.source])), [])

    def test_legal_close_changes_wording_and_retains_conditions(self):
        self.assertEqual(self.validate(page("close", CLOSE_BLOCKS, "原有槽位决定哪些访问还有效。")), [])

    def test_legal_adjacent_claims_cover_different_learning_actions(self):
        prior = page("hook", [], "只记纸条的出现顺序会丢掉图上的连线。")
        valid = page("formal", FORMAL_BLOCKS, "记录空槽就能保留后续结点原来的位置。")
        self.assertEqual(self.validate(valid, [prior]), [])

    def test_legal_quiz_has_exactly_one_correct_option(self):
        question = LessonQuestion.model_validate({
            "question": "编号 4 的左槽下标是多少？", "options": ["6", "8", "9", "10"],
            "answer_index": 1, "explanation": "左槽下标是结点编号的两倍。", "review_page": "formal-2",
            "feedback": ["没有代入正确编号。", None, "这是右槽下标。", "多算了两个位置。"],
        })
        validate_quiz_verdicts(question, verdicts(False, True, False, False))


class QuizVerdictDiagnosticsTests(unittest.TestCase):
    def test_mismatch_and_multiple_answers_retain_ordered_evidence(self):
        item = LessonQuestion(question="哪个是偶数？", options=["1", "2"], answer_index=1,
                              explanation="2 是偶数。", review_page="formal-2")
        for judgments in (verdicts(True, False), verdicts(True, True)):
            with self.subTest(judgments=judgments), self.assertRaises(QuizVerdictError) as error:
                validate_quiz_verdicts(item, judgments)
            self.assertEqual(error.exception.verdicts, judgments)
        validate_quiz_verdicts(item, verdicts(False, True))
