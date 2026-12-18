import json
import os
import re
import sqlite3
from time import time
from collections import Counter
from contextlib import contextmanager
from dataclasses import dataclass
from itertools import islice
from pathlib import Path
from uuid import uuid4

from .example import EXAMPLE_FILENAME, EXAMPLE_ID, EXAMPLE_MATERIAL_ID, EXAMPLE_PAGES, example_project
from .traversal_course import (
    FILENAME as TRAVERSAL_FILENAME, PAGES as TRAVERSAL_PAGES,
    TRAVERSAL_ID, TRAVERSAL_MATERIAL_ID, traversal_project,
)
from .tree_course import TREE_ID, TREE_MATERIAL_ID, TREE_PAGES, tree_project
from .atlas_recipes import project_world
from .publication import delivery_definition, initialize_publications, save_publication
from .submissions import group_version, initialize_submissions, locked_project, receipt_for, write_receipt
from .schema import CitationRef, Lesson, ProjectDefinition, SourcePage


def _builtin_project(definition: ProjectDefinition) -> ProjectDefinition:
    for region in definition.regions:
        for node in region.nodes:
            if node.lesson:
                node.lesson.source = "builtin"
    return definition


def _builtin_definition_json(db: sqlite3.Connection, project_id: str, definition: ProjectDefinition) -> str:
    # Built-ins refresh their bundled content at startup. Keep review marks for unchanged lessons.
    row = db.execute("SELECT definition FROM projects WHERE id = ? AND format = 'example'", (project_id,)).fetchone()
    if row and '"reviewed_by_teacher"' in row["definition"]:
        try:
            previous = ProjectDefinition.model_validate_json(row["definition"])
        except ValueError:
            return definition.model_dump_json()
        reviewed = {node.id: node.lesson for region in previous.regions for node in region.nodes
                    if node.lesson and node.lesson.reviewed_by_teacher}
        for region in definition.regions:
            for node in region.nodes:
                stored = reviewed.get(node.id)
                if stored and stored.model_copy(update={"reviewed_by_teacher": False, "published_at": None}) == node.lesson:
                    node.lesson.reviewed_by_teacher = True
                    node.lesson.published_at = stored.published_at
    return definition.model_dump_json()


# Handle both legacy result arrays and revision-tagged attempts.
_WRONG_ANSWERS = """
    FROM lesson_attempts AS attempt
    JOIN json_each(CASE WHEN json_valid(attempt.result) THEN
        CASE json_type(attempt.result)
            WHEN 'array' THEN attempt.result ELSE json_extract(attempt.result, '$.answers')
        END END) AS answer
    WHERE attempt.project_id = ? AND typeof(answer.key) = 'integer'
      AND CASE WHEN answer.type = 'object' THEN json_type(answer.value, '$.correct') END = 'false'
"""


# Only unquoted SQL tokens are rewritten. App SQL uses TEXT for serialized JSON and UTC dates.
_SQL_TOKEN = re.compile(
    r"(?P<literal>'(?:''|[^'])*'|\"(?:\"\"|[^\"])*\"|(?P<dollar>\$(?:[A-Za-z_]\w*)?\$).*?(?P=dollar)"
    r"|--[^\n]*|/\*.*?\*/)|(?P<named>(?<!:):[a-zA-Z_]\w*)|(?P<q>\?)"
    r"|(?P<word>\b(?:BLOB|rowid|CURRENT_TIMESTAMP)\b)",
    re.IGNORECASE | re.DOTALL,
)
_PG_SQL_WORDS = {
    "blob": "BYTEA",
    "rowid": "kt_order",
    "current_timestamp": "to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')",
}
_PG_ORDERED_TABLES = {"projects", "materials", "lesson_jobs", "lesson_attempts", "chat_sessions", "chat_messages"}
_PG_CONFLICT_KEYS = {
    "projects": ("id",), "materials": ("id",), "progress": ("project_id", "node_id"),
    "learner_progress": ("project_id", "node_id", "learner_id"), "material_uploads": ("material_id",),
    "lesson_jobs": ("project_id", "node_id"), "lesson_evidence": ("project_id", "node_id"),
    "lesson_cache": ("fingerprint",), "chat_sessions": ("id",), "chat_messages": ("id",),
}


def _postgres_sql(sql: str, *, bindings: bool = True) -> str:
    # psycopg requires literal percent signs to be escaped when parameters are supplied.
    if bindings:
        sql = sql.replace("%", "%%")

    def convert(match):
        if match["q"]:
            return "%s"
        if match["named"]:
            return "%(" + match["named"][1:] + ")s"
        if match["word"]:
            return _PG_SQL_WORDS[match["word"].lower()]
        return match[0]

    statement = _SQL_TOKEN.sub(convert, sql)
    ignore = re.match(r"\s*INSERT OR IGNORE\b", statement, re.IGNORECASE)
    if ignore:
        return "INSERT" + statement[ignore.end():].rstrip().removesuffix(";") + " ON CONFLICT DO NOTHING"
    replace = re.match(r"\s*INSERT OR REPLACE INTO (\w+)\s*\(([^)]+)\)", statement, re.IGNORECASE)
    if replace:
        table = replace[1].lower()
        keys = _PG_CONFLICT_KEYS[table]
        columns = [column.strip() for column in replace[2].split(",")]
        if not all(key in columns for key in keys):
            raise ValueError("PostgreSQL replacement requires all conflict key columns")
        updates = ", ".join(f"{column} = excluded.{column}" for column in columns if column not in keys)
        action = "DO UPDATE SET " + updates if updates else "DO NOTHING"
        return ("INSERT INTO " + statement[replace.start(1):].rstrip().removesuffix(";")
                + f" ON CONFLICT ({', '.join(keys)}) {action}")
    return statement


def _postgres_schema(sql: str) -> str:
    def add_order(match):
        table = match[1]
        return match[0] + ("kt_order BIGSERIAL NOT NULL," if table in _PG_ORDERED_TABLES else "")
    sql = re.sub(r"CREATE TABLE IF NOT EXISTS (\w+) \(", add_order, sql)
    sql = sql.replace("id INTEGER PRIMARY KEY", "id BIGSERIAL PRIMARY KEY")
    return sql.replace("retry_at REAL", "retry_at DOUBLE PRECISION")


def _postgres_params(parameters):
    # SQLite stores the application's boolean progress flags as 0/1 in INTEGER columns.
    if isinstance(parameters, dict):
        return {key: int(value) if isinstance(value, bool) else value for key, value in parameters.items()}
    return tuple(int(value) if isinstance(value, bool) else value for value in parameters)


class _PostgresConnection:
    def __init__(self, connection):
        self._connection = connection

    def execute(self, sql, parameters=None):
        statement = _postgres_sql(sql, bindings=parameters is not None)
        return self._connection.execute(statement, None if parameters is None else _postgres_params(parameters))

    def executemany(self, sql, parameters):
        with self._connection.cursor() as cursor:
            cursor.executemany(_postgres_sql(sql), map(_postgres_params, parameters))

    def executescript(self, schema):
        # The schema contains only fixed DDL with one statement per semicolon.
        for statement in _postgres_schema(schema).split(";"):
            if statement.strip():
                self.execute(statement)


def _attempts(db, project_id, *, learner_id=None, node_id=None, set_index=None, newest_first=True):
    """Read existing rows without changing their bytes or guessing original questions."""
    filters = [("project_id", project_id), ("learner_id", learner_id), ("node_id", node_id), ("set_index", set_index)]
    where = " AND ".join(f"a.{column}=?" for column, value in filters if value is not None)
    rows = db.execute(
        f"""SELECT a.node_id, a.learner_id, a.set_index, a.result, b.version AS baseline
            FROM lesson_attempts a LEFT JOIN legacy_practice_versions b
            ON b.project_id=a.project_id AND b.node_id=a.node_id AND b.set_index=a.set_index
            WHERE {where} ORDER BY a.rowid {"DESC" if newest_first else "ASC"}""",
        tuple(value for _, value in filters if value is not None),
    )
    for row in rows:
        try:
            data = json.loads(row["result"])
        except (TypeError, ValueError):
            continue
        if isinstance(data, list):
            data = {"answers": data}
        if isinstance(data, dict) and isinstance(data.get("answers"), list):
            yield {
                "node_id": row["node_id"], "learner_id": row["learner_id"], "set_index": row["set_index"],
                "revision": data.get("revision") or 0, "answers": data["answers"],
                "version": data.get("version") or row["baseline"], "submission_id": data.get("submission_id"),
            }


def _matches_group(attempt, lesson, cache):
    index = attempt["set_index"]
    if not lesson or not 0 <= index < len(lesson.practice):
        return False
    if attempt["revision"] != (lesson.first_practice_revision if index == 0 else 0):
        return False
    if not attempt["version"]:
        return True  # Legacy fixture or external import with revision only.
    key = attempt["node_id"], index
    if key not in cache:
        cache[key] = group_version(lesson, index)
    return attempt["version"] == cache[key]


def tracks_transfer(lesson):
    # Legacy multi-group courses do not label skills, but still require every group.
    return bool(lesson and len(lesson.practice) > 1)


def _assessment(lesson, groups):
    """Each current group contributes one first and one latest response, regardless of order."""
    passed = first_passes = corrected = 0
    transfer, initial_transfer = [], []
    group_states = []
    wrong = None
    for index, questions in enumerate(lesson.practice):
        first, latest = groups.get(index, ([], []))
        group_states.append("unseen" if not latest else "passed" if all(a["correct"] for a in latest) else "review")
        passed += bool(latest) and all(a["correct"] for a in latest)
        first_passes += bool(first) and all(a["correct"] for a in first)
        corrected += sum(not a["correct"] and b["correct"] for a, b in zip(first, latest))
        for i, question in enumerate(questions):
            if question.skill == "情境迁移":
                transfer.append(latest[i]["correct"] if latest else None)
                initial_transfer.append(first[i]["correct"] if first else None)
            if latest and not latest[i]["correct"] and wrong is None:
                wrong = latest[i]
    def outcome(values):
        return False if False in values else None if not values or None in values else True
    return {
        "groups": len(lesson.practice), "attempted": len(groups), "passed": passed,
        "group_states": group_states, "has_transfer": bool(transfer),
        "first_passes": first_passes, "corrected": corrected,
        "transfer": outcome(transfer), "first_transfer": outcome(initial_transfer),
        "mastered": passed == len(lesson.practice),
        "review_page": wrong.get("review_page") if wrong else None,
        "review_hint": (wrong.get("hint") or wrong.get("explanation")) if wrong else None,
    }, wrong


def _assessments(db, project_id, lessons, learner_id=None):
    if not lessons:
        return {}
    node_id = next(iter(lessons)) if len(lessons) == 1 else None
    histories, versions = {}, {}
    for row in _attempts(db, project_id, node_id=node_id, learner_id=learner_id, newest_first=False):
        node, learner, index = row["node_id"], row["learner_id"], row["set_index"]
        lesson = lessons.get(node)
        if not _matches_group(row, lesson, versions):
            continue
        answers = row["answers"]
        if len(answers) != len(lesson.practice[index]) or not all(
                isinstance(a, dict) and isinstance(a.get("correct"), bool) for a in answers):
            continue
        groups = histories.setdefault((node, learner), {})
        first = groups[index][0] if index in groups else answers
        groups[index] = (first, answers)
    if learner_id is not None:
        for node in lessons:
            histories.setdefault((node, learner_id), {})
    return {key: _assessment(lessons[key[0]], groups) for key, groups in histories.items()}


def _wrong_options(answers):
    return ((index, answer) for index, answer in enumerate(answers)
            if isinstance(answer, dict) and answer.get("correct") is False)


def _mistake_text(value) -> str:
    return "" if value is None else str(value).strip(" ")


@dataclass(frozen=True)
class MaterialRecord:
    id: str
    filename: str
    format: str
    pages: list[SourcePage]


class Store:
    def __init__(self, path: Path, database_url: str | None = None):
        self.path = path
        self._database_url = (os.environ.get("KNOWTERRA_DATABASE_URL", "") if database_url is None
                              else database_url).strip()
        if self._database_url and not self._database_url.startswith(("postgres://", "postgresql://")):
            raise ValueError("KNOWTERRA_DATABASE_URL must use postgres:// or postgresql://")
        self.backend = "postgresql" if self._database_url else "sqlite"

    @contextmanager
    def _postgres_connection(self):
        try:
            import psycopg
            from psycopg.rows import dict_row
        except ImportError:
            raise RuntimeError("Install PostgreSQL support with: pip install -r backend/requirements.txt") from None
        try:
            connection = psycopg.connect(self._database_url, row_factory=dict_row, connect_timeout=10,
                                         prepare_threshold=None)
        except psycopg.OperationalError:
            raise RuntimeError("PostgreSQL connection failed. Check the database endpoint, credentials and TLS.") from None
        with connection:
            yield _PostgresConnection(connection)

    @contextmanager
    def connection(self):
        if self.backend == "postgresql":
            with self._postgres_connection() as db:
                yield db
            return
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        try:
            with db:
                yield db
        finally:
            db.close()

    def initialize(self):
        if self.backend == "sqlite":
            self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as db:
            if self.backend == "sqlite":
                db.execute("PRAGMA journal_mode = WAL")
                self._migrate_legacy_tables(db)
            else:
                # Serialize shared-schema creation when several replicas start at once.
                db.execute("SELECT pg_advisory_xact_lock(824078239)")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    format TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    definition TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS materials (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    filename TEXT NOT NULL,
                    format TEXT NOT NULL,
                    page_count INTEGER NOT NULL,
                    source_pages TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS progress (
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    node_id TEXT NOT NULL,
                    explored INTEGER NOT NULL DEFAULT 0,
                    mastered INTEGER NOT NULL DEFAULT 0,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    selected_option INTEGER,
                    PRIMARY KEY (project_id, node_id)
                );
                -- Keep the six-column legacy table as the default learner partition.
                CREATE TABLE IF NOT EXISTS learner_progress (
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    node_id TEXT NOT NULL,
                    explored INTEGER NOT NULL DEFAULT 0,
                    mastered INTEGER NOT NULL DEFAULT 0,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    selected_option INTEGER,
                    learner_id TEXT NOT NULL CHECK (learner_id != 'default'),
                    PRIMARY KEY (project_id, node_id, learner_id)
                );
                CREATE TABLE IF NOT EXISTS material_uploads (
                    material_id TEXT PRIMARY KEY REFERENCES materials(id) ON DELETE CASCADE,
                    contents BLOB NOT NULL
                );
                CREATE TABLE IF NOT EXISTS lesson_jobs (
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    node_id TEXT NOT NULL,
                    foreground INTEGER NOT NULL DEFAULT 0,
                    error TEXT,
                    error_status INTEGER NOT NULL DEFAULT 502,
                    retries INTEGER NOT NULL DEFAULT 0,
                    retry_at REAL NOT NULL DEFAULT 0,
                    chapter_id TEXT,
                    after_node TEXT,
                    reading INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (project_id, node_id)
                );
                CREATE TABLE IF NOT EXISTS lesson_evidence (
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    node_id TEXT NOT NULL,
                    input_signature TEXT NOT NULL,
                    plan TEXT NOT NULL,
                    PRIMARY KEY (project_id, node_id)
                );
                CREATE TABLE IF NOT EXISTS outline_checkpoints (
                    fingerprint TEXT PRIMARY KEY,
                    draft TEXT NOT NULL,
                    pending TEXT NOT NULL,
                    saved_at BIGINT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS lesson_cache (
                    fingerprint TEXT PRIMARY KEY,
                    lesson_json TEXT NOT NULL,
                    model_name TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS lesson_generation_runs (
                    id INTEGER PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    node_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    page_count INTEGER NOT NULL,
                    stats TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS lesson_attempts (
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    node_id TEXT NOT NULL,
                    set_index INTEGER NOT NULL,
                    result TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS lesson_attempts_by_set
                    ON lesson_attempts(project_id, node_id, set_index);
                CREATE TABLE IF NOT EXISTS chat_sessions (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS chat_messages (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
                    role TEXT NOT NULL,
                    text TEXT NOT NULL,
                    node_id TEXT,
                    citations TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
            """)
            if self.backend == "sqlite":
                db.execute("BEGIN IMMEDIATE")
                if "learner_id" not in self._table_columns(db, "lesson_attempts"):
                    db.execute("ALTER TABLE lesson_attempts ADD COLUMN learner_id TEXT NOT NULL DEFAULT 'default'")
                if "learner_id" not in self._table_columns(db, "chat_sessions"):
                    db.execute("ALTER TABLE chat_sessions ADD COLUMN learner_id TEXT NOT NULL DEFAULT 'default'")
                job_columns = self._table_columns(db, "lesson_jobs")
                if "retries" not in job_columns:
                    db.execute("ALTER TABLE lesson_jobs ADD COLUMN retries INTEGER NOT NULL DEFAULT 0")
                if "retry_at" not in job_columns:
                    db.execute("ALTER TABLE lesson_jobs ADD COLUMN retry_at REAL NOT NULL DEFAULT 0")
                for column, kind in (("chapter_id", "TEXT"), ("after_node", "TEXT"), ("reading", "INTEGER NOT NULL DEFAULT 0")):
                    if column not in job_columns:
                        db.execute(f"ALTER TABLE lesson_jobs ADD COLUMN {column} {kind}")
                self._import_legacy_rows(db)
            else:
                db.execute("ALTER TABLE lesson_jobs ADD COLUMN IF NOT EXISTS chapter_id TEXT")
                db.execute("ALTER TABLE lesson_jobs ADD COLUMN IF NOT EXISTS after_node TEXT")
                db.execute("ALTER TABLE lesson_jobs ADD COLUMN IF NOT EXISTS reading INTEGER NOT NULL DEFAULT 0")
                db.execute("ALTER TABLE lesson_attempts ADD COLUMN IF NOT EXISTS learner_id TEXT NOT NULL DEFAULT 'default'")
                db.execute("ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS learner_id TEXT NOT NULL DEFAULT 'default'")
            db.execute("""CREATE INDEX IF NOT EXISTS lesson_attempts_by_learner
                          ON lesson_attempts(project_id, learner_id, node_id, set_index)""")
            initialize_publications(db)
            initialize_submissions(db)
            example = _builtin_project(example_project())
            seeded = self._insert_project(
                db,
                EXAMPLE_ID,
                example,
                "example",
                [MaterialRecord(EXAMPLE_MATERIAL_ID, EXAMPLE_FILENAME, "example", EXAMPLE_PAGES)],
                seed=True,
            )
            if not seeded:
                definition = _builtin_definition_json(db, EXAMPLE_ID, example)
                db.execute(
                    "UPDATE projects SET title = ?, definition = ? WHERE id = ? AND format = 'example' AND (title != ? OR definition != ?)",
                    (example.title, definition, EXAMPLE_ID, example.title, definition),
                )
                db.execute(
                    "UPDATE materials SET filename = ? WHERE id = ? AND project_id = ? AND filename != ?",
                    (EXAMPLE_FILENAME, EXAMPLE_MATERIAL_ID, EXAMPLE_ID, EXAMPLE_FILENAME),
                )
            else:
                db.executemany("INSERT INTO progress VALUES (?, ?, 1, ?, ?, ?)", [
                    (EXAMPLE_ID, "array", 1, 1, 1),
                    (EXAMPLE_ID, "list", 0, 0, None),
                    (EXAMPLE_ID, "stack", 1, 1, 2),
                    (EXAMPLE_ID, "queue", 0, 0, None),
                    (EXAMPLE_ID, "binary-tree", 0, 0, None),
                ])

            for project_id, definition, material in (
                (TREE_ID, _builtin_project(tree_project()), MaterialRecord(
                    TREE_MATERIAL_ID, "3.1 树与树的表示（逐页导读）", "pdf", TREE_PAGES)),
                (TRAVERSAL_ID, _builtin_project(traversal_project()), MaterialRecord(
                    TRAVERSAL_MATERIAL_ID, TRAVERSAL_FILENAME, "pdf", TRAVERSAL_PAGES)),
            ):
                seeded_lesson = self._insert_project(db, project_id, definition, "example", [material], seed=True)
                if not seeded_lesson:
                    serialized = _builtin_definition_json(db, project_id, definition)
                    db.execute(
                        "UPDATE projects SET title = ?, definition = ? WHERE id = ? AND format = 'example' AND definition != ?",
                        (definition.title, serialized, project_id, serialized),
                    )
                    db.execute(
                        "UPDATE materials SET source_pages = ?, page_count = ? WHERE id = ?",
                        (json.dumps([page.model_dump() for page in material.pages], ensure_ascii=False),
                         len(material.pages), material.id),
                    )

    @staticmethod
    def _table_exists(db: sqlite3.Connection, name: str) -> bool:
        row = db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)).fetchone()
        return row is not None

    @staticmethod
    def _table_columns(db: sqlite3.Connection, name: str) -> set[str]:
        return {row["name"] for row in db.execute(f"PRAGMA table_info({name})").fetchall()}

    def _migrate_legacy_tables(self, db: sqlite3.Connection):
        if self._table_exists(db, "progress") and "world_id" in self._table_columns(db, "progress"):
            db.execute("ALTER TABLE progress RENAME TO legacy_progress")

    def _import_legacy_rows(self, db: sqlite3.Connection):
        if self._table_exists(db, "worlds"):
            for row in db.execute("SELECT * FROM worlds").fetchall():
                exists = db.execute("SELECT 1 FROM projects WHERE id = ?", (row["id"],)).fetchone()
                if exists:
                    continue
                is_example = row["format"] == "example"
                material_id = EXAMPLE_MATERIAL_ID if is_example else uuid4().hex
                definition = json.loads(row["definition"])
                for region in definition.get("regions", []):
                    for item in region.get("nodes", []):
                        if not item.get("source_refs"):
                            item["source_refs"] = [{"material_id": material_id, "page": page} for page in item.get("source_pages", [])]
                pages = json.loads(row["source_pages"])
                db.execute(
                    "INSERT INTO projects (id, title, format, created_at, definition) VALUES (?, ?, ?, ?, ?)",
                    (row["id"], row["title"], "example" if is_example else "custom", row["created_at"], json.dumps(definition, ensure_ascii=False)),
                )
                db.execute(
                    "INSERT INTO materials (id, project_id, sort_order, filename, format, page_count, source_pages, created_at) VALUES (?, ?, 0, ?, ?, ?, ?, ?)",
                    (material_id, row["id"], row["filename"], row["format"], len(pages), row["source_pages"], row["created_at"]),
                )
            db.execute("DROP TABLE worlds")

        if self._table_exists(db, "legacy_progress"):
            db.execute("""
                INSERT OR IGNORE INTO progress (project_id, node_id, explored, mastered, attempts, selected_option)
                SELECT world_id, node_id, explored, mastered, attempts, selected_option
                FROM legacy_progress
                WHERE world_id IN (SELECT id FROM projects)
            """)
            db.execute("DROP TABLE legacy_progress")

    @staticmethod
    def _insert_project(
        db: sqlite3.Connection,
        project_id: str,
        definition: ProjectDefinition,
        project_format: str,
        materials: list[MaterialRecord],
        *,
        seed: bool = False,
    ) -> bool:
        statement = "INSERT OR IGNORE" if seed else "INSERT"
        result = db.execute(
            f"{statement} INTO projects (id, title, format, definition) VALUES (?, ?, ?, ?)",
            (project_id, definition.title, project_format, definition.model_dump_json()),
        )
        if result.rowcount != 1:
            return False
        for index, material in enumerate(materials):
            db.execute(
                "INSERT INTO materials (id, project_id, sort_order, filename, format, page_count, source_pages) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    material.id,
                    project_id,
                    index,
                    material.filename,
                    material.format,
                    len(material.pages),
                    json.dumps([page.model_dump() for page in material.pages], ensure_ascii=False),
                ),
            )
        return True

    def create_project(
        self,
        definition: ProjectDefinition,
        materials: list[MaterialRecord],
        uploads: list[tuple[str, bytes]] | None = None,
        *,
        schedule_lessons: bool = False,
    ) -> str:
        project_id = uuid4().hex
        definition = definition.model_copy(update={"atlas_world": project_world(definition, project_id)})
        with self.connection() as db:
            self._insert_project(db, project_id, definition, "custom", materials)
            if uploads is not None:
                db.executemany(
                    "INSERT INTO material_uploads (material_id, contents) VALUES (?, ?)",
                    [(material.id, data) for material, (_, data) in zip(materials, uploads, strict=True)
                     if material.format == "pdf"],
                )
            if schedule_lessons:
                from .study_route import teaching_nodes
                db.executemany(
                    "INSERT INTO lesson_jobs (project_id, node_id) VALUES (?, ?)",
                    [(project_id, node.id) for node in teaching_nodes(definition)
                     if not node.lesson and not node.blocks],
                )
        return project_id

    def pdf_upload(self, material_id: str) -> bytes | None:
        with self.connection() as db:
            row = db.execute("SELECT contents FROM material_uploads WHERE material_id = ?", (material_id,)).fetchone()
            return row["contents"] if row else None

    def load_lesson_jobs(self):
        with self.connection() as db:
            return db.execute("SELECT * FROM lesson_jobs ORDER BY rowid").fetchall()

    def save_lesson_job(
        self, project_id: str, node_id: str, foreground: bool, error: str | None, error_status: int,
        retries: int, retry_at: float, *, chapter_id=None, after_node=None, reading=False,
    ):
        with self.connection() as db:
            db.execute("""
                INSERT INTO lesson_jobs (project_id, node_id, foreground, error, error_status, retries, retry_at,
                                         chapter_id, after_node, reading)
                SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM projects WHERE id = ?
                ON CONFLICT(project_id, node_id) DO UPDATE SET
                    foreground = excluded.foreground, error = excluded.error, error_status = excluded.error_status,
                    retries = excluded.retries, retry_at = excluded.retry_at,
                    chapter_id = excluded.chapter_id, after_node = excluded.after_node, reading = excluded.reading
            """, (node_id, foreground, error, error_status, retries, retry_at, chapter_id, after_node, int(reading), project_id))

    def complete_lesson_job(self, project_id: str, node_id: str):
        with self.connection() as db:
            db.execute("DELETE FROM lesson_jobs WHERE project_id = ? AND node_id = ?", (project_id, node_id))

    def lesson_evidence(self, project_id: str, node_id: str, signature: str) -> str | None:
        with self.connection() as db:
            row = db.execute("""
                SELECT plan FROM lesson_evidence WHERE project_id = ? AND node_id = ? AND input_signature = ?
            """, (project_id, node_id, signature)).fetchone()
            return row["plan"] if row else None

    def latest_lesson_evidence(self, project_id: str, node_id: str) -> str | None:
        with self.connection() as db:
            row = db.execute(
                "SELECT plan FROM lesson_evidence WHERE project_id = ? AND node_id = ?", (project_id, node_id)
            ).fetchone()
            return row["plan"] if row else None

    def save_lesson_evidence(self, project_id: str, node_id: str, signature: str, plan: str):
        with self.connection() as db:
            db.execute("""
                INSERT INTO lesson_evidence (project_id, node_id, input_signature, plan)
                SELECT id, ?, ?, ? FROM projects WHERE id = ?
                ON CONFLICT(project_id, node_id) DO UPDATE SET
                    input_signature = excluded.input_signature, plan = excluded.plan
            """, (node_id, signature, plan, project_id))

    def outline_checkpoint(self, fingerprint: str) -> str | None:
        with self.connection() as db:
            row = db.execute("SELECT draft FROM outline_checkpoints WHERE fingerprint = ? AND saved_at > ?",
                             (fingerprint, int(time()) - 86400)).fetchone()
            return row["draft"] if row else None

    def save_outline_checkpoint(self, fingerprint: str, draft: str, missing: set[int]) -> None:
        now = int(time())
        with self.connection() as db:
            db.execute("DELETE FROM outline_checkpoints WHERE saved_at <= ?", (now - 86400,))
            db.execute("""
                INSERT INTO outline_checkpoints (fingerprint, draft, pending, saved_at) VALUES (?, ?, ?, ?)
                ON CONFLICT(fingerprint) DO UPDATE SET draft = excluded.draft,
                    pending = excluded.pending, saved_at = excluded.saved_at
            """, (fingerprint, draft, json.dumps(sorted(missing)), now))

    def clear_outline_checkpoint(self, fingerprint: str) -> None:
        with self.connection() as db:
            db.execute("DELETE FROM outline_checkpoints WHERE fingerprint = ?", (fingerprint,))

    def lesson_cache(self, fingerprint: str) -> str | None:
        with self.connection() as db:
            row = db.execute(
                "SELECT lesson_json FROM lesson_cache WHERE fingerprint = ?", (fingerprint,)
            ).fetchone()
            return row["lesson_json"] if row else None

    def save_lesson_cache(self, fingerprint: str, lesson_json: str, model_name: str) -> None:
        with self.connection() as db:
            db.execute("""
                INSERT INTO lesson_cache (fingerprint, lesson_json, model_name)
                VALUES (?, ?, ?)
                ON CONFLICT(fingerprint) DO UPDATE SET
                    lesson_json = excluded.lesson_json,
                    model_name = excluded.model_name,
                    created_at = CURRENT_TIMESTAMP
            """, (fingerprint, lesson_json, model_name))

    def delete_project(self, project_id: str) -> bool:
        with self.connection() as db:
            result = db.execute("DELETE FROM projects WHERE id = ? AND format != 'example'", (project_id,))
            return result.rowcount == 1

    def delete_empty_class_project(self, project_id: str) -> bool:
        # Serialize against submissions and class activity. Do not cancel jobs or
        # touch assets until we know there are no dependent learning records.
        with self.connection() as db:
            locked_project(db, project_id, self.backend)
            for table in ("progress", "learner_progress", "lesson_attempts", "submission_receipts",
                          "chat_sessions", "lesson_publications"):
                if db.execute(f"SELECT 1 FROM {table} WHERE project_id=? LIMIT 1", (project_id,)).fetchone():
                    return False
            return db.execute("DELETE FROM projects WHERE id=? AND format != 'example'", (project_id,)).rowcount == 1

    def list_projects(self, learner_id: str = "default"):
        table, _, learner = self._progress_partition(learner_id)
        scope = " AND pr.learner_id = ?" if learner else ""
        with self.connection() as db:
            rows = db.execute(f"""
                SELECT
                    p.id,
                    p.title,
                    p.format,
                    p.created_at,
                    p.definition,
                    (SELECT COUNT(*) FROM materials m WHERE m.project_id = p.id) AS material_count,
                    (SELECT COUNT(*) FROM {table} pr WHERE pr.project_id = p.id AND pr.explored = 1{scope}) AS explored_count
                FROM projects p
                ORDER BY p.format = 'example', p.created_at DESC, p.rowid DESC
            """, learner).fetchall()
            summaries = []
            for row in rows:
                data = json.loads(row["definition"])
                targets = {n["id"] for region in data.get("regions", []) for n in region.get("nodes", [])
                           if n.get("teaching_role") in (None, "lesson")}
                node_count = len(targets)
                explored = row["explored_count"]
                if explored and any(n.get("teaching_role") for region in data["regions"] for n in region["nodes"]):
                    explored = sum(r["node_id"] in targets for r in db.execute(
                        f"SELECT node_id FROM {table} pr WHERE project_id=? AND explored=1{scope}", (row["id"], *learner)))
                summaries.append({
                    "id": row["id"],
                    "title": row["title"],
                    "format": row["format"],
                    "created_at": row["created_at"],
                    "material_count": row["material_count"],
                    "node_count": node_count,
                    "explored_count": explored,
                })
            return summaries

    def get_project(self, project_id: str):
        with self.connection() as db:
            return db.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()

    def has_release(self, project_id: str, node_id: str) -> bool:
        with self.connection() as db:
            return db.execute("SELECT 1 FROM lesson_publications WHERE project_id=? AND node_id=? LIMIT 1",
                              (project_id, node_id)).fetchone() is not None

    def update_definition(
        self, project_id: str, previous: str, updated: ProjectDefinition, *,
        generation: tuple[str, Lesson] | None = None,
        publication: tuple[str, str, int | None] | None = None,
    ):
        prior = json.loads(previous).get("atlas_world")
        updated = updated.model_copy(update={"atlas_world": project_world(updated, project_id, prior or {})})
        with self.connection() as db:
            changed = bool(db.execute(
                "UPDATE projects SET definition = ? WHERE id = ? AND definition = ?",
                (updated.model_dump_json(), project_id, previous),
            ).rowcount)
            if changed and publication:
                save_publication(db, project_id, updated, *publication)
            if changed and generation:
                self._record_generation(db, project_id, *generation)
                node_id, lesson = generation
                if lesson._pending_checkpoint:
                    signature, payload = lesson._pending_checkpoint
                    db.execute("""
                        UPDATE lesson_evidence SET plan = ?
                        WHERE project_id = ? AND node_id = ? AND input_signature = ?
                    """, (payload, project_id, node_id, signature))
            return changed

    @staticmethod
    def _record_generation(db: sqlite3.Connection, project_id: str, node_id: str, lesson: Lesson):
        db.execute(
            "INSERT INTO lesson_generation_runs (project_id, node_id, status, page_count, stats) VALUES (?, ?, ?, ?, ?)",
            (project_id, node_id, lesson.status.value, len(lesson.pages), lesson.generation_stats.model_dump_json()),
        )

    def record_generation(self, project_id: str, node_id: str, lesson: Lesson) -> None:
        with self.connection() as db:
            self._record_generation(db, project_id, node_id, lesson)

    def list_materials(self, project_id: str):
        with self.connection() as db:
            return db.execute(
                "SELECT id, project_id, sort_order, filename, format, page_count, created_at FROM materials WHERE project_id = ? ORDER BY sort_order ASC, rowid ASC",
                (project_id,),
            ).fetchall()

    def list_material_records(self, project_id: str) -> list[MaterialRecord]:
        with self.connection() as db:
            rows = db.execute(
                "SELECT id, filename, format, source_pages FROM materials WHERE project_id = ? ORDER BY sort_order ASC, rowid ASC",
                (project_id,),
            ).fetchall()
        return [
            MaterialRecord(
                id=row["id"],
                filename=row["filename"],
                format=row["format"],
                pages=[SourcePage.model_validate(page) for page in json.loads(row["source_pages"])],
            )
            for row in rows
        ]

    def get_material(self, project_id: str, material_id: str):
        with self.connection() as db:
            return db.execute(
                "SELECT * FROM materials WHERE project_id = ? AND id = ?",
                (project_id, material_id),
            ).fetchone()

    @staticmethod
    def pages(row) -> list[SourcePage]:
        return [SourcePage.model_validate(page) for page in json.loads(row["source_pages"])]

    @staticmethod
    def progress_record(row):
        return {
            "explored": bool(row["explored"]),
            "mastered": bool(row["mastered"]),
            "attempts": row["attempts"],
            "selected_option": row["selected_option"],
        }

    @staticmethod
    def _progress_partition(learner_id: str):
        if learner_id == "default":
            return "progress", "", ()
        return "learner_progress", ", learner_id", (learner_id,)

    def progress(self, project_id: str, learner_id: str = "default"):
        table, _, learner = self._progress_partition(learner_id)
        scope = " AND learner_id = ?" if learner else ""
        with self.connection() as db:
            rows = db.execute(f"SELECT * FROM {table} WHERE project_id = ?{scope}", (project_id, *learner))
            return {row["node_id"]: self.progress_record(row) for row in rows}

    def update_progress(
        self, project_id: str, node_id: str, action: str, correct: bool = False,
        option: int | None = None, learner_id: str = "default",
    ):
        with self.connection() as db:
            return self._write_progress(db, project_id, node_id, action, correct, option, learner_id)

    def _write_progress(self, db, project_id, node_id, action, correct=False, option=None, learner_id="default", *, explored_group=False):
        table, key, learner = self._progress_partition(learner_id)
        scope = " AND learner_id = ?" if learner else ""
        values = ", ?" if learner else ""
        explored = action == "mark" or correct or explored_group
        greatest = "GREATEST" if self.backend == "postgresql" else "MAX"
        db.execute(f"""
            INSERT INTO {table} (project_id, node_id, explored, mastered, attempts, selected_option{key})
            VALUES (?, ?, ?, ?, ?, ?{values})
            ON CONFLICT(project_id, node_id{key}) DO UPDATE SET
                explored = {greatest}({table}.explored, excluded.explored),
                mastered = {greatest}({table}.mastered, excluded.mastered),
                attempts = {table}.attempts + excluded.attempts,
                selected_option = CASE WHEN {table}.mastered != 0 AND excluded.mastered = 0
                    THEN {table}.selected_option ELSE COALESCE(excluded.selected_option, {table}.selected_option) END
            """, (project_id, node_id, explored, correct, action == "answer", option, *learner))
        row = db.execute(
            f"SELECT * FROM {table} WHERE project_id = ? AND node_id = ?{scope}", (project_id, node_id, *learner),
        ).fetchone()
        return self.progress_record(row)

    def _class_mistakes(self, db, project_id, members=None):
        wrong_counts = Counter()
        hints = Counter()
        for row in _attempts(db, project_id):
            if members is not None and row["learner_id"] not in members:
                continue
            node, answers = row["node_id"], row["answers"]
            for _, answer in _wrong_options(answers):
                wrong_counts[node] += 1
                hint = _mistake_text(answer.get("hint")) or _mistake_text(answer.get("explanation"))
                if hint:
                    hints[node, answer.get("review_page"), hint] += 1
        ordered = sorted(hints.items(), key=lambda item: (
            -item[1], item[0][0], item[0][1] is not None, item[0][1] or "", item[0][2],
        ))
        return dict(wrong_counts), [
            {"node_id": node, "review_page": page, "hint": hint, "count": count}
            for (node, page, hint), count in ordered
        ]

    def wrong_answer_counts(self, project_id: str, learner_id: str = "default") -> dict[str, int]:
        with self.connection() as db:
            if self.backend == "postgresql":
                return dict(Counter(row["node_id"] for row in _attempts(db, project_id, learner_id=learner_id)
                                    for _ in _wrong_options(row["answers"])))
            rows = db.execute(
                "SELECT attempt.node_id, count(*) AS count " + _WRONG_ANSWERS
                + " AND attempt.learner_id = ? GROUP BY attempt.node_id",
                (project_id, learner_id),
            )
            return {row["node_id"]: row["count"] for row in rows}

    def recent_wrong_answers(self, project_id: str, node_id: str, limit: int = 5, learner_id: str = "default") -> list[dict]:
        with self.connection() as db:
            results = (
                {"set_index": row["set_index"], "revision": row["revision"], "version": row["version"],
                 "question_index": index, "result": answer}
                for row in _attempts(db, project_id, learner_id=learner_id, node_id=node_id)
                for index, answer in reversed(list(_wrong_options(row["answers"])))
            )
            return list(results if limit < 0 else islice(results, limit))

    def lesson_attempt(self, project_id, node_id, set_index, revision=0, learner_id: str = "default", *, lesson=None):
        return self.latest_lesson_attempt(project_id, node_id, revision, learner_id, lesson=lesson, set_index=set_index)

    def latest_lesson_attempt(self, project_id, node_id, first_revision=0, learner_id: str = "default", *,
                              lesson=None, set_index=None):
        with self.connection() as db:
            versions = {}
            for row in _attempts(db, project_id, learner_id=learner_id, node_id=node_id, set_index=set_index):
                if lesson is not None:
                    if _matches_group(row, lesson, versions):
                        return row["answers"]
                elif row["revision"] == (first_revision if set_index is not None or row["set_index"] == 0 else 0):
                    return row["answers"]
        return None

    def submission_history(self, project_id, node_id, learner_id):
        with self.connection() as db:
            rows = db.execute("""SELECT snapshot FROM submission_receipts
                                WHERE project_id=? AND learner_id=? AND node_id=?
                                ORDER BY submitted_at DESC, submission_id DESC""", (project_id, learner_id, node_id))
            history = [json.loads(row["snapshot"]) for row in rows]
            for row in _attempts(db, project_id, learner_id=learner_id, node_id=node_id):
                if not row["submission_id"]:
                    history.append({"submission_id": None, "submitted_at": None, "published_at": None,
                                    "draft_key": None, "set_index": row["set_index"], "revision": row["revision"],
                                    "original_available": False, "questions": None, "result": row["answers"]})
            return history

    def assessments(self, project_id, lessons, learner_id=None):
        tracked = {node: lesson for node, lesson in lessons.items() if tracks_transfer(lesson)}
        if not tracked:
            return {}
        with self.connection() as db:
            return _assessments(db, project_id, tracked, learner_id)

    def submit_answer(self, project_id, node_id, learner_id, index, request, grade):
        # Linearize retries against submissions, edits and publication. Never call a
        # model here. A lost response may be replayed even after a later publication.
        with self.connection() as db:
            project = locked_project(db, project_id, self.backend)
            identity, digest, replay = receipt_for(db, project_id, learner_id, node_id, index, request)
            if replay is not None:
                return replay
            lesson, questions, key, answers = grade(delivery_definition(db, project))
            if index is None:
                # Reserve -1 for a standalone quiz. It contributes to error counts
                # without ever matching a numbered practice group.
                db.execute("""INSERT INTO lesson_attempts (project_id, node_id, set_index, result, learner_id)
                              VALUES (?, ?, -1, ?, ?)""", (project_id, node_id, json.dumps({
                                  "submission_id": identity[2], "version": key, "answers": answers,
                              }, ensure_ascii=False), learner_id))
                correct = answers[0]["correct"]
                state = self._write_progress(db, project_id, node_id, "answer", correct, request.option, learner_id)
                response = {"progress": state, "correct": correct,
                            "explanation": questions[0].explanation if correct else ""}
            else:
                revision = lesson.first_practice_revision if index == 0 else 0
                state = self._save_lesson_attempt(db, project_id, node_id, index, answers, revision,
                                                  learner_id, lesson, identity[2])
                response = {"result": answers, "progress": state}
            write_receipt(db, identity, digest, node_id, index, lesson, questions, key, answers, response)
            return response

    def save_lesson_attempt(self, project_id, node_id, set_index, result, revision=0, learner_id: str = "default",
                            *, lesson=None):
        with self.connection() as db:
            return self._save_lesson_attempt(db, project_id, node_id, set_index, result, revision, learner_id, lesson)

    def _save_lesson_attempt(self, db, project_id, node_id, set_index, result, revision, learner_id, lesson,
                             submission_id=None):
        record = {"revision": revision, "answers": result}
        if lesson:
            record["version"] = group_version(lesson, set_index)
        if submission_id:
            record["submission_id"] = submission_id
        db.execute(
            """INSERT INTO lesson_attempts (project_id, node_id, set_index, result, learner_id)
               VALUES (?, ?, ?, ?, ?)""",
            (project_id, node_id, set_index, json.dumps(record, ensure_ascii=False), learner_id),
        )
        correct = all(item["correct"] for item in result)
        if not tracks_transfer(lesson):
            return self._write_progress(db, project_id, node_id, "answer", correct, learner_id=learner_id)
        evidence, _ = _assessments(db, project_id, {node_id: lesson}, learner_id)[node_id, learner_id]
        state = self._write_progress(db, project_id, node_id, "answer", evidence["mastered"],
                                     learner_id=learner_id, explored_group=correct)
        return {**state, "historical_mastered": state["mastered"], "mastered": evidence["mastered"],
                "assessment": evidence}

    def class_analytics(self, project_id: str, members: set[str] | None = None):
        # Keep the old all-records view in local mode. In class, exclude demo,
        # default, former students and staff without modifying their histories.
        if members is not None and not members:
            return 0, {}, {}, []
        params = {"project": project_id}
        scope = ""
        if members is not None:
            ids = {f"member{i}": name for i, name in enumerate(sorted(members))}
            params.update(ids)
            scope = " WHERE learner_id IN (" + ", ".join(":" + k for k in ids) + ")"
        with self.connection() as db:
            db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ" if self.backend == "postgresql" else "BEGIN")
            learner_count = db.execute("""
                SELECT count(*) AS learner_count FROM (
                    SELECT 'default' AS learner_id FROM progress WHERE project_id = :project
                    UNION SELECT learner_id FROM learner_progress WHERE project_id = :project
                    UNION SELECT learner_id FROM lesson_attempts WHERE project_id = :project
                ) AS learners
                """ + scope, params).fetchone()["learner_count"]
            progress = {
                row["node_id"]: dict(row) for row in db.execute("""
                    WITH activity AS (
                        SELECT node_id, 'default' AS learner_id, explored, mastered, attempts
                        FROM progress WHERE project_id = :project
                        UNION ALL
                        SELECT node_id, learner_id, explored, mastered, attempts
                        FROM learner_progress WHERE project_id = :project
                        UNION ALL
                        SELECT node_id, learner_id, 0, 0, count(*)
                        FROM lesson_attempts WHERE project_id = :project GROUP BY node_id, learner_id
                    ), per_learner AS (
                        -- Submission history can outlive its progress row in older databases.
                        -- Use the larger count per learner because both sources track the same submissions.
                        SELECT node_id, max(CASE WHEN explored != 0 THEN 1 ELSE 0 END) AS explored,
                               max(CASE WHEN mastered != 0 THEN 1 ELSE 0 END) AS mastered,
                               max(attempts) AS attempts FROM activity """ + scope + """ GROUP BY node_id, learner_id
                    )
                    SELECT node_id, sum(explored) AS explored, sum(mastered) AS mastered,
                           CAST(sum(attempts) AS BIGINT) AS attempts FROM per_learner GROUP BY node_id
                    """, params)
            }
            if self.backend == "postgresql" or members is not None:
                wrong_counts, misconceptions = self._class_mistakes(db, project_id, members)
                return learner_count, progress, wrong_counts, misconceptions
            wrong_counts = {}
            misconceptions = []
            rows = db.execute("""
                SELECT attempt.node_id, json_extract(answer.value, '$.review_page') AS review_page,
                       coalesce(nullif(trim(json_extract(answer.value, '$.hint')), ''),
                                nullif(trim(json_extract(answer.value, '$.explanation')), '')) AS hint,
                       count(*) AS count
                """ + _WRONG_ANSWERS + """
                GROUP BY attempt.node_id, review_page, hint
                ORDER BY count DESC, attempt.node_id, review_page, hint
                """, (project_id,))
            for row in rows:
                node_id = row["node_id"]
                wrong_counts[node_id] = wrong_counts.get(node_id, 0) + row["count"]
                if row["hint"]:
                    misconceptions.append(dict(row))
        return learner_count, progress, wrong_counts, misconceptions

    def list_sessions(self, project_id: str, learner_id: str = "default"):
        with self.connection() as db:
            rows = db.execute("""
                SELECT
                    s.id,
                    s.project_id,
                    s.title,
                    s.created_at,
                    s.updated_at,
                    (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count
                FROM chat_sessions s
                WHERE s.project_id = ? AND s.learner_id = ?
                ORDER BY s.updated_at DESC, s.rowid DESC
            """, (project_id, learner_id)).fetchall()
            return [dict(row) for row in rows]

    def create_session(self, project_id: str, title: str | None = None, learner_id: str = "default") -> dict:
        session_id = uuid4().hex
        session_title = (title or "").strip()[:80] or "新对话"
        with self.connection() as db:
            db.execute(
                "INSERT INTO chat_sessions (id, project_id, title, learner_id) VALUES (?, ?, ?, ?)",
                (session_id, project_id, session_title, learner_id),
            )
            row = db.execute(
                "SELECT id, project_id, title, created_at, updated_at, 0 AS message_count FROM chat_sessions WHERE id = ?",
                (session_id,),
            ).fetchone()
            return dict(row)

    def get_session(self, project_id: str, session_id: str, learner_id: str = "default"):
        with self.connection() as db:
            session = db.execute(
                "SELECT id, project_id, title, created_at, updated_at FROM chat_sessions WHERE id = ? AND project_id = ? AND learner_id = ?",
                (session_id, project_id, learner_id),
            ).fetchone()
            if session is None:
                return None
            messages = db.execute(
                "SELECT id, session_id, role, text, node_id, citations, created_at FROM chat_messages WHERE session_id = ? ORDER BY rowid ASC",
                (session_id,),
            ).fetchall()
            return {
                **dict(session),
                "messages": [
                    {
                        "id": msg["id"],
                        "role": msg["role"],
                        "text": msg["text"],
                        "node_id": msg["node_id"],
                        "citations": json.loads(msg["citations"]),
                        "created_at": msg["created_at"],
                    }
                    for msg in messages
                ],
            }

    def rename_session(self, project_id: str, session_id: str, title: str, learner_id: str = "default") -> dict | None:
        with self.connection() as db:
            result = db.execute(
                "UPDATE chat_sessions SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND project_id = ? AND learner_id = ?",
                (title, session_id, project_id, learner_id),
            )
            if result.rowcount != 1:
                return None
            row = db.execute(
                """
                SELECT s.id, s.project_id, s.title, s.created_at, s.updated_at,
                    (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count
                FROM chat_sessions s WHERE s.id = ?
                """,
                (session_id,),
            ).fetchone()
            return dict(row)

    def delete_session(self, project_id: str, session_id: str, learner_id: str = "default") -> bool:
        with self.connection() as db:
            result = db.execute(
                "DELETE FROM chat_sessions WHERE id = ? AND project_id = ? AND learner_id = ?",
                (session_id, project_id, learner_id),
            )
            return result.rowcount == 1

    def append_chat_turn(
        self,
        project_id: str,
        session_id: str,
        question: str,
        answer_text: str,
        node_id: str | None,
        citations: list[CitationRef],
        learner_id: str = "default",
    ) -> dict:
        user_id = uuid4().hex
        assistant_id = uuid4().hex
        citations_json = json.dumps([item.model_dump(exclude_none=True) for item in citations], ensure_ascii=False)
        with self.connection() as db:
            count_row = db.execute(
                "SELECT COUNT(*) AS cnt FROM chat_messages WHERE session_id = ?",
                (session_id,),
            ).fetchone()
            session_row = db.execute(
                "SELECT title FROM chat_sessions WHERE id = ? AND project_id = ? AND learner_id = ?",
                (session_id, project_id, learner_id),
            ).fetchone()
            if not session_row:
                raise LookupError("对话已移除。")
            if count_row["cnt"] == 0 and session_row["title"] == "新对话":
                auto_title = question.strip().splitlines()[0][:24] or "新对话"
                db.execute(
                    "UPDATE chat_sessions SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    (auto_title, session_id),
                )
            else:
                db.execute(
                    "UPDATE chat_sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    (session_id,),
                )
            db.execute(
                "INSERT INTO chat_messages (id, session_id, role, text, node_id, citations) VALUES (?, ?, 'user', ?, ?, '[]')",
                (user_id, session_id, question, node_id),
            )
            db.execute(
                "INSERT INTO chat_messages (id, session_id, role, text, node_id, citations) VALUES (?, ?, 'assistant', ?, ?, ?)",
                (assistant_id, session_id, answer_text, node_id, citations_json),
            )
            rows = db.execute(
                "SELECT id, role, text, node_id, citations, created_at FROM chat_messages WHERE id IN (?, ?) ORDER BY rowid ASC",
                (user_id, assistant_id),
            ).fetchall()
            session_meta = db.execute(
                """
                SELECT s.id, s.project_id, s.title, s.created_at, s.updated_at,
                    (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count
                FROM chat_sessions s WHERE s.id = ?
                """,
                (session_id,),
            ).fetchone()
            return {
                "session": dict(session_meta),
                "user_message": {
                    "id": rows[0]["id"],
                    "role": rows[0]["role"],
                    "text": rows[0]["text"],
                    "node_id": rows[0]["node_id"],
                    "citations": json.loads(rows[0]["citations"]),
                    "created_at": rows[0]["created_at"],
                },
                "assistant_message": {
                    "id": rows[1]["id"],
                    "role": rows[1]["role"],
                    "text": rows[1]["text"],
                    "node_id": rows[1]["node_id"],
                    "citations": json.loads(rows[1]["citations"]),
                    "created_at": rows[1]["created_at"],
                },
            }
