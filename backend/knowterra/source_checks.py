"""Source-side checks. Never rewrite an original or infer correctness from agreement with it."""
import base64
from dataclasses import dataclass
from io import BytesIO
import math
import re

from PIL import Image, ImageChops

from .lesson_checks import arithmetic
from .lesson_derivations import spectral_error


# SI exact values. https://physics.nist.gov/cuu/Constants/Table/allascii.txt
# A tolerance for rounded lecture constants, not a certificate of correctness.
_H_SI = 6.62607015e-34
_J_PER_EV = 1.602176634e-19
_ACTION = re.compile(
    r"(?<![a-zA-Z0-9.])(\d{1,6}(?:\.\d{1,12})?)(?:[x×*·]10\^?\{?([+-]?\d{1,3})\}?|[eE]([+-]?\d{1,3}))"
    r"(eV|J)[·⋅*]?s(?![a-zA-Z/])"
)
_SUPERSCRIPT = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺−", "0123456789-+-")
_ENERGY = r"([+-]?\d{1,8}(?:\.\d{1,8})?)eV"
_ABSORPTION = re.compile(
    rf"(?:基态|初始能量|初态)(?:能量)?(?:为|=)?{_ENERGY}吸收(?:了)?{_ENERGY}后"
    rf"(?:的)?(?:能量|能级)(?:为|等于|=){_ENERGY}"
)


def _normal(text):
    return re.sub(r"\s+", "", text.translate(_SUPERSCRIPT).replace(r"\times", "×").replace(r"\cdot", "·"))


def _action_issue(text):
    for part in re.split(r"[。；;！!]", text):
        if re.search(r"[?？]|误写|误作|勘误|更正|错误|辨析|是否|不应|不能|假设", part):
            continue
        part = _normal(part)
        for m in _ACTION.finditer(part):
            prefix = part[max(0, m.start()-70):m.start()]
            if ("约化" in prefix or "ℏ" in prefix or
                    not re.search(r"(?<![a-zA-Z])h[=≈]|普朗克常数", prefix)):
                continue
            if re.search(r"[,，、]", re.split(r"h[=≈]|普朗克常数", prefix)[-1]):
                continue
            exponent = int(m[2] or m[3])
            number = float(m[1]) * 10.0 ** exponent if abs(exponent) < 100 else math.inf
            si = number * (_J_PER_EV if m[4] == "eV" else 1)
            if not math.isclose(si, _H_SI, rel_tol=0.015):
                return "普朗克常数的数量级或单位换算存疑，请按 J·s 和 eV·s 独立换算后再使用。"
    return ""


_BOUND = re.compile(r"(?:≤|<=|\uf0a3|不超过|至多)([^。；;]{0,65})")


def outline_issue(node, pages):
    """Flag unsupported transitions from a bound to an attained state. Never solve by guessing."""
    from .lesson_logic import logic_error
    subject = node.title + "。" + node.summary
    if issue := logic_error(subject):
        return issue
    if issue := _action_issue(subject):
        return issue
    for ref in node.source_refs:
        page = pages.get((ref.material_id, ref.page))
        if not page:
            continue
        # Do not suspend every topic on the same slide for a single bad constant.
        if re.search(r"普朗克常数|(?<![a-zA-Z])h(?:ν|c|[=≈])|能级差.{0,8}波长", _normal(subject)):
            if issue := _action_issue(page.text):
                return f"第 {ref.page} 页 · {issue}"
        if not re.search("碰撞|轰击|撞击", page.text + subject):
            continue
        source = _normal(page.text)
        for clause in re.split("[；。;！!]", _normal(node.summary)):
            if re.search("[？?]|误以为|错误|假设|若|上限|至多|最大|不超过|最多|假如", clause):
                continue
            for m in _ABSORPTION.finditer(clause):
                initial, supplied, result = map(float, m.groups())
                if (supplied > 0 and any(float(v) == supplied for v in re.findall(_ENERGY, source))
                        and math.isclose(initial + supplied, result, abs_tol=1e-8)):
                    # Compare the claimed equality with a bound in the source or
                    # in the very same draft. PDF symbol fonts may encode ≤ as F0A3.
                    for b in _BOUND.finditer(source + "。" + _normal(node.summary)):
                        if any(math.isclose(float(v), result, abs_tol=1e-8)
                               for v in re.findall(_ENERGY, b[1])):
                            return "碰撞可提供的能量只给出上界，还需核对允许能级，不能直接断定全部吸收。"
    return ""


def formula_issue(node, pages):
    """A bad equality in a shared source must not disable independent teaching targets."""
    if reason := outline_issue(node, pages):
        return reason
    subject = node.title + " " + node.summary
    for ref in reversed(node.source_refs):
        page = pages.get((ref.material_id, ref.page))
        if not page:
            continue
        for kind, reason in spectral_error(page.text):
            if kind == "jump" and not re.search("间断|收敛|跳跃|级数和|左右极限|函数值", subject):
                continue
            if kind != "jump" and not re.search("系数|延拓|正弦|余弦|Fourier|傅里叶|[ab]_?n", subject):
                continue
            return f"第 {ref.page} 页文字层 · {reason}"
        for line in page.text.splitlines():
            if ("=" not in line or not re.search(r"\d\s*[a-zA-Z²]+\s*=", line)
                    or re.search("错误|反例|误写|判断|是否|[?？]", line)):
                continue
            note = arithmetic(line)
            if note and note[0] == "单位换算":
                return f"第 {ref.page} 页 · {line[:64]}。{note[1]}"
    return ""


def _open(data):
    with Image.open(BytesIO(data)) as image:
        if image.width * image.height > 4_000_000 or image.format != "PNG":
            raise ValueError
        return image.convert("RGB")


def disappearing_frames(repeats, path):
    """Find ink present before, but absent from, the final overlay (including faded lines).
    Compare only within equal-text groups. Bound additional I/O and thumbnail memory.
    """
    thumbs = {}
    critical = set()
    for key in dict.fromkeys([*repeats.values(), *repeats]):
        asset = path(key)
        if not asset.is_file() or asset.stat().st_size > 3_000_000:
            continue
        try:
            image = _open(asset.read_bytes())
        except (ValueError, OSError, Image.DecompressionBombError):
            continue
        # Estimate ink against the dominant slide background, including dark slides.
        thumb = image.resize((180, 108), Image.Resampling.BOX)
        bg = tuple(max(range(256), key=channel.histogram().__getitem__) for channel in thumb.split())
        ink = ImageChops.difference(thumb, Image.new("RGB", thumb.size, bg))
        r, g, b = ink.split()
        thumbs[key] = ImageChops.lighter(r, ImageChops.lighter(g, b))
    for key, final in repeats.items():
        if final in thumbs and key in thumbs:
            lost = ImageChops.subtract(thumbs[key], thumbs[final])
            if sum(lost.histogram()[32:]) >= 8:
                critical.add(key)
    return critical


_AXES = re.compile(r"(?m)^\s*x\s*\n\s*y\s*\n\s*[Oo0]|横轴|纵轴|横坐标|纵坐标|坐标图|曲线图|折线图")
_FORMULA = re.compile(r"(?:f\s*\(\s*x\s*\)|y)\s*=\s*([^\n，,。;；在]{1,90}?)\s*(?:在|[,，])\s*"
                      r"(?:x\s*∈\s*)?\[\s*0\s*[,，]\s*(π|\d{1,6}(?:\.\d{1,6})?)\s*\]")
_COLORS = {"红": 0, "绿": 1, "蓝": 2}


def plot_required(page, node):
    if not (page.media or page.visual_only):
        return False
    return bool(_AXES.search(page.text) or
                (page.visual_only or _FORMULA.search(page.text)) and
                re.search("曲线|坐标图|图例|折线|图像读数", node.title + node.summary))


def _polynomial(expression, x):
    """Small polynomial grammar. A flattened fraction is a hypothesis, never a correction."""
    expression, flat = re.subn(r"(?<![a-z0-9])((?:π|\d{1,5})?x2?)\s+([1-9]\d{0,4})(?!\d)",
                               lambda m: m[1].replace("x2", "x²") + "/" + m[2], expression)
    expression = re.sub(r"\s+", "", expression.replace("−", "-").replace("²", "^2"))
    if not expression or expression[-1] in "+-" or re.search(r"[+-]{2}", expression):
        return None
    total = 0.
    for term in re.findall(r"[+-]?[^+-]+", expression):
        parts = re.fullmatch(r"([+-]?)(π|\d{1,6}(?:\.\d{1,6})?)?(\*?x(?:\^2)?)?(?:/([1-9]\d{0,5}))?", term)
        if not parts or not (parts[2] or parts[3]) or (not parts[2] and parts[3].startswith("*")):
            return None
        sign, coeff, power, divisor = parts.groups()
        value = math.pi if coeff == "π" else float(coeff or 1)
        value *= x ** (2 if "^" in power else 1) if power else 1
        total += (-value if sign == "-" else value) / int(divisor or 1)
    return expression, total, bool(flat)


def _axis(mask):
    """Find a single thin dark axis, not a dark header or a table."""
    rows = []
    width, height = mask.size
    data = mask.tobytes()
    for i in range(height):
        line = data[i*width:(i+1)*width]
        # Other curves often cross or obscure a few pixels of the axes.
        if line.count(255) < width * .1:
            continue
        line = re.sub(rb"(?<=\xff)\x00{1,9}(?=\xff)", lambda m: b"\xff"*len(m[0]), line)
        for m in re.finditer(rb"\xff{15,}", line):
            if (width * .14 <= len(m[0]) < width * .96
                    and data[i*width+m.start():i*width+m.end()].count(255) > len(m[0]) * .8):
                rows.append((i, m.start(), m.end()))
    if not rows or rows[-1][0] - rows[0][0] > 5:
        return None
    best = max(rows, key=lambda row: row[2] - row[1])
    line = [row for row in rows if row[0] == best[0]]
    if len(line) == 2 and line[1][1]-line[0][2] <= width * .015:
        return best[0], line[0][1], line[1][2]
    return best


@dataclass(frozen=True)
class Plot:
    color: str
    origin: tuple
    endpoint: tuple
    side: str
    ordinates: tuple

    def follows(self, expression, end):
        """Test the shape on a linear plot with unknown positive vertical scale.

        Normalize at the largest magnitude, not necessarily the right endpoint.
        This is a contradiction test, never a proof of the exact y scale.
        """
        values = [_polynomial(expression, end*i/4)[1] for i in range(5)]
        span = max(map(abs, values))
        height = max(map(abs, self.ordinates))
        if span < 1e-9:
            return height <= 3
        return height > 3 and all(abs(y - height*v/span) <= 4 + height*.08
                                  for v, y in zip(values, self.ordinates))


def read_plot(encoded, legend=""):
    """One origin and one coloured trace on its right. Never infer numeric scale from pixels."""
    try:
        image = _open(base64.b64decode(encoded, validate=True))
    except (ValueError, OSError, Image.DecompressionBombError):
        return None
    r, g, b = channels = image.split()
    hi = ImageChops.lighter(r, ImageChops.lighter(g, b))
    lo = ImageChops.darker(r, ImageChops.darker(g, b))
    neutral = ImageChops.subtract(hi, lo).point(lambda a: 255 if a < 24 else 0)
    mask = ImageChops.darker(neutral, hi.point(lambda a: 255 if a < 210 else 0))
    x_axis, y_axis = _axis(mask), _axis(mask.transpose(Image.Transpose.TRANSPOSE))
    if not x_axis or not y_axis:
        return None
    y, left, right = x_axis
    x, top, bottom = y_axis
    if not (left <= x < right and top < y <= bottom+3):
        return None
    def point(a, b):
        return round(a*100/image.width, 2), round(b*100/image.height, 2)

    found = []
    for color, i in _COLORS.items():
        if legend and legend != color:
            continue
        others = ImageChops.lighter(channels[i-1], channels[i-2])
        trace = ImageChops.subtract(channels[i], others).point(lambda v: 255 if v >= 65 else 0)
        trace = trace.crop((x+1, max(0, top-8), right, min(image.height, bottom+8)))
        offset = max(0, top-8)
        bounds = trace.getbbox()
        if not bounds or bounds[0] > 5 or bounds[2] < 10:
            continue
        # Reject disconnected legends, dashed extrapolations and multi-valued endpoints.
        projection = trace.getprojection()[0]
        if b"\0\0" in bytes(projection[bounds[0]:bounds[2]]):
            continue
        u = bounds[2]-1
        samples = []
        for column in (bounds[0], round(u/4), round(u/2), round(3*u/4), u):
            pixels = trace.crop((column, 0, column+1, trace.height))
            box = pixels.getbbox()
            if not box or pixels.histogram()[255] < box[3]-box[1]-1:
                break
            a, z = box[1], box[3]
            samples.append(y - offset - (a+z-1)/2)
        if len(samples) != 5:
            continue
        side = "上方" if z+offset < y-2 else "下方" if a+offset > y+2 else "附近"
        found.append(Plot(color, point(x, y), point(x+1+u, y-samples[-1]), side, tuple(samples)))
    return found[0] if len(found) == 1 else None


def _labels(text):
    labels = {}
    for axis, unit in re.findall(r"(横|纵)(?:轴|坐标)[^\n，,；。]{0,18}?(?:单位[为是：: ]*|[（(/])([a-zA-ZμΩ°²/]+)", text):
        labels["x_unit" if axis == "横" else "y_unit"] = unit
    return labels


def plot_checks(node, pages, images):
    """Return private witnesses for independent comparison with the vision response."""
    records = {}
    equation = None
    for ref in node.source_refs:
        key = (ref.material_id, ref.page)
        page = pages.get(key)
        if page and plot_required(page, node) and (match := _FORMULA.search(page.text)):
            equation = (ref.material_id, match)
            break
    conflicts = []
    for ref in node.source_refs:
        key = (ref.material_id, ref.page)
        page = pages.get(key)
        if not page:
            continue
        detected = None
        if not plot_required(page, node):
            if page.visual_only and key in images:
                detected = read_plot(images[key])
            if not detected:
                continue
        where = f"第 {ref.page} 页"
        if key not in images:
            conflicts.append(where + "缺少坐标原图，不能据文字猜曲线。")
            continue
        legends = set(re.findall(r"([红蓝绿])色?(?:实线|线|曲线)", page.text))
        plot = detected or read_plot(images[key], next(iter(legends)) if len(legends) == 1 else "")
        if not plot or len(legends) > 1:
            conflicts.append(where + "坐标轴、图例或曲线端点无法唯一定位。")
            continue
        records[key] = (plot, _labels(page.text))
        match = _FORMULA.search(page.text)
        if not match and equation and equation[0] == ref.material_id and re.search("[奇偶]延拓", page.text):
            match = equation[1]
        if match:
            end = match[2]
            limit = math.pi if end == "π" else float(end)
            result = _polynomial(match[1], limit)
            if not result or not limit:
                conflicts.append(where + "分式、指数或端点无法可靠复算。")
                continue
            expr, value, uncertain = result
            expected = "附近" if abs(value) < 1e-9 else "上方" if value > 0 else "下方"
            if uncertain or expected != plot.side:
                conflicts.append(f"{where}按{'候选式' if uncertain else '题式'} {expr}，"
                                 f"x={end} 得 {value:.4g}，{plot.color}线右端在横轴{plot.side}。"
                                 "请核对分式和端点。")
            elif not plot.follows(expr, limit):
                conflicts.append(where + "按线性坐标取五处对照，曲线与题式不一致。请复核坐标刻度及区间。")
    return records, " ".join(conflicts)


CHART_GUIDANCE = """
标记「坐标核验」的每一张图必须单列 kind="figure"，按实际所见在 diagram 写
{kind:"chart",color:"红或蓝或绿",origin:[x,y],endpoint:[x,y],x_unit:"",y_unit:""}。
分别标两轴交点、正半轴上原实线右端（整页左上为零，百分比，不算延拓虚线）。
单位按原文，未标留空。detail 说明对象、图例及右端在横轴上方、横轴下方或横轴附近。不得推测刻度或精确读数。
先独立看图，再代入题式核对。若符号、单位、条件或图与式矛盾，返回 decision="review" 和 reason。"""


def _equation_disagreement(text, detail):
    """Compare two explicit transcriptions on the same interval, not different exercises."""
    source = _FORMULA.search(text)
    if not source:
        return False
    original = _polynomial(source[1], 1)
    for match in _FORMULA.finditer(detail):
        if not original or match[2] != source[2]:
            continue
        # Three distinct points determine a polynomial of degree <= 2.
        if not _polynomial(match[1], 1):
            return True
        for x in (0, 1, 2):
            if not math.isclose(_polynomial(source[1], x)[1], _polynomial(match[1], x)[1], abs_tol=1e-10):
                return True
    return False


def check_facts(plan, records, images, snippets, pages):
    pending = set(records)
    unsupported = {key for key in snippets if key in pages and pages[key].visual_only}
    for fact in plan.facts:
        key = fact.source.material_id, fact.source.page
        prefix = f"第 {key[1]} 页 · "
        if _equation_disagreement(snippets.get(key, ""), fact.detail):
            return prefix + "同一区间的函数表达式与原式代入复算不一致。"
        for _, reason in spectral_error(fact.detail):
            return prefix + reason
        if (fact.diagram or fact.kind == "figure") and key not in images:
            return prefix + "图示依据缺失。"
        if key not in records:
            if key in unsupported and fact.kind == "figure":
                # Never treat a model's prose alone as a measurement of a textless slide.
                from .lesson_media import _dimensions, _reading
                size = _dimensions(images[key])
                if size and fact.diagram and _reading(fact.diagram, size):
                    unsupported.discard(key)
            continue
        plot, labels = records[key]
        for color, side in re.findall(r"([红绿蓝])色?(?:实线|线|曲线)(?:的)?右端点?(?:位于|在)横轴(上方|下方|附近)", fact.detail):
            if color != plot.color or side != plot.side:
                return prefix + "图例或方位与原图不一致。"
        if fact.kind != "figure":
            continue
        d = fact.diagram or {}
        if d.get("kind") != "chart" or d.get("color") != plot.color:
            return prefix + "图例颜色与原图不符或未核对。"
        if any(d.get(k, "") != labels.get(k, "") for k in ("x_unit", "y_unit")):
            return prefix + "坐标单位缺少依据或横纵轴单位不符。"
        for name in ("origin", "endpoint"):
            pair = d.get(name)
            if (not isinstance(pair, list) or len(pair) != 2
                    or any(type(v) not in (int, float) or not 0 <= v <= 100 for v in pair)
                    or math.dist(pair, getattr(plot, name)) > 3):
                return prefix + "原点或右端坐标与原图不符。"
        delta = d["origin"][1] - d["endpoint"][1]
        sides = set(re.findall("横轴([上下]方|附近)", fact.detail))
        if (sides != {plot.side} or (plot.side == "附近" and abs(delta) > 1)
                or (plot.side == "上方" and delta <= 0) or (plot.side == "下方" and delta >= 0)):
            return prefix + "图示方位与像素读数不一致或未说明。"
        pending.discard(key)
        unsupported.discard(key)
    if pending:
        return f"第 {min(pending)[1]} 页 · 缺少对应的坐标图核验。"
    if unsupported:
        return f"第 {min(unsupported)[1]} 页 · 纯图缺少可核对的结构，保留原图待复核。"
    return ""
