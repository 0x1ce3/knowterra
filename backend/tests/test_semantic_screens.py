"""Multi-screen lessons: preserve content, checkpoints and exact student review targets."""
import json
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from knowterra import lesson_generation as gen
from knowterra.lesson_practice import feedback_for, practice_page_content
from knowterra.lesson_quality import PAGE_BODY_LIMITS, page_body_size
from knowterra.lesson_recovery import split_page
from knowterra.model import Settings
from knowterra.schema import Lesson, LessonPage, ProjectDefinition, continuation_page_id
from knowterra.store import Store
from test_maas_routing_and_cache import _make_mock_responder, _sample_material, _sample_node


def paragraph(i, topic="本轮核对"):
    return dict(type="text", title=f"{topic} · 第{i}轮",
                text="先记下发送时的窗口，再看确认到达时窗口的变化。" * 8)


def long_page(blocks, **fields):
    return LessonPage(id="formal-2", title="发送端的增长规则", introduction="先对照下面的发送记录。",
                      kind="formal", sources=[dict(material_id="m", page=1)], blocks=blocks, **fields)


class ScreenContinuityTests(TestCase):
    def test_legacy_suffix_does_not_reject_a_new_source_or_bypass_explicit_checks(self):
        first = long_page([paragraph(1)])
        second = first.model_dump()
        second.update(id="formal-2-continued", sources=[dict(material_id="m", page=2)])
        self.assertEqual(Lesson(pages=[first, second]).pages[1].sources[0].page, 2)
        with self.assertRaisesRegex(ValueError, "续屏"):
            Lesson(pages=[first, dict(second, continuation_of=first.id)])

    def test_complete_units_are_stable_and_excessive_onscreen_density_is_not_a_rejection(self):
        raw = long_page([paragraph(i) for i in range(14)], next_node_id="next")
        before = raw.model_dump_json()
        screens = split_page(raw, PAGE_BODY_LIMITS["formal"])
        self.assertGreater(len(screens), 3)
        self.assertEqual(screens, split_page(raw, 500))
        self.assertEqual(before, raw.model_dump_json())
        self.assertEqual([block for s in screens for block in s.blocks], raw.blocks)
        self.assertEqual([p.id for p in screens[:3]], [raw.id, "formal-2-continued", "formal-2-continued-3"])
        self.assertEqual([p.next_node_id for p in screens], [None] * (len(screens)-1) + ["next"])
        self.assertTrue(all(p.sources == raw.sources and p.blocks for p in screens))
        self.assertEqual(sum(page_body_size(p) for p in screens),
                         page_body_size(raw) + sum(len(p.introduction.replace(" ", "")) for p in screens[1:]))
        self.assertEqual(Lesson.model_validate_json(Lesson(pages=screens).model_dump_json()).pages, screens)
        for invalid in (screens[1:], [screens[0], *screens[2:]], [*screens[:-1],
                        screens[-1].model_copy(update={"sources": []})]):
            with self.assertRaisesRegex(ValueError, "续屏"):
                Lesson(pages=invalid)
        first = "a" * 47
        self.assertNotEqual(continuation_page_id(first + "1", 3), continuation_page_id(first + "2", 3))
        self.assertLessEqual(len(continuation_page_id(first, 30)), 48)

    def test_long_procedure_is_split_only_between_steps_and_prediction_keeps_its_input(self):
        step = dict(type="steps", title="检查各轮发送状态",
                    steps=[dict(title=f"第{i}步", text="判断当前状态，记录变化。" * 17) for i in range(7)])
        raw = long_page([step, paragraph(8), dict(type="prediction", title="下一轮",
                        question="此时窗口是多少？", options=["二", "四"], answer_index=0,
                        explanation="对照本轮发送记录。")])
        screens = split_page(raw, 500)
        groups = [b.steps for p in screens for b in p.blocks if b.type == "steps"]
        self.assertGreaterEqual(len(groups), 2)
        self.assertTrue(all(len(items) >= 2 for items in groups))
        self.assertEqual([s for items in groups for s in items], raw.blocks[0].steps)
        self.assertEqual(screens[-1].blocks[-2:], raw.blocks[-2:])
        atomic = long_page([dict(type="formula", title="保留整式", latex="a+b", text="整体解释" * 600)])
        self.assertEqual(split_page(atomic, 500), [atomic])

    def test_core_content_is_never_reclassified_by_a_heading_or_a_model_flag(self):
        blocks = [paragraph(i) for i in range(5)] + [
            paragraph(6, "打个比方"), paragraph(7, "选学拓展"),
            {**paragraph(8, "选学拓展"), "text": "只有满足成立条件才能这样做。"},
            paragraph(9, "补充示例"),
        ]
        screens = split_page(long_page(blocks), 500)
        gen._label_asides(screens, {screens[-1].id}, set())
        self.assertEqual([s.reading_role for s in screens[-4:]], ["support", "extension", "core", "core"])
        beat = gen.Beat(action="formal", purpose="条件", source_refs=long_page([]).sources)
        draft = dict(title="先看条件", introduction="本节约定。", blocks=[paragraph(1)], fact_ids=[],
                     reading_role="extension", continuation_of="unknown")
        page, _ = gen.prepare_page_draft(draft, beat, 2, None, {})
        self.assertEqual((page.reading_role, page.continuation_of), ("core", None))

    def test_original_checkpoint_and_second_screen_survive_schema_upgrade(self):
        first = long_page([paragraph(1)])
        second = first.model_copy(update={"id": first.id + "-continued", "blocks": [long_page([paragraph(2)]).blocks[0]]})
        lesson = Lesson(pages=[first, second])
        old = [p.model_dump(mode="json", exclude={"continuation_of", "reading_role"}) for p in lesson.pages]
        legacy = json.dumps([[], lesson.goal, old], sort_keys=True, ensure_ascii=False)
        self.assertEqual(gen._checkpoint_digest(lesson, []), sha256(legacy.encode()).hexdigest())
        self.assertEqual(Lesson.model_validate({"pages": old}).pages, lesson.pages)
        second.reading_role = "support"
        self.assertNotEqual(gen._checkpoint_digest(lesson, []), sha256(legacy.encode()).hexdigest())

    def test_wrong_answer_returns_to_exact_verified_evidence_on_a_late_screen(self):
        quote = "拥塞窗口恰好达到门限时转为拥塞避免"
        raw = long_page([{**paragraph(i), "text": "核对拥塞窗口的变化。" * 18} for i in range(10)]
                        + [dict(type="text", title="最终记录", text=quote)])
        lesson = Lesson(pages=split_page(raw, 500))
        bodies = {p.id: practice_page_content(p) for p in lesson.pages}
        target = lesson.pages[-1].id
        self.assertGreater(len(bodies), 2)
        draft = dict(question="拥塞窗口达到门限时采用哪一阶段？", options=["慢开始", "拥塞避免"],
                     answer_index=1, explanation="查看最后一轮。", feedback=["门限已达到。", "正确。"],
                     review_page=raw.id, review_quote=quote)
        question = gen._read_practice_question(draft, bodies, semantic=True)
        self.assertEqual(question.review_page, target)
        self.assertIsNone(question.evidence)
        question.evidence = quote
        lesson.practice = [[question]]
        gen._validate_practice(lesson)
        row, = feedback_for(lesson, [question], [0], set(), [])
        self.assertEqual((row["review_page"], row["evidence"]), (target, quote))
        for ambiguous in ("核对拥塞窗口的变化", "凭空出现的门限条件"):
            q = gen._read_practice_question({**draft, "review_quote": ambiguous}, bodies, semantic=True)
            self.assertEqual(q.review_page, raw.id)
        question.review_page = raw.id
        with self.assertRaisesRegex(ValueError, "依据"):
            gen._validate_practice(lesson)

    def test_new_cached_and_recovered_actions_have_the_same_preview_coordinates(self):
        folder = self.enterContext(TemporaryDirectory())
        cfg = Settings(database=Path(folder) / "db", scripted_lessons=True)
        store = Store(cfg.database)
        store.initialize()
        node, materials = _sample_node("m"), _sample_material("m")
        project = ProjectDefinition.model_validate(dict(title="网络", description="微课", regions=[
            dict(id="chapter", title="网络", summary="网络", nodes=[node])]))
        pid = store.create_project(project, materials)
        calls, previews, repairs = [], [], []
        responder = _make_mock_responder("m", 1, calls)

        def complete(settings, messages):
            item = json.loads(responder(settings, messages))
            if item.get("title") == "慢开始与门限切换规则":
                payload = json.loads(messages[1]["content"])
                if "同拍已核对屏" in payload:
                    repairs.append(payload["同拍已核对屏"])
                else:
                    item["blocks"] = [paragraph(i) for i in range(14)]
                    for pos in (5, 12):
                        item["blocks"][pos]["text"] += "计算 3+2=8。"
            return json.dumps(item)

        def run():
            previews.clear()
            with patch.object(gen, "complete", side_effect=complete), patch(
                    "knowterra.lesson_script.complete", side_effect=complete):
                return gen.generate_lesson(cfg, pid, node, materials, {}, separate_practice=True,
                    evidence_store=store, on_page_ready=lambda s, n, total: previews.append((s.id, n, total)))

        partial = run()
        self.assertEqual(partial.status, "partial")
        missing = [p.id for p in partial.pages if p.placeholder]
        self.assertEqual(len(missing), 2, partial.review_flags)
        self.assertTrue(all(key not in {row[0] for row in previews} for key in missing))
        self.assertEqual(partial.generation_stats.split_pages, 1)
        self.assertEqual(partial.generation_stats.page_retries, 0)
        self.assertEqual(partial.generation_stats.verification_calls, 0)
        project.regions[0].nodes[0].lesson = partial
        self.assertTrue(store.update_definition(pid, store.get_project(pid)["definition"], project,
                                                generation=(node.id, partial)))
        node.lesson = partial
        calls.clear()
        complete_lesson = run()
        self.assertEqual(complete_lesson.status, "ready", complete_lesson.review_flags)
        self.assertEqual((len(calls), len(repairs)), (2, 2))
        self.assertEqual([p.id for p in complete_lesson.pages], [p.id for p in partial.pages])
        self.assertEqual([p for p in complete_lesson.pages if p.id not in missing],
                         [p for p in partial.pages if p.id not in missing])
        self.assertEqual([p.id for p in complete_lesson.pages], [x[0] for x in previews])
        self.assertTrue(all((n, total) == (2, 5) for key, n, total in previews if key.startswith("formal-")))
        cached = []
        gen._preview_complete_lesson(complete_lesson, lambda p, n, total: cached.append((p.id, n, total)))
        self.assertEqual(cached, previews)
