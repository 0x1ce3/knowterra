import asyncio
from hashlib import sha256
import json
import logging
from collections import defaultdict
from collections.abc import Callable
from contextlib import ExitStack, asynccontextmanager
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from time import monotonic
from uuid import uuid4

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import ValidationError
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from .classroom import audit_model_change, class_members, current_identity, install_classroom
from .publication import delivery_definition, revision as release_revision, version_report
from .submissions import (
    PracticeSubmission, QuizSubmission, check_submission, check_version, group_version, practice_key, quiz_key,
)
from .bst import generate_practice, operation_for, walkthrough
from .chapter_orchestrator import chapter_glossary, chapter_nodes, detect_duplicate_definitions, is_ready
from .course_audit import course_audit
from .course_images import course_image_key, lesson_image_workspace, prepare_course_images, remove_course_images
from .documents import MAX_UPLOAD_BYTES, DocumentError, extract_document
from .example import EXAMPLE_ID
from .icons import resolve_node_icon
from .lab import LabBlock
from .ponder import resolve_node_ponder
from .lab_generation import generate_lab, lab_kind
from .lesson_generation import EvidencePlan, TeachingConflict, generate_lesson, generate_lesson_practice
from .lesson_queue import LessonQueue
from .lesson_practice import feedback_for
from .model import ROOT, ModelError, Settings, generate_project, source_window, tutor_answer
from .lesson_status import (
    PRACTICE_INCOMPLETE, content_status, effective_status, practice_only, protected_lesson, publication_issue, quality_status,
)
from .quality import has_current_score, regenerate_page, repair_degraded_pages, score_lesson
from .schema import (
    MAX_PROJECT_REGIONS,
    BinaryTraversalBlock,
    ChatTurn,
    CreateSessionRequest,
    ExplorationMap,
    Lesson,
    LessonPage,
    LessonStatus,
    Node,
    PredictionBlock,
    ProjectDefinition,
    RenameSessionRequest,
    SendMessageRequest,
    SourceRef,
)
from .storage import AssetStorageError, LocalAssetStorage, create_asset_storage
from .atlas_recipes import VERSION as ATLAS_VERSION, project_world
from .traversal_course import TRAVERSAL_ID
from .store import MaterialRecord, Store, tracks_transfer
from .teaching import can_teach
from .study_route import study_route, teaching_nodes
MAX_FILES_PER_PROJECT = MAX_PROJECT_REGIONS - 1  # One region is reserved for the course overview.
PRACTICE_JOB_SUFFIX = "#practice"
EXPERIMENT_JOB_SUFFIX = "#experiment"
logger = logging.getLogger(__name__)


def _exploration_overview(definition: ProjectDefinition, progress: dict, weak_counts: dict[str, int]):
    nodes = {node.id: node for region in definition.regions for node in region.nodes}
    ancestry = definition.ancestor_index()
    descendants = defaultdict(list)
    scopes = {}
    for region in definition.regions:
        for node in region.nodes:
            chain = ancestry[node.id]
            for ancestor in chain:
                if can_teach(node):
                    descendants[ancestor.id].append(node.id)
            by_level = {item.level: {"id": item.id, "title": item.title, "level": item.level}
                        for item in [*chain, node] if item.level in {"domain", "chapter"}}
            scopes[node.id] = {**by_level, "region": {"id": region.id, "title": region.title, "level": "region"}}

    def rate(ids, flag):
        return sum(bool(progress.get(key, {}).get(flag)) for key in ids) / len(ids) if ids else 0.0

    targets = [k for k, n in nodes.items() if can_teach(n)]
    summary = {
        "overall_explored_rate": rate(targets, "explored"),
        "overall_mastered_rate": rate(targets, "mastered"),
        "by_node": {
            node_id: {"explored_rate": rate(ids, "explored"), "mastered_rate": rate(ids, "mastered"),
                      "weak_count": sum(weak_counts.get(key, 0) for key in ids), "descendant_count": len(ids)}
            for node_id, ids in descendants.items()
        },
    }
    links = []
    for edge in definition.edges:
        left, right = scopes[edge.source], scopes[edge.target]
        for level in ("domain", "chapter", "region"):
            if level in left and level in right and left[level]["id"] != right[level]["id"]:
                links.append({**edge.model_dump(mode="json"), "source_title": nodes[edge.source].title,
                              "target_title": nodes[edge.target].title,
                              "source_scope": left[level], "target_scope": right[level]})
                break
    return summary, links


def _request_learner(learner_id: str | None = None, x_learner_id: str | None = Header(default=None)) -> str:
    if identity := current_identity():
        return identity.learner_id
    return (learner_id or "").strip() or (x_learner_id or "").strip() or "default"


def _tutor_pedagogy(store: Store, project_id: str, node: Node, page_id: str | None,
                    learner_id: str = "default") -> dict:
    context = {}
    current = next((p for p in node.lesson.pages if p.id == page_id and not p.placeholder), None) if node.lesson else None
    if page_id and not current:
        raise HTTPException(409, "该讲解页已更新或仍待核，请重新选择。")
    if current:
        from .lesson_practice import practice_page_content
        context["reading"] = dict(id=current.id, title=current.title, text=practice_page_content(current)[:2200],
                                  sources=[r.model_dump() for r in current.sources])
    cached = store.latest_lesson_evidence(project_id, node.id)
    if cached:
        try:
            plan = EvidencePlan.model_validate_json(cached)
        except ValidationError:
            pass
        else:
            refs = {(ref.material_id, ref.page) for ref in node.source_refs}
            if current and current.sources:
                refs &= {(r.material_id, r.page) for r in current.sources}
            facts = [fact for fact in plan.facts if (fact.source.material_id, fact.source.page) in refs]
            if facts:
                context.update(facts=[{"kind": fact.kind, "detail": fact.detail[:320],
                                       "source": fact.source.model_dump(mode="json")} for fact in facts[:16]],
                               likely_confusions=plan.likely_confusions)
    lesson = node.lesson
    if lesson:
        selected = [page for page in lesson.pages if page.id == page_id]
        if lesson.goal:
            context["goal"] = lesson.goal
        claims = [{"page_id": page.id, "claim": page.claim} for page in selected or lesson.pages if page.claim]
        if claims:
            context["claims"] = claims

    mistakes = []
    for attempt in store.recent_wrong_answers(project_id, node.id, learner_id=learner_id):
        result = attempt["result"]
        selected_option = result.get("selected_option")
        mistake = {key: result[key] for key in ("hint", "explanation", "review_page") if result.get(key)}
        if type(selected_option) is int:
            mistake["selected_option"] = selected_option
        group, index = attempt["set_index"], attempt["question_index"]
        if lesson and 0 <= group < len(lesson.practice) and 0 <= index < len(lesson.practice[group]):
            revision = lesson.first_practice_revision if group == 0 else 0
            current = lesson.practice[group][index]
            if (revision == attempt["revision"]
                    and (not attempt.get("version") or attempt["version"] == group_version(lesson, group))
                    and current.answer_index == result.get("answer_index")
                    and current.review_page == result.get("review_page")):
                mistake["question"] = current.question
                if type(selected_option) is int and 0 <= selected_option < len(current.options):
                    mistake["selected_option_text"] = current.options[selected_option]
        if mistake and (not page_id or result.get("review_page") == page_id):
            if "question" not in mistake:
                mistake = {"stale": True, "review_page": result.get("review_page")}
            mistakes.append(mistake)
    if mistakes:
        context["recent_wrong_answers"] = mistakes
    return context


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_environment()
    store = Store(settings.database)
    asset_storage = create_asset_storage(settings.database.parent / "course-assets")
    asset_tasks: dict[str, asyncio.Task] = {}
    quality_tasks: dict[tuple[str, str], asyncio.Task] = {}
    quality_running: set[tuple[str, str]] = set()
    quality_lane = asyncio.Semaphore(1)

    @asynccontextmanager
    async def lifespan(_app):
        await run_in_threadpool(store.initialize)
        if settings.configured:
            lesson_queue.restore()
        try:
            yield
        finally:
            await lesson_queue.close()
            for key, task in quality_tasks.items():
                if key not in quality_running:
                    task.cancel()
            await asyncio.gather(*quality_tasks.values(), return_exceptions=True)
            if asset_tasks:
                await asyncio.gather(*asset_tasks.values(), return_exceptions=True)

    app = FastAPI(title="KnowTerra API", lifespan=lifespan)
    install_classroom(app, store)

    def get_project_row(project_id: str):
        row = store.get_project(project_id)
        if row is None:
            raise HTTPException(404, "找不到这个学习工程。")
        return row

    def definition_of(row) -> ProjectDefinition:
        return ProjectDefinition.model_validate_json(row["definition"])

    def student_definition(row):
        identity = current_identity()
        if not identity or identity.role != "student":
            return definition_of(row)
        with store.connection() as db:
            return delivery_definition(db, row)

    def get_node(definition: ProjectDefinition, node_id: str):
        for region in definition.regions:
            for node in region.nodes:
                if node.id == node_id:
                    if not can_teach(node):
                        raise HTTPException(422, node.teaching_reason or "此处为分组或资料，请查看原文。")
                    return node, region
        raise HTTPException(404, "找不到这个知识卡片。")

    def blocks_payload(blocks):
        return [block.public_payload() if isinstance(block, LabBlock) else block.model_dump(mode="json")
                for block in blocks]

    def assessed_progress(project_id, definition, learner_id):
        progress = store.progress(project_id, learner_id)
        lessons = {key: node.lesson for key, node in definition._nodes_by_id().items() if key in progress}
        for (key, _), (evidence, _) in store.assessments(project_id, lessons, learner_id).items():
            state = progress[key]
            state.update(historical_mastered=state["mastered"], mastered=evidence["mastered"], assessment=evidence)
        return progress

    def project_settings(definition):
        # Only explicit import overrides are pinned. Existing projects follow the service default.
        return replace(settings, model=definition.generation_model) if definition.generation_model else settings

    def project_payload(row, learner_id: str = "default"):
        definition = student_definition(row)
        materials = store.list_materials(row["id"])
        primary_material_id = materials[0]["id"] if materials else ""
        data = definition.model_dump(mode="json", exclude={"outline_decisions"})
        if row["format"] == "custom":
            data["study_route"] = study_route(definition)
        data["atlas_world"] = project_world(definition, row["id"], definition.atlas_world)
        progress = assessed_progress(row["id"], definition, learner_id)
        weak_counts = store.wrong_answer_counts(row["id"], learner_id)
        data["exploration_summary"], data["cross_links"] = _exploration_overview(definition, progress, weak_counts)
        if definition.exploration_map is None and row["format"] != "example":
            data["exploration_map"] = ExplorationMap(
                id="course-map", title=definition.title, route=definition.description,
                children=[
                    ExplorationMap(
                        id=f"section-{index}", title=region.title, route=region.summary,
                        node_ids=[node.id for node in region.nodes],
                    )
                    for index, region in enumerate(definition.regions, 1)
                ],
            ).model_dump(mode="json")
        for region, region_model in zip(data["regions"], definition.regions, strict=True):
            for node, node_model in zip(region["nodes"], region_model.nodes, strict=True):
                node["blocks"] = blocks_payload(node_model.blocks)
                node["weak_count"] = weak_counts.get(node_model.id, 0)
                icon_key, icon_svg = resolve_node_icon(
                    node_model.id, node_model.title, node_model.summary, node_model.icon, node_model.icon_svg
                )
                node["icon"] = icon_key
                node["icon_svg"] = icon_svg
                node["ponder"] = resolve_node_ponder(
                    node_model.id, node_model.title, node_model.summary, node_model.ponder, node_model.blocks
                ).model_dump(mode="json")
                if not node.get("source_refs") and primary_material_id:
                    node["source_refs"] = [
                        {"material_id": primary_material_id, "page": page}
                        for page in node.get("source_pages", [])
                    ]
                # Origin is owned by the server, never by the outline model.
                # The revision tracks the source binding, not progress, layout or lesson edits.
                binding = [node["title"], node["summary"], sorted(
                    (ref["material_id"], ref["page"]) for ref in node["source_refs"])]
                node["origin"] = {
                    "project_id": row["id"], "node_id": node_model.id,
                    "revision": sha256(json.dumps(binding, ensure_ascii=False).encode()).hexdigest(),
                }
                if node_model.lesson:
                    if not current_identity() or current_identity().role != "student":
                        node["lesson"]["delivery_key"] = release_revision(node_model.lesson)
                    node["lesson"]["status"] = effective_status(node_model.lesson)
                    node["lesson"]["practice_only"] = practice_only(node_model.lesson)
                    node["lesson"]["publication_issue"] = publication_issue(node_model.lesson)
                    node["lesson"]["practice_count"] = len(node["lesson"].pop("practice"))
                    if not has_current_score(node_model.lesson):
                        node["lesson"]["quality"] = None
                    for page, page_model in zip(node["lesson"]["pages"], node_model.lesson.pages, strict=True):
                        page["blocks"] = blocks_payload(page_model.blocks)
                    node["can_generate_lab"] = bool(
                        settings.configured and row["format"] == "custom" and lab_kind(node_model.title)
                        and any(page.stage == "interact" for page in node_model.lesson.pages)
                        and not has_generated_experiment(node_model),
                    )
                if node["quiz"]:
                    node["quiz"]["draft_key"] = quiz_key(learner_id, row["id"], node_model.id, node_model.quiz)
                    node["quiz"].pop("answer_index")
                    node["quiz"].pop("explanation")
        if row["format"] == "custom":
            attached = {(ref["material_id"], ref["page"]) for region in data["regions"]
                        for node in region["nodes"] for ref in node["source_refs"]}
            attached.update((r.material_id, r.page) for r in definition.reference_pages)
            attached.update((c.material_id, c.page) for c in definition.source_corrections if c.standalone)
            indexed = [(item.id, page.number) for item in store.list_material_records(row["id"]) for page in item.pages]
            data["source_coverage"] = {
                "total": len(indexed),
                "unmapped": [{"material_id": material_id, "page": page}
                             for material_id, page in indexed if (material_id, page) not in attached],
            }
        return {
            **data,
            "id": row["id"],
            "format": row["format"],
            "created_at": row["created_at"],
            "materials": [
                {
                    "id": item["id"],
                    "filename": item["filename"],
                    "format": item["format"],
                    "page_count": item["page_count"],
                    "created_at": item["created_at"],
                }
                for item in materials
            ],
            "progress": progress,
        }

    async def read_uploads(files: list[UploadFile]) -> list[tuple[str, bytes]]:
        if not files:
            raise HTTPException(422, "请至少上传一份 PDF 或 PPTX 资料。")
        if len(files) > MAX_FILES_PER_PROJECT:
            raise HTTPException(422, f"单个工程最多同时导入 {MAX_FILES_PER_PROJECT} 份资料。")
        payloads: list[tuple[str, bytes]] = []
        for file in files:
            filename = Path((file.filename or "").replace("\\", "/")).name[:250] or "未命名资料"
            try:
                contents = await file.read(MAX_UPLOAD_BYTES + 1)
            finally:
                await file.close()
            if len(contents) > MAX_UPLOAD_BYTES:
                raise HTTPException(413, f"「{filename}」超过 12 MB，请缩减文件或分段上传。")
            payloads.append((filename, contents))
        return payloads

    @app.get("/api/status")
    def status():
        return {
            "database_backend": store.backend,
            "asset_storage_backend": asset_storage.backend,
            "model_configured": settings.configured,
            "fast_model_configured": settings.fast_model_configured,
            "example_id": EXAMPLE_ID,
            "atlas_version": ATLAS_VERSION,
            "atlas_example_id": TRAVERSAL_ID,
            "model_name": settings.model,
            "available_models": list(settings.available_models),
        }

    @app.post("/api/model")
    def select_model(payload: dict):
        nonlocal settings
        raw = payload.get("model") if isinstance(payload, dict) else None
        name = raw.strip()[:120] if isinstance(raw, str) else ""
        if not name:
            raise HTTPException(422, "请提供有效的模型名。")
        if not settings.url:
            raise HTTPException(503, "请先在本地配置 KNOWTERRA_MODEL_URL。")
        merged = tuple(dict.fromkeys((*settings.available_models, name)))
        audit_model_change(store, settings.model, name)
        settings = replace(settings, model=name, models=merged)
        return {
            "model_configured": settings.configured,
            "fast_model_configured": settings.fast_model_configured,
            "example_id": EXAMPLE_ID,
            "model_name": settings.model,
            "available_models": list(settings.available_models),
        }

    @app.get("/api/projects")
    def projects(learner_id: str = Depends(_request_learner)):
        identity = current_identity()
        return [p for p in store.list_projects(learner_id) if not identity or identity.can_access(p["id"])]

    @app.get("/api/projects/{project_id}")
    def project(project_id: str, learner_id: str = Depends(_request_learner)):
        return project_payload(get_project_row(project_id), learner_id)

    @app.get("/api/projects/{project_id}/knowledge-audit")
    def knowledge_audit(project_id: str):
        definition = definition_of(get_project_row(project_id))
        return course_audit(store.list_material_records(project_id), definition)

    def prepare_project_images(project_id, definition, material_records, raw_files):
        try:
            prepare_course_images(asset_storage, project_id, definition, material_records, raw_files)
        except AssetStorageError:
            # Keep the imported course. The original PDF is available to retry on demand.
            logger.warning("Could not store rendered course images for project %s", project_id)

    @app.delete("/api/projects/{project_id}")
    async def delete_project(project_id: str):
        row = get_project_row(project_id)
        if row["format"] == "example":
            raise HTTPException(422, "演示工程不支持删除。")
        classroom = current_identity() is not None
        if classroom and not await run_in_threadpool(store.delete_empty_class_project, project_id):
            raise HTTPException(409, "该课程已有学习记录、对话或发布版本，不能直接删除。")
        lesson_queue.discard(project_id)
        local_assets = isinstance(asset_storage, LocalAssetStorage)
        if local_assets and not classroom:
            store.delete_project(project_id)
        task = asset_tasks.get(project_id)
        if task:
            await asyncio.shield(task)
        try:
            await run_in_threadpool(remove_course_images, asset_storage, project_id)
        except AssetStorageError as error:
            if classroom:
                logger.warning("Empty course removed, asset cleanup pending for %s", project_id)
                raise HTTPException(503, "空课程已删除，课件图片仍需管理员清理。") from error
            raise HTTPException(503, "暂时无法清理课件图片，请重试删除。") from error
        if not local_assets and not classroom:
            store.delete_project(project_id)
        return {"deleted": True}

    def outline_settings(raw_files, learner_id, model):
        # Hash the originals, including graphics not reflected in extracted text.
        scope = sha256(json.dumps([learner_id, [(name, sha256(data).hexdigest())
                                                for name, data in raw_files]]).encode()).hexdigest()
        return replace(settings, model=model or settings.model, outline_store=store, outline_scope=scope)

    @app.post("/api/projects", status_code=201)
    async def create_project(
        files: list[UploadFile] = File(...),
        title: str | None = Form(None),
        model: str | None = Form(None),
        learner_id: str = Depends(_request_learner),
    ):
        started = monotonic()
        raw_files = await read_uploads(files)
        clean_title = title.strip()[:80] if title and title.strip() else None
        clean_model = model.strip()[:120] if model and model.strip() else None
        run_settings = await run_in_threadpool(outline_settings, raw_files, learner_id, clean_model)
        material_records: list[MaterialRecord] = []
        try:
            for filename, contents in raw_files:
                kind, pages = await run_in_threadpool(extract_document, filename, contents)
                material_records.append(MaterialRecord(id=uuid4().hex, filename=filename, format=kind, pages=pages))
            definition = await run_in_threadpool(generate_project, run_settings, material_records, clean_title)
            definition.generation_model = clean_model or None
        except DocumentError as error:
            raise HTTPException(422, str(error)) from error
        except ModelError as error:
            raise HTTPException(error.status, str(error)) from error
        project_id = await run_in_threadpool(store.create_project, definition, material_records, raw_files)
        if settings.vision:
            await run_in_threadpool(
                prepare_project_images, project_id, definition, material_records, raw_files
            )
        created = await run_in_threadpool(lambda: project_payload(get_project_row(project_id), learner_id))
        logger.info("map_ready project=%s elapsed_ms=%s", project_id, round((monotonic() - started) * 1000))
        return created

    @app.post("/api/projects/stream")
    async def create_project_stream(
        files: list[UploadFile] = File(...),
        title: str | None = Form(None),
        model: str | None = Form(None),
        learner_id: str = Depends(_request_learner),
    ):
        started = monotonic()
        raw_files = await read_uploads(files)
        clean_title = title.strip()[:80] if title and title.strip() else None
        clean_model = model.strip()[:120] if model and model.strip() else None
        run_settings = await run_in_threadpool(outline_settings, raw_files, learner_id, clean_model)

        def event(payload: dict) -> str:
            return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"

        async def stream():
            total = len(raw_files)
            material_records: list[MaterialRecord] = []
            try:
                for idx, (filename, contents) in enumerate(raw_files, start=1):
                    yield event({
                        "stage": "extracting",
                        "current": idx,
                        "total": total,
                        "filename": filename,
                        "percent": int((idx - 1) / max(1, total) * 40) + 10,
                    })
                    kind, pages = await run_in_threadpool(extract_document, filename, contents)
                    material_records.append(MaterialRecord(id=uuid4().hex, filename=filename, format=kind, pages=pages))

                yield event({"stage": "generating", "percent": 55})
                definition = await run_in_threadpool(generate_project, run_settings, material_records, clean_title)
                definition.generation_model = clean_model or None

                yield event({"stage": "saving", "percent": 90})
                project_id = await run_in_threadpool(
                    store.create_project, definition, material_records, raw_files, schedule_lessons=True,
                )
                if settings.vision:
                    async def prepare_assets():
                        try:
                            await run_in_threadpool(
                                prepare_project_images, project_id, definition, material_records, raw_files
                            )
                        finally:
                            asset_tasks.pop(project_id, None)
                    asset_tasks[project_id] = asyncio.create_task(prepare_assets())
                created = await run_in_threadpool(lambda: project_payload(get_project_row(project_id), learner_id))
                queue_project(project_id, definition)
                logger.info("map_ready project=%s elapsed_ms=%s", project_id, round((monotonic() - started) * 1000))
                yield event({"stage": "done", "percent": 100, "project": created})
            except (DocumentError, ModelError) as error:
                yield event({"stage": "error", "detail": str(error)})
            except Exception:
                yield event({"stage": "error", "detail": "创建工程失败，请重试。"})

        return StreamingResponse(
            stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @app.get("/api/projects/{project_id}/materials/{material_id}")
    def material_detail(project_id: str, material_id: str):
        get_project_row(project_id)
        row = store.get_material(project_id, material_id)
        if row is None:
            raise HTTPException(404, "找不到这份工程资料。")
        pages = store.pages(row)
        return {
            "id": row["id"],
            "project_id": row["project_id"],
            "filename": row["filename"],
            "format": row["format"],
            "page_count": row["page_count"],
            "created_at": row["created_at"],
            "pages": [page.model_dump() for page in pages],
        }

    def available_page_image(project_id: str, material_id: str, number: int) -> bool:
        try:
            return asset_storage.exists(course_image_key(project_id, material_id, number))
        except ValueError:
            return False
        except AssetStorageError as error:
            raise HTTPException(503, "课件图片存储暂不可用。") from error

    @app.get("/api/projects/{project_id}/materials/{material_id}/pages/{number}")
    def material_page(project_id: str, material_id: str, number: int):
        get_project_row(project_id)
        row = store.get_material(project_id, material_id)
        if row is None:
            raise HTTPException(404, "找不到这份工程资料。")
        for page in store.pages(row):
            if page.number == number:
                return {
                    **page.model_dump(),
                    "image_url": f"/api/projects/{project_id}/materials/{material_id}/pages/{number}/image"
                    if available_page_image(project_id, material_id, number) else None,
                    "material_id": row["id"],
                    "filename": row["filename"],
                    "format": row["format"],
                }
        raise HTTPException(404, "这个来源没有可阅读的文字。")

    @app.get("/api/projects/{project_id}/materials/{material_id}/pages/{number}/image")
    def material_page_image(project_id: str, material_id: str, number: int):
        get_project_row(project_id)
        row = store.get_material(project_id, material_id)
        if not row or number not in {page.number for page in store.pages(row)}:
            raise HTTPException(404, "找不到这个课件页。")
        key = course_image_key(project_id, material_id, number)
        try:
            if isinstance(asset_storage, LocalAssetStorage):
                if asset_storage.exists(key):
                    return FileResponse(asset_storage.path(key), media_type="image/png")
            else:
                image = asset_storage.get_bytes(key)
                if image is not None:
                    return Response(image, media_type="image/png")
        except ValueError:
            pass
        except AssetStorageError as error:
            raise HTTPException(503, "课件图片存储暂不可用。") from error
        raise HTTPException(404, "这个课件页的原图未导入。")

    def related_titles(definition: ProjectDefinition, node_id: str) -> dict[str, str]:
        linked = {edge.target for edge in definition.edges if edge.source == node_id}
        linked.update(edge.source for edge in definition.edges if edge.target == node_id)
        return {item.id: item.title for region in definition.regions for item in region.nodes if item.id in linked}

    def prepare_lesson(project_id: str, node_id: str, report_phase: Callable[[str], None],
                       report_page: Callable[[LessonPage, int, int], None], chapter_id: str | None):
        row = get_project_row(project_id)
        definition = definition_of(row)
        node, region = get_node(definition, node_id)
        if is_ready(node) or protected_lesson(node.lesson):
            return
        # A previously assembled draft can have a W1 fallback page even when
        # the stored status says ready. It has no missing-page checkpoint.
        repair = bool(node.lesson and node.lesson.status == LessonStatus.ready)
        quiz_only = practice_only(node.lesson)
        if node.lesson and not (repair or quiz_only) and not settings.scripted_lessons and chapter_id is None:
            raise HTTPException(409, "补齐缺页需要启用脚本生成，原稿已保留。")
        ancestors = definition.ancestors(node_id)
        scope = chapter_id or next((item.id for item in reversed(ancestors) if item.level == "chapter"), region.id)
        try:
            earlier = chapter_nodes(definition, scope)
        except KeyError:
            earlier = []
        before = next((index for index, item in enumerate(earlier) if item.id == node_id), 0)
        glossary = chapter_glossary(earlier[:before])
        previous_lesson = node.lesson.model_dump_json() if node.lesson else None
        operation = operation_for(node.title, f"{definition.title} {region.title}")
        materials = store.list_material_records(project_id)
        if not node.source_refs and materials:
            node.source_refs = [SourceRef(material_id=materials[0].id, page=page) for page in node.source_pages]
        with ExitStack() as stack:
            generation_settings = project_settings(definition)
            if not quiz_only and settings.vision and row["format"] == "custom":
                pages_by_material = {
                    material.id: {ref.page for ref in node.source_refs if ref.material_id == material.id}
                    for material in materials if material.format == "pdf"
                }
                try:
                    database, missing_by_material = stack.enter_context(lesson_image_workspace(
                        asset_storage, settings.database, project_id, pages_by_material, store.pdf_upload,
                    ))
                except AssetStorageError as error:
                    raise HTTPException(503, "课件图片存储暂不可用。") from error
                if database != settings.database:
                    generation_settings = replace(generation_settings, database=database)
                if missing_by_material and not settings.scripted_lessons:
                    material = next(item for item in materials if item.id in missing_by_material)
                    missing, has_pdf = missing_by_material[material.id]
                    pages = "、".join(map(str, sorted(missing)))
                    detail = "请重试，若仍失败请检查 PDF 渲染服务。" if has_pdf else "请重新导入原 PDF，旧工程没有保存原文件。"
                    raise HTTPException(424, f"缺少「{material.filename}」第 {pages} 页的原图。{detail}")
            neighbors = related_titles(definition, node_id)
            try:
                if quiz_only:
                    # Older inline assembly failures stored all pages, but no practice job.
                    # Reuse the normal independent quiz checks without touching the script.
                    report_phase("composition")
                    lesson = generate_lesson_practice(generation_settings, node.lesson.model_copy(deep=True),
                                                      node.lesson.goal or node.summary)
                    if (not lesson.practice or lesson.pages != node.lesson.pages
                            or lesson.first_practice_revision != node.lesson.first_practice_revision):
                        raise HTTPException(409, "补题结果无效，原课已保留。")
                    lesson.review_flags = [f for f in lesson.review_flags
                                           if f != PRACTICE_INCOMPLETE and not f.startswith("练习失败原因：")]
                    lesson.status = LessonStatus.ready
                    lesson.quality = None
                elif repair:
                    report_phase("composition")
                    lesson = repair_degraded_pages(generation_settings, project_id, node, materials, neighbors)
                else:
                    lesson = generate_lesson(
                        generation_settings, project_id, node, materials, neighbors, evidence_store=store, report_phase=report_phase,
                        separate_practice=operation is not None or settings.scripted_lessons,
                        on_page_ready=report_page,
                        chapter_context={"chapter_glossary": glossary} if glossary else None,
                        hierarchy_context={
                            "level": node.level,
                            "ancestors": [ancestor.title for ancestor in ancestors],
                            "direct_children": [child.title for child in definition.direct_children(node_id)],
                        },
                        neighbor_claims={candidate.id: candidate.lesson.goal for group in definition.regions
                                         for candidate in group.nodes if candidate.id in neighbors
                                         and candidate.lesson and candidate.lesson.goal},
                    )
            except TeachingConflict as error:
                # A missing render can recover on retry. Never persist it as a content error.
                if error.status == 424:
                    raise HTTPException(error.status, str(error)) from error
                # A rejected plan has no safe preview. Persist the stop across prefetch/restart.
                latest = get_project_row(project_id)
                checked = definition_of(latest)
                target = checked._nodes_by_id().get(node_id)
                if (target and not target.lesson and target.source_refs == node.source_refs
                        and (target.title, target.summary) == (node.title, node.summary)):
                    target.teaching_role = "review"
                    target.teaching_reason = str(error)[:240]
                    store.update_definition(project_id, latest["definition"], checked)
                raise HTTPException(error.status, str(error)) from error
            except ModelError as error:
                raise HTTPException(error.status, str(error)) from error
        if operation and not (repair or quiz_only):
            for page in lesson.pages:
                page.blocks = [block for block in page.blocks if not isinstance(block, (PredictionBlock, BinaryTraversalBlock))]
            lab = next((page for page in lesson.pages if page.stage == "interact" and not page.placeholder), None)
            if lab:
                lab.blocks = walkthrough(operation, node.title) + lab.blocks
        report_phase("saving")
        for _ in range(3):
            latest = get_project_row(project_id)
            updated = definition_of(latest)
            target, _ = get_node(updated, node_id)
            current_lesson = target.lesson.model_dump_json() if target.lesson else None
            if current_lesson != previous_lesson or (node.title, node.summary, node.anchor) != (target.title, target.summary, target.anchor) or (
                    target.source_refs and node.source_refs != target.source_refs):
                if previous_lesson is None:
                    return
                raise HTTPException(409, "补页期间原稿已更新，请刷新后重试。")
            if target.lesson and (target.lesson.generation_stats.withheld_pages
                                  or any(p.degraded or p.placeholder for p in target.lesson.pages)):
                # A legacy or invalidated checkpoint may have forced a fresh script.
                # Never replace healthy or teacher-edited pages with that new draft.
                proposed = {page.id: page for page in lesson.pages}
                if any(proposed.get(page.id) != page for page in target.lesson.pages
                       if not page.placeholder and not page.degraded):
                    store.record_generation(project_id, node_id, lesson)
                    raise HTTPException(409, "原讲解已变化，未覆盖已通过的页面。")
            if target.lesson and target.lesson.practice and (
                target.lesson.practice != lesson.practice
                or target.lesson.first_practice_revision != lesson.first_practice_revision
            ):
                raise HTTPException(409, "补页会更换原测验，未覆盖已学版本。")
            if target.lesson and effective_status(lesson) != LessonStatus.ready:
                previous_pages = sum(not page.placeholder and not page.degraded for page in target.lesson.pages)
                candidate_pages = sum(not page.placeholder and not page.degraded for page in lesson.pages)
                if candidate_pages <= previous_pages:
                    store.record_generation(project_id, node_id, lesson)
                    raise HTTPException(409, "本次未新增通过核验的页面，已保留原稿。")
            target.source_refs = node.source_refs
            target.lesson = lesson
            try:
                updated = ProjectDefinition.model_validate(updated.model_dump())
            except ValueError as error:
                raise HTTPException(502, "微课未通过工程校验，请重试。") from error
            generation = (node_id, lesson) if settings.scripted_lessons and not (repair or quiz_only) else None
            if store.update_definition(project_id, latest["definition"], updated, generation=generation):
                return lesson
        raise HTTPException(409, "工程正在被修改，请重试。")

    def prepare_practice(project_id: str, node_id: str):
        definition = definition_of(get_project_row(project_id))
        node, region = get_node(definition, node_id)
        if node.lesson is None or not node.lesson.practice_pending:
            return
        operation = operation_for(node.title, f"{definition.title} {region.title}")
        prepared = None
        if operation is not None:
            review_page = next(page.id for page in node.lesson.pages if page.stage == "interact")
            try:
                groups = [generate_practice(project_settings(definition), operation, node.title, review_page)]
            except ModelError as error:
                raise HTTPException(error.status, str(error)) from error
        elif node.lesson.source == "scripted":
            try:
                prepared = generate_lesson_practice(project_settings(definition), node.lesson, node.lesson.goal or node.summary)
                groups = prepared.practice
            except ModelError as error:
                raise HTTPException(error.status, str(error)) from error
        else:
            raise HTTPException(422, "这个节点没有可复算的二叉搜索树测验。")
        for _ in range(3):
            row = get_project_row(project_id)
            updated = definition_of(row)
            target, _ = get_node(updated, node_id)
            if target.lesson is None or not target.lesson.practice_pending:
                return
            if (target.lesson.pages != node.lesson.pages or target.lesson.goal != node.lesson.goal
                    or target.lesson.first_practice_revision != node.lesson.first_practice_revision):
                raise HTTPException(409, "讲解已更新，需按当前页面重新生成测验。")
            if prepared is not None:
                target.lesson.generation_stats = prepared.generation_stats
                target.lesson.review_flags = list(dict.fromkeys(target.lesson.review_flags + prepared.review_flags))
            target.lesson.practice = groups
            target.lesson.practice_pending = False
            target.lesson.reviewed_by_teacher = False
            target.lesson.published_at = None
            target.lesson.quality = None
            checked = ProjectDefinition.model_validate(updated.model_dump())
            if store.update_definition(project_id, row["definition"], checked):
                return
        raise HTTPException(409, "工程正在被修改，请重试测验。")

    def has_generated_experiment(node):
        return node.lesson is not None and any(
            isinstance(block, LabBlock) for page in node.lesson.pages for block in page.blocks
        )

    def prepare_experiment(project_id: str, node_id: str):
        row = get_project_row(project_id)
        node, _ = get_node(definition_of(row), node_id)
        kind = lab_kind(node.title)
        if kind is None or node.lesson is None:
            raise HTTPException(422, "这一节暂不支持生成可执行实验。")
        if has_generated_experiment(node):
            return
        refs = {(ref.material_id, ref.page) for ref in node.source_refs}
        sources = [f"{material.filename} 第 {page.number} 页\n{source_window(page.text, node.title, 1200)}"
                   for material in store.list_material_records(project_id) for page in material.pages
                   if (material.id, page.number) in refs and not page.visual_only]
        sources.sort(key=lambda text: node.title not in text)
        try:
            experiment = generate_lab(project_settings(definition_of(row)), node.title, kind, sources[:6])
        except ModelError as error:
            raise HTTPException(error.status, str(error)) from error
        for _ in range(3):
            latest = get_project_row(project_id)
            updated = definition_of(latest)
            target, _ = get_node(updated, node_id)
            if has_generated_experiment(target):
                return
            if not target.lesson or target.lesson.pages != node.lesson.pages:
                raise HTTPException(409, "讲解已更新，请按当前页面重新生成实验。")
            page = next((page for page in target.lesson.pages if page.stage == "interact"), None) if target.lesson else None
            if page is None:
                raise HTTPException(409, "没有可用的交互实验页。")
            page.blocks.insert(0, experiment)
            target.lesson.reviewed_by_teacher = False
            target.lesson.published_at = None
            target.lesson.quality = None
            checked = ProjectDefinition.model_validate(updated.model_dump())
            if store.update_definition(project_id, latest["definition"], checked):
                return
        raise HTTPException(409, "工程正在被修改，请重试实验。")

    def persist_quality(project_id: str, node_id: str):
        row = get_project_row(project_id)
        node, _ = get_node(definition_of(row), node_id)
        if (node.lesson is None or node.lesson.source != "scripted" or not settings.scripted_lessons
                or has_current_score(node.lesson) or effective_status(node.lesson) != LessonStatus.ready):
            return
        original = node.lesson.model_dump_json()
        try:
            score = score_lesson(project_settings(definition_of(row)), node.lesson)
        except ModelError:
            score = None
        for _ in range(3):
            row = get_project_row(project_id)
            definition = definition_of(row)
            target, _ = get_node(definition, node_id)
            if target.lesson is None or target.lesson.model_dump_json() != original:
                return
            if score is None:
                note = "五维评分未通过校验，可重新请求评分。"
                if note not in target.lesson.review_flags:
                    target.lesson.review_flags.append(note)
            else:
                target.lesson.quality = score
            if store.update_definition(project_id, row["definition"], definition):
                return

    def schedule_quality(project_id: str, node_id: str) -> None:
        key = project_id, node_id
        if key in quality_tasks:
            return

        async def run():
            try:
                async with quality_lane:
                    quality_running.add(key)
                    await run_in_threadpool(persist_quality, project_id, node_id)
            except HTTPException:
                pass
            finally:
                quality_running.discard(key)
                quality_tasks.pop(key, None)

        quality_tasks[key] = asyncio.create_task(run())

    async def prepare_queued_lesson(project_id: str, node_id: str):
        if node_id.endswith(PRACTICE_JOB_SUFFIX):
            await run_in_threadpool(prepare_practice, project_id, node_id.removesuffix(PRACTICE_JOB_SUFFIX))
            return
        if node_id.endswith(EXPERIMENT_JOB_SUFFIX):
            await run_in_threadpool(prepare_experiment, project_id, node_id.removesuffix(EXPERIMENT_JOB_SUFFIX))
            return
        pending_assets = asset_tasks.get(project_id)
        if pending_assets:
            await asyncio.shield(pending_assets)
        job = lesson_queue.jobs[project_id, node_id]
        loop = asyncio.get_running_loop()

        def report_phase(phase: str):
            loop.call_soon_threadsafe(setattr, job, "phase", phase)

        def report_page(page: LessonPage, completed: int, total: int):
            public_page = {**page.model_dump(mode="json"), "blocks": blocks_payload(page.blocks)}
            loop.call_soon_threadsafe(job.preview, public_page, completed, total)

        completed = await run_in_threadpool(prepare_lesson, project_id, node_id, report_phase, report_page, job.chapter_id)
        if completed is None:
            job.outcome = "preserved"
            return
        job.cache_hit = completed.generation_stats.cache_hit
        job.outcome = "degraded" if any(p.degraded for p in completed.pages) else effective_status(completed).value
        if settings.scripted_lessons and effective_status(completed) == LessonStatus.ready:
            schedule_quality(project_id, node_id)

    lesson_queue = LessonQueue(prepare_queued_lesson, store)

    def queue_project(project_id: str, definition: ProjectDefinition):
        if settings.configured:
            lesson_queue.enqueue([
                (project_id, node.id)
                for node in teaching_nodes(definition)
                if not node.lesson and not node.blocks
            ])

    @app.post("/api/projects/{project_id}/lesson-prefetch", status_code=202)
    async def prefetch_lessons(project_id: str):
        row = get_project_row(project_id)
        if row["format"] == "custom":
            queue_project(project_id, definition_of(row))
        return {"accepted": True}

    @app.get("/api/projects/{project_id}/lesson-prefetch")
    async def lesson_prefetch_status(project_id: str):
        definition = student_definition(get_project_row(project_id))
        counts = dict.fromkeys(("idle", "queued", "running", "ready", "partial", "failed"), 0)
        for region in definition.regions:
            for node in region.nodes:
                if not can_teach(node):
                    continue
                job = lesson_queue.jobs.get((project_id, node.id))
                if job and job.state in {"queued", "running"}:
                    counts[job.state] += 1
                elif node.lesson and publication_issue(node.lesson):
                    counts["failed" if node.lesson.status == LessonStatus.failed else "partial"] += 1
                elif node.lesson or node.blocks:
                    counts["ready"] += 1
                else:
                    counts[job.state if job else "idle"] += 1
        return counts

    def resolve_chapter(project_id: str, chapter_id: str):
        definition = student_definition(get_project_row(project_id))
        try:
            selected = [n for n in chapter_nodes(definition, chapter_id) if can_teach(n)]
            if not any(n.teaching_role for n in selected):
                return selected
            included = {n.id for n in selected}
            return [n for n in teaching_nodes(definition) if n.id in included]
        except KeyError as error:
            raise HTTPException(404, "找不到这个章节或区域。") from error

    @app.post("/api/projects/{project_id}/chapters/{chapter_id}/orchestrate", status_code=202)
    async def orchestrate_chapter(project_id: str, chapter_id: str):
        nodes = resolve_chapter(project_id, chapter_id)
        skipped = [node.id for node in nodes if content_status(node) == "ready"]
        protected = [n.id for n in nodes if n.id not in skipped and protected_lesson(n.lesson)]
        pending = [(project_id, n.id) for n in nodes if n.id not in skipped and n.id not in protected]
        if pending and not settings.configured:
            raise HTTPException(503, "请先配置模型，再生成微课。")
        queued = lesson_queue.enqueue_chapter(pending, chapter_id) if pending else []
        return {"chapter_id": chapter_id, "ordered_nodes": [node.id for node in nodes],
                **({"skipped_protected": protected} if protected else {}),
                "skipped_ready": skipped, "queued_nodes": [node_id for _, node_id in queued]}

    @app.get("/api/projects/{project_id}/chapters/{chapter_id}/orchestrate")
    async def chapter_status(project_id: str, chapter_id: str):
        nodes = resolve_chapter(project_id, chapter_id)
        summary = dict.fromkeys(("ready", "running", "queued", "failed", "pending"), 0)
        statuses = []
        for node in nodes:
            job = lesson_queue.jobs.get((project_id, node.id))
            if content_status(node) == "ready":
                state = "ready"
            elif job and job.state in {"queued", "running", "failed"}:
                state = job.state
            else:
                state = "pending"
            summary[state] += 1
            statuses.append({"node_id": node.id, "title": node.title, "state": state,
                             "lesson_status": effective_status(node.lesson) if node.lesson else None,
                             "content_status": content_status(node),
                             "error": job.error if job and state == "failed" else None})
        return {"chapter_id": chapter_id, "nodes": statuses, "summary": summary,
                "chapter_glossary": chapter_glossary(nodes),
                "duplicate_definitions": detect_duplicate_definitions(nodes)}

    @app.post("/api/projects/{project_id}/nodes/{node_id}/lesson-job", status_code=202)
    async def request_lesson(project_id: str, node_id: str, retry: bool = False, experiment: bool = False,
                             learner_id: str = Depends(_request_learner)):
        if experiment:
            return experiment_job(project_id, node_id, request=True, retry=retry, learner_id=learner_id)
        row = get_project_row(project_id)
        node, _ = get_node(student_definition(row), node_id)
        partial = node.lesson is not None and effective_status(node.lesson) != LessonStatus.ready
        if node.lesson and (not retry or not partial or protected_lesson(node.lesson)):
            return {"state": "ready", "error": None, "lesson_status": effective_status(node.lesson)}
        if not settings.configured:
            raise HTTPException(503, "请先配置模型，再生成微课。")
        return lesson_queue.request((project_id, node_id), retry=retry, partial=partial).payload()

    @app.get("/api/projects/{project_id}/nodes/{node_id}/lesson-job")
    async def lesson_status(project_id: str, node_id: str, experiment: bool = False, after_pages: int | None = None,
                            learner_id: str = Depends(_request_learner)):
        if experiment:
            return experiment_job(project_id, node_id, learner_id=learner_id)
        if after_pages is not None and (pending := lesson_queue.jobs.get((project_id, node_id))):
            await pending.wait_for_change(after_pages)
        # The queue already validated the node. Re-read the live job after a
        # wait because deletion discards it. Only terminal responses need a
        # fresh definition and the individual learner's progress.
        job = lesson_queue.jobs.get((project_id, node_id))
        if job and job.state in {"queued", "running"}:
            # A running repair must not leak draft previews over an existing release.
            # For a first generation avoid reading an entire project on every poll.
            if not (current_identity() and current_identity().role == "student"
                    and store.has_release(project_id, node_id)):
                return {**job.payload(), "supports_wait": True} if after_pages is not None else job.payload()
        row = get_project_row(project_id)
        node, _ = get_node(student_definition(row), node_id)
        if node.lesson:
            return {"state": "ready", "error": job.error if job and job.state == "failed" else None,
                    "lesson_status": effective_status(node.lesson), "project": project_payload(row, learner_id)}
        return job.payload() if job else {"state": "idle", "error": None}

    def experiment_job(project_id: str, node_id: str, *, request: bool = False, retry: bool = False,
                       learner_id: str = "default"):
        row = get_project_row(project_id)
        node, _ = get_node(student_definition(row), node_id)
        if has_generated_experiment(node):
            return {"state": "ready", "error": None, "project": project_payload(row, learner_id)}
        if (row["format"] != "custom" or node.lesson is None or lab_kind(node.title) is None
                or not any(page.stage == "interact" for page in node.lesson.pages)):
            raise HTTPException(422, "这一节暂不支持生成可执行实验。")
        if node.lesson.reviewed_by_teacher:
            working, _ = get_node(definition_of(row), node_id)
            if (has_generated_experiment(working) or working.lesson is None
                    or release_revision(working.lesson) != release_revision(node.lesson)):
                return {"state": "failed", "awaiting_review": True, "error": "实验正在等待教师审核，当前发布版仍可阅读。"}
        key = (project_id, node_id + EXPERIMENT_JOB_SUFFIX)
        if request:
            if not settings.configured:
                raise HTTPException(503, "请先配置模型，再生成实验。")
            return lesson_queue.request(key, retry=retry).payload()
        job = lesson_queue.jobs.get(key)
        return job.payload() if job else {"state": "idle", "error": None}

    @app.post("/api/projects/{project_id}/nodes/{node_id}/lesson")
    async def build_lesson(project_id: str, node_id: str, learner_id: str = Depends(_request_learner)):
        state = await request_lesson(project_id, node_id, retry=True, learner_id=learner_id)
        if state["state"] != "ready":
            job = lesson_queue.jobs[project_id, node_id]
            await job.done.wait()
            if job.state == "failed":
                raise HTTPException(job.error_status, job.error)
        return project_payload(get_project_row(project_id), learner_id)

    @app.get("/api/projects/{project_id}/analytics")
    def project_analytics(project_id: str):
        row = get_project_row(project_id)
        definition = definition_of(row)
        with store.connection() as db:
            delivered = delivery_definition(db, row, published=True)._nodes_by_id()
        nodes = {node.id: node for region in definition.regions for node in region.nodes if can_teach(node)}
        members = class_members(app, project_id)
        learner_count, progress_by_node, wrong_counts, mistakes = store.class_analytics(project_id, members)
        by_node = defaultdict(list)
        for (key, learner), (summary, _) in store.assessments(project_id, {k: delivered[k].lesson for k in nodes}).items():
            if members is None or learner in members:
                by_node[key].append(summary)
        heatmap, low_quality_pages, low_quality_lessons = [], [], []
        for node in nodes.values():
            progress = progress_by_node.get(node.id, {})
            explored, mastered = progress.get("explored", 0), progress.get("mastered", 0)
            lesson = node.lesson
            assessment_status = quality_status(lesson)
            quality = lesson.quality if assessment_status in {"scored", "incomplete"} else None
            assessment = {}
            if tracks_transfer(delivered[node.id].lesson):
                summaries = by_node[node.id]
                mastered = sum(s["mastered"] for s in summaries)
                assessment = {"first_pass_count": sum(s["first_passes"] == s["groups"] for s in summaries),
                              "corrected_count": sum(s["corrected"] > 0 for s in summaries),
                              "transfer_count": sum(s["transfer"] is True for s in summaries),
                              "transfer_attempted": sum(s["transfer"] is not None for s in summaries),
                              "first_transfer_count": sum(s["first_transfer"] is True for s in summaries)}
            active = delivered[node.id].lesson
            if active and active.reviewed_by_teacher and not (lesson and lesson.reviewed_by_teacher):
                assessment["has_published_version"] = True
            heatmap.append({
                **assessment,
                "node_id": node.id, "title": node.title, "level": node.level,
                "explored_count": explored, "mastered_count": mastered,
                "explored_rate": explored / learner_count if learner_count else 0.0,
                "mastered_rate": mastered / learner_count if learner_count else 0.0,
                "avg_attempts": progress.get("attempts", 0) / learner_count if learner_count else 0.0,
                "wrong_count": wrong_counts.get(node.id, 0),
                "reviewed_by_teacher": lesson.reviewed_by_teacher if lesson else False,
                "published_at": lesson.published_at if lesson else None,
                "quality_total": quality.total if quality else None,
                "quality_status": assessment_status, "content_status": content_status(node),
                "practice_pending": bool(lesson and lesson.practice_pending),
                "practice_only": practice_only(lesson),
            })
            if not quality:
                continue
            weak_pages = set(quality.weak_pages)
            listed = [page for page in lesson.pages if page.id in weak_pages]
            if not listed and quality.total is not None and quality.total < 20:
                # The score flags the lesson as a whole when no valid page was identified.
                low_quality_lessons.append({
                    "node_id": node.id, "node_title": node.title,
                    "quality_total": quality.total, "reason": quality.reason,
                })
            low_quality_pages.extend({
                "node_id": node.id, "node_title": node.title, "page_id": page.id,
                "quality_total": quality.total, "reason": quality.reason,
            } for page in listed)
        low_quality_pages.sort(key=lambda page: (page["quality_total"] is None, page["quality_total"]))
        return {
            "project_id": project_id, "learner_count": learner_count, "node_heatmap": heatmap,
            "low_quality_pages": low_quality_pages,
            "low_quality_lessons": sorted(low_quality_lessons, key=lambda item: item["quality_total"]),
            "top_misconceptions": [
                {**mistake, "node_title": nodes[mistake["node_id"]].title}
                for mistake in mistakes if mistake["node_id"] in nodes
            ][:5],
        }

    def release_candidate(project_id, node_id, expected=None, *, writing=True):
        row = get_project_row(project_id)
        definition = definition_of(row)
        node, _ = get_node(definition, node_id)
        if node.lesson is None:
            raise HTTPException(404, "这个节点还没有生成讲解。")
        if writing and current_identity() and not expected:
            raise HTTPException(409, "请先核对本次讲解和练习的版本。")
        if expected and expected != release_revision(node.lesson):
            raise HTTPException(409, "讲解或练习已更新，请重新核对后再操作。")
        return row, definition, node

    def release(row, definition, node, restored_from=None):
        lesson = node.lesson
        if reason := publication_issue(lesson):
            raise HTTPException(409, reason)
        if restored_from is not None or not lesson.reviewed_by_teacher or not lesson.published_at:
            lesson.reviewed_by_teacher = True
            lesson.published_at = datetime.now(timezone.utc).isoformat()
            identity = current_identity()
            actor = identity.learner_id if identity else "local"
            if not store.update_definition(row["id"], row["definition"], definition,
                                           publication=(node.id, actor, restored_from)):
                raise HTTPException(409, "工程已更新，请重新核对。")
        return {"node_id": node.id, "reviewed_by_teacher": lesson.reviewed_by_teacher,
                "published_at": lesson.published_at, "status": lesson.status, "delivery_key": release_revision(lesson)}

    @app.post("/api/projects/{project_id}/nodes/{node_id}/lesson/publish")
    def publish_lesson(project_id: str, node_id: str, expected: str | None = None):
        return release(*release_candidate(project_id, node_id, expected))

    @app.get("/api/projects/{project_id}/nodes/{node_id}/lesson/versions")
    def lesson_versions(project_id: str, node_id: str):
        _, _, node = release_candidate(project_id, node_id, writing=False)
        with store.connection() as db:
            return version_report(db, project_id, node_id, node.lesson)

    @app.post("/api/projects/{project_id}/nodes/{node_id}/lesson/versions/{version}/rollback")
    def rollback_lesson(project_id: str, node_id: str, version: int, expected: str | None = None,
                        learner_id: str = Depends(_request_learner)):
        row, definition, node = release_candidate(project_id, node_id, expected)
        if not node.lesson.reviewed_by_teacher:
            raise HTTPException(409, "目前还有未发布的修改，已保留草稿，未执行回滚。")
        with store.connection() as db:
            previous = db.execute("""SELECT lesson_json FROM lesson_publications
                WHERE project_id = ? AND node_id = ? AND version = ?""",
                (project_id, node_id, version)).fetchone()
        if previous is None:
            raise HTTPException(404, "没有这个发布版本。")
        node.lesson = Lesson.model_validate_json(previous["lesson_json"])
        try:
            ProjectDefinition.model_validate(definition.model_dump())
        except ValueError as error:
            raise HTTPException(409, "原版本与当前课件不兼容，已保留现有发布版本。") from error
        release(row, definition, node, restored_from=version)
        return project_payload(get_project_row(project_id), learner_id)

    @app.get("/api/projects/{project_id}/nodes/{node_id}/lesson-quality")
    async def lesson_quality(project_id: str, node_id: str):
        row = get_project_row(project_id)
        node, _ = get_node(definition_of(row), node_id)
        if node.lesson is None:
            raise HTTPException(404, "这个节点还没有生成讲解。")
        assessment_status = quality_status(node.lesson)
        if (assessment_status in {"unscored", "stale"} and is_ready(node) and settings.configured
                and settings.scripted_lessons and node.lesson.source == "scripted"):
            schedule_quality(project_id, node_id)
        return {"status": effective_status(node.lesson), "source": node.lesson.source,
                "content_status": content_status(node), "quality_status": assessment_status,
                "quality": node.lesson.quality if assessment_status in {"scored", "incomplete"} else None,
                "review_flags": node.lesson.review_flags}

    @app.post("/api/projects/{project_id}/nodes/{node_id}/lesson/pages/{page_id}/regenerate")
    async def rewrite_lesson_page(project_id: str, node_id: str, page_id: str,
                                  learner_id: str = Depends(_request_learner)):
        row = get_project_row(project_id)
        definition = definition_of(row)
        node, _ = get_node(definition, node_id)
        if row["format"] != "custom" or node.lesson is None:
            raise HTTPException(422, "这个节点没有可重写的自定义讲解。")
        if not settings.configured:
            raise HTTPException(503, "请先配置模型，再重写讲解页。")
        materials = store.list_material_records(project_id)
        try:
            lesson = await run_in_threadpool(regenerate_page, project_settings(definition), node.lesson, page_id,
                                            node=node, materials=materials, neighbors=related_titles(definition, node_id))
        except ModelError as error:
            raise HTTPException(error.status, str(error)) from error
        if release_revision(lesson) != release_revision(node.lesson):
            lesson.quality = None
            lesson.reviewed_by_teacher = False
            lesson.published_at = None
        node.lesson = lesson
        if not store.update_definition(project_id, row["definition"], definition):
            raise HTTPException(409, "工程已更新，原页已保留，请重试重写。")
        schedule_quality(project_id, node_id)
        return project_payload(get_project_row(project_id), learner_id)

    @app.get("/api/projects/{project_id}/nodes/{node_id}/lesson-review")
    def lesson_review(project_id: str, node_id: str, learner_id: str = Depends(_request_learner)):
        node, _ = get_node(student_definition(get_project_row(project_id)), node_id)
        if tracks_transfer(node.lesson):
            evidence, wrong = store.assessments(project_id, {node_id: node.lesson}, learner_id)[node_id, learner_id]
            if wrong:
                return {"state": "review", "page": wrong.get("review_page"),
                        "hint": wrong.get("hint") or wrong.get("explanation")}
            state = "passed" if evidence["mastered"] else "learning" if evidence["attempted"] else "unseen"
            return {"state": state, "page": None, "hint": None}
        latest = (store.latest_lesson_attempt(project_id, node_id, node.lesson.first_practice_revision,
                                              learner_id, lesson=node.lesson)
                  if node.lesson else None)
        # Early exports kept only correctness and the selected index. Do not infer
        # a missing page or cause from the current question.
        wrong = next((item for item in latest or [] if isinstance(item, dict) and item.get("correct") is False), None)
        if wrong:
            return {"state": "review", "page": wrong.get("review_page"),
                    "hint": wrong.get("hint") or wrong.get("explanation")}
        progress = store.progress(project_id, learner_id).get(node_id)
        explored = progress and progress["explored"] and not (node.lesson and node.lesson.practice)
        state = "passed" if latest or explored else "learning" if progress else "unseen"
        return {"state": state, "page": None, "hint": None}

    def lesson_questions(definition, node_id, set_index):
        node, _ = get_node(definition, node_id)
        if node.lesson is None or not 0 <= set_index < len(node.lesson.practice):
            raise HTTPException(404, "找不到这组练习。")
        revision = node.lesson.first_practice_revision if set_index == 0 else 0
        return node.lesson, node.lesson.practice[set_index], revision

    def practice_job_status(project_id: str, node_id: str, *, request: bool = False, retry: bool = False, background: bool = False):
        row = get_project_row(project_id)
        node, _ = get_node(student_definition(row), node_id)
        if node.lesson is None:
            raise HTTPException(409, "这节讲解还在准备中。")
        if node.lesson.practice:
            return {"state": "ready", "error": None, "count": len(node.lesson.practice)}
        if (identity := current_identity()) and identity.role == "student":
            draft = definition_of(row)._nodes_by_id()[node_id].lesson
            if draft and draft.practice:
                return JSONResponse({"code": "awaiting_review", "detail": "测验已生成，待教师审核发布后即可作答。"}, 409)
        if not node.lesson.practice_pending:
            raise HTTPException(404, "这节没有测验。")
        key = (project_id, node_id + PRACTICE_JOB_SUFFIX)
        if request:
            if not settings.configured:
                raise HTTPException(503, "请先配置模型，再生成测验。")
            if background:
                lesson_queue.enqueue([key], reading=True)
                return lesson_queue.jobs[key].payload()
            return lesson_queue.request(key, retry=retry).payload()
        job = lesson_queue.jobs.get(key)
        return job.payload() if job else {"state": "idle", "error": None}

    @app.get("/api/projects/{project_id}/nodes/{node_id}/practice-job")
    async def get_practice_job(project_id: str, node_id: str, wait: bool = False):
        if wait and (pending := lesson_queue.jobs.get((project_id, node_id + PRACTICE_JOB_SUFFIX))):
            await pending.wait_for_change(0)
        state = practice_job_status(project_id, node_id)
        return {**state, "supports_wait": True} if wait and isinstance(state, dict) else state

    @app.post("/api/projects/{project_id}/nodes/{node_id}/practice-job", status_code=202)
    async def request_practice_job(project_id: str, node_id: str, retry: bool = False, background: bool = False):
        return practice_job_status(project_id, node_id, request=True, retry=retry, background=background)

    @app.get("/api/projects/{project_id}/nodes/{node_id}/practice/{set_index}")
    def get_practice(project_id: str, node_id: str, set_index: int, learner_id: str = Depends(_request_learner)):
        lesson, questions, revision = lesson_questions(student_definition(get_project_row(project_id)), node_id, set_index)
        # This old fingerprint identified only the visible options. It can locate a
        # pre-upgrade tab draft, but is never accepted for grading.
        legacy = {}
        if learner_id == "default" and not current_identity():
            legacy["legacy_draft_key"] = sha256(json.dumps([
                learner_id, project_id, node_id, set_index, revision,
                [(q.question, q.options) for q in questions],
            ]).encode()).hexdigest()
        return {
            **legacy,
            "draft_key": practice_key(learner_id, project_id, node_id, lesson, set_index),
            "questions": [question.model_dump(include={"question", "options", "review_page", "skill"}, exclude_none=True)
                          for question in questions],
            "result": store.lesson_attempt(project_id, node_id, set_index, revision, learner_id, lesson=lesson),
        }

    @app.get("/api/projects/{project_id}/nodes/{node_id}/submission-history")
    def submission_history(project_id: str, node_id: str, learner_id: str = Depends(_request_learner)):
        get_project_row(project_id)
        return {"submissions": store.submission_history(project_id, node_id, learner_id)}

    @app.post("/api/projects/{project_id}/nodes/{node_id}/practice/{set_index}")
    def submit_practice(project_id: str, node_id: str, set_index: int, request: PracticeSubmission,
                        learner_id: str = Depends(_request_learner)):
        check_submission(request)

        def grade(definition):
            try:
                lesson, questions, _ = lesson_questions(definition, node_id, set_index)
            except HTTPException:
                check_version(request, None)  # Group removed or node no longer teachable.
                raise
            key = practice_key(learner_id, project_id, node_id, lesson, set_index)
            check_version(request, key)
            if len(request.options) != len(questions) or any(
                option >= len(question.options) for question, option in zip(questions, request.options)
            ):
                raise HTTPException(422, "请完成这组练习的所有题目。")
            required = [edge.source for edge in definition.edges if edge.target == node_id]
            progress = assessed_progress(project_id, definition, learner_id) if required else {}
            nodes = definition._nodes_by_id()
            prerequisites = [nodes[key] for key in required if not progress.get(key, {}).get("mastered")]
            result = feedback_for(lesson, questions, request.options, set(request.visited_pages), prerequisites)
            return lesson, questions, key, result

        return store.submit_answer(project_id, node_id, learner_id, set_index, request, grade)

    @app.post("/api/projects/{project_id}/nodes/{node_id}/progress")
    def progress(project_id: str, node_id: str, request: QuizSubmission, learner_id: str = Depends(_request_learner)):
        if request.action == "answer":
            check_submission(request)

            def grade(definition):
                try:
                    node, _ = get_node(definition, node_id)
                except HTTPException:
                    check_version(request, None)
                    raise
                quiz = node.quiz
                key = quiz_key(learner_id, project_id, node_id, quiz) if quiz else None
                check_version(request, key)
                if quiz is None or request.option is None or request.option >= len(quiz.options):
                    raise HTTPException(422, "请选择有效的测验选项。")
                return None, [quiz], key, [{"correct": quiz.answer_index == request.option,
                        "selected_option": request.option, "answer_index": quiz.answer_index,
                        "explanation": quiz.explanation}]

            return store.submit_answer(project_id, node_id, learner_id, None, request, grade)

        node, _ = get_node(student_definition(get_project_row(project_id)), node_id)
        has_practice = bool(node.lesson.practice or node.lesson.practice_pending) if node.lesson else node.quiz is not None
        if request.action == "mark" and has_practice:
            raise HTTPException(422, "完成这个卡片的测验后即可点亮。")
        if request.action == "mark" and not node.lesson and not node.blocks:
            raise HTTPException(422, "这一节的微课还在准备中。")
        state = store.update_progress(project_id, node_id, request.action, learner_id=learner_id)
        if tracks_transfer(node.lesson):
            evidence, _ = store.assessments(project_id, {node_id: node.lesson}, learner_id)[node_id, learner_id]
            state.update(historical_mastered=state["mastered"], mastered=evidence["mastered"], assessment=evidence)
        return {"progress": state}

    @app.get("/api/projects/{project_id}/sessions")
    def list_sessions(project_id: str, learner_id: str = Depends(_request_learner)):
        get_project_row(project_id)
        return store.list_sessions(project_id, learner_id=learner_id)

    @app.post("/api/projects/{project_id}/sessions", status_code=201)
    def create_session(project_id: str, request: CreateSessionRequest | None = None, learner_id: str = Depends(_request_learner)):
        get_project_row(project_id)
        return store.create_session(project_id, request.title if request else None, learner_id=learner_id)

    @app.get("/api/projects/{project_id}/sessions/{session_id}")
    def get_session(project_id: str, session_id: str, learner_id: str = Depends(_request_learner)):
        get_project_row(project_id)
        session = store.get_session(project_id, session_id, learner_id=learner_id)
        if session is None:
            raise HTTPException(404, "找不到这个对话会话。")
        return session

    @app.patch("/api/projects/{project_id}/sessions/{session_id}")
    def rename_session(project_id: str, session_id: str, request: RenameSessionRequest, learner_id: str = Depends(_request_learner)):
        get_project_row(project_id)
        updated = store.rename_session(project_id, session_id, request.title, learner_id=learner_id)
        if updated is None:
            raise HTTPException(404, "找不到这个对话会话。")
        return updated

    @app.delete("/api/projects/{project_id}/sessions/{session_id}")
    def delete_session(project_id: str, session_id: str, learner_id: str = Depends(_request_learner)):
        get_project_row(project_id)
        if not store.delete_session(project_id, session_id, learner_id=learner_id):
            raise HTTPException(404, "找不到这个对话会话。")
        return {"deleted": True}

    @app.post("/api/projects/{project_id}/sessions/{session_id}/messages")
    def send_message(project_id: str, session_id: str, request: SendMessageRequest,
                     learner_id: str = Depends(_request_learner)):
        row = get_project_row(project_id)
        session = store.get_session(project_id, session_id, learner_id=learner_id)
        if session is None:
            raise HTTPException(404, "找不到这个对话会话。")
        definition = student_definition(row)
        materials = store.list_material_records(project_id)
        node = None
        if request.page_id and not request.node_id:
            raise HTTPException(422, "指定讲解页时须选择课节。")
        if request.node_id:
            node, _ = get_node(definition, request.node_id)
            if not node.source_refs and materials:
                node.source_refs = [SourceRef(material_id=materials[0].id, page=page) for page in node.source_pages]
        history = [ChatTurn(role=msg["role"], text=msg["text"][:2800]) for msg in session["messages"]
                   if msg["node_id"] == request.node_id]
        try:
            answer = tutor_answer(
                project_settings(definition), definition.title, node, materials, request.question, history,
                pedagogy_context=_tutor_pedagogy(store, project_id, node, request.page_id, learner_id) if node else None,
            )
        except ModelError as error:
            raise HTTPException(error.status, str(error)) from error
        return store.append_chat_turn(
            project_id,
            session_id,
            request.question,
            answer.text,
            node.id if node else None,
            answer.citations,
            learner_id=learner_id,
        )

    frontend = ROOT / "frontend" / "dist"
    if frontend.is_dir():
        app.mount("/", StaticFiles(directory=frontend, html=True), name="frontend")
    return app


app = create_app()
