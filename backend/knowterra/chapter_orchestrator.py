"""Resolve chapter scopes, order their nodes and audit already delivered explanations."""

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
import re
from typing import TypedDict

from .lesson_quality import claim_similarity, latex_fingerprint, normalized_text
from .lesson_status import effective_status
from .schema import FormulaBlock, LessonStatus, Node, ProjectDefinition, TextBlock


class GlossaryEntry(TypedDict):
    node_id: str
    title: str
    goal: str | None
    defined_terms: list[str]


class ChapterContext(TypedDict):
    chapter_glossary: list[GlossaryEntry]


def is_ready(node: Node) -> bool:
    return node.lesson is not None and effective_status(node.lesson) == LessonStatus.ready


def chapter_nodes(project: ProjectDefinition, chapter_id: str) -> list[Node]:
    """Resolve a chapter node first, falling back to a region with the given ID."""
    nodes = [node for region in project.regions for node in region.nodes]
    if any(node.id == chapter_id and node.level == "chapter" for node in nodes):
        children = defaultdict(list)
        for node in nodes:
            children[node.parent_id].append(node.id)
        descendants = set()
        pending = list(children[chapter_id])
        while pending:
            node_id = pending.pop()
            descendants.add(node_id)
            pending.extend(children[node_id])
        selected = [node for node in nodes if node.id in descendants]
    else:
        region = next((region for region in project.regions if region.id == chapter_id), None)
        if region is None:
            raise KeyError(chapter_id)
        selected = list(region.nodes)

    ids = {node.id for node in selected}
    remaining = dict.fromkeys(ids, 0)
    following = defaultdict(list)
    for edge in project.edges:
        if edge.source in ids and edge.target in ids:
            remaining[edge.target] += 1
            following[edge.source].append(edge.target)
    if not following:
        return selected

    ordered = []
    while remaining:
        next_node = next((node for node in selected if remaining.get(node.id) == 0), None)
        if next_node is None:
            return selected
        ordered.append(next_node)
        del remaining[next_node.id]
        for target in following[next_node.id]:
            remaining[target] -= 1
    return ordered


@dataclass(frozen=True)
class Definition:
    term: str
    prose: str
    fingerprint: str | None = None


_DEFINITION_MARKER = re.compile(r"定义|是什么|是指|指的是|称为|叫作|叫做|是一种|属于一种|所谓")
_NAMED_DEFINITION = re.compile(r"^([^，。；：]{2,35}?)(?:是指|指的是|是一种|属于一种|定义为)")


def _definitions(node: Node) -> list[Definition]:
    if not is_ready(node):
        return []
    found = []
    for page in node.lesson.pages:
        if page.kind != "formal" or page.placeholder or page.degraded:
            continue
        for block in page.blocks:
            if isinstance(block, FormulaBlock):
                found.append(Definition(block.title, block.text, latex_fingerprint(block.latex)))
            elif isinstance(block, TextBlock):
                named = _NAMED_DEFINITION.match(block.text)
                named_term = named[1].strip(" 「」") if named else next(
                    (title for title in (node.title, block.title)
                     if block.text.startswith((f"{title}是", f"{title}指"))), None
                )
                if named_term or _DEFINITION_MARKER.search(block.title + block.text):
                    found.append(Definition(named_term or block.title, block.text))
    return found


def chapter_glossary(nodes: Sequence[Node]) -> list[GlossaryEntry]:
    return [
        {"node_id": node.id, "title": node.title, "goal": node.lesson.goal,
         "defined_terms": list(dict.fromkeys(item.term for item in _definitions(node)))}
        for node in nodes if is_ready(node)
    ]


def detect_duplicate_definitions(nodes: Sequence[Node]) -> list[dict]:
    """Report repeated definitions in order, using normalized formulas or strong prose overlap."""
    previous: list[tuple[str, Definition]] = []
    duplicates = []
    reported = set()
    for node in nodes:
        definitions = _definitions(node)
        for item in definitions:
            for first_id, first in previous:
                if item.fingerprint and item.fingerprint == first.fingerprint:
                    score = 1.0
                elif min(len(normalized_text(item.prose)), len(normalized_text(first.prose))) >= 10:
                    score = claim_similarity(first.prose, item.prose)
                else:
                    continue
                signature = (node.id, normalized_text(first.term))
                if score < .82 or signature in reported:
                    continue
                reported.add(signature)
                duplicates.append({"term": first.term, "first_node_id": first_id, "duplicate_node_id": node.id,
                                   "overlap_score": round(score, 3),
                                   "suggestion": "引用前节定义，保留本节独有条件、例子和课件出处。"})
                break
        previous.extend((node.id, item) for item in definitions)
    return duplicates
