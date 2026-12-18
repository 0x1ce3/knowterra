"""Small exact checks for explicit claims. Unknown notation stays with the subject reviewer."""
import re
from collections import Counter

# Only signed sums of bounded Cartesian monomials. Never evaluate user expressions.
_TERM = re.compile(r"([+-]?)(\d{0,6})((?:[xyz](?:\^[1-9])?){0,9})")
_VECTOR = r"\(([^(),]{1,60}),([^(),]{1,60}),([^(),]{1,60})\)"
_DOUBLE = re.compile(r"(?<![a-zA-Z])([a-zA-Z])=" + _VECTOR +
                     r".{0,120}?(?:rotrot|curlcurl|∇×∇×)\1=" + _VECTOR)


def polynomial(text):
    result = Counter()
    if not text or len(text) > 60:
        raise ValueError
    for term in re.split(r"(?=[+-])", text.lstrip("+")):
        if not term:
            continue
        match = _TERM.fullmatch(term)
        if not match or not (match[2] or match[3]):
            raise ValueError
        powers = Counter()
        for axis, power in re.findall(r"([xyz])(?:\^([1-9]))?", match[3]):
            powers[axis] += int(power or 1)
        key = tuple(powers[x] for x in "xyz")
        result[key] += (-1 if match[1] == "-" else 1) * int(match[2] or 1)
    return result


def curl(vector):
    result = []
    for i in range(3):
        row = Counter()
        for sign in (1, -1):
            axis = (i + sign) % 3
            for powers, coefficient in vector[(i - sign) % 3].items():
                if powers[axis]:
                    key = list(powers)
                    key[axis] -= 1
                    row[tuple(key)] += sign * coefficient * powers[axis]
        result.append(row)
    return result


def spectral_error(text):
    """Check only the ordinary real expansion, never execute a teacher's formula.

    pypdf emits the upper bound first after ˆ. A flattened ∫ without a
    clear ordering is not evidence for changing a sign or a bound.
    """
    if not any(token in text for token in ("ˆ", "∫", "\\int", "间断", "跳跃")):
        return
    s = re.sub(r"[\s_{}]", "", text.translate(str.maketrans("−，₀⁺⁻", "-,0+-"))
               .replace(r"\pi", "π").replace(r"\sin", "sin").replace(r"\cos", "cos")
               .replace(r"\int", "∫").replace(r"\frac", "").replace(r"\left", "").replace(r"\right", "")
               .replace(r"\,", "").replace("^", ""))
    def excluded(start):
        return re.search(r"误写|错误示范|错例|不能写|不应|并非|判断正误|是否",
                         re.split("[。；]", s[max(0, start-36):start])[-1])

    for m in re.finditer(r"([ab])n=([+-]?\d{1,4})/?([πlL])([ˆ∫])(-?[πlL0])(-?[πlL0])"
                         r"f\(x\)(sin|cos)\(?n(π?x(?:/[lL]|[lL])?)\)?dx", s):
        if excluded(m.start()):
            continue
        symbol, numerator, length, integral, low, high, basis, arg = m.groups()
        if integral == "ˆ":
            low, high = high, low
        if (symbol, basis) not in {("b", "sin"), ("a", "cos")}:
            continue
        if arg not in ({"x"} if length == "π" else {"πx/" + length, "πx" + length}):
            continue
        if high != length or low not in {"-" + length, "0"}:
            yield "bounds", "积分上下限和周期不匹配，请核对负号、上限与下限。"
            continue
        half = low == "0"
        expected = 2 if half else 1
        if int(numerator) != expected:
            # Projection of a basis vector onto itself must give 1.
            argument = "x" if length == "π" else f"πx/{length}"
            yield "norm", (f"取 {basis}({argument}) 作输入，平方积分为 {length}{'/2' if half else ''}，"
                           f"原式得到 {int(numerator)/expected:g}，应为 1。"
                           f"全区间系数用 1/{length}，半区间用 2/{length}。")
    for m in re.finditer(r"(?:间断点|跳跃点)([^。；]{0,48}?)f\(x0\)=(?:1/?2)?[\[(]"
                         r"f\(x(?:0-|-0|0-0)\)\+f\(x(?:0\+|\+0|0\+0)\)[\])](?:/2)?", s):
        if not excluded(m.start()) and not re.search(r"约定|规定|定义|取值为|令|指定|设定|重定",
                                                    s[max(0, m.start()-12):m.start()] + m[1]):
            yield "jump", ("有收敛保证时，左右极限平均给出级数和 S(x₀)。"
                           "例如分段常数函数左右为 0 和 2，点值可取 7，级数仍收敛到 1。请核对是否另约定点值。")


def derivation_error(text):
    for _, reason in spectral_error(text):
        return reason
    compact = re.sub(r"[\s*·]", "", text.translate(str.maketrans(
        {"，": ",", "（": "(", "）": ")", "−": "-", "²": "^2", "³": "^3"})))
    # A circle centre belongs to its plane. Limit this check to explicit
    # Cartesian planes, excluding projections and local coordinate frames.
    if not re.search(r"投影|局部坐标|新原点|平移坐标|坐标原点取|不是|不能|并非", compact):
        plane = re.search(r"平面([xyz])=([+-]?\d{1,8}(?:\.\d{1,8})?)(?:上|内)(?:的圆)?(?:以原点为圆心|圆心(?:是|为|位于)原点)", compact)
        if plane and float(plane[2]) != 0:
            return "圆心必须位于所给平面。用三维坐标代入平面方程，不能把投影圆心当作空间原点。"
    for match in _DOUBLE.finditer(compact):
        try:
            terms = [polynomial(s) for s in match.groups()[1:]]
        except ValueError:
            continue
        if curl(curl(terms[:3])) != terms[3:]:
            return "二次旋度分量复算不符。依次对三个分量取两次旋度，常数的偏导为零。"
    if re.search(r"f(?:只要求|仅知|只知|仅要求|只需)连续[,。]?(?:因此|所以|故|就|即可|便可)(?:可以|可|能)?(?:直接)?(?:对f求导|得出f可导|用f[′'])", compact):
        return "仅有连续性不能对 f 直接求导。检查是否可用原函数。"
    if re.search(r"(?:位于原点的点电荷|点电荷(?:的)?电场).{0,12}(?:在原点|在电荷所在点)(?:处)?(?:的)?旋度(?:也)?(?:为|是|=)(?:零|0)", compact):
        if "位于原点的点电荷" in compact or "电荷所在点" in compact or "点电荷的电场在原点" in compact and "位于" not in compact:
            return "需明确点电荷位置。电荷所在点场无定义，不能断言该点旋度为零。"


def topology_error(stem, answer):
    if (re.search(r"闭曲面|二维单连通", stem)
            and re.search(r"贯穿|贯通|两端通向", stem)
            and not re.search(r"另有|还有|另挖|另一个|并且还有", stem)
            and re.search(r"(?:管道|管廊|隧道|通道|通孔).{0,16}(?:相当于|等同于|构成|形成|属于|就是).{0,8}(?:空洞|封闭内腔)|必须越过管道", answer)):
        return "贯通孔道不能直接当成封闭内腔。分清闭曲线绕孔与闭曲面包围内腔。"


def application_error(stem, explanation):
    """Reject explicit mismatches even if both a writer and a solver chose the same key."""
    if (re.search(r"(?:边界|轮廓).{0,10}向外扩", stem)
            and re.search(r"面积.{0,5}(?:增加|增大)\s*\d+\s*平方|(?:总量|累积值).{0,6}(?:不变|保持)", explanation)
            and not re.search(r"恒为零|处处为零|半径|边长|面积(?:是|为|从|由|增加)|周长|形状是|边界总长", stem)
            and not re.search(r"不一定|无法|不足|不能确定|未给|无法确定", explanation)):
        return "边界外移的距离不是增加的面积。保持区域固定，考查函数变化或方向变化。"
    if (re.search(r"产气|产水|排气|排水|进水|注水", stem)
            and re.search(r"边界|流量计|流出|出口", stem)
            and re.search(r"总产|产[水气].{0,8}减半|源强度总量", stem + explanation)
            and not re.search(r"稳态|稳定状态|无积[存累]|没有积[存累]|不[积蓄][存累]|无储存|收支平衡|守恒模型|恒等式成立", stem)
            and not re.search(r"不能确定|无法确定|信息不足|未给出|不能推出", explanation)):
        return "产出不必等于流出。明确无积存及唯一出口，或采用已定义边界与内部量关系的数学模型。"
    if (re.search(r"(?:网格|分区|分格|划分)(?:划分)?与.{0,8}(?:相同|一致|不变)", stem)
            and re.search(r"(?:等面积|面积相同)", stem)
            and re.search(r"面积.{0,10}(?:两倍|翻倍|扩大|缩小)", stem)
            and not re.search("比例|整体|所有|全部|布局|数量与|数量相同", stem)):
        return "划分不变与仅部分格子的面积改变相互矛盾。说明保持的是数量还是面积。"
    if (re.search(r"(?:轮廓|边界|周界|沿线)", stem)
            and re.search(r"(?:增加|改变|改为|减[少小]|提高|降低)", stem)
            and re.search(r"(?:每单位长度|每米|各处|每一点).{0,12}(?:变为|是多少|为多少|应为)", stem)
            and re.search(r"总长|周长|总量|总读数", explanation)
            and not re.search(r"平均|均值|变化后.{0,14}(?:恒定|相同|不变|均匀)|仍.{0,10}(?:恒定|相同|均匀)|始终.{0,10}(?:均匀|相同|恒定)", stem)
            and not re.search(r"无法确定|不能确定|仅能求|只能确定|不能推出|信息不足", explanation)):
        return "总量除以总长仅得到平均值。问变化后的平均读数，或明确变化后沿线仍均匀。"
    if (re.search(r"平滑|光滑", stem) and re.search("闭合路线|闭合路径|闭路|闭曲线", stem)
            and re.search(r"(?:旋度|局部旋转量)(?:处处)?为零", explanation)
            and not re.search(r"旋度|旋转|无旋|小圈|小环|局部环|涡量|微小|转动", stem)
            and not re.search("未给|未说明|没有给|未必|不能保证|即使|假如|若|假设", explanation.split("旋度")[0])):
        return "平滑不能代替无旋条件。不能默认现场已经满足该前提。"
    if (re.search("闭曲面|封口|封闭曲面|包住|罩住", stem)
            and re.search("地面到天花板|贯穿两端|贯穿整个|两端通向外部", stem)
            and re.search("不能收|无法收|封闭内腔|空洞|不能缩|无法缩", explanation)
            and not re.search("不能等同|并非|不能包|不可能包|不是封闭|无法包", explanation)):
        return "先核对完整曲面能否包住接触外边界的障碍。不能将贯通障碍当成封闭内腔。"
    if re.search(r"(?:厚度|温度|高度|浓度)(?:沿.{0,15}方向的)?(?:切向|法向|向量)?分量", stem):
        return "标量没有方向分量。需要明确记录的是梯度、通量密度或另一个向量。"
    if (re.search(r"环流量|环量|沿闭合.{0,8}累[加积]", stem)
            and not re.search("每条|任意一?条|所有闭|任意闭|任意光滑", stem)
            and re.search(r"(?:环流量|环量|环流积分)(?:为|等于|是|=)(?:0|零).{0,8}?(?:可推|就能|说明|可知|意味着|能断定|则必|则可).{0,10}(?:无旋|旋度为零|旋度处处为零)", explanation)
            and not re.search(r"(?:不能|不足以|无法|不可|并不|不说明|不能仅).{0,18}(?:无旋|旋度)", explanation)):
        return "单条闭路环流为零不能推出局部处处无旋。检查量词，正负贡献可能抵消。"
    if (re.search(r"甲.{0,100}乙", stem) and re.search(r"(?:应当|应该|应|只能|应当只能)采用哪套方案", stem)
            and re.search(r"数值相等|两者等价|结果相同|两者相等", explanation)):
        return "方案等值却要求唯一选择，需补全排除另一方案的约束。"
    if (re.search(r"无人机(?:的)?速度", stem) and re.search(r"气流|风场", stem)
            and not re.search(r"等于风速|随风|风速传感器|测风|流速传感器", stem)):
        return "无人机速度不能作为气流速度，需说明测量对象和两者的关系。"
    if (re.search(r"降雨|排水|流量计", stem) and re.search(r"总水量|总共.{0,10}水量", stem)
            and re.search(r"强度|排水能力|每秒|每分钟", stem)
            and not re.search(r"累计|累积|每单位时间|每分钟排|持续了?\s*[一二三四五六七八九十两\d]+|时间积分", stem + explanation)):
        return "每单位时间排水量与累计水量不同，核对时间区间与量纲。"


def ambiguous_scaling(stem, notes):
    """Do not imply that differentiating u² gives a fixed multiple of du."""
    if not re.search(r"高度函数|法向导数|二阶变化率|梯度|Δu", stem):
        return False
    for note in notes:
        for statement in re.split(r"[。；\n]", note):
            if (re.search(r"平方缩放.{0,12}\d+倍|\d+倍对应平方缩放", statement)
                    and not re.search(r"比例因子|缩放系数|倍数的平方|并非|不能|不对应|未必", statement)):
                return True
    return False
