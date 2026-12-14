import json
import os
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import TemporaryDirectory
from types import ModuleType
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend.knowterra.course_images import lesson_image_workspace
from backend.knowterra.main import create_app
from backend.knowterra.model import Settings
from backend.knowterra.schema import ProjectDefinition, SourcePage
from backend.knowterra.storage import AssetStorageError, LocalAssetStorage, ObsAssetStorage, create_asset_storage
from backend.knowterra.store import MaterialRecord, Store, _postgres_sql


DSN = "postgresql://mock:db-not-for-status@db.invalid/knowterra"
OBS_ENV = {
    "KNOWTERRA_OBS_ENDPOINT": "https://obs.cn-north-4.myhuaweicloud.com",
    "KNOWTERRA_OBS_BUCKET": "knowterra-test",
    "KNOWTERRA_OBS_ACCESS_KEY": "mock-access",
    "KNOWTERRA_OBS_SECRET_KEY": "mock-obs-secret",
}


class MockPostgres:
    """Record PG SQL and replay the portable statements in a temporary SQLite fixture."""

    def __init__(self, path, statements):
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys = ON")
        self.statements = statements

    def __enter__(self):
        self.db.__enter__()
        return self

    def __exit__(self, *exc):
        try:
            return self.db.__exit__(*exc)
        finally:
            self.db.close()

    def execute(self, statement, params=None):
        self.statements.append(statement)
        if statement.startswith("SELECT pg_advisory_xact_lock"):
            return self.db.execute("BEGIN IMMEDIATE")
        if statement.startswith("SET TRANSACTION"):
            return self.db.execute("BEGIN")
        if migration := re.match(r"ALTER TABLE (lesson_attempts|lesson_jobs|chat_sessions) ADD COLUMN IF NOT EXISTS (\w+)", statement):
            table, column = migration.groups()
            if any(row["name"] == column for row in self.db.execute(f"PRAGMA table_info({table})")):
                return self.db.execute("SELECT 1")
            statement = statement.replace(" IF NOT EXISTS", "")
        statement = statement.replace("kt_order BIGSERIAL NOT NULL,", "").replace("BIGSERIAL PRIMARY KEY", "INTEGER PRIMARY KEY")
        statement = statement.replace("kt_order", "rowid").replace("GREATEST(", "MAX(").replace("%s", "?")
        statement = re.sub(r"%\((\w+)\)s", r":\1", statement)
        statement = statement.replace("to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')",
                                      "CURRENT_TIMESTAMP")
        return self.db.execute(statement, params if params is not None else ())

    class Batch:
        def __init__(self, connection):
            self.connection = connection

        def __enter__(self):
            return self

        def __exit__(self, *_exc):
            pass

        def executemany(self, sql, records):
            for record in records:
                self.connection.execute(sql, record)

    def cursor(self):
        return self.Batch(self)


class CloudAdapterTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        clean_env = {key: "" for key in (*OBS_ENV, "KNOWTERRA_OBS_REGION", "KNOWTERRA_DATABASE_URL")}
        self.enterContext(patch.dict(os.environ, clean_env))

    def mock_driver(self):
        statements = []
        driver = ModuleType("psycopg")
        rows = ModuleType("psycopg.rows")
        rows.dict_row = object()
        driver.OperationalError = type("OperationalError", (Exception,), {})

        def connect(dsn, *, row_factory, connect_timeout, prepare_threshold):
            self.assertEqual(dsn, DSN)
            self.assertIs(row_factory, rows.dict_row)
            self.assertEqual(connect_timeout, 10)
            self.assertIsNone(prepare_threshold)
            return MockPostgres(self.root / "mock-pg.sqlite3", statements)

        driver.connect = connect
        self.enterContext(patch.dict(sys.modules, {"psycopg": driver, "psycopg.rows": rows}))
        return statements

    def test_sql_tokens_preserve_literals_comments_and_casts(self):
        statement = "SELECT ?, 'a?''b', \"quoted?\", $$what?$$, :project, value::text -- ?\n/* ? */"
        self.assertEqual(_postgres_sql(statement),
                         "SELECT %s, 'a?''b', \"quoted?\", $$what?$$, %(project)s, value::text -- ?\n/* ? */")
        self.assertIn("ON CONFLICT DO NOTHING", _postgres_sql("INSERT OR IGNORE INTO projects (id) VALUES (?)"))
        self.assertEqual(_postgres_sql("INSERT OR REPLACE INTO material_uploads (material_id, contents) VALUES (?, ?);"),
                         "INSERT INTO material_uploads (material_id, contents) VALUES (%s, %s)"
                         " ON CONFLICT (material_id) DO UPDATE SET contents = excluded.contents")

    def test_dialect_ddl_crud_upserts_and_ranking_match_default_store(self):
        statements = self.mock_driver()
        with patch.dict(os.environ, {"KNOWTERRA_DATABASE_URL": DSN}):
            pg = Store(self.root / "unused.sqlite3")
        local = Store(self.root / "local.sqlite3")
        self.assertEqual(pg.backend, "postgresql")
        self.assertEqual(local.backend, "sqlite")
        definition = ProjectDefinition.model_validate({
            "title": "课程样本", "description": "用于核对云端适配。",
            "regions": [{"id": "one", "title": "第一章", "summary": "练习统计。",
                         "nodes": [{"id": "intro", "title": "入门节点", "summary": "一个测试节点。",
                                    "source_pages": [1]}]}],
        })
        material = MaterialRecord("input", "course.pdf", "pdf", [SourcePage(number=1, text="课件正文。")])
        results = []
        for store in (local, pg):
            store.initialize()
            store.initialize()
            pid = store.create_project(definition, [material], [("course.pdf", b"%PDF-1.4")], schedule_lessons=True)
            self.assertEqual(store.pdf_upload("input"), b"%PDF-1.4")
            self.assertEqual(store.list_material_records(pid), [material])
            self.assertTrue(any(item["id"] == pid for item in store.list_projects()))
            store.save_lesson_job(pid, "intro", True, None, 502, 1, 1745589067.125)
            store.save_lesson_job(pid, "intro", False, "已失败", 504, 2, 1745589068.125)
            self.assertEqual(store.load_lesson_jobs()[0]["retry_at"], 1745589068.125)
            store.save_lesson_cache("key", "{}", "old")
            store.save_lesson_cache("key", '{"cached":true}', "new")
            self.assertEqual(store.lesson_cache("key"), '{"cached":true}')
            store.save_lesson_evidence(pid, "intro", "one", "{}")
            store.save_lesson_evidence(pid, "intro", "two", '{"evidence":2}')
            self.assertEqual(store.lesson_evidence(pid, "intro", "two"), '{"evidence":2}')
            session = store.create_session(pid)
            turn = store.append_chat_turn(pid, session["id"], "第一问", "第一答", "intro", [])
            self.assertEqual(turn["assistant_message"]["text"], "第一答")
            self.assertEqual([message["role"] for message in store.get_session(pid, session["id"])["messages"]],
                             ["user", "assistant"])
            self.assertEqual(store.rename_session(pid, session["id"], "复习")["title"], "复习")
            self.assertEqual(store.list_sessions(pid)[0]["message_count"], 2)
            correct = {"correct": True}
            wrong = {"correct": False, "hint": "  先看根  ", "review_page": "rule"}
            fallback = {"correct": False, "hint": "", "explanation": "下标错误", "review_page": None}
            store.save_lesson_attempt(pid, "intro", 0, [wrong, correct, fallback], revision=1, learner_id="student")
            store.save_lesson_attempt(pid, "intro", 0, [correct], revision=2, learner_id="student")
            with store.connection() as db:
                for raw in (json.dumps([wrong]), "{invalid"):
                    db.execute("INSERT INTO lesson_attempts (project_id,node_id,set_index,result) VALUES (?,?,?,?)",
                               (pid, "intro", 0, raw))
            results.append((store.class_analytics(pid), store.wrong_answer_counts(pid),
                            store.recent_wrong_answers(pid, "intro", learner_id="student"),
                            store.lesson_attempt(pid, "intro", 0, revision=1, learner_id="student"),
                            store.latest_lesson_attempt(pid, "intro", 2, learner_id="student")))
            self.assertTrue(store.progress(pid, "student")["intro"]["mastered"])
            self.assertFalse(store.progress(pid))
            self.assertTrue(store.delete_project(pid))
            self.assertIsNone(store.pdf_upload("input"))
        self.assertEqual(results[0], results[1])
        self.assertEqual(results[1][0][2], {"intro": 3})
        sent = "\n".join(statements)
        for fragment in ("BYTEA", "BIGSERIAL", "DOUBLE PRECISION", "pg_advisory_xact_lock", "ON CONFLICT",
                         "GREATEST(", "%(project)s", "kt_order DESC"):
            self.assertIn(fragment, sent)
        self.assertNotIn("PRAGMA", sent)
        self.assertNotIn("json_extract", sent)
        self.assertFalse(pg.path.exists())

    def test_missing_psycopg_dependency_has_install_hint(self):
        with patch.dict(sys.modules, {"psycopg": None}):
            with self.assertRaisesRegex(RuntimeError, "pip install -r backend/requirements.txt"):
                Store(self.root / "unused.sqlite3", DSN).initialize()

    def test_local_storage_content_prefix_and_traversal(self):
        storage = LocalAssetStorage(self.root / "assets")
        self.assertIsNone(storage.get_bytes("p/m/3.png"))
        storage.put_bytes("p/m/3.png", b"png")
        storage.put_bytes("p-sibling/m/3.png", b"keep")
        self.assertTrue(storage.exists("p/m/3.png"))
        self.assertEqual(storage.get_bytes("p/m/3.png"), b"png")
        for key in ("../private", "p/../../private", "/private", "p\\private", "C:private", "p/.. /x"):
            with self.subTest(key=key):
                with self.assertRaises(ValueError):
                    storage.get_bytes(key)
        with self.assertRaises(ValueError):
            storage.delete_prefix("/")
        storage.delete_prefix("p/")
        self.assertFalse(storage.exists("p/m/3.png"))
        self.assertEqual(storage.get_bytes("p-sibling/m/3.png"), b"keep")

    def test_obs_signs_and_routes_all_verbs_with_paginated_prefix(self):
        requests = []
        keys = iter(["knowterra/p/m/1.png", "knowterra/p/m/2.png"])
        encoded = b"/knowterra/p/m/%E5%9B%BE%20%2B.png"

        def serve(request):
            requests.append(request)
            self.assertEqual(request.url.host, "knowterra-test.obs.cn-north-4.myhuaweicloud.com")
            authorization = request.headers["authorization"]
            self.assertRegex(authorization,
                r"^AWS4-HMAC-SHA256 Credential=mock-access/\d{8}/cn-north-4/s3/aws4_request,"
                r"SignedHeaders=(content-type;)?host;x-amz-content-sha256;x-amz-date,Signature=[0-9a-f]{64}$")
            self.assertEqual(request.headers["x-amz-content-sha256"], "UNSIGNED-PAYLOAD")
            if request.url.path == "/":
                self.assertEqual(request.url.params["prefix"], "knowterra/p/")
                key = next(keys)
                if "marker" in request.url.params:
                    self.assertEqual(request.url.params["marker"], "knowterra/p/m/1.png")
                more = "true" if key.endswith("1.png") else "false"
                return httpx.Response(200, text=f'<ListBucketResult xmlns="urn:obs"><IsTruncated>{more}</IsTruncated>'
                                      f'<Contents><Key>{key}</Key></Contents></ListBucketResult>')
            if request.method == "PUT":
                self.assertEqual(request.url.raw_path, encoded)
                self.assertEqual(request.headers["content-type"], "image/png")
                self.assertEqual(request.content, b"PNG")
            if request.url.path.endswith("/missing"):
                return httpx.Response(404)
            return httpx.Response(200, content=b"PNG")

        storage = ObsAssetStorage(OBS_ENV["KNOWTERRA_OBS_ENDPOINT"], OBS_ENV["KNOWTERRA_OBS_BUCKET"],
                                  "mock-access", "mock-obs-secret", transport=httpx.MockTransport(serve))
        storage.put_bytes("p/m/图 +.png", b"PNG", "image/png")
        self.assertEqual(storage.get_bytes("p/m/图 +.png"), b"PNG")
        self.assertTrue(storage.exists("p/m/图 +.png"))
        self.assertIsNone(storage.get_bytes("missing"))
        self.assertFalse(storage.exists("missing"))
        storage.delete_prefix("p/")
        self.assertEqual([req.method for req in requests], ["PUT", "GET", "HEAD", "GET", "HEAD",
                                                            "GET", "DELETE", "GET", "DELETE"])

    def test_obs_delete_rejects_out_of_scope_keys_and_hides_upstream_body(self):
        def serve(request):
            self.assertEqual(request.method, "GET")
            if request.url.path == "/":
                return httpx.Response(200, text="<ListBucketResult><Contents><Key>other/private</Key></Contents></ListBucketResult>")
            return httpx.Response(403, text="credentials in upstream diagnostic")
        storage = ObsAssetStorage(OBS_ENV["KNOWTERRA_OBS_ENDPOINT"], "bucket", "access", "secret",
                                  transport=httpx.MockTransport(serve))
        with self.assertRaisesRegex(AssetStorageError, "outside the requested prefix"):
            storage.delete_prefix("p")
        with self.assertRaisesRegex(AssetStorageError, "^OBS GET returned HTTP 403$"):
            storage.get_bytes("p/m/1.png")

    def test_obs_rejects_dot_segments_from_listing_before_delete(self):
        def serve(request):
            self.assertEqual(request.method, "GET")
            return httpx.Response(200, text="<ListBucketResult><Contents>"
                "<Key>knowterra/p/../../other/image.png</Key></Contents></ListBucketResult>")
        storage = ObsAssetStorage(OBS_ENV["KNOWTERRA_OBS_ENDPOINT"], "bucket", "access", "secret",
                                  transport=httpx.MockTransport(serve))
        with self.assertRaisesRegex(AssetStorageError, "invalid object key"):
            storage.delete_prefix("p")

    def test_cloud_vision_renders_missing_pages_and_publishes_only_successes(self):
        requests = []

        def serve(request):
            requests.append((request.method, request.url.path, request.content))
            return httpx.Response(404 if request.method == "GET" else 200)

        def render(destination, pdf, missing):
            self.assertEqual(pdf, b"pdf-bytes")
            self.assertEqual(missing, {1, 2})
            destination.mkdir(parents=True, exist_ok=True)
            (destination / "1.png").write_bytes(b"rendered")
            return {2}

        remote = ObsAssetStorage(OBS_ENV["KNOWTERRA_OBS_ENDPOINT"], "bucket", "access", "secret",
                                 transport=httpx.MockTransport(serve))
        with patch("backend.knowterra.course_images.render_missing_pdf_images", side_effect=render):
            with lesson_image_workspace(remote, self.root / "app.db", "p", {"m": {1, 2}}, lambda _: b"pdf-bytes") as (workspace, missing):
                self.assertEqual(missing, {"m": ({2}, True)})
                self.assertEqual((workspace.parent / "course-assets/p/m/1.png").read_bytes(), b"rendered")
        self.assertEqual([request for request in requests if request[0] == "PUT"],
                         [("PUT", "/knowterra/p/m/1.png", b"rendered")])

    def test_default_and_cloud_status_return_only_backend_names(self):
        settings = Settings(database=self.root / "app.sqlite3")
        with TestClient(create_app(settings)) as client:
            data = client.get("/api/status").json()
            self.assertEqual((data["database_backend"], data["asset_storage_backend"]), ("sqlite", "local"))
        self.mock_driver()
        with patch.dict(os.environ, {**OBS_ENV, "KNOWTERRA_DATABASE_URL": DSN}):
            with TestClient(create_app(settings)) as client:
                result = client.get("/api/status")
                data = result.json()
                self.assertEqual((data["database_backend"], data["asset_storage_backend"]), ("postgresql", "obs"))
                for secret in (*OBS_ENV.values(), "db-not-for-status", "database_url", "access_key", "secret_key"):
                    self.assertNotIn(secret, result.text)

    def test_obs_page_routes_and_vision_workspace_without_shared_disk(self):
        def serve(request):
            if request.url.path.endswith("/1.png"):
                return httpx.Response(200, content=b"remote-image")
            return httpx.Response(404)
        remote = ObsAssetStorage(OBS_ENV["KNOWTERRA_OBS_ENDPOINT"], "bucket", "access", "secret",
                                 transport=httpx.MockTransport(serve))
        database = self.root / "app.sqlite3"
        store = Store(database)
        store.initialize()
        from backend.knowterra.example import example_project
        material = MaterialRecord("slides", "demo.pdf", "pdf", [
            SourcePage(number=1, text="现有图"), SourcePage(number=2, text="未导入图"),
        ])
        pid = store.create_project(example_project(), [material])
        with lesson_image_workspace(remote, database, pid, {"slides": {1, 2}}, lambda _: None) as (temporary, missing):
            staged = temporary.parent / "course-assets" / pid / "slides" / "1.png"
            self.assertEqual(staged.read_bytes(), b"remote-image")
            self.assertEqual(missing, {"slides": ({2}, False)})
        self.assertFalse(staged.exists())
        self.assertFalse((database.parent / "course-assets").exists())
        with patch("backend.knowterra.main.create_asset_storage", return_value=remote):
            with TestClient(create_app(Settings(database=database))) as client:
                url = f"/api/projects/{pid}/materials/slides/pages"
                self.assertEqual(client.get(url + "/1").json()["image_url"], url + "/1/image")
                image = client.get(url + "/1/image")
                self.assertEqual((image.headers["content-type"], image.content), ("image/png", b"remote-image"))
                self.assertEqual(client.get(url + "/2/image").status_code, 404)

    def test_partial_obs_environment_fails_instead_of_silently_writing_locally(self):
        with patch.dict(os.environ, {"KNOWTERRA_OBS_ENDPOINT": OBS_ENV["KNOWTERRA_OBS_ENDPOINT"]}):
            with self.assertRaisesRegex(ValueError, "Set all KNOWTERRA_OBS"):
                create_asset_storage(self.root)
