"""Append-only teaching releases. The project definition remains the generation workspace."""
import json
from hashlib import sha256

from .schema import Lesson, ProjectDefinition


def initialize_publications(db):
    db.execute("""CREATE TABLE IF NOT EXISTS lesson_publications (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        node_id TEXT NOT NULL, version INTEGER NOT NULL, lesson_json TEXT NOT NULL,
        published_at TEXT, actor TEXT NOT NULL, restored_from INTEGER,
        PRIMARY KEY (project_id, node_id, version)
    )""")
    # Import missing pre-versioning marks before bundled examples refresh. An existing release wins.
    for row in db.execute("SELECT id, definition FROM projects WHERE definition LIKE ? OR definition LIKE ?",
                          ('%"reviewed_by_teacher":true%', '%"reviewed_by_teacher": true%')).fetchall():
        for region in json.loads(row["definition"]).get("regions", []):
            for node in region.get("nodes", []):
                lesson = node.get("lesson")
                if lesson and lesson.get("reviewed_by_teacher"):
                    db.execute("""INSERT INTO lesson_publications
                        (project_id, node_id, version, lesson_json, published_at, actor)
                        VALUES (?, ?, 1, ?, ?, 'legacy') ON CONFLICT (project_id, node_id, version) DO NOTHING""",
                        (row["id"], node["id"], json.dumps(lesson, ensure_ascii=False), lesson.get("published_at")))


def revision(lesson: Lesson) -> str:
    # Background quality scores and review notes do not change the lesson. Questions, feedback, experiments and
    # even a change of release at identical content require a fresh teacher preview.
    data = lesson.model_dump(mode="json", exclude={"quality", "generation_stats", "review_flags"})
    return sha256(json.dumps(data, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def save_publication(db, project_id, definition, node_id, actor, restored_from):
    # Called only after the project CAS acquired a write lock, in the SAME transaction.
    lesson = definition._nodes_by_id()[node_id].lesson
    db.execute("""INSERT INTO lesson_publications
        (project_id, node_id, version, lesson_json, published_at, actor, restored_from)
        SELECT ?, ?, COALESCE(MAX(version), 0) + 1, ?, ?, ?, ?
        FROM lesson_publications WHERE project_id = ? AND node_id = ?""",
        (project_id, node_id, lesson.model_dump_json(), lesson.published_at, actor, restored_from,
         project_id, node_id))


def delivery_definition(db, row, *, published=False):
    from .classroom import current_identity
    definition = ProjectDefinition.model_validate_json(row["definition"])
    identity = current_identity()
    if published or (identity and identity.role == "student"):
        nodes = definition._nodes_by_id()
        # A first, on-demand lesson can be studied immediately. Once the teacher
        # publishes, new content must never silently replace that release.
        for item in db.execute("""SELECT p.node_id, p.lesson_json FROM lesson_publications p
            JOIN (SELECT node_id, MAX(version) AS latest FROM lesson_publications
                  WHERE project_id = ? GROUP BY node_id) v
            ON p.node_id = v.node_id AND p.version = v.latest WHERE p.project_id = ?""",
            (row["id"], row["id"])).fetchall():
            if item["node_id"] in nodes:
                nodes[item["node_id"]].lesson = Lesson.model_validate_json(item["lesson_json"])
    return definition


def _page_preview(page):
    if not page:
        return None
    lines = [page.title, page.introduction, page.claim]
    if page.code:
        lines.append(page.code.text)
    lines.extend(image.caption for image in page.images)
    for block in page.blocks:
        lines.append(block.title)
        if block.type in {"text", "formula"}:
            if block.type == "formula":
                lines.append(block.latex)
            lines.append(block.text)
        elif block.type in {"steps", "diagram"}:
            lines.extend(f"{step.title} · {step.text}" for step in
                         (block.steps if block.type == "steps" else block.items))
        elif block.type == "prediction":
            lines.extend([block.question, *block.options, block.explanation])
        elif block.type == "lab":
            payload = block.public_payload()
            if payload.get("version") == 2:
                lines.extend([payload["goal"], payload["checkpoint"]["question"],
                              payload["checkpoint"]["explanation"], payload["teaching"]["why"]])
            else:
                lines.append(f"交互实验 · {len(payload['frames'])} 步")
    return "\n".join(line for line in lines if line)


def version_report(db, project_id, node_id, draft):
    rows = db.execute("""SELECT * FROM lesson_publications
        WHERE project_id = ? AND node_id = ? ORDER BY version DESC""", (project_id, node_id)).fetchall()
    versions = []
    previous = None
    for row in rows:
        lesson = Lesson.model_validate_json(row["lesson_json"])
        if previous is None:
            previous = lesson
        versions.append({k: row[k] for k in ("version", "published_at", "actor", "restored_from")} | {
            "page_count": len(lesson.pages), "question_count": sum(map(len, lesson.practice)),
            "scope": "full" if lesson.practice else "body",
        })
    before = {p.id: p for p in previous.pages} if previous else {}
    after = {p.id: p for p in draft.pages}
    changes = [{"page_id": key, "title": (after.get(key) or before[key]).title,
                "before": _page_preview(before.get(key)), "after": _page_preview(after.get(key)),
                "change": "added" if key not in before else "removed" if key not in after else "changed"}
               for key in dict.fromkeys([*after, *before]) if before.get(key) != after.get(key)]
    old_groups = previous.practice if previous else []
    return {"revision": revision(draft), "versions": versions, "pages": changes,
            "goal_changed": bool(previous and previous.goal != draft.goal),
            "order_changed": bool(previous and list(before) != list(after)),
            "questions_changed": old_groups != draft.practice,
            "scope": "full" if draft.practice else "body",
            "question_count": sum(map(len, draft.practice)),
            # Teacher-only, to inspect the actual options and feedback before approval.
            "practice": [[q.model_dump(mode="json") for q in group] for group in draft.practice]}
