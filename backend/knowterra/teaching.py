"""Source identity, teaching roles and pre-writing checks shared by import and repair."""
from __future__ import annotations

from collections import defaultdict
from difflib import SequenceMatcher
import re
import unicodedata

from .schema import SourceRef
from .source_corrections import correction_index, correction_issue

REVISION = "teaching-2"
_FOOTER = re.compile(r"(?:^|\n)[^\n]{0,65}?\s+(\d{1,5})\s*/\s*\d{1,5}\s*$")
_META = re.compile(r"课程(导览|封面|基本信息|信息)|封面(信息|四要素|署名)|授课教师|课件年份|目录导览|致谢")
_CONTENT = re.compile(r"[=∫∑→≤≥？?]|定义|定理|证明|例[题子]|设计|方法|原理|如何|条件|求解|计算[：:]|(?:def|class)\s+\w+")
_CONFLICT = re.compile(r"(?:本页|该页|此页|原文|课件|材料|出处|当前页).{0,90}?"
                       r"(?:未(?:出现|提供|涉及|给出)|不(?:含|对应|属于|涉及|是)|而非|并非|错配|错位|无法支持)")


def compact(text):
    # Some PDF fonts emit the combining negation stroke before its equals sign.
    # Keep inequality distinct from equality. Never rewrite the displayed source.
    text = re.sub(r"(?<!\S)\u0338=", "≠", text)
    return re.sub(r"[\s，。、,:：;；“”‘’\\{}]", "", unicodedata.normalize("NFKC", text).casefold()).replace("−", "-")


def annotate_pages(materials):
    for material in materials:
        for page in material.pages:
            if match := _FOOTER.search(page.text):
                page.printed_number = int(match[1])


def reference_only(page):
    """Conservative positive evidence. Never infer a cover just from page number."""
    if page.visual_only or any(k in page.media for k in ("formula", "table")):
        return False
    text = _FOOTER.sub("", page.text).strip()
    lines = [s.strip() for s in text.splitlines() if s.strip()]
    if not lines or _CONTENT.search(text) or re.search(r"是指|称为|意味着|由于|因此|则有|等于", text):
        return False
    if re.fullmatch(r"(?:感谢(?:聆听|观看|大家)|谢谢(?:大家|聆听)?|致谢|thank you|thanks|目录|课程安排)[！!。. ]*", text, re.I):
        return True
    if re.fullmatch(r"(?:本章|课程)?目录|提纲|contents", lines[0], re.I):
        return all(len(s) <= 35 and not re.search(r"[。；]", s) for s in lines[1:])
    signature = re.search(r"授课(?:教师|老师|人)|主讲|任课教师|讲师|教授|大学|学院|学校|讲授人", text)
    stamp = re.search(r"(?:19|20)\d\d\s*(?:年|[./-]\d+|$)|学年|学期", text)
    return bool(len(lines) <= 7 and len(text) < 165 and signature and
                (stamp or re.search(r"授课教师|主讲|任课教师", text)) and
                not re.search(r"[。；]|[:：].{12,}", text))


def archival_decisions(proposals, index):
    """Validate the model's page-level decisions against this unit, never a filename."""
    if not isinstance(proposals, list):
        return []
    result = {}
    for item in proposals:
        if not isinstance(item, dict) or type(item.get("source")) is not int or item["source"] not in index:
            continue
        mat, page = index[item["source"]]
        role = item.get("role")
        if role not in ("credits", "navigation", "administration", "divider"):
            continue
        quote = compact(str(item.get("quote") or ""))
        text = _FOOTER.sub("", page.text).strip()
        # One model call should be enough for ordinary front matter. Protect
        # instructional passages, questions, visual evidence and worked examples.
        if (not quote or quote not in compact(text) or not str(item.get("reason") or "").strip()
                or page.visual_only or any(k in page.media for k in ("table", "formula"))
                or len(text) > 350 or re.search(r"[=∫∑→≤≥？?]|(?:def|class)\s+\w+|例如|例题|练习[:：]|证明[:：]", text)):
            continue
        if role == "divider" and (len(text) > 48 or len(text.splitlines()) > 2):
            continue
        if any(len(x.strip()) > 50 or re.search(r"[；。]|是指|称为|意味着|由于|因此|则有|等于", x)
               for x in text.splitlines()):
            continue
        if role == "credits" and len(text.splitlines()) > 9:
            continue
        result[mat.id, page.number] = SourceRef(material_id=mat.id, page=page.number)
    return list(result.values())


def key(ref):
    return ref.material_id, ref.page


def source_index(materials):
    return {(m.id, p.number): p for m in materials for p in m.pages}


def can_teach(node):
    return node.teaching_role in (None, "lesson")


def set_refs(node, refs):
    node.source_refs = refs
    node.source_pages = list(dict.fromkeys(r.page for r in refs))


def _support(text, claim):
    # Only use long contiguous matches as *candidates*, not semantic proof.
    if not text or not claim:
        return 0
    return SequenceMatcher(None, text[:6000], claim, autojunk=False).find_longest_match().size


def binding(node, pages):
    """Return (preferred key, problem). Only an unambiguous quotation can move a page."""
    bound = {key(r) for r in node.source_refs}
    if not bound:
        return None, ""
    if not bound <= pages.keys():
        return None, "引用页不存在"
    if all(reference_only(pages[k]) for k in bound):
        return None, "只有课程资料"
    quote = compact(node.anchor)
    if len(quote) >= 4:
        if any(quote in compact(pages[k].text) for k in bound):
            return None, ""
        if all(pages[k].visual_only for k in bound):
            return None, ""
        mids = {k[0] for k in bound}
        matches = [k for k, p in pages.items() if k[0] in mids and quote in compact(p.text) and not reference_only(p)]
        if len(matches) == len(bound) == 1 and len(quote) >= 6:
            return matches[0], "引文唯一匹配其他物理页"
        return None, "原文短引与出处不一致"
    if len(bound) != 1:
        return None, ""
    current = next(iter(bound))
    page = pages[current]
    if page.visual_only:
        return None, ""
    summary = compact(node.summary)[:400]
    body = compact(_FOOTER.sub("", page.text))
    here = _support(body, summary)
    # Legacy nodes without quotes: ambiguous matches need corroboration.
    for k, other in pages.items():
        if k[0] != current[0] or abs(k[1] - current[1]) != 1 or reference_only(other):
            continue
        there = _support(compact(_FOOTER.sub("", other.text)), summary)
        if there >= max(7, here + max(4, here // 3)):
            return None, "相邻页更符合教学目标"
    return None, ""


def evidence_issue(node, details, claim=""):
    from .lesson_logic import logic_error
    for statement in (node.title, node.summary, claim, *details):
        if issue := logic_error(statement):
            return issue
    if re.search(r"辨析|对比|区别|辨别|比较|区分", node.title):
        return ""
    if any(_CONFLICT.search(s) and compact(node.title) in compact(s) for s in [*details, claim]):
        return "证据明确否认当前教学目标"
    if _META.search(node.title + node.summary) and _META.search(claim) and not _CONTENT.search(node.title):
        return "目标仅要求记忆课程资料"
    return ""


def classify(definition, pages):
    """Assign roles without changing containment. Keep material references recoverable."""
    nodes = definition._nodes_by_id()
    parents = {n.parent_id for n in nodes.values()}
    references = {k for k, page in pages.items() if reference_only(page)}
    # Independently corroborated teaching evidence wins over a page-role suggestion.
    taught = {key(r) for n in nodes.values() if n.teaching_role == "lesson" and n.anchor
              for r in n.source_refs if key(r) in pages and compact(n.anchor) in compact(pages[key(r)].text)}
    references.update({key(r) for r in definition.reference_pages} - taught)
    corrections = correction_index(definition.source_corrections)
    references.difference_update(corrections)
    definition.reference_pages = [SourceRef(material_id=m, page=p) for m, p in sorted(references)]
    doubts = {}
    for n in nodes.values():
        if reason := correction_issue(n, pages, corrections):
            n.teaching_role = "review"
            n.teaching_reason = reason
            continue
        refs = [r for r in n.source_refs if key(r) not in references]
        if not refs and n.source_refs:
            n.teaching_role = "container" if n.id in parents else "reference"
            n.teaching_reason = "仅含资料，保留原文"
            continue
        if refs and len(refs) != len(n.source_refs):
            set_refs(n, refs)
        if n.teaching_role == "reference":
            # A provider cannot discard real body text simply by assigning a role.
            n.teaching_role = "review"
        if n.teaching_role is None:
            n.teaching_role = "container" if n.level in ("domain", "chapter") else "lesson"
        if n.teaching_role == "container":
            if n.id in parents:
                continue
            n.teaching_role = "review"
        preferred, issue = binding(n, pages)
        if preferred:
            original = n.source_refs[0]
            # A definition can start on one page and the worked example on
            # the next. Never erase independent support for the latter just
            # because the short anchor happens to quote the definition.
            original_text = compact(_FOOTER.sub("", pages[key(original)].text))
            # A short standalone heading can introduce a definition whose theorem
            # is on the next slide. Require a full title component and body text.
            parts = {compact(part) for part in re.split(r"[、，,与和]", n.title)}
            lines = [compact(line) for line in pages[key(original)].text.splitlines() if line.strip()]
            heading = any(len(line) >= 3 and line in parts and len(following) >= 10
                          for line, following in zip(lines, lines[1:]))
            corroborated = (_support(original_text, compact(n.summary)[:400]) >= 7
                            or _support(original_text, compact(n.title)) >= 4 or heading)
            corrected = SourceRef(material_id=preferred[0], page=preferred[1])
            if corroborated and abs(original.page - corrected.page) == 1:
                set_refs(n, sorted([original, corrected], key=lambda r: r.page))
            elif corroborated:
                n.teaching_role = "review"
            else:
                set_refs(n, [corrected])
            _, issue = binding(n, pages)
        if issue or n.teaching_role == "review":
            n.teaching_role = "review"
            n.teaching_reason = issue or "请复核教学目标和来源"
            doubts[n.id] = n
    return doubts


def local_candidates(doubts, pages):
    result = []
    for n in doubts.values():
        allowed = {key(r) for r in n.source_refs}
        nearby = {k for k in pages if any(k[0] == m and abs(k[1]-p) <= 1 for m, p in allowed)}
        result.append(dict(id=n.id, title=n.title, summary=n.summary, reason=n.teaching_reason,
                           candidates=[dict(material_id=m, page=p, lines=[
                               [i, line] for i, line in enumerate(pages[m, p].text[:1800].splitlines(), 1)
                               if line.strip()])
                                       for m, p in sorted(nearby) if not reference_only(pages[m, p])]))
    return result


def _verified_replacement(node, pages, citations):
    """A multi-page correction needs a unique anchor and independent support for each replacement."""
    old = sorted({key(r) for r in node.source_refs})
    if len(old) == 1 or set(old) <= citations.keys():
        return True
    anchor = compact(node.anchor)
    if len(anchor) < 6 or len(old) != len(citations):
        return False
    files = {m for m, _ in old}
    matches = [k for k, page in pages.items() if k[0] in files and anchor in compact(page.text)]
    if len(matches) != 1 or matches[0] not in citations or matches[0] in old:
        return False
    for (m, p), (file, page) in zip(old, sorted(citations)):
        if m != file or abs(p-page) > 1:
            return False
        if p != page and len({q for q in citations[file, page] if len(q) >= 8}) < 2:
            return False
    return True


def apply_review(doubts, pages, answers):
    """A second opinion can confirm or rebind, never change the target or file."""
    if not isinstance(answers, list):
        return
    for answer in answers:
        if not isinstance(answer, dict) or answer.get("decision") != "teach":
            continue
        node = doubts.get(str(answer.get("id")))
        if not node or node.teaching_role != "review":
            continue
        refs = answer.get("sources")
        if not isinstance(refs, list) or not 1 <= len(refs) <= 12:
            continue
        verified = {}
        citations = defaultdict(set)
        for item in refs:
            if not isinstance(item, dict) or type(item.get("page")) is not int:
                break
            k = str(item.get("material_id")), item["page"]
            excerpt = item.get("quote")
            if "line" in item and k in pages:
                line = item["line"]
                lines = pages[k].text[:1800].splitlines()
                if type(line) is not int or not 1 <= line <= len(lines):
                    break
                actual = lines[line-1].strip()
                if excerpt and (not isinstance(excerpt, str) or compact(excerpt) not in compact(actual)):
                    break
                excerpt = excerpt or actual
            if not isinstance(excerpt, str):
                break
            quote = compact(excerpt)
            if (k not in pages or reference_only(pages[k]) or not quote
                    or quote not in compact(pages[k].text)
                    or not any(r.material_id == k[0] and abs(r.page-k[1]) <= 1 for r in node.source_refs)):
                break
            citations[k].add(quote)
            # Broken formula lines can corroborate a longer line, never establish a page alone.
            if len(quote) < 4:
                if "line" not in item:
                    break
                continue
            # One physical page can support a goal with several noncontiguous
            # excerpts. Validate all of them, but bind the page only once.
            verified.setdefault(k, excerpt)
        else:
            if verified.keys() != citations.keys() or not _verified_replacement(node, pages, citations):
                continue
            node.anchor = str(next(iter(verified.values())))[:180]
            set_refs(node, [SourceRef(material_id=m, page=p) for m, p in verified])
            node.teaching_reason = str(answer.get("reason", ""))[:240]
            node.teaching_role = "lesson"


def link_orphan_examples(definition):
    """Recover only unique same-topic examples between siblings of one section."""
    nodes = definition._nodes_by_id()
    grouped = defaultdict(list)
    for n in nodes.values():
        if n.parent_id and can_teach(n):
            for r in n.source_refs:
                grouped[r.material_id].append((r.page, n))
    for node in nodes.values():
        if node.parent_id or node.level != "leaf" or not re.search(r"例题|练习|应用", node.title):
            continue
        for r in node.source_refs:
            prior = [(p, n) for p, n in grouped[r.material_id] if 0 < r.page-p <= 2
                     and _support(compact(node.title), compact(n.title)) >= 3]
            after = {n.parent_id for p, n in grouped[r.material_id] if 0 < p-r.page <= 2}
            owners = {n.parent_id for _, n in prior} & after
            if len(owners) == 1:
                node.parent_id = owners.pop()
                break
