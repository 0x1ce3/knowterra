"""Offline observations for UI-9.3D. No credentials, external requests or user databases required.

Run from the repository root with .venv/Scripts/python.exe scripts/audit_maas_paths.py.
This prints observations, not an acceptance verdict. A detected flaw is not a test expectation.
"""
from __future__ import annotations

from dataclasses import replace
import csv
import json
import math
import os
from pathlib import Path
import statistics
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "backend/tests")]


def observe_api(cfg):
    from backend.knowterra import main, lesson_generation as gen
    from backend.knowterra.store import Store
    from test_lesson_practice import course, material, node, project

    store = Store(cfg.database)
    store.initialize()
    partial = node("partial")
    partial.lesson = gen._source_review_lesson(partial, partial.source_refs, ["概念仍待讲解。"], "取证失败")
    pid = store.create_project(project([("region", [partial])]), [material()])
    unopened = store.create_project(project([("new", [node("x"), node("y")])]),
                                    [replace(material(), id="slides2")])
    calls = []
    models = []

    def build(settings, records, title):
        models.append(settings.model)
        nodes = [node(name) for name in ("a", "b", "c")]
        for n in nodes:
            n.source_refs[0] = n.source_refs[0].model_copy(update={"material_id": records[0].id})
        return project([("area", nodes)])

    def write(settings, project_id, n, *_args, **kwargs):
        calls.append((n.id, settings.model))
        lesson = course(practice_pending=True)
        for page in lesson.pages:
            page.sources = n.source_refs
        return lesson

    with (
        patch.object(main, "extract_document", return_value=("pdf", material().pages)),
        patch.object(main, "generate_project", side_effect=build),
        patch.object(main, "generate_lesson", side_effect=write),
        patch.object(main, "score_lesson", return_value=None),
        TestClient(main.create_app(cfg)) as client,
    ):
        response = client.post("/api/projects/stream", files={"files": ("lesson.pdf", b"fixture")},
                               data={"model": "map-selection"})
        response.raise_for_status()
        event = json.loads(response.text.strip().splitlines()[-1].removeprefix("data: "))
        if event["stage"] != "done":
            raise RuntimeError(event)
        path = "/api/projects/" + event["project"]["id"] + "/lesson-prefetch"
        result = {}
        for label in ("after_import", "after_reopen_request", "unwritten_project"):
            if label == "unwritten_project":
                path = f"/api/projects/{unopened}/lesson-prefetch"
                client.post(path).raise_for_status()
            if label == "after_reopen_request":
                client.post(path).raise_for_status()
            until = time.monotonic() + 5
            while True:
                status = client.get(path)
                status.raise_for_status()
                counts = status.json()
                if not counts["queued"] and not counts["running"]:
                    break
                if time.monotonic() >= until:
                    raise TimeoutError(counts)
                time.sleep(.025)
            result[label] = {"counts": counts, "writes": list(calls)}
        result["map_models"] = models
        result["partial_counts"] = client.get(f"/api/projects/{pid}/lesson-prefetch").json()
        publish = client.post(f"/api/projects/{pid}/nodes/partial/lesson/publish")
        result["partial_publish"] = [publish.status_code, publish.json().get("status")]
        return result


def observe_validation(cfg):
    from backend.knowterra import model
    from backend.knowterra.lesson_quality import validate_quiz_verdicts
    from backend.knowterra.schema import Quiz
    from test_pedagogy_and_exploration import material

    result = {}
    for left, right in [("-3", "3"), ("(1, 2)", "(2, 1)"), ("3", "３"), ("4", "5")]:
        origin = "(0, 0)" if left.startswith("(") else "0"
        quiz = Quiz(question="哪个选项是原点？", options=[left, right, origin], answer_index=2,
                    explanation="原点对应零。")
        verdicts = [{"correct": i == 2, "basis": "原点坐标为零。"} for i in range(3)]
        try:
            validate_quiz_verdicts(quiz, verdicts)
            outcome = "accepted"
        except ValueError as error:
            outcome = str(error).splitlines()[0]
        result[f"{left} vs {right}"] = outcome

    marker = "尾段唯一依据"
    with patch.object(model, "complete", return_value=json.dumps({"text": "结论成立。", "citations": [99]})) as answer:
        response = model.tutor_answer(cfg, "样课", None, [material("前文。" * 5000 + marker)], "尾段结论？", [])
        result["tutor_saw_tail"] = marker in answer.call_args.args[1][-1]["content"]
        result["tutor_invalid_source"] = {"retained_claim": response.text == "结论成立。",
                                            "citations": len(response.citations)}

    def truncated(request):
        return httpx.Response(200, json={"choices": [{"finish_reason": "length", "message": {"content": "片段"}}]})

    with patch.object(httpx.HTTPTransport, "handle_request", side_effect=truncated):
        try:
            result["json_length"] = model.complete(cfg, [{"role": "user", "content": "离线样例"}])
        except model.ModelError:
            result["json_length"] = "rejected"
    return result


def observe_cache(cfg):
    """Read a pre-rule fixture like an existing cache. Never exercise real generation."""
    from backend.knowterra import lesson_generation as gen
    from backend.knowterra.lesson_checks import inspect_page
    from backend.knowterra.schema import TreeRepresentationBlock
    from backend.knowterra.store import Store
    from test_lesson_practice import course, material, node

    store = Store(cfg.database)
    n, mats = node("tree"), [material("完全二叉树的底层节点应从左连续排列。")]
    key, digests, _ = gen._lesson_content_fingerprint(cfg, n, mats, separate_practice=True)
    outcome = {}
    for label, title in (("valid", "底层全满"), ("conflict", "错误候选：底层中间留空")):
        draft = course(practice_pending=True)
        draft.pages[1].blocks = [TreeRepresentationBlock(
            type="tree-representation", title=title, root="A",
            children={"A": ["B", "C"], "B": ["D", "E"], "C": ["F", "G"],
                      "D": [], "E": [], "F": [], "G": []},
        )]
        envelope = {
            "source_project_id": "previous", "source_node_id": n.id,
            "lesson": draft.model_dump(mode="json"),
            "source_keys": {f"{mid}:{page}": digest for (mid, page), digest in digests.items()},
        }
        store.save_lesson_cache(key, json.dumps(envelope), cfg.model)
        shown = []
        with patch.object(gen, "_generate_lesson", return_value=course(practice_pending=True)) as regenerate:
            gen.generate_lesson(cfg, "another", n, mats, {}, evidence_store=store, separate_practice=True,
                                on_page_ready=lambda page, *_: shown.append(page))
        outcome[label] = {
            "regenerated": regenerate.called,
            "preview_conflicts": [i.rule for page in shown for i in inspect_page(page, {})],
        }
    return outcome


def previous_requests():
    """Summarize recorded historical elapsed times, including failed calls and slot waits."""
    with (ROOT / "docs/UI-9.3D-请求记录.csv").open(encoding="utf-8-sig", newline="") as fp:
        records = list(csv.DictReader(fp))
    if [int(row["ordinal"]) for row in records] != list(range(1, 101)):
        raise ValueError("Incomplete UI-9.3D baseline")
    stages = {}
    for stage in sorted({r["stage"] for r in records}):
        rows = [r for r in records if r["stage"] == stage]
        durations = sorted(float(r["elapsed_s"]) for r in rows)
        stages[stage] = {
            "attempts": len(rows),
            "readable": sum(r["outcome"] == "readable" for r in rows),
            "median_s": round(statistics.median(durations), 3),
            "p95_nearest_rank_s": durations[math.ceil(len(rows) * .95) - 1],
            "input_chars": sum(int(r["input_chars"]) for r in rows),
            "reported_tokens": sum(int(r["total_tokens"] or 0) for r in rows),
        }
    return stages


def run():
    with TemporaryDirectory() as folder:
        db = Path(folder) / "isolated.db"
        overrides = {"KNOWTERRA_" + name: "" for name in (
            "DATABASE_URL", "MODEL_URL", "API_KEY", "MODEL_NAME", "OBS_ENDPOINT", "OBS_BUCKET",
            "OBS_ACCESS_KEY", "OBS_SECRET_KEY",
        )}
        overrides["KNOWTERRA_DB_PATH"] = str(db)
        with (patch.dict(os.environ, overrides),
              patch.object(httpx.HTTPTransport, "handle_request", side_effect=AssertionError("offline only"))):
            from backend.knowterra.model import Settings
            cfg = Settings(database=db, url="https://mock.invalid/v1", model="service-default", scripted_lessons=True)
            return {"mode": "offline", "api": observe_api(cfg), "checks": observe_validation(cfg),
                    "cache": observe_cache(cfg), "historical_requests": previous_requests()}


if __name__ == "__main__":
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    print(json.dumps({"revision": revision, **run()}, ensure_ascii=False, indent=2))
