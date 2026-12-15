"""UI-9.3 offline acceptance. Real multipart files, deterministic outlines and ONE fixture quiz per course.

Run with PYTHONPATH=backend. Supply the 3.3 traversal PDF, the 23-2 physics PDF
and ordered data structures slides (Preliminaries first). Use an empty output
directory outside source control. Keep the resulting SQLite file private. It contains course text and PDFs.
"""
import argparse
from collections import Counter
from hashlib import sha256
import json
import os
from pathlib import Path
import re
from time import perf_counter
from unittest.mock import patch

from fastapi.testclient import TestClient

if __package__:
    from .fixtures.source_checks import CHECKS
    from .fixtures.data_structures import chapter_draft, course_domains, cross_links
else:
    from fixtures.source_checks import CHECKS
    from fixtures.data_structures import chapter_draft, course_domains, cross_links

from knowterra import model
from knowterra.course_audit import course_audit
from knowterra.atlas_design import TERRAIN
from knowterra.atlas_recipes import project_world
from knowterra.schema import Lesson, ProjectDefinition
from knowterra.store import Store


# These partitions are fixtures, not machine-inferred coverage or teaching quality.
PARTS = {
    "physics": [
        ("电子的双缝实验", [("单次落点与统计条纹", 2), ("从随机到概率分布", 4)]),
        ("波函数的物理意义", [("概率密度", 5), ("归一化条件", 6)]),
        ("薛定谔方程", [("平面波与自由粒子", 8), ("势能与波动方程", 10)]),
        ("定态与应用", [("定态波函数", 13), ("区间概率", 14)]),
    ],
    "traversal": [
        ("递归遍历", [("先序遍历", 2), ("中序遍历", 3), ("后序遍历", 4), ("访问时机", 5)]),
        ("栈与队列", [("非递归遍历", 8), ("层序遍历", 11)]),
        ("遍历的应用", [("输出叶结点", 12), ("求树高", 13), ("表达式树", 14), ("由序列重建", 17)]),
    ],
}
QUIZ = {
    "physics": ("逐个发射电子时，每次屏幕只留下一个点。把许多次落点叠在一起，才看得到明暗相间的条纹。",
                "只记录一个电子的落点，能看到完整干涉条纹吗？", ["不能", "能"]),
    "traversal": ("先序遍历先访问根，再递归访问左、右子树。",
                  "根为 A、左孩子为 B，先序遍历先输出谁？", ["A", "B"]),
    "slides": ("同样一柜衣服，按季节分类能缩小查找范围，但会占用不同的收纳空间。选择组织方式要考虑任务和资源。",
               "选择衣服的分类方法要考虑什么？", ["查找任务和可用空间", "只考虑衣服总数"]),
}
TITLES = {"physics": "波函数与薛定谔方程", "traversal": "二叉树的遍历", "slides": "数据结构"}


def art(ids):
    return [{"continent_id": name, "design": {"terrain": terrain}}
            for name, terrain in zip(ids, model_terrains())]


def model_terrains():
    # Force one invalid value to exercise the local catalogue fallback.
    return [*TERRAIN, "invalid-fixture", TERRAIN[0]]


def make_outline(case, messages):
    instruction, prompt = (m["content"] for m in messages[:2])
    if instruction == model.REDUCE_OUTLINE_INSTRUCTIONS:
        catalog = json.loads(prompt)
        domains = course_domains(catalog)
        picks = art(group["chapter_ids"][0] for group in domains)
        # Use the semantic subject as the fixture art hint. The catalogue
        # validator still decides what is actually safe to place.
        for group, pick in zip(domains, picks):
            if group.get("title") == "树":
                pick["design"].update(terrain="lagoon", habitat="dream", wonder="antlers")
        if any(n["title"] == "图" for n in catalog):
            picks[-1]["design"]["terrain"] = "invalid-fixture"
        return {"title": TITLES[case], "domains": domains,
                "atlas_choices": picks, "edges": cross_links(catalog)}
    if case == "slides":
        return chapter_draft(prompt)
    labels = list(re.finditer(r"^\[来源 (\d+)\].*$", prompt, re.M))
    refs = [int(m[1]) for m in labels]
    nodes, leaves = [], []

    def add(title, level, pages, parent=None):
        key = f"n{len(nodes)}"
        nodes.append(dict(id=key, title=title, summary="离线验证 · " + title, level=level,
                          parent_id=parent, source_pages=pages, headings=[]))
        if level == "leaf":
            leaves.append(key)
        return key

    start = 0
    for name, parts in PARTS[case]:
        chapter = add(name, "chapter", refs[start:start + 1])
        for title, end in parts:
            add(title, "leaf", refs[start:end], chapter)
            start = end
    if refs != list(range(1, start + 1)):
        raise ValueError("PDF page numbers do not match the fixture")
    # Deliberately test an edgeless PDF and a dense acyclic PDF.
    pairs = [] if case == "physics" else [(a, b) for i, a in enumerate(leaves) for b in leaves[i + 1:]]
    return {"title": TITLES[case], "description": "本地离线验收",
            "regions": [dict(id="r", title=TITLES[case], summary="模拟分区", nodes=nodes)],
            "edges": [dict(source=a, target=b, label="学习顺序") for a, b in pairs],
            "atlas_choices": art(n["id"] for n in nodes if n["level"] == "chapter")}


def inspect(project):
    nodes = [n for r in project["regions"] for n in r["nodes"]]
    expected = Counter(n["id"] for n in nodes)
    seen, stack = Counter(), [project["exploration_map"]]
    while stack:
        part = stack.pop()
        seen.update(part["node_ids"])
        stack.extend(part["children"])
    designs = {k: v["design"] for k, v in project["atlas_world"]["islands"].items() if "design" in v}
    requested = [(k, value, d["applied"].get(k)) for d in designs.values()
                 for k, value in d["requested"].items()]
    return dict(nodes=len(nodes), edges=len(project["edges"]), pages=project["source_coverage"]["total"],
                missing=list((expected - seen).elements()), extra=list((seen - expected).elements()),
                unmapped=project["source_coverage"]["unmapped"], continents=len(designs),
                matched=sum(value == applied for _, value, applied in requested), requested=len(requested),
                reasons=dict(Counter(r for d in designs.values() for r in d["reasons"])),
                fallback=project["map_fallback"])


def run_case(client, db, case, paths):
    uploads = [("files", (p.name, p.read_bytes())) for p in paths]
    started = perf_counter()
    with patch.object(model, "complete", side_effect=lambda _, m: json.dumps(make_outline(case, m))) as mock:
        response = client.post("/api/projects/stream", files=uploads, data={"title": "离线验证 · " + TITLES[case]})
    response.raise_for_status()
    events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
    if events[-1]["stage"] != "done":
        raise ValueError(events[-1])
    elapsed = round((perf_counter() - started) * 1000)
    project = events[-1]["project"]
    pid = project["id"]
    result = inspect(project)
    expected_continents = (5 if len(paths) == 8 else 6) if case == "slides" else len(PARTS[case])
    if result["continents"] != expected_continents or (len(paths) > 8 and "invalid-id" not in result["reasons"]):
        raise ValueError(result)
    if (mock.call_count != len(paths) + int(len(paths) > 1) or result["missing"] or result["extra"]
            or result["unmapped"] or not result["continents"] or result["fallback"]):
        raise ValueError(result)
    store = Store(db)
    # Streaming creates durable background work even for an unconfigured model.
    # Do not leave a billable backlog in a fixture database.
    with store.connection() as connection:
        connection.execute("DELETE FROM lesson_jobs WHERE project_id = ?", (pid,))
    raw = store.get_project(pid)["definition"]
    definition = ProjectDefinition.model_validate_json(raw)
    records = store.list_material_records(pid)
    if [r.filename for r in records] != [p.name for p in paths]:
        raise ValueError("Material order changed")
    actual = {(r.id, p.number) for r in records for p in r.pages}
    cited = {(ref.material_id, ref.page) for r in definition.regions for n in r.nodes for ref in n.source_refs}
    if actual != cited or len(records) != len(paths):
        raise ValueError("Source binding mismatch")
    leaf = next(n for r in definition.regions for n in r.nodes if n.level == "leaf")
    intro, question, options = QUIZ[case]
    leaf.lesson = Lesson.model_validate({
        "pages": [dict(id="sample", title="离线样题 · " + leaf.title, introduction=intro, sources=leaf.source_refs)],
        "practice": [[dict(question=question, options=options, answer_index=0, explanation=intro, review_page="sample")]],
    })
    if not store.update_definition(pid, raw, definition):
        raise ValueError("Fixture not saved")
    endpoint = f"/api/projects/{pid}"
    reopened = client.get(endpoint).json()
    if reopened["atlas_world"] != project["atlas_world"]:
        raise ValueError("Reopening changed the world")
    result.update(project_id=pid, first=leaf.title, node_id=leaf.id, mock_calls=mock.call_count, upload_ms=elapsed,
                  stages=[e["stage"] for e in events], files=[
                      dict(name=p.name, sha256=sha256(upload[1][1]).hexdigest(), pages=len(r.pages),
                           visual_only=sum(page.visual_only for page in r.pages))
                      for p, upload, r in zip(paths, uploads, records, strict=True)])
    if case == "slides":
        nodes = list(definition._nodes_by_id().values())
        result.update(chapters=[n.title for n in nodes if n.level == "chapter"],
                      headings=sum(len(n.outline_headings) for n in nodes),
                      levels=definition.node_counts_by_level())
        if result["headings"] != (78 if len(paths) == 8 else 88) or len(result["chapters"]) != len(paths):
            raise ValueError("Reference chapter or heading inventory changed")
        roots = definition.exploration_map.children
        result["continents_by_title"] = [m.title for m in roots]
        expected = ["基础与算法分析", "线性表、栈与队列", "树", "内部排序"]
        expected += ["查找与索引", "图"] if len(paths) == 10 else ["查找"]
        if result["continents_by_title"] != expected:
            raise ValueError(result["continents_by_title"])
        if [m.title for m in roots[2].children] != ["二叉树", "一般树"]:
            raise ValueError("Tree branches missing or reordered")
        if len(paths) == 10 and (result["levels"]["leaf"] != 149 or result["edges"] != 4):
            raise ValueError("Regrouping lost learning targets or dependencies")
        last = next(n for n in reversed(definition.regions[-1].nodes) if n.level == "leaf")
        result.update(last=last.title, last_id=last.id)
    return result, definition


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--physics", type=Path, required=True)
    parser.add_argument("--traversal", type=Path, required=True)
    parser.add_argument("--slides", nargs="+", type=Path, required=True)
    parser.add_argument("--commit", help="Frozen revision of the exported source tree")
    parser.add_argument("--serve", type=int, help="Serve the offline preview on this loopback port")
    args = parser.parse_args()
    if len(args.slides) != 10:
        parser.error("Need the ten reference slidesets to exercise the 8-file and append cases")
    args.out.mkdir(parents=True, exist_ok=True)
    if any(args.out.iterdir()):
        parser.error("Choose an empty output directory")
    db = args.out.resolve() / "offline.sqlite3"
    for key in ("DATABASE_URL", "OBS_ENDPOINT", "OBS_BUCKET", "OBS_ACCESS_KEY", "OBS_SECRET_KEY",
                "MODEL_URL", "MODEL_NAME", "API_KEY"):
        os.environ["KNOWTERRA_" + key] = ""
    os.environ["KNOWTERRA_DB_PATH"] = str(db)
    from knowterra.main import create_app
    report = {"mode": "offline-fixture", "commit": args.commit, "cases": {}}
    settings = model.Settings(database=db)
    with TestClient(create_app(settings)) as client:
        for name, case, files in [
            ("traversal", "traversal", [args.traversal]), ("physics", "physics", [args.physics]),
            ("first8", "slides", args.slides[:8]), ("slides", "slides", args.slides),
        ]:
            result, definition = run_case(client, db, case, files)
            records = Store(db).list_material_records(result["project_id"])
            checklist = [dict(material_id=records[i-1].id, page=page, text=quote, title=term)
                         for i, page, quote, term in CHECKS[case] if i <= len(records)]
            details = course_audit(records, definition, checklist)
            endpoint = "/api/projects/" + result["project_id"] + "/knowledge-audit"
            live = client.get(endpoint)
            live.raise_for_status()
            if live.json()["items"] != [x for x in details["items"] if x["kind"] != "manual"]:
                raise ValueError("Stored audit does not match the original map")
            if len({(i["material_id"], i["page"]) for i in details["items"] if i["kind"] != "manual"}) != result["pages"]:
                raise ValueError("Source inventory missing pages")
            result["spot_checks"] = dict(Counter(x["status"] for x in details["items"] if x["kind"] == "manual"))
            result["audit_counts"] = live.json()["counts"]
            (args.out / (name+"-audit.json")).write_text(json.dumps(details, ensure_ascii=False, indent=2),
                                                        encoding="utf-8")
            report["cases"][name] = result
            print(name, {k: v for k, v in result.items() if k not in ("files", "stages")}, flush=True)
            if name == "first8":
                old = definition.atlas_world
            if name == "slides":
                new = project_world(definition, old["seed"], old)
                # A standalone search chapter becomes a district under search + indexing.
                # Only compare identities that remain continents after the regrouping.
                prior = {k for k, v in old["islands"].items() if "design" in v}
                keys = sorted(k for k in prior if "design" in new["islands"].get(k, {}))
                changed = [k for k in keys if old["islands"][k]["design"] != new["islands"][k].get("design")]
                report["append_layout_replay"] = {"checked": len(keys), "changed": changed,
                                                  "reparented": sorted(prior.difference(keys))}
                if changed or len(keys) != 4 or len(prior) != 5:
                    raise ValueError(report["append_layout_replay"])
    (args.out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    if args.serve:
        import uvicorn
        uvicorn.run(create_app(settings), host="127.0.0.1", port=args.serve, log_level="warning")


if __name__ == "__main__":
    main()
