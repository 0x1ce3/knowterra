"""Reconcile split teaching units before any lessons or progress exist.

A suggestion is not proof of equivalence. Only combine compatible paths with
source support. Keep the original IDs, goals and citations in the decision log.
"""
from collections import Counter, defaultdict
import re

from .schema import ProjectDefinition
from .semantic_outline import heading_key

_CONTINUED = re.compile(r"\s*(?:[（(【\[]\s*(?:续讲?|上|下|continued|part\s*\d+)\s*[）)】\]]|[ -]+continued)$", re.I)


def base_title(title):
    return heading_key(_CONTINUED.sub("", title.strip()))


def _alias_in_text(a, b, text):
    # Explicit alias phrases, never mere co-occurrence ("栈和队列").
    text = heading_key(text)
    for left, right in ((a, b), (b, a)):
        pattern = (r"(?<![a-z0-9])" + re.escape(left)
                   + r"\s*[,，]?\s*(?:又称为?|也称为?|亦称为?|即称为|简称为?|别名为?|also known as)\s*"
                   + re.escape(right) + r"(?=$|[\s,，、。:;；.)])")
        if re.search(pattern, text):
            return True
        # Parentheses can also be examples or restrictions. Accept them only
        # for a bilingual term or abbreviation, not e.g. 树（一般树）.
        if (bool(re.search("[a-z]", left)) != bool(re.search("[a-z]", right))
                and re.search(re.escape(left) + r"\s*\(\s*" + re.escape(right) + r"\s*\)", text)):
            return True
    return False


def pair_evidence(nodes, pages):
    title_keys = [base_title(n.title) for n in nodes]
    if any(not t for t in title_keys):
        return None
    texts = [[pages[(r.material_id, r.page)].text for r in n.source_refs] for n in nodes]
    if not all(any(title in heading_key(text) for text in group)
               for title, group in zip(title_keys, texts)):
        return None
    if title_keys[0] == title_keys[1]:
        if any(
                _CONTINUED.search(line.strip()) and base_title(line) == title_keys[0]
                for group in texts for text in group for line in text.splitlines()):
            return "同名且原页明确标注分讲"
        if any(len(x.strip()) >= 24 and x.strip() == y.strip() and title_keys[0] in heading_key(x)
               for x in texts[0] for y in texts[1]):
            return "同名且存在相同的正文证据"
    elif all(len(t) >= 2 for t in title_keys) and any(_alias_in_text(*title_keys, text) for group in texts for text in group):
        return "原页明示同义名称"
    return None


def _origin(node):
    return dict(id=node.id, title=node.title, parent_id=node.parent_id, summary=node.summary,
                headings=node.outline_headings, refs=[r.model_dump() for r in node.source_refs])


def reconcile(definition, units, proposals):
    """Run on a validated, namespaced graph before geographic layout."""
    pages = {(m.id, p.number): p for u in units for m, p in u.pages.values()}
    nodes = definition._nodes_by_id()
    order = {key: i for i, key in enumerate(nodes)}
    decisions = definition.outline_decisions
    headers = {(mat.id, page.number): unit.header for unit in units if unit.header
               for mat, page in unit.pages.values()}
    # Only named, different source units can be reconciled. The model may
    # independently propose chapter and leaf pairs in the same response.
    requests = {}
    for raw in proposals if isinstance(proposals, list) else []:
        ids = raw.get("node_ids") if isinstance(raw, dict) else None
        if (not isinstance(ids, list) or not 2 <= len(ids) <= len(nodes)
                or not all(isinstance(k, str) and k in nodes for k in ids) or len(set(ids)) != len(ids)):
            decisions.append(dict(action="review", reason="重组建议引用无效，保留原节点", sources=[]))
            continue
        keys = tuple(sorted(ids, key=order.get))
        requests.setdefault(keys, set()).add(str(raw.get("relation", "")))
    # Discover unnumbered continuations without relying on a successful Reduce.
    families = defaultdict(list)
    for node in nodes.values():
        if node.level == "chapter":
            families[base_title(node.title)].append(node)
    for family in families.values():
        if len(family) > 1 and any(
                _CONTINUED.search(line.strip()) and base_title(line) == base_title(n.title)
                for n in family for r in n.source_refs
                for line in pages[r.material_id, r.page].text.splitlines()):
            keys = tuple(n.id for n in family)
            requests.setdefault(keys, {"continuation"})
    # A quoted alias in a chapter title slide is enough to *propose*
    # a pairing even when Reduce returned no decisions. Validate it below.
    chapter_nodes = [n for group in families.values() for n in group]
    for i, first in enumerate(chapter_nodes):
        for other in chapter_nodes[i+1:]:
            if base_title(first.title) == base_title(other.title):
                continue
            ids = tuple(sorted((first.id, other.id), key=order.get))
            if ids not in requests and pair_evidence([first, other], pages):
                requests[ids] = {"synonym"}
    counts = Counter(key for keys in requests for key in keys)
    if not requests:
        return definition

    candidate = definition.model_copy(deep=True)
    work = candidate._nodes_by_id()
    redirects = {}
    accepted = []
    ancestors = definition.ancestor_index()
    for ids in sorted(requests, key=lambda ks: (len(ancestors[ks[0]]), order[ks[0]])):
        group = [work[k] for k in ids]
        first = group[0]
        sources = [_origin(nodes[k]) for k in ids]
        refs = list({(r.material_id, r.page): r for n in group for r in n.source_refs}.values())
        labels = {heading_key(h) for n in group for h in n.outline_headings}
        support = {headers[(r.material_id, r.page)] for r in refs if (r.material_id, r.page) in headers}
        summaries = list(dict.fromkeys(n.summary for n in group))
        summary = "\n".join(summaries)
        reason = None
        if any(counts[k] != 1 for k in ids) or len(requests[ids]) != 1:
            reason = "归属建议冲突"
        elif not requests[ids] <= {"synonym", "continuation"}:
            reason = "缺少同义或续讲依据"
        elif first.level not in {"chapter", "leaf", "section"} or any(
                n.level != first.level or redirects.get(n.parent_id, n.parent_id)
                != redirects.get(first.parent_id, first.parent_id) for n in group):
            reason = "层级或原分类不同"
        elif len(support) > 1 or len(labels) > 1:
            reason = "原章或目录分类冲突"
        elif len({r.material_id for r in refs}) < 2 or any(
                not ({r.material_id for r in n.source_refs} - {r.material_id for r in first.source_refs})
                for n in group[1:]):
            reason = "缺少跨文件证据"
        elif len(refs) > 12 or len(summary) > 1800:
            reason = "合并将超过单节点容量，保留全部出处与目标"
        elif any(e.source in ids and e.target in ids for e in definition.edges):
            reason = "原有学习关系需要独立目标"
        else:
            evidence = [pair_evidence([first, n], pages) for n in group[1:]]
            if not all(evidence):
                reason = "原文未能证实同义或续讲"
        if reason:
            decisions.append(dict(action="review", reason=reason, sources=sources))
            continue
        first.source_refs = refs
        first.source_pages = [r.page for r in refs if r.material_id == refs[0].material_id]
        first.summary = summary
        first.outline_headings = next((n.outline_headings for n in group if n.outline_headings), [])
        first.title = _CONTINUED.sub("", first.title).strip() or first.title
        redirects.update({k: first.id for k in ids[1:]})
        accepted.append(dict(action="merge", target_id=first.id, sources=sources,
                             reason="，".join(dict.fromkeys(evidence))))
    if not redirects:
        return definition

    # One atomic rewrite for parents, all edges and all regions. Never trim a
    # reference or choose between two different edge labels on collision.
    def abort(reason):
        decisions.extend(dict(action="review", reason=reason, sources=d["sources"]) for d in accepted)
        return definition

    siblings = {}
    parent_ids = {n.parent_id for n in nodes.values()}
    for region in candidate.regions:
        region.nodes = [n for n in region.nodes if n.id not in redirects]
        for n in region.nodes:
            n.parent_id = redirects.get(n.parent_id, n.parent_id)
            if n.level == "domain" and n.id in parent_ids and sum(
                    child.parent_id == n.id and child.id not in redirects for child in work.values()) == 1:
                return abort("归并会产生单章知识域，请改用原章入口")
            key = n.parent_id, heading_key(n.title)
            if key in siblings and (n.parent_id in redirects.values() or n.id in redirects.values()
                                    or siblings[key] in redirects.values()):
                return abort("重组后同级重名，需确认各自教学目标")
            siblings[key] = n.id
    candidate.regions = [r for r in candidate.regions if r.nodes]
    for n in work.values():
        if n.id not in redirects and n.parent_id and heading_key(n.title) == heading_key(work[n.parent_id].title):
            return abort("归并后出现父子同名，需复核目标")
    links = {}
    for edge in candidate.edges:
        edge.source = redirects.get(edge.source, edge.source)
        edge.target = redirects.get(edge.target, edge.target)
        key = edge.source, edge.target
        if edge.source == edge.target or key in links and links[key].label != edge.label:
            return abort("重组会丢失原始连线语义")
        links[key] = edge
    candidate.edges = list(links.values())
    candidate.outline_decisions = decisions + accepted
    try:
        return ProjectDefinition.model_validate(candidate.model_dump())
    except ValueError:
        return abort("重组结构校验失败，保留原结构")
