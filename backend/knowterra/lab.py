"""Bounded, server-executed programs for interactive lesson demonstrations."""

from collections import deque
import json
from typing import Annotated, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, StringConstraints, model_validator

from .interaction_coaching import InteractionSpec


LabId = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]{0,47}$")]
LabLabel = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class LabData(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class LabNode(LabData):
    id: LabId
    label: LabLabel


class LabEdge(LabData):
    source: LabId
    target: LabId


class ChainInsert(LabData):
    kind: Literal["chain-insert"]
    nodes: Annotated[list[LabNode], Field(min_length=1, max_length=15)]
    head: LabId
    links: Annotated[list[LabEdge], Field(max_length=14)]
    after: LabId
    inserted: LabNode
    options: Annotated[list[LabId | None], Field(min_length=2, max_length=4)]


class BreadthFirst(LabData):
    kind: Literal["bfs"]
    nodes: Annotated[list[LabNode], Field(min_length=1, max_length=12)]
    links: Annotated[list[LabEdge], Field(max_length=36)]
    directed: bool
    start: LabId
    predict_after: LabId
    options: Annotated[list[Annotated[list[LabId], Field(max_length=12)]], Field(min_length=2, max_length=4)]


class LabCheckpoint(BaseModel):
    question: str
    options: list[str]
    answer_index: int
    explanation: str

    @model_validator(mode="after")
    def unique_display_options(self):
        if len(set(self.options)) != len(self.options):
            raise ValueError("预测选项显示后必须彼此可区分。")
        return self


class LabFrame(BaseModel):
    id: str
    text: str
    nodes: list[LabNode]
    links: list[LabEdge]
    focus: list[LabId] = Field(default_factory=list)
    queue: list[LabId] = Field(default_factory=list)
    visited: list[LabId] = Field(default_factory=list)
    checkpoint: LabCheckpoint | None = None


def _graph(nodes: list[LabNode], links: list[LabEdge], directed: bool = True) -> dict[str, LabNode]:
    index = {node.id: node for node in nodes}
    if len(index) != len(nodes):
        raise ValueError("节点 ID 必须唯一。")
    pairs = set()
    for link in links:
        a, b = link.source, link.target
        edge = (a, b) if directed else tuple(sorted((a, b)))
        if a not in index or b not in index or a == b or edge in pairs:
            raise ValueError("连线端点必须存在，且连线不能重复或指向自身。")
        pairs.add(edge)
    return index


def _names(index: dict[str, LabNode]) -> dict[str, str]:
    labels = [node.label for node in index.values()]
    return {key: f"{node.label}（{key}）" if labels.count(node.label) > 1 or node.label in {"∅", "空队列"} else node.label
            for key, node in index.items()}


Option = TypeVar("Option")


def _answer(options: list[Option], answer: Option) -> int:
    if options.count(answer) != 1 or any(option in options[:i] for i, option in enumerate(options)):
        raise ValueError("预测选项必须互不相同，且恰好包含一个由程序得出的答案。")
    return options.index(answer)


def _chain(program: ChainInsert) -> list[LabFrame]:
    index = _graph(program.nodes, program.links)
    following = {edge.source: edge.target for edge in program.links}
    if program.head not in index or program.after not in index or program.inserted.id in index:
        raise ValueError("头节点和插入位置必须存在，新节点的 ID 必须未被使用。")
    if len(following) != len(program.links):
        raise ValueError("单链表节点至多有一个后继。")
    ordered = []
    next_id = program.head
    while next_id is not None:
        if next_id in ordered:
            raise ValueError("单链表不能有环。")
        ordered.append(next_id)
        next_id = following.get(next_id)
    if len(ordered) != len(index):
        raise ValueError("所有链表节点都必须能从头节点到达。")

    after = program.after
    new_id = program.inserted.id
    old_next = following.get(after)
    index[new_id] = program.inserted
    if any(option is not None and option not in index for option in program.options):
        raise ValueError("预测选项必须引用已有节点、待插入节点或空指针。")
    name = _names(index)
    after_label = name[after]
    new_label = name[new_id]
    tail = name[old_next] if old_next is not None else "∅"
    prefix = f"{new_label}.next 指向 {tail}。"
    explanation = f"先让 {new_label}.next 保存原后继 {tail}，再把 {after_label}.next 改成 {new_label}。"
    initial = [index[key] for key in ordered]
    new_edge = [LabEdge(source=new_id, target=old_next)] if old_next is not None else []
    remapped = [link for link in program.links if link.source != after]
    next_order = ordered.copy()
    next_order.insert(next_order.index(after) + 1, new_id)
    return [
        LabFrame(id="initial", nodes=initial, links=program.links, focus=[after],
                 text=f"从头节点起读链表。插入位置是 {after_label}，它原来的后继是 {tail}。"),
        LabFrame(id="save-successor", nodes=[*initial, program.inserted], links=[*program.links, *new_edge],
                 focus=[new_id], text=f"{prefix}{after_label}.next 仍指向 {tail}。",
                 checkpoint=LabCheckpoint(question=f"接下来完成插入后，{after_label}.next 指向谁？",
                                          options=[name[key] if key is not None else "∅" for key in program.options],
                                          answer_index=_answer(program.options, new_id), explanation=explanation)),
        LabFrame(id="relink", nodes=[index[key] for key in next_order],
                 links=[*remapped, *new_edge, LabEdge(source=after, target=new_id)],
                 focus=[after, new_id], text=f"{after_label}.next 现在指向 {new_label}。{prefix}"),
    ]


def _breadth_first(program: BreadthFirst) -> list[LabFrame]:
    index = _graph(program.nodes, program.links, program.directed)
    if program.start not in index or program.predict_after not in index:
        raise ValueError("起点与预测节点必须存在。")
    if any(len(set(option)) != len(option) or not set(option) <= index.keys() for option in program.options):
        raise ValueError("队列选项只能包含图中不重复的节点。")
    name = _names(index)
    neighbors: dict[str, list[str]] = {key: [] for key in index}
    for edge in program.links:
        neighbors[edge.source].append(edge.target)
        if not program.directed:
            neighbors[edge.target].append(edge.source)
    queue = deque([program.start])
    discovered = {program.start}
    visited = []
    frames = [LabFrame(id="initial", nodes=program.nodes, links=program.links, focus=[program.start],
                       queue=list(queue), text=f"将起点 {name[program.start]} 入队并标记为已发现。")]
    while queue:
        current = queue.popleft()
        added = []
        for neighbor in neighbors[current]:
            if neighbor not in discovered:
                discovered.add(neighbor)
                queue.append(neighbor)
                added.append(neighbor)
        visited.append(current)
        queue_label = " → ".join(name[item] for item in queue) or "空队列"
        added_label = "、".join(name[item] for item in added)
        description = f"{name[current]} 出队。"
        description += f"依次将 {added_label} 入队。" if added else "没有尚未发现的邻点。"
        if current == program.predict_after:
            frames[-1].checkpoint = LabCheckpoint(
                question=f"处理完 {name[current]} 后，从队首到队尾的顺序是什么？",
                options=[" → ".join(name[key] for key in option) or "空队列" for option in program.options],
                answer_index=_answer(program.options, list(queue)),
                explanation=f"{description}此时为 {queue_label}。",
            )
        frames.append(LabFrame(id=f"process-{current}", nodes=program.nodes, links=program.links,
                               focus=[current, *added], queue=list(queue), visited=visited.copy(),
                               text=f"{description}当前队列为 {queue_label}。"))
    if program.predict_after not in discovered:
        raise ValueError("预测节点必须能从起点到达。")
    return frames


class LabSpec(LabData):
    version: Literal[1]
    program: Annotated[ChainInsert | BreadthFirst, Field(discriminator="kind")]


class LabBlock(LabData):
    type: Literal["lab"]
    title: LabLabel
    spec: Annotated[LabSpec | InteractionSpec, Field(discriminator="version")]
    _frames: list[LabFrame] = PrivateAttr(default_factory=list)

    @model_validator(mode="after")
    def compile_frames(self):
        if isinstance(self.spec, InteractionSpec):
            self.spec.compiled()
            return self
        program = self.spec.program
        self._frames = _chain(program) if isinstance(program, ChainInsert) else _breadth_first(program)
        return self

    def public_payload(self) -> dict:
        if isinstance(self.spec, InteractionSpec):
            return json.loads(self.spec.compiled())
        program = self.spec.program
        return {"type": self.type, "title": self.title, "view": program.kind,
                "directed": program.directed if isinstance(program, BreadthFirst) else True,
                "frames": [frame.model_dump(mode="json") for frame in self._frames]}
