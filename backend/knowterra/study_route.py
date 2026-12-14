"""A stable teaching route, independent of spatial containment and job state."""
from __future__ import annotations

import re
import unicodedata
from collections import defaultdict

from .teaching import can_teach


def lecture(text):
    heading = unicodedata.normalize("NFKC", text).strip()
    match = re.match(r"^(?:第\s*)?([一二三四五六七八九十零〇两\d]{1,4})\s*([讲章课节])", heading)
    if not match:
        return None
    number, unit = match.groups()
    if number.isdecimal():
        return unit, int(number)
    if any(c.isdecimal() for c in number):
        return None
    digits = "零一二三四五六七八九"
    number = number.replace("两", "二").replace("〇", "零")
    tens, _, ones = number.partition("十")
    if len(tens) > 1 or len(ones) > 1 or "十" in ones:
        return None
    if "十" in number:
        return unit, digits.index(tens or "一") * 10 + digits.index(ones or "零")
    return unit, digits.index(number)


def lecture_order(materials):
    """Use explicit, comparable lecture headings only. Never rely on upload timestamps."""
    numbers = {}
    for m in materials:
        title = m.pages[0].text.strip().splitlines() if m.pages else []
        value = lecture(title[0]) if title else None
        numbers[m.id] = value or lecture(m.filename)
    if (len(numbers) < 2 or not all(numbers.values()) or len(set(numbers.values())) != len(numbers)
            or len({item[0] for item in numbers.values()}) != 1):
        return {}
    return {key: value[1] for key, value in numbers.items()}


def study_route(project):
    nodes = {k: n for k, n in project._nodes_by_id().items() if can_teach(n)}
    positions = {key: i for i, key in enumerate(nodes)}
    stages = project.lecture_order
    material_ids = {r.material_id for n in nodes.values() for r in n.source_refs}
    comparable = len(material_ids) == 1 or material_ids <= stages.keys()

    def rank(key):
        node = nodes[key]
        if comparable and node.source_refs:
            stage, page = min((stages.get(r.material_id, 0), r.page) for r in node.source_refs)
            return stage, page, positions[key]
        return 0, 0, positions[key]

    ordered = sorted(nodes, key=rank)
    before = defaultdict(set)
    after = defaultdict(set)
    hints = {}
    conflicts = set()
    parallel = defaultdict(list)
    candidates = []
    for edge in project.edges:
        a, b = edge.source, edge.target
        if a not in nodes or b not in nodes or a == b:
            continue
        if edge.relation == "parallel":
            parallel[a].append(b)
            parallel[b].append(a)
        elif edge.relation == "prerequisite" or (not edge.relation and "先修" in edge.label):
            candidates.append((0, a, b, edge.label))
        elif edge.relation in ("sequence", "application"):
            candidates.append((1, a, b, edge.label))

    # Reject the edge closing a cycle, never discard valid edges downstream of it.
    for priority, a, b, label in sorted(candidates, key=lambda row: row[0]):
        if a in before[b]:
            continue
        pending = [b]
        seen = set()
        while pending:
            current = pending.pop()
            if current in seen:
                continue
            seen.add(current)
            pending.extend(after[current] - seen)
        if a in seen or b in parallel[a]:
            conflicts.update((a, b))
            if a in seen or priority:
                continue
            parallel[a].remove(b)
            parallel[b].remove(a)
        if stages and rank(a)[0] > rank(b)[0] > 0:
            conflicts.update((a, b))
            if priority:
                continue
        before[b].add(a)
        after[a].add(b)
        hints.setdefault(b, label)

    result = []
    todo = set(ordered)
    while todo:
        current = next(key for key in ordered if key in todo and not (before[key] & todo))
        result.append(current)
        todo.remove(current)
    return dict(ids=result, reasons=hints, conflicts=sorted(conflicts),
                stages={k: rank(k)[0] for k in result if stages and rank(k)[0]},
                parallel={k: list(dict.fromkeys(v)) for k, v in parallel.items() if v})


def teaching_nodes(project):
    nodes = project._nodes_by_id()
    return [nodes[key] for key in study_route(project)["ids"]]
