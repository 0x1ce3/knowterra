import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from knowterra import lesson_generation
from knowterra.main import create_app
from knowterra.model import Settings, route_settings
from knowterra.schema import LessonStatus, Node, SourcePage, SourceRef
from knowterra.store import MaterialRecord, Store


def _sample_node(material_id: str, page: int = 1) -> Node:
    return Node(
        id="tcp-cwnd",
        title="TCP 拥塞窗口控制",
        summary="理解慢开始与拥塞避免阶段拥塞窗口 cwnd 的增长规律与阈值切换条件。",
        level="leaf",
        source_refs=[SourceRef(material_id=material_id, page=page)],
        source_pages=[page],
    )


def _sample_material(material_id: str, page: int = 1) -> list[MaterialRecord]:
    return [
        MaterialRecord(
            id=material_id,
            filename="net.pptx",
            format="pptx",
            pages=[
                SourcePage(
                    number=page,
                    text=(
                        "TCP 拥塞控制通过拥塞窗口 cwnd 与慢开始门限 ssthresh 决定发送速率。\n"
                        "当 cwnd < ssthresh 时执行慢开始，每经过一个 RTT 拥塞窗口翻倍。\n"
                        "当 cwnd >= ssthresh 时转为拥塞避免，每经过一个 RTT 拥塞窗口线性加 1。\n"
                        "一旦发生超时重传，ssthresh 降为当前 cwnd 的一半，cwnd 重置为 1。"
                    ),
                )
            ],
        )
    ]


def _make_mock_responder(material_id: str, page: int, seen_models: list[str]):
    def fake_complete(settings: Settings, messages: list[dict]) -> str:
        seen_models.append(settings.model)
        system = messages[0]["content"]
        if "先提取微课证据" in system:
            return json.dumps({
                "facts": [
                    {
                        "id": "fact-1",
                        "kind": "concept",
                        "detail": "当 cwnd < ssthresh 时慢开始，每 RTT 翻倍。",
                        "source": {"material_id": material_id, "page": page},
                        "text_lines": [2],
                    },
                    {
                        "id": "fact-2",
                        "kind": "boundary",
                        "detail": "当 cwnd >= ssthresh 时转为拥塞避免，每 RTT 线性加 1。",
                        "source": {"material_id": material_id, "page": page},
                        "text_lines": [3],
                    },
                ],
                "prerequisites": ["往返时间 RTT"],
                "likely_confusions": ["在 cwnd 等于 ssthresh 时仍然翻倍"],
            }, ensure_ascii=False)
        if "微课脚本编辑" in system:
            return json.dumps({
                "claim": "拥塞窗口在未达门限时按轮翻倍，达到门限后改为每轮线性加一。",
                "prereq": ["往返时间 RTT"],
                "beats": [
                    {"action": "hook", "purpose": "引出窗口增长困惑", "source_refs": [{"material_id": material_id, "page": page}], "misconception": None, "fact_ids": []},
                    {"action": "formal", "purpose": "说明慢开始与拥塞避免规则", "source_refs": [{"material_id": material_id, "page": page}], "misconception": None, "fact_ids": ["fact-1"]},
                    {"action": "demo", "purpose": "按轮演示窗口变化", "source_refs": [{"material_id": material_id, "page": page}], "misconception": None, "fact_ids": ["fact-2"]},
                    {"action": "counter", "purpose": "反例暴露到达门限继续翻倍的错误", "source_refs": [{"material_id": material_id, "page": page}], "misconception": "误在门限处翻倍", "fact_ids": ["fact-2"]},
                    {"action": "close", "purpose": "收束增长条件", "source_refs": [{"material_id": material_id, "page": page}], "misconception": None, "fact_ids": []},
                ],
                "exit_hook": "学完能独立推算每一轮的拥塞窗口数值。",
                "next_node_id": None,
                "redundant_facts": [],
            }, ensure_ascii=False)
        if "独立解答一道选择题" in system:
            user = json.loads(messages[1]["content"])
            options = user["选项"]
            scope = {}
            if "本页讲解" in user:
                skill = next((name for token, name in (("车道", "情境迁移"), ("误判", "错误诊断"),
                                                       ("动作", "条件变化")) if token in user["题面"]), "基础运算")
                scope = dict(skill=skill, in_scope=True, evidence=user["本页讲解"][:24])
            return json.dumps({
                **scope,
                "verdicts": [
                    {"correct": idx == 0, "basis": "符合当前门限与增长规则。" if idx == 0 else "违背当前阶段增长规则。"}
                    for idx in range(len(options))
                ]
            }, ensure_ascii=False)
        if "独立核对预测题解析是否推出所选答案" in system:
            return json.dumps({"consistent": True, "basis": "算式与选项一致。"}, ensure_ascii=False)
        if "生成 2 组迁移测验" in system:
            q1 = {
                "question": "若 ssthresh=8 且当前 cwnd=4，经过 1 个正常 RTT 后拥塞窗口是多少？",
                "options": ["8", "5", "4"],
                "answer_index": 0,
                "explanation": "4 小于门限 8，处于慢开始阶段，经 1 个 RTT 翻倍到 8。",
                "review_page": "formal-2",
                "feedback": ["慢开始每轮翻倍，4 翻倍得 8。", "5 是误用线性加一。", "无丢包时窗口会继续增长。"],
            }
            q2 = {
                "question": "若 ssthresh=8 且当前 cwnd=8，经过 1 个正常 RTT 后拥塞窗口应执行什么动作？",
                "options": ["线性加一变为 9", "翻倍变为 16", "直接重置为 1"],
                "answer_index": 0,
                "explanation": "cwnd 达到门限 8 后进入拥塞避免，每 RTT 线性加 1。",
                "review_page": "demo-3",
                "feedback": ["达到门限执行拥塞避免，加一得 9。", "达到门限后不能再翻倍。", "未超时不会重置为 1。"],
            }
            q3 = {**q2, "question": "有人误判拥塞窗口在达到门限 8 后仍翻倍。下一轮应执行什么动作？"}
            q4 = {**q1, "question": "模拟车道照搬拥塞窗口规则，每轮无拥堵时按门限调整。门限为 8，当前放行 4 辆，下一轮放行几辆？"}
            return json.dumps({"practice": [[q1, q2], [q3, q4]]}, ensure_ascii=False)
        # Page writing
        user = json.loads(messages[1]["content"])
        purpose = user["本拍目标"]
        if "引出窗口增长困惑" in purpose:
            return json.dumps({
                "title": "发送窗口该翻倍还是加一",
                "introduction": "发送端刚开始每轮把发送量翻倍，如果一直翻倍下去，网络很快会被挤爆。发送量涨到什么位置应该踩刹车？",
                "claim": "发送速率增长到门限后必须从翻倍切换为慢速增长。",
                "fact_ids": [],
                "blocks": [
                    {"type": "text", "title": "持续翻倍会引发拥塞", "text": "假设初始窗口为 1，每轮翻倍会在几轮内暴涨。如果不设门限，路由器队列会迅速溢出并丢包。"},
                    {"type": "prediction", "title": "先判断第 3 轮窗口", "question": "若初始窗口为 1、门限为 8，当前窗口为 4，下一轮正常确认后窗口变为多少？", "options": ["8", "5"], "answer_index": 0, "explanation": "4 小于门限 8，仍处于翻倍阶段，下一轮变为 8。"},
                ],
            }, ensure_ascii=False)
        if "说明慢开始与拥塞避免规则" in purpose:
            return json.dumps({
                "title": "慢开始与门限切换规则",
                "introduction": "发送端用两个变量协同控制速率：当前拥塞窗口决定能发多少，门限决定何时从指数增长切到线性增长。",
                "claim": "未达门限时每轮翻倍，达到或超过门限时改为线性加一。",
                "fact_ids": ["fact-1"],
                "blocks": [
                    {"type": "text", "title": "慢开始阶段的定义与条件", "text": "慢开始是指当拥塞窗口小于门限时，每经过一个往返时间就让窗口翻倍，这样就能在链路空闲时快速探测可用带宽；只有满足窗口严格小于门限时才继续翻倍。"},
                    {"type": "diagram", "title": "两阶段切换流程", "layout": "flow", "items": [
                        {"title": "未达门限", "text": "执行慢开始，每轮窗口翻倍以快速探测带宽。"},
                        {"title": "达到门限", "text": "切入拥塞避免，每轮窗口仅加一以防过载。"},
                    ]},
                ],
            }, ensure_ascii=False)
        if "按轮演示窗口变化" in purpose:
            return json.dumps({
                "title": "按轮观察窗口越过门限",
                "introduction": "设门限为 4，初始窗口为 1，我们逐轮记录窗口如何从翻倍平稳过渡到加一，看看切换点具体发生在哪一轮。",
                "claim": "窗口等于门限的那一轮起不再翻倍，改为每轮加一。",
                "fact_ids": ["fact-2"],
                "blocks": [
                    {"type": "text", "title": "最小示例输入", "text": "设定初始拥塞窗口为 1，慢开始门限为 4，网络全程无丢包，逐轮观察窗口数值。"},
                    {"type": "steps", "title": "四轮窗口演进", "steps": [
                        {"title": "第 1 轮：1 到 2", "text": "当前窗口 1 小于门限 4，执行慢开始翻倍到 2。"},
                        {"title": "第 2 轮：2 到 4", "text": "当前窗口 2 仍小于门限 4，继续翻倍到达 4。"},
                        {"title": "第 3 轮：4 到 5", "text": "此时窗口已等于门限 4，转为拥塞避免，窗口加一变为 5。"},
                    ]},
                    {"type": "prediction", "title": "预测第 4 轮窗口", "question": "延续上例（门限为 4），当窗口为 5 且无丢包时，下一轮窗口是多少？", "options": ["6", "10"], "answer_index": 0, "explanation": "5 大于门限 4，继续线性加一得到 6。"},
                ],
            }, ensure_ascii=False)
        if "反例暴露" in purpose:
            return json.dumps({
                "title": "达到门限时不能再翻倍",
                "introduction": "最常见的错误是把相等当成小于：窗口刚碰到门限 4 时，又顺手做了一次翻倍，直接跳到 8。",
                "claim": "窗口等于门限时必须立刻切换线性增长，不能再翻倍。",
                "fact_ids": ["fact-2"],
                "blocks": [
                    {"type": "steps", "title": "错误做法：在门限处继续翻倍", "steps": [
                        {"title": "错误步骤", "text": "窗口到达 4 后没有检查等于门限的条件，错误地翻倍成 8。"},
                        {"title": "正确修正", "text": "一旦窗口大于或等于门限 4，就应改为加一得到 5。"},
                    ]},
                    {"type": "diagram", "title": "门限边界正误对照", "layout": "compare", "items": [
                        {"title": "误区做法", "text": "看到门限 4 仍执行翻倍，导致速率瞬间超载。"},
                        {"title": "正确做法", "text": "窗口等于 4 即触发拥塞避免，下一轮稳步增至 5。"},
                    ]},
                ],
            }, ensure_ascii=False)
        return json.dumps({
            "title": "用门限区分两类增长",
            "introduction": "回顾整节过程，决定窗口怎么变的关键只有一个：把当前窗口和门限做大小比较。",
            "claim": "比较当前窗口与门限即可唯一确定下一轮是翻倍还是加一。",
            "fact_ids": [],
            "blocks": [
                {"type": "text", "title": "可带走的判断条件", "text": "只要没有发生超时丢包，窗口严格小于门限时翻倍，窗口大于等于门限时每轮加一；一旦超时则门限减半、窗口归零重来。"},
                {"type": "text", "title": "接下来继续探索", "text": "掌握了无丢包时的增长切换后，接下来可以探索收到三个重复确认时的快重传与快恢复机制。"},
            ],
        }, ensure_ascii=False)

    return fake_complete


class MaaSRoutingAndCacheTests(unittest.TestCase):
    def test_multiline_formula_source_retains_long_proof_and_rejects_out_of_range_lines(self):
        cfg = Settings(scripted_lessons=True)
        for length, last, accepted in ((199, 9, True), (200, 9, True), (200, 10, False)):
            mats = _sample_material("m")
            mats[0].pages[0].text = "\n".join(["式" * length] * 9)
            fact = dict(id="eq", kind="formula", detail="逐行推导", source=dict(material_id="m", page=1),
                        text_lines=list(range(1, last + 1)))
            with patch.object(lesson_generation, "complete", return_value=json.dumps(dict(facts=[fact]))), patch.object(
                    lesson_generation, "_generate_scripted_lesson", return_value=lesson_generation.Lesson.model_construct(
                        pages=[], practice=[], status=LessonStatus.ready)) as writer:
                lesson_generation.generate_lesson(cfg, "x", _sample_node("m"), mats, {}, separate_practice=True)
            self.assertEqual(writer.called, accepted)
            if accepted:
                item = writer.call_args.args[4].facts[0]
                self.assertEqual((item.kind, item.method), ("concept", "formula"))
                self.assertEqual(item.excerpt, mats[0].pages[0].text)

    def test_route_settings_falls_back_to_primary_when_fast_model_unset(self):
        base = Settings(url="https://api.modelarts-maas.com/v2", model="strong-pro", fast_model="")
        self.assertFalse(base.fast_model_configured)
        self.assertEqual(route_settings(base, "fast").model, "strong-pro")
        self.assertEqual(route_settings(base, "strong").model, "strong-pro")

        tiered = Settings(url="https://api.modelarts-maas.com/v2", model="strong-pro", fast_model="fast-flash")
        self.assertTrue(tiered.fast_model_configured)
        self.assertEqual(route_settings(tiered, "fast").model, "fast-flash")
        self.assertEqual(route_settings(tiered, "strong").model, "strong-pro")

    def test_tiered_routing_and_cross_project_cache_hit(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "knowterra.sqlite3"
            store = Store(db_path)
            store.initialize()

            settings = Settings(
                url="https://api.modelarts-maas.com/v2",
                model="maas-strong-v1",
                fast_model="maas-fast-v1",
                database=db_path,
                scripted_lessons=True,
            )

            seen_a: list[str] = []
            node_a = _sample_node("mat-proj-a", page=1)
            mats_a = _sample_material("mat-proj-a", page=1)
            with patch("knowterra.lesson_generation.complete", side_effect=_make_mock_responder("mat-proj-a", 1, seen_a)), \
                 patch("knowterra.lesson_script.complete", side_effect=_make_mock_responder("mat-proj-a", 1, seen_a)):
                lesson_a = lesson_generation.generate_lesson(
                    settings, "proj-a", node_a, mats_a, {}, evidence_store=store,
                )

            self.assertEqual(lesson_a.status, LessonStatus.ready)
            self.assertFalse(lesson_a.generation_stats.cache_hit)
            self.assertGreater(lesson_a.generation_stats.strong_model_calls, 0)
            self.assertGreater(lesson_a.generation_stats.fast_model_calls, 0)
            self.assertIn("maas-strong-v1", seen_a)
            self.assertIn("maas-fast-v1", seen_a)

            # Second project with different project_id and material_id but identical slide content -> cache hit, 0 LLM calls.
            node_b = _sample_node("mat-proj-b", page=7)
            mats_b = _sample_material("mat-proj-b", page=7)
            with patch("knowterra.lesson_generation.complete", side_effect=AssertionError("should not call model")), \
                 patch("knowterra.lesson_script.complete", side_effect=AssertionError("should not call model")):
                lesson_b = lesson_generation.generate_lesson(
                    settings, "proj-b", node_b, mats_b, {}, evidence_store=store,
                )

            self.assertEqual(lesson_b.status, LessonStatus.ready)
            self.assertTrue(lesson_b.generation_stats.cache_hit)
            self.assertEqual(lesson_b.generation_stats.strong_model_calls, 0)
            self.assertEqual(lesson_b.generation_stats.fast_model_calls, 0)
            self.assertTrue(all(
                ref.material_id == "mat-proj-b" and ref.page == 7
                for page in lesson_b.pages for ref in page.sources
            ))
            # Remapped lesson passes full Node schema validation in Project B.
            validated = Node.model_validate({**node_b.model_dump(), "lesson": lesson_b.model_dump()})
            self.assertEqual(validated.lesson.status, LessonStatus.ready)

            # bypass_cache=True skips cache and invokes models again.
            seen_bypass: list[str] = []
            with patch("knowterra.lesson_generation.complete", side_effect=_make_mock_responder("mat-proj-b", 7, seen_bypass)), \
                 patch("knowterra.lesson_script.complete", side_effect=_make_mock_responder("mat-proj-b", 7, seen_bypass)):
                lesson_bypass = lesson_generation.generate_lesson(
                    settings, "proj-b", node_b, mats_b, {}, evidence_store=store, bypass_cache=True,
                )
            self.assertFalse(lesson_bypass.generation_stats.cache_hit)
            self.assertGreater(len(seen_bypass), 0)

    def test_partial_lesson_is_never_cached(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "knowterra.sqlite3"
            store = Store(db_path)
            store.initialize()
            settings = Settings(
                url="https://api.modelarts-maas.com/v2",
                model="maas-strong-v1",
                database=db_path,
                scripted_lessons=True,
            )
            node = _sample_node("mat-fail", page=1)
            mats = _sample_material("mat-fail", page=1)
            with patch("knowterra.lesson_generation.complete", side_effect=lesson_generation.ModelError("timeout", 504)):
                lesson = lesson_generation.generate_lesson(settings, "proj-fail", node, mats, {}, evidence_store=store)
            self.assertEqual(lesson.status, LessonStatus.partial)
            fp, _, _ = lesson_generation._lesson_content_fingerprint(settings, node, mats, separate_practice=False)
            self.assertIsNotNone(fp)
            self.assertIsNone(store.lesson_cache(fp))

    def test_status_endpoint_reports_fast_model_configured(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = create_app(Settings(
                url="https://api.modelarts-maas.com/v2",
                model="maas-strong",
                fast_model="maas-fast",
                database=Path(tmp) / "knowterra.sqlite3",
            ))
            with TestClient(app) as client:
                response = client.get("/api/status")
                self.assertEqual(response.status_code, 200)
                data = response.json()
                self.assertTrue(data["model_configured"])
                self.assertTrue(data["fast_model_configured"])


if __name__ == "__main__":
    unittest.main()
