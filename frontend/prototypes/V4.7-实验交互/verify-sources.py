"""Offline compatibility check. Optionally pass the three original PDFs in lesson order."""
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2] / "backend"))

from knowterra.interaction import prepare_interaction


def check_backend():
    lab = json.loads((HERE / "example-reading.json").read_text(encoding="utf-8"))
    lab.pop("teaching")  # Authored feedback is an optional layer, independent of grading.
    quote = "时间 0、1、2、3 秒对应位置 0、1、4、9 米。"
    target = dict(
        id="motion", title="匀加速运动的位移",
        goal="每隔一秒读一次位置，物体每秒走过的距离相同吗？",
        sources=[dict(id="s1", material_id="motion-demo", page=1, quote=quote)],
        evidence=dict(
            kind="range", input=dict(label="时间", unit="s"), output=dict(label="位置", unit="m"),
            lower="0", upper="3", step="1", precision=0,
            readings={"0": "0", "1": "1", "2": "4", "3": "9"},
        ),
    )
    snippets = {("motion-demo", 1): quote}

    def compile_motion(expression):
        proposal = dict(target_id="motion", kind="range", initial="0", target="2",
                        expression=expression, observe="increments")
        return prepare_interaction(json.dumps(proposal), target, snippets)

    result = compile_motion(["mul", "x", "x"])
    assert result.lab and result.lab.public_payload() == lab, result
    assert compile_motion(["mul", "x", 2]).lab is None
    print("PASS backend v2 payload, incorrect law rejected")


def check_files(files):
    # The digest identifies the exact source version reviewed by eye.
    # This is not an automatic check of the mathematical contents of a page.
    from pypdfium2 import PdfDocument

    digests = [
        "5e28b925723dbfddc32f232118e6afcc98abfc5cbe798c4676fb428541448fa9",
        "037bbde79229a0ee1f68b1c3c5c7d634fc574d9156b93e1302b7a48e048b881a",
        "158d8a9c1cb79fafb66aa05bbbbac8642e98dcd1d7511308e54bcfc823203cb8",
    ]
    examples = json.loads((HERE / "src" / "experiments.json").read_text(encoding="utf-8"))
    for src, lab, digest in zip(files, examples, digests, strict=True):
        path = Path(src)
        assert hashlib.sha256(path.read_bytes()).hexdigest() == digest, lab["id"]
        pages = lab["source"]["pages"]
        with PdfDocument(path) as pdf:
            size = len(pdf)
        assert pages and all(1 <= p <= size for p in pages)
        print(f"PASS {lab['id']} source identity and page range {pages} / {size}")


if __name__ == "__main__":
    check_backend()
    if len(sys.argv) > 1:
        if len(sys.argv) != 4:
            raise SystemExit("usage: python verify-sources.py [TREE.pdf FOURIER.pdf WAVE.pdf]")
        check_files(sys.argv[1:])
