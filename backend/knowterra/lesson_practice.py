"""Practice planning, blind review and per-attempt remediation."""

import re
import unicodedata
from typing import get_args

from .lesson_derivations import ambiguous_scaling, application_error, derivation_error, topology_error
from .lesson_checks import arithmetic, equation_answers, ratios
from .lesson_consistency import quiz_error
from .lesson_reading import _defined
from .schema import BinaryTraversalBlock, LessonQuestion, PracticeSkill


SKILLS = get_args(PracticeSkill)
_NUMBERS = re.compile(r"\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万]+(?=个|位|层|轮|段|次|秒|米|页|字节|号|格|倍|箱|辆|[，。？！、：,.?!:]|$)")
_FOCUS = {
    "概念辨析": "先说清对象的定义，再判断它是否满足题目条件。",
    "基础运算": "先列出给定量，代入后再核对单位或编号起点。",
    "过程预测": "把这一步之前和之后的状态分开写，只执行题目要求的操作。",
    "错误诊断": "从第一步开始核对条件，找出第一次偏离规则的位置。",
    "条件变化": "标出改变的条件，检查原来的规则是否仍适用。",
    "情境迁移": "先把新场景中的对象逐一对应到原规则，再应用同一条件。",
}


def practice_page_content(page):
    parts = [page.introduction]
    if page.claim and page.claim not in page.introduction:
        parts.append(page.claim)
    for block in page.blocks:
        if block.type == "prediction":
            continue
        parts.extend((block.title, getattr(block, "text", ""), getattr(block, "latex", "")))
        parts.extend(item.text for item in getattr(block, "steps", []))
        parts.extend(item.text for item in getattr(block, "items", []))
    if page.code:
        parts.extend(item.detail for item in page.code.notes)
    return " ".join(filter(None, parts))


def plan_skills(pages):
    blocks = [b for p in pages for b in p.blocks]
    operations = any(b.type in {"formula", "steps", "binary-traversal", "lab"} for b in blocks)
    numeric = any(b.type == "formula" for b in blocks) or any(
        re.search(r"\d\s*[×÷+=*/-]\s*\d|计算|代入|求值", practice_page_content(p)) for p in pages)
    return [
        ["基础运算" if numeric else "概念辨析", "过程预测" if operations else "错误诊断"],
        ["错误诊断" if operations and any(p.kind == "counter" for p in pages) else "条件变化", "情境迁移"],
    ]


def explicit_preorder(question):
    """Solve only a complete, unambiguous binary tree and a positive visit ordinal."""
    text = re.sub(r"\s+", "", question.question)
    if not re.search(r"(?:其余|其他)(?:孩子|孩子位置)?(?:均|都)?为空[。；]", text):
        return None
    spec, task = re.split(r"(?:其余|其他)(?:孩子|孩子位置)?(?:均|都)?为空[。；]", text, maxsplit=1)
    order = re.fullmatch(r"按先序遍历(?:规则)?(?:（根→左子树→右子树，空子树跳过）)?[，,]第(\d{1,3})个被访问的(?:目录名|结点|节点|结点名|节点名)是(?:什么|哪个)[？?]", task)
    if not order:
        return None
    name = r"[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,30}"
    statements = spec.rstrip("；。").split("；")
    start = re.fullmatch(rf"(?:在一棵(?:目录|二叉)树中，)?({name})(?:是|为)根[结节]点", statements[0])
    if not start:
        return None
    root = start[1]
    children = {}
    for statement in statements[1:]:
        edge = re.fullmatch(rf"({name})的([左右])孩子[是为]({name})(?:[、，]([左右])孩子[是为]({name}))?", statement)
        if not edge:
            return None
        sides = children.setdefault(edge[1], {})
        for side, label in [(edge[2], edge[3]), (edge[4], edge[5])]:
            if side:
                if side in sides:
                    return None
                sides[side] = label
    stack, visited = [root], []
    while stack:
        label = stack.pop()
        if label in visited or len(visited) >= 60:
            return None
        visited.append(label)
        sides = children.get(label, {})
        stack.extend(sides[key] for key in ("右", "左") if key in sides)
    k = int(order[1])
    if set(children) - set(visited) or not 1 <= k <= len(visited):
        return None
    result = visited[k - 1]
    if result not in question.options or not set(question.options) <= set(visited):
        return None
    return [{"correct": label == result,
             "basis": f"先根、再左、后右。{label} 是第 {visited.index(label) + 1} 个访问的结点，题求第 {k} 个。"}
            for label in question.options]


def validate_solution(question, audit, body):
    """A solver sees a single teaching page and the options, never the proposed key."""
    if audit.get("in_scope") is not True or audit.get("skill") not in SKILLS:
        raise ValueError("核题未能确认本页足以解题或考查能力不明。")
    bind_solution(question, body, audit.get("evidence"), audit["skill"], audit["verdicts"])


def bind_solution(question, body, quote, skill, verdicts):
    """Attach a verified solution regardless of whether a model or an algorithm solved it."""
    if not isinstance(quote, str) or not 4 <= len(quote.strip()) <= 160 or quote.strip() not in body:
        raise ValueError("核题证据必须逐字来自回看页正文。")
    hints = [re.sub(r"[\W_]+", "", text or "") for text in question.feedback]
    if len(set(hints)) != len(question.options) or not all(hints):
        raise ValueError("逐项反馈重复或空泛，请分别指出误区和推理。")
    if error := application_error(question.question, question.explanation):
        raise ValueError(error)
    if ambiguous_scaling(question.question, [question.explanation, *question.feedback]):
        raise ValueError("不能用含混的平方缩放解释倍数。区分函数乘常数和函数本身平方，只解释题设中实际出现的变换。")
    roots = equation_answers(question.question, question.options)
    if roots is not None and roots != [question.answer_index]:
        raise ValueError("逐项代入原方程后，满足条件的选项不唯一或与答案不符。")
    basis = [row["basis"] for row in verdicts]
    if issue := quiz_error(question, basis, body=body):
        raise ValueError(issue)
    for text in (question.question, *question.options, question.explanation, *question.feedback, *basis):
        if any(set(names) & {"前者", "后者"} for names, _, _ in ratios(text)) or (
                re.search(r"(?:前者|后者).{0,16}倍", text) and not list(ratios(text))):
            raise ValueError("比较对象不明，请写出两个量的名称和方向。")
    for text in (question.explanation, question.feedback[question.answer_index], basis[question.answer_index]):
        if reason := derivation_error(text) or topology_error(question.question, text):
            raise ValueError(reason)
        if arithmetic(text):
            raise ValueError("正确项的解析或核题依据复算不符。")
    for text in (question.options[question.answer_index], question.explanation):
        for pair, value, _ in ratios(text):
            if any(names == pair and verified != value for names, verified, _ in ratios(quote)):
                raise ValueError("正确项或解析中的倍数与引用的原句冲突。")
    question.skill = skill
    question.evidence = quote.strip()
    question.option_basis = basis


def validate_stems(stems):
    seen = set()
    for text in stems:
        if not isinstance(text, str):
            continue
        stem = unicodedata.normalize("NFKC", text).casefold()
        stem = _NUMBERS.sub("#", stem)
        stem = re.sub(r"请问|请计算|请写出|请给出|请判断", "", stem)
        stem = re.sub(r"(?:应当|应该|应)?(?:等于|是|为)?(?:多少|几)(?:呢)?(?=[？?。]|$)", "多少", stem)
        signature = re.sub(r"[\s，。？！、：,.?!:]+", "", stem)
        if signature in seen:
            raise ValueError("题干重复或仅换数字，请改为判断错因、改变条件或迁移到新场景。")
        seen.add(signature)


def validate_mix(groups):
    validate_stems(q.question for group in groups for q in group)
    if len(groups) > 1:
        skills = {q.skill for group in groups for q in group}
        if any(len({q.skill for q in group}) < 2 for group in groups) or len(skills) < 3:
            raise ValueError("每组需两种能力，两组共至少三种能力。")
        if "情境迁移" not in skills:
            raise ValueError("缺少把同一原理用于陌生场景的迁移题。")


def trace_question(pages):
    """Derive a checkpoint from the same ordered child slots used by the lesson lab."""
    for page in pages:
        for tree in page.blocks:
            if not isinstance(tree, BinaryTraversalBlock) or tree.labels:
                continue
            if any(not re.fullmatch(r"[\w-]{1,8}", name) for name in tree.children):
                continue
            if tree.mode == "stack" and tree.default_order == "in":
                node = tree.root
                stack = [node]
                while tree.children[node][0]:
                    node = tree.children[node][0]
                    stack.append(node)
                if len(stack) < 2:
                    continue
                return LessonQuestion(
                    skill="过程预测", review_page=page.id, evidence=tree.title,
                    question=f"非递归中序遍历第一次向左走到空指针，栈底到栈顶为 {'、'.join(stack)}。"
                             "刚执行弹栈赋值，还没执行打印。当前指针和输出分别是什么？",
                    options=[f"{node}，已输出 {node}", f"{node}，输出为空", f"{stack[-2]}，输出为空"],
                    answer_index=1, explanation=f"弹出的 {node} 赋给当前指针。打印在下一步，输出仍为空。",
                    feedback=["把出栈和打印合并成了一次操作。", "赋值只移动指针，还没有访问输出。",
                              f"{stack[-2]} 是新的栈顶，当前指针接收的是原来的栈顶。"])
            if tree.mode == "queue":
                queue = [tree.root]
                while queue:
                    current = queue.pop(0)
                    pair = tree.children[current]
                    children = [child for child in pair if child]
                    if queue and len(children) == 2 and len(queue) <= 4:
                        before = "、".join(queue)
                        left, right = children
                        return LessonQuestion(
                            skill="过程预测", review_page=page.id, evidence=tree.title,
                            question=f"层序遍历刚打印 {current}，此时队首到队尾为 {before}。"
                                     f"左孩子 {left}、右孩子 {right} 依次入队后，下一次出队前的队列是什么？",
                            options=[f"{before}、{right}、{left}", f"{left}、{right}、{before}", f"{before}、{left}、{right}"],
                            answer_index=2, explanation=f"原先的 {before} 仍排在前面。先追加 {left}，再追加 {right}。",
                            feedback=["左右孩子入队顺序颠倒。", "新发现的孩子应排在队尾，不应插到队首。",
                                      "保留已有顺序，再从左到右追加。"])
                    queue.extend(children)
    return None


def feedback_for(lesson, questions, options, visited, prerequisites):
    """Create private attempt snapshots only. No writes to the shared lesson."""
    pages = {page.id: page for page in lesson.pages}
    results = []
    for question, choice in zip(questions, options, strict=True):
        correct = choice == question.answer_index
        page = pages[question.review_page]
        hint = question.feedback[choice] if question.feedback else None
        result = dict(selected_option=choice, correct=correct, answer_index=question.answer_index,
                      explanation=question.explanation, review_page=page.id, hint=hint)
        body = practice_page_content(page)
        if question.evidence and question.evidence in body:
            result["evidence"] = question.evidence
        if len(question.option_basis) == len(question.options):
            result["basis"] = question.option_basis[choice]
        if not correct:
            foundation = next((node for node in prerequisites if node.title in body + question.question or
                               any(term in node.title and term in body + question.question
                                   for term in lesson.reading_prerequisites)), None)
            definition = next((line for term in lesson.reading_prerequisites if term in body + question.question
                               for p in lesson.pages if not p.placeholder and p.id not in visited
                               for line in re.split(r"[。；\n]", practice_page_content(p))
                               if 4 <= len(line) <= 160 and _defined(term, line)), None)
            if definition and definition not in result.get("evidence", ""):
                result["supplement"] = f"先补一个定义。{definition}。"
            elif foundation:
                result["supplement"] = f"先回顾「{foundation.title}」。{foundation.summary}"
                result["prerequisite"] = foundation.id
            elif page.id not in visited:
                detail = next((sentence for sentence in re.split(r"[。；\n]", page.introduction)
                               if 6 <= len(sentence) <= 140 and sentence not in result.get("evidence", "")
                               and sentence not in question.explanation), "")
                result["supplement"] = f"先看「{page.title}」。" + (detail + "。" if detail else _FOCUS.get(question.skill, ""))
            else:
                cause = result.get("basis")
                if not cause or cause in (hint, question.explanation, result.get("evidence")):
                    cause = _FOCUS.get(question.skill, page.claim or page.introduction[:180])
                result["supplement"] = f"你选了「{question.options[choice]}」。{cause}"
        results.append(result)
    return results
