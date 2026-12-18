"""Classroom-mode integration tests. No access to real class or model data."""
from hashlib import sha256
import json
import os
from pathlib import Path
import secrets
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from knowterra.classroom import hash_password
from knowterra.main import Settings, create_app
from knowterra.store import Store
from knowterra.traversal_course import TRAVERSAL_ID, traversal_project
from knowterra.tree_course import TREE_ID


_PROJECT = f"/api/projects/{TRAVERSAL_ID}"
_NODE = _PROJECT + "/nodes/traversal-pre"
_OTHER = f"/api/projects/{TREE_ID}"


class ClassroomTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.password = secrets.token_urlsafe(18)
        cls.encoded = hash_password(cls.password)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.roster = root / "users.json"
        self.users = [
            {"username": name, "learner_id": "id-" + name, "role": role,
             "projects": projects, "password_hash": self.encoded}
            for name, role, projects in [
                ("alice", "student", [TRAVERSAL_ID]),
                ("bob", "student", [TRAVERSAL_ID, TREE_ID]),
                ("teacher", "teacher", [TRAVERSAL_ID]),
                ("owner", "owner", [TRAVERSAL_ID]),
                ("admin", "admin", []),
            ]
        ]
        self.write_roster()
        self.settings = Settings(database=root / "test.sqlite", url="https://model.invalid")
        env = patch.dict(os.environ, {"KNOWTERRA_DATABASE_URL": "", "KNOWTERRA_CLASSROOM_FILE": str(self.roster)})
        env.start()
        self.addCleanup(env.stop)

    def write_roster(self):
        self.roster.write_text(json.dumps({"users": self.users}), encoding="utf-8")

    def client(self, url="https://testserver"):
        return self.enterContext(TestClient(create_app(self.settings), base_url=url))

    def login(self, client, username):
        response = client.post("/api/identity/login", json={"username": username, "password": self.password})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["learner_id"], "id-" + username)
        self.assertNotIn(self.encoded, response.text)
        return response

    def test_local_history_preserved_and_no_session_schema_in_local_mode(self):
        with patch.dict(os.environ, {"KNOWTERRA_CLASSROOM_FILE": ""}):
            local = self.client()
            self.assertEqual(local.get("/api/identity").json(),
                             {"mode": "local", "authenticated": True, "role": None, "learner_id": "default"})
            store = Store(self.settings.database)
            store.update_progress(TRAVERSAL_ID, "traversal-pre", "mark")
            original = local.get(_PROJECT).json()["progress"]
            self.assertTrue(original["traversal-pre"]["explored"])
            with store.connection() as db:
                self.assertIsNone(db.execute(
                    "SELECT name FROM sqlite_master WHERE name LIKE 'classroom_%'"
                ).fetchone())
        classroom = self.client()
        self.login(classroom, "alice")
        self.assertEqual(classroom.get("/api/projects").json()[0]["explored_count"], 0)
        self.assertNotIn("traversal-pre", classroom.get(_PROJECT).json()["progress"])
        self.assertEqual(classroom.get(_PROJECT + "?learner_id=default").status_code, 403)
        self.assertEqual(local.get(_PROJECT).json()["progress"], original)

    def test_missing_malformed_or_duplicate_roster_cannot_enable_implicit_access(self):
        self.roster.unlink()
        with self.assertRaises(RuntimeError):
            create_app(self.settings)
        for overrides in ({"learner_id": "default"}, {"learner_id": "demo-stu-01"},
                          {"learner_id": "id-bob"}, {"username": "teacher"},
                          {"password_hash": self.password}, {"role": "superadmin"}):
            with self.subTest(fields=list(overrides)):
                original = self.users[0]
                self.users[0] = {**original, **overrides}
                self.write_roster()
                with self.assertRaises(RuntimeError) as err:
                    create_app(self.settings)
                self.assertNotIn(self.password, str(err.exception))
                self.users[0] = original

    def test_anonymous_probes_invalid_login_tls_and_same_origin(self):
        client = self.client()
        self.assertEqual(client.get("/api/status").json(), {"status": "ok"})
        self.assertFalse(client.get("/api/identity").json()["authenticated"])
        self.assertEqual(client.get("/api/projects").status_code, 401)
        self.assertEqual(client.get(_PROJECT + "/analytics").status_code, 401)
        login = "/api/identity/login"
        body = {"username": "alice", "password": self.password}
        self.assertEqual(client.post(login, json={**body, "password": "wrong"}).status_code, 401)
        self.assertEqual(client.post(login, json=body, headers={"Origin": "https://elsewhere"}).status_code, 403)
        insecure = self.client("http://testserver")
        self.assertEqual(insecure.post(login, json=body).status_code, 403)
        cookie = self.login(client, "alice").headers["set-cookie"].lower()
        for attribute in ("httponly", "secure", "samesite=strict"):
            self.assertIn(attribute, cookie)
        self.assertIn("no-store", client.get(_PROJECT).headers["cache-control"])
        self.assertEqual(client.post("/api/identity/logout", headers={"Sec-Fetch-Site": "cross-site"}).status_code, 403)
        self.assertEqual(client.post(_NODE + "/lesson-job", headers={"Origin": "https://testserver"}).status_code, 202)

    def test_shared_sessions_revocation_expiry_and_roster_revision(self):
        first, second = self.client(), self.client()
        self.login(first, "alice")
        token = first.cookies["knowterra_session"]
        second.cookies.update(first.cookies)
        self.assertEqual(second.get(_PROJECT).status_code, 200)
        store = Store(self.settings.database)
        with store.connection() as db:
            self.assertEqual(db.execute("SELECT digest FROM classroom_sessions").fetchone()["digest"],
                             sha256(token.encode()).hexdigest())
        self.assertEqual(first.post("/api/identity/logout").status_code, 200)
        self.assertEqual(second.get(_PROJECT).status_code, 401)
        self.login(first, "alice")
        self.users[0]["projects"] = []
        self.write_roster()
        revised = self.client()
        revised.cookies.update(first.cookies)
        self.assertEqual(revised.get(_PROJECT).status_code, 401)
        with store.connection() as db:
            db.execute("UPDATE classroom_sessions SET expires = 1")
        self.assertEqual(first.get(_PROJECT).status_code, 401)

    def test_login_limits_shared_by_replicas_preserve_other_students_and_expire(self):
        first, second = self.client(), self.client()
        path = "/api/identity/login"
        body = {"username": "alice", "password": "incorrect"}
        # A rejected reservation must not run the password hash again.
        with patch("knowterra.classroom.pbkdf2_hmac", return_value=bytes(32)) as derive:
            for client in [first, second, first, second, first]:
                self.assertEqual(client.post(path, json=body).status_code, 401)
            blocked = second.post(path, json=body)
            self.assertEqual(blocked.status_code, 429)
            self.assertEqual(blocked.headers["retry-after"], "60")
            self.assertEqual(derive.call_count, 5)
        self.login(second, "bob")
        self.assertEqual(second.get(_PROJECT).status_code, 200)
        with Store(self.settings.database).connection() as db:
            counters = [row["attempts"] for row in db.execute("SELECT attempts FROM classroom_login_windows")]
            self.assertCountEqual(counters, [5, 5, 0])  # Successful login doesn't cost any quota.
            db.execute("UPDATE classroom_login_windows SET expires = 1")
        self.login(first, "alice")

    def test_login_source_limit_covers_different_or_unknown_accounts(self):
        browser = self.client()
        with patch("knowterra.classroom._SOURCE_LIMIT", 2), patch(
            "knowterra.classroom.pbkdf2_hmac", return_value=bytes(32)
        ) as derive:
            for name, status in (("alice", 401), ("unknown", 401), ("bob", 429)):
                res = browser.post("/api/identity/login", json={"username": name, "password": "wrong"})
                self.assertEqual(res.status_code, status)
            self.assertEqual(derive.call_count, 2)

    def test_same_browser_account_switch_revokes_previous_session_and_stale_tab(self):
        browser, old = self.client(), self.client()
        self.login(browser, "alice")
        old.cookies.update(browser.cookies)
        self.login(browser, "bob")
        self.assertEqual(old.get(_PROJECT).status_code, 401)
        self.assertEqual(browser.get("/api/identity").json()["learner_id"], "id-bob")
        stale = browser.post(_NODE + "/progress", json={"action": "open"},
                             headers={"X-Knowterra-Account": "id-alice"})
        self.assertEqual(stale.status_code, 409)
        self.assertNotIn("traversal-pre", browser.get(_PROJECT).json()["progress"])

    def test_two_students_progress_drafts_submissions_chat_and_roster_membership(self):
        alice, bob = self.client(), self.client()
        self.login(alice, "alice")
        self.login(bob, "bob")
        self.assertEqual([row["id"] for row in alice.get("/api/projects").json()], [TRAVERSAL_ID])
        self.assertEqual({row["id"] for row in bob.get("/api/projects").json()}, {TREE_ID, TRAVERSAL_ID})
        self.assertEqual(alice.get(_OTHER).status_code, 403)
        self.assertEqual(alice.get(_OTHER + "/materials/anything/pages/1/image").status_code, 403)
        self.assertEqual(bob.get(_OTHER).status_code, 200)
        session = alice.post(_PROJECT + "/sessions", json={"title": "私有会话"}).json()
        self.assertEqual(bob.get(_PROJECT + "/sessions").json(), [])
        self.assertEqual(bob.get(_PROJECT + "/sessions/" + session["id"]).status_code, 404)
        self.assertEqual(bob.get(_PROJECT + "?learner_id=id-alice&learner_id=id-bob").status_code, 403)
        self.assertEqual(bob.get(_PROJECT, headers={"X-Learner-Id": "id-alice"}).status_code, 403)
        stale_tab = bob.post(_NODE + "/progress", json={"action": "open"}, headers={"X-Knowterra-Account": "id-alice"})
        self.assertEqual(stale_tab.status_code, 409)
        self.assertEqual(stale_tab.json()["code"], "account_changed")
        self.assertEqual(alice.post(_NODE + "/progress", json={"action": "open"}).status_code, 200)
        practice = _NODE + "/practice/0"
        group = alice.get(practice).json()
        self.assertNotEqual(group["draft_key"], bob.get(practice).json()["draft_key"])
        questions = traversal_project()._nodes_by_id()["traversal-pre"].lesson.practice[0]
        submission = {"submission_id": "one", "options": [q.answer_index for q in questions],
                      "draft_key": group["draft_key"]}
        self.assertEqual(alice.post(practice, json=submission).status_code, 200)
        self.assertEqual(bob.post(practice, json=submission).status_code, 409)
        self.assertEqual(alice.get(_PROJECT).json()["progress"]["traversal-pre"]["attempts"], 1)
        self.assertNotIn("traversal-pre", bob.get(_PROJECT).json()["progress"])
        for client, expected in ((alice, 1), (bob, 0)):
            listing = next(row for row in client.get("/api/projects").json() if row["id"] == TRAVERSAL_ID)
            detail = client.get(_PROJECT).json()["progress"]
            self.assertEqual(listing["explored_count"], expected)
            self.assertEqual(sum(record["explored"] for record in detail.values()), expected)
        history = _NODE + "/submission-history"
        self.assertEqual(len(alice.get(history).json()["submissions"]), 1)
        self.assertEqual(bob.get(history).json()["submissions"], [])
        self.assertIsNone(bob.get(practice).json()["result"])
        submission.update(draft_key=bob.get(practice).json()["draft_key"])
        submission["options"][0] = (questions[0].answer_index + 1) % len(questions[0].options)
        self.assertEqual(bob.post(practice, json=submission).status_code, 200)
        for client, mistakes in ((alice, 0), (bob, 1)):
            node = next(n for r in client.get(_PROJECT).json()["regions"] for n in r["nodes"]
                        if n["id"] == "traversal-pre")
            self.assertEqual(node["weak_count"], mistakes)
        teacher = self.client()
        self.login(teacher, "teacher")
        self.assertEqual(teacher.get(_PROJECT + "/analytics").json()["learner_count"], 2)

    def test_generation_available_and_administration_restricted(self):
        client = self.client("http://127.0.0.1")
        self.login(client, "alice")
        for suffix in ("/lesson-prefetch", "/chapters/recursive/orchestrate",
                       "/nodes/traversal-pre/lesson-job", "/nodes/traversal-pre/practice-job?background=true"):
            self.assertEqual(client.post(_PROJECT + suffix).status_code, 202, suffix)
            self.assertEqual(client.get(_PROJECT + suffix).status_code, 200, suffix)
            self.assertEqual(client.post(_OTHER + suffix).status_code, 403, suffix)
        for method, path in (
            ("GET", _PROJECT + "/analytics"), ("GET", _NODE + "/lesson/versions"),
            ("POST", _NODE + "/lesson/versions/1/rollback"), ("GET", _NODE + "/lesson-quality"),
            ("POST", _NODE + "/lesson/publish"), ("POST", _NODE + "/lesson/pages/return/regenerate"),
            ("GET", _PROJECT + "/knowledge-audit"), ("DELETE", _PROJECT), ("POST", "/api/projects"),
            ("POST", "/api/projects/stream"), ("POST", "/api/model"),
        ):
            self.assertEqual(client.request(method, path).status_code, 403, path)
        self.login(client, "teacher")
        self.assertEqual(client.get(_PROJECT + "/analytics").status_code, 200)
        self.assertEqual(client.get(_NODE + "/lesson/versions").status_code, 200)
        self.assertEqual(client.get(_OTHER + "/analytics").status_code, 403)
        self.assertEqual(client.delete(_PROJECT).status_code, 403)
        self.assertEqual(client.post("/api/model", json={"model": "demo"}).status_code, 403)
        self.login(client, "owner")
        self.assertEqual(client.delete(_OTHER).status_code, 403)
        self.assertEqual(client.delete(_PROJECT).status_code, 422)  # authorized but built-in courses are protected
        self.assertEqual(client.post("/api/model", json={"model": "demo"}).status_code, 403)
        self.login(client, "admin")
        self.assertEqual(client.delete(_PROJECT).status_code, 403)
        self.assertEqual(client.get(_PROJECT + "/future-private-route").status_code, 403)
        self.assertEqual(client.post("/api/model", json={"model": "demo"}).status_code, 200)
        with Store(self.settings.database).connection() as db:
            audit = [dict(row) for row in db.execute("SELECT * FROM classroom_model_audit")]
            self.assertEqual(len(audit), 1)
            self.assertEqual(audit[0]["actor"], "id-admin")
            self.assertEqual(audit[0]["selected_digest"], sha256(b"demo").hexdigest())
            self.assertNotIn("demo", str(audit))
