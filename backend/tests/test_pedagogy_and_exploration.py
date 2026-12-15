import json
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.knowterra import lesson_generation as generation
from backend.knowterra.main import create_app
from backend.knowterra.model import Settings
from backend.knowterra.schema import Lesson, Node, ProjectDefinition, SourcePage, SourceRef
from backend.knowterra.store import MaterialRecord, Store


REF = SourceRef(material_id="slides", page=1)
SETTING = Settings(url="http://model.invalid/v1", model="mock", scripted_lessons=True)
SOURCE = "拥塞窗口控制网络中尚未确认的数据量。遇到拥塞应减小窗口。"


def node(identifier, level="leaf", parent=None, **kwargs):
    return Node(id=identifier, title=kwargs.pop("title", identifier), summary="核对机制与条件。",
                source_refs=[REF], level=level, parent_id=parent, **kwargs)


def project(groups, edges=()):
    return ProjectDefinition.model_validate({
        "title": "课程", "description": "沿课件顺序学习。",
        "regions": [{"id": name, "title": name, "summary": "本区域学习路线。", "nodes": nodes}
                    for name, nodes in groups],
        "edges": [{"source": source, "target": target, "label": "先修"} for source, target in edges],
    })


def material(text=SOURCE):
    return MaterialRecord("slides", "课件.pdf", "pdf", [SourcePage(number=1, text=text)])


class TutorAndExplorationAPITests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.database = Path(tmp.name) / "study.sqlite3"
        self.store = Store(self.database)
        self.store.initialize()
        self.settings = Settings(url=SETTING.url, model=SETTING.model, database=self.database)

    def test_tutor_uses_page_evidence_and_wrong_answer_then_switches_after_two_turns(self):
        lesson = Lesson.model_validate({
            "goal": "用拥塞信号判断窗口调整方向。", "first_practice_revision": 1,
            "pages": [
                {"id": "scene", "kind": "hook", "title": "网络场景", "claim": "拥塞会增加排队。",
                 "introduction": "先定位现象。"},
                {"id": "window", "kind": "formal", "title": "净窗口", "claim": "拥塞时缩小窗口。",
                 "introduction": "看发送端的调整。"},
                {"id": "close", "kind": "close", "title": "核对结论", "claim": "把拥塞与丢包条件分开。",
                 "introduction": "对照输入条件。"},
            ],
            "practice": [[{
                "question": "检测到拥塞时，拥塞窗口往哪边调？", "options": ["增大窗口", "减小窗口"],
                "answer_index": 1, "explanation": "减小窗口能降低网络中的在途数据量。",
                "review_page": "window", "feedback": ["拥塞时增大会推高在途量。", "减小能限制在途量。"],
            }]],
        })
        definition = project([("region", [node("tcp", title="拥塞控制", lesson=lesson)])])
        pid = self.store.create_project(definition, [material()])
        plan = {"facts": [{"id": "rule", "kind": "concept", "detail": SOURCE, "source": REF.model_dump(),
                           "text_lines": [1]}], "likely_confusions": ["把拥塞窗口当成接收窗口。"]}
        self.store.save_lesson_evidence(pid, "tcp", "old", "{}")
        self.store.save_lesson_evidence(pid, "tcp", "new", json.dumps(plan, ensure_ascii=False))
        self.store.save_lesson_attempt(pid, "tcp", 0, [{
            "correct": False, "selected_option": 0, "answer_index": 1, "review_page": "window", "hint": "旧版错因。",
        }], revision=0)

        with patch("backend.knowterra.model.complete", return_value='{"text":"核对窗口变化。","citations":[1,999]}') as call:
            with TestClient(create_app(self.settings)) as client:
                result = client.post(f"/api/projects/{pid}/nodes/tcp/practice/0", json={"options": [0]})
                self.assertEqual(result.status_code, 200, result.text)
                self.assertNotIn("question", result.json()["result"][0])
                sessions = f"/api/projects/{pid}/sessions"
                sid = client.post(sessions).json()["id"]
                url = f"{sessions}/{sid}/messages"
                queries = ["我刚才为什么选错了？", "不要直接给答案，先给提示。", "能再帮我看一下吗？"]
                for index, question in enumerate(queries):
                    response = client.post(url, json={"node_id": "tcp", "page_id": "window", "question": question})
                    self.assertEqual(response.status_code, 200, response.text)
                    refs = response.json()["assistant_message"]["citations"]
                    self.assertEqual([citation["page"] for citation in refs], [1])
                    messages = call.call_args.args[1]
                    self.assertIn("苏格拉底式引导" if index < 2 else "直答模式", messages[0]["content"])
                supplied = call.call_args_list[0].args[1][-1]["content"]
                context = json.loads(supplied.split("教学记录（资料）：", 1)[1].split("\n\n[来源", 1)[0])
                self.assertEqual(context["facts"][0]["detail"], SOURCE)
                self.assertEqual(context["likely_confusions"], ["把拥塞窗口当成接收窗口。"])
                self.assertEqual(context["goal"], lesson.goal)
                self.assertEqual(context["claims"], [{"page_id": "window", "claim": "拥塞时缩小窗口。"}])
                recent, stale = context["recent_wrong_answers"]
                self.assertEqual(recent["selected_option_text"], "增大窗口")
                self.assertEqual(recent["question"], lesson.practice[0][0].question)
                self.assertEqual(recent["hint"], "拥塞时增大会推高在途量。")
                self.assertEqual(stale, {"stale": True, "review_page": "window"})
                self.assertNotIn("旧版错因", supplied)
                client.post(url, json={"node_id": "tcp", "page_id": "window", "question": "只给提示"})
                self.assertIn("苏格拉底式引导", call.call_args.args[1][0]["content"])
                self.assertEqual(client.post(url, json={"node_id": "tcp", "page_id": "gone", "question": "是什么"}).status_code, 409)

                sid = client.post(sessions).json()["id"]
                response = client.post(f"{sessions}/{sid}/messages", json={"node_id": "tcp", "question": "请给完整解析。"})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertIn("直答模式", call.call_args.args[1][0]["content"])
                self.assertIn("拥塞会增加排队", call.call_args.args[1][-1]["content"])

    def test_sessions_are_learner_scoped(self):
        pid = self.store.create_project(project([("region", [node("plain")])]), [material()])
        with TestClient(create_app(self.settings)) as client:
            base = f"/api/projects/{pid}/sessions"
            url = base + "/" + client.post(base, headers={"X-Learner-Id": "a"}).json()["id"]
            self.assertEqual(client.get(base).json(), [])
            self.assertEqual(client.get(url).status_code, 404)
            self.assertEqual(client.patch(url, json={"title": "改名"}).status_code, 404)
            self.assertEqual(client.delete(url).status_code, 404)
            self.assertEqual(client.post(url+"/messages", json={"question": "追问"}).status_code, 404)
            self.assertEqual(client.get(url, headers={"X-Learner-Id": "a"}).status_code, 200)

    def test_grounding_rejects_swapped_quotes_and_partial_support(self):
        from backend.knowterra.model import _grounded_reply
        one, two = material(), material()
        two = MaterialRecord("other", "另一份.pdf", "pdf", two.pages)
        windows = {1: "频度看出现样方数", 2: "密度看个体总数"}
        refs = {1: (one, one.pages[0]), 2: (two, two.pages[0])}
        points = [dict(text=text+"。", source=i, quote=text) for i, text in windows.items()]
        def answer(rows):
            return _grounded_reply({"points": rows}, refs, windows, {"id": "formal"})
        good = answer(points)
        self.assertEqual([r.material_id for r in good.citations], [one.id, two.id])
        self.assertEqual(good.citations[0].lesson_page_id, "formal")
        for change in [dict(source=1), dict(quote="编造出来"), dict(text="第一句。第二句。")]:
            blocked = answer([points[0], dict(points[1], **change)])
            self.assertFalse(blocked.citations)
            self.assertIn("没有足够", blocked.text)

    def test_missing_and_invalid_pedagogy_records_do_not_prevent_tutoring(self):
        pid = self.store.create_project(project([("region", [node("plain")])]), [material()])
        self.store.save_lesson_evidence(pid, "plain", "broken", "malformed")
        with self.store.connection() as db:
            db.execute("INSERT INTO lesson_attempts (project_id,node_id,set_index,result) VALUES (?,?,?,?)",
                       (pid, "plain", 0, "malformed"))
        with patch("backend.knowterra.model.complete", return_value='{"text":"从课件线索开始。","citations":[1]}') as call:
            with TestClient(create_app(self.settings)) as client:
                url = f"/api/projects/{pid}/sessions"
                sid = client.post(url).json()["id"]
                reply = client.post(f"{url}/{sid}/messages", json={"node_id": "plain", "question": "先看哪里？"})
                self.assertEqual(reply.status_code, 200, reply.text)
                self.assertNotIn("教学记录（资料）", call.call_args.args[1][-1]["content"])

    def test_project_aggregates_by_descendants_and_exports_cross_scope_links(self):
        a = [node("d1", "domain"), node("c1", "chapter", "d1"), node("s1", "section", "c1"),
             node("l1", parent="s1"), node("l2", parent="s1"), node("c2", "chapter", "d1"),
             node("s2", "section", "c2"), node("l3", parent="s2"), node("flat-a")]
        b = [node("d2", "domain"), node("c3", "chapter", "d2"), node("s3", "section", "c3"),
             node("l4", parent="s3"), node("flat-b")]
        definition = project([("region-a", a), ("region-b", b)], [
            ("l1", "l2"), ("l2", "l3"), ("l3", "l4"), ("flat-a", "flat-b"),
        ])
        pid = self.store.create_project(definition, [material()])
        self.store.save_lesson_attempt(pid, "l1", 0, [{"correct": False}, {"correct": True}, {"correct": False}])
        self.store.save_lesson_attempt(pid, "l1", 0, [{"correct": True}])
        with self.store.connection() as db:
            db.execute("INSERT INTO lesson_attempts (project_id,node_id,set_index,result) VALUES (?,?,?,?)",
                       (pid, "l2", 0, '[{"correct":false},{"correct":true}]'))
        self.store.update_progress(pid, "l2", "mark")
        self.store.update_progress(pid, "l3", "answer", True)
        with TestClient(create_app(self.settings)) as client:
            output = client.get(f"/api/projects/{pid}").json()
        self.assertEqual(output["progress"]["l1"]["mastered"], True)
        nodes = {item["id"]: item for region in output["regions"] for item in region["nodes"]}
        self.assertEqual(nodes["l1"]["weak_count"], 2)
        self.assertEqual(nodes["l2"]["weak_count"], 1)
        self.assertEqual(nodes["l3"]["weak_count"], 0)
        summary = output["exploration_summary"]
        self.assertAlmostEqual(summary["overall_explored_rate"], 3 / 14)
        self.assertAlmostEqual(summary["overall_mastered_rate"], 2 / 14)
        self.assertEqual(summary["by_node"]["s1"], {
            "explored_rate": 1.0, "mastered_rate": .5, "weak_count": 3, "descendant_count": 2,
        })
        self.assertEqual(summary["by_node"]["c1"]["descendant_count"], 3)
        self.assertEqual(summary["by_node"]["d1"]["descendant_count"], 7)
        self.assertAlmostEqual(summary["by_node"]["d1"]["explored_rate"], 3 / 7)
        self.assertEqual(summary["by_node"]["d2"]["explored_rate"], 0)
        self.assertEqual([(link["source"], link["target"], link["source_scope"]["level"])
                          for link in output["cross_links"]],
                         [("l2", "l3", "chapter"), ("l3", "l4", "domain"), ("flat-a", "flat-b", "region")])
        self.assertEqual(output["cross_links"][1]["target_scope"]["id"], "d2")


class CourseImageRegistryTests(unittest.TestCase):
    def test_only_matching_sha_runs_transcript_hook_and_registry_can_be_disabled(self):
        image = b"offline image fixture"
        transcript = "人工核对的图中文字。"
        signature = sha256(image).hexdigest()
        hook = generation.CourseImageHook(source=("slides", 1), transcript=transcript,
                                          extraction_guidance="\\n校准图中编号。")
        with TemporaryDirectory() as tmp:
            location = Path(tmp) / "course-assets" / "course" / "slides" / "1.png"
            location.parent.mkdir(parents=True)
            location.write_bytes(image)
            settings = Settings(url=SETTING.url, model=SETTING.model, scripted_lessons=True, vision=True,
                                database=Path(tmp) / "study.sqlite3")
            fixture = {"facts": [{"id": "rule", "detail": SOURCE, "source": REF.model_dump(), "text_lines": [1]}]}
            valid = Lesson(pages=[{"id": "legacy", "title": "核对内容", "introduction": "先核对出处。"}])
            for hooks, expected in (({}, False), ({"different": hook}, False), ({signature: hook}, True)):
                with self.subTest(expected=expected, hooks=hooks):
                    with (patch.object(generation, "COURSE_IMAGE_HOOKS", hooks),
                          patch.object(generation, "complete", return_value=json.dumps(fixture)) as request,
                          patch.object(generation, "_generate_scripted_lesson", return_value=valid) as compose):
                        generation.generate_lesson(settings, "course", node("tcp"), [material()], {})
                    prompt = request.call_args.args[1][0]["content"]
                    self.assertEqual("校准图中编号" in prompt, expected)
                    snippets = compose.call_args.args[6]
                    self.assertEqual(transcript in snippets[("slides", 1)], expected)


    def test_reviewed_code_and_source_repair_use_only_the_active_hook(self):
        hook = next(hook for hook in generation.COURSE_IMAGE_HOOKS.values() if hook.code_text)
        source = SourceRef(material_id=hook.source[0], page=hook.source[1])
        plan = generation.EvidencePlan(facts=[
            generation.EvidenceFact(id="code", source=source, kind="code", detail="核对原代码。"),
        ])
        snippets = {hook.source: hook.transcript}
        draft = {"code": {"source": hook.code_alias, "source_lines": [1, 2]}}
        for active in ({}, {hook.source: hook}):
            with self.subTest(active=bool(active)):
                page = generation.LessonPage(id="formal", title="原代码", introduction="逐行核对。", sources=[source])
                generation._attach_evidence_code({"formal": page}, {"code": "formal"}, plan, snippets, active)
                fixed, _ = generation.repair_page_shape(draft, snippets, active)
                if active:
                    self.assertEqual(page.code.text, hook.code_text)
                    self.assertEqual(page.code.notes[0].line, hook.code_note[0])
                    self.assertEqual(fixed["code"]["source"], source.model_dump())
                    self.assertEqual(fixed["code"]["text"], hook.code_text)
                    self.assertNotIn("source_lines", fixed["code"])
                else:
                    self.assertIsNone(page.code)
                    self.assertEqual(fixed, draft)


class CrossSubjectGenerationTests(unittest.TestCase):
    def test_tcp_congestion_and_page_table_translation_complete_with_hooks_disabled(self):
        subjects = [
            ("tcp", "TCP 拥塞控制", "拥塞窗口", SOURCE, "遇到拥塞，应减小拥塞窗口。",
             [("有拥塞信号时拥塞窗口应怎样调整？", ["保持不变", "减小", "增大"], 1),
              ("拥塞窗口约束哪一类数据？", ["磁盘待写数据", "在途未确认数据", "应用读缓冲"], 1),
              ("窗口上限为 4 段，且已有 4 段未确认，新数据可再发几段？拥塞窗口按段计。",
               ["0 段", "1 段", "4 段"], 0),
              ("把拥塞窗口用于仓库，最多有三箱未签收，已经有两箱未签收。还可再发几箱？", ["三箱", "两箱", "一箱"], 2)]),
            ("paging", "操作系统页表地址翻译", "页内偏移", "页表转换虚拟页号，页内偏移保持不变。",
             "页表只转换页号，页内偏移保持不变。",
             [("页表转换虚拟页号后，页内偏移怎样变化？", ["加一", "保持不变", "归零"], 1),
              ("页内偏移是 7，翻译为物理地址后偏移是多少？", ["0", "7", "8"], 1),
              ("物理页框号为 2，页大小为 16 字节，页内偏移为 3，物理地址是多少？", ["35", "19", "32"], 0),
              ("搬书架时把架号当页号、层号当页内偏移。照此规则换架，应该只替换什么？", ["层号", "整个编号", "架号"], 2)]),
        ]
        for identifier, title, word, source, claim, examples in subjects:
            with self.subTest(subject=title):
                subject = node(identifier, title=title)
                actions = ("hook", "formal", "demo", "close")
                script = {"claim": claim, "prereq": [], "exit_hook": "尝试用新的输入核对。",
                          "beats": [{"action": action, "purpose": action, "source_refs": [REF.model_dump()],
                                     "fact_ids": [] if action in {"hook", "close"} else ["core"]} for action in actions]}
                questions = [
                    {"question": text if word in text else f"关于{word}，{text}", "options": options,
                     "answer_index": correct, "explanation": claim, "review_page": "formal-2",
                     "feedback": [f"核对「{option}」是否符合条件。{claim}" for option in options]}
                    for text, options, correct in examples
                ]
                answers = {tuple(q["options"]): q["answer_index"] for q in questions}
                written = []

                def complete(_settings, messages):
                    prompt = messages[0]["content"]
                    if prompt == generation.EXTRACTION:
                        return json.dumps({"facts": [{"id": "core", "detail": source, "source": REF.model_dump(),
                                                      "text_lines": [1]}], "likely_confusions": ["混淆规则与输入。"]})
                    if prompt.startswith(generation._PAGE_FORMAT):
                        payload = json.loads(messages[1]["content"])
                        written.append(payload["本拍目标"])
                        return json.dumps({"title": title, "claim": claim, "introduction": "先核对可靠的输入条件。",
                                           "blocks": [{"type": "text", "title": word, "text": source}],
                                           "fact_ids": [fact["id"] for fact in payload["本拍核对事实"]]})
                    if prompt == generation._PRACTICE_AUDIT:
                        options = json.loads(messages[1]["content"])["选项"]
                        skill = ["条件变化", "概念辨析", "基础运算", "情境迁移"][list(answers).index(tuple(options))]
                        return json.dumps({"skill": skill, "in_scope": True, "evidence": source[:20],
                                           "verdicts": [{"correct": i == answers[tuple(options)], "basis": claim}
                                                        for i in range(len(options))]})
                    self.assertIn("2 组迁移测验", prompt)
                    return json.dumps({"practice": [questions[:2], questions[2:]]})

                with (patch.object(generation, "COURSE_IMAGE_HOOKS", {}),
                      patch.object(generation, "complete", side_effect=complete),
                      patch("backend.knowterra.lesson_script.complete", return_value=json.dumps(script)) as planner):
                    result = generation.generate_lesson(SETTING, "course", subject, [material(source)], {})
                planner.assert_called_once()
                self.assertEqual(written, list(actions))
                self.assertEqual(result.status.value, "ready", result.review_flags)
                self.assertTrue(all(not page.placeholder and page.blocks for page in result.pages))
                self.assertEqual([len(group) for group in result.practice], [2, 2])
                self.assertEqual(result.generation_stats.feedback_coverage, 1.0)
                self.assertEqual(result.generation_stats.assembly_retries, 0)
