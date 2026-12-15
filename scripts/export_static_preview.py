"""Export built-in KnowTerra courses as static JSON snapshots for GitHub Pages preview."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from fastapi.testclient import TestClient  # noqa: E402
from knowterra.main import create_app  # noqa: E402
from knowterra.model import Settings  # noqa: E402
from knowterra.schema import ProjectDefinition  # noqa: E402
from knowterra.store import Store  # noqa: E402


def _write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def export_static_preview(output_dir: Path) -> dict[str, object]:
    with TemporaryDirectory() as temp_dir:
        db_path = Path(temp_dir) / "static-export.sqlite3"
        settings = Settings(url="", key="", model="", database=db_path)
        app = create_app(settings)
        with TestClient(app) as client:
            status = client.get("/api/status").json()
            projects = client.get("/api/projects").json()

            status_payload = {
                "atlas_version": status.get("atlas_version"),
                "atlas_example_id": status.get("atlas_example_id"),
                "example_id": status["example_id"],
                "model_configured": False,
                "static_preview": True,
            }
            _write_json(output_dir / "status.json", status_payload)
            _write_json(output_dir / "projects.json", projects)

            store = Store(db_path)
            exported_projects: list[dict[str, object]] = []

            for summary in projects:
                project_id = summary["id"]
                project_data = client.get(f"/api/projects/{project_id}").json()
                row = store.get_project(project_id)
                assert row is not None, f"Missing project row for {project_id}"
                definition = ProjectDefinition.model_validate_json(row["definition"])

                materials: dict[str, object] = {}
                for material in project_data["materials"]:
                    mat_id = material["id"]
                    materials[mat_id] = client.get(f"/api/projects/{project_id}/materials/{mat_id}").json()

                practices: dict[str, list[list[dict[str, object]]]] = {}
                quizzes: dict[str, dict[str, object]] = {}
                lesson_quality: dict[str, object] = {}
                reading_prerequisites: dict[str, list[str]] = {}

                for region in definition.regions:
                    for node in region.nodes:
                        if node.quiz is not None:
                            quizzes[node.id] = {
                                "answer_index": node.quiz.answer_index,
                                "explanation": node.quiz.explanation,
                            }
                        if node.lesson is not None:
                            if node.lesson.reading_prerequisites:
                                reading_prerequisites[node.id] = list(node.lesson.reading_prerequisites)
                            if node.lesson.practice:
                                practices[node.id] = [
                                    [question.model_dump(mode="json") for question in group]
                                    for group in node.lesson.practice
                                ]
                            quality_resp = client.get(f"/api/projects/{project_id}/nodes/{node.id}/lesson-quality")
                            if quality_resp.status_code == 200:
                                lesson_quality[node.id] = quality_resp.json()

                audit_resp = client.get(f"/api/projects/{project_id}/knowledge-audit")
                knowledge_audit = audit_resp.json() if audit_resp.status_code == 200 else None

                chapter_ids: set[str] = {region.id for region in definition.regions}
                for region in definition.regions:
                    for node in region.nodes:
                        if node.level == "chapter":
                            chapter_ids.add(node.id)
                chapter_status: dict[str, object] = {}
                for chapter_id in sorted(chapter_ids):
                    resp = client.get(f"/api/projects/{project_id}/chapters/{chapter_id}/orchestrate")
                    if resp.status_code == 200:
                        chapter_status[chapter_id] = resp.json()

                bundle = {
                    "project": project_data,
                    "materials": materials,
                    "practices": practices,
                    "quizzes": quizzes,
                    "reading_prerequisites": reading_prerequisites,
                    "knowledge_audit": knowledge_audit,
                    "lesson_quality": lesson_quality,
                    "chapter_status": chapter_status,
                }
                _write_json(output_dir / "projects" / f"{project_id}.json", bundle)
                exported_projects.append({
                    "id": project_id,
                    "title": project_data["title"],
                    "nodes": sum(len(r["nodes"]) for r in project_data["regions"]),
                    "practice_nodes": len(practices),
                    "quiz_nodes": len(quizzes),
                })

            return {"output_dir": str(output_dir), "projects": exported_projects}


def main() -> None:
    parser = argparse.ArgumentParser(description="Export KnowTerra built-in projects for static preview.")
    parser.add_argument(
        "--out",
        type=Path,
        default=ROOT / "frontend" / "public" / "static-preview",
        help="Output directory for generated static JSON assets.",
    )
    args = parser.parse_args()
    summary = export_static_preview(args.out)
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
