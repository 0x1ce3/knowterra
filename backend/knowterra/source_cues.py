"""Local, source-only cues for actions and methods implicit in a page.

These are prompts to check, not transcriptions, verified facts or graph edges.
"""
from dataclasses import dataclass
import re
import unicodedata


@dataclass(frozen=True)
class Cue:
    label: str
    line: int
    basis: str

    @property
    def hint(self):
        return f"推断待核：{self.label}（{self.basis}）"


_IDENT = r"[A-Za-z_]\w*"
_PUSH = re.compile(
    rf"(?<!\w)(?:push\s*\(\s*{_IDENT}\s*,|{_IDENT}\s*\.\s*push\s*\()"
    rf"\s*(?P<ptr>{_IDENT})\s*\)\s*;\s*(?P=ptr)\s*=\s*(?P=ptr)\s*"
    r"(?:->|\.)\s*(?P<side>left|right|lchild|rchild)\b", re.I)
_LOOP = re.compile(r"\bwhile\s*\([^()]{1,96}\)\s*\{?\s*$")
_PRODUCT = re.compile(
    r"[a-zα-ω]\(([a-z]),([a-z])\)=[a-zα-ω]\(\1\)[*·×]?[a-zα-ω]\(\2\)", re.I)
_INDEPENDENT = re.compile(r"(?:与|不依赖于?|不随)(?:时间|空间|变量\w)(?:无关|变化|改变|$)|time.independent", re.I)


def source_cues(text: str) -> list[Cue]:
    """Look for a repeated push followed by descent, or a separated product ansatz."""
    if not text:
        return []
    cues = []
    if "push" in text.casefold():
        # Preserve line numbers across comments. Never evaluate the supplied program.
        code = re.sub(r"/\*.*?\*/|//[^\n]*|\"[^\"\n]*\"",
                      lambda m: "\n" * m[0].count("\n") or " ", text, flags=re.S)
        for match in _PUSH.finditer(code):
            loop = _LOOP.search(code[max(0, match.start()-150):match.start()])
            if not loop or not re.search(rf"\b{re.escape(match['ptr'])}\b", loop[0]):
                continue
            side = "左" if match["side"].lower().startswith("l") else "右"
            cues.append(Cue(f"沿{side}分支压栈", code.count("\n", 0, match.start())+1,
                            "循环内先压入当前结点，再沿同一指针下行"))
            if len(cues) >= 4:
                break
    if "=" not in text:
        return cues
    lines = unicodedata.normalize("NFKC", text).splitlines()
    compact = [re.sub(r"\s+", "", line) for line in lines]
    for i, line in enumerate(compact, 1):
        product = _PRODUCT.search(line)
        if product and product[1] != product[2]:
            cues.append(Cue("分离变量", i, "二元函数写成两个单变量函数的乘积，核对成立条件"))
            break
        # Mathematical fonts may extract as private-use glyphs with displaced
        # parentheses. Require independent clues and ask to see the original.
        if ("=" in line and line.count("(") >= 3 and re.search("[α-ωΑ-Ω]", line)
                and re.search("[\ue000-\uf8ff]", line) and "," in line):
            context = "".join(compact[max(0, i-12):i+14])
            if _INDEPENDENT.search(context) and len(set(re.findall(r"d([a-z])", context))) >= 2:
                cues.append(Cue("分离变量", i, "条件与分变量导数提示，公式提取失真，须核对原图"))
                break
    return cues
