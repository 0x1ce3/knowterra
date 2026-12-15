"""Render and store images for the PDF pages cited by a generated course."""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
import logging
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from .schema import ProjectDefinition
from .storage import AssetStorage, LocalAssetStorage
from .store import MaterialRecord

logger = logging.getLogger(__name__)


def _render_with_pypdfium(destination: Path, data: bytes, missing: set[int]) -> set[int]:
    try:
        import pypdfium2 as pdfium
    except ImportError:
        return missing
    try:
        destination.mkdir(parents=True, exist_ok=True)
        doc = pdfium.PdfDocument(data)
        try:
            total = len(doc)
            for page in sorted(missing):
                if not 1 <= page <= total:
                    continue
                try:
                    pdf_page = doc[page - 1]
                    try:
                        width = max(pdf_page.get_width(), 1.0)
                        scale = min(2.5, max(1.0, 1200.0 / width))
                        bitmap = pdf_page.render(scale=scale)
                        pil_image = bitmap.to_pil()
                        pil_image.save(destination / f"{page}.png", format="PNG")
                    finally:
                        pdf_page.close()
                except Exception:
                    logger.warning("Could not render page %d with pypdfium2", page)
        finally:
            doc.close()
    except Exception:
        logger.warning("Could not open PDF document with pypdfium2")
    return {page for page in missing if not (destination / f"{page}.png").is_file()}


def render_missing_pdf_images(destination: Path, data: bytes, pages: set[int]) -> set[int]:
    missing = {page for page in pages if not (destination / f"{page}.png").is_file()}
    if not missing:
        return set()
    renderer = shutil.which("pdftoppm")
    if renderer is None:
        remaining = _render_with_pypdfium(destination, data, missing)
        if remaining:
            logger.warning("Cannot prepare PDF page images: pdftoppm is not on the server PATH")
        return remaining
    try:
        destination.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=destination) as temp:
            workspace = Path(temp)
            (workspace / "course.pdf").write_bytes(data)
            for page in sorted(missing):
                try:
                    result = subprocess.run(
                        [renderer, "-f", str(page), "-l", str(page), "-singlefile",
                         "-scale-to", "1200", "-png", "course.pdf", str(page)],
                        cwd=workspace, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=12,
                    )
                    png = workspace / f"{page}.png"
                    if result.returncode == 0 and png.is_file():
                        png.replace(destination / png.name)
                    else:
                        logger.warning("Could not render page %d (exit %d)", page, result.returncode)
                except (OSError, subprocess.TimeoutExpired):
                    logger.warning("Could not render page %d", page)
    except OSError:
        logger.warning("Could not open the PDF rendering workspace")
    return {page for page in missing if not (destination / f"{page}.png").is_file()}


def course_image_key(project_id: str, material_id: str, page: int) -> str:
    return f"{project_id}/{material_id}/{page}.png"


def _render_course_pages(storage: AssetStorage, project_id: str, material_id: str, data: bytes, pages: set[int]):
    def key(page: int) -> str:
        return course_image_key(project_id, material_id, page)

    if isinstance(storage, LocalAssetStorage):
        return render_missing_pdf_images(storage.path(key(1)).parent, data, pages)

    missing = {page for page in pages if not storage.exists(key(page))}
    if not missing:
        return set()
    with TemporaryDirectory() as temp:
        workspace = Path(temp)
        remaining = render_missing_pdf_images(workspace, data, missing)
        for page in missing - remaining:
            storage.put_bytes(key(page), (workspace / f"{page}.png").read_bytes(), "image/png")
        return remaining


def prepare_course_images(
    storage: AssetStorage | Path,
    project_id: str,
    definition: ProjectDefinition,
    materials: list[MaterialRecord],
    uploads: list[tuple[str, bytes]],
):
    if isinstance(storage, Path):
        storage = LocalAssetStorage(storage.parent / "course-assets")
    selected: dict[str, set[int]] = {}
    for region in definition.regions:
        for node in region.nodes:
            for ref in node.source_refs:
                selected.setdefault(ref.material_id, set()).add(ref.page)

    for material, (_, data) in zip(materials, uploads, strict=True):
        if material.format == "pdf" and material.id in selected:
            _render_course_pages(storage, project_id, material.id, data, selected[material.id])


def remove_course_images(storage: AssetStorage | Path, project_id: str):
    if isinstance(storage, Path):
        storage = LocalAssetStorage(storage.parent / "course-assets")
    storage.delete_prefix(project_id)


@contextmanager
def lesson_image_workspace(
    storage: AssetStorage, database: Path, project_id: str, pages_by_material: dict[str, set[int]],
    load_pdf: Callable[[str], bytes | None],
) -> Iterator[tuple[Path, dict[str, tuple[set[int], bool]]]]:
    """Expose the renderer's path contract and hydrate cloud images for this generation only."""
    if isinstance(storage, LocalAssetStorage):
        yield database, _hydrate_lesson_images(storage, storage, project_id, pages_by_material, load_pdf)
    else:
        with TemporaryDirectory(prefix="knowterra-vision-") as temp:
            workspace = Path(temp)
            staging = LocalAssetStorage(workspace / "course-assets")
            missing = _hydrate_lesson_images(storage, staging, project_id, pages_by_material, load_pdf)
            yield workspace / database.name, missing


def _hydrate_lesson_images(
    storage: AssetStorage, staging: LocalAssetStorage, project_id: str,
    pages_by_material: dict[str, set[int]], load_pdf: Callable[[str], bytes | None],
) -> dict[str, tuple[set[int], bool]]:
    unresolved = {}
    for material_id, pages in pages_by_material.items():
        missing = set()
        for page in pages:
            key = course_image_key(project_id, material_id, page)
            if storage is staging:
                if not storage.exists(key):
                    missing.add(page)
            elif (image := storage.get_bytes(key)) is None:
                missing.add(page)
            else:
                staging.put_bytes(key, image, "image/png")
        if not missing:
            continue
        pdf = load_pdf(material_id)
        if pdf is None:
            unresolved[material_id] = missing, False
            continue
        remaining = _render_course_pages(staging, project_id, material_id, pdf, missing)
        if storage is not staging:
            for page in missing - remaining:
                key = course_image_key(project_id, material_id, page)
                storage.put_bytes(key, staging.path(key).read_bytes(), "image/png")
        if remaining:
            unresolved[material_id] = remaining, True
    return unresolved
