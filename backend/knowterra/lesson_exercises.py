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


def _complete_tree(page, quote):
    # Use zero-based level-order positions. Check the prefix invariant by
    # scanning for a gap and, separately, comparing the occupied set.
    def complete(slots):
        gap = False
        for slot in slots:
            if not slot:
                gap = True
            elif gap:
                return False
        return True

    def classify(rows):
        result = []
        for label, slots, reason in rows:
            occupied = {i for i, slot in enumerate(slots) if slot}
            if complete(slots) != (occupied == set(range(len(occupied)))):
                raise ValueError("层序位置复算不一致")
            if complete(slots):
                result.append(label)
        if len(result) != 1:
            raise ValueError("连续位置没有唯一解")
        return [(label, reason) for label, _, reason in rows], result[0]

    size = 1 + sha256(quote.encode()).digest()[0] % 3
    width = 4
    prefix = [1] * size + [0] * (width - size)
    misplaced = prefix.copy()
    misplaced[size-1:size+1] = [0, 1]
    rows = [
        ("".join(map(str, row)), row, why) for row, why in [
            (prefix, "先出现全部结点，随后才是全部空位。"),
            (misplaced, "空位后又有结点，说明在层内跳了格。"),
            ([0, 1, 0, 1], "最左侧已经空着，后面的结点不能越过它。"),
        ]
    ]
    options, solution = classify(rows)
    a = _exercise(page, quote, "概念辨析", "一棵二叉树的前两层全满。第三层也是最后一层，"
                  "按从左到右用 1 表示有结点、0 表示空位。哪种排列构成完全二叉树？",
                  options, solution, "前两层已满，最后一层的所有 1 必须连成紧贴左端的一段。")
    b = _exercise(page, quote, "错误诊断", "一个根只有左孩子，左孩子又只有左孩子。有人认为各层都靠左，所以它是完全二叉树。"
                  "从上到下，最先违反要求的是哪层？根算第一层。",
                  [("第二层", "第二层不是最后一层，却少了右孩子。"), ("第一层", "根占满了唯一的位置。"),
                   ("第三层", "最后一层可以不满，这一层的结点已在最左端。")],
                  ("第一层", "第二层")[next(i for i in range(2) if 1 < 2**i)],
                  "第三层还有结点，第二层就必须全满。只检查每层靠左会漏掉这个条件。")
    count = 3 + size
    c = _exercise(page, quote, "条件变化", f"一棵完全二叉树有 {count} 个结点。根的层序位置为 1，按每层从左到右连续编号。"
                  "只删掉一个叶子，保留其他结点的位置。要保持完全，删哪个位置？",
                  [(str(count), "最后一个位置删除后，剩余位置仍然连续。"),
                   (str(count-1), "倒数第二个位置会在最后一个结点前留下空缺。"),
                   ("2", "第二个位置还有孩子，不是叶子。")],
                  str(next(i for i in range(1, count+1) if complete([j != i for j in range(1, count+1)]))),
                  f"删除位置 {count}，保留从 1 到 {count-1} 的连续前缀。")
    options, solution = classify([
        ("只增加乙组的加急席", [1, 1, 1, 1, 1, 0, 0], "乙的加急席在已有人值守的常规席右边，恰好连续。"),
        ("只增加甲组的常规席", [1, 1, 1, 1, 0, 1, 0], "会在乙组的加急席处留下空位。"),
        ("只增加甲组的加急席", [1, 1, 1, 1, 0, 0, 1], "越过了整个乙组。"),
    ])
    # One root, two groups, then the four seats in group order.
    d = _exercise(page, quote, "情境迁移", "展会把排班组织成完全二叉树。总台在根，下层从左到右为乙组、甲组，均已到岗。"
                  "每组下一层有左侧常规席和右侧加急席。现在只有乙组常规席有人。"
                  "增派一人，不调动现有人手，怎样保持要求？",
                  options, solution, "先按组的位置排序，再区分组内左右。乙组常规席之后紧接乙组加急席，之后才轮到甲组。")
    return [[a, b], [c, d]]


def _interval_area(page, quote):
    width = 3 + sha256(quote.encode()).digest()[0] % 5
    mass = Fraction(width, 10)
    def decimal(x):
        return str(float(x))

    first = _exercise(page, quote, "基础运算", f"在长度为 {width} cm 的区间内，概率密度处处为 0.1 cm⁻¹。落入该区间的概率是多少？",
                      [(decimal(mass), "区间下是矩形，面积等于宽度乘密度。"),
                       ("0.1", "这里只取了密度，漏乘宽度。"), (str(width), "这是区间的长度，并且大于 1。")],
                      decimal(sum(Fraction(1, 10) for _ in range(width))),
                      f"每厘米贡献 0.1，合计 {width} 份，概率为 {decimal(mass)}。")
    second = _exercise(page, quote, "错误诊断", "学生只读出了某个区间内的概率密度最大值，想直接用它当成区间概率。"
                       "密度在区间内连续但不恒定，真正需要的是哪一个量？",
                       [("密度曲线下的面积", "面积累计了各小段的贡献。"), ("峰值乘区间长度", "把整段都当成峰值会高估。"),
                        ("区间中点的密度", "中点只是一个位置，也没有乘上长度。")],
                       "密度曲线下的面积", "峰值只描述局部。将区间切成小段，把密度乘以段长再累加，取极限才是所求概率。")
    third = _exercise(page, quote, "条件变化", "甲区间的密度恒为 0.2 cm⁻¹，宽 1 cm。乙区间的密度只有甲的一半，"
                      "但宽度为甲的三倍。乙的概率是甲的几倍？",
                      [("1.5", "密度减半、宽度变为三倍，面积变为 1.5 倍。"), ("0.5", "只比较了密度。"),
                       ("3", "只比较了区间宽度。")], decimal(Fraction(3, 10)/Fraction(2, 10)),
                      "甲和乙的曲线下面积分别为 0.2 和 0.3，取乙与甲的比值。")
    last = _exercise(page, quote, "情境迁移", "果园传送带随机落下一颗果实。按落点位置统计，"
                     "左段每米落点的概率密度恒为 0.3，长 1 米，右段恒为 0.2，长 2 米，其他位置也可能落果。"
                     "只能完整覆盖其中一段，接果箱放在哪段能接住更多果实（按长期平均）？",
                     [("右段", "右段每米较低，但两米合计的命中概率更大。"),
                      ("左段", "只选最高密度，忽略了可覆盖的长度。"), ("两段相同", "宽度增加和密度降低的效果没有抵消。")],
                     "右段" if 2*Fraction(2, 10) > Fraction(3, 10) else "左段",
                     "将接果范围视为积分区间，接住果实对应落点进入该区间。左右命中概率分别为 0.3、0.4，应选右段。")
    return [[first, second], [third, last]]


def _buffer_order(page, quote):
    """Solve interleaved insert/remove operations against arrival timestamps."""
    items = ("甲", "乙", "丙", "丁")
    pivot = sha256(quote.encode()).digest()[0] % len(items)
    a, b, c, d = items[pivot:] + items[:pivot]

    def simulate(actions, fifo):
        pending, arrivals, output = [], {}, []
        for time, item in enumerate(actions):
            if item:
                pending.append(item)
                arrivals[item] = time
            else:
                chosen = pending.pop(0 if fifo else -1)
                if chosen != (min if fifo else max)(arrivals, key=arrivals.get):
                    raise ValueError("取出顺序与到达时刻不符")
                del arrivals[chosen]
                output.append(chosen)
        return output

    first = _exercise(page, quote, "过程预测",
                      f"队列起初为空，依次存入 {a}、{b}，取出一个，再存入 {c}。第二次取出的是谁？",
                      [(b, f"第一次取走 {a}，{b} 已在等候。"), (a, "第一次已经取走它。"),
                       (c, f"新存入的 {c} 排在 {b} 后面。")],
                      simulate([a, b, None, c, None], True)[1],
                      f"先到先取。移走 {a} 后，队列由 {b} 变成 {b}、{c}，队首先出。")
    second = _exercise(page, quote, "错误诊断",
                       f"堆栈起初为空，依次存入 {a}、{b}、{c}。学生说接下来会先取出 {a}，"
                       "他把堆栈误当成了哪种取出规则？",
                       [("最早存入的先取", "他按到达先后取出，套用了队列的规则。"),
                        ("最后存入的先取", f"按这条规则会得到 {c}。"),
                        ("第二个存入的先取", f"第二个存入的是 {b}。")],
                       "最早存入的先取" if simulate([a, b, c, None], True)[0] == a else "",
                       f"堆栈最后存入的先取，栈顶是 {c}。学生却从最早的 {a} 开始。")
    third = _exercise(page, quote, "条件变化",
                      f"原计划用队列，现在改用空堆栈。依次存入 {a}、{b}，取一次，再依次存入 {c}、{d}，"
                      "接下来连续取两次，后一次得到谁？",
                      [(c, f"先取走 {d}，下面紧接着是 {c}。"), (a, f"{a} 还在最底下。"),
                       (d, f"{d} 是新一轮第一次取出的。")],
                      simulate([a, b, None, c, d, None, None], False)[-1],
                      f"第一次取走 {b}。再存两项后，从栈顶往下是 {d}、{c}、{a}。")
    last = _exercise(page, quote, "情境迁移",
                     "装订机只有一个进出纸口，新样张总压在旧样张上面，取纸器只能吸最上面一张。"
                     "设计师先送入封面，再送入插图，抽走一张校色，随后送入目录。"
                     "连抽两张，第二张是哪一张？",
                     [("封面", "校色抽走插图，目录取走后只剩封面。"),
                      ("插图", "插图已被抽走校色。"), ("目录", "目录最后放进，所以先被吸走。")],
                     simulate(["封面", "插图", None, "目录", None, None], False)[-1],
                     "把唯一纸口看成栈顶，送样和校色分别对应压入和弹出。校色后只剩封面，"
                     "新送的目录压在上面，连抽时先取目录，后取封面。")
    return [[first, second], [third, last]]


def _fresh_walk(pages, goal):
    """A fully specified new input when the lesson teaches a rule without a keyed diagram."""
    orders = [("先序遍历", "pre", "根左右"), ("中序遍历", "in", "左根右"), ("后序遍历", "post", "左右根")]
    selected = [x for x in orders if x[0] in goal]
    if len(selected) != 1 or any(x in goal for x in ("非递归", "重建", "表达式", "还原")):
        return None
    if any(isinstance(b, BinaryTraversalBlock) for p in pages for b in p.blocks):
        return None  # Never bypass a failed label/slot check.
    term, order, steps = selected[0]
    parts = {"根": r"(?:访问|输出)?(?:当前)?根(?:结点|节点)?", "左": r"(?:再)?(?:递归|遍历)?左子树", "右": r"(?:遍历)?右子树"}
    rule = r"\s*(?:、|，|,|→|->)\s*".join(parts[ch] for ch in steps)
    for page in pages:
        if page.kind != "formal" or not page.sources or page.placeholder or page.degraded:
            continue
        body = practice_page_content(page)
        match = re.search(r"(?:^|[。！？\s])(" + term + r"(?:(?:固定|的顺序|的次序)?(?:为|是|：|:)|先)\s*" +
                          rule + r")(?=[。；，\s]|$)", body)
        if match:
            tree = BinaryTraversalBlock(type="binary-traversal", title="练习输入", mode="orders",
                    root="K", default_order=order, children={
                        "K": ("M", "D"), "M": (None, "W"), "W": (None, None),
                        "D": ("J", None), "J": (None, None)})
            return _traversal(page, tree, match[1])
    return None


def _bottom_first_definition(sentence: str) -> str | None:
    # Require the entire affirmative definition, including both conditions.
    match = re.fullmatch(
        r"(?:(?:上一[拍页节](?:我们)?(?:看到|讲过)|由此可见|因此|可见)[，：])?"
        r"((?:最后一层|底层)(?:的)?(?:结点|节点)?(?:靠左连续|从左到右连续)[、，且]"
        r"(?:上层|上面各层|其余各层)(?:都|必须)?(?:全满|填满)的(?:二叉)?树(?:才是|就是|是)完全二叉树)",
        sentence,
    )
    return match[1] if match else None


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
                        or not re.search("编号|圈号|访问次序|访问顺序|访问序号|序号即输出次序", body)):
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
        if "队列" in goal and "栈" in goal:
            # Both orders must occur in the same affirmative statement.
            match = re.search(r"(?:^|[。；：\s])((?:队列(?:先进先出|先存先取)[，、,](?:堆)?栈(?:后进先出|后存先取)"
                              r"|(?:堆)?栈(?:后进先出|后存先取)[，、,]队列(?:先进先出|先存先取)))(?=[，,。；\s]|$)", body)
            if match:
                return _buffer_order(page, match[1])
        if page.kind == "formal":
            # Require a contiguous rule from this page, never just a topic name.
            for sentence in re.split(r"[。！？\n]", body):
                quote = sentence.strip()
                if not 8 <= len(quote) <= 160 or re.search("错误|误以为|并非|有人说|误区|不能认为", quote):
                    continue
                if ("完全二叉树" in goal and (definition := _bottom_first_definition(quote))
                        and not re.search(re.escape(definition) + r"\s*[?？]", body)):
                    return _complete_tree(page, definition)
                if ("完全二叉树" in goal and "完全二叉树" in quote
                        and re.search(r"除(?:了)?(?:可能的)?(?:最后一层|底层|(?:第|高度)?\s*d\s*[-−]\s*1\s*层)外.{0,9}(?:全满|填满)", quote)
                        and re.search(r"(?:最后一层|底层).{0,10}(?:全部靠左|靠左连续|左对齐|从左到右连续)", quote)):
                    return _complete_tree(page, quote)
                if (("区间" in goal or "概率密度" in goal) and "概率" in quote
                        and ("概率密度" in quote or re.search(r"[|∣]²|[|∣]\^\{?2", quote))
                        and "区间" in quote and "面积" in quote
                        and not re.search("不[是等].{0,10}面积|面积无关|不是曲线|无需积分|并非面积", quote)):
                    return _interval_area(page, quote)
    return _fresh_walk(pages, goal)
