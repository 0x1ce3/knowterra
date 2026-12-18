import logging
import re
from hashlib import sha256
from collections import Counter
from collections.abc import Mapping
from enum import Enum
from typing import Annotated, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, StringConstraints, field_validator, model_validator

from .lab import LabBlock

logger = logging.getLogger(__name__)

Identifier = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]{0,47}$")]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
BodyText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1800)]
PageNumber = Annotated[int, Field(ge=1, le=200)]
LessonPageKind = Literal["hook", "intuition", "formal", "demo", "counter", "transfer", "close"]
NodeLevel = Literal["domain", "chapter", "section", "leaf"]
NODE_LEVEL_ORDER: tuple[NodeLevel, ...] = ("domain", "chapter", "section", "leaf")
_NODE_LEVEL_RANK = {level: rank for rank, level in enumerate(NODE_LEVEL_ORDER)}
_LESSON_KIND_ORDER = {kind: index for index, kind in enumerate(get_args(LessonPageKind))}
# Level determines the minimum scaffolding. Screens and teaching actions
# are independent of the number of kinds in LessonPageKind.
_LESSON_PAGE_MINIMUMS: dict[NodeLevel, int] = {"domain": 3, "chapter": 4, "section": 6, "leaf": 3}
TeachingText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
ReadingRole = Literal["core", "support", "extension"]


def continuation_page_id(page_id: str, n: int = 2) -> str:
    """Use the saved second-screen spelling and stable, non-chained IDs thereafter."""
    if n < 2:
        raise ValueError("续屏序号从 2 开始。")
    suffix = "-continued" if n == 2 else f"-continued-{n}"
    if len(page_id) + len(suffix) <= 48:
        return page_id + suffix
    # Different source IDs may share their first 38 characters.
    digest = sha256(page_id.encode()).hexdigest()[:10]
    return f"{page_id[:37 - len(suffix)]}-{digest}{suffix}"


class TextBlock(BaseModel):
    type: Literal["text"]
    title: ShortText
    text: TeachingText


def text_block_role(block) -> ReadingRole:
    """Only an explicitly signposted, self-contained aside can leave the main path."""
    if not isinstance(block, TextBlock) or re.search(
        r"定义|定理|条件|前提|边界|限制|仅当|当且|必须|除非|不成立|推导|证明|假设|若|等式|公式|[=≤≥<>$\\]",
        block.title + block.text,
    ):
        return "core"
    if re.match(r"^(选学拓展|课外延伸|选读故事)(?:[ ·：:]|$)", block.title):
        return "extension"
    if re.match(r"^(打个比方|补充示例|换个角度|直观类比)(?:[ ·：:]|$)", block.title):
        return "support"
    return "core"


class FormulaBlock(BaseModel):
    type: Literal["formula"]
    title: ShortText
    latex: TeachingText
    text: TeachingText


class Step(BaseModel):
    title: ShortText
    text: TeachingText


class StepsBlock(BaseModel):
    type: Literal["steps"]
    title: ShortText
    steps: Annotated[list[Step], Field(min_length=2, max_length=8)]


class DiagramBlock(BaseModel):
    type: Literal["diagram"]
    title: ShortText
    layout: Literal["flow", "compare"]
    items: Annotated[list[Step], Field(min_length=2, max_length=6)]


class TreeRepresentationBlock(BaseModel):
    type: Literal["tree-representation"]
    title: ShortText
    root: ShortText
    children: dict[ShortText, list[ShortText]] = Field(min_length=1, max_length=60)
    challenge_node: ShortText | None = None

    @model_validator(mode="after")
    def valid_tree(self):
        seen = set()
        pending = [self.root]
        while pending:
            label = pending.pop()
            if label in seen or label not in self.children:
                raise ValueError("Tree nodes must exist and have a unique parent")
            seen.add(label)
            pending.extend(self.children[label])
        if self.challenge_node and self.challenge_node not in seen:
            raise ValueError("The challenge node must exist in the tree")
        if seen != self.children.keys():
            raise ValueError("Every tree node must be reachable from the root")
        return self


class Quiz(BaseModel):
    question: TeachingText
    options: Annotated[list[ShortText], Field(min_length=2, max_length=5)]
    answer_index: Annotated[int, Field(ge=0)]
    explanation: TeachingText

    @model_validator(mode="after")
    def valid_answer(self):
        if self.answer_index >= len(self.options) or len(set(self.options)) != len(self.options):
            raise ValueError("Quiz must have a valid answer and distinct options")
        return self


class PredictionBlock(Quiz):
    type: Literal["prediction"]
    title: ShortText
    hints: list[TeachingText | None] = Field(default_factory=list, exclude_if=lambda items: not items)


TraversalPhase = Literal["enter", "visit", "after_left", "finish", "check", "pushed", "processed", "split"]
TRAVERSAL_PHASES = {
    "orders": {"enter", "visit", "after_left", "finish"},
    "expression": {"enter", "visit", "after_left", "finish"},
    "leaves": {"enter", "check", "after_left", "finish"},
    "height": {"enter", "after_left", "finish"},
    "stack": {"pushed", "processed"},
    "queue": {"pushed", "processed"},
    "reconstruct": {"split"},
}


class TraversalPrediction(Quiz):
    node: ShortText
    phase: TraversalPhase = "after_left"


class BinaryTraversalBlock(BaseModel):
    type: Literal["binary-traversal"]
    title: ShortText
    mode: Literal["orders", "stack", "queue", "leaves", "height", "expression", "reconstruct"]
    root: ShortText
    children: dict[ShortText, tuple[ShortText | None, ShortText | None]] = Field(min_length=1, max_length=40)
    labels: dict[ShortText, ShortText] = Field(default_factory=dict)
    default_order: Literal["pre", "in", "post"] = "pre"
    prediction: TraversalPrediction | None = None
    code_lines: dict[TraversalPhase, PageNumber] | None = None

    @model_validator(mode="after")
    def valid_binary_tree(self):
        seen = set()
        pending = [self.root]
        while pending:
            node = pending.pop()
            if node in seen or node not in self.children:
                raise ValueError("Binary tree nodes must exist and have a unique parent")
            seen.add(node)
            pending.extend(child for child in self.children[node] if child is not None)
        if seen != self.children.keys() or not self.labels.keys() <= seen:
            raise ValueError("Unknown or unreachable binary tree nodes")
        phases = TRAVERSAL_PHASES[self.mode]
        if self.mode == "stack" and self.default_order != "in":
            phases = phases - {"pushed"}
        if self.mode in {"orders", "expression"} and self.default_order != "pre":
            phases = phases - {"visit"}
        if self.prediction and (self.prediction.node not in seen or self.prediction.phase not in phases):
            raise ValueError("Prediction must name an existing node and a phase produced by the selected traversal")
        if self.prediction and self.mode == "queue" and self.prediction.phase == "pushed" and self.prediction.node != self.root:
            raise ValueError("Only the initial queue insertion has its own frame")
        if self.code_lines and not set(self.code_lines) <= phases:
            raise ValueError("Traversal highlights must use phases produced by the selected traversal")
        return self


Block = Annotated[
    TextBlock | FormulaBlock | StepsBlock | DiagramBlock | TreeRepresentationBlock | BinaryTraversalBlock | PredictionBlock | LabBlock,
    Field(discriminator="type"),
]


class SourceRef(BaseModel):
    material_id: Identifier
    page: PageNumber


class ImageNote(BaseModel):
    label: ShortText
    detail: TeachingText
    x: Annotated[float, Field(ge=0, le=100)]
    y: Annotated[float, Field(ge=0, le=100)]


Percent = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False, strict=True)]


class DiagramReading(BaseModel):
    """A tentative reading from the extraction pass, never a teacher certification."""
    kind: Literal["tree", "current", "ratio"]
    points: dict[ShortText, tuple[Percent, Percent]] = Field(default_factory=dict, max_length=40)
    root: ShortText | None = None
    children: dict[ShortText, tuple[ShortText | None, ShortText | None]] = Field(default_factory=dict, max_length=40)
    relation: ShortText | None = None
    angle: float | None = None
    direction: Literal["垂直纸面向外", "垂直纸面向里"] | None = None


class LessonImage(BaseModel):
    source: SourceRef
    caption: TeachingText
    notes: list[ImageNote] = Field(default_factory=list)
    reading: DiagramReading | None = None


class CodeNote(BaseModel):
    line: Annotated[int, Field(ge=1)]
    detail: TeachingText


class LessonCode(BaseModel):
    source: SourceRef
    text: TeachingText
    first_line: Annotated[int, Field(ge=1)] | None = None
    notes: list[CodeNote] = Field(default_factory=list)

    @model_validator(mode="after")
    def valid_lines(self):
        if any(note.line > len(self.text.splitlines()) for note in self.notes):
            raise ValueError("Code notes must reference an existing line")
        return self


class BinarySearchTrace(BaseModel):
    values: Annotated[list[int], Field(min_length=1, max_length=50)]
    target: int

    @model_validator(mode="after")
    def sorted_values(self):
        if self.values != sorted(self.values):
            raise ValueError("Binary search trace requires a sorted array")
        return self


class LessonPage(BaseModel):
    id: Identifier
    continuation_of: Identifier | None = None
    reading_role: ReadingRole = "core"
    title: ShortText
    introduction: TeachingText
    stage: Literal["why", "what", "how", "interact", "warning"] | None = None  # deprecated
    kind: LessonPageKind | None = None
    claim: TeachingText | None = None
    sources: Annotated[list[SourceRef], Field(max_length=12)] = Field(default_factory=list)
    next_node_id: Identifier | None = None
    images: list[LessonImage] = Field(default_factory=list)
    code: LessonCode | None = None
    blocks: list[Block] = Field(default_factory=list)
    trace: BinarySearchTrace | None = None
    degraded: bool = False
    placeholder: bool = False
    review_flags: list[str] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def warn_about_formula_in_intuition(cls, value: object) -> object:
        if isinstance(value, Mapping) and value.get("kind") == "intuition":
            blocks = value.get("blocks")
            if "latex" in value or (isinstance(blocks, (list, tuple)) and any(
                isinstance(block, FormulaBlock)
                or (isinstance(block, Mapping) and (block.get("type") == "formula" or "latex" in block))
                for block in blocks
            )):
                logger.warning("直觉页 %s 含公式或 LaTeX 字段。", value.get("id", "未命名"))
        return value

    @model_validator(mode="after")
    def valid_traversal_code_lines(self):
        for block in self.blocks:
            if isinstance(block, LabBlock) and block.spec.version == 2:
                allowed = {(ref.material_id, ref.page) for ref in self.sources}
                if any((ref.material_id, ref.page) not in allowed for ref in block.spec.target.sources):
                    raise ValueError("互动材料必须来自本页已核对的课件出处。")
            if isinstance(block, BinaryTraversalBlock) and block.code_lines:
                if not self.code or max(block.code_lines.values()) > len(self.code.text.splitlines()):
                    raise ValueError("Traversal highlights must point to lines in the original code")
        return self


def page_root_id(page: LessonPage) -> str:
    """Prefer explicit membership, with a fallback for previously saved continuations."""
    return page.continuation_of or re.sub(r"-continued(?:-[0-9]+)?$", "", page.id)


PracticeSkill = Literal["概念辨析", "基础运算", "过程预测", "错误诊断", "条件变化", "情境迁移"]


class LessonQuestion(Quiz):
    review_page: Identifier
    feedback: list[TeachingText | None] = Field(default_factory=list)
    skill: PracticeSkill | None = None
    evidence: TeachingText | None = None
    option_basis: list[TeachingText] = Field(default_factory=list, max_length=5)

    @model_validator(mode="after")
    def valid_feedback(self):
        if self.feedback and len(self.feedback) != len(self.options):
            raise ValueError("Feedback must match the options")
        return self


class LessonStatus(str, Enum):
    ready = "ready"
    partial = "partial"
    failed = "failed"


LessonSource = Literal["scripted", "legacy", "builtin"]


class GenerationStats(BaseModel):
    # Script counts the first model request and any retries. Page and assembly count only extra requests.
    # Assembly includes retries to build or repair the exercise set, never evidence or page generation.
    script_attempts: int = Field(default=0, ge=0)
    page_retries: int = Field(default=0, ge=0)
    assembly_retries: int = Field(default=0, ge=0)
    # Only stage-2 local repairs count here. Fact-built replacement pages do not.
    degraded_pages: int = Field(default=0, ge=0)
    partial_lessons: int = Field(default=0, ge=0, le=1)
    status: LessonStatus | None = None
    page_count: int = Field(default=0, ge=0)
    blocked_reasons: dict[str, int] = Field(default_factory=dict)
    # Wall-clock time for lesson generation, from evidence through assembly. Scoring is separate.
    elapsed_ms: int = Field(default=0, ge=0)
    # Aggregate non-whitespace rendered body characters for accepted split pairs only.
    split_pages: int = Field(default=0, ge=0)
    # Null when no split happened; aggregation must skip null instead of averaging in zero.
    body_chars_before: int | None = Field(default=None, ge=0)
    body_chars_after: int | None = Field(default=None, ge=0)
    # Screens accepted above 1.6x the suggested budget when a safe local split was unavailable.
    oversized_pages: int = Field(default=0, ge=0)
    strong_model_calls: int = Field(default=0, ge=0)
    fast_model_calls: int = Field(default=0, ge=0)
    cache_hit: bool = False
    verification_calls: int = Field(default=0, ge=0)
    practice_ms: int = Field(default=0, ge=0)
    practice_calls: int = Field(default=0, ge=0)
    practice_input_chars: int = Field(default=0, ge=0)
    practice_audit_hits: int = Field(default=0, ge=0)
    computed_questions: int = Field(default=0, ge=0)
    # Aggregate request times overlap across workers. practice_ms is elapsed wall time.
    practice_stage_ms: dict[str, int] = Field(default_factory=dict)
    practice_stage_calls: dict[str, int] = Field(default_factory=dict)
    resumed_pages: int = Field(default=0, ge=0)
    verified_repairs: int = Field(default=0, ge=0)
    withheld_pages: int = Field(default=0, ge=0)
    interaction_status: Literal["off", "not_proposed", "declined", "accepted", "resumed"] = "off"
    interaction_ms: int = Field(default=0, ge=0)


QualityDimension = Literal["restate", "exemplify", "distinguish", "predict", "transfer"]
QUALITY_DIMENSIONS = get_args(QualityDimension)


class QualityQuote(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    page_id: Identifier
    quote: Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=300)]


class LessonQuality(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    source: LessonSource = "legacy"
    restate: int | None = Field(ge=1, le=5)
    exemplify: int | None = Field(ge=1, le=5)
    distinguish: int | None = Field(ge=1, le=5)
    predict: int | None = Field(ge=1, le=5)
    transfer: int | None = Field(ge=1, le=5)
    total: int | None = Field(ge=5, le=25)
    evidence: dict[QualityDimension, list[QualityQuote]] = Field(default_factory=dict)
    weak_pages: list[Identifier]
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]

    @model_validator(mode="after")
    def valid_total(self):
        scores = [getattr(self, dimension) for dimension in QUALITY_DIMENSIONS]
        expected = sum(score for score in scores if score is not None) if all(score is not None for score in scores) else None
        if self.total != expected:
            raise ValueError("五维证据齐全才计算总分，总分为五维之和。")
        if len(set(self.weak_pages)) != len(self.weak_pages):
            raise ValueError("薄弱页 ID 不可重复。")
        return self


class Lesson(BaseModel):
    # Commit recovery data with the matching project revision. Never expose it in payloads.
    _pending_checkpoint: tuple[str, str] | None = PrivateAttr(default=None)
    pages: Annotated[list[LessonPage], Field(min_length=1)]
    status: LessonStatus = LessonStatus.ready
    source: LessonSource = "legacy"
    generation_stats: GenerationStats = Field(default_factory=GenerationStats)
    quality: LessonQuality | None = None
    goal: TeachingText | None = None
    first_practice_revision: Annotated[int, Field(ge=0)] = 0
    practice_pending: bool = False
    reading_prerequisites: list[ShortText] = Field(default_factory=list, max_length=16)
    review_flags: list[str] = Field(default_factory=list)
    reviewed_by_teacher: bool = False
    published_at: str | None = None
    practice: list[Annotated[list[LessonQuestion], Field(min_length=1, max_length=20)]] = Field(default_factory=list, max_length=12)

    @model_validator(mode="after")
    def valid_page_kind_sequence(self):
        kinds = [page.kind for page in self.pages if page.kind is not None]
        if "close" in kinds and self.pages[-1].kind != "close":
            raise ValueError("收束页必须是微课的最后一页。")
        if kinds != sorted(kinds, key=_LESSON_KIND_ORDER.__getitem__):
            raise ValueError("认知页型必须按规定顺序排列。")
        # A generated continuation adds a screen, not another cognitive beat.
        beats = []
        first, position = None, 0
        for page in self.pages:
            continuation = first is not None and (
                page.id == continuation_page_id(first.id, position + 1)
                or (not page.continuation_of and position == 1 and page.id == first.id[:38] + "-continued")
            )
            if page.continuation_of and (not continuation or page.continuation_of != first.id):
                raise ValueError("续屏必须按顺序紧跟对应的教学动作。")
            if continuation:
                same_action = (
                    page.kind == first.kind and page.sources == first.sources
                    and all(not p.placeholder or (self.status == LessonStatus.partial and p.degraded and p.review_flags)
                            for p in (first, page))
                )
                if not same_action and page.continuation_of:
                    raise ValueError("续屏必须保留本教学动作的页型、出处及待核状态。")
                # Legacy authors could use a suffix for an independent page
                # with its own sources. Only infer a continuation on a match.
                if same_action:
                    position += 1
                    continue
            first, position = page, 1
            if page.kind is not None:
                beats.append(page.kind)
        for kind in ("hook", "close"):
            if beats.count(kind) > 1:
                raise ValueError(f"认知页型 {kind} 最多出现 1 次。")
        return self

    @model_validator(mode="after")
    def valid_review_pages(self):
        page_ids = {page.id for page in self.pages}
        if len(page_ids) != len(self.pages):
            raise ValueError("Lesson page IDs must be unique")
        if any(question.review_page not in page_ids for group in self.practice for question in group):
            raise ValueError("Practice questions must reference an existing lesson page")
        lab_pages = [page for page in self.pages for block in page.blocks if isinstance(block, LabBlock)]
        if len(lab_pages) > 1 or any(page.stage != "interact" for page in lab_pages):
            raise ValueError("一节微课最多一个通用实验，且实验必须位于交互页。")
        return self


class LessonAnswers(BaseModel):
    options: Annotated[list[Annotated[int, Field(ge=0, le=4)]], Field(min_length=1, max_length=20)]
    visited_pages: list[Identifier] = Field(default_factory=list)


from .ponder import PonderScene


class Node(BaseModel):
    id: Identifier
    title: ShortText
    summary: BodyText
    # Containment and teachability are independent. None preserves legacy maps.
    teaching_role: Literal["lesson", "container", "reference", "review"] | None = None
    anchor: str = Field(default="", max_length=180)
    teaching_reason: str = Field(default="", max_length=240)
    outline_headings: list[ShortText] = Field(default_factory=list, max_length=12)
    level: NodeLevel = "leaf"
    parent_id: Identifier | None = None
    icon: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)] | None = None
    icon_svg: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)] | None = None
    ponder: PonderScene | None = None
    source_pages: Annotated[list[PageNumber], Field(max_length=12)] = Field(default_factory=list)
    source_refs: Annotated[list[SourceRef], Field(max_length=12)] = Field(default_factory=list)
    blocks: Annotated[list[Block], Field(max_length=6)] = Field(default_factory=list)
    quiz: Quiz | None = None
    lesson: Lesson | None = None

    @field_validator("icon", mode="before")
    @classmethod
    def clean_icon(cls, value: object) -> str | None:
        from .icons import normalize_icon_key
        return normalize_icon_key(value)

    @field_validator("icon_svg", mode="before")
    @classmethod
    def clean_icon_svg(cls, value: object) -> str | None:
        from .icons import sanitize_icon_svg
        return sanitize_icon_svg(value)

    @field_validator("ponder", mode="before")
    @classmethod
    def clean_ponder(cls, value: object) -> PonderScene | None:
        from .ponder import sanitize_ponder_scene
        return sanitize_ponder_scene(value)

    @model_validator(mode="after")
    def valid_lesson_page_count(self):
        if self.lesson and any(page.kind is not None for page in self.lesson.pages):
            minimum = _LESSON_PAGE_MINIMUMS[self.level]
            fact_edition = (
                self.lesson.status == LessonStatus.partial
                and [page.kind for page in self.lesson.pages] == ["hook", "formal", "close"]
                and all(page.placeholder and page.review_flags and (page.blocks or page.kind == "hook")
                        for page in self.lesson.pages)
            )
            if not fact_edition and len(self.lesson.pages) < minimum:
                raise ValueError(f"{self.level} 层微课至少须有 {minimum} 页。")
        return self

    @model_validator(mode="after")
    def valid_sources(self):
        if not self.source_pages and not self.source_refs:
            raise ValueError("Node must cite at least one source page")
        if self.lesson:
            allowed = {(ref.material_id, ref.page) for ref in self.source_refs}
            for page in self.lesson.pages:
                refs = [*page.sources, *(image.source for image in page.images)]
                if page.code:
                    refs.append(page.code.source)
                if any((ref.material_id, ref.page) not in allowed for ref in refs):
                    raise ValueError("Lesson media must cite a source attached to the node")
        return self


MAX_PROJECT_REGIONS = 16
MAX_REGION_NODES = 24
MAX_PROJECT_EDGES = 200


class Region(BaseModel):
    id: Identifier
    title: ShortText
    summary: BodyText
    nodes: Annotated[list[Node], Field(min_length=1, max_length=MAX_REGION_NODES)]


class Edge(BaseModel):
    source: Identifier
    target: Identifier
    label: ShortText
    relation: Literal["prerequisite", "application", "parallel", "sequence", "related"] | None = None

    @field_validator("relation", mode="before")
    @classmethod
    def keep_unknown_relations_nonblocking(cls, value):
        # A model may describe a comparison or derivation with a new verb.
        # Keep its label and endpoints without turning it into a hard dependency.
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("关系类型必须为文本")
        name = value.strip().casefold()
        return name if name in ("prerequisite", "application", "parallel", "sequence", "related") else "related"


class ExplorationMap(BaseModel):
    id: Identifier
    title: ShortText
    route: BodyText
    children: list["ExplorationMap"] = Field(default_factory=list)
    node_ids: list[Identifier] = Field(default_factory=list)


# Visual budget only. Educational ancestry is always validated in full.
MAX_SPATIAL_DEPTH = 12


class SourceCorrection(SourceRef):
    """Exact source text, never a replacement for the original or a grading key."""
    line: int = Field(ge=1)
    quote: str
    before: str
    after: str
    standalone: bool
    status: Literal["review"] = "review"


class ProjectDefinition(BaseModel):
    source_corrections: list[SourceCorrection] = Field(default_factory=list)
    lecture_order: dict[str, int] = Field(default_factory=dict)
    reference_pages: list[SourceRef] = Field(default_factory=list)
    generation_model: str | None = Field(default=None, max_length=120)
    hierarchy_version: Literal[1, 2] = 1
    map_fallback: Literal["depth", "capacity"] | None = None
    title: ShortText
    description: BodyText
    regions: Annotated[list[Region], Field(min_length=1, max_length=MAX_PROJECT_REGIONS)]
    edges: Annotated[list[Edge], Field(max_length=MAX_PROJECT_EDGES)] = Field(default_factory=list)

    exploration_map: ExplorationMap | None = None
    atlas_world: dict | None = None
    # Server-side provenance. The detailed audit is read on demand, never per frame.
    outline_decisions: list[dict] = Field(default_factory=list)

    def _nodes_by_id(self) -> dict[str, Node]:
        return {node.id: node for region in self.regions for node in region.nodes}

    def ancestor_index(self) -> dict[str, tuple[Node, ...]]:
        """One index per traversal. The validated graph has no cycles."""
        nodes = self._nodes_by_id()
        paths = {}
        for key in nodes:
            pending = []
            cursor = key
            while cursor not in paths:
                parent = nodes[cursor].parent_id
                if parent is None:
                    paths[cursor] = ()
                    break
                pending.append(cursor)
                cursor = parent
            for child in reversed(pending):
                paths[child] = (*paths[cursor], nodes[cursor])
                cursor = child
        return paths

    def ancestors(self, node_id: str) -> list[Node]:
        """Return the ancestors from the root through the immediate parent."""
        nodes = self._nodes_by_id()
        chain = []
        parent_id = nodes[node_id].parent_id
        while parent_id is not None:
            parent = nodes[parent_id]
            chain.append(parent)
            parent_id = parent.parent_id
        return list(reversed(chain))

    def direct_children(self, node_id: str) -> list[Node]:
        """Return direct children in project order. Unknown node IDs raise KeyError."""
        nodes = self._nodes_by_id()
        if node_id not in nodes:
            raise KeyError(node_id)
        return [node for node in nodes.values() if node.parent_id == node_id]

    def node_counts_by_level(self) -> dict[NodeLevel, int]:
        counts = Counter(node.level for node in self._nodes_by_id().values())
        return {level: counts[level] for level in NODE_LEVEL_ORDER}

    def _validate_hierarchy(self, nodes: dict[str, Node]) -> None:
        parents = {node.id: node.parent_id for node in nodes.values() if node.parent_id is not None}
        for child_id, parent_id in parents.items():
            if parent_id == child_id:
                raise ValueError(f"Node {child_id} cannot be its own parent")
            if parent_id not in nodes:
                raise ValueError(f"Parent {parent_id} of node {child_id} does not exist in this project")
            if nodes[child_id].level == "domain":
                raise ValueError(f"Domain node {child_id} cannot have a parent")

        checked = set()
        for child_id in parents:
            chain = set()
            current = child_id
            while current in parents and current not in checked:
                if current in chain:
                    raise ValueError(f"Node hierarchy contains a cycle involving {current}")
                chain.add(current)
                current = parents[current]
            checked.update(chain)

        for child_id, parent_id in parents.items():
            if self.hierarchy_version == 2 and nodes[parent_id].level == nodes[child_id].level == "section":
                continue
            if _NODE_LEVEL_RANK[nodes[parent_id].level] >= _NODE_LEVEL_RANK[nodes[child_id].level]:
                raise ValueError(f"Parent {parent_id} must have a higher level than node {child_id}")

    @model_validator(mode="after")
    def valid_graph(self):
        region_ids = {region.id for region in self.regions}
        if len(region_ids) != len(self.regions):
            raise ValueError("Region IDs must be unique")
        nodes = self._nodes_by_id()
        node_ids = set(nodes)
        if len(nodes) != sum(len(region.nodes) for region in self.regions):
            raise ValueError("Node IDs must be unique")
        self._validate_hierarchy(nodes)
        for node in nodes.values():
            if node.lesson and any(page.next_node_id and
                                   (page.next_node_id not in node_ids or page.next_node_id == node.id)
                                   for page in node.lesson.pages):
                raise ValueError("Lesson links must target a different existing knowledge node")
        connections = set()
        for edge in self.edges:
            direction = (edge.source, edge.target)
            if edge.source not in node_ids or edge.target not in node_ids or edge.source == edge.target:
                raise ValueError("Edge must link two different existing nodes")
            if direction in connections:
                raise ValueError("Duplicate edge")
            connections.add(direction)
        if self.exploration_map:
            maps = [self.exploration_map]
            map_ids = set()
            placed = set()
            while maps:
                current = maps.pop()
                if current.id in map_ids or not (current.children or current.node_ids):
                    raise ValueError("Exploration maps must have unique IDs and content")
                map_ids.add(current.id)
                for node_id in current.node_ids:
                    if node_id not in node_ids or node_id in placed:
                        raise ValueError("Exploration maps must place each existing node once")
                    placed.add(node_id)
                maps.extend(current.children)
            if placed != node_ids:
                raise ValueError("Exploration map must include every knowledge node")
        return self


WorldDefinition = ProjectDefinition


class SourcePage(BaseModel):
    number: PageNumber
    text: str
    printed_number: int | None = None
    visual_only: bool = False
    media: list[Literal["figure", "table", "formula", "unknown"]] = Field(default_factory=list)


class CitationRef(BaseModel):
    quote: str | None = None
    lesson_page_id: Identifier | None = None
    material_id: Identifier
    filename: str
    format: Literal["example", "pdf", "pptx"]
    page: PageNumber


class Answer(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=6000)]
    citations: Annotated[list[CitationRef], Field(max_length=10)] = Field(default_factory=list)


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2800)]


class CreateSessionRequest(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)] | None = None


class RenameSessionRequest(BaseModel):
    title: ShortText


class SendMessageRequest(BaseModel):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1500)]
    node_id: Identifier | None = None
    page_id: Identifier | None = None


class ProgressRequest(BaseModel):
    action: Literal["open", "mark", "answer"]
    option: Annotated[int, Field(ge=0, le=4)] | None = None
