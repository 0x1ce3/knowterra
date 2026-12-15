"""Run one Step 2 MaaS acceptance batch and retain every completion locally."""

import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
from functools import wraps
from hashlib import sha256
import json
import logging
from pathlib import Path
import subprocess
import sys
import traceback
from time import monotonic
from threading import Lock, local, settrace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.knowterra import lesson_generation as generation, lesson_script, model
from backend.knowterra.schema import ProjectDefinition
from backend.knowterra.tree_course import tree_project
from backend.knowterra.traversal_course import traversal_project
from backend.knowterra.store import Store
from scripts.lesson_cost import COST_COLUMNS, cost_cells, lesson_cost
from scripts.lesson_rules import RULES, render_rule_table, verify_rule_sites

RULE_TABLE_SHA256 = "8f52cea0f20cbfb67e74c53b2dd28e6e4c33c36faeced5f0f962421bbd348c4a"

CASES = {
    "seq_order": ("1e74335b1c1448359b64f1d210260ed7", "seq_order"),
    "child_sibling": ("tree-representation", "child-sibling"),
    "traversal_leaves": ("binary-tree-traversal", "traversal-leaves"),
}


def save(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def assert_frozen(commit):
    actual = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    clean = subprocess.run(["git", "diff", "--quiet", "HEAD", "--"], check=False).returncode == 0
    if actual != commit or not clean:
        raise SystemExit(f"Online acceptance requires a clean frozen commit {commit}, found {actual}.")


def preflight(commit, settings, selected, rule_table):
    assert_frozen(commit)
    root = Path(__file__).resolve().parents[1]
    verify_rule_sites(RULES, root)
    if rule_table.read_text(encoding="utf-8-sig") != render_rule_table(RULES):
        raise SystemExit("规则表与当前注册清单不一致")
    if sha256(rule_table.read_bytes()).hexdigest() != RULE_TABLE_SHA256:
        raise SystemExit("规则表哈希与冻结值不一致")
    definitions = {"tree-representation": tree_project(), "binary-tree-traversal": traversal_project()}
    store = Store(settings.database)
    sources = {}
    stored = {}
    for name, (project, node_id) in CASES.items():
        row = store.get_project(project)
        if row is None:
            raise SystemExit(f"验收数据库缺少项目：{project}")
        definition = ProjectDefinition.model_validate_json(row["definition"])
        actual = next((node for region in definition.regions for node in region.nodes if node.id == node_id), None)
        if project in definitions:
            expected_node = next(node for region in definitions[project].regions for node in region.nodes if node.id == node_id)
            expected = [ref.model_dump(mode="json") for ref in expected_node.source_refs]
        else:
            # Uploaded chapter 3.2 is not a built-in tree course.
            expected = [{"material_id": "9c91841040834b63877f94f9fad2cbb7", "page": 6}]
        actual_refs = [ref.model_dump(mode="json") for ref in actual.source_refs] if actual else []
        materials = {(mat.id, page.number) for mat in store.list_material_records(project) for page in mat.pages}
        if actual_refs != expected or any((ref["material_id"], ref["page"]) not in materials for ref in expected):
            raise SystemExit(f"{name} source_refs mismatch: expected {expected}, actual {actual_refs}")
        sources[name] = {"project": project, "node": node_id, "source_refs": expected}
        stored[name] = {"source_refs": actual_refs,
                        "definition_sha256": sha256(row["definition"].encode("utf-8")).hexdigest()}
    files = ("lesson_quality", "lesson_content", "lesson_generation", "lesson_recovery", "lesson_script", "quality", "schema")
    hashes = {f"{name}.py": sha256((root / "backend" / "knowterra" / f"{name}.py").read_bytes()).hexdigest()
              for name in files}
    schema_bytes = json.dumps(ProjectDefinition.model_json_schema(), sort_keys=True).encode()
    return {"commit": commit, "cases": selected, "source_refs": sources, "stored_definition": stored,
            "rule_files_sha256": hashes,
            "schema_version": {"schema_py_sha256": hashes["schema.py"], "project_json_sha256": sha256(schema_bytes).hexdigest()},
            "rule_table_sha256": sha256(rule_table.read_bytes()).hexdigest(),
            "settings": {"model": settings.model, "vision": settings.vision, "scripted_lessons": True}}


def capture(name, output, commit):
    settings = replace(model.Settings.from_environment(), scripted_lessons=True)
    project_id, node_id = CASES[name]
    store = Store(settings.database)
    definition = ProjectDefinition.model_validate_json(store.get_project(project_id)["definition"])
    nodes = {node.id: node for region in definition.regions for node in region.nodes}
    node = nodes[node_id].model_copy(update={"lesson": None})
    related = sorted({edge.target if edge.source == node_id else edge.source for edge in definition.edges
                      if node_id in {edge.source, edge.target}})
    neighbors = {item: nodes[item].title for item in related}
    claims = {item: nodes[item].lesson.goal for item in related if nodes[item].lesson and nodes[item].lesson.goal}
    materials = store.list_material_records(project_id)
    assert_frozen(commit)
    directory = output / "drafts" / node_id
    directory.mkdir(parents=True)
    cache = []

    class CacheHandler(logging.Handler):
        def emit(self, record):
            message = record.getMessage()
            if message.startswith("lesson_evidence "):
                cache.append(message)

    handler = CacheHandler()
    generation.logger.addHandler(handler)
    generation.logger.setLevel(logging.INFO)
    attempt_counts = Counter()
    records = []
    entered_writing = False
    context = {}
    active = local()
    lock = Lock()

    def capture_complete(original, script=False):
        @wraps(original)
        def call(config, messages):
            prompt = messages[0]["content"]
            phase = "script-0" if script else (
                "evidence-0" if prompt.startswith(generation.EXTRACTION) else context.get("page", "practice-0")
            )
            prediction_page = getattr(active, "prediction_page", None)
            if prediction_page:
                phase = f"{prediction_page}-prediction"
            with lock:
                attempt_counts[phase] += 1
                number = attempt_counts[phase]
            path = directory / f"{phase}-attempt{number}.json"
            metadata = {"stage": phase, "model": config.model, "commit": commit, "rules": [],
                        **(context if not script and not prediction_page and "page" in context else {})}
            if prediction_page:
                metadata["prediction_page"] = prediction_page
            if phase == "practice-0" or prediction_page:
                metadata["request"] = {"system": prompt, "input": messages[1]["content"]}
            active.draft = (path.with_suffix(".meta.json"), metadata)
            start = monotonic()
            try:
                content = original(config, messages)
                save(path, {"response": content})
                return content
            except Exception as error:
                metadata["transport_error"] = str(error)
                save(path, {"response": None, "transport_error": str(error)})
                raise
            finally:
                metadata["elapsed_ms"] = round((monotonic() - start) * 1000)
                save(*active.draft)
                records.append(metadata)
        return call

    def capture_page(original):
        @wraps(original)
        def page(settings, node, script, beat, previous, **kwargs):
            nonlocal entered_writing
            entered_writing = True
            context.update(
                page=f"{beat.action}-{kwargs['number']}", beat=beat.model_dump(mode="json"), number=kwargs["number"],
                node=node.model_dump(mode="json", exclude={"lesson"}), goal=script.claim, next_node_id=script.next_node_id,
                snippets=[[material, page, text] for (material, page), text in kwargs["snippets"].items()],
                images=[list(ref) for ref in kwargs["images"]], neighbors=kwargs["neighbors"],
                claims=kwargs.get("neighbor_claims") or {}, prior=[p.model_dump(mode="json") for p in kwargs["prior"]],
            )
            try:
                result = original(settings, node, script, beat, previous, **kwargs)
                record = getattr(active, "draft", None)
                if record and record[1].get("page") == result.id:
                    record[1]["resolved_locally"] = any(flag.startswith(("W2 结构修复", "写页：预测块缺答案下标")) for flag in result.review_flags)
                    save(*record)
                return result
            finally:
                context.clear()
        return page

    def capture_prediction(original):
        @wraps(original)
        def prediction(settings, block):
            page_draft = getattr(active, "draft", None)
            active.prediction_page = context["page"]
            try:
                return original(settings, block)
            finally:
                active.prediction_page = None
                active.draft = page_draft
        return prediction

    def trace(frame, event, arg):
        if event == "call":
            if frame.f_code.co_name not in {"generate_script", "generate_page", "extract_plan",
                                           "_repair_practice_question", "_generate_scripted_practice",
                                           "_audit_prediction", "_repair_prediction"}:
                return None
            return trace
        if event == "exception" and getattr(active, "draft", None) is not None:
            error = arg[1]
            if isinstance(error, (ValueError, model.ModelError)):
                path, info = active.draft
                reason = str(error)
                if reason not in info["rules"]:
                    info["rules"].append(reason)
                    if isinstance(error, generation.QuizVerdictError):
                        info["verdicts"] = error.verdicts
                    if frame.f_code.co_name == "_generate_scripted_practice":
                        info["traceback"] = "".join(traceback.format_exception(*arg))
                    save(path, info)
        return trace

    start = monotonic()
    try:
        with (
            patch.object(generation, "complete", capture_complete(generation.complete)),
            patch.object(lesson_script, "complete", capture_complete(lesson_script.complete, script=True)),
            patch.object(generation, "generate_page", capture_page(generation.generate_page)),
            patch.object(generation, "_repair_prediction", capture_prediction(generation._repair_prediction)),
        ):
            sys.settrace(trace)
            settrace(trace)
            try:
                lesson = generation.generate_lesson(settings, project_id, node, materials, neighbors,
                                                     evidence_store=store, neighbor_claims=claims, bypass_cache=True)
            finally:
                settrace(None)
                sys.settrace(None)
        saved_lesson = lesson.model_dump(mode="json")
        saved_lesson["generation_stats"] = lesson.generation_stats.model_dump(mode="json")
        save(output / f"{name}-lesson.json", saved_lesson)
        initial_cache = cache.copy()
        writes = sum("lesson_evidence write " in line for line in cache)
        # Check the real cache lookup a second time locally. No second MaaS run.
        cache.clear()
        with (
            patch.object(generation, "complete", side_effect=AssertionError("evidence cache miss on offline probe")),
            patch.object(generation, "_generate_scripted_lesson", return_value=lesson.model_copy(deep=True)),
        ):
            try:
                generation.generate_lesson(settings, project_id, node, materials, neighbors, evidence_store=store,
                                           bypass_cache=True)
            except AssertionError:
                cache.append("offline probe missed; no model request sent")
        pages = [record for record in records if "page" in record and "transport_error" not in record]
        rejected = [record for record in pages if record["rules"] and not record.get("resolved_locally")]
        structure = [record for record in rejected if any(
            "validation error" in reason or "JSON" in reason or "Expecting " in reason
            for reason in record["rules"]
        )]
        blocked_stages = {stage: {reason.partition("：")[2]: count for reason, count in lesson.generation_stats.blocked_reasons.items()
                                  if reason.startswith(stage + "：")}
                          for stage in ("写页", "练习", "脚本")}
        terminal_stage = (None if entered_writing else
                          ("script" if lesson.generation_stats.script_attempts else "evidence"))
        assert_frozen(commit)
        result = {"node": node_id, "title": node.title, "seconds": round(monotonic() - start, 3),
                  "status": lesson.status.value, "entered_writing": entered_writing, "terminal_stage": terminal_stage,
                  "page_requests": len(pages),
                  "page_rejections": len(rejected),
                  "page_structure_rejections": len(structure),
                  "page_resolved_locally": sum(bool(record.get("resolved_locally")) for record in pages),
                  "blocked_stages": blocked_stages,
                  "cache": initial_cache, "offline_probe": cache, "cache_writes": writes,
                  "stats": lesson.generation_stats.model_dump(mode="json"),
                  "prediction_requests": sum("prediction_page" in record for record in records),
                  "draft_count": len(records), "commit": commit}
        result["cost"] = lesson_cost(result, records)
        save(output / f"{name}.json", result)
        print(name, result["status"], result["page_rejections"], "/", result["page_requests"], flush=True)
    finally:
        generation.logger.removeHandler(handler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--commit", required=True, help="Full SHA of the frozen acceptance commit")
    parser.add_argument("--cases", nargs="+", choices=CASES, default=list(CASES))
    parser.add_argument("--rule-table", type=Path, required=True)
    parser.add_argument("--check-only", action="store_true")
    args = parser.parse_args()
    if len(set(args.cases)) != len(args.cases):
        parser.error("不能重复验收同一节点")
    snapshot = preflight(args.commit, model.Settings.from_environment(), args.cases, args.rule_table)
    args.output.mkdir(parents=True, exist_ok=False)
    save(args.output / "config-snapshot.json", snapshot)
    (args.output / "report-header.md").write_text("# 验收配置\n\n" + "\n".join(
        f"- {key}：{json.dumps(value, ensure_ascii=False)}" for key, value in snapshot.items()
    ) + "\n", encoding="utf-8")
    if args.check_only:
        return
    with ProcessPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(capture, node, args.output, args.commit) for node in args.cases]
        for job in jobs:
            job.result()
    assert_frozen(args.commit)
    lines = [(args.output / "report-header.md").read_text(encoding="utf-8").strip(), "",
             "| 节点 | 进入写页 | 状态 | " + COST_COLUMNS + " |", "|---|---|---|---:|---:|---|"]
    for name in args.cases:
        result = json.loads((args.output / f"{name}.json").read_text(encoding="utf-8"))
        cells = [name, "是" if result["entered_writing"] else "否", result["status"], *cost_cells(result["cost"])]
        lines.append("| " + " | ".join(cells) + " |")
    (args.output / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
