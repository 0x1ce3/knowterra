"""Small, deterministic counterexample checks. No arbitrary expression execution.

A missing finding is *not* a proof. Keep the semantic reviewer for open claims.
"""
from __future__ import annotations

from collections import defaultdict, deque
from itertools import product
import re

_SYMBOL = r"[A-Za-zα-ωΑ-Ω]"
_UNIVERSAL = r"(?:∀|任意|任给|所有|每个|每一个|一切)"
_EXISTENTIAL = r"(?:∃|存在|至少一个|某个)"
_CHANGE = re.compile(
    rf"(?:把|将|从)(?:对)?(?P<old>{_EXISTENTIAL}|{_UNIVERSAL})[^，。；]{{0,18}}?"
    rf"(?:改为|改成|换为|换成|写成|变成|变为|替换为|到)(?:对)?(?P<new>{_EXISTENTIAL}|{_UNIVERSAL})"
    r"[^，。；]{0,15}?[，,]?(?:就|会|则|使|令|条件|要求|命题|判据|变得|变|更|的)*"
    r"(?P<direction>削弱|放宽|减弱|弱化|弱|加强|增强|收紧|强化|强)"
)
# A fragment of first-order notation with an atomic predicate. Require the
# variables, predicate, polarity and binding order to match before comparing.
_Q = rf"[∀∃]{_SYMBOL}"
_ATOM = rf"[A-Za-z]\({_SYMBOL}(?:,{_SYMBOL})?\)"
_NEGATION = re.compile(
    rf"(?:¬\((?P<lhs>(?:{_Q}){{1,2}}){_ATOM}\)(?:⇔|=|等价于)|"
    rf"(?P<words>(?:{_Q}){{1,2}}){_ATOM}的否定(?:是|为))"
    rf"(?P<rhs>(?:{_Q}){{1,2}})(?P<neg>¬?){_ATOM}"
)
_ATOMS = re.compile(_ATOM)
_IMPLICATION = re.compile(
    rf"(?P<left>(?:{_Q}){{1,2}})(?P<ln>¬?)(?P<atom>{_ATOM})"
    rf"(?:[，,])?(?P<arrow>因此|所以|等价于|可推出|推出|⇒|⇔|=>)"
    rf"(?P<right>(?:{_Q}){{1,2}})(?P<rn>¬?)(?P=atom)")
_REJECTED = re.compile(r"误以为|错误地认为|错误示范|错误做法|不能认为|并非|说法错误|不正确|并不成立|不能说|不等价于|不能推出.*(?:更强|更弱)")
_SUPER = str.maketrans("₀₁₂₃₄₅₆₇₈₉−", "0123456789-")
_LOGIC = {r"\forall": "∀", r"\exists": "∃", r"\neg": "¬", r"\lnot": "¬",
          r"\Rightarrow": "⇒", r"\Leftrightarrow": "⇔", r"\iff": "⇔", r"\implies": "⇒",
          r"\varepsilon": "ε", r"\epsilon": "ε", r"\delta": "δ", r"\,": "", r"\ ": ""}


def _normalize(text):
    for token, sign in _LOGIC.items():
        text = text.replace(token, sign)
    return re.sub(r"""[\s“”「」‘’"'$]""", "", text.translate(_SUPER))


def countermodel(left, right, arguments, *, negate_left=False, negate_right=False, equivalent=False):
    """Find an exact witness on a two-element domain. Failure to find
    one means unknown, never 'true'. Only closed unary/binary atoms."""
    if not 1 <= len(arguments) <= 2:
        return None
    names = set(arguments)
    if any(
            len(side) != 2 * len(names) or set(side[1::2]) != names or set(side[::2]) - {"∀", "∃"}
            for side in (left, right)):
        return None
    domain = (0, 1)
    tuples = list(product(domain, repeat=len(arguments)))

    def holds(prefix, negative, bindings):
        if not prefix:
            return relation[tuple(bindings[arg] for arg in arguments)] != negative
        quantify = all if prefix[0] == "∀" else any
        return quantify(holds(prefix[2:], negative, {**bindings, prefix[1]: value}) for value in domain)

    for values in product((False, True), repeat=len(tuples)):
        relation = dict(zip(tuples, values))
        lhs, rhs = holds(left, negate_left, {}), holds(right, negate_right, {})
        if (lhs and not rhs) or (equivalent and rhs and not lhs):
            return [pair for pair in tuples if relation[pair]], lhs, rhs
    return None


def _formal_error(s):
    if match := _NEGATION.fullmatch(s.rstrip("。.;；")):
        lhs, rhs = match["lhs"] or match["words"], match["rhs"]
        atoms = _ATOMS.findall(match[0])
        if (atoms[0] != atoms[1] or lhs[1::2] != rhs[1::2] or len(set(lhs[1::2])) != len(lhs)//2
                or set(lhs[1::2]) != set(atoms[0][2:-1].split(","))):
            return ""
        if not match["neg"] or rhs != lhs.translate(str.maketrans("∀∃", "∃∀")):
            return "否定量词链时要依次互换全称与存在，保持变量顺序，并否定末尾的谓词。"
    # Only a stand-alone law, never a conditional instance of a named relation.
    if m := _IMPLICATION.fullmatch(s.removeprefix("一般地，").rstrip("。.;；")):
        witness = countermodel(m["left"], m["right"], m["atom"][2:-1].split(","),
                               negate_left=bool(m["ln"]), negate_right=bool(m["rn"]),
                               equivalent=m["arrow"] in ("⇔", "等价于"))
        if witness:
            values, lhs, rhs = witness
            return (f"反例取集合 {{0,1}}，只在 {values} 上让 {m['atom'][0]} 为真。"
                    f"左式为{'真' if lhs else '假'}，右式为{'真' if rhs else '假'}，请检查量词次序。")
    for m in _CHANGE.finditer(s):
        if re.search(r"空集|否定式中|否定号|前件|逆否|负位置|蕴含式的前提|不会|并不|不等于|不一定|不能|未必|不是|并未|不应", s):
            continue
        before, after = (bool(re.fullmatch(_UNIVERSAL, m[k])) for k in ("old", "new"))
        weaker = m["direction"] in ("削弱", "放宽", "减弱", "弱化", "弱")
        if before != after and weaker == after:
            return "核对量词强弱。同一非空范围、同一正向条件下，全部成立可推出至少一个成立，反向一般不行。"
    # A negated label followed by a second negation may invert the
    # intended analogy. Ask for clarification, never rewrite the label.
    if re.search(r"^([一-鿿]{2,10}?)(?:像|相当于|表示|意味着)[^；。]{0,80}(?:所有|全部|每个|∀)[^；。]{1,60}；"
                 r"(?:不|非|未)\1的否定(?:像|相当于|表示|意味着)(?:存在|某个|∃)[^；。]{0,120}(?:仍|还|未|不|没有)", s):
        return "请对照原命题核实类比。否定一次得到反面，再否定一次应回到原命题。"
    return ""


def _moving_bound(s):
    # An arbitrary threshold after the challenge can shrink to zero. A
    # pointwise failure needs BOTH a fixed point and a fixed positive gap.
    moving = re.search(
        rf"(?:每个|每次|各个|不同的?){_SYMBOL}(?:都|各|分别|重新|可以|能|有|取|配|选|一个|不同的?)*"
        r"(?:误差|门槛|阈值|正数|ε|δ)|(?:误差(?:门槛)?|阈值|门槛|ε_?\d*|δ_?\d*)"
        rf"(?:允许|可以|可)?(?:随|依赖于?){_SYMBOL}(?:变化|改变|变|选取)?", s)
    if moving and not re.search("不能说明|不足以证明|无法证明|不能证明|不能推出逐点|并非|不意味着", s) and re.search(r"(?:就是|只是|即为|就能推出|足以推出|说明|意味着|等价于|证明了?)"
                            r"(?:该序列|函数列|它)?(?:逐点不收敛|不逐点收敛|在某点不收敛|不一致收敛)", s):
        if not re.search("统一正下界|不小于同一正数|有正下界|下界大于零", s):
            return "误差门槛若能随序号缩小，偏差趋零也可能越过它。要说明某个固定点不收敛，需固定该点和同一个正误差。"
    if (re.search(r"(?:任意|每个|所有|任给)(?:小的?|大的?|正的?)?(?:误差|阈值|门槛|ε|δ)|偏差.{0,10}无穷大", s)
            and re.search(r"(?:推出|意味着|得到|说明|证明)[^，。]{0,20}(?:处处不收敛|每个点都不收敛)", s)
            and not re.search("对每个固定|每一点|每个点处|各固定点|不能|无法|不足以|不代表", s.split("处处不收敛")[0])):
        return "不同下标处的越界点可能不同。先验证是否真的在每个固定点都有任意晚的越界项。"
    return ""


# Restricted, exact substitution for sequences with a vanishing affine factor.
# A zero factor only settles a product when the other factor is finite.
_INT = r"-?\d{1,8}"
_TERM = re.compile(
    rf"(?P<term>[a-zA-Z])(?P<i>[a-z])\((?P<x>{_SYMBOL})\)="
    rf"(?P=x)\^(?P=i)[·*×]?\((?P<a>{_INT})(?P<sign>[+-])(?P=x)\)(?=[，,。;；]|$)")
_REMAINDER = re.compile(
    rf"(?P<sum>[A-Z])(?P<i>[a-z])\((?P<v>{_INT})\)-(?P=sum)\((?P=v)\)=(?P<value>{_INT})(?![\d./+*^-])")


def endpoint_error(text):
    if not text or "(" not in text or "^" not in text:
        return ""
    s = re.sub(r"[_{}]", "", _normalize(text))
    if re.search("误以为|错误|不应|不能认为|并非|不是|辨析", s):
        return ""
    for term in _TERM.finditer(s):
        for result in _REMAINDER.finditer(s, term.end(), term.end() + 300):
            if term["i"] != result["i"] or not int(result["value"]):
                continue
            if re.search(r"另设|换例|换成|另一个|改为|(?:^|[，。；])(?:令|设)?[A-Za-z]{1,2}\([^)]{1,8}\)=",
                         s[term.end():result.start()]):
                continue
            if int(term["a"]) + (1 if term["sign"] == "+" else -1) * int(result["v"]) == 0:
                return "代入该点，通项中的一次因子为零。若这里比较部分和与和函数，两者在该点的差应为零，请核对记号。"
    return ""


def logic_error(text):
    if not text or not re.search(r"∀|∃|forall|exists|否定|改|换|变|写成|收敛|误差|阈值|门槛|偏差", text):
        return ""
    for sentence in re.split(r"(?<=[。！？?!\n])", text):
        if sentence.rstrip().endswith(("?", "？")) or _REJECTED.search(sentence):
            continue
        s = _normalize(sentence)
        if issue := _formal_error(s) or _moving_bound(s):
            return issue
    return ""


# Never apply an automatic "repair" to a theorem. A slot retains its ID
# and can be replaced by the ordinary checkpoint path on the next attempt.
PENDING = "推理局部待核"
_FOLLOWS = re.compile(r"^(?:所以|因此|于是|由此|据此|因而|从而|综上|可见|根据上|由上|将上|代入上|接着|再由|故|这就|利用上)")
_RESET = re.compile(r"^(?:换例|另设|另取|另一个例子|新例|补充示例|反例|重新设|改设|换个)")
_ASSUMPTION = re.compile(r"固定|令|假定|假设|设定|任取|存在|设[A-Za-zα-ω ]|取值|已知|给定|约定|不依赖|不随|保持|前提|取一个|取\s*[A-Za-zα-ω]|∀|∃")


def pending(page):
    return page.placeholder or (page.degraded and PENDING in page.review_flags)


def _fields(page):
    from .lesson_checks import prose
    return list(prose(page))


def scoped_claims(screens, claims, alternatives):
    """Index each occurrence. Crossing a continuation is legal only within
    one action, material set and example. Give the judge references, never
    grant a missing premise just because another example used that name.
    """
    from .schema import continuation_page_id, page_root_id
    positions = defaultdict(deque)
    for i, text in enumerate(claims, 1):
        positions[text].append(i)
    rows = []
    scope = []
    last = None
    previous = None
    for screen in screens:
        identity = (page_root_id(screen), tuple((r.material_id, r.page) for r in screen.sources))
        suffix = screen.id.split("-continued-")[-1]
        index = int(suffix) if suffix.isdigit() and "-continued-" in screen.id else 2
        expected = (identity[0] if index == 2 else continuation_page_id(identity[0], index - 1))
        if last != identity or pending(screen) or previous != expected:
            scope = []
        last = identity
        previous = screen.id
        if screen.placeholder:
            continue
        for field, text in _fields(screen):
            for sentence in re.split(r"(?<=[。！？\n])", text):
                sentence = sentence.strip()
                if not sentence:
                    continue
                if _RESET.search(sentence) or re.search(r"^如果改为|换条件|改用另一|另一个情境", sentence):
                    scope = []
                for part in alternatives(sentence):
                    if positions.get(part):
                        rows.append((positions[part].popleft(), screen.id, field, sentence, tuple(scope if len(scope) <= 8 else scope[:2] + scope[-6:])))
                if _ASSUMPTION.search(sentence) and not re.search(r"[?？]|错误|误写|误以为|错法|反例|待核", sentence):
                    location = (screen.id, field)
                    if not scope or scope[-1] != location:
                        scope.append(location)
                if "待核" in sentence:
                    scope = []
    return rows


def location_payload(rows):
    # Point into the supplied prose. Include precise locations, never model-supplied IDs.
    return [dict(id=i, 位置=f"{pid}/{field}",
                 前置片段=[f"{sid}/{path}" for sid, path in context])
            for i, pid, field, _, context in rows]


def localize(page, targets):
    """Mask disputed sentences only in independent prose. Atomic intermediate steps,
    diagrams, questions, headings, code and media cannot be edited piecemeal.
    """
    if (page.kind in ("transfer", "hook") or page.code or page.images or page.trace
            or any(b.type in ("prediction", "lab", "binary-traversal", "tree-representation") for b in page.blocks)):
        return None
    candidate = page.model_copy(deep=True)
    fields = dict(_fields(page))
    for field, quote, reason in targets:
        if field not in fields or not re.fullmatch(r"blocks\.\d+(?:\.steps\.\d+)?\.text", field):
            return None
        block = candidate.blocks[int(field.split(".")[1])]
        if block.type == "steps":
            # An uncertain final inference cannot invalidate an earlier
            # independent calculation. Never leave dependent steps dangling.
            index = int(field.split(".")[3])
            if index != len(block.steps)-1 or not block.steps[index].text.strip().endswith(quote.strip()):
                return None
            block = block.steps[index]
            if not block.text.split(quote, 1)[0].strip():
                return None
        elif block.type != "text":
            return None
        parts = re.split(r"(?<=[。！？\n])", block.text)
        hits = [i for i, part in enumerate(parts) if part.strip() == quote.strip()]
        if len(hits) != 1:
            return None
        i = hits[0]
        later = list(fields)[list(fields).index(field)+1:]
        if (_ASSUMPTION.match(quote) or any(_FOLLOWS.match(s.strip()) for s in parts[i+1:])
                or any(_FOLLOWS.match(fields[key].strip()) for key in later)):
            return None
        parts[i] = f"\n【这一步待核】{reason}\n"
        block.text = "".join(parts).strip()
    if not any(b.type != "text" or "【这一步待核】" not in b.text
               or any(s.strip() and not s.startswith("【这一步待核】") for s in b.text.splitlines())
               for b in candidate.blocks):
        return None
    candidate.degraded = True
    candidate.review_flags.append(PENDING)
    return candidate


def dependent(previous, screen):
    """Follow visible step continuations and backward references only."""
    if not previous or not screen.blocks:
        return False
    start = screen.blocks[0]
    if _RESET.search(start.title):
        return False
    if start.type == "steps" and previous.blocks and previous.blocks[-1].type == "steps":
        return start.title.removesuffix("（续）") == previous.blocks[-1].title.removesuffix("（续）")
    return bool(_FOLLOWS.match(start.title) or _FOLLOWS.match(getattr(start, "text", "").strip())
                or re.search("上一步|上一式|上述结果|前式|上面的结论", start.title + getattr(start, "text", "")))
