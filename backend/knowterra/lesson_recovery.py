"""Deterministic recovery for scripted pages that exhausted their model attempts."""

import re
import unicodedata
from collections import defaultdict
from copy import deepcopy
from collections.abc import Callable, Iterable
from threading import Lock
from pydantic import TypeAdapter
from .schema import Block, GenerationStats, Lesson, LessonImage, LessonPage, LessonPageKind, LessonStatus, Node, SourceRef, TextBlock, continuation_page_id

PAGE_STAGES = {
    "hook": "why", "intuition": "what", "formal": "what", "demo": "interact",
    "counter": "warning", "transfer": "warning", "close": "warning",
}
_PENDING = "生成未完成"
_STATS_LOCK = Lock()


def record_block(stats: GenerationStats, stage: str, reason: str) -> None:
    key = f"{stage}：{reason}"
    with _STATS_LOCK:
        stats.blocked_reasons[key] = stats.blocked_reasons.get(key, 0) + 1


def record_assembly_retry(stats: GenerationStats) -> None:
    with _STATS_LOCK:
        stats.assembly_retries += 1


def page_block_reason(error: Exception) -> str:
    message = str(error)
    groups = (
        ("公式指纹", "公式指纹重复"), ("claim", "页面判断不合规"), ("块标题", "块标题重复"),
        ("形式页", "形式页三要素或块数"), ("收束页", "收束结构"), ("预测关卡", "缺少演示互动"),
        ("单步跟做", "缺少演示步骤"), ("出处", "课件出处"), ("代码", "代码出处"),
        ("事实", "事实覆盖"), ("超过建议预算", "页面超预算"), ("引言", "演示页引言格式"),
    )
    return next((label for token, label in groups if token in message), "讲解页结构")


def _clean_excerpt(value: str) -> str:
    value = value.translate(str.maketrans({"\uf070": "", "\uf0eb": "⌊", "\uf0fb": "⌋", "\ufffd": ""}))
    lines = []
    for line in value.splitlines():
        line = "".join(char for char in line if unicodedata.category(char) != "Co").strip()
        line = re.sub(r"^[■□◆●•]+\s*|^是(?=非根结点[（(])", "", line)
        if line:
            lines.append(line)
    return "\n".join(lines)


def _fact_blocks(summary: str, excerpts: Iterable[str]) -> list[dict]:
    groups = defaultdict(list)
    labels = ("概念与存储规则", "计算关系与成立条件", "例子与图中对应关系", "代码与执行步骤")
    groups[labels[0]].append(summary.strip())
    for excerpt in dict.fromkeys(_clean_excerpt(raw) for raw in excerpts):
        if not excerpt:
            continue
        if re.search(r"\b(?:typedef|struct|return)\b|[{};]\s*(?://|$)", excerpt) and not re.search(r"[\u4e00-\u9fff]", excerpt):
            label = labels[3]
        elif re.search(r"图中|例如|举例|示例|^结点\s+[A-Z]", excerpt):
            label = labels[2]
        elif re.search(r"父子关系|父结点|左右孩子|(?:左|右)孩子|若|条件|≤|>=|<=", excerpt):
            label = labels[1]
        else:
            label = labels[0]
        if excerpt not in groups[label]:
            groups[label].append(excerpt)
    blocks = []
    for label in labels:
        body = "\n".join(groups[label])
        if not body:
            continue
        blocks.append(dict(type="text", title=label, text=body))
    return blocks


def grounded_opening(node: Node, refs: list[SourceRef], excerpts: Iterable[str]) -> dict:
    lines = [line.strip() for excerpt in excerpts for line in excerpt.splitlines() if line.strip()]
    if node.id == "traversal-leaves" and any("左右子树" in line and "同时为空" in line for line in lines):
        return dict(type="prediction", title="先判断一个结点",
                    question="结点 B 没有左孩子，右孩子是 C。只打印叶结点时，B 会被打印吗？",
                    options=["会", "不会"], answer_index=1, explanation="B 还有右孩子 C，左右子树没有同时为空。")
    if lines and refs:
        excerpt = lines[0][:46]
        return dict(type="prediction", title="先核对一个课件条件",
                    question=f"核对课件出处（含第 {refs[0].page} 页），哪项是本节可核对的摘录？",
                    options=[excerpt, "没有可核对的摘录"], answer_index=0,
                    explanation="第一项可在提供的课件摘录中直接核对。")
    return dict(type="prediction", title="检查课件出处",
                question="这节课未读取到可核对的原句或图示。现在能确认课件给出的结论吗？",
                options=["能", "不能"], answer_index=1, explanation="需要先打开可核对的课件出处。")


def validate_recovery_page(page: LessonPage, prior: Iterable[LessonPage] = ()) -> None:
    if not page.placeholder or not page.degraded or not page.review_flags:
        raise ValueError("降级页必须明确标记。")
    if page.kind == "hook":
        if not any(block.type == "prediction" and len(block.options) >= 2 for block in page.blocks):
            raise ValueError("降级开场必须有可作答的问题和至少两个选项。")
    elif not page.blocks:
        raise ValueError("降级讲解页必须保留可阅读内容。")
    if page.kind == "formal" and (len(page.blocks) > 4 or any(re.fullmatch(r"核对材料\s*\d+", block.title) for block in page.blocks)):
        if "降级形式页建议按含义归组，不超过四块。" not in page.review_flags:
            page.review_flags.append("降级形式页建议按含义归组，不超过四块。")
    if page.kind == "close":
        conclusion = next((block.text for block in page.blocks
                           if block.type == "text" and block.title == "这一节的结论"), "")
        if (len(conclusion) < 60 or not conclusion.startswith("结论")) and "降级收束宜给出明确结论。" not in page.review_flags:
            page.review_flags.append("降级收束宜给出明确结论。")
        ending = re.sub(r"\W+", "", conclusion.removeprefix("结论").strip("：:"))
        intro = re.sub(r"\W+", "", page.introduction)
        for earlier in prior:
            if earlier.kind != "hook":
                continue
            opening = re.sub(r"\W+", "", earlier.introduction)
            if opening and (opening in ending or intro == opening):
                if "降级收束复用了开场。" not in page.review_flags:
                    page.review_flags.append("降级收束复用了开场。")
                break


def placeholder_page(
    kind: LessonPageKind, number: int, refs: list[SourceRef], reason: str, node: Node,
    excerpts: Iterable[str] = (), *, from_facts: bool = False, goal: str = "",
) -> LessonPage:
    labels = {"hook": "从一个具体卡点开始", "intuition": "理解课件中的直观关系", "formal": "核对规则、条件与例子",
              "demo": "对照原课件走一遍", "counter": "检查哪些条件容易漏掉", "transfer": "换一个输入核对",
              "close": "收束结论与适用范围"}
    evidence = [_clean_excerpt(excerpt) for excerpt in excerpts]
    evidence = [excerpt for excerpt in evidence if excerpt]
    summary = (node.summary or "").strip() or goal.strip() or f"回到「{node.title}」核对原始课件。本节内容待核对。"
    location = f"第 {'、'.join(str(page) for page in dict.fromkeys(ref.page for ref in refs))} 页" if refs else "本节出处"
    source_text = (evidence[0] if evidence else summary).splitlines()[0]
    if kind == "hook":
        task = grounded_opening(node, refs, evidence)
        if task["title"] == "先判断一个结点":
            introduction = "先把注意力放在 B 和它的右孩子 C，再判断 B 是否符合打印条件。"
        else:
            label = "课件原文" if evidence else ("节点摘要" if node.summary.strip() else "本节已核对的主张")
            excerpt = source_text[:46]
            introduction = f"对照{location}的{label}，找出它给出的条件或结论。"
            task = dict(type="prediction", title="辨认复习要点", question=f"下面哪一项与{label}相符？",
                        options=[excerpt, f"{label}没有提供任何说明"], answer_index=0,
                        explanation=f"可核对的内容是「{excerpt}」。")
            if evidence and refs:
                task["question"] = f"对照{location}，哪一项出现在课件摘录中？"
        blocks = [task]
    elif kind == "close":
        introduction = f"回看{location}，指出下面的结论在哪些条件下可以使用。本页部分内容待完善。"
        main = next((line for excerpt in evidence for line in excerpt.splitlines()
                     if re.search(r"按.+(?:存储|编号|访问|遍历)|指向|仅当|当且仅当", line) and len(line) <= 100),
                    source_text).strip("；;。")
        conclusion = (
            f"结论：{main}。应用到新题时，先把题目的已知条件与课件逐项对照，"
            "再决定能用哪条规则；必要条件缺失时，先解释缺了什么，别直接沿用原例题的结果。"
        )
        blocks = [dict(type="text", title="这一节的结论", text=conclusion)]
    else:
        label = "课件摘录" if evidence else "节点要点"
        introduction = f"回看{location}，找出「{source_text[:35]}」对应的条件。"
        blocks = _fact_blocks("" if evidence else summary, evidence)
        readable = next((block for block in blocks if block["type"] == "text"), None)
        if readable is None:
            blocks = [dict(type="text", title=label, text=source_text), *blocks]
    page = LessonPage(
        id=f"{kind}-{number}", stage=PAGE_STAGES[kind], kind=kind, title=labels[kind],
        introduction=introduction, sources=refs, blocks=blocks, degraded=True, placeholder=True,
        review_flags=[("由事实直接拼装" if from_facts else "使用可核对的原文或节点摘要"), f"W1 L3：{reason}"],
    )
    page = split_text_blocks(page)
    validate_recovery_page(page)
    return page


def unavailable_lesson(
    node: Node, reason: str, *, excerpts: Iterable[str] = (), from_facts: bool = False,
) -> Lesson:
    facts = list(excerpts)
    pages = [placeholder_page(kind, index, node.source_refs, reason, node,
                              facts if kind in {"hook", "formal", "close"} else (), from_facts=from_facts)
             for index, kind in enumerate(("hook", "formal", "close"), 1)]
    for index, page in enumerate(pages):
        validate_recovery_page(page, pages[:index])
    return Lesson(pages=pages, goal=node.summary, status=LessonStatus.partial,
                  review_flags=[f"这一节部分内容待完善：{reason}"])


_BLOCKS = TypeAdapter(Block)


def require_page_content(page: LessonPage) -> LessonPage:
    if not page.blocks or not page.introduction.strip():
        raise ValueError("写页必须保留引言和可读的正文块。")
    return page


def _recover_image(image: object, allowed_images: set[tuple[str, int]]) -> bool:
    if not isinstance(image, dict) or not isinstance(image.get("source"), dict):
        return False
    source = image["source"]
    material, page = source.get("material_id"), source.get("page")
    if not isinstance(material, str) or type(page) is not int or (material, page) not in allowed_images:
        return False
    try:
        LessonImage.model_validate(image)
    except ValueError:
        return False
    return True


def recover_page(
    drafts: Iterable[tuple[dict, str]], *,
    kind: LessonPageKind, budget: int | None, node: Node, refs: list[SourceRef],
    excerpts: list[str], allowed_images: set[tuple[str, int]],
    prepare: Callable[[dict], LessonPage], validate: Callable[[LessonPage], object],
) -> LessonPage | None:
    """Repair formatting first, then retry validation on a local copy of each available draft."""
    from copy import deepcopy
    from .lesson_quality import page_body_size

    for original, rejected in drafts:
        draft = deepcopy(original)
        blocks = draft.get("blocks")
        if not isinstance(blocks, list):
            continue
        safe_blocks = []
        for raw in blocks:
            try:
                block = _BLOCKS.validate_python(raw)
            except ValueError:
                continue
            if kind != "hook" or block.type in {"text", "prediction"}:
                safe_blocks.append(block.model_dump())
        if not safe_blocks:
            continue
        changes = []
        local_changes = []
        if len(safe_blocks) != len(blocks):
            changes.append("移除不合页型或无法渲染的块")
        if kind == "hook":
            intro = draft.get("introduction")
            if isinstance(intro, str) and len("".join(intro.split())) < 80:
                intro = intro.rstrip() + "。先把题面给出的对象与条件在纸上逐项记清，再按题意核对选项。答完后回到课件，指出哪条已知条件决定了你的选择。"
                if len("".join(intro.split())) < 80:
                    intro += "保留原来的已知信息，想一想把其中一个条件换掉会怎样。"
                draft["introduction"] = intro
                local_changes.append("补齐开场复习动作")
            if not any(block["type"] == "prediction" and re.search(r"[0-9０-９≤≥=<>]|若.+则|(?:没有|仅有).+孩子", block["question"])
                       for block in safe_blocks):
                if not any(text.strip() for text in excerpts):
                    continue
                safe_blocks = [block for block in safe_blocks if block["type"] != "prediction"]
                safe_blocks.append(grounded_opening(node, refs, excerpts))
                changes.append("换成依据课件的具体观察题")
        seen_titles = set()
        for index, block in enumerate(safe_blocks, 1):
            title = block["title"]
            if title in seen_titles:
                # Put the qualifier before the original heading so normalization does not erase it.
                block["title"] = f"要点{index} · {title}"[:80]
                local_changes.append("区分重复块标题")
            seen_titles.add(title)
        draft["blocks"] = safe_blocks
        images = draft.get("images", [])
        if isinstance(images, list):
            draft["images"] = [image for image in images if _recover_image(image, allowed_images)]
            if len(images) != len(draft["images"]):
                local_changes.append("移除越界图片引用")
        try:
            page = require_page_content(prepare(draft))
            page = split_text_blocks(page)
            if budget is not None and page_body_size(page) > budget:
                local_changes.append("保留完整讲解，可滚动阅读")
            page.degraded = True
            validate(page)
        except ValueError:
            continue

        level = "L2" if local_changes or not changes else "L1"
        detail = "、".join(changes + local_changes) or "原草稿复验通过"
        page.review_flags = [*page.review_flags, f"W1 {level}：{rejected}；{detail}"]
        return page
    return None


def split_text_blocks(page: LessonPage) -> LessonPage:
    """Group whole sentences into blocks, preserving their order and all non-whitespace characters."""
    from .lesson_quality import body_chars

    blocks = []
    for block in page.blocks:
        if not isinstance(block, TextBlock) or body_chars(block.text) <= 240:
            blocks.append(block)
            continue
        # Never cut a formula, code sample or ASCII drawing into independent
        # paragraphs. Keep periods inside decimals, file names and abbreviations.
        if any(marker in block.text for marker in ("`", "$", "\\", "\n")):
            blocks.append(block)
            continue
        sentences = re.split(r"(?<=[。！？；])|(?<=[!?;])(?=\s)", block.text)
        chunk = ""
        for sentence in sentences:
            if chunk.strip() and body_chars(chunk + sentence) > 240:
                blocks.append(block.model_copy(update={"text": chunk.strip()}))
                chunk = ""
            chunk += sentence
        if chunk.strip():
            blocks.append(block.model_copy(update={"text": chunk.strip()}))
    return page.model_copy(update={"blocks": blocks})


def _continuation_intro(title: str, limit: int) -> str:
    from .lesson_quality import body_chars

    for topic in (title, re.split(r"[：:，,；;。！？]", title, maxsplit=1)[0]):
        if topic:
            text = f"接上屏，继续看「{topic}」的要点。"
            if 15 <= body_chars(text) <= limit:
                return text
    return "承接上一屏，继续看这里的要点。"


def _reading_units(page: LessonPage, limit: int) -> list[list[Block]]:
    """Keep questions with their setup, and successive equations together when possible."""
    from .lesson_quality import block_body_size
    units: list[list[Block]] = []
    size = 0
    for block in page.blocks:
        cost = block_body_size(block.model_dump())
        if block.type == "steps" and cost > limit and len(block.steps) >= 4:
            # A steps block has at most eight items. Never leave a one-step orphan.
            count = min(len(block.steps) // 2, (cost + limit - 1) // limit)
            width, extra = divmod(len(block.steps), count)
            start = 0
            for i in range(count):
                end = start + width + int(i < extra)
                units.append([block.model_copy(update={"steps": block.steps[start:end]})])
                start = end
            size = block_body_size(units[-1][-1].model_dump())
            continue
        prev = units[-1][-1] if units else None
        together = prev and (
            (block.type == "formula" == prev.type and size + cost <= limit)
            or (block.type == "prediction" and prev.type != "prediction")
            or (prev.type == "text" and prev.text.rstrip().endswith(("：", ":")))
        )
        if together:
            units[-1].append(block)
            size += cost
        else:
            units.append([block])
            size = cost
    return units


def _screen_breaks(units: list[list[Block]], intro: int, limit: int) -> list[list[Block]]:
    """Prefer complete reasoning units and balance adjacent screens, never cut a unit to fit."""
    from .lesson_quality import block_body_size
    from .schema import text_block_role
    costs = [sum(block_body_size(b.model_dump()) for b in unit) for unit in units]
    roles = [text_block_role(unit[0]) if len(unit) == 1 else "core" for unit in units]
    best = [0.0]
    previous = []
    for end in range(1, len(units) + 1):
        size = 0
        options = []
        # Only inspect a bounded window of real blocks. A very large unit
        # always survives intact even when its only safe option is scrolling.
        for start in range(end - 1, -1, -1):
            if roles[start] != roles[end-1]:
                break
            size += costs[start]
            ratio = (size + (intro if not start else 20)) / limit
            if ratio > 1.25 and start < end - 1:
                break
            score = best[start] + .45 + (ratio - .9) ** 2 + 6 * max(0., ratio - 1.) ** 2
            if start:
                before, after = units[start-1][-1], units[start][0]
                # Avoid separating the lead-in and its derivation or observation.
                if before.type == "text" and after.type in {"formula", "diagram"}:
                    score += .16
                if before.type == "text" and before.title == after.title:
                    score += .12
            options.append((score, start))
        score, boundary = min(options)
        best.append(score)
        previous.append(boundary)
    groups = []
    end = len(units)
    while end:
        start = previous[end-1]
        groups.append([block for unit in units[start:end] for block in unit])
        end = start
    return groups[::-1]


def _place_media(page: LessonPage, screens: list[LessonPage]) -> None:
    # Page-level media has no block pointer. Prefer a specific reference over a
    # generic mention. A traversal's line highlights must always have their code.
    bodies = [" ".join(str(b.model_dump()) for b in s.blocks) for s in screens]
    def locate(pattern, refs=()):
        explicit = next((i for i, body in enumerate(bodies) if any(r in body for r in refs)), None)
        if explicit is not None:
            return explicit
        return next((i for i, body in enumerate(bodies) if re.search(pattern, body)), 0)

    for image in page.images:
        refs = (f"第{image.source.page}页", f"第 {image.source.page} 页", image.caption)
        screens[locate("原图|图中|图示", refs)].images.append(image)
    if page.code:
        linked = [s for s in screens if any(getattr(b, "code_lines", None) for b in s.blocks)]
        for screen in linked or [screens[locate("代码")]]:
            screen.code = page.code
    if page.trace:
        screens[locate("二分|查找|追踪|搜索")].trace = page.trace


def split_page(page: LessonPage, limit: int) -> list[LessonPage]:
    """Paginate a newly written action, without repaginating saved screens or calling a model."""
    from .lesson_quality import body_chars, claim_similarity, page_body_size

    original_size = page_body_size(page)
    if page.placeholder or page.continuation_of or not page.blocks or original_size <= 1.6 * limit:
        return [page]
    units = _reading_units(page, limit)
    groups = _screen_breaks(units, body_chars(page.introduction), limit)
    if len(groups) < 2:
        return [page]
    intro_limit = max(15, min(40, (original_size - 1) // (20 * (len(groups) - 1))))
    screens = []
    for index, blocks in enumerate(groups, 1):
        screen = page.model_copy(update={
            "blocks": blocks, "next_node_id": page.next_node_id if index == len(groups) else None,
            "images": [], "code": None, "trace": None, "review_flags": list(page.review_flags),
        })
        if index > 1:
            screen.id = continuation_page_id(page.id, index)
            screen.continuation_of = page.id
            screen.introduction = _continuation_intro(blocks[0].title, intro_limit)
            screen.claim = next(cue for cue in (
                f"继续：{blocks[0].title}", "继续核对后续步骤。", "接着看下一部分。"
            ) if claim_similarity(screens[-1].claim or "", cue) < .75)
        screens.append(screen)
    _place_media(page, screens)
    return screens


def _even_chunks(items: list, size: int) -> list[list]:
    """Split into the fewest chunks of at most ``size`` items, balanced and never shorter than two."""
    count = max(1, -(-len(items) // size))
    per, remainder = divmod(len(items), count)
    parts = []
    start = 0
    for i in range(count):
        end = start + per + int(i < remainder)
        parts.append(items[start:end])
        start = end
    return parts


def split_steps_blocks(blocks: list[dict], flags: list[str]) -> list[dict]:
    """Keep every step of an over-long steps block by continuing it in a second block."""
    rebuilt = []
    for block in blocks:
        steps = block.get("steps") if block.get("type") == "steps" else None
        if not isinstance(steps, list) or len(steps) <= 8:
            rebuilt.append(block)
            continue
        title = block.get("title") or "跟做步骤"
        for position, part in enumerate(_even_chunks(steps, 8)):
            chunk = {**block, "steps": part}
            if position:
                chunk["title"] = f"{title}（续）"[:80]
            rebuilt.append(chunk)
        if "写页：步骤块已拆分" not in flags:
            flags.append("写页：步骤块已拆分")
    return rebuilt


def normalize_failed_draft(draft: dict) -> tuple[dict, list[str]]:
    fixed = deepcopy(draft)
    flags = []

    def source_ref(holder):
        value = holder.get("source")
        match = re.fullmatch(r"([a-z0-9][a-z0-9_-]{0,47})(?::|#page=)([1-9][0-9]{0,2})", value) if isinstance(value, str) else None
        if match:
            holder["source"] = {"material_id": match[1], "page": int(match[2])}
            flags.append("将字符串出处转换为页引用")

    for holder in [fixed.get("code"), *(fixed.get("images") if isinstance(fixed.get("images"), list) else [])]:
        if isinstance(holder, dict):
            source_ref(holder)
    if not isinstance(fixed.get("blocks"), list):
        return fixed, flags
    removed_predictions = []
    for index, block in enumerate(fixed["blocks"]):
        if not isinstance(block, dict):
            continue
        if block.get("type") == "prediction":
            options = block.get("options")
            before = block.copy()
            block.setdefault("title", "先想一想")
            if "question" not in block:
                block["question"] = block.get("prompt") or block.get("question_text")
            if block.get("answer_index") is None:
                removed_predictions.append(index)
                flags.append("写页：预测块缺答案下标")
                continue
            if isinstance(options, list):
                answer_index = block.get("answer_index")
                if not block.get("explanation") and type(answer_index) is int and 0 <= answer_index < len(options):
                    block["explanation"] = f"本题所求的结果是「{options[answer_index]}」。"
            if block != before:
                flags.append("规范预测字段")
        if block.get("type") == "code" and fixed.get("code") is None:
            code = {key: block[key] for key in ("source", "source_lines", "text", "notes") if key in block}
            source_ref(code)
            if "source" in code and ("source_lines" in code or "text" in code):
                fixed["code"] = code
                fixed["blocks"][index] = {"type": "text", "title": block.get("title") or "核对代码",
                                           "text": "对照本页课件原代码，核对执行步骤。"}
                flags.append("将代码块转为页级原代码")
    kept = [block for index, block in enumerate(fixed["blocks"]) if index not in removed_predictions]
    fixed["blocks"] = split_steps_blocks(kept, flags)
    return fixed, list(dict.fromkeys(flags))
