"""Conservative extraction of explicit errata. Never infer a correction from a typo."""
import re

from .schema import SourceCorrection


# Keep the literal line as well as the two subjects. Administrative lines are
# allowlisted so even a single unrecognised line keeps the full teaching audit.
_BULLET = re.compile(r"^[\s•·\-▪◆\uf000-\uf8ff]+")
_EDIT = re.compile(
    r"(?:(?:更正|勘误|修正|订正|原文)[：: ]*)?"
    r"(?:(?:第\s*\d+\s*[题页行]|习题\s*[\d.]+)\s*[：:]?\s*)?"
    r"(?:将|把|原为)?(?P<old>.+?)(?:应改为|改成|改为|更正为|修正为|订正为|应为)\s*(?P<new>.+)"
)
_ADMIN = re.compile(
    r"(?:本章|本次|课后|课堂|课程|今日)?作业(?:安排|通知|要求)?[：:]?|注意(?:事项)?[：:]?|"
    r"(?:课本|教材|习题集)?第?\s*\d+\s*页[：:]?|"
    r"\d+(?:\s*[,，、]\s*\d+)+(?:\s*[(（]共\s*\d+\s*题[）)])?|"
    r"(?:下|本)?周[一二三四五六日天](?:\s*[(（][\d./-]+[）)])?\s*(?:前)?交作业|"
    r"作业用[Aa]4纸(?:[,，]\s*(?:不抄题|有题号|写题号))*|"
    r"(?:选择|填空|选择[&和、]填空)题要有解题过程|"
    r"(?:提交时间|截止日期|截止时间)[：:][\d年月日 /:.-]+"
)
_VALUE = re.compile(r"""[^\s，。；？?!！,;:："'“”‘’「」]{1,64}(?:\s*[a-zA-ZμµΩ°]+)?""")
_QUOTES = '“”‘’"「」\''


def _edit(line):
    # Hypothetical input changes and worked examples are not errata.
    if not re.match(r"(?:勘误|更正|修正|订正|原文|第\s*\d+\s*[题页行]|习题\s*\d+)", line):
        return None
    if re.search(r"[？?]|如果|假如|假设|若|试将|改为.+时[，,]|求解|如何|试求", line):
        return None
    match = _EDIT.fullmatch(line)
    if not match:
        return None
    old = match["old"].strip().strip(_QUOTES).strip()
    new = match["new"].rstrip("。").strip().strip(_QUOTES).strip()
    if not old or not new or old == new:
        return None
    # A change of submission date or writing instruction is not a theorem.
    if re.search("提交|日期|截止|交作业|上课时间", old):
        return None
    return old, new


def correction_index(edits):
    by_page = {}
    for edit in edits:
        by_page.setdefault((edit.material_id, edit.page), []).append(edit)
    return by_page


def correction_issue(node, pages, by_page):
    """Only trust independent anchors on mixed pages, never apply a replacement automatically."""
    for ref in node.source_refs:
        pair = (ref.material_id, ref.page)
        edits = by_page.get(pair)
        if not edits:
            continue
        page = pages.get(pair)
        if page and not edits[0].standalone and len(node.anchor.strip()) >= 6:
            # A distinct, verbatim teaching line may support a different goal.
            # Retain the hold if the target mentions the corrected object or question.
            anchor = node.anchor.strip()
            subject = re.sub(r"\s+", "", node.title + node.summary + anchor)
            terms = {re.sub(r"\s+", "", s) for e in edits for s in (e.before, e.after)}
            terms.update(s.split("=", 1)[-1] for s in tuple(terms) if "=" in s and not s.endswith("="))
            terms.update(re.sub(r"\s+", "", s) for e in edits
                         for s in re.findall(r"第\s*\d+\s*[题页行]", e.quote))
            if (not page.visual_only and not {"table", "formula", "unknown"}.intersection(page.media)
                    and any(anchor in line and not _ADMIN.fullmatch(_BULLET.sub("", line).strip())
                            for line in page.text.splitlines())
                    and not any(anchor in e.quote for e in edits)
                    and not any(term in subject for term in terms)):
                continue
        return "原页包含勘误，需核对修正值的适用范围"
    return ""


def corrections(index):
    result = []
    for material, page in index.values():
        if page.visual_only or not re.search("改成|改为|正为|应为", page.text):
            continue
        standalone = not {"table", "formula", "unknown"}.intersection(page.media)
        edits = []
        for number, raw in enumerate(page.text.splitlines(), 1):
            line = _BULLET.sub("", raw).strip()
            if not line or _ADMIN.fullmatch(line):
                continue
            values = _edit(line)
            if not values:
                standalone = False
                continue
            edits.append((number, raw, *values))
            if (not all(_VALUE.fullmatch(s) for s in values)
                    or re.search("证明|计算|为什么|如何|试求|定义|推导|例如|求解", line)
                    or not re.search(r"勘误|更正|订正|修正|第\s*\d+\s*[题页行]|习题\s*\d+", line)):
                standalone = False
        for number, raw, before, after in edits:
            result.append(SourceCorrection(material_id=material.id, page=page.number, line=number,
                                           quote=raw, before=before, after=after, standalone=standalone))
    return result
