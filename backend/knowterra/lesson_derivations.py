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


def derivation_error(text):
    compact = re.sub(r"[\s*·]", "", text.translate(str.maketrans(
        {"，": ",", "（": "(", "）": ")", "−": "-", "²": "^2", "³": "^3"})))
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
