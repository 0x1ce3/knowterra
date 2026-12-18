"""Bounded practice, worker timing and source-bound recovery with fixed responses."""
import asyncio
from dataclasses import replace
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient

from test_maas_routing_and_cache import _make_mock_responder, _sample_material, _sample_node

from knowterra import lesson_generation as gen
from knowterra.lesson_queue import LessonQueue
from knowterra.main import create_app
from knowterra.model import ModelError, Settings
from knowterra.schema import GenerationStats, LessonQuestion, ProjectDefinition
from knowterra.store import Store
from test_lesson_practice import BODY, audit, example


class PracticeLatencyTests(TestCase):
    def test_success_only_per_request_recheck_key_and_feedback(self):
        stats, passed = GenerationStats(), {}

        def solve(body=BODY, config=Settings(), **changes):
            q = LessonQuestion.model_validate(example(**changes).model_dump())
            gen.verify_single_answer(config, q, stats=stats, body=body, passed=passed)
            return q

        with patch.object(gen, "complete", return_value=json.dumps(audit())) as provider:
            original = solve()
            self.assertEqual(solve(), original)
            with self.assertRaises(ValueError):
                solve(answer_index=0)
            with self.assertRaises(ValueError):
                solve(feedback=["重复", "重复"])
            self.assertEqual(provider.call_count, 1)
            solve(body=BODY + "限定条件不同。")
            solve(config=Settings(fast_model="other", model="primary"))
            solve(question=original.question + "请计算。")
            solve(review_page="changed")
            with patch.object(gen, "_PRACTICE_AUDIT", "new rule"):
                solve()
            with self.assertRaises(ValueError):
                solve(options=["3", "2"], answer_index=0)
            self.assertEqual(provider.call_count, 7)
            self.assertEqual(stats.practice_audit_hits, 3)
            for _ in range(2):
                with self.assertRaises(ValueError):
                    solve(body="缺少原始证据。")
            self.assertEqual(provider.call_count, 9)

    def test_reassembly_reuses_only_three_unchanged_solutions(self):
        from scripts.replay_practice import measure
        provider = _make_mock_responder("m", 1, [])
        cfg = Settings(scripted_lessons=True)
        with patch.object(gen, "complete", side_effect=provider), patch("knowterra.lesson_script.complete", side_effect=provider):
            lesson = gen.generate_lesson(cfg, "p", _sample_node("m"), _sample_material("m"), {}, separate_practice=True)
        normal, initial = measure(gen, provider, cfg, lesson, replace_fourth=False)
        final, retried = measure(gen, provider, cfg, lesson, replace_fourth=True)
        self.assertEqual(normal.practice, final.practice)
        self.assertEqual((initial["calls"], retried["calls"], retried["repeated_audits"]), (5, 7, 0))
        stats = final.generation_stats
        self.assertEqual(stats.practice_input_chars, retried["input_characters"])
        self.assertEqual(stats.practice_stage_calls, {"assembly": 2, "audit": 5})
        self.assertEqual(stats.practice_audit_hits, 3)
        self.assertEqual(stats.practice_calls, 7)
        self.assertEqual(set(stats.practice_stage_ms), {"assembly", "audit"})
        with patch.object(gen, "complete", side_effect=ModelError("slow", 504)) as failed:
            with self.assertRaises(ModelError) as caught:
                gen.generate_lesson_practice(replace(cfg, review_timeout=9), lesson, lesson.goal)
            self.assertEqual(caught.exception.status, 504)
            self.assertEqual(failed.call_count, 1)
            self.assertEqual(failed.call_args.args[0].review_timeout, 9)
            self.assertTrue(lesson.practice_pending)

    def test_resume_only_missing_half_of_a_split_derivation(self):
        for missing in ("formal-2", "formal-2-continued"):
            with self.subTest(missing=missing), TemporaryDirectory() as folder:
                cfg = Settings(database=Path(folder) / "db", scripted_lessons=True)
                store = Store(cfg.database)
                store.initialize()
                node, materials = _sample_node("m"), _sample_material("m")
                definition = ProjectDefinition.model_validate(dict(title="网络", description="测试", regions=[
                    dict(id="net", title="网络", summary="网络", nodes=[node])]))
                pid = store.create_project(definition, materials)
                respond = _make_mock_responder("m", 1, [])

                def initial(settings, messages):
                    item = json.loads(respond(settings, messages))
                    if item.get("title") == "慢开始与门限切换规则":
                        item["blocks"] = [
                            dict(type="text", title=f"对照记录{i}", text="回看这一轮的初始窗口，再判断是否达到门限。" * 8)
                            for i in range(5)
                        ]
                        item["blocks"][0 if missing == "formal-2" else -1]["text"] += "计算 3+2=8。"
                    return json.dumps(item)

                def run(service):
                    with patch.object(gen, "complete", side_effect=service), patch(
                            "knowterra.lesson_script.complete", side_effect=service):
                        return gen.generate_lesson(cfg, pid, node, materials, {}, separate_practice=True,
                                                   evidence_store=store)

                partial = run(initial)
                self.assertEqual([p.id for p in partial.pages if p.placeholder], [missing])
                self.assertEqual(len(partial.pages), 6)
                definition.regions[0].nodes[0].lesson = partial
                self.assertTrue(store.update_definition(pid, store.get_project(pid)["definition"], definition,
                                                        generation=(node.id, partial)))
                node.lesson = partial
                seen = []

                def repair(settings, messages):
                    seen.append(json.loads(messages[1]["content"])["同拍已核对屏"])
                    item = json.loads(respond(settings, messages))
                    item["title"] = "重新判断增长阶段"
                    item["blocks"][0]["text"] += "计算 3+2=5。"
                    return json.dumps(item)

                result = run(repair)
                self.assertEqual(result.status, "ready", result.review_flags)
                self.assertEqual(len(seen), 1)
                self.assertEqual(result.generation_stats.resumed_pages, 5)
                self.assertEqual([p.id for p in result.pages], [p.id for p in partial.pages])
                self.assertEqual([p for p in result.pages if p.id != missing],
                                 [p for p in partial.pages if p.id != missing])
                self.assertIn("3+2=5", next(p for p in result.pages if p.id == missing).blocks[0].text)

    def test_two_held_pages_resume_from_sqlite_without_rewriting_healthy_pages(self):
        with TemporaryDirectory() as folder:
            cfg = Settings(database=Path(folder) / "db", scripted_lessons=True)
            store = Store(cfg.database)
            store.initialize()
            node, materials = _sample_node("m"), _sample_material("m")
            definition = ProjectDefinition.model_validate(dict(title="网络", description="测试", regions=[
                dict(id="net", title="网络", summary="网络", nodes=[node])]))
            pid = store.create_project(definition, materials)
            provider = _make_mock_responder("m", 1, [])

            def faulty(settings, messages):
                item = json.loads(provider(settings, messages))
                if item.get("introduction", "").startswith(("发送端用两个变量", "最常见的错误")):
                    item["introduction"] += "此时 3+2=8。"
                return json.dumps(item)

            def run(service):
                with patch.object(gen, "complete", side_effect=service) as calls, patch(
                        "knowterra.lesson_script.complete", side_effect=service):
                    result = gen.generate_lesson(cfg, pid, node, materials, {}, separate_practice=True,
                                                 evidence_store=Store(cfg.database))
                    return result, calls.call_count

            partial, _ = run(faulty)
            self.assertEqual([p.id for p in partial.pages if p.placeholder], ["formal-2", "counter-4"])
            self.assertEqual(partial.generation_stats.withheld_pages, 2)
            partial.first_practice_revision = 2
            definition.regions[0].nodes[0].lesson = partial
            self.assertNotIn("checkpoint", definition.model_dump_json())
            original = store.get_project(pid)["definition"]
            self.assertFalse(store.update_definition(pid, "{}", definition, generation=(node.id, partial)))
            self.assertNotIn("checkpoint", store.latest_lesson_evidence(pid, node.id))
            self.assertTrue(store.update_definition(pid, original, definition, generation=(node.id, partial)))
            self.assertIn("checkpoint", store.latest_lesson_evidence(pid, node.id))
            saved = ProjectDefinition.model_validate_json(store.get_project(pid)["definition"])
            node.lesson = saved.regions[0].nodes[0].lesson
            old_plan = store.latest_lesson_evidence(pid, node.id)
            with patch.object(gen, "complete", side_effect=provider) as writer:
                repaired = gen.repair_lesson_draft(cfg, pid, node, materials, {}, saved_plan=old_plan)
            self.assertEqual(writer.call_count, 2)
            self.assertEqual(repaired.status, "ready")
            self.assertEqual(repaired.generation_stats.resumed_pages, 3)
            self.assertEqual(repaired.first_practice_revision, 2)
            self.assertEqual(node.lesson.status, "partial")
            with self.assertRaises(gen.ModelError):
                gen.repair_lesson_draft(cfg, pid, node, [], {}, saved_plan=old_plan)
            changed_plan = json.loads(old_plan)
            changed_plan["facts"][0]["excerpt"] = "新课件中没有这条旧引文"
            with self.assertRaises(ValueError):
                gen.repair_lesson_draft(cfg, pid, node, materials, {}, saved_plan=json.dumps(changed_plan))
            node.lesson.reviewed_by_teacher = True
            with self.assertRaises(ValueError):
                gen.repair_lesson_draft(cfg, pid, node, materials, {}, saved_plan=old_plan)
            node.lesson.reviewed_by_teacher = False
            ready, calls = run(provider)
            self.assertEqual(ready.status, "ready")
            self.assertEqual(ready.generation_stats.resumed_pages, 3)
            self.assertEqual(calls, 2)
            self.assertEqual(ready.generation_stats.script_attempts, 0)
            self.assertTrue(ready.practice_pending)
            self.assertEqual(ready.first_practice_revision, 2)
            for i in (0, 2, 4):
                self.assertEqual(ready.pages[i], partial.pages[i])
            node.lesson.pages[0].title = "教师新标题"
            changed, _ = run(provider)
            self.assertEqual(changed.generation_stats.resumed_pages, 0)

            # A newer partial cannot be replaced by an unrelated script or a ready cache entry.
            base = f"/api/projects/{pid}/nodes/{node.id}"
            self.assertTrue(store.update_definition(pid, store.get_project(pid)["definition"], saved))
            with TestClient(create_app(replace(cfg, model="mock", url="http://model.invalid"))) as client:
                with patch("knowterra.main.generate_lesson", return_value=ready):
                    self.assertEqual(client.post(base + "/lesson").status_code, 409)
                current = store.get_project(pid)["definition"]
                self.assertIn("教师新标题", current)
                node.lesson.reviewed_by_teacher = True
                node.lesson.published_at = "2026-01-01T00:00:00+00:00"
                self.assertTrue(store.update_definition(pid, current, saved))
                published = store.get_project(pid)["definition"]
                with patch("knowterra.main.generate_lesson") as generate:
                    self.assertEqual(client.post(base + "/lesson").status_code, 200)
                    generate.assert_not_called()
                self.assertEqual(store.get_project(pid)["definition"], published)


class QueueLatencyTests(IsolatedAsyncioTestCase):
    async def test_first_preview_wakes_all_readers_and_completion_is_not_missed(self):
        send_page, finish = asyncio.Event(), asyncio.Event()

        async def prepare(*_):
            await send_page.wait()
            job.preview({"id": "hook"}, 1, 5)
            await finish.wait()

        queue = LessonQueue(prepare)
        self.addAsyncCleanup(queue.close)
        job = queue.request(("p", "node"), retry=False)
        watchers = [asyncio.create_task(job.wait_for_change(0)) for _ in range(3)]
        await asyncio.sleep(0)
        watchers.pop().cancel()
        send_page.set()
        await asyncio.wait_for(asyncio.gather(*watchers), 0.5)
        self.assertEqual(job.payload()["preview_pages"], [{"id": "hook"}])
        await asyncio.wait_for(job.wait_for_change(0), 0.5)
        next_page = asyncio.create_task(job.wait_for_change(1))
        await asyncio.sleep(0)
        self.assertFalse(next_page.done())
        finish.set()
        await asyncio.wait_for(next_page, 0.5)
        await asyncio.wait_for(job.wait_for_change(0), 0.5)
        self.assertEqual(job.state, "ready")

    async def test_slow_practice_and_two_timeouts_leave_foreground_free(self):
        release = asyncio.Event()
        started = asyncio.Event()
        calls = []

        async def work(project_id, node_id):
            calls.append(node_id)
            if node_id.endswith("#practice"):
                started.set()
                await release.wait()
                raise HTTPException(504, "timeout")
            queue.jobs[project_id, node_id].preview({"id": "first"}, 1, 1)

        queue = LessonQueue(work)
        self.addAsyncCleanup(queue.close)
        with patch("knowterra.lesson_queue.RETRY_DELAYS", {504: 0.01}):
            key = ("p", "a#practice")
            queue.enqueue([key], reading=True)
            await asyncio.wait_for(started.wait(), 2)
            background = queue.request(key, retry=False)
            front = queue.request(("p", "next"), retry=False)
            await asyncio.wait_for(front.done.wait(), 2)
            self.assertFalse(background.done.is_set())
            self.assertEqual(front.timings()["lane"], "foreground")
            self.assertIsNotNone(front.timings()["first_page_ms"])
            release.set()
            await asyncio.wait_for(background.done.wait(), 2)
            self.assertEqual(calls, ["a#practice", "next", "a#practice"])
            metrics = background.timings()
            self.assertEqual((metrics["lane"], metrics["retries"], metrics["outcome"]), ("background", 1, "failed"))
            self.assertIsNotNone(metrics["joined_wait_ms"])
            self.assertGreater(metrics["queue_ms"], 0)
            self.assertLessEqual(abs(metrics["elapsed_ms"] - metrics["queue_ms"] - metrics["service_ms"]), 1)
