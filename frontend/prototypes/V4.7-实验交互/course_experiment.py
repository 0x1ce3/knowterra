"""Offline bridge from course evidence to the existing interaction v2 compiler.

Automatic mode requires a complete, rectangular two-column PPTX table.
For a textual contrast, pass an explicit selection of two original excerpts.
No model, grade, project database or outbound calls are involved.
"""
import argparse
from decimal import Decimal
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))

from pptx import Presentation
from knowterra.documents import MAX_UPLOAD_BYTES, all_shapes, extract_document
from knowterra.interaction_coaching import InteractionSpec
from knowterra.lab_math import parse_number
from knowterra.lesson_interactions import _bound_quotes, _verify_target


def axis(header):
    match = re.fullmatch(r"([^\W\d_]\w*)\s*(?:[(（]([^()（）]+)[)）])?", header)
    if not match:
        raise ValueError("无法确认列名或单位。")
    return {"label": match[1], "unit": (match[2] or "").strip()}


def table_selection(slide, page, material, text):
    tables = [s.table for s in all_shapes(slide.shapes) if s.has_table]
    if len(tables) != 1 or len(tables[0].columns) != 2:
        raise ValueError("本页需要且只能有一张两列表格。")
    rows = [[" ".join(cell.text.split()) for cell in row.cells] for row in tables[0].rows]
    if len(rows) < 4 or any(not cell or "|" in cell for row in rows for cell in row):
        raise ValueError("需要完整表头及至少三行读数。")
    quote = "\n".join(" | ".join(row) for row in rows)
    if text.count(quote) != 1:
        raise ValueError("表格与原页读数无法一一对应。")
    xs, ys = zip(*rows[1:])
    ticks = [parse_number(x) for x in xs]
    delta = ticks[1] - ticks[0]
    if delta <= 0 or any(b - a != delta for a, b in zip(ticks, ticks[1:])):
        raise ValueError("输入刻度必须严格递增且等距，不插值补点。")
    for y in ys:
        parse_number(y)
    step = format(Decimal(xs[1]) - Decimal(xs[0]), "f")
    spec = dict(id="table", sources=[dict(id="s", material_id=material, page=page, quote=quote)],
                evidence=dict(kind="range", input=axis(rows[0][0]), output=axis(rows[0][1]),
                              lower=xs[0], upper=xs[-1], step=step,
                              precision=max(len(y.partition(".")[2]) for y in ys)))
    # Use the first three rows in order. The compiler computes a different window for transfer.
    action = dict(target_id="table", kind="range", expression="table",
                  initial=xs[0], target=xs[2], observe="increments")
    return spec, action


def compile_course(path: Path, *, page=None, selection=None):
    if path.stat().st_size > MAX_UPLOAD_BYTES:
        raise ValueError("文件超出课件读取上限。")
    data = path.read_bytes()
    kind, extracted = extract_document(path.name, data)
    material = "source-" + sha256(data).hexdigest()[:16]
    pages = {(material, p.number): p.text for p in extracted if not p.visual_only}
    if selection is None:
        if kind != "pptx":
            raise ValueError("表格模式需要带原生表格的 PPTX。PDF 对照请指定两段原文。")
        slides = Presentation(BytesIO(data)).slides
        if page is None:
            candidates = [i for i, slide in enumerate(slides, 1)
                          if any(s.has_table for s in all_shapes(slide.shapes))]
            if len(candidates) != 1:
                raise ValueError("无法唯一定位表格页，请指定 --page。")
            page = candidates[0]
        if not 1 <= page <= len(slides) or (material, page) not in pages:
            raise ValueError("该页没有可核对的表格。")
        spec, action = table_selection(slides[page-1], page, material, pages[material, page])
    else:
        spec = dict(id="contrast", evidence=dict(kind="compare", condition=selection["condition"],
                                                   contrast=selection["contrast"]),
                    sources=[dict(id=f"s{i}", material_id=material, page=s["page"], quote=s["quote"])
                             for i, s in enumerate(selection["sources"])])
        action = dict(target_id="contrast", kind="compare")
    target = _verify_target(spec, pages)
    snippets = _bound_quotes(target, pages)
    program = InteractionSpec(version=2, target=target, proposal=json.dumps(action), snippets=snippets)
    return json.loads(program.compiled())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    options = parser.add_mutually_exclusive_group()
    options.add_argument("--page", type=int)
    options.add_argument("--selection", type=Path)
    args = parser.parse_args()
    try:
        selection = json.loads(args.selection.read_text(encoding="utf-8-sig")) if args.selection else None
        payload = compile_course(args.source, page=args.page, selection=selection)
        with args.out.open("x", encoding="utf-8") as fp:
            json.dump(payload, fp, ensure_ascii=False, indent=2)
        print(f"OK {payload['activity']['kind']} → {args.out}")
    except (OSError, KeyError, TypeError, ValueError, ArithmeticError) as exc:
        parser.error(str(exc))
