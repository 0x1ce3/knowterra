"""Resolve optional visual evidence locally, outside the page writer's control."""

import base64
import math
import struct

from pydantic import ValidationError

from .schema import BinaryTraversalBlock, DiagramReading, ImageNote, LessonImage


VISION_GUIDANCE = """
仅看随附原图，每个 figure 可选 diagram。纯图页必须按可见内容提供对应的 figure 和 diagram，结构不明则返回 review。坐标为整张图从左上起的百分比 [x,y]。
单棵二叉树 {kind:"tree",root,children,points}，children 必须为按结点 ID 作键的对象，每项为[左ID或null,右ID或null]，叶子也有键，禁止无键数组，points 按结点ID标中心。
同平面电流元示意 {kind:"current",points:{origin:电流元起点,tip:电流箭头尖端,field:场点}}，透视图勿填。
明确倍率 {kind:"ratio",relation:"甲是乙的两倍"}，逐字抄写对象和数值。"""


def source_line(lines, fragment):
    """Only unique, contiguous whole lines can establish the page offset."""
    if not isinstance(fragment, str) or not fragment.strip():
        return None
    parts = [line.strip() for line in fragment.strip().splitlines()]
    original = [line.strip() for line in lines]
    hits = [i + 1 for i, line in enumerate(original)
            if line == parts[0] and original[i:i + len(parts)] == parts]
    return hits[0] if len(hits) == 1 else None


def _dimensions(encoded):
    try:
        header = base64.b64decode(encoded[:32], validate=True)
        if header.startswith(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") and len(header) == 24:
            width, height = struct.unpack(">II", header[16:])
            if width and height:
                return width, height
    except ValueError:
        pass
    return None


def _reading(raw, size):
    try:
        data = DiagramReading.model_validate(raw)
        # Never use a supplied answer or fields from a different diagram type.
        if data.kind == "ratio":
            return DiagramReading(kind="ratio", relation=data.relation) if data.relation else None
        if data.kind == "tree":
            tree = BinaryTraversalBlock(type="binary-traversal", mode="orders", title="原图",
                                        root=data.root, children=data.children)
            if data.points and data.points.keys() != tree.children.keys():
                return None
            return DiagramReading(kind="tree", root=tree.root, children=tree.children, points=data.points)
        if set(data.points) != {"origin", "tip", "field"}:
            return None
        x, y = data.points["origin"]
        # Convert screen coordinates to Cartesian, preserving the PNG aspect ratio.
        (u, v), (r, s) = [((a - x) * size[0], (y - b) * size[1])
                          for a, b in (data.points[k] for k in ("tip", "field"))]
        if not (math.hypot(u, v) and math.hypot(r, s)):
            return None
        cross = u * s - v * r
        angle = math.degrees(math.atan2(abs(cross), u * r + v * s))
        direction = None
        if 3 < angle < 177:
            direction = "垂直纸面向外" if cross > 0 else "垂直纸面向里"
        return DiagramReading(kind="current", points=data.points, angle=round(angle, 1), direction=direction)
    except ValidationError:
        return None


def bind_media(page, facts, images, flags):
    if page.placeholder:
        return
    for fact in facts:
        key = fact.source.material_id, fact.source.page
        if (fact.kind == "figure" and fact.diagram and key in images and fact.source in page.sources
                and not any(image.source == fact.source for image in page.images)):
            page.images.append(LessonImage(source=fact.source, caption="课件原图"))
    for image in page.images:
        key = image.source.material_id, image.source.page
        size = _dimensions(images.get(key, ""))
        image.reading = None
        if not size:
            image.notes = []
            flags.append(f"{page.id}：第 {key[1]} 页原图尺寸不可核，已隐藏坐标。")
            continue
        candidates = [f.diagram for f in facts if f.kind == "figure" and f.source == image.source and f.diagram]
        if not candidates:
            continue
        image.notes = []
        if candidates[0].get("kind") == "chart" and all(d == candidates[0] for d in candidates):
            from .source_checks import read_plot
            chart = read_plot(images[key], candidates[0].get("color"))
            if chart:
                image.notes = [
                    ImageNote(label="两轴交点", detail="先看横轴的位置，再沿实线向右读。", x=chart.origin[0], y=chart.origin[1]),
                    ImageNote(label=f"{chart.color}线右端", detail=f"实线右端在横轴{chart.side}。具体数值还需核对刻度和题式。",
                              x=chart.endpoint[0], y=chart.endpoint[1]),
                ]
                continue
        if all(item == candidates[0] for item in candidates):
            image.reading = _reading(candidates[0], size)
        data = image.reading
        if not data:
            flags.append(f"{page.id}：第 {key[1]} 页图上对象不唯一或标注不全，请对照原图。")
            continue
        flags.append(f"{page.id}：第 {key[1]} 页为模型识读，位置、方向与图中文字待核。")
        if data.kind == "tree" and any(isinstance(block, BinaryTraversalBlock) and
                                       block.children.keys() != data.children.keys() for block in page.blocks):
            flags.append(f"{page.id}：原图与实验的结点标识不同，不能自动核对左右关系。")
        for label, (x, y) in data.points.items():
            if data.kind == "tree":
                left, right = data.children[label]
                title, detail = label, f"左孩子 {left or '空'}，右孩子 {right or '空'}。"
            else:
                title, detail = {
                    "origin": ("电流元起点 O", "两个矢量都从 O 出发。"),
                    "tip": ("电流方向 A", "O → A 给出电流元 I dℓ 的方向。"),
                    "field": ("场点 P", "位矢 r 从 O 指向场点 P。"),
                }[label]
            image.notes.append(ImageNote(label=title, detail=detail, x=x, y=y))
