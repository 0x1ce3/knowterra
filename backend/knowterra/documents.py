from io import BytesIO
from pathlib import PurePath
from zipfile import BadZipFile, ZipFile

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pypdf import PdfReader

from .schema import SourcePage

MAX_UPLOAD_BYTES = 12 * 1024 * 1024
MAX_PAGES = 120
MAX_TEXT_LENGTH = 100_000


class DocumentError(ValueError):
    pass


def extract_document(filename: str, contents: bytes) -> tuple[str, list[SourcePage]]:
    kind = PurePath(filename).suffix.lower().lstrip(".")
    if kind not in {"pdf", "pptx"}:
        raise DocumentError("请选择 PDF 或 PPTX 课件。")
    if not contents:
        raise DocumentError("课件文件为空。")
    try:
        raw_pages = pdf_pages(contents) if kind == "pdf" else slide_pages(contents)
        pages = []
        total = 0
        for number, (content, media) in enumerate(raw_pages, start=1):
            lines = [" ".join(line.split()) for line in content.splitlines()]
            text = "\n".join(line for line in lines if line)
            if not text and not media:
                continue
            visual_only = not text
            if visual_only:
                text = "本页含图形或图像，可提取文字为空。请结合原页图像与相邻标题定位。"
            total += len(text)
            if total > MAX_TEXT_LENGTH:
                raise DocumentError("课件文字过长，请拆分成较小的课件后再上传。")
            pages.append(SourcePage(number=number, text=text, visual_only=visual_only, media=media))
    except DocumentError:
        raise
    except Exception as error:
        raise DocumentError("无法读取这个文件，请检查课件是否损坏或加密。") from error
    if not pages:
        raise DocumentError("未找到可提取的文字。请上传文字可选中的 PDF，或含文本框的 PPTX。")
    return kind, pages


def pdf_pages(contents: bytes):
    if b"%PDF-" not in contents[:1024]:
        raise DocumentError("文件内容与 PDF 格式不符。")
    reader = PdfReader(BytesIO(contents))
    if reader.is_encrypted:
        raise DocumentError("请先解除 PDF 的保护，再上传课件。")
    if len(reader.pages) > MAX_PAGES:
        raise DocumentError(f"课件最多支持 {MAX_PAGES} 页，请拆分后再上传。")
    drawing_operators = {b"Do", b"INLINE IMAGE", b"S", b"s", b"f", b"F", b"f*", b"B", b"B*", b"b", b"b*", b"sh", b"Tj", b"TJ"}
    for page in reader.pages:
        text = page.extract_text() or ""
        try:
            stream = page.get_contents()
            operators = set() if stream is None else {op for _, op in stream.operations}
            # Mixed pages matter too. A drawing can also be decoration; never
            # infer that a diagram has been understood from an operator alone.
            visible = drawing_operators - ({b"Tj", b"TJ"} if text.strip() else set())
            media = ["figure"] if operators & visible else []
        except Exception:
            if not text.strip():
                raise
            media = ["unknown"]
        yield text, media


def slide_pages(contents: bytes):
    try:
        with ZipFile(BytesIO(contents)) as archive:
            members = archive.infolist()
            if "ppt/presentation.xml" not in archive.namelist():
                raise DocumentError("文件内容与 PPTX 格式不符。")
            if len(members) > 3500 or sum(part.file_size for part in members) > 96 * 1024 * 1024:
                raise DocumentError("PPTX 解压后体积过大，请缩减课件大小。")
    except BadZipFile as error:
        raise DocumentError("文件内容与 PPTX 格式不符。") from error

    presentation = Presentation(BytesIO(contents))
    if len(presentation.slides) > MAX_PAGES:
        raise DocumentError(f"课件最多支持 {MAX_PAGES} 张幻灯片，请拆分后再上传。")
    for slide in presentation.slides:
        text = "\n".join(shape_text(slide.shapes))
        media = set()
        for shape in all_shapes(slide.shapes):
            if shape.has_table:
                media.add("table")
            elif shape.shape_type in (MSO_SHAPE_TYPE.PICTURE, MSO_SHAPE_TYPE.CHART,
                                      MSO_SHAPE_TYPE.FREEFORM, MSO_SHAPE_TYPE.LINE,
                                      MSO_SHAPE_TYPE.EMBEDDED_OLE_OBJECT) or (
                    shape.shape_type == MSO_SHAPE_TYPE.AUTO_SHAPE and not shape.text.strip()) or (
                    shape.is_placeholder and any(el.tag.endswith("}blip") for el in shape._element.iter())):
                media.add("figure")
        if any(el.tag.endswith("}oMath") for el in slide._element.iter()):
            media.add("formula")
        if not text.strip() and any(not shape.is_placeholder for shape in slide.shapes):
            media.add("figure")
        yield text, sorted(media)


def all_shapes(shapes):
    for shape in shapes:
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
            yield from all_shapes(shape.shapes)
        else:
            yield shape


def shape_text(shapes):
    for shape in shapes:
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
            yield from shape_text(shape.shapes)
        elif shape.has_text_frame:
            # Converted presentations can store slide numbers as the literal
            # field placeholder. Exclude only standalone automatic numbers.
            if shape.text_frame.text.strip() == "<编号>" and any(
                    el.tag.endswith("}fld") and el.get("type") == "slidenum" for el in shape._element.iter()):
                continue
            yield shape.text_frame.text.replace("\v", "\n")
        elif shape.has_table:
            for row in shape.table.rows:
                yield " | ".join(cell.text for cell in row.cells if not cell.is_spanned)
