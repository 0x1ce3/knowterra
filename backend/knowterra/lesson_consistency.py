"""Reconcile explicit assertions. Unknown notation is not a proof of correctness."""
import re
from fractions import Fraction

from .lesson_derivations import derivation_error
from .lesson_logic import logic_error, endpoint_error


def teaching_checks(topic, action):
    guide = ("写推导时先固定对象、变化量和前提，每一步说清用了什么、为何允许、代回如何检查。"
             "逐式对照显式变量与间接约束。充分条件不要倒推必要性，改变一个条件后用具体输入验证，"
             "讲解与预测题使用同一约定。")
    if re.search(r"量词|存在|任意|极限|否定|收敛|充分|必要|∀|∃", topic):
        guide += ("按顺序写明任取量、固定量与允许依赖的量。否定时逐层翻转量词和末尾谓词，"
                  "换序或改变范围须检验反例。换例时重述假设，端点代回原式。")
    if action == "counter":
        guide += "同时展示最接近的仍成立例和失效例。"
    if re.search("磁量子数|氢原子|球坐标薛定谔", topic) and re.search("分离|角向|径向|Θ", topic):
        guide += ("若推导球坐标中心势方程，在非零区域除以乘积，说明零点如何回原式核对。"
                  "乘 r²sin²θ 分出 φ，再分 θ 和 r。逐式追踪磁量子数与角量子数。")
        if action == "counter":
            guide += "比较 V(r)+W(θ)/r² 和 r cosθ，乘 r² 后检查能否分组。"
    if re.search("傅里叶级数|Fourier *级数|周期延拓", topic, re.I) and re.search("收敛|端点|接缝|间断", topic):
        guide += ("先说明收敛依据。周期接缝分别从本周期末端和下一周期开头逼近，"
                  "把单点赋值换掉再核对级数和。")
    return guide


_MISTAKE = re.compile(r"误以为|错误示范|错误做法|误写|若误|错在|不能认为|并非|这种说法不|是错的|不正确|不成立|不能说|假如误")
_SIGNS = str.maketrans("，（）−⁺⁻²ₗ", ",()-+-2l")


def compact(text):
    text = text.translate(_SIGNS)
    for word, symbol in ((r"\Theta", "Θ"), (r"\Phi", "Φ"), (r"\theta", "θ"),
                         (r"\pi", "π"), (r"\psi", "ψ"), (r"\hbar", "ℏ")):
        text = text.replace(word, symbol)
    return re.sub(r"[\s_{}^$]", "", text).replace("mℓ", "ml")


def assertions(text):
    for s in re.split(r"[。；;\n]", text):
        if s.strip() and not _MISTAKE.search(s) and not s.rstrip().endswith(("?", "？")):
            yield s


def condition_error(text, context=""):
    """Only reject explicit false implications. U(r,θ) alone says nothing about separability."""
    s = compact(text)
    if _MISTAKE.search(s) or re.search("这种说法错误|并不是|并不意味着|不可断言", s):
        return
    scope = context + text
    if re.search(r"氢原子|球坐标|Θ|分离变量|库仑势|磁量子数|薛定谔|离核", scope):
        if re.search(r"外磁场|塞曼|微扰|非中心势下", scope):
            return
        if re.search(r"吸引力只由离核多远决定,与方向无关", s):
            return "等半径处相同的是势能和所受库仑力的大小，沿球面移动，指向核的方向仍会变化。"
        if re.search(r"每一项的量纲都?应与能量除以ℏ2一致", s):
            return "乘 2m/ℏ² 后，动能项含对波函数的二阶导数，逐项核对 ψ/长度²，不能漏掉质量与波函数。"
        if re.search(r"(?:除以|除去)(?:RΘΦ|ψ).{0,50}不恒为零|因为分离变量要求ψ不恒为零", s) and not re.search("非零区|不为零处|避开|零点", compact(text)):
            return "不恒为零仍可能有零点。只在乘积非零处相除，零点需回原方程核对。"
        if re.search(r"(?:ml|磁量子数)(?:2)?(?:也|一起|仍|会|直接|显式|同时)*(?:出现于|出现在|进入)(?:Θ和|Θ与)?R(?:的)?方程"
                     r"|(?:R|径向)(?:的)?方程(?:中)?(?:显式|直接|也)?(?:含有?|出现)(?:了)?(?:ml|磁量子数)"
                     r"|(?:ml|磁量子数)[^,。]{0,20},?不出现(?:在|于)(?:Θ|Φ)"
                     r"|(?:Θ|Φ)(?:的)?方程(?:中)?不含ml|三个方程(?:都含|共用)ml", s) and not re.search(r"ml=0|代入具体|不应|并非|说法错误", s):
            return "对照三个方程。m_l² 出现在 Φ 和 Θ 方程，径向方程显含 l(l+1)，不显含 m_l。区分允许取值和显式依赖。"
        if re.search(r"径向解只受l约束", s):
            return "固定 l 后仍须给出能量和边界条件，不能据此唯一确定径向解。"
        if not re.search(r"(?:U|V)\(r,θ\)=|具体取|例如取|耦合势|未必|不一定|可能|充分条件|并不|不能据此|不保证|未指定|不能断定", s):
            if re.search(r"球对称势是分离变量的前提|分离.{0,16}前提是势能只|只依赖r,才允许"
                         r"|(?:势能?|[UV]\(r,θ\)).{0,24}(?:角度|角变量|θ|r,θ\)).{0,50}"
                         r"(?:拆不开|混入|失效|无法|不再够用|不能分离|不可分离)", s):
                return "仅知 U(r,θ) 不足以断定失败。取 V(r)+W(θ)/r²，乘 r² 后仍能分组。请具体给势并演算耦合项。"
    if re.search(r"傅里叶|Fourier|周期延拓", scope, re.I):
        if re.search(r"只要(?:函数)?(?:在一点|处处)?连续,?.{0,16}(?:一定|必然|就|必定)收敛|连续性就能保证.{0,10}收敛", s):
            return "连续本身不足以保证 Fourier 级数处处收敛。请核对分段光滑等充分条件。"
        if re.search(r"(?:端点|接缝|跳跃点).{0,18}(?:级数和|收敛值)(?:一定|总|必然|就)?(?:是|等于|取决于)(?:该点|端点|函数|原函数|指定|单点)", s):
            if not re.search(r"连续|左右极限相等|重定义|规定", s):
                return "在分段光滑条件下，比较接缝两侧极限的平均与单点赋值，后者可任意改动。"
        if re.search(r"f\((π|L|l)\+\)\+f\(-\1\+\)|f\((π|L|l)-\)\+f\(-\2-\)", s) and "跳跃" in scope:
            return "跳跃接缝的两侧必须不同向逼近。右端取左极限、左端取右极限。"
        m = re.search(r"左右极限(?:分别)?(?:为|是)(-?\d{1,9})(?:和|与|、)(-?\d{1,9}),"
                      r"(?:故|所以)?(?:级数和|收敛值)(?:为|是|等于)(-?\d{1,9}(?:\.\d{1,8})?)(?![.\d/π])", s)
        if m and "分段光滑" in scope and Fraction(m[1]) + Fraction(m[2]) != 2 * Fraction(m[3]):
            return "用左右极限相加除以二复算级数和，单点赋值不能替代任何一侧极限。"


def premise_error(stem):
    s = compact(stem)
    if re.search(r"[UV]\(r,θ\)(?!=).{0,70}(?:在哪一步|哪一步会|为何必然).{0,8}(?:失效|失败|分不开)", s):
        if not re.search(r"[UV]\(r,θ\)=|已知不能|若无法|若不能|若分离失败", s):
            return "题面预设分离失败，须给出具体势或允许判断条件不足。"


def symbol_error(formula, explanation):
    """Compare literal symbols only for simple, explicit products. No algebraic independence inference."""
    s = re.sub(r"[\s$]", "", formula)
    match = re.fullmatch(r"([A-Za-zΑ-Ωα-ω])=([A-Za-zΑ-Ωα-ω0-9·*/]{1,40})", s)
    if not match:
        return
    lhs, rhs = match.groups()
    for claim in assertions(explanation):
        for m in re.finditer(r"(?:原式|右侧|右端|等式右边|" + lhs + r"的表达式)(?:中)?(不含|含有|显含)([A-Za-zΑ-Ωα-ω])(?![A-Za-zΑ-Ωα-ω])", compact(claim)):
            if (m[2] in rhs) == (m[1] == "不含"):
                return f"对照 {formula} 的右端，核查 {m[2]} 是否显式出现。"


def dependency_error(texts):
    """Only compare unqualified claims about explicit notation, not statistical dependence."""
    seen = {}
    for text in texts:
        for claim in assertions(text or ""):
            if re.search("假设|当|如果|若|取值|代入|变换|化简|约去|假如|特例|本例|原来|更换|之前|之后", claim):
                continue
            for m in re.finditer(r"(?<![a-zA-Z])([a-zA-Zα-ωΑ-Ω])(?:的)?(?:方程|公式|表达式)(?:中)?"
                                 r"(显含|显式含有|显式包含|不显含|不含|不显式含有)([a-zA-Zα-ωΑ-Ω])"
                                 r"(?![a-zA-Zα-ωΑ-Ω0-9])", compact(claim)):
                key, present = (m[1], m[3]), not m[2].startswith("不")
                if seen.setdefault(key, present) != present:
                    return f"关于 {m[1]} 式是否显含 {m[3]}，出现相反结论。请逐式指出它出现的位置和适用条件。"


def numeric_choice(question):
    """Only direct questions. Never infer a requested quantity from intermediate numbers."""
    from .lesson_checks import _number
    stem = re.sub(r"\s+", "", question.question).replace("×", "*").replace("÷", "/").replace("−", "-")
    m = re.fullmatch(r"(?:计算|求)?([0-9.()+*/-]{3,100})(?:等于几|等于多少|的值为|=)[？?]?", stem)
    if not m or not all(re.fullmatch(r"-?\d{1,12}(?:\.\d{1,8})?", s) for s in question.options):
        return
    try:
        return _number(m[1])
    except ZeroDivisionError:
        return


def repair_drift(original, corrected):
    # Context-free repair has no evidence for introducing a different governing equation.
    names = re.compile(r"[一-鿿]{3,8}方程")
    before = original.title + original.question + original.explanation
    added = names.findall(corrected.question)
    if any(name[-5:] not in before and name[-4:] not in before for name in added):
        return "修订引入了原预测题没有的方程，须保留原题的对象。"
    if numeric_choice(original) is not None and re.findall(r"[\d.+*/×÷−-]+", original.question) != re.findall(r"[\d.+*/×÷−-]+", corrected.question):
        return "预测题改动了原计算任务。"


def explanation_error(text, question, *, option=None):
    from .lesson_checks import arithmetic
    if problem := logic_error(text) or endpoint_error(text):
        return problem
    for claim in assertions(text or ""):
        if reason := condition_error(claim, question.question) or derivation_error(claim):
            return reason
        if result := arithmetic(claim):
            return result[1]
        if m := re.search(r"(?:正确答案(?:是|为)|故选|应选)\s*([A-E])(?![A-Za-z])", claim):
            if ord(m[1]) - 65 != question.answer_index:
                return "解析指向的选项与判分下标不同。"
        if option is not None and option != question.answer_index and re.search(r"^(?:答对了|你答对了|此项正确|本项正确|该项正确|选择正确)", claim.strip()):
            return "错项被引导为正确，须解释该选项在哪一步偏离条件。"


def product_check(question, body):
    """Single product, unambiguous scalar substitutions, no units or rounding."""
    stem = re.sub(r"\s+", "", question.question)
    scalar = r"-?\d{1,10}(?:\.\d{1,8})?"
    m = re.fullmatch(rf"(?:已知|设)?([a-zA-Z])=({scalar})[,，、]([a-zA-Z])=({scalar})[,，]"
                     r"(?:求|则)?([a-zA-Z])(?:等于多少|是多少|为多少|=)[?？]?", stem)
    if not m or len({m[1], m[3], m[5]}) != 3 or not all(re.fullmatch(scalar, o) for o in question.options):
        return
    formulas = set(re.findall(r"(?<![a-zA-Z0-9])" + m[5] + r"\s*=\s*([^，。；$\n]+)", body))
    formulas = {s.strip() for s in formulas}
    if len(formulas) != 1 or not re.fullmatch(f"(?:{m[1]}[·×*]?{m[3]}|{m[3]}[·×*]?{m[1]})", formulas.pop()):
        return
    actual = Fraction(m[2]) * Fraction(m[4])
    if [i for i, option in enumerate(question.options) if Fraction(option) == actual] != [question.answer_index]:
        return f"代回本页乘积式得到 {actual}，判分选项未唯一对应。"


def quiz_error(question, basis, *, explanation=True, body=""):
    if problem := premise_error(question.question) or logic_error(question.question):
        return problem
    # Distractors and requests to identify a false proposition are not assertions.
    if not re.search("错误|不正确|不成立|不符合|不可能|反例|为假|不能|有误", question.question):
        if problem := logic_error(question.options[question.answer_index]):
            return problem
    if body and (reason := product_check(question, body)):
        return reason
    value = numeric_choice(question)
    if value is not None and [i for i, s in enumerate(question.options) if Fraction(s) == value] != [question.answer_index]:
        return "按题面独立复算后，正确项不唯一或与判分下标不同。"
    facts = {}
    for label, texts in (("核题依据", basis), ("反馈", getattr(question, "feedback", ()))):
        for i, text in enumerate(texts):
            if issue := explanation_error(text, question, option=i):
                return f"选项 {i+1} 的{label}有冲突。{issue}"
    # Compare only explicit final answers to the same question, never intermediate values.
    texts = [*basis, *getattr(question, "feedback", ())]
    if explanation:
        texts.append(question.explanation)
    if issue := dependency_error([body, *texts]):
        return issue
    for text in texts:
        for claim in assertions(text or ""):
            for match in re.finditer(r"(?:^|[，,])(?:本题|因此|所以)?(?:正确结果|正确答案|最终答案)(?:应为|为|是|=)"
                                     r"(-?\d{1,12}(?:\.\d{1,8})?)([A-Za-zΩ一-鿿]{0,4})(?:$|[，,])", compact(claim)):
                amount, unit = Fraction(match[1]), match[2]
                if facts.setdefault(unit, amount) != amount or (value is not None and not unit and value != amount):
                    return "同一题的最终数值不一致，请逐项复算并统一单位。"
    if explanation:
        return explanation_error(question.explanation, question)


def checked_hints(question, hints):
    if not isinstance(hints, list) or len(hints) != len(question.options):
        return []
    accepted = [None] * len(hints)
    answer = question.options[question.answer_index]
    for i, hint in enumerate(hints):
        if i == question.answer_index or not isinstance(hint, str):
            continue
        if (not hint.strip().endswith(("？", "?")) or compact(answer) in compact(hint)
                or re.search(r"答案|正确项|选[项择]?\s*[A-E]|答对", hint)):
            continue
        # Check assertions even when phrased as a leading question.
        if (not explanation_error(hint.strip()[:-1], question, option=i)
                and not dependency_error([question.explanation, hint.strip()[:-1]])):
            accepted[i] = hint.strip()
    return accepted if any(accepted) else []
