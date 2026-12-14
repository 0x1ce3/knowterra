import base64
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from threading import Event, Thread
from time import monotonic, sleep
from unittest.mock import patch

from fastapi.testclient import TestClient
from pptx import Presentation
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from backend.knowterra import lesson_generation
from backend.knowterra.main import create_app
from backend.knowterra.model import ModelError, Settings
from backend.knowterra.schema import ProjectDefinition
from backend.knowterra.store import Store


def pdf_fixture(with_text=True):
    writer = PdfWriter()
    writer.add_blank_page(400, 300)
    page = writer.add_blank_page(400, 300)
    if with_text:
        font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"), NameObject("/BaseFont"): NameObject("/Helvetica")})
        page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})})
        stream = DecodedStreamObject()
        stream.set_data(b"BT /F1 12 Tf 20 180 Td (A binary tree can have two children.) Tj ET")
        page[NameObject("/Contents")] = stream
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def pptx_fixture():
    presentation = Presentation()
    presentation.slides.add_slide(presentation.slide_layouts[6])
    slide = presentation.slides.add_slide(presentation.slide_layouts[0])
    slide.shapes.title.text = "A binary tree can have two children."
    output = BytesIO()
    presentation.save(output)
    return output.getvalue()


def make_world(source_pages):
    return {
        "title": "二叉树工程",
        "description": "关于树和遍历的知识图谱。",
        "regions": [{"id": "trees", "title": "树", "summary": "认识树。", "nodes": [{
            "id": "binary-tree", "title": "二叉树", "summary": "每个节点最多两个孩子。",
            "source_pages": source_pages, "blocks": [
                {"type": "text", "title": "定义", "text": "二叉树的子节点数量有上限。"},
                {"type": "diagram", "title": "子节点的位置", "layout": "compare", "items": [
                    {"title": "左孩子", "text": "占用左侧位置。"},
                    {"title": "右孩子", "text": "占用右侧位置。"},
                ]},
            ],
            "quiz": {"question": "最多有几个孩子？", "options": ["1 个", "2 个"], "answer_index": 1, "explanation": "每个节点最多两个孩子。"},
        }]}],
    }


class ModelStub(BaseHTTPRequestHandler):
    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.requests.append((self.path, self.headers.get("Authorization"), request))
        messages = request["messages"]
        context = messages[-1]["content"]
        if "先提取微课证据" in messages[0]["content"]:
            entry = messages[1]["content"]
            task = json.loads(entry[0]["text"] if isinstance(entry, list) else entry)
            source = task["课件依据"][0]
            ref = {key: source[key] for key in ("material_id", "page")}
            anchor = {"excerpt": "课件没有这句文字"} if getattr(self.server, "invent_evidence", False) else {
                "text_lines": [len(source["lines"]) + 1 if getattr(self.server, "invent_line", False) else 1]
            }
            content = {"facts": [{"id": "children", "detail": "根据直接相连的边判断孩子。", "source": ref, **anchor}]}
            if "text_lines" in anchor:
                fact = content["facts"][0]
                fact["source"] = {**ref, "text_lines": fact.pop("text_lines")}
            if isinstance(entry, list):
                content["facts"].append({"id": "figure", "kind": "figure", "detail": "原图中的孩子位置。",
                                         "diagram": {"kind": "tree", "root": "A", "children": {"A": [None, None]},
                                                     "points": {"A": [45, 30]}},
                                         "source": ref, "excerpt": " "})
        elif "重构为可以自学的理工科微课" in messages[0]["content"]:
            entry = messages[1]["content"]
            task = json.loads(entry[0]["text"] if isinstance(entry, list) else entry)
            ref = {key: task["课件依据"][0][key] for key in ("material_id", "page")}
            if getattr(self.server, "invent_lesson_source", False):
                ref["page"] = 99
            has_images = bool(task["随附图像"])
            content = {
                "goal": "能判定二叉树的直接子结点。",
                "pages": [
                    {"id": "why", "stage": "why", "title": "先找直接孩子", "introduction": "先看哪些结点直接相连。", "sources": [ref]},
                    {"id": "rule", "stage": "what", "title": "直接孩子怎么找", "introduction": "只沿一条边找下一层。", "sources": [ref]},
                    {"id": "experiment", "stage": "interact", "title": "还原孩子列表", "introduction": "按直接连线点名。", "sources": [ref],
                     "blocks": [{"type": "tree-representation", "title": "点名", "root": "A",
                                 "children": {"A": ["B"], "B": []}, "challenge_node": "A"},
                                {"type": "prediction", "title": "先猜这一层", "question": "沿一条边从 A 能到谁？",
                                 "options": ["B", "A"], "answer_index": 0, "explanation": "边 A→B 直接相连。"},
                                *([{"type": "images", "images": [
                                    {"source": f"{ref['material_id']}#page={ref['page']}", "caption": "原课件图"}
                                ]}]
                                  if has_images else [])]},
                    {"id": "review", "stage": "warning", "title": "区分孩子和后代", "introduction": "沿两条边才到的是后代。", "sources": [ref]},
                ],
                "coverage": {} if getattr(self.server, "omit_coverage", False) else {
                    "children": "rule", **({"figure": "experiment"} if has_images else {})
                },
                "practice": [[{"question": "A 的直接孩子是谁？", "options": ["B", "A"], "answer_index": 0,
                               "explanation": "从 A 只沿一条边到 B。", "review_page": "experiment",
                               "feedback": [None, "根不属于自己的孩子。"]}]],
            }
        elif "教育内容编辑" in messages[0]["content"]:
            if "[来源 1｜" in context and "[来源 2｜" in context:
                content = make_world([1, 2])
            elif "[来源 2]" in context:
                content = make_world([2])
            else:
                content = {"unexpected": True}
        elif "太阳" in context:
            content = {"text": "当前资料没有足够信息回答这个问题。", "citations": []}
        elif "[来源 1｜" in context:
            content = {"text": "二叉树的每个节点最多有两个孩子。", "citations": [1, 2, 99]}
        else:
            content = {"text": "二叉树的每个节点最多有两个孩子。", "citations": [2, 99, 2]}
        reply = json.dumps({"choices": [{"message": {"content": json.dumps(content, ensure_ascii=False)}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(reply)))
        self.end_headers()
        self.wfile.write(reply)

    def log_message(self, *_):
        pass


class DemoTests(unittest.TestCase):
    def test_bst_lesson_stays_readable_during_practice_failure_and_checks_answers(self):
        map_data = make_world([2])
        map_data["title"] = "4.1 二叉搜索树"
        map_node = map_data["regions"][0]["nodes"][0]
        map_node.update(title="删除有两个孩子的结点", blocks=[], quiz=None)

        cases = [
            {"keys": [41, 30, 50, 45], "target": 41, "options": [30, 45, 50], "answer_index": 1},
            {"keys": [20, 10, 30, 25], "target": 20, "options": [30, 10, 25], "answer_index": 2},
            {"keys": [60, 40, 80, 70], "target": 60, "options": [70, 40, 80], "answer_index": 0},
        ]
        wrong = [{**cases[0], "answer_index": 0}, *cases[1:]]

        with ThreadingHTTPServer(("127.0.0.1", 0), ModelStub) as provider:
            provider.requests = []
            worker = Thread(target=provider.serve_forever, daemon=True)
            worker.start()
            settings = Settings(url=f"http://127.0.0.1:{provider.server_port}/v1",
                                model="mock", database=self.database)
            try:
                with TestClient(create_app(settings)) as client:
                    def mapping(_settings, materials, _title):
                        map_node["source_refs"] = [{"material_id": materials[0].id, "page": 2}]
                        return ProjectDefinition.model_validate(map_data)

                    with patch("backend.knowterra.main.generate_project", side_effect=mapping):
                        created = client.post("/api/projects", files=[("files", ("bst.pptx", pptx_fixture()))])
                    self.assertEqual(created.status_code, 201, created.text)
                    base = f"/api/projects/{created.json()['id']}/nodes/binary-tree"
                    published = client.post(base + "/lesson")
                    self.assertEqual(published.status_code, 200, published.text)
                    lesson = published.json()["regions"][0]["nodes"][0]["lesson"]
                    self.assertTrue(lesson["practice_pending"])
                    self.assertEqual(lesson["practice_count"], 0)
                    self.assertTrue(any(block["type"] == "steps" for page in lesson["pages"] for block in page["blocks"]))

                    def start_and_wait(retry=False):
                        self.assertEqual(client.post(base + "/practice-job", params={"retry": retry}).status_code, 202)
                        deadline = monotonic() + 5
                        while monotonic() < deadline:
                            job = client.get(base + "/practice-job").json()
                            if job["state"] in {"failed", "ready"}:
                                return job
                            sleep(0.025)
                        self.fail("Practice did not finish")

                    with patch("backend.knowterra.bst.complete", side_effect=ModelError("模拟测验超时", 504)), \
                            patch.dict("backend.knowterra.lesson_queue.RETRY_DELAYS", {504: 0.02}):
                        self.assertEqual(start_and_wait()["state"], "failed")
                    self.assertEqual(client.get(base + "/lesson-job").json()["state"], "ready")
                    with patch("backend.knowterra.bst.complete", return_value=json.dumps({"cases": wrong})):
                        self.assertIn("程序复算", start_and_wait(retry=True)["error"])
                    self.assertEqual(client.get(base + "/practice/0").status_code, 404)
                    with patch("backend.knowterra.bst.complete", return_value=json.dumps({"cases": cases})):
                        self.assertEqual(start_and_wait(retry=True)["state"], "ready")
                    questions = client.get(base + "/practice/0").json()["questions"]
                    self.assertEqual(len(questions), 3)
                    result = client.post(base + "/practice/0", json={"options": [1, 2, 0]}).json()["result"]
                    self.assertTrue(all(answer["correct"] for answer in result))
            finally:
                provider.shutdown()
                worker.join()

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.database = Path(temp.name) / "local.sqlite3"

    def test_projects_multi_materials_sessions_and_restored_state(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), ModelStub) as provider:
            provider.requests = []
            worker = Thread(target=provider.serve_forever, daemon=True)
            worker.start()
            try:
                settings = Settings(url=f"http://127.0.0.1:{provider.server_port}/v1/", model="qa-model", key="qa-fixture", database=self.database)
                ids = []
                with TestClient(create_app(settings)) as client:
                    for filename, data in [("course.pdf", pdf_fixture()), ("course.pptx", pptx_fixture())]:
                        response = client.post("/api/projects", files=[("files", (filename, data))])
                        self.assertEqual(response.status_code, 201, response.text)
                        project = response.json()
                        project_id = project["id"]
                        ids.append(project_id)
                        base = f"/api/projects/{project_id}"
                        mat_id = project["materials"][0]["id"]
                        node = project["regions"][0]["nodes"][0]
                        self.assertEqual(node["source_refs"], [{"material_id": mat_id, "page": 2}])
                        course_map = project["exploration_map"]
                        self.assertEqual(course_map["title"], project["title"])
                        self.assertEqual(course_map["children"][0]["title"], project["regions"][0]["title"])
                        self.assertEqual(course_map["children"][0]["node_ids"], [node["id"]])
                        self.assertEqual(node["blocks"], [])
                        self.assertIsNone(node["quiz"])
                        self.assertIsNone(node["lesson"])
                        self.assertEqual(project["source_coverage"], {"total": 1, "unmapped": []})
                        self.assertIn("two children", client.get(f"{base}/materials/{mat_id}/pages/2").json()["text"])
                        self.assertEqual(client.get(f"{base}/materials/{mat_id}/pages/1").status_code, 404)
                        self.assertEqual(len(client.get(f"{base}/materials/{mat_id}").json()["pages"]), 1)

                        session = client.post(f"{base}/sessions").json()
                        session_id = session["id"]
                        chat = client.post(
                            f"{base}/sessions/{session_id}/messages",
                            json={"question": "什么是二叉树？", "node_id": node["id"]},
                        ).json()
                        self.assertEqual(chat["assistant_message"]["citations"][0]["page"], 2)
                        self.assertEqual(chat["session"]["title"], "什么是二叉树？")

                        outside = client.post(
                            f"{base}/sessions/{session_id}/messages",
                            json={"question": "太阳有多重？", "node_id": None},
                        ).json()
                        self.assertEqual(outside["assistant_message"]["citations"], [])
                        self.assertIsNone(outside["user_message"]["node_id"])

                        progress_path = f"{base}/nodes/{node['id']}/progress"
                        self.assertEqual(client.post(progress_path, json={"action": "mark"}).status_code, 422)
                        target = f"{base}/nodes/{node['id']}"
                        self.assertEqual(client.post(f"{target}/lesson-job").status_code, 202)
                        self.assertEqual(client.post(f"{target}/lesson").status_code, 200)
                        self.assertEqual(client.get(f"{target}/lesson-job").json()["state"], "ready")
                        wrong = client.post(f"{target}/practice/0", json={"options": [1]}).json()
                        self.assertFalse(wrong["progress"]["explored"])
                        right = client.post(f"{target}/practice/0", json={"options": [0]}).json()
                        self.assertTrue(right["progress"]["mastered"])
                        self.assertEqual(right["progress"]["attempts"], 2)

                    stream_res = client.post(
                        "/api/projects/stream",
                        data={"title": "多资料联合工程"},
                        files=[
                            ("files", ("part1.pdf", pdf_fixture())),
                            ("files", ("part2.pptx", pptx_fixture())),
                        ],
                    )
                    self.assertEqual(stream_res.status_code, 200)
                    events = [
                        json.loads(line[6:])
                        for line in stream_res.text.splitlines()
                        if line.startswith("data: ")
                    ]
                    self.assertEqual([evt["stage"] for evt in events[:3]], ["extracting", "extracting", "generating"])
                    self.assertEqual(events[-1]["stage"], "done")
                    multi_project = events[-1]["project"]
                    self.assertEqual(multi_project["title"], "多资料联合工程")
                    self.assertEqual(len(multi_project["materials"]), 2)
                    ids.append(multi_project["id"])

                for path, authorization, request in provider.requests:
                    self.assertEqual(path, "/v1/chat/completions")
                    self.assertEqual(authorization, "Bearer qa-fixture")
                    self.assertEqual(request["model"], "qa-model")

                with TestClient(create_app(settings)) as restarted:
                    for project_id in ids[:2]:
                        loaded = restarted.get(f"/api/projects/{project_id}").json()
                        progress = loaded["progress"]["binary-tree"]
                        self.assertTrue(progress["explored"])
                        self.assertIsNone(progress["selected_option"])
                        sessions = restarted.get(f"/api/projects/{project_id}/sessions").json()
                        self.assertEqual(len(sessions), 1)
                        detail = restarted.get(f"/api/projects/{project_id}/sessions/{sessions[0]['id']}").json()
                        self.assertEqual(len(detail["messages"]), 4)
            finally:
                provider.shutdown()
                worker.join()

    def test_tree_exploration_covers_source_and_persists_leaf_progress(self):
        base = "/api/projects/tree-representation"
        with TestClient(create_app(Settings(database=self.database))) as client:
            project = client.get(base).json()
            root = project["exploration_map"]
            self.assertEqual(root["children"][1]["children"][0]["node_ids"],
                             ["sentinel", "binary-search", "decision-tree"])
            covered = {
                ref["page"]
                for region in project["regions"]
                for node in region["nodes"]
                for ref in node["source_refs"]
            }
            self.assertEqual(covered, set(range(1, 18)))
            material_id = project["materials"][0]["id"]
            for page in covered:
                self.assertEqual(client.get(f"{base}/materials/{material_id}/pages/{page}").status_code, 200)
            progress_url = f"{base}/nodes/child-sibling/progress"
            self.assertFalse(client.post(progress_url, json={"action": "open"}).json()["progress"]["explored"])
            self.assertFalse(client.post(progress_url, json={"action": "answer", "option": 1}).json()["progress"]["explored"])
            self.assertTrue(client.post(progress_url, json={"action": "answer", "option": 0}).json()["progress"]["mastered"])

        with TestClient(create_app(Settings(database=self.database))) as client:
            self.assertTrue(client.get(base).json()["progress"]["child-sibling"]["explored"])

    def test_lesson_practice_returns_feedback_and_preserves_sets(self):
        base = "/api/projects/tree-representation"
        practice = f"{base}/nodes/binary-search/practice"
        with TestClient(create_app(Settings(database=self.database))) as client:
            project = client.get(base).json()
            node = next(node for region in project["regions"] for node in region["nodes"]
                        if node["id"] == "binary-search")
            self.assertEqual(len(node["lesson"]["pages"]), 4)
            self.assertNotIn("practice", node["lesson"])
            first = client.get(f"{practice}/0").json()
            self.assertEqual(len(first["questions"]), 3)
            self.assertNotIn("answer_index", first["questions"][0])
            self.assertEqual(client.post(f"{practice}/0", json={"options": [0]}).status_code, 422)
            result = client.post(f"{practice}/0", json={"options": [0, 2, 0]}).json()
            self.assertEqual(result["result"][0]["review_page"], "condition")
            self.assertFalse(result["progress"]["explored"])
            next_set = client.get(f"{practice}/1").json()
            self.assertNotEqual(first["questions"], next_set["questions"])
            mixed = client.post(f"{practice}/1", json={"options": [1, 2, 0]}).json()["progress"]
            self.assertFalse(mixed["mastered"])
            self.assertEqual(mixed["assessment"]["group_states"], ["review", "passed"])
            self.assertIsNone(mixed["assessment"]["transfer"])
            self.assertFalse(mixed["assessment"]["has_transfer"])
            self.assertEqual(client.get(f"{practice}/2").status_code, 404)

        with TestClient(create_app(Settings(database=self.database))) as client:
            self.assertEqual(client.get(f"{practice}/0").json()["result"][0]["selected_option"], 0)
            self.assertTrue(client.get(f"{practice}/1").json()["result"][0]["correct"])

    def test_stream_returns_map_while_source_images_are_preparing(self):
        rendering_started = Event()
        release_images = Event()

        def prepare_images(*_args):
            rendering_started.set()
            release_images.wait(3)

        with ThreadingHTTPServer(("127.0.0.1", 0), ModelStub) as provider:
            provider.requests = []
            worker = Thread(target=provider.serve_forever, daemon=True)
            worker.start()
            try:
                settings = Settings(url=f"http://127.0.0.1:{provider.server_port}/v1",
                                    model="mock", database=self.database, vision=True)
                with patch("backend.knowterra.main.prepare_course_images", side_effect=prepare_images):
                    with TestClient(create_app(settings)) as client:
                        try:
                            response = client.post("/api/projects/stream", files=[("files", ("course.pdf", pdf_fixture()))])
                            events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
                            self.assertTrue(rendering_started.wait(1))
                            self.assertEqual(events[-1]["stage"], "done")
                            project = events[-1]["project"]
                            self.assertEqual(project["regions"][0]["nodes"][0]["blocks"], [])
                            self.assertIsNone(project["regions"][0]["nodes"][0]["lesson"])
                            self.assertTrue(all("先提取微课证据" not in item[2]["messages"][0]["content"]
                                                for item in provider.requests))
                        finally:
                            release_images.set()
            finally:
                provider.shutdown()
                worker.join()

    def test_restart_resumes_queued_lesson_using_saved_evidence(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), ModelStub) as provider:
            provider.requests = []
            thread = Thread(target=provider.serve_forever, daemon=True)
            thread.start()
            try:
                settings = Settings(url=f"http://127.0.0.1:{provider.server_port}/v1",
                                    model="mock", database=self.database)
                with TestClient(create_app(settings)) as client:
                    response = client.post("/api/projects", files=[("files", ("trees.pptx", pptx_fixture()))])
                    self.assertEqual(response.status_code, 201, response.text)
                    project = response.json()
                    path = f"/api/projects/{project['id']}/nodes/binary-tree"
                    provider.omit_coverage = True
                    self.assertEqual(client.post(path + "/lesson").status_code, 502)

                provider.omit_coverage = False
                # Queue a retry without letting its original process dispatch it.
                Store(self.database).save_lesson_job(project["id"], "binary-tree", True, None, 502, 0, 0)
                before_restart = len(provider.requests)
                with TestClient(create_app(settings)) as client:
                    deadline = monotonic() + 5
                    while monotonic() < deadline:
                        job = client.get(path + "/lesson-job").json()
                        if job["state"] in {"ready", "failed"}:
                            break
                        sleep(0.025)
                    self.assertEqual(job["state"], "ready", job)
                resumed = provider.requests[before_restart:]
                self.assertTrue(resumed)
                self.assertTrue(all(body["messages"][0]["content"] == lesson_generation.INSTRUCTIONS
                                    for _, _, body in resumed))
            finally:
                provider.shutdown()
                thread.join()

    def test_model_compose_lesson_uses_grounded_components_and_persists_feedback(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), ModelStub) as provider:
            provider.requests = []
            thread = Thread(target=provider.serve_forever, daemon=True)
            thread.start()
            try:
                settings = Settings(url=f"http://127.0.0.1:{provider.server_port}/v2", model="mock", database=self.database, vision=True)
                with TestClient(create_app(settings)) as client:
                    created = client.post("/api/projects", files=[("files", ("trees.pdf", pdf_fixture()))])
                    self.assertEqual(created.status_code, 201)
                    project = created.json()
                    base = f"/api/projects/{project['id']}/nodes/binary-tree"
                    asset = self.database.parent / "course-assets" / project["id"] / project["materials"][0]["id"] / "2.png"
                    asset.parent.mkdir(parents=True, exist_ok=True)
                    asset.write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII="))
                    provider.invent_evidence = True
                    self.assertEqual(client.post(f"{base}/lesson").status_code, 502)
                    provider.invent_evidence = False
                    provider.invent_line = True
                    self.assertEqual(client.post(f"{base}/lesson").status_code, 502)
                    provider.invent_line = False
                    provider.omit_coverage = True
                    self.assertEqual(client.post(f"{base}/lesson").status_code, 502)
                    provider.omit_coverage = False
                    provider.invent_lesson_source = True
                    self.assertEqual(client.post(f"{base}/lesson").status_code, 502)
                    provider.invent_lesson_source = False
                    normal_complete = lesson_generation.complete
                    input_modes = []

                    def timeout_multimodal_composition(config, messages):
                        self.assertFalse(messages[0]["content"].startswith(lesson_generation.EXTRACTION))
                        if messages[0]["content"] == lesson_generation.INSTRUCTIONS:
                            has_image_payload = isinstance(messages[1]["content"], list)
                            input_modes.append(has_image_payload)
                            if has_image_payload:
                                raise ModelError("模拟编排超时", 504)
                        return normal_complete(config, messages)

                    with patch.object(lesson_generation, "complete", side_effect=timeout_multimodal_composition):
                        build = client.post(f"{base}/lesson")
                    self.assertEqual(input_modes, [True, False])
                    self.assertEqual(build.status_code, 200, build.text)
                    lesson = build.json()["regions"][0]["nodes"][0]["lesson"]
                    self.assertEqual([page["stage"] for page in lesson["pages"]], ["why", "what", "interact", "warning"])
                    self.assertEqual(lesson["pages"][2]["blocks"][0]["challenge_node"], "A")
                    self.assertEqual(lesson["pages"][2]["images"][0]["source"]["page"], 2)
                    self.assertEqual(lesson["pages"][2]["images"][0]["reading"]["points"]["A"], [45, 30])
                    self.assertNotIn("practice", lesson)
                    request = provider.requests[-1][2]
                    self.assertIsInstance(request["messages"][1]["content"], str)
                    extraction = next(
                        body for _, _, body in reversed(provider.requests)
                        if body["messages"][0]["content"] == lesson_generation.EXTRACTION + lesson_generation.VISION_GUIDANCE
                    )
                    self.assertIn("先提取微课证据", extraction["messages"][0]["content"])
                    self.assertEqual(extraction["messages"][1]["content"][-1]["type"], "image_url")
                    self.assertNotIn('"diagram"', request["messages"][1]["content"])
                    fact = json.loads(request["messages"][1]["content"])["已核对出处的证据"]["facts"][0]
                    self.assertEqual(fact["id"], "children")
                    self.assertGreater(len(fact["excerpt"]), 0)
                    self.assertEqual(fact["text_lines"], [1])
                    self.assertEqual(client.post(f"{base}/practice/0", json={"options": [1]}).json()["result"][0]["hint"],
                                     "根不属于自己的孩子。")
                    self.assertEqual(client.get(f"{base}/lesson-review").json(),
                                     {"state": "review", "page": "experiment", "hint": "根不属于自己的孩子。"})
                    count = len(provider.requests)
                    self.assertEqual(client.post(f"{base}/lesson").status_code, 200)
                    self.assertEqual(len(provider.requests), count)
                with TestClient(create_app(settings)) as client:
                    self.assertEqual(client.get(f"{base}/lesson-review").json()["state"], "review")
            finally:
                provider.shutdown()
                thread.join()

    def test_traversal_course_has_full_coverage_and_targeted_review(self):
        base = "/api/projects/binary-tree-traversal"
        with TestClient(create_app(Settings(database=self.database))) as client:
            project = client.get(base).json()
            nodes = [node for region in project["regions"] for node in region["nodes"]]
            self.assertEqual(len(nodes), 12)
            for node in nodes:
                pages = node["lesson"]["pages"]
                self.assertTrue({"why", "what", "how", "interact", "warning"} <= {page["stage"] for page in pages}, node["id"])
                self.assertTrue(any(block.get("prediction") for page in pages for block in page["blocks"]), node["id"])
                self.assertTrue(pages[-1]["next_node_id"], node["id"])
            self.assertEqual({ref["page"] for node in nodes for ref in node["source_refs"]}, set(range(1, 18)))
            self.assertEqual(project["materials"][0]["page_count"], 17)
            self.assertEqual([child["id"] for child in project["exploration_map"]["children"][-1]["children"]],
                             ["compute-map", "expression-map", "rebuild-map"])
            block = next(block for node in nodes if node["id"] == "rebuild-tree"
                         for page in node["lesson"]["pages"] for block in page["blocks"] if block["type"] == "binary-traversal")
            self.assertEqual(block["children"]["i"], [None, "j"])
            preorder = next(node for node in nodes if node["id"] == "traversal-pre")
            preorder_pages = {page["id"]: page for page in preorder["lesson"]["pages"]}
            guided = preorder_pages["lab"]["blocks"][0]
            self.assertEqual(guided["prediction"]["node"], "B")
            self.assertIn("BT->Right", preorder_pages["lab"]["code"]["text"].splitlines()[guided["code_lines"]["after_left"] - 1])
            transfer = f"{base}/nodes/traversal-pre"
            result = client.post(f"{transfer}/practice/0", json={"options": [0, 1, 2]}).json()
            self.assertEqual(result["result"][0]["review_page"], "return")
            self.assertIn("返回", result["result"][0]["hint"])
            self.assertFalse(result["progress"]["explored"])
            practice = f"{base}/nodes/rebuild-tree"
            with closing(sqlite3.connect(self.database)) as db, db:
                db.execute(
                    "INSERT INTO lesson_attempts (project_id, node_id, set_index, result) VALUES (?, ?, ?, ?)",
                    ("binary-tree-traversal", "rebuild-tree", 0, json.dumps([{"correct": True}])),
                )
                db.execute(
                    "INSERT INTO lesson_attempts (project_id, node_id, set_index, result) VALUES (?, ?, ?, ?)",
                    ("binary-tree-traversal", "rebuild-tree", 1, json.dumps([{"correct": True}])),
                )
                db.execute(
                    "INSERT INTO progress VALUES (?, ?, ?, ?, ?, ?)",
                    ("binary-tree-traversal", "rebuild-tree", 1, 1, 1, None),
                )
            self.assertIsNone(client.get(f"{practice}/practice/0").json()["result"])
            self.assertTrue(client.get(f"{practice}/practice/1").json()["result"][0]["correct"])
            reopened = client.get(base).json()["progress"]["rebuild-tree"]
            self.assertTrue(reopened["historical_mastered"])
            self.assertFalse(reopened["mastered"])
            with closing(sqlite3.connect(self.database)) as db, db:
                db.execute("UPDATE progress SET explored = 0, mastered = 0 WHERE node_id = 'rebuild-tree'")
            self.assertEqual(len(client.get(f"{practice}/practice/1").json()["questions"]), 3)
            submission = client.post(f"{practice}/practice/0", json={"options": [1, 0, 2, 0]}).json()
            self.assertFalse(submission["progress"]["explored"])
            self.assertIn("中序左段", submission["result"][1]["hint"])
            self.assertEqual(client.get(f"{practice}/lesson-review").json()["page"], "lab")
            self.assertTrue(client.post(f"{practice}/practice/0", json={"options": [1, 1, 2, 0]}).json()["progress"]["explored"])

    def test_builtin_courses_load_open_and_accept_practice(self):
        with TestClient(create_app(Settings(database=self.database))) as client:
            cases = [
                ("data-structures", "array", "/progress", {"action": "answer", "option": 1}),
                ("tree-representation", "binary-search", "/practice/0", {"options": [0, 2, 0]}),
                ("binary-tree-traversal", "traversal-pre", "/practice/0", {"options": [0, 1, 2]}),
            ]
            for course, node_id, endpoint, responses in cases:
                with self.subTest(course=course):
                    response = client.get(f"/api/projects/{course}")
                    self.assertEqual(response.status_code, 200)
                    node = next(node for region in response.json()["regions"] for node in region["nodes"]
                                if node["id"] == node_id)
                    self.assertNotIn("answer_index", node.get("quiz") or {})
                    base = f"/api/projects/{course}/nodes/{node_id}"
                    self.assertEqual(client.post(f"{base}/progress", json={"action": "open"}).status_code, 200)
                    if endpoint.startswith("/practice"):
                        questions = client.get(base + endpoint).json()["questions"]
                        self.assertTrue(all(not {"answer_index", "explanation"} & question.keys()
                                            for question in questions))
                    self.assertEqual(client.post(base + endpoint, json=responses).status_code, 200)

    def test_offline_example_errors_and_legacy_migration(self):
        with TestClient(create_app(Settings(database=self.database))) as client:
            status = client.get("/api/status").json()
            self.assertFalse(status["model_configured"])
            base = f"/api/projects/{status['example_id']}"
            project = client.get(base).json()
            self.assertEqual(project["format"], "example")
            self.assertEqual(project["title"], "[演示]数据结构")
            self.assertEqual(project["materials"][0]["filename"], "[演示]数据结构")
            self.assertEqual(client.delete(base).status_code, 422)

            mark = client.post(f"{base}/nodes/merge/progress", json={"action": "mark"}).json()["progress"]
            self.assertTrue(mark["explored"])
            self.assertFalse(mark["mastered"])

            session = client.post(f"{base}/sessions").json()
            self.assertEqual(
                client.post(f"{base}/sessions/{session['id']}/messages", json={"question": "你好"}).status_code,
                503,
            )
            self.assertTrue(client.delete(f"{base}/sessions/{session['id']}").json()["deleted"])

            no_text = client.post("/api/projects", files=[("files", ("blank.pdf", pdf_fixture(with_text=False)))])
            self.assertEqual(no_text.status_code, 422)
            self.assertIn("未找到可提取的文字", no_text.json()["detail"])

            no_model = client.post("/api/projects", files=[("files", ("course.pptx", pptx_fixture()))])
            self.assertEqual(no_model.status_code, 503)
            self.assertEqual(
                {item["id"] for item in client.get("/api/projects").json()},
                {status["example_id"], "tree-representation", "binary-tree-traversal"},
            )

        legacy_db = self.database.parent / "legacy.sqlite3"
        with closing(sqlite3.connect(legacy_db)) as db, db:
            db.executescript("""
                CREATE TABLE worlds (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    format TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    definition TEXT NOT NULL,
                    source_pages TEXT NOT NULL
                );
                CREATE TABLE progress (
                    world_id TEXT NOT NULL,
                    node_id TEXT NOT NULL,
                    explored INTEGER NOT NULL DEFAULT 0,
                    mastered INTEGER NOT NULL DEFAULT 0,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    selected_option INTEGER,
                    PRIMARY KEY (world_id, node_id)
                );
            """)
            db.execute(
                "INSERT INTO worlds (id, title, filename, format, definition, source_pages) VALUES (?, ?, ?, ?, ?, ?)",
                (
                    "custom-old",
                    "二叉树工程",
                    "legacy.pdf",
                    "pdf",
                    json.dumps(make_world([2]), ensure_ascii=False),
                    json.dumps([{"number": 2, "text": "Legacy page text"}], ensure_ascii=False),
                ),
            )
            db.execute("INSERT INTO progress VALUES ('custom-old', 'binary-tree', 1, 1, 3, 1)")

        with TestClient(create_app(Settings(database=legacy_db))) as migrated:
            loaded = migrated.get("/api/projects/custom-old").json()
            self.assertEqual(loaded["title"], "二叉树工程")
            self.assertEqual(loaded["materials"][0]["filename"], "legacy.pdf")
            self.assertTrue(loaded["progress"]["binary-tree"]["mastered"])
            self.assertEqual(loaded["progress"]["binary-tree"]["attempts"], 3)


if __name__ == "__main__":
    unittest.main()
