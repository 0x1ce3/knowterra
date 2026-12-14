"""Executable variants for lessons with an explicit, independently solvable rule.

Never infer the answer from a model verdict. Build each task from given conditions,
check the answer against a separate computation and retain the actual page quote.
"""
from fractions import Fraction
from hashlib import sha256
import re

from .lesson_practice import bind_solution, practice_page_content
from .lesson_quality import validate_quiz_verdicts
from .schema import BinaryTraversalBlock, LessonQuestion


def _exercise(page, quote, skill, stem, rows, solution, explanation):
    # The first row is the worked solution. Independently check it before
    # rotating the choices together with their own reasoning and feedback.
    offset = int(sha256(stem.encode()).hexdigest()[:8], 16) % len(rows)
    rows = rows[offset:] + rows[:offset]
    verdicts = [dict(correct=value == solution, basis=reason) for value, reason in rows]
    question = LessonQuestion(
        question=stem, options=[value for value, _ in rows], answer_index=(-offset) % len(rows),
        feedback=[reason for _, reason in rows], explanation=explanation, review_page=page.id,
    )
    validate_quiz_verdicts(question, verdicts)
    bind_solution(question, practice_page_content(page), quote, skill, verdicts)
    return question


def _walk(root, children, order):
    def visit(node):
        if node is None:
            return []
        left, right = children[node]
        groups = [visit(left), visit(right)]
        groups.insert(order, [node])
        return [key for group in groups for key in group]

    # The second execution uses an explicit stack of expansion/output events.
    result = visit(root)
    pending = [(root, False)]
    emitted = []
    while pending:
        key, output = pending.pop()
        if output:
            emitted.append(key)
        elif key is not None:
            left, right = children[key]
            events = [(key, True), (left, False), (right, False)]
            if order == 1:
                events = [events[1], events[0], events[2]]
            elif order == 2:
                events = [events[1], events[2], events[0]]
            pending.extend(reversed(events))
    if emitted != result or len(result) != len(children):
        raise ValueError("遍历复算不一致")
    return result


def _traversal(page, tree, quote):
    k = ("pre", "in", "post").index(tree.default_order)
    term = ("先序遍历", "中序遍历", "后序遍历")[k]
    rule = ("根、左子树、右子树", "左子树、根、右子树", "左子树、右子树、根")[k]
    order = _walk(tree.root, tree.children, k)
    left, right = tree.children[tree.root]
    timings = ["进入左子树前", "左子树结束、右子树开始前", "两棵子树都结束后"]
    choices = [(timings[j], f"第{j+1}个阶段访问根，属于{'先中后'[j]}序。") for j in range(3)]
    timing = 0 if order[0] == tree.root else 2 if order[-1] == tree.root else 1
    first = _exercise(page, quote, "概念辨析", f"对任意左右子树均非空的结点做{term}，何时输出该结点？",
                      choices[k:] + choices[:k], timings[timing],
                      f"每棵非空子树都按{rule}处理，关键是根的输出时机。")

    def predict(sequence, position, skill, stem, why):
        options = [sequence[position], sequence[position-1], sequence[(position+1) % len(sequence)]]
        return _exercise(page, quote, skill, stem,
                         [(label, f"{label} 在第 {sequence.index(label)+1} 位，题目要找第 {position+1} 位。")
                          for label in options], sequence[position], why + "顺序为 " + " → ".join(sequence) + "。")

    # The stem supplies all edges. The exercise does not depend on opening an image.
    edges = "；".join(f"{node} 的{side}孩子是 {child}" for node in order
                     for side, child in zip("左右", tree.children[node]) if child)
    start = f"以 {tree.root} 为根，{edges}，其余孩子为空。"
    pos = max(1, min(len(order)-2, order.index(right)))
    second = predict(order, pos, "过程预测", start + f"{term}第 {pos+1} 个输出哪个结点？",
                     f"按{rule}递归处理，跳过空位。")
    changed = _walk(tree.root, {**tree.children, tree.root: (right, left)}, k)
    pos = next(i for i in range(len(order)) if changed[i] != order[i])
    third = predict(changed, pos, "条件变化",
                    start + f"仅交换根的两棵子树，子树内部不变。现在{term}第 {pos+1} 位是什么？",
                    f"从根出发先处理的子树由 {left} 换成 {right}，子树内部仍按{rule}处理。")
    roles = {"总单": ("展厅", "库房"), "展厅": (None, "展柜"), "库房": ("冷柜", None),
             "展柜": (None, None), "冷柜": (None, None)}
    sequence = _walk("总单", roles, k)
    transfer = predict(sequence, 2, "情境迁移",
                       f"博物馆按{term}登记工单，每单只有常规和加急两个子单槽，"
                       "加急对应左槽，常规对应右槽。总单派出常规的库房单和加急的展厅单。"
                       "库房只派加急的冷柜单，展厅只派常规的展柜单。没有其他派单。"
                       "每单登记一次，第三个登记的是哪张单？",
                       "派单关系决定父子，加急与常规决定左右，不能按文字出现顺序排。"
                       f"展厅右接展柜，库房左接冷柜，每层按{rule}处理。")
    return [[first, second], [third, transfer]]


def _normalization(page, quote):
    # Integral weights are supplied so this tests normalization and choice
    # of interval, not undocumented integration techniques.
    size = 3 + sha256(quote.encode()).digest()[0] % 5
    total = size**2
    first = _exercise(page, quote, "基础运算",
                      f"波函数 ψ=A f，A 是正实数。已知全空间内 |f|² 的积分为 {total}。归一化后 A 是多少？",
                      [(f"1/{size}", f"系数要先平方，(1/{size})² 乘 {total} 恰为 1。"),
                       (f"1/{total}", "这是系数的平方，还需要取正平方根。"),
                       (str(size), "乘这个数会放大总积分，应该缩小。")],
                      next(s for s in [f"1/{size}", f"1/{total}", str(size)] if Fraction(s)**2 * total == 1),
                      f"对 |ψ|² 积分得到 {total}A²，令它等于 1。已知 A 为正，所以取正根。")
    second = _exercise(page, quote, "错误诊断",
                       "一位同学对实波函数做归一化。他先算全空间内 ψ 的积分，结果为 1，就宣布总概率为 1。"
                       "保持全空间积分，应把被积函数换成什么才能检验这个结论？",
                       [("|ψ|²", "模平方给出概率密度。"), ("|ψ|", "取绝对值消除了符号，但还缺平方。"),
                        ("ψ", "正负值可抵消，振幅积分不能充当总概率。")],
                       "|ψ|²", "归一化检查的是概率密度在全空间的积分。振幅本身的积分等于 1 不能证明这个条件。")
    third = _exercise(page, quote, "条件变化",
                      f"归一化波函数整体乘以 {size}，暂不重新归一化。新的模平方在全空间积分是多少？",
                      [(str(total), "振幅的乘数进入模平方时也要平方。"), ("1", "没有重新归一化，总积分会改变。"),
                       (str(size), "这是振幅的倍数，还没有取模平方。")],
                      str(size * size),
                      f"原总积分为 1。新振幅为原来的 {size} 倍，模平方的积分就变成 {total}。")
    transfer = _exercise(page, quote, "情境迁移",
                         f"探测器的两条通道覆盖全部空间且互不重叠。每条通道上场强振幅恒定，"
                         f"甲的振幅是乙的 {size} 倍，乙的宽度是甲的 {size} 倍。"
                         "命中密度与振幅模平方成正比，两个通道共用一个归一化系数。一次命中落在甲的概率是多少？",
                         [(f"{size}/{size+1}", "甲的密度更大，扣除宽度差异后权重仍大于乙。"),
                          ("1/2", "直接用振幅乘宽度才会抵消，密度用的是模平方。"),
                          (f"{total}/{total+1}", "这是只比密度的结果，遗漏了两条通道的宽度差。")],
                         str(Fraction(total, total + size)),
                         f"把通道映射到积分区间，把振幅模平方映射到密度。以乙的振幅和甲的宽度为单位，"
                         f"两区间的权重分别为 {total} 和 {size}。归一化后甲占 {size}/{size+1}。")
    return [[first, second], [third, transfer]]


def _fresh_walk(pages, goal):
    """A fully specified new input when the lesson teaches a rule without a keyed diagram."""
    orders = [("先序遍历", "pre", "根左右"), ("中序遍历", "in", "左根右"), ("后序遍历", "post", "左右根")]
    selected = [x for x in orders if x[0] in goal]
    if len(selected) != 1 or any(x in goal for x in ("非递归", "重建", "表达式", "还原")):
        return None
    if any(isinstance(b, BinaryTraversalBlock) for p in pages for b in p.blocks):
        return None  # Never bypass a failed label/slot check.
    term, order, steps = selected[0]
    parts = {"根": r"(?:访问|输出)?根(?:结点|节点)?", "左": r"(?:遍历)?左子树", "右": r"(?:遍历)?右子树"}
    rule = r"\s*(?:、|，|,|→|->)\s*".join(parts[ch] for ch in steps)
    for page in pages:
        if page.kind != "formal" or not page.sources or page.placeholder or page.degraded:
            continue
        body = practice_page_content(page)
        match = re.search(r"(?:^|[。！？\s])(" + term + r"(?:固定|的顺序|的次序)?(?:为|是|：|:)\s*" +
                          rule + r")(?=[。；，\s]|$)", body)
        if match:
            tree = BinaryTraversalBlock(type="binary-traversal", title="练习输入", mode="orders",
                    root="K", default_order=order, children={
                        "K": ("M", "D"), "M": (None, "W"), "W": (None, None),
                        "D": ("J", None), "J": (None, None)})
            return _traversal(page, tree, match[1])
    return None


def executable_groups(pages, goal):
    """Only use rules with direct supporting text. Otherwise keep model assembly."""
    for page in pages:
        if not page.sources or page.placeholder or page.degraded or page.kind not in {"formal", "demo"}:
            continue
        body = practice_page_content(page)
        for block in page.blocks:
            if not isinstance(block, BinaryTraversalBlock) or block.mode != "orders":
                continue
            term = {"pre": "先序遍历", "in": "中序遍历", "post": "后序遍历"}[block.default_order]
            if (term not in goal or not all(block.children[block.root])
                    or len(block.children) > 10 or any(not re.fullmatch(r"[\w-]{1,6}", key) for key in block.children)):
                continue
            if block.labels:
                # Annotations may be the visit numbers shown alongside the
                # node names. Never substitute a value label for a node ID.
                order = _walk(block.root, block.children, ("pre", "in", "post").index(block.default_order))
                if (block.labels != {key: str(i) for i, key in enumerate(order, 1)}
                        or not re.search("编号|圈号|访问次序|访问顺序", body)):
                    continue
            for match in re.finditer(term, body):
                excerpt = body[max(0, match.start()-20):match.end()+128].strip()
                if all(c in excerpt for c in "根左右"):
                    return _traversal(page, block, excerpt)
            # A split demo may show only the input and its computed order.
            # The task supplies the edges. Bind its rule to the actual formal
            # paragraph, not to the demo caption.
            for other in pages:
                if other.kind != "formal" or not other.sources or other.placeholder or other.degraded:
                    continue
                rule = practice_page_content(other)
                for hit in re.finditer(term, rule):
                    example = rule[hit.start():hit.start()+125].strip()
                    if all(c in example for c in "根左右"):
                        return _traversal(other, block, example)
        if ("归一化" in goal or "概率" in goal and "积分" in goal) and (
                "波函数" in body and ("波函数" in goal or "ψ" in goal.lower())):
            for match in re.finditer("归一化", body):
                excerpt = body[max(0, match.start()-65):match.end()+90]
                if (re.search(r"模平方|[|∣]²|[|∣]\^\{?2", excerpt) and "积分" in excerpt
                        and re.search(r"全空间|全区间|总概率|整个空间", excerpt)
                        and re.search(r"为\s*1|等于\s*1|=\s*1", excerpt)):
                    return _normalization(page, excerpt.strip())
    return _fresh_walk(pages, goal)
