"""Novel diagrams and deliberate mutations. No lesson samples or model traffic."""
import base64
from dataclasses import replace
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from PIL import Image, ImageDraw
from fastapi.testclient import TestClient

from knowterra import lesson_generation as gen, model
from knowterra.lesson_checks import inspect_page
from knowterra.lesson_derivations import derivation_error
from knowterra.lesson_media import bind_media
from knowterra.main import create_app
from knowterra.schema import LessonPage, Node, ProjectDefinition, SourcePage
from knowterra.source_checks import read_plot
from knowterra.store import MaterialRecord, Store


REF = dict(material_id="optics", page=1)
FORM = "横轴：时间（ms），纵轴：电压（mV），蓝色实线。\ny=2x-1 在 [0,2]"
LONG = "先把时间原点和读数单位标出来，再沿实线走到最后一个采样点。" * 60
JUMP = "满足收敛条件，对间断点 x0，则 f(x0) = 1 2[f(x− 0)+f(x+ 0)]。"
ODD = "bn = 2 π ˆ π −π f (x) sin nxdx"


def chart(scale=1, color="blue", other=False):
    im = Image.new("RGB", (400*scale, 300*scale), "white")
    pen = ImageDraw.Draw(im)
    for line in [(24, 150, 380, 150), (100, 12, 100, 272)]:
        pen.line(tuple(i*scale for i in line), "black", scale)
    pen.line(tuple(i*scale for i in (100, 180, 300, 60)), color, scale*2)
    if other:
        pen.line(tuple(i*scale for i in (100, 170, 300, 210)), "red", scale*2)
    buf = BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


def reading(**changes):
    data = dict(kind="chart", color="蓝", origin=[25, 50], endpoint=[75, 20], x_unit="ms", y_unit="mV")
    return dict(id="obs", kind="figure", source=REF, detail=LONG+"蓝线右端在横轴上方。",
                diagram={**data, **changes})


class SourceChecks(unittest.TestCase):
    def setUp(self):
        root = TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.cfg = model.Settings(database=Path(root.name)/"db", scripted_lessons=True, vision=True)
        self.dir = Path(root.name)/"course-assets"/"unit"/"optics"
        self.dir.mkdir(parents=True)
        self.node = Node(id="signal", title="读出曲线的变化", summary="按时间核对信号方向",
                         source_refs=[REF], source_pages=[1])
        self.page = SourcePage(number=1, text=FORM, media=["figure"])
        self.mat = MaterialRecord("optics", "experiments.pdf", "pdf", [self.page])
        (self.dir/"1.png").write_bytes(chart())

    def run_plan(self, fact, issue="", calls=1):
        preview = Mock()
        with patch.object(gen, "_complete_tiered", return_value=json.dumps({"facts": [fact]})) as send, \
                patch.object(gen, "_generate_scripted_lesson", return_value=None) as write:
            def launch():
                return gen._generate_lesson(self.cfg, "unit", self.node, [self.mat], {},
                                            stats=gen.LessonGenerationStats(), on_page_ready=preview)
            if issue:
                with self.assertRaisesRegex(gen.TeachingConflict, issue):
                    launch()
                write.assert_not_called()
                preview.assert_not_called()
            else:
                launch()
                write.assert_called_once()
            self.assertEqual(send.call_count, calls)

    def test_orthogonal_projection_mutations_and_long_correct_forms(self):
        for bad in [ODD, "bn=-1/π∫-ππ f(x)sin(nx)dx", "bn=1/π∫ππ f(x)sin(nx)dx",
                    r"b_n=\frac{2}{\pi}\int_{-\pi}^{\pi}f(x)\sin nx\,dx"]:
            self.assertTrue(derivation_error(bad), bad)
        for good in [ODD.replace("2 π", "1 π"), ODD.replace("−π", "0"),
                     r"a_n=\frac{2}{L}\int_0^L f(x)\cos(nπx/L)dx", "不能写成"+ODD]:
            self.assertIsNone(derivation_error(LONG+good))

    def test_point_value_needs_explicit_convention(self):
        self.assertIn("级数和", derivation_error(JUMP))
        self.assertIsNone(derivation_error(LONG + JUMP.replace("则", "另约定")))
        self.assertIsNone(derivation_error(LONG + JUMP.replace("f(x0)", "S(x0)")))

    def test_shared_page_review_is_scoped_and_precedes_cache(self):
        self.page.text = "伸缩变换\n" + JUMP
        self.node.title = "伸缩变换"
        course = ProjectDefinition.model_validate(dict(title="数学", description="学习变换", regions=[
            dict(id="a", title="区间", summary="复习", nodes=[self.node, self.node.model_copy(update={
                "id":"sum", "title":"间断点的收敛值"})])]))
        model._check_teaching(self.cfg, course, [self.mat])
        nodes = course._nodes_by_id()
        self.assertNotEqual(nodes["signal"].teaching_role, "review")
        self.assertEqual(nodes["sum"].teaching_role, "review")
        self.assertEqual(nodes["sum"].source_refs, self.node.source_refs)
        nodes["sum"].teaching_role = None
        cache = Mock()
        with self.assertRaisesRegex(gen.TeachingConflict, "级数和"):
            gen.generate_lesson(self.cfg, "unit", nodes["sum"], [self.mat], {}, evidence_store=cache)
        cache.lesson_cache.assert_not_called()

    def test_figure_pixels_and_independent_annotations(self):
        for scale in (1, 2, 3):
            raw = chart(scale)
            (self.dir/"1.png").write_bytes(raw)
            self.run_plan(reading())
            screen = LessonPage(id="demo", title="变化", introduction=LONG, sources=[REF])
            obs = gen.EvidenceFact(**reading())
            bind_media(screen, [obs], {("optics", 1): base64.b64encode(raw).decode()}, [])
            self.assertEqual(len(screen.images[0].notes), 2)
            self.assertFalse(inspect_page(screen, {}))
            screen.introduction = "蓝线右端在横轴下方。"
            self.assertIn("媒体冲突", str(inspect_page(screen, {})))

    def test_unseen_visual_only_blank_units_and_distractors(self):
        self.page.visual_only = True
        self.page.text = "只有图形"
        self.run_plan(reading(x_unit="", y_unit=""))
        self.run_plan(reading(), "单位")
        (self.dir/"1.png").write_bytes(chart(other=True))
        self.run_plan(reading(), "无法唯一", 0)
        (self.dir/"1.png").unlink()
        self.run_plan(reading(), "必要原图", 0)

    def test_missing_plot_and_budget_do_not_turn_into_a_text_claim(self):
        self.run_plan(reading())
        (self.dir/"1.png").unlink()
        self.run_plan(reading(), "关键图", 0)
        self.page.text = "电压测量"
        self.run_plan(dict(reading(), text_lines=[1]), "缺少对应原图")

    def test_retry_missing_asset_then_hold_only_conflicting_target(self):
        store = Store(self.cfg.database, database_url="")
        store.initialize()
        self.page.text = FORM.replace("2x", "-2x")
        course = ProjectDefinition.model_validate(dict(title="信号分析", description="复核测量", regions=[
            dict(id="a", title="电路", summary="复习", nodes=[self.node])]))
        pid = store.create_project(course, [self.mat])
        url = f"/api/projects/{pid}/nodes/signal"
        cfg = replace(self.cfg, url="https://invalid.example", model="offline")

        def target():
            return ProjectDefinition.model_validate_json(store.get_project(pid)["definition"])._nodes_by_id()["signal"]

        with patch.object(gen, "complete", side_effect=AssertionError("调用模型")) as send, \
                TestClient(create_app(cfg)) as client:
            first = client.post(url + "/lesson")
            self.assertEqual(first.status_code, 424, first.text[:200])
            self.assertIsNone(target().teaching_role)
            asset = self.dir.parent.parent/pid/"optics"/"1.png"
            asset.parent.mkdir(parents=True, exist_ok=True)
            asset.write_bytes(chart())
            second = client.post(url + "/lesson")
            self.assertEqual(second.status_code, 422, second.text[:200])
            self.assertEqual(target().teaching_role, "review")
            self.assertIn("题式", target().teaching_reason)
            self.assertIsNone(target().lesson)
            for endpoint in ["/practice/0", "/lesson-job"]:
                self.assertEqual(client.get(url+endpoint).status_code, 422)
            self.assertEqual(store.progress(pid), {})
            send.assert_not_called()

    def test_wrong_axis_unit_legend_position_or_detail(self):
        self.run_plan(reading())
        cases = [(reading(x_unit="mV", y_unit="ms"), "单位"), (reading(color="红"), "颜色"),
                 (reading(origin=[50, 50]), "坐标"), (reading(endpoint=[75, 80]), "坐标"),
                 (dict(reading(), detail="蓝线右端在横轴下方。"), "方位"),
                 (dict(reading(), detail="没有说明端点"), "方位"),
                 (dict(id="skip", kind="concept", source=REF, detail="概括", text_lines=[1]), "缺少对应")]
        for fact, issue in cases:
            with self.subTest(issue=issue):
                self.run_plan(fact, issue)

    def test_flipped_sign_formula_and_legends(self):
        self.run_plan(dict(reading(), detail="蓝线右端在横轴上方。y=2x-1 在 [0,2]"))
        self.run_plan(dict(reading(), detail="蓝线右端在横轴上方。y=2x+1 在 [0,2]"), "复算")
        self.page.text = FORM.replace("2x", "-2x")
        self.run_plan(reading(), "题式", 0)
        self.page.text = FORM.replace("蓝", "红")
        self.run_plan(reading(), "无法唯一", 0)
        self.assertIsNone(read_plot("not-a-png"))

    def test_matching_endpoints_cannot_hide_wrong_curvature(self):
        self.run_plan(reading())
        self.page.text = FORM.replace("2x-1", "x²-1")
        self.run_plan(reading(), "五处对照", 0)

    def test_unreadable_visual_only_no_prose_substitute(self):
        self.page.visual_only = True
        self.node.title = "结构关系"
        self.page.text = "图像"
        self.run_plan(reading(x_unit="", y_unit=""))
        (self.dir/"1.png").write_bytes(chart(other=True))
        self.run_plan(dict(id="f", source=REF, detail=LONG, kind="figure"), "纯图缺少")

    def test_preflight_units_and_structured_formula(self):
        self.page.text = LONG + "\n1 s = 1000 ms"
        self.run_plan(dict(id="u", source=REF, detail=LONG, text_lines=[2]))
        self.page.text = "1 s = 100 ms"
        self.run_plan(reading(), "时间", 0)
        self.node.title = "正弦系数"
        self.page.text = ODD
        self.run_plan(reading(), "得到 2", 0)
        self.page.text = ODD.replace("−π", "0")
        self.run_plan(dict(id="n", source=REF, detail=ODD, text_lines=[1]), "得到 2")
        self.run_plan(dict(id="n", source=REF, detail=LONG+self.page.text, text_lines=[1]))

    def test_disappearing_evidence_and_budget_overflow(self):
        self.mat.pages[:] = [SourcePage(number=i, text=LONG+"\n课件 3 / 16", media=["figure"]) for i in range(1,7)]
        self.node.source_refs = [model.SourceRef(material_id="optics", page=i) for i in range(1,7)]

        def select(marked):
            for i in range(1,7):
                image = Image.new("RGB", (400,300), "white")
                if i in marked:
                    ImageDraw.Draw(image).rectangle((80,20,160,90), fill="green")
                image.save(self.dir/f"{i}.png")
            return gen.collect_lesson_sources(self.cfg, "unit", self.node, [self.mat])[2]

        selected = select({5})
        self.assertIn(("optics",5), selected)
        self.assertIn(("optics",6), selected)
        self.assertEqual(len(selected), 4)
        with self.assertRaisesRegex(gen.TeachingConflict, "图组预算"):
            select({1, 2, 3, 4, 5})

    def test_repair_rechecks_original_before_resuming(self):
        self.node.lesson = gen._source_review_lesson(self.node, self.node.source_refs, [LONG], "复核")
        old = self.node.lesson
        script = dict(claim=old.goal, prereq=[], exit_hook="继续", beats=[
            dict(action=p.kind, purpose=p.title, source_refs=[REF]) for p in old.pages])
        saved = json.dumps(dict(facts=[reading()], checkpoint=dict(script=script)))
        with patch.object(gen, "_generate_scripted_lesson", return_value=old.model_copy(deep=True)) as writer:
            gen.repair_lesson_draft(self.cfg, "unit", self.node, [self.mat], {}, saved_plan=saved)
            self.page.text = FORM.replace("2x", "-2x")
            with self.assertRaisesRegex(gen.TeachingConflict, "题式"):
                gen.repair_lesson_draft(self.cfg, "unit", self.node, [self.mat], {}, saved_plan=saved)
            writer.assert_called_once()
