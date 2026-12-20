"""Compile independently prepared course files without requiring a model or a live server."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from course_experiment import compile_course, Presentation
from pptx.util import Inches

HERE = Path(__file__).resolve().parent
OUT = HERE / "screens"
OUT.mkdir(exist_ok=True)


def test_slide(path, rows):
    ppt = Presentation()
    slide = ppt.slides.add_slide(ppt.slide_layouts[6])
    table = slide.shapes.add_table(len(rows), 2, Inches(1), Inches(1), Inches(8), Inches(4)).table
    for i, row in enumerate(rows):
        for j, value in enumerate(row):
            table.cell(i, j).text = value
    ppt.save(path)


def reject(path, **kwargs):
    try:
        compile_course(path, **kwargs)
    except ValueError:
        return
    raise AssertionError("Invalid course data yielded a lab")


def save(name, payload):
    (OUT / name).write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def verify_table():
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "未知材料.pptx"
        rows = [("时刻(min)", "液位(cm)"), ("0", "1.5"), ("2", "2.0"), ("4", "3.5"), ("6", "4.0")]
        test_slide(path, rows)
        result = compile_course(path)
        assert result["activity"]["values"] == [list(r) for r in rows[1:]]
        assert result["checkpoint"]["correct_id"] == "increase"
        assert result["variant"]["checkpoint"]["correct_id"] == "decrease"
        save("new-table.json", result)
        test_slide(path, [("批量", "成本"), ("1", "20"), ("2", "18"), ("3", "16"), ("4", "15")])
        other = compile_course(path)
        assert other["activity"]["output_label"] == "成本"
        assert other["checkpoint"]["correct_id"] == "equal"
        assert other["variant"]["checkpoint"]["correct_id"] == "increase"
        for invalid in [rows[:-1] + [("7", "4.0")], rows[:-1] + [("6", "")],
                        rows[:-1] + [("4", "4.0")], rows[:-1] + [("6", "约4")]]:
            test_slide(path, invalid)
            reject(path)
            test_slide(path, rows)
            assert compile_course(path)["checkpoint"] == result["checkpoint"]
        print("PASS 2 fresh PPTX tables, transfer with changed answers, 4 invalid/valid pairs")


def verify_contrast(path):
    # A reviewer selected both short complete passages. No label, answer or explanation
    # is provided to the compiler. These are tests, not routing rules in the product.
    selection = dict(condition="原子核带正电", contrast="正电荷均匀分布", sources=[
        dict(page=3, quote="整个原子呈胶冻状的球体，正电荷均匀分布\n于球体上，而电子镶嵌在原子球内，在各自的平\n衡位置附近做简谐振动，并发射同频率的电磁波。"),
        dict(page=4, quote="原子由原子核和核外电子构成，原子核带正电，\n占据原子极小一部分空间，而电子带负电，绕\n着原子核转动，如同行星绕太阳转动一样。"),
    ])
    result = compile_course(path, selection=selection)
    assert result["checkpoint"]["correct_id"] == "s1"
    assert result["variant"]["checkpoint"]["correct_id"] == "s0"
    save("new-contrast.json", result)
    reversed_sources = {**selection, "sources": selection["sources"][::-1]}
    assert compile_course(path, selection=reversed_sources)["checkpoint"]["correct_id"] == "s0"
    bad = [{**selection["sources"][0], "page": 4}, selection["sources"][1]]
    reject(path, selection={**selection, "sources": bad})
    assert compile_course(path, selection=selection)["checkpoint"] == result["checkpoint"]
    reject(path, selection={**selection, "condition": "正电"})
    assert compile_course(path, selection=selection)["checkpoint"] == result["checkpoint"]
    print("PASS real PDF, reviewer-selected clauses, reverse order, wrong page and ambiguous condition")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("pdf", type=Path, nargs="?")
    args = parser.parse_args()
    verify_table()
    if args.pdf:
        verify_contrast(args.pdf)
