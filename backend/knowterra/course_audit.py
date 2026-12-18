"""Source-first map checks. Inventory never consumes a node, a model draft or a fixture."""
from collections import Counter, defaultdict
import re
import unicodedata

from .semantic_outline import chapter_header, heading_key, teaching_units
from .source_cues import source_cues
from .progressive_slides import page_ledger

_NUMBER = re.compile(r"^\s*(?:\d+(?:\.\d+){0,3}[.、:]?\s+|[（(]\d+[）)]\s*)")
_CONTENTS = {"目录", "本章目录", "本章内容", "本节内容", "contents", "outline"}
_CODE = re.compile(
    r"^\s*(?:#include|(?:def|class|public|private|void|int|bool|float|double|return|for|if|while)\b.*[;:({]"
    r"|[\w.]+\(.*\);|(?:delete|else\s+return)\b.*;|[a-zA-Z_]\w*(?:\+\+|--);"
    r"|[A-Za-z_]\w*(?:<[^>]+>)?[*&]?\s+\w+;\s*(?://|$|[A-Za-z_]\w*[<*&]))"
)
_MATH = re.compile(r"\\(?:frac|sum|int|sqrt)|[∑∏√∫∂∇≤≥≠≈]|(?:[\w)\]]\s*=\s*[^=>])")
_ENUM = re.compile(r"^(?:[•▪➢●◆]|\d+\)|[（(]\d+[）)]|[一二三四五六七八九十]+、)")
_LIST = re.compile(r"^(?:知识点|主要内容|条件|性质|方法|分类|包括|概念|种类|类型|特性|操作|要求|要点|步骤|试求|求解|存储结构)[:：]")
_NAME = re.compile(r"[一-鿿]{1,18}|[A-Za-z][A-Za-z0-9+.#-]*(?: +[A-Za-z][A-Za-z0-9+.#-]*){0,6}")
_ALIAS = re.compile(r"^(.{1,60}?)(?:\s*\(([^()]{1,40})\)|[, ]*\s*(?:又称为?|也称为?|亦称为?|简称为?|also known as)\s*([^,。;]{1,40}))[。.]?$", re.I)
_SHORT_NOISE = set("的了在与和或及是为将则由有无不也个一二三四五六七八九十年月日页章节例解答")
_LIST_LABEL = re.compile(r"(?:条件|分类|性质|方法|类型|特征|要求|要素|策略|步骤|包括|分为|有)$")
_NOUN = re.compile(r"(?!如果|当|若|因为|然后|因此|例如|可用|需要|可以|应当|不能|必须|下面|将|再|用|从)[一-鿿]{1,16}")
_TASK = re.compile(r"^([一-鿿]{1,6})(和|与)([一-鿿]{1,12}?)(?:来|可|可以|能|用于|也可以)(?:确定|计算|求解|推导|判断|比较)")
_GENERIC = {"example", "examples", "definition", "meaning", "introduction", "summary",
            "exercise", "solution", "review", "outline", "conclusion", "notes"}
_IGNORE = {"问题", "分析", "解答", "解", "答案", "示例", "练习", "提示", "例题", "思考", "小结", "总结", "例", "解法"}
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


def _initials(phrase):
    return "".join(word if word.isupper() else word[0].upper() for word in phrase.split())


def _parallel(topic, labelled):
    """Split noun lists, never a comma inside an English name, formula or sentence."""
    if re.search(r"如何|过程|得到|是否|[。！？?{}()]|访问|^从|^则|^记出", topic):
        return [topic]
    parts = [s.strip() for s in re.split(r"[、;]|\s/\s", topic) if s.strip()]
    if not parts:
        return []
    if len(parts) > 1 and ";" in topic and not labelled and topic.isascii():
        return [topic]
    if len(parts) == 1 and "," in topic:
        phrases = [s.strip() for s in topic.split(",")]
        if all(_NOUN.fullmatch(s) for s in phrases) and (labelled or len({s[-1] for s in phrases}) == 1):
            parts = phrases
    # A conjunction alone can be part of a title or a comparison.
    if labelled or len(parts) > 1 or re.fullmatch(r"[一-鿿]{1,6}性[与和][一-鿿]{1,6}性", topic):
        last = re.split(r"以及|和|与", parts[-1])
        if len(last) == 2 and all(_NOUN.fullmatch(s) for s in last):
            if labelled or last[0][-1] == last[1][-1] or len(last[0]) == len(last[1]):
                parts[-1:] = last
    return parts


def _terms(line, first):
    """Keep source spelling. An explicit parallel list is stronger than a heading."""
    if (re.search(r"https?://|密码", line, re.I)
            or len(line) <= 500 and (heading_key(line) in _CONTENTS or chapter_header(line))):
        return
    s = _clean(line)
    parts = re.split("[：:]", s, maxsplit=1)
    topic = parts[0]
    if heading_key(topic) in _GENERIC or re.fullmatch(r"(?:例|图|表|example)\s*\d+", topic, re.I):
        return
    labelled = len(parts) == 2 and bool(_LIST.match(s) or
                _LIST_LABEL.search(topic) and re.search(r"、|,|;|和|与|以及", parts[1]))
    if labelled:
        topic = parts[1]
    elif len(parts) == 2 and re.fullmatch(r"\s*\([一-鿿]{1,18}\)", parts[1]) and topic.isascii():
        topic += parts[1].strip()
    elif len(parts) == 2 and re.search(r"(?:问题|目标|内容|应用)$", topic) and _NAME.fullmatch(parts[1]):
        topic = parts[1]
    if defined := re.match(r"^([一-鿿]{1,16}?)(?:是指|指的是|定义为|的定义是).{2,}", topic):
        if _NOUN.fullmatch(defined[1]) and defined[1] not in _SHORT_NOISE:
            yield defined[1], None, True
            return
    definition = re.fullmatch(r"([一-鿿]{1,15}?)(?:是一种|是一类|属于|被称为|称作)([一-鿿]{2,16})", topic)
    if definition and all(_NOUN.fullmatch(t) for t in definition.groups()):
        for term in definition.groups():
            yield term, None, True
        return
    if task := _TASK.match(topic.removeprefix("类似地,")):
        # Preserve paired inputs with a shared suffix, e.g. 温度和湿度测量值.
        left, conjunction, right = task.groups()
        if len(left) >= 2 and right[len(left)-1:len(left)] == left[-1]:
            yield left + conjunction + right[:len(left)], None, True
    if question := re.match(r"^(?:能否|如何|是否|为什么|怎样)(唯一|准确|独立|稳定)(确定|求解|预测|判断|识别|表示)", topic):
        yield "".join(question.groups()), None, True
    terms = _parallel(topic, labelled)
    listed = len(terms) > 1
    for term in terms:
        term = _clean(term).rstrip("？?;；")
        if _ENUM.match(line) and "得到" in term:
            term = term.split("得到")[-1]
        term = term.removeprefix("类似地,").strip()
        if term in _IGNORE or not 1 <= len(term) <= 80 or not re.search(r"[^\W\d_]", term):
            continue
        if len(term) == 1 and (not _NOUN.fullmatch(term) or term in _SHORT_NOISE
                              or not (first or listed or labelled or _ENUM.match(line))):
            continue
        if re.fullmatch(r"(?:[A-Za-z] +){2,}[A-Za-z]", term):
            continue
        alias = _ALIAS.fullmatch(term)
        other = None
        if alias:
            left, right = alias[1].strip(), (alias[2] or alias[3]).strip()
            # Parentheses may be a qualifier or a counterexample, not a synonym.
            english = left if left.isascii() else right
            # A Chinese heading followed by an English example or subtype is
            # ambiguous. Keep it for review instead of silently equating them.
            paired = (left.isascii() != right.isascii() and _NAME.fullmatch(left) and _NAME.fullmatch(right)
                      and not re.search(r"^(?:example|e\.g\.|such as)\b|\b(?:is|are|called|use|select)\b", english, re.I))
            bilingual = paired and not english.isupper() and (
                left.isascii() and len(right) > 1 or english.isalpha() and min(len(left), len(right)) == 1
            )
            abbreviated = (left.isascii() and right.isascii() and _initials(left) == _initials(right)
                           and any(len(w) > 1 and w.isupper() for w in right.split()))
            if (_NAME.fullmatch(left) and _NAME.fullmatch(right) and
                    (alias[3] or bilingual or abbreviated)):
                term, other = left, right
            elif paired:
                yield left, None, True
                yield right, None, True
                continue
        short = bool(_NAME.fullmatch(term))
        compact = (short or bool(re.fullmatch(r"[一-鿿]{2,10}[A-Za-z]", term))) and not re.search(
            r"^(?:当|若|如果|假设|由于|所以|如何|是否|其中|下图|例如|已知|则|从|的|先将|根据|类似|已将|访问|[①-⑩])"
            r"|[是为]|可以|需要|如何|问题|思考|什么|其[左右]|[的和与于及将了其]$|[+]{2}$", term)
        bullet = bool(_ENUM.match(line))
        if not (first or listed or bullet or _HEADING.match(line) or short or other
                or len(parts) == 2 and len(parts[0]) <= 32):
            continue
        # Ignore unmarked English prose unless it is a title, definition or list.
        if term.isascii() and not (first or listed or bullet or other or len(parts) == 2):
            continue
        explicit = bool(other or listed and short or compact and
                        (bullet or len(parts) == 2 or first or re.search(
                            r"性$|法$|式$|条件$|定义$|实验$|定理$|效应$|关系$|原理$|意义$|方程$|模型$|结构$|机制$", term)))
        if re.match(r"^(?:能否|如何|为什么|怎样|何时)", term) and s.endswith(("?", "？")):
            explicit = True
        if bullet and re.search(r"(?:和|与).{1,10}(?:确定|求解|判断|比较)", term):
            explicit = True
        if term.isascii() and (len(term) < 3 or not first and not listed and len(parts) == 1) and not other:
            explicit = False
        yield term, other, explicit


def page_checklist(page):
    """Compact hints for one requested source. Full lines still go to extraction."""
    if page.visual_only:
        return ["纯图待核，须有原图依据"]
    lines = [s.strip() for s in page.text.splitlines() if s.strip() and not s.strip().isdecimal()]
    if lines and lines[0].casefold() in _CONTENTS:
        return ["目录，仅核对提及范围"]
    result = [label for kind, label in (("figure","图形待核"), ("table","表格待核"), ("formula","公式待核"))
              if kind in page.media]
    result.extend(dict.fromkeys(cue.hint for cue in source_cues(page.text)))
    remaining = 200
    for i, s in enumerate(lines):
        medium = ("代码待核" if _CODE.search(s) else "表格待核" if " | " in s
                  else "公式待核" if _MATH.search(s) and not s.endswith(";") else None)
        if medium and medium not in result:
            if len(result) >= 12:
                return [*result, "另有候选，请核对全文"]
            result.append(medium)
        if medium in {"代码待核", "表格待核"}:
            continue
        for term, alias, explicit in _terms(s, i == 0):
            label = term if not alias else f"{term}（{alias}）"
            if not explicit or label in result:
                continue
            if len(label) > remaining or len(result) >= 12:
                return [*result, "另有候选，请核对全文"]
            remaining -= len(label)
            result.append(label)
    return result


def inventory(materials, *, headings_only=False):
    """At least one signal per retained page in a full audit. Skip term scans while mapping."""
    entries = []
    for unit in _index_pages(materials):
        known = {heading_key(t) for t in unit.section_titles}
        for mat, page in unit.pages.values():
            seen = {}

            def add(kind, text, line=None, explicit=False, alias=None):
                # One signal per medium and page, not one warning per code line.
                key = (kind, text if kind in {"concept", "heading"} else "")
                if not text:
                    return
                if key not in seen:
                    seen[key] = dict(material_id=mat.id, page=page.number, kind=kind,
                                     text=text[:180], line=line, explicit=explicit)
                    entries.append(seen[key])
                if alias:
                    seen[key]["alias"] = alias
                    seen[key]["line"] = line
                if explicit:
                    seen[key]["explicit"] = True

            if page.visual_only:
                if not headings_only:
                    add("visual_only", "纯图页")
                continue
            lines = [s.strip() for s in page.text.splitlines()]
            useful = [s for s in lines if s and not s.isdecimal()]
            directory = _directory(useful, known)
            if headings_only:
                for line in directory:
                    add("heading", line)
                continue
            if not directory:
                for cue in source_cues(page.text):
                    add("concept", cue.label, cue.line, explicit=True)
                    seen["concept", cue.label]["inference"] = cue.basis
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
                if not directory:
                    for term, alias, explicit in _terms(s, s == useful[0]):
                        add("concept", term, i, explicit, alias)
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
    items = inventory(materials, headings_only=True)
    directory, body = _directory_state(materials, definition, items)
    for n in definition._nodes_by_id().values():
        if (n.outline_headings and n.id not in body and n.source_refs
                and all((r.material_id, r.page) in directory for r in n.source_refs)):
            prior = n.summary
            n.teaching_role = "reference"
            n.teaching_reason = "仅目录提及，缺少独立正文"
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
    if key.isascii() and key.isalpha() and len(key) >= 6:
        # Some original headings separate the words of a compound name.
        if any(key == _key(h).replace(" ", "") for h in n.outline_headings):
            return True
    if len(key) < 2:
        return False
    # Only use the main title of a qualified map entry for navigation.
    # Paragraphs and bilingual evidence still require their full qualifiers.
    if heading_key(n.title).partition("(")[0].strip() == key and heading_key(n.title).endswith(")"):
        return True
    # A component inside another word (e.g. 速度 inside 加速度) is not a match.
    return any(_position(key, heading_key(value)) >= 0 for value in (n.title, n.summary))


def relevant_hint(label, node):
    """Only a source cue or this node's own goal may fall back to a generic beat."""
    if label in {"纯图待核，须有原图依据", "图形待核", "表格待核", "代码待核", "公式待核",
                 "另有候选，请核对全文", "目录，仅核对提及范围"}:
        return True
    return any(_matches(t, node) for t in re.split("[（）]", label) if t)


def mentions_hint(terms, text):
    normalized = heading_key(text)
    return any(_position(heading_key(t), normalized) >= 0 for t in terms)


def _position(key, text):
    start = 0
    while key and (i := text.find(key, start)) >= 0:
        left, right = text[:i], text[i+len(key):]
        if key.isascii():
            if not re.search(r"[a-z0-9非不]$", left) and not re.match("[a-z0-9]", right):
                return i
        elif (not left or re.search(r"(?:[\s,、。:;(与和及]|解释|区分|比较|理解|掌握|包括|介绍|以及|所谓|所说的|称为|例如)$", left)) and (
                not right or re.match(r"[\s,、。:;)与和及的是否指表要意为只必能不需]|定义为|就是", right)):
            return i
        start = i+1
    return -1


def _passages(page, pair):
    # Do not promote titles, claims, quiz stems, code listings or the hook into
    # teaching evidence. Keep the explanation attached to its actual page.
    if page.placeholder or page.degraded or page.kind in {"hook", "close"}:
        return
    for block in page.blocks:
        if block.type in {"text", "formula"}:
            yield block.text
        if block.type in {"steps", "diagram"}:
            for part in block.steps if block.type == "steps" else block.items:
                yield part.text
    for asset in [*page.images, *([page.code] if page.code else [])]:
        if (asset.source.material_id, asset.source.page) == pair:
            for note in asset.notes:
                yield note.detail


_EXPLANATION = re.compile(
    r"^(?:的(?:定义|含义|作用|条件|前提))?(?:定义为|就是说|就是指|就是|指的是|是指|指|是|表示|意味着|因为|只有|必须|不能|满足|要求|需要|例如|所以|使得|因此|如果|当|若|称为|即|means\b|requires\b|when\b|because\b|is\b)"
)
_META = re.compile(
    r"^(?:本[课节章]|考试|考点|常考|重点|难点|我们|大家|后面|接下来|下一页|上[页节]|错误的说法|正确的说法)"
    r"|(?:知识点|重点|难点|考点|重要概念|重要内容|重要问题|必须掌握的内容|错误说法|正确说法)$"
    r"|^(?:an? |the )?(?:important|key|exam|topic|focus)\b"
)


def _has_explanation(tail):
    clause = re.split(r"[;。!?]", tail, maxsplit=1)[0].strip(" ,:")
    match = _EXPLANATION.match(clause)
    if not match:
        return False
    detail = clause[match.end():].strip(" ,:")
    return len(detail) >= 5 and not _META.search(detail) and not detail.startswith(("否", "不是"))


def _lesson_evidence(terms, pair, targets):
    """Report textual evidence, never claim semantic correctness from keywords."""
    if not targets:
        return {"lesson_status": "unassigned"}
    pending = any(not n.lesson for n in targets)
    mention = None
    keys = [heading_key(t) for t in terms]
    for n in targets:
        if not n.lesson:
            continue
        for page in n.lesson.pages:
            if not any((ref.material_id, ref.page) == pair for ref in page.sources):
                continue
            for passage in _passages(page, pair):
                for sentence in re.split(r"[。！？\n]", passage):
                    content = heading_key(sentence)
                    for key in keys:
                        # A verified alias in parentheses belongs to this term only.
                        paired = re.match(rf"{re.escape(key)}\s*\(\s*([^()]+?)\s*\)", content) if len(keys) > 1 else None
                        if paired and paired[1] in keys and paired[1] != key:
                            end = paired.end()
                        else:
                            offset = _position(key, content)
                            if offset < 0:
                                continue
                            end = offset + len(key)
                        found = dict(lesson_node=n.id, lesson_page=page.id,
                                     excerpt=sentence.strip()[:250])
                        if _has_explanation(content[end:]):
                            return dict(lesson_status="evidence", **found)
                        mention = dict(lesson_status="mention", **found)
    return mention or {"lesson_status": "pending" if pending else "missing"}


def _local_glossary(items, unit_of):
    """Reuse explicit translations only inside one material and teaching unit."""
    translations = defaultdict(set)
    for item in items:
        original, alias = item["text"], item.get("alias")
        if item["kind"] != "concept" or not alias or original.isascii() == alias.isascii():
            continue
        english, chinese = (original, alias) if original.isascii() else (alias, original)
        pair = item["material_id"], item["page"]
        translations[pair[0], unit_of[pair], heading_key(english)].add(chinese)
    return {key: next(iter(names)) for key, names in translations.items() if len(names) == 1}


# Compose short technical headings from their parts. No substring, synonym or
# source-specific fallback. A qualifier we don't know keeps the item for review.
_MODIFIERS = {
    "binary": "二叉", "complete": "完全", "balanced": "平衡", "ordered": "有序",
    "unordered": "无序", "directed": "有向", "undirected": "无向", "weighted": "带权",
    "linear": "线性", "circular": "循环", "dynamic": "动态", "static": "静态",
    "depth": "深度", "breadth": "广度", "first": "优先", "path": "路径",
    "sequential": "顺序", "recursive": "递归", "parallel": "并行", "sparse": "稀疏",
}
_NOUNS = {
    "tree": "树", "graph": "图", "array": "数组", "queue": "队列", "stack": "栈",
    "matrix": "矩阵", "table": "表", "list": "表", "compression": "压缩",
    "search": "搜索", "traversal": "遍历", "structure": "结构", "algorithm": "算法",
}


def _technical_heading(text):
    words = text.lower().replace("-", " ").split()
    if not 2 <= len(words) <= 5 or not all(w.isascii() and w.isalpha() for w in words):
        return None
    action = {"searching": "查找", "sorting": "排序", "traversing": "遍历"}.get(words[0])
    if action:
        words.pop(0)
    noun = _NOUNS.get(words[-1].removesuffix("s"))
    if "binary" in words and noun != "树":
        return None
    if not noun or any(w not in _MODIFIERS for w in words[:-1]):
        return None
    return "".join(_MODIFIERS[w] for w in words[:-1]) + noun + (action or "")


def _bilingual_target(term, node):
    """Require an explicit pair, not English words merely used in an example."""
    if not term.isascii() or not re.search("[一-鿿]", node.title):
        return False
    title, label = re.escape(heading_key(node.title)), re.escape(heading_key(term))
    return bool(re.search(rf"(?:^|[\s,:;。]){title}\s*\(\s*{label}\s*\)", heading_key(node.summary)))


def _taught_goal(item, pair, targets):
    """Old maps may gain evidence as lessons arrive. Never turn that into a map alias."""
    if not item.get("explicit") or item.get("inference"):
        return None
    term = heading_key(item["text"])
    hits = {}
    for n in targets:
        if not n.lesson or n.lesson.status != "ready":
            continue
        title = heading_key(n.title)
        if term.isascii():
            # Require the original phrase with every qualifier, and an actual explanation.
            if not re.search("[一-鿿]", title) or (item.get("alias") and not item["alias"].isascii()):
                continue
            start = rf"{re.escape(title)}\s*\(\s*{re.escape(term)}\s*\)"
        elif len(title) >= 2 and title in term:
            # A specific subtopic has to be taught verbatim, not inferred from its parent.
            start = re.escape(term)
        else:
            continue
        for page in n.lesson.pages:
            if page.kind not in {"formal", "demo", None} or page.stage in {"why", "warning"} or not any(
                    (s.material_id, s.page) == pair for s in page.sources):
                continue
            for text in _passages(page, pair):
                for sentence in re.split(r"[。！？\n]", text):
                    content = heading_key(sentence)
                    match = re.match(start, content)
                    if match and _has_explanation(content[match.end():]):
                        hits[n.id] = dict(lesson_status="evidence", lesson_node=n.id,
                                          lesson_page=page.id, excerpt=sentence.strip()[:250])
    return next(iter(hits.values())) if len(hits) == 1 else None


def course_audit(materials, definition, checklist=()):
    """Separate map matching from lesson evidence. Neither certifies teaching quality.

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
    units = list(_index_pages(materials))
    ledger = page_ledger(units, by_page, definition.reference_pages)
    corrections = defaultdict(list)
    for edit in definition.source_corrections:
        corrections[edit.material_id, edit.page].append(edit.model_dump(mode="json"))
    for row in ledger:
        edits = corrections.get((row["material_id"], row["page"]))
        if edits:
            row["corrections"] = edits
            if edits[0]["standalone"]:
                row["status"] = "correction_pending"
    archived = {(r["material_id"], r["page"]) for r in ledger if r["status"] == "archive"}
    unit_of = {(m.id, p.number): i for i,u in enumerate(units)
               for m,p in u.pages.values()}
    glossary = _local_glossary(items, unit_of)
    for n in nodes.values():
        for h in n.outline_headings:
            for u in {unit_of.get((r.material_id, r.page)) for r in n.source_refs}:
                headings[u, heading_key(h)].append(n)

    findings = []
    for item in items:
        taught = None
        pair = item["material_id"], item["page"]
        kind, text = item["kind"], item["text"]
        terms = [item.get("title", text)]
        if kind == "concept" and text.isascii() and not item.get("alias"):
            translation = glossary.get((pair[0], unit_of[pair], heading_key(text)))
            if translation:
                item = {**item, "alias": translation, "alias_from_unit": True}
        if item.get("alias"):
            terms.append(item["alias"])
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
        elif pair in corrections and corrections[pair][0]["standalone"] and kind != "manual":
            findings.append(dict(**item, status="review", reason="原件勘误单列待核，保留原页", node_ids=[]))
            continue
        elif pair in archived and kind != "manual":
            # Keep the original signals inspectable without assigning homework
            # numbers and author names as missing lesson goals.
            findings.append(dict(**item, status="archive", reason="归档资料，保留原页供核对", node_ids=[]))
            continue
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
            matches = [n for n in targets if any(_matches(t, n) or _key(t) in aliases[n.id] for t in terms)]
            composed = None
            if (not matches and kind == "concept" and item.get("explicit") and pair not in directory
                    and not item.get("inference") and (item.get("alias") or "").isascii()):
                composed = _technical_heading(text)
                if composed:
                    matches = [n for n in targets if n.title == composed]
            if len(matches) == 1:
                status, reason, targets = "matched", "同页目标命中", matches
                if composed:
                    terms.append(composed)
                    item = {**item, "map_translation": composed}
                    reason = "原词各部分与同页唯一完整标题逐一对应，讲解依据另核"
                if item.get("alias_from_unit"):
                    reason = "同一材料、同章原文译名与本页节点吻合"
                elif not item.get("alias") and _bilingual_target(text, matches[0]):
                    terms.append(matches[0].title)
                    item = {**item, "alias": matches[0].title}
                    reason = "本页原词与地图所列译名成对，仍需核对译义"
            elif matches:
                status, reason, targets = "duplicate", "同一目标有多个候选归属", matches
            elif kind == "manual":
                status, reason = "uncovered", "独立清单目标未在对应页命中"
            elif pair not in directory and (taught := _taught_goal(item, pair, targets)):
                status = "taught"
                reason = ("同页正文有原词和译名的对照解释，译义仍需核对" if text.isascii()
                          else "同页正文单独解释了这个细项，地图仍保留上位目标")
                targets = [nodes[taught["lesson_node"]]]
            elif item.get("explicit"):
                status, reason = "uncovered", "同页目标未直接匹配，请核对译名、上位概括或遗漏"
                if (text.isascii() and not re.search("[一-鿿]", item.get("alias", ""))
                        and all(re.search("[一-鿿]", n.title) for n in targets)):
                    status, reason = "translation", "原词与同页中文目标未对齐，需查译名或补充目标"
            else:
                reason = "原页词项未直接命中，需核对译名或遗漏"
        elif kind in {"figure","visual_only","table","formula","code","unknown"}:
            reason = "已定位原页，需核对图意、数值或步骤"
        if item.get("inference"):
            reason = f"推断待核 · {item['inference']}。{reason}"
        if kind == "concept" and item.get("explicit") and pair not in directory:
            if status == "uncovered":
                reason += "。核对后补入现有节点，独立目标可新增节点"
            elif status == "translation":
                reason += "。先核对原词和适用范围，勿按页码归并"
            elif status == "duplicate":
                reason += "。确认主讲节点并保留关联"
        result = dict(**item, status=status, reason=reason, node_ids=[n.id for n in targets])
        if kind in {"concept", "manual"} and status not in {"matched", "duplicate", "taught"}:
            # Retain the local context for grouping, never present a mere
            # citation as a responsible node or as a queued generation job.
            result["context_ids"] = result["node_ids"]
            result["node_ids"] = []
            targets = []
        if kind in {"concept", "manual"} and pair not in directory and (
                item.get("explicit") or status == "matched" or kind == "manual"):
            if status == "duplicate":
                result["lesson_status"] = "ambiguous"
            else:
                result.update(taught or _lesson_evidence(terms, pair, targets))
        findings.append(result)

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
    return dict(page_ledger=ledger, page_counts=dict(Counter(x["status"] for x in ledger)),
                lesson_counts=dict(Counter(x["lesson_status"] for x in findings if "lesson_status" in x)),
                materials=[dict(material_id=m.id, filename=m.filename) for m in materials],
                pages=len(pages), referenced_pages=len(pages.keys() & by_page.keys()),
                counts=dict(Counter(x["status"] for x in findings)), items=findings, conflicts=conflicts,
                duplicate_candidates=duplicates, decisions=definition.outline_decisions)


def coverage_advisories(node, lesson, sources):
    """Only flag goals the map assigns to this node. Never requeue a whole lesson."""
    if node.level not in {"leaf", "section"}:
        return []
    current = node.model_copy(update={"lesson": lesson})
    flags = []
    for source in sources:
        pair = source["material_id"], source["page"]
        # The request budget applies to model hints only. Recheck the entire
        # source locally, including terms beyond that budget or omitted by the script.
        lines = [s.strip() for s in source["text"].splitlines() if s.strip() and not s.strip().isdecimal()]
        if source.get("visual_only") or not lines or lines[0].casefold() in _CONTENTS:
            continue
        goals = {cue.label: None for cue in source_cues(source["text"])}
        for i, line in enumerate(lines):
            if _CODE.search(line) or " | " in line:
                continue
            for term, alias, explicit in _terms(line, i == 0):
                if explicit:
                    goals[term] = alias or goals.get(term)
        gaps = []
        for term, alias in goals.items():
            terms = [term, alias] if alias else [term]
            if not any(_matches(t, node) for t in terms):
                continue
            if not alias and _bilingual_target(term, node):
                terms.append(node.title)
            state = _lesson_evidence(terms, pair, [current])["lesson_status"]
            if state in {"missing", "mention"}:
                gaps.append(f"{term}（{alias}）" if alias else term)
        if gaps:
            flags.append(f"正文待核 · {source['filename']} 第 {pair[1]} 页 · {'、'.join(gaps)}")
    return flags
