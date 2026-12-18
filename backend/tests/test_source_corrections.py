"""Offline acceptance pairs for correction provenance and localized outline holds."""
from dataclasses import replace
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from knowterra import model
from knowterra.course_audit import course_audit
from knowterra.main import create_app
from knowterra.schema import ProjectDefinition
from knowterra.source_checks import outline_issue
from knowterra.source_corrections import corrections
from knowterra.teaching import can_teach, source_index
from test_semantic_outline import deck, draft, node


CFG = model.Settings(url="https://invalid.example", model="offline")
BODY = "比较相干光的传播路径"
EDIT = '第19题 “λ=0.5 μm”改成“λ=0.5 nm”'
MIXED = "本章作业\n课本241页：\n2, 4, 6, 8, 10, 11, 15, 19 (共8题)\n" + EDIT + (
    "\n注意\n\uf070下周三(12.9)交作业\n\uf070作业用A4纸, 不抄题, 有题号\n\uf070选择&填空题要有解题过程")
LONG = "请分别核对所用数据、适用范围和符号含义，再独立验算。" * 45


def course():
    return draft(dict(node("light", "相干光", [1]), anchor=BODY, teaching_role="lesson"))


def archive():
    return dict(source=2, role="administration", reason="交作业", quote="本章作业")


def build(mat, data):
    with patch.object(model, "complete", side_effect=[json.dumps(data)]):
        return model.generate_project(CFG, [mat])


class Corrections(TestCase):
    def test_mixed_homework_kept_verbatim_without_another_call_or_fake_lesson(self):
        mat = deck(BODY + LONG, MIXED)
        mat.pages[1].media = ["figure"]
        for data in (course(), dict(course(), archive=[archive()])):
            result = build(mat, data)
            saved = ProjectDefinition.model_validate_json(result.model_dump_json())
            c, = saved.source_corrections
            self.assertEqual((c.material_id, c.page, c.line, c.quote), ("intro", 2, 4, EDIT))
            self.assertEqual((c.before, c.after, c.status), ("λ=0.5 μm", "λ=0.5 nm", "review"))
            self.assertFalse(saved.reference_pages)
            self.assertEqual(list(saved._nodes_by_id()), ["light"])
            self.assertTrue(can_teach(saved._nodes_by_id()["light"]))
            audit = course_audit([mat], saved)
            self.assertEqual(audit["page_counts"], {"mapped": 1, "correction_pending": 1})
            self.assertEqual(audit["page_ledger"][1]["corrections"][0]["quote"], EDIT)

    def test_unseen_subject_multiple_edits_and_physical_identity(self):
        rows = corrections({5: (a := deck("勘误：v=9 m改为v=8 m\n第3题 R=1kΩ更正为R=2kΩ"), a.pages[0]),
                            8: (b := deck("第1行 abc改为abd", key="other"), b.pages[0])})
        self.assertEqual([(c.material_id, c.page, c.line, c.after) for c in rows],
                         [("intro", 1, 1, "v=8 m"), ("intro", 1, 2, "R=2kΩ"), ("other", 1, 1, "abd")])
        self.assertTrue(all(c.standalone for c in rows))

    def test_real_body_cannot_hide_behind_erratum_and_no_blind_identical_retry(self):
        for extra in ["\n定义：光程等于折射率乘以几何路程。", "\n试证明以下结论。", "\nΔE=hf"]:
            mat = deck(BODY, MIXED + extra)
            payload = dict(course(), archive=[archive()], source_corrections=[{"standalone": True}])
            with patch.object(model, "complete", side_effect=[
                    json.dumps(payload), json.dumps({"archive": [archive()]})]) as calls:
                with self.assertRaisesRegex(model.ModelError, "来源未归属.*2"):
                    model.generate_project(CFG, [mat])
            self.assertEqual(calls.call_count, 2)

    def test_corrective_patch_still_recovers_missing_teaching_source(self):
        mat = deck(BODY, MIXED + "\n光程差的计算条件")
        data = dict(course(), archive=[archive()])
        added = dict(node("path", "光程差", [2], parent="light"), anchor="光程差的计算条件", region="r")
        data["regions"][0]["nodes"][0]["level"] = "section"
        with patch.object(model, "complete", side_effect=[
                json.dumps(data), json.dumps({"add": [added]})]):
            result = model.generate_project(CFG, [mat])
        self.assertFalse(result.source_corrections[0].standalone)
        self.assertTrue(can_teach(result._nodes_by_id()["light"]))
        # The proof line is independent of the homework's changed wavelength.
        self.assertTrue(can_teach(result._nodes_by_id()["path"]))

    def test_mixed_page_lacking_independent_proof_or_reusing_corrected_value_is_held(self):
        mat = deck(MIXED + "\n" + BODY)
        for anchor, summary in [("", "相干光计算"), (BODY, "代入0.5 μm求结果"), ("第19题", LONG)]:
            data = draft(dict(node("a", "光程差", [1]), anchor=anchor, summary=summary))
            result = build(mat, data)
            self.assertFalse(can_teach(result._nodes_by_id()["a"]))

    def test_mixed_page_independent_anchor_and_same_number_in_different_file(self):
        a = deck(BODY + "\n" + EDIT)
        b = deck(BODY, key="other")
        tasks = draft(dict(node("light", "相干光", [1]), anchor=BODY, summary=LONG),
                      dict(node("wrong", "第19题波长", [1]), anchor=BODY, summary="λ=0.5 μm"),
                      dict(node("external", "第二讲", [2]), anchor=BODY))
        unit = model.Unit(None, {1: (a, a.pages[0]), 2: (b, b.pages[0])})
        with patch.object(model, "complete", side_effect=[json.dumps(tasks)]):
            result = model._request_outline(CFG, [], unit.pages, unit=unit)
            model._check_teaching(CFG, result, [a, b])
        self.assertEqual([can_teach(n) for n in result._nodes_by_id().values()], [True, False, True])
        self.assertEqual(len(result.source_corrections), 1)

    def test_chapter_merge_keeps_both_corrections_bound_to_their_respective_files(self):
        a, b = deck(BODY, MIXED), deck(BODY, "作业\n第5题 20Ω改为2Ω", key="other")
        cfg = model.Settings()
        with patch.object(model, "complete", side_effect=[json.dumps(course()), json.dumps(course()), "{}"]):
            result = model.generate_project(cfg, [a, b])
        self.assertEqual([(c.material_id, c.page, c.after) for c in result.source_corrections],
                         [("intro", 2, "λ=0.5 nm"), ("other", 2, "2Ω")])

    def test_normal_homework_and_condition_changes_do_not_become_errata(self):
        result = build(deck(BODY + LONG, "本章作业\n周三交作业"), dict(course(), archive=[archive()]))
        self.assertEqual([r.page for r in result.reference_pages], [2])
        self.assertFalse(result.source_corrections)
        mat = deck("第3题 若将速度改为5 m/s，时间如何变化？", "提交日期改为周三", "把 n 改为 2n",
                   "求导后系数应为 2", "第3题 若将电阻改为 3Ω")
        self.assertFalse(corrections(model._build_material_source_index([mat])[0]))

    def test_media_and_untrusted_payload_cannot_forge_coverage(self):
        for media in ("table", "formula", "unknown"):
            mat = deck(BODY, MIXED)
            mat.pages[1].media = [media]
            self.assertFalse(corrections(model._build_material_source_index([mat])[0])[0].standalone)
        forged = dict(course(), source_corrections=[dict(material_id="intro", page=2, line=1,
                                                       quote="x", before="1", after="2", standalone=True)])
        with patch.object(model, "complete", side_effect=[json.dumps(forged), "{}"]):
            with self.assertRaisesRegex(model.ModelError, "来源未归属"):
                model.generate_project(CFG, [deck(BODY, "另一道例题，计算干涉条纹")])


class FactHolds(TestCase):
    def test_planck_equivalence_variants_and_shared_slide(self):
        for h in ("4.14×10-25", "4.14×10^{-25}", "4.14×10⁻²⁵", "4.14e-25"):
            mat = deck("跃迁路径与能级差\n普朗克常数\nh=6.63×10-34 J·s\n=" + h + " eV·s")
            data = draft(dict(node("a", "能级差与波长", [1]), summary="由λ=hc/E计算波长"),
                         dict(node("b", "跃迁路径", [1]), summary=LONG))
            project = build(mat, data)
            self.assertIn("普朗克", project._nodes_by_id()["a"].teaching_reason)
            self.assertFalse(can_teach(project._nodes_by_id()["a"]))
            self.assertTrue(can_teach(project._nodes_by_id()["b"]))

    def test_no_hold_for_rounding_reduced_constant_and_explicit_counterexample(self):
        for h in ("h=6.63×10^-34 J·s=4.14×10^-15 eV·s", "h=4.13567e-15 eV s",
                  "约化普朗克常数 ℏ=1.055×10^-34 J·s", "错误写法 h=4.14×10^-25 eV·s"):
            data = draft(dict(node("a", "作用量", [1]), summary=LONG + h))
            self.assertTrue(can_teach(build(deck(h), data)._nodes_by_id()["a"]))

    def test_collision_equality_is_not_an_upper_bound(self):
        for initial, supplied, limit in [("−13.6", "12.6", "−1.0"), ("-8", "4.5", "-3.5")]:
            mat = deck(f"{supplied} eV 电子撞击。碰撞后 E ≤ {limit} eV")
            claim = f"初态{initial} eV吸收{supplied} eV后能量为{limit} eV"
            data = draft(dict(node("a", "碰撞", [1]), summary=claim))
            project = build(mat, data)
            held = project._nodes_by_id()["a"]
            self.assertFalse(can_teach(held))
            self.assertIn("上界", held.summary)
            self.assertNotIn(claim, held.summary)
            self.assertEqual(project.outline_decisions[-1]["previous_summary"], claim)
            for ok in [f"能量不超过{limit} eV，需核对离散能级", "若" + claim + "，则还需验证"]:
                held.summary = LONG + ok
                self.assertFalse(outline_issue(held, source_index([mat])))

    def test_api_upload_reload_audit_and_review_gate(self):
        mat = deck(BODY, MIXED, "光子能量与频率")
        data = course()
        data["regions"][0]["nodes"] += (dict(node("bad", "能量计算", [3]),
                                               summary="取h=4.14×10^-25 eV·s"),)
        with TemporaryDirectory() as tmp, patch("knowterra.main.extract_document", return_value=("pdf", mat.pages)), \
                patch.object(model, "complete", side_effect=[json.dumps(data)]) as calls:
            cfg = replace(CFG, database=Path(tmp) / "check.sqlite3")
            with TestClient(create_app(cfg)) as client:
                resp = client.post("/api/projects", files={"files": ("x.pdf", b"offline", "application/pdf")})
                self.assertEqual(resp.status_code, 201, resp.text[:150])
                url = "/api/projects/" + resp.json()["id"]
            with TestClient(create_app(cfg)) as client:
                payload = client.get(url).json()
                self.assertNotIn("10^-25", str(payload))
                self.assertEqual(payload["source_corrections"][0]["quote"], EDIT)
                self.assertFalse(payload["source_coverage"]["unmapped"])
                audit = client.get(url + "/knowledge-audit").json()
                self.assertEqual(audit["page_counts"]["correction_pending"], 1)
                self.assertEqual(client.post(url + "/nodes/bad/lesson-job").status_code, 422)
            self.assertEqual(calls.call_count, 1)
