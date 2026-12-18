"""Share repeated text for indexing only. Each physical frame remains evidence."""
import re
from collections import defaultdict


_FOOTER = re.compile(r"(?:^|\n)[^\n]{0,65}?\s+(\d{1,5})\s*/\s*(\d{1,5})\s*$")
_CODE = re.compile(r"(?m)^\s*(?:def |class |#include|import |return |if\s*\(|for\s*\()|[{}]|"
                   r"\b(?:int|void|float|double|bool|const|let|var)\s+\w+|[a-zA-Z_]\w*\([^()]*\);")


def _signature(page):
    footer = _FOOTER.search(page.text)
    if (not footer or page.visual_only or set(page.media) - {"figure"}
            or not 0 < int(footer[1]) <= int(footer[2])):
        return None
    body = page.text[:footer.start()]
    if len(body.strip()) < 48 or _CODE.search(body):
        return None
    # A Beamer overlay may insert a line break at the current reveal.
    # Preserve signs, case, punctuation, number boundaries and formula tokens.
    text = re.sub(r"(?<=[。！？，、；：])\s+", "", " ".join(body.split()))
    text = re.sub(r"(?<=\.) (?=[一-鿿])", "", text)
    return footer[0], tuple(page.media), text


def frame_groups(index):
    """Only consecutive equal-text frames within a single material and unit."""
    previous = None
    group = []
    for seq, (mat, page) in index.items():
        signature = _signature(page)
        if not signature or previous != (mat.id, page.number - 1, signature):
            if len(group) > 1:
                yield tuple(group)
            group = []
        group.append(seq)
        previous = mat.id, page.number, signature
    if len(group) > 1:
        yield tuple(group)


def outline_texts(index):
    texts = {k: p.text for k, (_, p) in index.items()}
    for group in frame_groups(index):
        for k in group[:-1]:
            texts[k] = f"同一幻灯片的逐步展示，提取文字见[来源 {group[-1]}]，本帧图示待核。"
        texts[group[-1]] = (
            f"同文来源 {list(group)}，只需引用本编号，保留各独立目标。图示及可见步骤可能不同。\n"
            + texts[group[-1]])
    return texts


def lesson_frames(materials, allowed):
    # frame_groups also checks physical page numbers across gaps in this subset.
    index = {(m.id, p.number): (m, p) for m in materials for p in m.pages
             if (m.id, p.number) in allowed}
    return {k: group[-1] for group in frame_groups(index) for k in group[:-1]}


def extraction_sources(numbered, materials, snippets):
    """Omit repeated text on non-visible frames only. Keep original text for local audits."""
    repeats = lesson_frames(materials, snippets)
    if not repeats:
        return numbered
    results = []
    for source in numbered:
        key = source["material_id"], source["page"]
        final = repeats.get(key)
        if final and not source.get("原图可见"):
            results.append({**source, "lines": [], "候选目标": [],
                            "同文提示": f"提取文字见本资料第 {final[1]} 页。仅引用该页行号，不推断本帧图示。"})
        else:
            results.append(source)
    return results


def attach_frames(nodes, index, archived):
    """Fill missing physical links only, without merging topics or changing explicit owners."""
    owners = defaultdict(list)
    claimed = set()
    for node in nodes:
        pages = node.get("source_pages")
        if not isinstance(pages, list) or not all(type(n) is int and n in index for n in pages):
            continue  # The ordinary validation path must still reject these.
        claimed.update(pages)
        if node.get("level", "leaf") not in ("leaf", "section") or node.get("teaching_role") in (
                "container", "reference"):
            continue
        for k in pages:
            owners[k].append(node)
    for group in frame_groups(index):
        if any((index[k][0].id, index[k][1].number) in archived for k in group):
            continue
        missing = set(group) - claimed
        if not missing:
            continue
        targets = {n["id"]: n for k in group for n in owners[k]}
        for node in targets.values():
            original = node["source_pages"]
            if len(original) + len(missing) > 12:
                continue  # Leave unresolved pages for the normal scoped correction.
            linked = set(original).intersection(group)
            first = next(n for n in original if n in linked)
            expanded = []
            for k in original:
                if k == first:
                    expanded.extend(p for p in group if p in linked or p in missing)
                elif k not in linked:
                    expanded.append(k)
            node["source_pages"] = expanded


def page_ledger(units, by_page, archives):
    """Physical routing and verification are separate from mastery and lesson coverage."""
    references = {(r.material_id, r.page) for r in archives}
    rows = []
    for unit in units:
        groups = {i: group for group in frame_groups(unit.pages) for i in group}
        for i, (m, p) in unit.pages.items():
            pair = m.id, p.number
            targets = by_page.get(pair, ())
            ids = [n.id for n in targets if n.teaching_role in (None, "lesson", "review")
                   and n.level in ("leaf", "section")]
            state = ("archive" if pair in references else "mapped" if ids else
                     "overview" if targets else "unassigned")
            group = [unit.pages[j][1].number for j in groups.get(i, (i,))]
            rows.append(dict(
                material_id=m.id, page=p.number, printed_number=p.printed_number,
                text_group=group, status=state, node_ids=ids,
                review_nodes=[n.id for n in targets if n.teaching_role == "review"],
                media_pending=bool(p.media or p.visual_only),
            ))
    return rows
