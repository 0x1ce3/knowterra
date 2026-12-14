import asyncio
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch

from fastapi import HTTPException
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject

from backend.knowterra.documents import extract_document
from backend.knowterra.example import example_project
from backend.knowterra.lesson_queue import LessonQueue
from backend.knowterra.store import Store


class LessonQueueTests(IsolatedAsyncioTestCase):
    async def test_priority_shares_existing_tasks_and_advances_background(self):
        started = asyncio.Queue()
        releases = {node: asyncio.Event() for node in ("a", "b", "c", "d")}

        async def prepare(_project, node):
            await started.put(node)
            await releases[node].wait()

        queue = LessonQueue(prepare)
        self.addAsyncCleanup(queue.close)
        queue.enqueue([("course", item) for item in releases])
        self.assertEqual(await asyncio.wait_for(started.get(), 2), "a")

        priority = queue.request(("course", "c"), retry=False)
        self.assertIs(queue.request(("course", "c"), retry=True), priority)
        self.assertEqual(await asyncio.wait_for(started.get(), 2), "c")
        self.assertEqual(queue.jobs["course", "b"].state, "queued")
        later = queue.request(("course", "d"), retry=False)
        self.assertEqual(later.state, "queued")

        releases["c"].set()
        await asyncio.wait_for(priority.done.wait(), 2)
        self.assertEqual(await asyncio.wait_for(started.get(), 2), "d")
        releases["d"].set()
        await asyncio.wait_for(later.done.wait(), 2)
        self.assertEqual(queue.jobs["course", "b"].state, "queued")
        releases["a"].set()
        self.assertEqual(await asyncio.wait_for(started.get(), 2), "b")
        self.assertEqual(queue.request(("course", "c"), retry=False).state, "ready")

    async def test_chapter_priority_waits_for_predecessor_across_restart(self):
        with TemporaryDirectory() as temp:
            store = Store(Path(temp) / "chapter.db")
            store.initialize()
            project = store.create_project(example_project(), [])
            started = asyncio.Event()

            async def block(*args):
                started.set()
                await asyncio.Event().wait()

            keys = [(project, name) for name in ("a", "b", "c")]
            queue = LessonQueue(block, store)
            queue.enqueue_chapter(keys, "chapter")
            queue.request(keys[2], retry=False)
            await asyncio.wait_for(started.wait(), 2)
            await queue.close()
            order = []

            async def generate(_, name):
                order.append(name)

            restored = LessonQueue(generate, store)
            self.addAsyncCleanup(restored.close)
            restored.restore()
            self.assertEqual(restored.jobs[keys[2]].after, keys[1])
            self.assertEqual(restored.jobs[keys[2]].chapter_id, "chapter")
            await asyncio.wait_for(restored.jobs[keys[2]].done.wait(), 2)
            self.assertEqual(order, ["a", "b", "c"])

    async def test_failed_job_restarts_only_explicitly(self):
        attempts = 0

        async def prepare(_project, _node):
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise HTTPException(422, "模拟校验失败")

        queue = LessonQueue(prepare)
        self.addAsyncCleanup(queue.close)
        failed = queue.request(("course", "x"), retry=False)
        await asyncio.wait_for(failed.done.wait(), 2)
        self.assertEqual(failed.payload(), {"state": "failed", "error": "模拟校验失败"})
        self.assertIs(queue.request(("course", "x"), retry=False), failed)
        retried = queue.request(("course", "x"), retry=True)
        await asyncio.wait_for(retried.done.wait(), 2)
        self.assertEqual(retried.state, "ready")
        self.assertEqual(attempts, 2)

    async def test_background_keeps_advancing_while_foreground_runs(self):
        started = asyncio.Queue()
        releases = {node: asyncio.Event() for node in ("clicked", "first", "second")}

        async def prepare(_project, node):
            await started.put(node)
            await releases[node].wait()

        queue = LessonQueue(prepare)
        self.addAsyncCleanup(queue.close)
        foreground = queue.request(("course", "clicked"), retry=False)
        self.assertEqual(await asyncio.wait_for(started.get(), 2), "clicked")
        queue.enqueue([("course", "first"), ("course", "second")])
        self.assertEqual(await asyncio.wait_for(started.get(), 2), "first")
        releases["first"].set()
        self.assertEqual(await asyncio.wait_for(started.get(), 2), "second")
        self.assertEqual(foreground.state, "running")

    async def test_interrupted_and_waiting_jobs_resume_from_sqlite(self):
        started = asyncio.Event()

        async def interrupted(_project, _node):
            started.set()
            await asyncio.Event().wait()

        with TemporaryDirectory() as temp:
            store = Store(Path(temp) / "course.sqlite3")
            store.initialize()
            project = store.create_project(example_project(), [])
            queue = LessonQueue(interrupted, store)
            try:
                queue.enqueue([(project, "first"), (project, "second")])
                await asyncio.wait_for(started.wait(), 2)
            finally:
                await queue.close()
            self.assertEqual([row["node_id"] for row in store.load_lesson_jobs()], ["first", "second"])
            with store.connection() as db:
                db.execute("ALTER TABLE lesson_jobs DROP COLUMN retries")
                db.execute("ALTER TABLE lesson_jobs DROP COLUMN retry_at")
            store.initialize()

            processed = []

            async def finish(_project, node):
                processed.append(node)

            restored = LessonQueue(finish, store)
            try:
                restored.restore()
                await asyncio.wait_for(restored.jobs[project, "second"].done.wait(), 2)
                self.assertEqual(processed, ["first", "second"])
                self.assertEqual(store.load_lesson_jobs(), [])
            finally:
                await restored.close()

    async def test_temporary_error_retries_once_and_releases_background_slot(self):
        calls = []

        async def prepare(_project, node):
            calls.append(node)
            if node == "slow" and calls.count(node) == 1:
                raise HTTPException(504, "模拟超时")

        queue = LessonQueue(prepare)
        self.addAsyncCleanup(queue.close)
        with patch.dict("backend.knowterra.lesson_queue.RETRY_DELAYS", {504: 0.02}):
            queue.enqueue([("course", "slow"), ("course", "next")])
            first = queue.jobs["course", "slow"]
            await asyncio.wait_for(first.done.wait(), 2)
            self.assertEqual(calls, ["slow", "next", "slow"])
            self.assertEqual(first.state, "ready")


class VisualSourceTests(TestCase):
    def test_vector_only_pdf_page_is_indexed_without_the_blank_page(self):
        writer = PdfWriter()
        writer.add_blank_page(300, 300)
        page = writer.add_blank_page(300, 300)
        stream = DecodedStreamObject()
        stream.set_data(b"10 10 m 120 150 l S")
        page[NameObject("/Contents")] = stream
        source = BytesIO()
        writer.write(source)

        _, pages = extract_document("visual.pdf", source.getvalue())
        self.assertEqual([page.number for page in pages], [2])
        self.assertTrue(pages[0].visual_only)
