"""Quality checks for individually generated lesson pages."""

import logging
import re
import unicodedata
from collections import defaultdict
from fractions import Fraction
from typing import Annotated
from hashlib import sha256

from pydantic import BaseModel, ConfigDict, StrictBool, StringConstraints, TypeAdapter

from .lesson_recovery import validate_recovery_page
from .lesson_consistency import quiz_error
from .schema import FormulaBlock, LessonPage, Quiz, TextBlock

logger = logging.getLogger(__name__)

# Presentation budgets are advisory. Count rendered prose, titles and answer options.
PAGE_BODY_LIMITS = {"hook": 150, "intuition": 300, "formal": 500, "demo": 680, "counter": 540, "transfer": 360, "close": 220}
LATEX_MARKUP = re.compile(r"\\[A-Za-z]+|\\[()[\]]|(?<!\\)\$[^$]+\$")
MATH_NOTATION = re.compile(
    LATEX_MARKUP.pattern + r"|[⌊⌋⌈⌉]|"
    r"(?<![a-zA-Z])(?:\d\s*[a-zA-Z]|[a-zA-Z])\s*(?:<=|>=|[≤≥=])\s*(?:[a-zA-Z]|\d+\s*[a-zA-Z])|"
    r"(?<![a-zA-Z])(?:\d\s*[a-zA-Z]|[a-zA-Z])\s*\+\s*\d+"
)


def normalized_text(text: str) -> str:
    return "".join(char for char in unicodedata.normalize("NFKC", text).casefold() if char.isalnum())


def normalized_title(title: str) -> str:
    title = unicodedata.normalize("NFKC", title).strip("「」【】[] ")
    title = re.sub(r"^(?:(?:第\s*)?[0-9一二三四五六七八九十]+(?:步[、.)：:\s]*|[、.)：:\s]+)|[①②③④⑤][-、.:\s]*|(?:步骤|要素|小节)\s*\d*\s*[-、.:\s]+)+", "", title)
    return normalized_text(re.split(r"[:·]", title, maxsplit=1)[0])


def claim_similarity(first: str, second: str) -> float:
    def bigrams(text: str) -> set[str]:
        normalized = normalized_text(text)
        return {normalized[index:index + 2] for index in range(len(normalized) - 1)}

    left, right = bigrams(first), bigrams(second)
    return len(left & right) / len(left | right) if left or right else float(normalized_text(first) == normalized_text(second))


def _normalized_latex(latex: str) -> str:
    latex = unicodedata.normalize("NFKC", latex)
    return re.sub(r"\\(?:left|right)\b|\\[,;! ]|\s+", "", latex).strip("$")


def latex_fingerprint(latex: str) -> str:
    return sha256(_normalized_latex(latex).encode("utf-8")).hexdigest()[:16]


def latex_equations(latex: str) -> set[str]:
    equations = set()
    for part in re.split(r"\\q?quad|\\\\|[;,]", _normalized_latex(latex)):
        name, equals, value = part.partition("=")
        if equals and value:
            # Conditions in trailing parentheses do not make the repeated equation new.
            value = re.sub(r"\((?=[^()]*(?:[<>]|\\(?:le|ge|text)))[^()]*\)$", "", value)
            equations.add(name + equals + value)
    return equations


def page_material(page: LessonPage) -> list[dict[str, str]]:
    return [
        {"标题": block.title, **({"latex 指纹": latex_fingerprint(block.latex)} if isinstance(block, FormulaBlock) else {})}
        for block in page.blocks
    ]


def body_chars(text: str) -> int:
    return len(re.sub(r"\s+", "", text))


def block_body_size(block: dict) -> int:
    texts = [block[key] for key in ("title", "text", "question") if isinstance(block.get(key), str)]
    for step in (*block.get("steps", []), *block.get("items", [])):
        texts.extend(step[key] for key in ("title", "text") if isinstance(step.get(key), str))
    texts.extend(block.get("options", []))
    if prediction := block.get("prediction"):
        texts.extend([prediction["question"], *prediction["options"]])
    return sum(map(body_chars, texts))


def page_body_size(page: LessonPage) -> int:
    return body_chars(page.introduction) + sum(map(block_body_size, page.model_dump()["blocks"]))


def matches_next_node(text: str, node_id: str | None, title: str) -> bool:
    if node_id and re.search(rf"(?<![a-zA-Z0-9_-]){re.escape(node_id)}(?![a-zA-Z0-9_-])", text):
        return True
    if title and normalized_text(title) in normalized_text(text):
        return True
    chunks = re.findall(r"[\u3400-\u9fff]+|[a-zA-Z0-9]+", title.casefold())
    keywords = {
        word
        for chunk in chunks
        for part in re.split(r"如何|怎样|什么是|表示|用|的|和|与", chunk)
        for word in (
            [part[i:i + 2] for i in range(len(part) - 1)]
            if re.fullmatch(r"[\u3400-\u9fff]{2,}", part) else [part]
        )
        if word
    }
    body = normalized_text(text)
    return bool(keywords) and sum(word in body for word in keywords) * 5 >= len(keywords) * 3


def validate_formal_blocks(page: LessonPage) -> list[str]:
    findings = []
    if len(page.blocks) > 5:
        findings.append("形式页最多 5 个块。")
    titles = [normalized_title(block.title) for block in page.blocks]
    if len(set(titles)) != len(titles):
        findings.append("形式页块标题归一化后重复。")
    return findings


def validate_page_quality(
    page: LessonPage, prior: list[LessonPage], goal: str, next_title: str | None,
    *, node_title: str | None = None, next_claim: str | None = None,
) -> list[str]:
    """Raise for BLOCK checks and return WARN findings for an otherwise usable page."""
    from .lesson_content import page_issues

    warnings = []
    if limit := PAGE_BODY_LIMITS.get(page.kind):
        size = page_body_size(page)
        if size > 3 * limit:
            warnings.append(f"Q05 {page.kind} 页正文 {size} 字，超过建议预算的三倍 {3 * limit} 字，建议分屏。")
        elif size > limit:
            warnings.append(f"Q05 {page.kind} 页正文 {size} 字，建议 {limit} 字。")
    if any(isinstance(block, TextBlock) and body_chars(block.text) > 240 for block in page.blocks):
        warnings.append("Q25 文字块正文超过 240 字，保留完整语义，建议分步呈现。")
    if page.placeholder:
        validate_recovery_page(page, prior)
        return warnings
    if page.kind == "hook" and len("".join(page.introduction.split())) < 35:
        warnings.append("悬念页引言少于建议的 35 字。")
    if page.kind not in {None, "hook"} and not page.blocks:
        warnings.append("讲解页建议至少保留一个有内容的块。")
    fallback_claim = page.degraded and page.claim == goal[:40]
    if not fallback_claim and (not page.claim or re.search(r"[？?][」”）)]*$", page.claim.rstrip())):
        warnings.append("本页 claim 宜为陈述句。")
    if not fallback_claim and normalized_text(page.claim or "") == normalized_text(goal):
        warnings.append("本页 claim 重复全节主张。")
    if prior and not fallback_claim and not prior[-1].degraded:
        similarity = claim_similarity(prior[-1].claim or "", page.claim or "")
        if similarity >= 0.8:
            warnings.append(f"本页 claim 与上一页相似度为 {similarity:.3f}，请核对两页的判断是否各有侧重。")
    # The cross-page title check reads only these two fields, never the full
    # text or media of every preceding page.
    issues = page_issues(page.model_dump(), [{"kind": p.kind, "title": p.title} for p in prior],
                         node_title=node_title, next_title=next_title, next_claim=next_claim)
    warnings.extend(f"{rule} {reason}" for level, rule, _, reason in issues if level == "ADVISORY" and rule not in {"R5"} and not reason.startswith("正文引用"))
    seen = {
        latex_fingerprint(block.latex)
        for earlier in prior for block in earlier.blocks if isinstance(block, FormulaBlock)
    }
    current = defaultdict(list)
    for block in page.blocks:
        if isinstance(block, FormulaBlock):
            current[latex_fingerprint(block.latex)].append(block.title)
    for fingerprint, titles in current.items():
        boundary_reuse = (
            page.kind == "formal" and len(titles) == 2
            and sum(bool(re.search(r"不成立|边界|前提|限制|仅在|只有|越界", normalized_text(title))) for title in titles) == 1
        )
        if fingerprint in seen or (len(titles) > 1 and not boundary_reuse):
            warnings.append(f"公式指纹 {fingerprint} 已经使用过。")
    if page.kind == "formal":
        warnings.extend(validate_formal_blocks(page))
        if any(re.search(r"例题|例子|代入|验一遍|跟做", normalized_title(block.title)) for block in page.blocks):
            warnings.append("形式页疑似提前演示了例子，请核对分工。")
    elif page.kind == "demo":
        previous_equations = {
            equation for earlier in prior for block in earlier.blocks if isinstance(block, FormulaBlock)
            for equation in latex_equations(block.latex)
        }
        if any(isinstance(block, FormulaBlock) and latex_equations(block.latex) & previous_equations
               for block in page.blocks):
            warnings.append("演示页疑似复述之前的通用等式，请核对公式所带的条件。")
        if LATEX_MARKUP.search(page.introduction):
            warnings.append("演示页引言建议少列公式。")
        first = page.blocks[0] if page.blocks else None
        if (not isinstance(first, TextBlock) or not re.search(r"例子|例题|实例|案例|场景|输入", first.title)
                or MATH_NOTATION.search(first.text)
                or re.search(r"定义为|公式(?:是|为)|是什么|指的是|称为", first.text)):
            warnings.append("演示页第一块疑似没有定位例子，或在复述定义、公式。")
    elif page.kind == "close":
        if len(page.blocks) < 2:
            warnings.append("收束页建议分别组织学习结论与探索指引。")
        text = " ".join([page.introduction, *(block.text for block in page.blocks if isinstance(block, TextBlock))])
        if next_title and not matches_next_node(text, page.next_node_id, next_title):
            warnings.append("探索指引建议写出相邻节点 ID 或至少 60% 的标题关键词。")
    return warnings


def log_page_advisories(pages: list[LessonPage]) -> None:
    average = sum(page_body_size(page) for page in pages) / len(pages)
    logger.info("微课页均正文字符数 %.1f，超过 520：%s。", average, "是" if average > 520 else "否")
    for page in pages:
        if page.kind == "intuition" and any(
            MATH_NOTATION.search(text)
            for text in [page.introduction, *(block.text for block in page.blocks if isinstance(block, TextBlock))]
        ):
            logger.info("直觉页 %s 疑似含数学符号。", page.id)


class OptionVerdict(BaseModel):
    model_config = ConfigDict(extra="forbid")
    correct: StrictBool
    # A counterexample can need more space than a button label.
    basis: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)]


_OPTION_VERDICTS = TypeAdapter(list[OptionVerdict])
_SCALAR = re.compile(r"([+-]?\d{1,32}(?:\.\d{1,32})?)(%|[a-zA-ZμΩ]+)?")
_INDEX = re.compile(r"(?:序号是|结点|节点|位于)(\d{1,12})(?:号格)?")


def _option_key(option: str):
    # Keep signs, case, coordinates, units and exponent notation. Only reduce
    # a whole scalar or an explicit index, never a bag of digits from prose.
    text = re.sub(r"\s+", " ", option.strip().replace("−", "-"))
    text = text.translate(str.maketrans("０１２３４５６７８９＋－．％", "0123456789+-.%"))
    if m := _SCALAR.fullmatch(text.replace(" %", "%")):
        return "scalar", Fraction(m[1]), m[2]
    if m := _INDEX.fullmatch(text.replace(" ", "")):
        return "index", int(m[1])
    return "text", text


class QuizVerdictError(ValueError):
    def __init__(self, message: str, verdicts: list[OptionVerdict]):
        super().__init__(message)
        self.verdicts = [verdict.model_dump() for verdict in verdicts]


def validate_quiz_verdicts(question: Quiz, raw_verdicts: object) -> None:
    verdicts = _OPTION_VERDICTS.validate_python(raw_verdicts)
    if len(verdicts) != len(question.options):
        raise ValueError("独立核题必须逐项返回真假和依据。")
    correct = [index for index, verdict in enumerate(verdicts) if verdict.correct]
    if len(correct) != 1:
        raise QuizVerdictError(f"独立核题判定有 {len(correct)} 个正确选项，必须恰好一个。", verdicts)
    if correct[0] != question.answer_index:
        raise QuizVerdictError("独立核题结果和出题答案不一致。", verdicts)
    if len({_option_key(option) for option in question.options}) != len(question.options):
        raise QuizVerdictError("题目有重复或等价选项。", verdicts)
    if reason := quiz_error(question, [v.basis for v in verdicts], explanation=False):
        raise QuizVerdictError(reason, verdicts)
