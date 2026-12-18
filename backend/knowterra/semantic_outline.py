"""Identify explicit teaching units before inference and audit the returned knowledge tree.

Only numbered chapter headers can join files. A file without such a header is
an inference context, never an instruction to invent a chapter named after it.
"""
from collections import defaultdict
from dataclasses import dataclass, field
import json
import re
import unicodedata

from .schema import MAX_REGION_NODES, SourcePage
from .store import MaterialRecord

_CHAPTER = re.compile(
    r"^(?:chapter\s*(\d{1,3})\b(?!\.\d)|第\s*([零〇一二三四五六七八九十百两\d]+)\s*章)"
    r"[\s.:：、\-]*(.{1,78})$", re.I)
_SECTION = re.compile(r"^(\d{1,2}(?:\.\d{1,2}){1,3})[、.:\s]+([^\d\s].{0,76})$")
_PAGE = re.compile(r"(?:第\s*)?\d+\s*(?:[–—~至\-]\s*\d+\s*)?[页张](?!表|量|面置换)|(?:pages?|slides?)\s*\d+", re.I)
_FILE = re.compile(r"^(?:chapter|unit|section|part|课件|章节|第)\s*[\d_.\- ]+(?:章|节|部分|new)?$", re.I)
_GENERIC = {"概述", "内容", "知识点", "课程内容", "章节目录", "本章内容", "课件", "目录", "导览", "overview"}


def norm(value):
    return re.sub(r"[\s，,。·：:()（）]", "", unicodedata.normalize("NFKC", value)).casefold()


def heading_key(text):
    # Keep numeric separators and operators meaningful (e.g. 1.11 vs 11.1).
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", text)).strip().casefold()


def chapter_header(text):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    hits = []
    for i, line in enumerate(lines):
        if re.fullmatch(r"chapter\s*\d{1,3}|第\s*[零〇一二三四五六七八九十百两\d]+\s*章", line, re.I):
            if i + 1 >= len(lines) or _SECTION.fullmatch(lines[i + 1]):
                continue
            line += " " + lines[i + 1]
        match = _CHAPTER.fullmatch(line)
        if not match or re.search(r"[,，。；;]$|^(?:介绍了|讲过|中提到|所述)", match[3]):
            continue
        if re.search(r"[^\W\d_]", match[3]):
            hits.append((match[1] or match[2], match[3].strip()))
    # A contents overview may enumerate multiple chapters. It is not a boundary.
    return hits[0] if len(hits) == 1 else None


@dataclass
class Unit:
    header: tuple[str, str] | None
    pages: dict[int, tuple[MaterialRecord, SourcePage]] = field(default_factory=dict)

    @property
    def title(self):
        return self.header[1] if self.header else "按正文识别主题"

    @property
    def section_titles(self):
        result, other = {}, {}
        for _, page in self.pages.values():
            hits = [m for line in page.text.splitlines() if (m := _SECTION.fullmatch(line.strip()))]
            # Isolated decimals and repeated page titles are unreliable as an index.
            if len({m[1] for m in hits}) >= 2 or (hits and chapter_header(page.text)):
                for m in hits:
                    if len(m[0]) <= 80:
                        result.setdefault(heading_key(m[0]), m[0])
            # Short contents lists on chapter cards can have no numbering at all.
            lines = [v.strip() for v in page.text.splitlines() if v.strip() and not v.strip().isdigit()]
            contents = {"目录", "本章目录", "本章内容", "本节内容", "contents", "outline"}
            header = chapter_header(page.text)
            if not (header or (lines and lines[0].casefold() in contents)):
                continue
            items = [v for v in lines if not _CHAPTER.fullmatch(v) and v.casefold() not in contents
                     and not (header and v == header[1]) and not re.fullmatch(
                         r"chapter\s*\d{1,3}|第\s*[零〇一二三四五六七八九十百两\d]+\s*章", v, re.I)]
            if 2 <= len(items) <= 32 and all(
                    len(v) <= 80 and re.search(r"[^\W\d_]", v)
                    and not re.search(r"[。；;{}=]|https?://", v) for v in items):
                for item in items:
                    other.setdefault(heading_key(item), item)
        # Some decks repeat the whole unnumbered outline with the current
        # section expanded. Require an exact complete prefix and the same
        # expansion on separate slides. A lone body list is not a directory.
        known = other | result
        if self.header and len(known) >= 3:
            repeats = defaultdict(set)
            for material, page in self.pages.values():
                lines = [v.strip() for v in page.text.splitlines() if v.strip() and not v.strip().isdigit()]
                if lines and heading_key(lines[0]) == heading_key(self.title):
                    lines = lines[1:]
                if [heading_key(s) for s in lines[:len(known)]] != list(known):
                    continue
                extra = tuple(lines[len(known):])
                if 2 <= len(extra) <= 16 and all(
                        len(s) <= 80 and re.search(r"[^\W\d_]", s)
                        and not re.search(r"[。；;{}=]|https?://", s) for s in extra):
                    repeats[extra].add((material.id, page.number))
            for extra, pages in repeats.items():
                if len(pages) > 1:
                    for item in extra:
                        known.setdefault(heading_key(item), item)
        return list(known.values())


def teaching_units(index):
    files = defaultdict(list)
    for seq, (material, page) in index.items():
        files[material.id].append((seq, material, page))
    units = []
    groups = {}
    for rows in files.values():
        current = None
        preface = {}
        for seq, material, page in rows:
            header = chapter_header(page.text)
            if header:
                key = header[0], norm(header[1])
                if key not in groups:
                    groups[key] = Unit(header)
                    units.append(groups[key])
                current = groups[key]
                if preface:
                    current.pages.update(preface)
                    preface.clear()
            (current.pages if current else preface)[seq] = material, page
        if preface:
            units.append(Unit(None, preface))
    return units


def guide(unit):
    hint = (f"课件原章 {unit.header[0]} {unit.title}。保留原章概念，标题用中文，原术语可放摘要。"
            if unit.header else "未检测到可靠章界。根据正文识别独立主题和原有分类。")
    sections = json.dumps(unit.section_titles, ensure_ascii=False)
    return (hint +
            f"正文中检测到的目录项为 {sections}。"
            "按原分类给对应节点附 headings 数组，逐字填写目录项。同一编号不同名称分别核对。"
            "引用只使用主来源编号，编号与文件名不能成为标题。")


def audit(definition, unit, *, require_all):
    """Use canonical source pairs, not page numbers shared by multiple files."""
    index = unit.pages
    nodes = definition._nodes_by_id()
    filenames = {m.filename.casefold() for m, _ in index.values()}
    stems = {name.rsplit(".", 1)[0] for name in filenames}
    from .teaching import reference_only
    archived = {(m.id, p.number) for m, p in index.values() if reference_only(p)}
    archived.update((r.material_id, r.page) for r in definition.reference_pages)
    # A stand-alone erratum has its own provenance. A mixed teaching page
    # still needs a real target even when we successfully extracted an edit.
    archived.difference_update((c.material_id, c.page) for c in definition.source_corrections)
    claimed = archived | {(c.material_id, c.page) for c in definition.source_corrections if c.standalone}
    used = {}
    known = {heading_key(s): s for s in unit.section_titles}
    detailed = set()
    chapter_in_unit = bool(unit.header)
    siblings = set()
    for region in definition.regions:
        if (_PAGE.search(region.title) or region.title.lower().endswith((".pptx", ".pdf"))
                or _FILE.fullmatch(region.title)):
            raise ValueError(f"请用知识概念命名区域「{region.title}」")
    for node in nodes.values():
        if len(node.outline_headings) > 1:
            raise ValueError(f"不同目录目标不能都塞入「{node.title}」，每项需有独立归属")
        title = node.title.strip()
        key = norm(title)
        if (_PAGE.search(title) or _FILE.fullmatch(title) or key in _GENERIC
                or title.casefold() in filenames or title.lower().endswith((".pptx", ".pdf"))
                or (title.casefold() in stems and re.search(r"chapter|part|[_.]\d", title, re.I))):
            raise ValueError(f"请把「{title}」改为具体知识概念，禁止文件名、页段或空栏目")
        parent = nodes.get(node.parent_id)
        if parent and norm(parent.title) == key:
            raise ValueError(f"父子同名「{title}」，合并重复层并保留出处")
        sibling = node.parent_id, key
        if (node.parent_id or require_all) and sibling in siblings:
            raise ValueError(f"同类下有重复节点「{title}」，区分独立目标或合并引用")
        siblings.add(sibling)
        claimed.update((ref.material_id, ref.page) for ref in node.source_refs)
        if node.level in {"section", "leaf"}:
            detailed.update((ref.material_id, ref.page) for ref in node.source_refs)
        for heading in node.outline_headings:
            original = heading_key(heading)
            if original not in known:
                raise ValueError(f"原目录中找不到「{heading}」，请按原文填写 headings")
            if original in used:
                raise ValueError(f"目录「{heading}」重复挂载，请只关联一个主节点")
            if node.level == "domain" or (node.level == "chapter" and len(known) > 1 and chapter_in_unit):
                raise ValueError(f"请将「{heading}」绑定到本章中的具体目标")
            used[original] = node.id
    if require_all:
        children = defaultdict(list)
        for node in nodes.values():
            children[node.parent_id].append(node)
        for key, group in children.items():
            if key is None or len(group) != 1:
                continue
            parent, child = nodes[key], group[0]
            if (not parent.outline_headings and norm(parent.summary) == norm(child.summary)
                    and parent.source_refs == child.source_refs):
                raise ValueError(f"「{parent.title}」没有独立目标，请去除重复入口或说明两级的区别")
    # Numeric parent paths are authoritative only when the prefix is unambiguous.
    indexed = defaultdict(set)
    for heading, node_id in used.items():
        if match := (_SECTION.fullmatch(known[heading]) or re.match(r"^(\d+)[.、]\s*\D", known[heading])):
            indexed[match[1]].add(node_id)
    ancestors = definition.ancestor_index()
    for number, ids in indexed.items():
        prefix = number.rpartition(".")[0]
        if len(indexed.get(prefix, ())) == 1:
            parent_id = next(iter(indexed[prefix]))
            for child_id in ids:
                if not any(a.id == parent_id for a in ancestors[child_id]):
                    raise ValueError(f"请保留原分类：{number} 必须属于 {prefix}")
    # A repeated directory entry still needs only one owner, not one per slide.
    if require_all or known:
        missing = [title for name, title in known.items() if name not in used]
        if missing:
            raise ValueError("原目录未绑定，请保留各分类并填写 headings：" + "、".join(missing))
        absent = [str(k) for k, (mat, p) in index.items() if (mat.id, p.number) not in claimed]
        if not absent and not detailed and len(index) > 1:
            raise ValueError("仅有导览，请按正文补充可学习的具体知识点")
        # A diagram or executable example cannot be accounted for just by
        # listing it in the course introduction.
        for k, (mat, page) in index.items():
            pair = (mat.id, page.number)
            if pair in detailed or pair in archived or pair not in claimed:
                continue
            if page.visual_only or re.search(r"(?m)^\s*(?:def \w+\(|#include|class \w+\s*[:{]|"
                                             r"(?:int|void|bool) \w+\s*\()|\\(?:frac|sum)\b", page.text):
                raise ValueError(f"来源 {k} 的图、公式或代码需要关联到具体知识点")
        if absent:
            raise ValueError("来源未归属，按内容补充对应知识点或出处：" + ",".join(absent))


def knowledge_domains(raw, chapters, ownership, course_titles):
    """Accept only supported families. Unassigned chapters stay independent.

    Each family cites a real target from every member. A dependency, a repeated
    name or a shared filename alone does not establish containment.
    """
    blocked = {norm(t) for t in course_titles} | {norm(c.title) for c in chapters.values()}
    rank = {key: i for i, key in enumerate(chapters)}
    candidates = []
    counts = defaultdict(int)
    labels = defaultdict(int)
    for proposal in raw if isinstance(raw, list) else []:
        if not isinstance(proposal, dict):
            continue
        ids = proposal.get("chapter_ids")
        if not isinstance(ids, list) or not ids or not all(isinstance(k, str) and k in rank for k in ids):
            continue
        if len(ids) == 1:
            # An explicit independent assignment conflicts with any family claim.
            counts[ids[0]] += 1
            continue
        name, summary = proposal.get("title"), proposal.get("summary")
        evidence = proposal.get("evidence_ids")
        if (proposal.get("relation") not in ("shared_concept", "shared_problem")
                or not isinstance(name, str) or not 0 < len(name.strip()) <= 80
                or norm(name) in blocked | _GENERIC or _PAGE.search(name) or _FILE.fullmatch(name)
                or not isinstance(summary, str) or not 0 < len(summary.strip()) <= 1800
                or norm(summary) == norm(name) or len(set(ids)) != len(ids)
                or not isinstance(evidence, list) or not all(isinstance(k, str) and k in ownership for k in evidence)
                or {ownership[k] for k in evidence} != set(ids)):
            continue
        members = sorted(ids, key=rank.get)
        evidence_by_chapter = {ownership[k]: k for k in evidence}
        candidates.append((name.strip(), summary.strip(), members, evidence_by_chapter))
        labels[norm(name)] += 1
        for key in members:
            counts[key] += 1

    # Reject conflicting assignments as a whole, independent of model order.
    result = []
    for name, summary, members, evidence in sorted(candidates, key=lambda item: rank[item[2][0]]):
        if labels[norm(name)] == 1 and all(counts[key] == 1 for key in members):
            result.append(dict(title=name, summary=summary, chapter_ids=members,
                               evidence_ids=[evidence[key] for key in members]))
    return result


def pack_regions(raw):
    """Storage partitions are invisible to the knowledge graph. No synthetic parents."""
    packed = []
    occupied = {r["id"] for r in raw}
    for region in raw:
        nodes = region["nodes"]
        if len(nodes) <= MAX_REGION_NODES:
            packed.append(region)
            continue
        for start in range(0, len(nodes), MAX_REGION_NODES):
            key = region["id"]
            if start:
                counter = len(packed)
                while f"storage-{counter}" in occupied:
                    counter += 1
                key = f"storage-{counter}"
                occupied.add(key)
            packed.append(dict(region, id=key, nodes=nodes[start:start + MAX_REGION_NODES]))
    return packed
