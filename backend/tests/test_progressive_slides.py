"""Offline regressions for overlays, interrupted outline repair and source identity."""
from dataclasses import replace
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from knowterra import lesson_generation, model
from knowterra.course_audit import course_audit
from knowterra.lesson_generation import collect_lesson_sources
from knowterra.main import create_app
from knowterra.progressive_slides import extraction_sources, frame_groups, outline_texts
from knowterra.store import Store
from knowterra.teaching import binding
from test_semantic_outline import deck, draft, node


BODY = ("比较两种传输路径\n先核对传输速率和包长。再根据实际延迟判断传输顺序。"
        "当等待时间满足 t ≤ 10 时，先发送短帧，再观察接收方的反馈。")
FOOT = "\n课堂资料 3 / 16"


def frames():
    mat = deck(*(BODY.replace("。再", "。\n再") + FOOT if i == 1 else BODY + FOOT
                 for i in range(6)))
    for page in mat.pages:
        page.media = ["figure"]
    return mat


def outline(*pages):
    return draft(dict(node("tx", "传输路径", list(pages)), teaching_role="lesson",
                      anchor="比较两种传输路径"))


def link(*pages):
    return json.dumps({"links": [{"id": "tx", "source_pages": pages}]})


class ProgressiveSlides(TestCase):
    def test_archive_is_not_a_missing_lesson_but_manual_checks_still_run(self):
        mat = deck("目录", BODY)
        with patch.object(model, "complete", return_value=json.dumps(outline(2))):
            course = model.generate_project(model.Settings(), [mat])
        report = course_audit([mat], course, [dict(material_id=mat.id, page=1, text="目录")])
        self.assertEqual(report["page_counts"], {"archive": 1, "mapped": 1})
        self.assertEqual({x["status"] for x in report["items"] if x["page"] == 1},
                         {"archive", "uncovered"})

    def test_long_reveals_keep_all_frames_and_independent_targets(self):
        mat = frames()
        for p in mat.pages:
            p.text = BODY * 20 + p.text
        raw = outline(1)
        raw["regions"][0]["nodes"] += (node("timing", "等待时间的条件", [6]),)
        with patch.object(model, "complete", return_value=json.dumps(raw)) as send:
            course = model.generate_project(model.Settings(), [mat])
        self.assertEqual(send.call_count, 1)
        self.assertEqual(send.call_args.args[1][1]["content"].count("比较两种传输路径"), 21)
        self.assertEqual(course._nodes_by_id()["tx"].source_pages, [1, 2, 3, 4, 5])
        self.assertEqual(course._nodes_by_id()["timing"].source_pages, [2, 3, 4, 5, 6])
        report = course_audit([mat], course)
        self.assertEqual(report["page_counts"], {"mapped": 6})
        self.assertTrue(all(r["media_pending"] and r["text_group"] == list(range(1, 7))
                            for r in report["page_ledger"]))
        self.assertEqual([r["page"] for r in report["page_ledger"]], list(range(1, 7)))
        self.assertTrue(all(p.text.endswith(FOOT) for p in mat.pages))

    def test_changed_sign_case_condition_code_and_missing_page_never_alias(self):
        for change in (BODY.replace("≤", "≥"), BODY.replace("t", "T"),
                       BODY + "仅在空闲时成立", BODY.replace("10", "1 0")):
            mat = deck(BODY + FOOT, change + FOOT)
            with self.subTest(change=change):
                index, _ = model._build_material_source_index([mat])
                self.assertEqual(outline_texts(index)[2], change + FOOT)
                with patch.object(model, "complete", return_value=json.dumps(outline(1))):
                    with self.assertRaisesRegex(model.ModelError, "来源未归属"):
                        model.generate_project(model.Settings(), [mat])
        for text in (BODY, "标题" + FOOT, BODY + "\ndef f():\n    return x" + FOOT):
            self.assertFalse(list(frame_groups(model._build_material_source_index([deck(text, text)])[0])))
        mat = deck(BODY + FOOT, BODY + FOOT)
        mat.pages[1].number = 3
        self.assertFalse(list(frame_groups(model._build_material_source_index([mat])[0])))

    def test_never_cross_files_or_use_pure_graphics_or_truncate_at_capacity(self):
        mat = deck(BODY + FOOT)
        other = deck(BODY + FOOT, key="other")
        other.pages[0].number = 2
        self.assertFalse(list(frame_groups(model._build_material_source_index([mat, other])[0])))
        mat = frames()
        for p in mat.pages:
            p.visual_only = True
        self.assertFalse(list(frame_groups(model._build_material_source_index([mat])[0])))
        mat = deck(*([BODY + FOOT] * 13))
        with patch.object(model, "complete", return_value=json.dumps(outline(1))):
            with self.assertRaisesRegex(model.ModelError, "来源未归属.*13"):
                model.generate_project(model.Settings(), [mat])

    def test_evidence_keeps_line_numbers_and_final_image_under_image_limit(self):
        mat = frames()
        with patch.object(model, "complete", return_value=json.dumps(outline(1))):
            course = model.generate_project(model.Settings(), [mat])
        with TemporaryDirectory() as root:
            settings = model.Settings(database=Path(root) / "sample.db", vision=True)
            assets = Path(root) / "course-assets" / "project" / mat.id
            assets.mkdir(parents=True)
            for p in mat.pages:
                (assets / f"{p.number}.png").write_bytes(bytes([p.number]))
            evidence, texts, images, *_ = collect_lesson_sources(
                settings, "project", course._nodes_by_id()["tx"], [mat])
        self.assertEqual(len(images), 4)
        self.assertIn((mat.id, 6), images)
        self.assertEqual(len(texts), 6)
        numbered = [dict(s, lines=s["text"].splitlines()) for s in evidence]
        sent = extraction_sources(numbered, [mat], texts)
        self.assertTrue(all(s["lines"] == texts[mat.id, s["page"]].splitlines()
                            for s in sent if s["原图可见"]))
        self.assertTrue(all(not s["lines"] and "同文提示" in s for s in sent if not s["原图可见"]))

    def test_negated_equals_glyph_is_not_equals(self):
        mat = deck("接缝两端 f(a) \u0338= f(b)")
        target = model.Node(**node("end", "端点", [1]), anchor="两端 f(a) ≠ f(b)",
                            source_refs=[model.SourceRef(material_id=mat.id, page=1)])
        pages = {(mat.id, 1): mat.pages[0]}
        self.assertEqual(binding(target, pages), (None, ""))
        target.anchor = "两端 f(a) = f(b)"
        self.assertIn("不一致", binding(target, pages)[1])

    def test_extraction_accepts_final_line_but_rejects_unshown_line(self):
        mat = frames()
        with patch.object(model, "complete", return_value=json.dumps(outline(1))):
            course = model.generate_project(model.Settings(), [mat])
        target = course._nodes_by_id()["tx"]
        for page in (1, 6):
            answer = json.dumps(dict(facts=[dict(id="condition", detail=BODY, text_lines=[1],
                                                 source=dict(material_id=mat.id, page=page))]))
            with patch.object(lesson_generation, "_complete_tiered", return_value=answer) as provider, \
                    patch.object(lesson_generation, "_generate_scripted_lesson", return_value=None) as write:
                def generate():
                    return lesson_generation._generate_lesson(
                        model.Settings(), "example", target, [mat], {}, stats=lesson_generation.LessonGenerationStats())
                if page == 1:
                    with self.assertRaisesRegex(model.ModelError, "出处校验"):
                        generate()
                    write.assert_not_called()
                else:
                    generate()
                    write.assert_called_once()
                    self.assertEqual(provider.call_count, 1)
                    self.assertEqual(write.call_args.args[4].facts[0].excerpt, "比较两种传输路径")


class ResumeOutline(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = Store(Path(tmp.name) / "test.sqlite3", database_url="")
        self.store.initialize()
        self.cfg = model.Settings(url="https://invalid.example", model="offline", database=self.store.path)
        self.mat = deck(BODY, "附加条件，等待时间需要大于一个时隙。", "例题，逐帧核对发送顺序。")

    def test_restart_resumes_latest_checked_patch_rebinds_and_clears_pending(self):
        def upload(learner, contents, stream=False):
            with TestClient(create_app(replace(self.cfg, chapters=model.ChapterCache()))) as client:
                return client.post("/api/projects" + ("/stream" if stream else ""),
                                   files={"files": ("deck.pdf", contents, "application/pdf")},
                                   headers={"X-Learner-Id": learner})

        with patch("knowterra.main.extract_document", return_value=("pdf", self.mat.pages)), \
                patch.object(model, "complete", side_effect=[
                    json.dumps(outline(1)), link(2), model.ModelError("offline", 503),
                    model.ModelError("other user", 503), model.ModelError("changed bytes", 503), link(3)
                ]) as provider:
            first = upload("alpha", b"original", stream=True)
            self.assertIn("待核来源编号 3", first.text)
            with self.store.connection() as db:
                self.assertEqual(db.execute("SELECT pending FROM outline_checkpoints").fetchone()["pending"], "[3]")
                self.assertFalse(db.execute("SELECT id FROM projects WHERE format='custom'").fetchone())
            self.assertEqual(upload("beta", b"original").status_code, 503)
            self.assertEqual(upload("alpha", b"changed").status_code, 503)
            for call in provider.call_args_list[3:5]:
                self.assertNotIn("补齐知识地图", call.args[1][0]["content"])
            result = upload("alpha", b"original")
            self.assertEqual(result.status_code, 201, result.text[:200])
            self.assertEqual(provider.call_count, 6)
            last = json.loads(provider.call_args.args[1][1]["content"])
            self.assertEqual(list(last["来源未归属"]), ["3"])
            project = result.json()
            refs = project["regions"][0]["nodes"][0]["source_refs"]
            self.assertEqual([r["page"] for r in refs], [1, 2, 3])
            self.assertEqual({r["material_id"] for r in refs}, {project["materials"][0]["id"]})
            with self.store.connection() as db:
                self.assertIsNone(db.execute("SELECT pending FROM outline_checkpoints").fetchone())

    def test_invalid_response_never_becomes_checkpoint_or_replaces_saved_map(self):
        cfg = replace(self.cfg, outline_store=self.store)
        with patch.object(model, "complete", return_value=json.dumps(outline(100))):
            with self.assertRaises(model.ModelError):
                model.generate_project(cfg, [self.mat])
        with self.store.connection() as db:
            self.assertFalse(db.execute("SELECT * FROM outline_checkpoints").fetchone())
        with patch.object(model, "complete", side_effect=[json.dumps(outline(1)), model.ModelError("stop", 503)]):
            with self.assertRaisesRegex(model.ModelError, "待核来源"):
                model.generate_project(cfg, [self.mat])
        with patch.object(model, "complete", return_value=json.dumps(outline(1, 2, 3))):
            with self.assertRaisesRegex(model.ModelError, "补图不可覆盖"):
                model.generate_project(cfg, [self.mat])
        with patch.object(model, "complete", return_value=link(2, 3)) as send:
            result = model.generate_project(cfg, [replace(self.mat, id="new")])
        self.assertEqual(send.call_count, 1)
        self.assertEqual({r.material_id for r in result._nodes_by_id()["tx"].source_refs}, {"new"})

    def test_expiry_and_model_change_force_fresh_outline(self):
        cfg = replace(self.cfg, outline_store=self.store)
        with patch.object(model, "complete", side_effect=[json.dumps(outline(1)), model.ModelError("stop", 503)]):
            with self.assertRaises(model.ModelError):
                model.generate_project(cfg, [self.mat])
        for fresh, elapsed in ((replace(cfg, model="new-model"), 0), (cfg, 86401)):
            import time
            with patch("knowterra.store.time", return_value=time.time() + elapsed), \
                    patch.object(model, "complete", return_value=json.dumps(outline(1, 2, 3))) as send:
                model.generate_project(fresh, [self.mat])
                self.assertEqual(send.call_count, 1)
                self.assertNotIn("补齐知识地图", send.call_args.args[1][0]["content"])
