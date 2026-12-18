"""Optional interactions carried by the existing evidence and demo calls.

Only raw text of the assigned facts is eligible. No extra inference or recovery
call is ever scheduled here. A rejected action cannot invalidate the lesson.
"""

from dataclasses import dataclass
import json
import re
from time import monotonic

from pydantic import ValidationError

from .interaction import Citation, Contrast, Relation, Target, _unique_fields, proposal_context
from .interaction_coaching import InteractionSpec
from .interaction_numeric import NUMERIC_INSTRUCTION, numeric_target
from .lab import LabBlock


EXTRACT = (
    '保留全部事实。若原文足以让学生检验一个易混判断，可在根对象加一项 interaction，否则省略。'
    '形如 {"id":"probe","sources":[{"id":"a","material_id":"原文件ID","page":1,"quote":"逐字完整原文行"}],'
    '"evidence":{...}}。每段出处对应 facts 的文字行，安排在同一 demo。不得填写答案或编造实验数据。'
    + NUMERIC_INSTRUCTION +
    ' 或给两段可比的完整原句，evidence 为 {"kind":"compare","condition":"仅甲或乙有的完整限定词组",'
    '"contrast":"另一段独有的对应词组"}，各2–60字。或原文明确写出直接关系，例 '
    '{"kind":"relation","verb":"调用","objects":{"s":"S","p":"P"},'
    '"links":[{"origin":"s","destination":"p","span":"S 直接调用 P"}]}，同一动作的直接关系须列全。'
)

DEMO = (
    '\n本页另有独立预测。先讲清为什么容易误判、怎样找到决定性的条件。用相邻例子示范第一步，'
    '给学生留下预测目标那一步，不提前揭底。正文须能独立阅读。不要在 blocks 里写 lab 或 prediction。'
    '另在根对象返回 interaction_action，严格按「互动目标」选择一次能区分两种想法的操作。'
    '遇分界优先比较跨过分界的两步增量。若证据不足返回对应 target_id 和 kind=need_evidence。'
)


_NEGATED = re.compile(r"(?:不|不是|并非|没有|不能|不得|未|无法|否认|不会|不可|非|无须|无需|禁止|并未|从未|排除|不应|不必|不需|未必|并不|并不是|并不需要|不允许|不要求|不支持|\bnot|\bno)\s*$", re.I)


def _check_phrase(quote, phrase):
    if quote.count(phrase) != 1:
        raise ValueError("判据在同一段里重复。")
    left, _, right = quote.partition(phrase)
    if _NEGATED.search(left) or re.search(r"[<>≠≤≥±+-]\s*$", left):
        raise ValueError("判据遗漏了否定词、符号或限制。")
    if ((phrase[0].isdigit() and re.search(r"[\d.]\s*$", left)) or
            (phrase[-1].isdigit() and re.match(r"\d|\.\d", right)) or
            (re.search(r"[a-zA-Z]$", left) and re.match(r"[a-zA-Z]", phrase)) or
            (re.search(r"[a-zA-Z]$", phrase) and re.match(r"[a-zA-Z]", right))):
        raise ValueError("判据截断了数值或单词。")


def _verify_target(raw, pages):
    if not isinstance(raw, dict) or not isinstance(raw.get("evidence"), dict):
        raise ValueError("缺少互动判据。")
    # Free-form labels from the extractor must never leak a claimed answer.
    spec = {**raw, "title": "用原文验证", "goal": "先独立判断，再回到原文核对。"}
    if spec["evidence"].get("kind") == "range":
        target = numeric_target(spec, pages)
        e = target.evidence
        return target.model_copy(update={"title": "改变输入，观察读数",
            "goal": f"只改变{e.input.label}。先判断{e.output.label}的变化，再逐格核对。"})
    target = Target.model_validate(spec)
    e = target.evidence
    if isinstance(e, Contrast):
        if e.criterion is not None or not e.contrast or len(target.sources) != 2:
            raise ValueError("须提供两段条件，不能用模型自行解释的判据。")
        hits = []
        for phrase in (e.condition, e.contrast):
            matches = [s for s in target.sources if phrase in s.quote]
            if not 2 <= len(phrase) <= 60 or len(matches) != 1:
                raise ValueError("无法分别定位两段独有的条件。")
            _check_phrase(matches[0].quote, phrase)
            hits.append(matches[0].id)
        if hits[0] == hits[1]:
            raise ValueError("两项条件来自同一段，无法对照。")
        return target.model_copy(update={
            "title": "辨认改变的条件", "goal": "先找两段共同的背景，再找决定判断的限定词。",
            "evidence": e.model_copy(update={"criterion": f"原文明确写有「{e.condition}」。"}),
        })
    if not isinstance(e, Relation) or not re.fullmatch(r"[\w-]{1,16}", e.verb):
        raise ValueError("关系动作不明确。")
    spans = {link.span for link in e.links}
    endpoints = {key for link in e.links for key in (link.origin, link.destination)}
    if endpoints != set(e.objects) or len(spans) != len(e.links):
        raise ValueError("关系端点与原文不一致。")
    if any(_NEGATED.search(e.objects[link.origin]) or re.search(
            r"[，,。；;！？?]", e.objects[link.origin]) for link in e.links):
        raise ValueError("关系发起方夹带否定或额外条件。")
    # Reject cherry-picked evidence even when the omitted edge is outside the quote.
    for text in pages.values():
        for clause in re.split(r"[。；;\n]", text):
            if "直接" + e.verb in "".join(clause.split()) and clause.strip() not in spans:
                raise ValueError("课件还有未经核对的直接关系。")
    return target.model_copy(update={"title": "追踪一步关系",
        "goal": f"在原文中找到“{e.verb}”的两端，区分直接关系和间接到达。"})


def _bound_quotes(target, pages, facts=None):
    grouped = {}
    for source in target.sources:
        key = (source.material_id, source.page)
        text = pages.get(key, "")
        quote = source.quote
        if text.count(quote) != 1:
            raise ValueError("无法在本拍原页唯一定位互动引文。")
        head, _, tail = text.partition(quote)
        # Avoid quotations cut out of e.g. "不能认定 X 直接调用 Y".
        if (re.split(r"[。；;\n]", head)[-1].strip()
                or (quote[-1] not in "。；;" and re.split(r"[。；;\n]", tail)[0].strip())):
            raise ValueError("互动引文截掉了同一句中的限定条件。")
        if facts is not None:
            lines = [fact.excerpt for fact in facts if fact.excerpt and
                     (fact.source.material_id, fact.source.page) == key]
            if any(line.strip() and not any(line.strip() in chunk for chunk in lines)
                   for line in quote.splitlines()):
                raise ValueError("互动原句未被本拍已核事实完整覆盖。")
        grouped.setdefault(key, []).append(quote)
    return [dict(material_id=key[0], page=key[1], text="\n".join(quotes)) for key, quotes in grouped.items()]


def _action(content: str):
    # Preserve decimal tokens and reject duplicate fields even though ordinary
    # prose uses the more permissive page decoder.
    raw = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL | re.IGNORECASE).strip()
    if raw.startswith("\x60\x60\x60"):
        raw = re.sub(r"^\x60{3}(?:json)?\s*|\s*\x60{3}$", "", raw, flags=re.IGNORECASE)
    data = json.loads(raw, object_pairs_hook=_unique_fields, parse_float=lambda value: {"decimal": value})
    action = data.get("interaction_action") if isinstance(data, dict) else None
    if not isinstance(action, dict):
        raise ValueError("本页未提供可核操作。")
    return json.dumps(action, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


@dataclass
class DemoInteraction:
    target: Target
    snippets: list[dict]
    reason: str = "本页未通过完整写页校验。"
    block: LabBlock | None = None

    def context(self):
        payload = proposal_context(self.target)
        if payload["kind"] == "range" and "=" not in self.target.sources[0].quote.replace("＝", "="):
            payload["action"] = ('原文是完整表格。expression 固定填字符串 table，仅查原表；'
                                 'initial、target 填两个不同横轴读数字符串。observe 选 value 或向右两格的 increments。')
        return payload

    def compile(self, response: str, stats):
        start = monotonic()
        self.block = None
        try:
            spec = InteractionSpec(version=2, target=self.target, proposal=_action(response), snippets=self.snippets)
            self.block = LabBlock(type="lab", title=self.target.title, spec=spec)
        except (ValidationError, ValueError, TypeError, ArithmeticError, RecursionError) as error:
            self.reason = _reason(error)
        finally:
            stats.interaction_ms += round(1000 * (monotonic() - start))


def _reason(error):
    if isinstance(error, ValidationError):
        # Do not expose a raw model dump or the full evidence in an advisory.
        first = error.errors(include_input=False, include_url=False)[0]
        reason = first["msg"].removeprefix("Value error, ")
        return reason if re.search(r"[\u4e00-\u9fff]", reason) else "互动字段格式不符合要求。"
    return str(error)[:120] if isinstance(error, ValueError) and not isinstance(error, json.JSONDecodeError) else "操作无法安全核验。"


def cited_fact_ids(raw, facts):
    """Give a standalone script writer source IDs only. Recheck the final beat in select_demo."""
    refs = raw.get("sources") if raw else None
    if not isinstance(refs, list) or not 1 <= len(refs) <= 4:
        return ()
    try:
        citations = [Citation.model_validate(item) for item in refs]
    except ValidationError:
        return ()
    ids = {}
    for ref in citations:
        for line in ref.quote.splitlines():
            if not line.strip():
                continue
            match = next((f for f in facts if f.source.material_id == ref.material_id
                          and f.source.page == ref.page and line.strip() in (f.excerpt or "")), None)
            if match is None:
                return ()
            ids[match.id] = None
    return tuple(ids)


def select_demo(raw, beats, evidence, facts, stats, flags):
    """Return one eligible beat. An abstention is distinct from a failed proposal."""
    stats.interaction_status = "not_proposed"
    if raw is None:
        return None, None
    start = monotonic()
    stats.interaction_status = "declined"
    try:
        pages = {(s["material_id"], s["page"]): s["text"] for s in evidence if not s.get("visual_only")}
        target = _verify_target(raw, pages)
        refs = {(s.material_id, s.page) for s in target.sources}
        reason = "没有同时包含这些来源的演示页。"
        for i, beat in enumerate(beats, 1):
            if beat.action != "demo" or not refs <= {(r.material_id, r.page) for r in beat.source_refs}:
                continue
            try:
                snippets = _bound_quotes(target, pages, [facts[key] for key in beat.fact_ids])
            except ValueError as error:
                reason = str(error)
                continue
            return i, DemoInteraction(target, snippets)
    except (ValueError, TypeError, ArithmeticError, RecursionError) as error:
        reason = _reason(error)
    finally:
        stats.interaction_ms += round(1000 * (monotonic() - start))
    flags.append("互动未判分 · " + reason)
    return None, None


def valid_cached_sources(lesson, pages):
    for page in lesson.pages:
        for block in page.blocks:
            if not isinstance(block, LabBlock) or block.spec.version != 2:
                continue
            target = block.spec.target
            raw = target.model_dump(exclude={"evidence": {"criterion", "reference", "readings"}})
            try:
                if _verify_target(raw, pages) != target:
                    return False
                if _bound_quotes(target, pages) != [s.model_dump() for s in block.spec.snippets]:
                    return False
            except (ValueError, TypeError, ArithmeticError, RecursionError):
                return False
    return True


def attach(demo, screens, previous, node, goal, stats, flags):
    """Commit only after the whole beat passed review, before its first preview."""
    from .lesson_quality import page_body_size, validate_page_quality
    if any(p.degraded or p.placeholder for p in screens):
        demo.reason = "本拍正文尚待核对。"
    elif demo.block:
        page = screens[-1]
        try:
            candidate = type(page).model_validate({**page.model_dump(), "blocks": [*page.blocks, demo.block]})
            validate_page_quality(candidate, [*previous, *screens[:-1]], goal, None, node_title=node.title)
        except (ValueError, TypeError):
            demo.reason = "交互与本页内容冲突。"
        else:
            if len(screens) > 1 and stats.body_chars_after is not None:
                # New title occurs on both sides of the split accounting.
                extra = page_body_size(candidate) - page_body_size(page)
                stats.body_chars_before += extra
                stats.body_chars_after += extra
            page.blocks = candidate.blocks
            warning = "演示页宜提供一个可点击的预测关卡。"
            page.review_flags = [f for f in page.review_flags if f != warning]
            flags[:] = [f for f in flags if f != f"{page.id}：{warning}"]
            stats.interaction_status = "accepted"
            return
    warning = "互动未判分 · " + demo.reason
    screens[0].review_flags.append(warning)
    flags.append(f"{screens[0].id}：{warning}")
    stats.interaction_status = "declined"
