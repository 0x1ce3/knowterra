"""Schedule lesson preparation with one reserved lane for a learner's request."""

import asyncio
import logging
from dataclasses import dataclass, field
from collections.abc import Awaitable, Callable
from time import monotonic, time

from fastapi import HTTPException

from .store import Store

logger = logging.getLogger(__name__)
LessonKey = tuple[str, str]
RETRY_DELAYS = {408: 10, 429: 45, 503: 10, 504: 10}


@dataclass
class LessonJob:
    state: str = "queued"
    foreground: bool = False
    reading: bool = False
    error: str | None = None
    error_status: int = 502
    retries: int = 0
    retry_at: float = 0
    phase: str | None = None
    done: asyncio.Event = field(default_factory=asyncio.Event)
    changed: asyncio.Event = field(default_factory=asyncio.Event)
    ready_pages: int = 0
    total_pages: int = 0
    preview_pages: list[dict] = field(default_factory=list)
    chapter_id: str | None = None
    after: LessonKey | None = None
    enqueued_at: float = field(default_factory=monotonic)
    started_at: float | None = None
    first_page_at: float | None = None
    ended_at: float | None = None
    service_seconds: float = 0
    joined_at: float | None = None
    cache_hit: bool | None = None
    outcome: str | None = None

    def timings(self) -> dict:
        # Include all attempts. Queue time includes retry backoff, never worker time.
        end = self.ended_at or monotonic()
        elapsed = end - self.enqueued_at
        service = self.service_seconds + (end - self.started_at if self.started_at is not None else 0)
        return {
            "lane": "foreground" if self.foreground else "background",
            "queue_ms": round(max(0, elapsed - service) * 1000),
            "service_ms": round(service * 1000), "elapsed_ms": round(elapsed * 1000),
            "first_page_ms": (round((self.first_page_at - self.enqueued_at) * 1000)
                              if self.first_page_at is not None else None),
            "joined_wait_ms": round((end - self.joined_at) * 1000) if self.joined_at is not None else None,
            "retries": self.retries, "cache_hit": self.cache_hit, "outcome": self.outcome or self.state,
        }

    def preview(self, page: dict, completed: int, total: int) -> None:
        if self.state == "running":
            if self.first_page_at is None:
                self.first_page_at = monotonic()
            self.ready_pages, self.total_pages = completed, total
            self.preview_pages.append(page)
            self.notify()

    def notify(self) -> None:
        self.changed.set()
        self.changed.clear()

    async def wait_for_change(self, known_pages: int) -> None:
        # The event loop owns both the snapshot and notifications. Late readers
        # skip the wait if a page or a terminal result is already available.
        if self.state not in {"running", "queued"} or len(self.preview_pages) != known_pages:
            return
        try:
            await asyncio.wait_for(self.changed.wait(), timeout=1.5)
        except TimeoutError:
            pass

    def reset_preview(self) -> None:
        self.ready_pages = self.total_pages = 0
        self.preview_pages.clear()

    def payload(self):
        payload = {"state": self.state, "error": self.error}
        if self.state == "queued" and self.retry_at > time():
            payload["retrying"] = True
        if self.state == "running":
            if self.phase:
                payload["phase"] = self.phase
            payload.update(ready_pages=self.ready_pages, total_pages=self.total_pages,
                           preview_pages=list(self.preview_pages))
        return payload


class LessonQueue:
    def __init__(self, prepare: Callable[[str, str], Awaitable[None]], store: Store | None = None):
        self.prepare = prepare
        self.store = store
        self.jobs: dict[LessonKey, LessonJob] = {}
        self.active: dict[LessonKey, tuple[bool, asyncio.Task]] = {}
        self.closed = False
        self.wake: asyncio.TimerHandle | None = None

    def restore(self):
        if self.store:
            for row in self.store.load_lesson_jobs():
                job = LessonJob(
                    state="failed" if row["error"] else "queued",
                    foreground=bool(row["foreground"]), reading=bool(row["reading"]),
                    chapter_id=row["chapter_id"],
                    after=(row["project_id"], row["after_node"]) if row["after_node"] else None,
                    error=row["error"],
                    error_status=row["error_status"],
                    retries=row["retries"],
                    retry_at=row["retry_at"],
                )
                if job.state == "failed":
                    job.done.set()
                self.jobs[row["project_id"], row["node_id"]] = job
        self._dispatch()

    def _save(self, key: LessonKey, job: LessonJob):
        if self.store:
            self.store.save_lesson_job(*key, job.foreground, job.error, job.error_status, job.retries, job.retry_at,
                                       chapter_id=job.chapter_id, after_node=job.after[1] if job.after else None,
                                       reading=job.reading)

    def enqueue(self, keys: list[LessonKey], *, reading: bool = False):
        for key in keys:
            if key not in self.jobs:
                job = LessonJob(reading=reading)
                self._save(key, job)
                self.jobs[key] = job
            elif reading and self.jobs[key].state == "queued" and not self.jobs[key].reading:
                self.jobs[key].reading = True
                self._save(key, self.jobs[key])
        self._dispatch()

    def enqueue_chapter(self, keys: list[LessonKey], chapter_id: str) -> list[LessonKey]:
        """Schedule one chapter in dependency order, retrying terminal jobs on an explicit request."""
        previous = None
        queued = []
        for key in keys:
            job = self.jobs.get(key)
            if job is None or job.state in {"ready", "failed"}:
                self.jobs[key] = job = LessonJob()
            if job.state == "queued":
                job.chapter_id = chapter_id
                job.after = previous
                self._save(key, job)
                queued.append(key)
            previous = key
        self._dispatch()
        return queued

    def _unblocked(self, job: LessonJob) -> bool:
        # Chapter jobs stay ordered even when a queued node is promoted to the foreground.
        predecessor = self.jobs.get(job.after) if job.after else None
        return predecessor is None or predecessor.state in {"ready", "failed"}

    def request(self, key: LessonKey, *, retry: bool, partial: bool = False) -> LessonJob:
        job = self.jobs.get(key)
        if job is None or (retry and (job.state == "failed" or (partial and job.state == "ready"))):
            job = self.jobs[key] = LessonJob(chapter_id=job.chapter_id if job else None,
                                             after=job.after if job else None)
        elif job.state in {"queued", "running"} and job.joined_at is None:
            job.joined_at = monotonic()
        if job.state == "queued":
            job.foreground = True
            self._save(key, job)
            # The city the learner opened most recently takes the next foreground slot.
            self.jobs[key] = self.jobs.pop(key)
        self._dispatch()
        return job

    def discard(self, project_id: str):
        for key in list(self.jobs):
            if key[0] == project_id and key not in self.active:
                job = self.jobs.pop(key)
                job.state, job.error, job.error_status = "failed", "找不到这个学习工程。", 404
                job.done.set()
                job.notify()

    def _dispatch(self):
        if self.closed:
            return
        if self.wake:
            self.wake.cancel()
            self.wake = None
        now = time()
        queued = [(key, job) for key, job in self.jobs.items() if job.state == "queued"]
        future = min((job.retry_at for _, job in queued if job.retry_at > now), default=None)
        if future is not None:
            self.wake = asyncio.get_running_loop().call_later(future - now, self._dispatch)
        foreground_active = any(foreground for foreground, _ in self.active.values())
        pending = [(key, job) for key, job in queued if job.retry_at <= now and self._unblocked(job)]
        if not foreground_active:
            next_foreground = next(((key, job) for key, job in reversed(pending) if job.foreground), None)
            if next_foreground:
                self._start(*next_foreground)
        if not any(not foreground for foreground, _ in self.active.values()):
            next_background = max(((key, job) for key, job in pending if not job.foreground),
                                  key=lambda item: item[1].reading, default=None)
            if next_background:
                self._start(*next_background)

    def _start(self, key: LessonKey, job: LessonJob):
        job.reset_preview()
        job.phase = "sources"
        job.started_at = monotonic()
        job.state = "running"
        self.active[key] = (job.foreground, asyncio.create_task(self._run(key, job)))

    async def _run(self, key: LessonKey, job: LessonJob):
        try:
            await self.prepare(*key)
            if self.store:
                self.store.complete_lesson_job(*key)
            job.state = "ready"
        except HTTPException as error:
            if error.status_code in RETRY_DELAYS and not job.retries:
                job.state = "queued"
                job.retries += 1
                job.retry_at = time() + RETRY_DELAYS[error.status_code]
            else:
                job.state, job.error, job.error_status = "failed", error.detail, error.status_code
            self._save(key, job)
        except Exception:
            logger.exception("Could not prepare lesson %s/%s", *key)
            job.state, job.error = "failed", "微课生成失败，请重试。"
            self._save(key, job)
        finally:
            now = monotonic()
            job.service_seconds += now - job.started_at
            job.started_at = None
            if job.state != "queued":
                job.ended_at = now
                if job.state != "ready":
                    job.outcome = "interrupted" if job.state == "running" else job.state
                logger.info("lesson_job project=%s node=%s metrics=%s", *key, job.timings())
            job.reset_preview()
            job.notify()
            self.active.pop(key, None)
            if job.state != "queued":
                job.done.set()
            self._dispatch()

    async def close(self):
        self.closed = True
        if self.wake:
            self.wake.cancel()
        tasks = [task for _, task in self.active.values()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
