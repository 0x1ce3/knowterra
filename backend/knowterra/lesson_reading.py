"""First-read guidance and local, non-blocking checks on student-visible prose."""
from __future__ import annotations

import re

from .schema import Lesson, page_root_id
from .lesson_checks import reversed_pointer, unjustified_root

READING = (
    "从具体困难讲到直觉，再下定义。首次用术语先用白话解释，类比交代对应与失效处。"
    "补充示例要明说。每步写前提、依据、动作和结果，图文用同一对象。勿写剧本标签。"
)
_FORMULA = "先说量的含义和范围，再从已知关系解释每次变形及成立条件。"
_POINTER = "按原行分清读取旧指向、保存、改指向与访问的先后，写出执行前后状态及空指针分支。"
_INDEX = "从编号起点和前面占用的位置数推出下标，说明空位、越界或根的例外。"
_PHYSICS = "代换时写出新旧变量关系、保持不变的量、代入依据与适用条件，核对单位。"
_MEDIA = "在正文指明图表中的对象、位置或列名，解释读到的关系。"


def reading_guidance(action, facts, sources, *, has_intuition=False):
    if action == "intuition":
        return "说明这是补充类比，指出对应关系和失效之处。"
    if action not in {"formal", "demo", "counter", "transfer"}:
        return ""
    parts = []
    if action == "formal":
        parts.append("承接前面的直觉。" if has_intuition else "先用日常情境解释直觉，类比写清对应与局限。")
        parts.append("只回忆本页需要的先备知识。新术语先说白话再给精确定义。细分方法保留完整原名并单独解释。")
    text = " ".join(f.detail + " " + (f.excerpt or "") for f in facts)
    if re.search(r"下标|编号|索引|数组位置|array index", text, re.I):
        parts.append(_INDEX)
    if re.search(r"指针|->|链表|空址|pointer", text, re.I):
        parts.append(_POINTER)
    if re.search(r"代换|换元|偏导|积分|分离变量|变换坐标|定态|波函数", text):
        parts.append(_PHYSICS)
    elif re.search(r"推导|公式|方程|分母|等式|求导|[∫∂∑]", text):
        parts.append(_FORMULA)
    if any(f.kind == "figure" for f in facts) or any("表格待核" in s.get("候选目标", ()) for s in sources):
        parts.append(_MEDIA)
    if any(re.search(r"[a-zA-Z]{3,} [a-zA-Z]{2,}", s.get("text", "")) for s in sources):
        parts.append("与节点同义的外文原词首次按“中文节点名（原词）是指…”解释，保留限定词。")
    return "".join(parts)


# Only remove editorial markers. Never rewrite a quoted passage, source code, math,
# answer option, graph key or an ordinary use of a word such as '节拍' or 'hook'.
_LABEL = re.compile(
    r"^(?:【(?:本拍目标|本页教法|预计误区|hook|intuition|formal|demo|counter|transfer|close)】"
    r"|(?:本拍目标|本页教法|本拍核对事实|预计误区|上一拍一句话|整节主张|补讲目标|同步演示建议)\s*[:：])\s*"
)
_INTERNAL = re.compile(r"本拍(?:目标|课件|核对事实|要|将)|上一拍一句话|本页教法|整节主张|预计误区|fact_ids|(?:formal|demo|counter)拍")
_ANALOGY = re.compile(r"打个比方|类比|好比|就像|可以把.{1,24}想成")
_LIMIT = re.compile(r"不同(?:点|之处|的是)|局限|失效|只(?:能|对应|用来|适合|适用)|不代表|不能|不等于|并非|区别"
                    r"|(?:但|不过|然而)[^。！？\n]{0,42}(?:没有|不(?:会|能|可|同|适用|是)|只能|还需|却|相反)")
_REASON = re.compile(r"因为|由于|根据|依据|利用|按(?:照|定义|顺序|规则)|为[了使]|若|当|才能|以免|避免|否则|代入|只有|先.*再")
_DEFINITION = re.compile(r"(?:就?是(?:指|说)?|指的是|表示|记作|叫作|即|意味着|用来|可理解为|指向|指)[^，。；\n]{3,}")
_GRAPH = re.compile(r"(?:如|见|观察|对照|看|由|从)(?:上|下|左|右|原|这张|该)?图(?:中|所示|可知|可见|[，。])|图中的")
_SUBSTITUTION = re.compile(r"变量代换|换元|分离变量|作代换|令.{1,16}代入")
_CONDITION = re.compile(r"若|只有|假设|当|前提|不变|固定|保持|视为常|恒定|无关|非零|不为零|条件|允许|范围|取值")
_PREFIX = "初读核对"


def required_terms(terms, chapter_context):
    known = {term for row in (chapter_context or {}).get("chapter_glossary", [])
             for term in row.get("defined_terms", [])}
    return [t for t in dict.fromkeys(terms) if t not in known]


def clean_labels(draft):
    """Edit selected prose fields of a detached draft before validation and preview."""
    def clean(row, keys):
        if not isinstance(row, dict):
            return
        for key in keys:
            original = row.get(key)
            if isinstance(original, str):
                row[key] = _LABEL.sub("", original) or original

    clean(draft, ("title", "introduction", "claim"))
    if not isinstance(draft.get("blocks"), list):
        return
    for block in draft.get("blocks") or []:
        if not isinstance(block, dict):
            continue
        clean(block, ("title", "text", "question", "explanation"))
        for key in ("items", "steps"):
            if isinstance(block.get(key), list):
                for part in block[key]:
                    clean(part, ("title", "text"))


def _body(page):
    yield page.introduction
    for block in page.blocks:
        if block.type in {"text", "formula"}:
            yield block.text
        elif block.type in {"steps", "diagram"}:
            for part in block.steps if block.type == "steps" else block.items:
                yield part.text
    if page.code:
        for note in page.code.notes:
            yield note.detail


def _groups(pages):
    """Read all screens of one action together, never across an unverified gap."""
    groups = []
    root = None
    for p in pages:
        if p.degraded or p.placeholder:
            root = None
            continue
        current = page_root_id(p)
        if (root == current
                and p.kind == groups[-1][0].kind and p.sources == groups[-1][0].sources):
            groups[-1].append(p)
        else:
            groups.append([p])
            root = current
    return groups


def _defined(term, body):
    # Limit to the term's own clause. An unrelated "是" later is not a definition.
    for match in re.finditer(re.escape(term), body):
        tail = body[match.end():match.end()+90]
        tail = re.sub(r"^\s*[（(][^()（）]{1,48}[）)]", "", tail).lstrip(" ，,：:")
        if _DEFINITION.match(tail) or re.search(r"(?:称为|叫作|记作|就是)$", body[:match.start()]):
            return True
    return False


def _symbols(latex):
    latex = re.sub(r"\\(?:text|mathrm|operatorname)\{[^{}]*\}", "", latex)
    latex = re.sub(r"\\([a-zA-Z]+)", lambda m: " " + _GREEK.get(m[1], "") + " ", latex)
    return list(dict.fromkeys(re.findall(r"[α-ωΑ-Ω]|(?<![A-Za-z])[A-Za-z](?![A-Za-z])", latex)))


_GREEK = dict(zip("alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega".split(),
                  "αβγδεζηθικλμνξοπρστυφχψω"))
_GREEK.update({key.capitalize(): value.upper() for key, value in _GREEK.items()})
_GREEK.update({"varphi": "φ", "varepsilon": "ε", "vartheta": "θ"})
_TERM = re.compile(r"(?:先求|求出|先算|计算|利用|借助|根据|用到|引入|已知|求解|考虑)"
                   r"([一-鿿]{1,10}?(?:算符|函数|向量|定理|矩阵|变换|分布|势能|量|方程|法则|模型))"
                   r"(?:的([一-鿿]{1,8}?(?:态|值|向量|性质|形式)))?(?=[，。；、的时来]|$)")
_ACTION = re.compile(r"(?:先|再|然后|接着|随后)?(?:把|将)?([a-zA-Z0-9]+)(?:压入栈|压栈|入栈)$")


def _step_key(text):
    # Normalize a few equivalent operations, keeping operands, negation and order.
    value = re.sub(r"\s+", "", text).rstrip("。.")
    if match := _ACTION.fullmatch(value):
        return "入栈" + match[1]
    return re.sub(r"^(?:先|再|然后|接着|随后)?(?:打印|输出)(?=[A-Za-z0-9])", "输出", value)


def reading_findings(lesson: Lesson):
    """Read in order. A continuation shares context, a later lesson page cannot define a term retroactively."""
    found = {}
    previous_steps = set()
    seen_terms = set()
    formal = None
    context = ""
    def flag(p, category, quote, action):
        # One actionable example per issue per screen, with a bounded original excerpt.
        found.setdefault((p.id, category), f"{p.id}：{_PREFIX} · {category} · 「{quote[:84]}」{action}")

    for screens in _groups(lesson.pages):
        lines = [(p, line) for p in screens for line in _body(p)]
        body = "\n".join(line for _, line in lines)
        context += "\n" + body
        current_steps = set()

        for p in screens:
            for value in (p.title, p.claim or "", *[b.title for b in p.blocks], *_body(p)):
                if _INTERNAL.search(value):
                    flag(p, "内部用语", value, "改成学生能直接读懂的问题或判断。")
            if p.kind in {"hook", "close"}:
                continue
            if not formal and p.kind == "formal":
                formal = p
            for block in p.blocks:
                if block.type == "steps":
                    sequence = tuple(_step_key(step.text) for step in block.steps)
                    current_steps.add(sequence)
                    if sequence in previous_steps:
                        flag(p, "重复演算", block.steps[0].text, "保留新条件，从上页未展开的动作接着讲。")
                    for step in block.steps:
                        if re.search(r"显然|不难看出|容易得到|直接可得|略去|同理可得", step.text) and not _REASON.search(step.text):
                            flag(p, "推理跳步", step.text, "补上已知条件、中间操作与依据。")
                if block.type == "formula":
                    absent = [v for v in _symbols(block.latex)
                              if not re.search(rf"(?<![a-zA-Z]){v}(?![a-zA-Z])", context)]
                    if absent:
                        flag(p, "符号含义", block.latex, f"核对正文是否解释了 {'、'.join(absent[:6])}。")
                    if re.search("编号|下标|索引", block.title + body) and not re.search(
                            r"从.{0,6}开始|起点|前面|之前|每层|排在|偏移|占用|数起|个位置|每个.{0,6}占", body):
                        flag(p, "下标来源", block.latex, "说明从哪里编号，怎样数到这个位置。")
                    if not _REASON.search(body) and not _CONDITION.search(body):
                        flag(p, "公式依据", block.latex, "解释变量、成立条件和这一步的变形理由。")
            if p.code and re.search(r"->|指针", p.code.text) and not re.search(
                    r"先|再|之前|之后|原来|随后|接着|保存|此时|然后|下一条|接下来", body):
                flag(p, "指针顺序", p.code.text, "区分读取、保存和更新，写出前后指向。")
            has_graph = bool(p.images or any(b.type in {"diagram", "tree-representation", "binary-traversal"}
                                             for b in p.blocks))
            if not has_graph and (match := _GRAPH.search("\n".join(_body(p)))):
                flag(p, "图文位置", match.string[match.start():], "核对图是否同屏，或写出图中关系。")
            for image in p.images:
                if not re.search(r"图|箭头|横轴|纵轴|曲线", body) and not any(
                        note.label in body for note in image.notes):
                    flag(p, "图文对应", image.caption, "正文点明图中对象或标注及其对应关系。")

        for p, line in lines:
            if p.code and reversed_pointer(p.code.text, line):
                flag(p, "指针顺序", line, "对照原码，先保存旧指向，再移动指针。")
            if _ANALOGY.search(line) and not _LIMIT.search(body[body.find(line):][:320]):
                flag(p, "类比边界", line, "说明对应关系在哪种条件下失效。")
            if unjustified_root(line):
                flag(p, "推理跳步", line, "说明舍根的取值条件并逐根验算。")
            if _SUBSTITUTION.search(line) and not _CONDITION.search(body):
                flag(p, "代换前提", line, "说明谁随谁变化、什么保持不变以及代换条件。")
            terms = [word for pair in _TERM.findall(line) for word in pair if word]
            for term in (*lesson.reading_prerequisites, *terms, *re.findall(r"(?:用到|利用|借助)「([^」]{2,16})」", line)):
                if term not in seen_terms and term in line and len(term) >= 2:
                    seen_terms.add(term)
                    if not _defined(term, context):
                        flag(p, "先备知识", line, f"首次用到「{term}」时补一句含义和用途。")
            for term in re.findall(r"(?<![A-Za-z])([A-Z]{2,10})(?![A-Za-z])", line):
                if term in seen_terms or term in {"NULL", "TRUE", "FALSE"}:
                    continue
                seen_terms.add(term)
                if not (_defined(term, body) or re.search(r"[一-鿿]{2,}\s*[(（]" + term + r"[）)]", body)):
                    flag(p, "缩写", line, f"先解释「{term}」所指的对象。")
        previous_steps = current_steps
    if formal:
        missing = [term for term in lesson.reading_prerequisites if term not in context and len(term) <= 16]
        if missing:
            flag(formal, "前置缺口", formal.introduction, f"核对是否需先解释「{'、'.join(missing[:4])}」。")
    return list(found.values())


def refresh_reading(lesson):
    lesson.review_flags = [s for s in lesson.review_flags if f"：{_PREFIX} · " not in s]
    lesson.review_flags.extend(reading_findings(lesson))
