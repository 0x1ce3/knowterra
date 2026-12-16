"""Opt-in classroom accounts. Local projects retain their existing implicit learner.

All replicas use the same private KNOWTERRA_CLASSROOM_FILE and database. Only
opaque random session tokens reach the browser. A roster change invalidates
that user's sessions once the configuration is reloaded on each replica.
"""
from __future__ import annotations

from contextvars import ContextVar
from hashlib import pbkdf2_hmac, sha256
import hmac
import os
from pathlib import Path
import secrets
import threading
import time
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette._utils import get_route_path
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import MutableHeaders
from starlette.requests import HTTPConnection
from starlette.responses import JSONResponse
from starlette.routing import Match

from .store import Store


_COOKIE = "knowterra_session"
_LIFETIME = 8 * 3600
_ROUNDS = 600_000
_LOGIN_WINDOW = 60
_ACCOUNT_LIMIT = 5
_SOURCE_LIMIT = 90  # Allow a whole class behind a shared campus gateway.
_Id = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")]


def hash_password(password: str) -> str:
    """Provision a roster entry offline. Never store plaintext in the roster."""
    if not 10 <= len(password) <= 256:
        raise ValueError("密码长度需在 10 到 256 字符之间。")
    salt = secrets.token_bytes(16)
    key = pbkdf2_hmac("sha256", password.encode(), salt, _ROUNDS)
    return f"pbkdf2_sha256${_ROUNDS}${salt.hex()}${key.hex()}"


class Identity(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    username: str = Field(pattern=r"^\S{1,64}$")
    learner_id: _Id
    role: Literal["admin", "owner", "teacher", "student"]
    projects: tuple[_Id, ...]
    password_hash: str = Field(pattern=rf"^pbkdf2_sha256\${_ROUNDS}\$[0-9a-f]{{32}}\$[0-9a-f]{{64}}$", repr=False)

    def can_access(self, project_id: str) -> bool:
        return self.role == "admin" or project_id in self.projects

    def revision(self) -> str:
        return _digest(self.model_dump_json())


class Roster(BaseModel):
    model_config = ConfigDict(extra="forbid")
    users: list[Identity] = Field(min_length=1)

    @model_validator(mode="after")
    def unique_ids(self) -> Roster:
        if len({user.username for user in self.users}) != len(self.users):
            raise ValueError("登录名不可重复。")
        ids = {user.learner_id for user in self.users}
        if len(ids) != len(self.users) or any(i == "default" or i.startswith("demo-stu-") for i in ids):
            raise ValueError("学习者标识重复，或占用了本地和演示专用的标识。")
        return self


_active: ContextVar[Identity | None] = ContextVar("classroom_identity", default=None)


def current_identity() -> Identity | None:
    return _active.get()


def _digest(value: str) -> str:
    return sha256(value.encode()).hexdigest()


class _Sessions:
    def __init__(self, store: Store, roster: Roster):
        self.store = store
        self.users = {user.username: user for user in roster.users}
        self.lock = threading.Lock()
        self.ready = False

    def _initialize(self):
        # Called after Store.initialize(), never in local mode.
        with self.lock:
            if self.ready:
                return
            with self.store.connection() as db:
                if self.store.backend == "postgresql":
                    db.execute("SELECT pg_advisory_xact_lock(824078239)")
                db.execute("""CREATE TABLE IF NOT EXISTS classroom_sessions (
                    digest TEXT PRIMARY KEY, username TEXT NOT NULL,
                    revision TEXT NOT NULL, expires BIGINT NOT NULL)""")
                db.execute("""CREATE TABLE IF NOT EXISTS classroom_login_windows (
                    digest TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires BIGINT NOT NULL)""")
                db.execute("""CREATE TABLE IF NOT EXISTS classroom_model_audit (
                    actor TEXT NOT NULL, previous_digest TEXT NOT NULL, selected_digest TEXT NOT NULL,
                    changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
            self.ready = True

    def resolve(self, token: str) -> Identity | None:
        self._initialize()
        with self.store.connection() as db:
            row = db.execute("""SELECT username, revision FROM classroom_sessions
                                WHERE digest = ? AND expires > ?""", (_digest(token), int(time.time()))).fetchone()
        user = self.users.get(row["username"]) if row else None
        return user if user and user.revision() == row["revision"] else None

    def _reserve_login(self, source: str, username: str) -> list[tuple[str, int]]:
        # Reserve before the expensive password check, across all app replicas.
        # A successful login releases only its own reservation in the same window.
        self._initialize()
        now = int(time.time())
        reserved = []
        with self.store.connection() as db:
            db.execute("DELETE FROM classroom_login_windows WHERE expires <= ?", (now,))
            for key, limit in ((source, _SOURCE_LIMIT), (source + "\0" + username, _ACCOUNT_LIMIT)):
                digest = _digest(key)
                slot = db.execute("""INSERT INTO classroom_login_windows (digest, attempts, expires)
                    VALUES (?, 1, ?) ON CONFLICT (digest) DO UPDATE
                    SET attempts = classroom_login_windows.attempts + 1
                    WHERE classroom_login_windows.attempts < ? RETURNING expires""",
                    (digest, now + _LOGIN_WINDOW, limit)).fetchone()
                if not slot:
                    raise HTTPException(429, "登录尝试过多，请稍后重试。", headers={"Retry-After": str(_LOGIN_WINDOW)})
                reserved.append((digest, slot["expires"]))
        return reserved

    def login(self, username: str, password: str, previous: str, source: str) -> tuple[Identity, str]:
        reserved = self._reserve_login(source, username)
        user = self.users.get(username)
        # Equal work for unknown logins. The roster always contains at least one user.
        encoded = (user or next(iter(self.users.values()))).password_hash
        _, _, salt, expected = encoded.split("$")
        result = pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), _ROUNDS)
        if not hmac.compare_digest(result.hex(), expected) or not user:
            raise HTTPException(401, "登录名或密码有误。")
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with self.store.connection() as db:
            db.executemany("""UPDATE classroom_login_windows SET attempts = attempts - 1
                              WHERE digest = ? AND expires = ? AND attempts > 0""", reserved)
            db.execute("DELETE FROM classroom_sessions WHERE digest = ? OR expires <= ?", (_digest(previous), now))
            db.execute("""INSERT INTO classroom_sessions (digest, username, revision, expires)
                          VALUES (?, ?, ?, ?)""", (_digest(token), user.username, user.revision(), now + _LIFETIME))
        return user, token

    def logout(self, token: str):
        with self.store.connection() as db:
            db.execute("DELETE FROM classroom_sessions WHERE digest = ?", (_digest(token),))


def audit_model_change(store: Store, previous: str, selected: str) -> None:
    user = current_identity()
    if user is None:
        return
    if user.role != "admin":
        raise HTTPException(403, "仅管理员可修改模型。")
    with store.connection() as db:
        db.execute("""INSERT INTO classroom_model_audit (actor, previous_digest, selected_digest)
                      VALUES (?, ?, ?)""", (user.learner_id, _digest(previous), _digest(selected)))


# Match the actual FastAPI route template and method. Future endpoints, even
# within an authorized project, default to deny.
_LEARNING = {
    "GET": {
        "", "/lesson-prefetch", "/chapters/{chapter_id}/orchestrate",
        "/materials/{material_id}", "/materials/{material_id}/pages/{number}",
        "/materials/{material_id}/pages/{number}/image",
        "/nodes/{node_id}/lesson-job", "/nodes/{node_id}/practice-job", "/nodes/{node_id}/lesson-review",
        "/nodes/{node_id}/practice/{set_index}", "/nodes/{node_id}/submission-history",
        "/sessions", "/sessions/{session_id}",
    },
    "POST": {
        "/lesson-prefetch", "/chapters/{chapter_id}/orchestrate",
        "/nodes/{node_id}/lesson", "/nodes/{node_id}/lesson-job", "/nodes/{node_id}/practice-job",
        "/nodes/{node_id}/practice/{set_index}", "/nodes/{node_id}/progress",
        "/sessions", "/sessions/{session_id}/messages",
    },
    "PATCH": {"/sessions/{session_id}"},
    "DELETE": {"/sessions/{session_id}"},
}
_TEACHING = {
    "GET": {"/analytics", "/knowledge-audit", "/nodes/{node_id}/lesson-quality", "/nodes/{node_id}/lesson/versions"},
    "POST": {
        "/nodes/{node_id}/lesson/publish", "/nodes/{node_id}/lesson/pages/{page_id}/regenerate",
        "/nodes/{node_id}/lesson/versions/{version}/rollback",
    },
}
_PROJECT = "/api/projects/{project_id}"


def _allowed(scope, user: Identity) -> bool:
    method = scope["method"]
    for route in scope["app"].router.routes:
        match, child = route.matches(scope)
        if match != Match.FULL:
            continue
        if not isinstance(route, APIRoute):
            return False
        if not route.path.startswith(_PROJECT):
            if method == "GET" and route.path in {"/api/status", "/api/projects"}:
                return True
            if method == "POST" and route.path == "/api/identity/logout":
                return True
            return (user.role == "admin" and method == "POST"
                    and route.path in {"/api/model", "/api/projects", "/api/projects/stream"})
        if not user.can_access(child["path_params"]["project_id"]):
            return False
        suffix = route.path[len(_PROJECT):]
        if method == "DELETE" and not suffix:
            return user.role == "owner"
        return (suffix in _LEARNING.get(method, ())
                or user.role != "student" and suffix in _TEACHING.get(method, ()))
    return False


class _ClassroomGuard:
    """Authorize before parsing uploads. Do not buffer streaming responses."""

    def __init__(self, app, sessions: _Sessions):
        self.app = app
        self.sessions = sessions

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not (path := get_route_path(scope)).startswith("/api/"):
            return await self.app(scope, receive, send)
        request = HTTPConnection(scope)

        async def private_send(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["cache-control"] = "private, no-store"
            await send(message)

        def reject(status, detail, **extra):
            return JSONResponse({"detail": detail, **extra}, status)(scope, receive, private_send)

        endpoint = (scope["method"], path)
        if endpoint == ("GET", "/api/status") and not request.cookies.get(_COOKIE):
            return await JSONResponse({"status": "ok"})(scope, receive, private_send)
        if request.url.scheme != "https" and request.url.hostname not in ("127.0.0.1", "::1", "localhost"):
            return await reject(403, "班级模式需要 HTTPS。")
        if scope["method"] != "GET":
            origin = f"{request.url.scheme}://{request.url.netloc}"
            if (request.headers.get("origin", origin) != origin
                    or request.headers.get("sec-fetch-site", "same-origin") not in ("same-origin", "none")):
                return await reject(403, "仅允许同源操作。")
        token = request.cookies.get(_COOKIE)
        user = await run_in_threadpool(self.sessions.resolve, token) if token else None
        if endpoint not in {("GET", "/api/identity"), ("POST", "/api/identity/login")}:
            if not user:
                return await reject(401, "请重新登录。")
            if any(tag != user.learner_id for tag in request.headers.getlist("x-knowterra-account")):
                return await reject(409, "浏览器中的学习者已切换，请刷新后重新操作。", code="account_changed")
            claimed = request.headers.getlist("x-learner-id") + request.query_params.getlist("learner_id")
            if any(value != user.learner_id for value in claimed) or not _allowed(scope, user):
                return await reject(403, "没有此操作的权限。")
        context = _active.set(user)
        try:
            await self.app(scope, receive, private_send)
        finally:
            _active.reset(context)


def _payload(user: Identity | None):
    return {"mode": "classroom", "authenticated": user is not None,
            "role": user.role if user else None, "learner_id": user.learner_id if user else None}


def class_members(app: FastAPI, project_id: str) -> set[str] | None:
    roster = getattr(app.state, "classroom_roster", None)
    if roster is None:
        return None
    return {u.learner_id for u in roster.users if u.role == "student" and u.can_access(project_id)}


def install_classroom(app: FastAPI, store: Store) -> None:
    filename = os.environ.get("KNOWTERRA_CLASSROOM_FILE")
    if not filename:
        @app.get("/api/identity")
        def local_identity(response: Response):
            response.headers["Cache-Control"] = "no-store"
            return {"mode": "local", "authenticated": True, "role": None, "learner_id": "default"}
        return
    try:
        roster = Roster.model_validate_json(Path(filename).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        raise RuntimeError("KNOWTERRA_CLASSROOM_FILE 无法读取或配置无效，已停止启动。") from None
    app.state.classroom_roster = roster
    sessions = _Sessions(store, roster)
    app.add_middleware(_ClassroomGuard, sessions=sessions)

    @app.get("/api/identity")
    def identity():
        return _payload(current_identity())

    @app.post("/api/identity/login")
    async def login(request: Request, response: Response):
        # Parse credentials without echoing invalid values in validation errors.
        if request.headers.get("content-type", "").split(";")[0] != "application/json":
            raise HTTPException(415, "登录请求需要 JSON。")
        try:
            data = await request.json()
        except ValueError:
            raise HTTPException(400, "登录请求无效。") from None
        if (not isinstance(data, dict) or not isinstance(data.get("username"), str)
                or not isinstance(data.get("password"), str) or len(data["password"]) > 256
                or len(data["username"]) > 64):
            raise HTTPException(400, "登录请求无效。")
        try:
            data["username"].encode()
            data["password"].encode()
        except UnicodeEncodeError:
            raise HTTPException(400, "登录请求无效。") from None
        user, token = await run_in_threadpool(
            sessions.login, data["username"], data["password"], request.cookies.get(_COOKIE, ""),
            request.client.host if request.client else "unknown",
        )
        response.set_cookie(_COOKIE, token, max_age=_LIFETIME, secure=request.url.scheme == "https",
                            httponly=True, samesite="strict")
        return _payload(user)

    @app.post("/api/identity/logout")
    def logout(request: Request, response: Response):
        sessions.logout(request.cookies[_COOKIE])
        response.delete_cookie(_COOKIE, secure=request.url.scheme == "https", httponly=True, samesite="strict")
        return _payload(None)
