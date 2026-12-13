"""Source-first map checks. Inventory never consumes a node, a model draft or a fixture."""
from collections import Counter, defaultdict
import re
import unicodedata

from .semantic_outline import chapter_header, heading_key, teaching_units

_NUMBER = re.compile(r"^\s*(?:\d+(?:\.\d+){0,3}[.、:]?\s+|[（(]\d+[）)]\s*)")
_CONTENTS = {"目录", "本章目录", "本章内容", "本节内容", "contents", "outline"}
_CODE = re.compile(r"^\s*(?:#include|(?:def|class|public|private|void|int|bool|float|double|return|for|if|while)\b.*[;:({]|[\w.]+\(.*\);)")
_MATH = re.compile(r"\\(?:frac|sum|int|sqrt)|[∑∏√∫∂∇≤≥≠≈]|(?:[\w)\]]\s*=\s*[^=>])")
_ENUM = re.compile(r"^(?:[•▪➢●◆]|\d+\)|[（(]\d+[）)]|[一二三四五六七八九十]+、)")
_HEADING = re.compile(r"^(\d+(?:\.\d+){1,3})[.、:\s]+([^\d\s].{0,76})$")


def _clean(text):
    return _NUMBER.sub("", unicodedata.normalize("NFKC", text).strip().lstrip("•▪➢●◆ ")).strip(" ：:。. ")


def _key(text):
    return heading_key(_clean(text))


def _index_pages(materials):
    index = {i: pair for i, pair in enumerate(((m, p) for m in materials for p in m.pages), 1)}
    return teaching_units(index)


def _directory(lines, known):
    hits = [s for s in lines if heading_key(s) in known]
    if (lines and lines[0].casefold() in _CONTENTS) or len(hits) >= 2:
        return hits or lines[1:]
    return []


def inventory(materials):
    """At least one entry per retained source page. Signals are candidates, not recall."""
    entries = []
    for unit in _index_pages(materials):
        known = {heading_key(t) for t in unit.section_titles}
        for mat, page in unit.pages.values():
            seen = set()

            def add(kind, text, line=None, explicit=False):
                # One signal per medium and page, not one warning per code line.
                key = (kind, text if kind in {"concept", "heading"} else "")
                if key in seen or not text:
                    return
                seen.add(key)
                entries.append(dict(material_id=mat.id, page=page.number, kind=kind,
                                    text=text[:180], line=line, explicit=explicit))

            if page.visual_only:
                add("visual_only", "纯图页")
                continue
            lines = [s.strip() for s in page.text.splitlines()]
            useful = [s for s in lines if s and not s.isdecimal()]
            directory = _directory(useful, known)
            for kind in page.media:
                if kind == "table" and " | " in page.text:
                    continue
                add(kind, {"figure": "图片或绘图", "formula": "公式对象",
                           "table": "表格对象", "unknown": "媒体解析待确认"}[kind])
            for i, s in enumerate(lines, 1):
                if not s or s.isdecimal():
                    continue
                if s in directory:
                    add("heading", s, i)
                    continue
                if _CODE.search(s):
                    add("code", s, i)
                    continue
                if " | " in s:
                    add("table", s, i)
                    continue
                if _MATH.search(s) and not s.endswith(";"):
                    add("formula", s, i)
                if heading_key(s) in _CONTENTS or chapter_header(s):
                    continue
                if not directory and (s == useful[0] or _ENUM.match(s) or _HEADING.match(s)
                                      or re.fullmatch(r"[一-鿿]{3,18}", s)
                                      or re.match(r"^[^:：]{2,32}[:：]", s)):
                    if re.search(r"https?://", s, re.I) or "密码" in s:
                        continue
                    topic = re.split("[：:]", s, maxsplit=1)[0]
                    if re.match(r"^(?:知识点|主要内容|条件|性质|方法|分类|包括|概念)[：:]", s):
                        topic = s[len(topic)+1:]
                    # A conjunction inside a sentence is not a list of learning goals.
                    enumeration = ("、" in topic and len(topic) <= 42
                                   and not re.search("从|访问|如何|以及|过程|得到|是否", topic))
                    terms = re.split(r"[、；;]|(?<=\w)\s+/\s+(?=\w)", topic) if enumeration else [topic]
                    for term in terms:
                        term = _clean(term)
                        if term in {"问题", "分析", "解答", "解", "答案", "示例", "练习", "提示"}:
                            continue
                        if _ENUM.match(s) and "得到" in term:
                            term = term.split("得到")[-1]
                        explicit = enumeration or (bool(_ENUM.match(s)) and len(term) <= 10
                            and not re.search("是|为|的|其|若|从|实现|提出|结构|需要|问题|序列|使用|概念", term)
                            and not s.endswith(("：", ":")))
                        if 2 <= len(term) <= 80 and re.search(r"[^\W\d_]", term):
                            add("concept", term, i, explicit)
            if not seen:
                add("page", (useful or ["原页无可定位文字"])[0])
    return entries


def _bindings(materials, definition):
    by_page = defaultdict(list)
    for n in definition._nodes_by_id().values():
        for ref in n.source_refs:
            by_page[ref.material_id, ref.page].append(n)
        if not n.source_refs and materials:
            for page in n.source_pages:
                by_page[materials[0].id, page].append(n)
    return by_page


def _directory_state(materials, definition, items):
    directory = {(x["material_id"], x["page"]) for x in items if x["kind"] == "heading"}
    # Evidence may live on any descendant of a directory entry, but not on
    # another course's page with the same number or just on an overview.
    body = set()
    ancestors = definition.ancestor_index()
    for pair, nodes in _bindings(materials, definition).items():
        if pair not in directory:
            for n in nodes:
                body.add(n.id)
                body.update(a.id for a in ancestors[n.id])
    return directory, body


def mark_mentions(materials, definition):
    if not any(n.outline_headings for n in definition._nodes_by_id().values()):
        return
    items = inventory(materials)
    directory, body = _directory_state(materials, definition, items)
    for n in definition._nodes_by_id().values():
        if (n.outline_headings and n.id not in body and n.source_refs
                and all((r.material_id, r.page) in directory for r in n.source_refs)):
            prior = n.summary
            if not re.match(r"仅(?:目录)?提及", n.summary):
                n.summary = "仅目录提及 · " + n.outline_headings[0] + "。本项没有单独引用正文，需核对原课件。"
            definition.outline_decisions.append(dict(action="mention_only", target_id=n.id,
                reason="仅有目录引用，没有独立正文证据", previous_summary=prior,
                sources=[dict(id=n.id, title=n.title, refs=[r.model_dump() for r in n.source_refs])]))


def _matches(term, n):
    key = _key(term)
    if not key:
        return False
    if any(key == _key(x) for x in [n.title, *n.outline_headings]):
        return True
    if len(key) < 3:
        return False
    return bool(re.search(r"(?<![a-z0-9非不])" + re.escape(key) + r"(?![a-z0-9])", heading_key(n.summary)))


def course_audit(materials, definition, checklist=()):
    """Map coverage only. 'matched' means a named source + goal, never lesson quality.

    Optional independent human list uses material_id/page/text (verbatim snippet)
    and optional title (canonical target). An absent quote cannot certify a match.
    """
    items = inventory(materials)
    directory, body = _directory_state(materials, definition, items)
    pages = {(m.id, p.number): p for m in materials for p in m.pages}
    for row in checklist:
        pair = row["material_id"], row["page"]
        quote = row["text"]
        if not quote.strip() or pair not in pages or quote not in pages[pair].text:
            raise ValueError(f"核对清单未命中原文 {pair}")
        items.append(dict(material_id=pair[0], page=pair[1], kind="manual", text=quote,
                          title=row.get("title") or quote, line=None))
    by_page = _bindings(materials, definition)
    nodes = definition._nodes_by_id()
    headings = defaultdict(list)
    aliases = defaultdict(set)
    for d in definition.outline_decisions:
        if d["action"] == "merge":
            for source in d["sources"]:
                aliases[d["target_id"]].add(_key(source["title"]))
    # Limit heading lookups to the same source unit (a chapter may span files).
    unit_of = {(m.id, p.number): i for i,u in enumerate(_index_pages(materials))
               for m,p in u.pages.values()}
    for n in nodes.values():
        for h in n.outline_headings:
            for u in {unit_of.get((r.material_id, r.page)) for r in n.source_refs}:
                headings[u, heading_key(h)].append(n)

    findings = []
    for item in items:
        pair = item["material_id"], item["page"]
        kind, text = item["kind"], item["text"]
        targets = [n for n in by_page[pair] if n.level in {"section", "leaf"}]
        status, reason = "review", "原页有引用，尚不能自动判断内容"
        if kind == "heading":
            targets = headings[unit_of[pair], heading_key(text)]
            if not targets:
                status, reason = "uncovered", "原目录无对应节点"
            elif len(targets) > 1:
                status, reason = "duplicate", "目录存在多个归属"
            elif targets[0].id not in body:
                status, reason = "mention_only", "仅目录提及"
            else:
                status, reason = "matched", "原目录绑定且有非目录出处"
        elif not by_page[pair]:
            status, reason = "uncovered", "原页没有引用"
        elif not targets:
            if kind not in {"page", "concept", "figure", "unknown"}:
                status, reason = "uncovered", "只有导览引用，缺少具体学习目标"
            else:
                reason = "仅导览引用，需区分背景材料与独立目标"
        elif kind == "manual" and pair in directory:
            status, reason = "review", "证据位于目录页，请核对有无实质正文"
        elif kind in {"concept", "manual"}:
            term = item.get("title", text)
            matches = [n for n in targets if _matches(term, n) or _key(term) in aliases[n.id]]
            if len(matches) == 1:
                status, reason, targets = "matched", "同页目标命中", matches
            elif matches:
                status, reason, targets = "duplicate", "同一目标有多个候选归属", matches
            elif kind == "manual":
                status, reason = "uncovered", "独立清单目标未在对应页命中"
            elif item.get("explicit") and re.fullmatch(r"[一-鿿]{2,12}", term):
                status, reason = "uncovered", "原页列出的词项未在同页目标命中，请核对同义词和归属"
            else:
                reason = "原页词项未直接命中，需核对译名或遗漏"
        elif kind in {"figure","visual_only","table","formula","code","unknown"}:
            reason = "已定位原页，需核对图意、数值或步骤"
        findings.append(dict(**item, status=status, reason=reason, node_ids=[n.id for n in targets]))

    conflicts = []
    for u in _index_pages(materials):
        indexed = defaultdict(set)
        for value in u.section_titles:
            if match := _HEADING.match(value):
                indexed[match[1]].add(heading_key(match[2]))
        for mat, page in u.pages.values():
            if (mat.id, page.number) in directory:
                continue
            for line in page.text.splitlines():
                match = _HEADING.fullmatch(line)
                body_title = re.sub(r"\s*[(（]\d+[）)]$", "", match[2]) if match else ""
                if match and match[1] in indexed and heading_key(body_title) not in indexed[match[1]]:
                    conflicts.append(dict(material_id=mat.id, page=page.number, text=line,
                                          expected=sorted(indexed[match[1]]), reason="同编号目录与正文标题不一致"))
    duplicate_names = defaultdict(list)
    for n in nodes.values():
        duplicate_names[_key(n.title)].append(n)
    duplicates = [dict(title=group[0].title, node_ids=[n.id for n in group],
                       reason="同名不同路径，保留并核对语境" if len({n.parent_id for n in group}) > 1
                       else "同级重名，需确认重复")
                  for group in duplicate_names.values() if len(group)>1]
    return dict(materials=[dict(material_id=m.id, filename=m.filename) for m in materials],
                pages=len(pages), referenced_pages=len(pages.keys() & by_page.keys()),
                counts=dict(Counter(x["status"] for x in findings)), items=findings, conflicts=conflicts,
                duplicate_candidates=duplicates, decisions=definition.outline_decisions)
