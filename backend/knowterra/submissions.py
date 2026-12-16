"""Versioned student submissions. Legacy records are read in place, never regraded."""

import json
import os
from datetime import datetime, timezone
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field

from .schema import Lesson, LessonAnswers, ProgressRequest


class SubmissionFields(BaseModel):
    submission_id: str | None = Field(None, pattern=r"^[a-zA-Z0-9._:-]{1,128}$")
    draft_key: str | None = Field(None, pattern=r"^[a-f0-9]{64}$")


class PracticeSubmission(SubmissionFields, LessonAnswers):
    pass


class QuizSubmission(SubmissionFields, ProgressRequest):
    pass


def check_submission(request):
    from .classroom import current_identity
    if request.submission_id is not None and request.draft_key is not None:
        return
    # Old clients work only outside classroom mode. Never accept half of a binding.
    if (current_identity() or os.environ.get("KNOWTERRA_CLASSROOM_FILE", "").strip()
            or request.submission_id is not None or request.draft_key is not None):
        raise HTTPException(422, "提交需要 submission_id 和 draft_key，请重新打开测验。")


def check_version(request, current):
    if request.draft_key is not None and request.draft_key != current:
        raise HTTPException(409, "试题已更新，本次未计分。请重新打开测验，原答卷已保留。")


def _digest(data):
    return sha256(json.dumps(data, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def group_version(lesson, index):
    """Credit follows the actual questions and grading contract of this group only."""
    revision = lesson.first_practice_revision if index == 0 else 0
    return _digest([revision, [q.model_dump(mode="json", exclude_defaults=True) for q in lesson.practice[index]]])


def practice_key(learner_id, project_id, node_id, lesson, index):
    # A new release invalidates an in-flight form, even if the questions were kept.
    # Credit, by contrast, is retained for unchanged groups across publications.
    return _digest([learner_id, project_id, node_id, index, lesson.published_at, group_version(lesson, index)])


def quiz_key(learner_id, project_id, node_id, quiz):
    return _digest([learner_id, project_id, node_id, None, quiz.model_dump(mode="json")])


def initialize_submissions(db):
    db.execute("""CREATE TABLE IF NOT EXISTS submission_receipts (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        learner_id TEXT NOT NULL, submission_id TEXT NOT NULL, node_id TEXT NOT NULL,
        request_digest TEXT NOT NULL, snapshot TEXT NOT NULL, response TEXT NOT NULL,
        submitted_at TEXT NOT NULL, PRIMARY KEY (project_id, learner_id, submission_id)
    )""")
    db.execute("""CREATE INDEX IF NOT EXISTS receipts_by_node
                  ON submission_receipts(project_id, learner_id, node_id, submitted_at)""")
    db.execute("""CREATE TABLE IF NOT EXISTS legacy_practice_versions (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        node_id TEXT NOT NULL, set_index INTEGER NOT NULL, version TEXT NOT NULL,
        PRIMARY KEY (project_id, node_id, set_index)
    )""")
    # No original questions can be inferred for legacy attempts. Anchor prior credit
    # to the grading contract at upgrade, BEFORE seed refresh, and never move it.
    pending = db.execute("""SELECT DISTINCT a.project_id, a.node_id, a.set_index FROM lesson_attempts a
        LEFT JOIN legacy_practice_versions b ON b.project_id=a.project_id
            AND b.node_id=a.node_id AND b.set_index=a.set_index
        WHERE b.project_id IS NULL AND a.result NOT LIKE ? ORDER BY a.project_id""",
        ('%"submission_id":%',)).fetchall()
    project_id = None
    for row in pending:
        if row["project_id"] != project_id:
            project_id = row["project_id"]
            raw = db.execute("SELECT definition FROM projects WHERE id=?", (project_id,)).fetchone()
            if not raw:
                project_id = None
                continue
            nodes = {n["id"]: n for r in json.loads(raw["definition"]).get("regions", []) for n in r["nodes"]}
        node, index = row["node_id"], row["set_index"]
        version = "unknown"
        if lesson_data := nodes.get(node, {}).get("lesson"):
            try:
                lesson = Lesson.model_validate(lesson_data)
                if 0 <= index < len(lesson.practice):
                    version = group_version(lesson, index)
            except ValueError:
                pass  # Preserve unparseable historical records for read-only review.
        db.execute("""INSERT INTO legacy_practice_versions (project_id, node_id, set_index, version)
                      VALUES (?,?,?,?) ON CONFLICT (project_id, node_id, set_index) DO NOTHING""",
                   (project_id, node, index, version))


def locked_project(db, project_id, backend):
    if backend == "sqlite":
        db.execute("BEGIN IMMEDIATE")
    lock = " FOR UPDATE" if backend == "postgresql" else ""
    project = db.execute("SELECT * FROM projects WHERE id=?" + lock, (project_id,)).fetchone()
    if project is None:
        raise HTTPException(404, "找不到这个学习工程。")
    return project


def receipt_for(db, project_id, learner_id, node_id, index, request):
    # A legacy caller without an ID is making an independent attempt on each call.
    identity = (project_id, learner_id, request.submission_id or uuid4().hex)
    digest = _digest([node_id, index, request.model_dump(mode="json")])
    old = db.execute("""SELECT request_digest, response FROM submission_receipts
                        WHERE project_id=? AND learner_id=? AND submission_id=?""", identity).fetchone()
    if old and old["request_digest"] != digest:
        raise HTTPException(409, "提交标识已被另一份答卷使用，重新作答请使用新标识。")
    return identity, digest, json.loads(old["response"]) if old else None


def write_receipt(db, identity, digest, node_id, index, lesson, questions, key, answers, response):
    submitted_at = datetime.now(timezone.utc).isoformat()
    snapshot = {
        "submission_id": identity[2], "set_index": index, "draft_key": key, "submitted_at": submitted_at,
        "published_at": lesson.published_at if lesson else None, "original_available": True,
        "questions": [question.model_dump(mode="json") for question in questions], "result": answers,
    }
    db.execute("""INSERT INTO submission_receipts
        (project_id, learner_id, submission_id, node_id, request_digest, snapshot, response, submitted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (*identity, node_id, digest, json.dumps(snapshot, ensure_ascii=False),
         json.dumps(response, ensure_ascii=False), submitted_at))
