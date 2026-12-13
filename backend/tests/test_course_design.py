import json
import unittest
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient
from pptx import Presentation

from knowterra.atlas_design import EDITION, read_designs
from knowterra.atlas_recipes import project_world, outline_art
from knowterra.main import create_app
from knowterra.model import Settings, generate_project
from knowterra.schema import ProjectDefinition
from knowterra.store import Store
from backend.tests.test_multi_ppt_outline import material, outline


def network():
    titles = ["分组交换", "流量控制", "路由选择", "拥塞恢复"]
    deck = Presentation()
    regions, choices = [], []
    for i, (title, terrain, wonder, habitat) in enumerate(zip(
            titles, ["lagoon", "crescent", "spine", "caldera"],
            ["jelly", "droplet", "antlers", "chrono"], ["dream", "sakura", "aurora", "autumn"])):
        slide = deck.slides.add_slide(deck.slide_layouts[0])
        slide.shapes.title.text = title
        region = f"r{i}"
        regions.append(dict(id=region, title=title, summary=title,
                            nodes=[dict(id=f"n{i}", title=title, summary=title, source_pages=[i+1])]))
        choices.append(dict(continent_id=region, design=dict(terrain=terrain, wonder=wonder, habitat=habitat)))
    data = BytesIO()
    deck.save(data)
    return data.getvalue(), dict(title="计算机网络", description="传输与路由", regions=regions,
                                 edges=[dict(source="n0", target="n1", label="先修")], atlas_choices=choices)


def create_network(path):
    data, response = network()
    with TestClient(create_app(Settings(database=path))) as client:
        with patch("knowterra.model.complete", return_value=json.dumps(response)) as mock:
            r = client.post("/api/projects", files={"files": ("network.pptx", data)})
        assert r.status_code == 201, r.text[:300]
        assert mock.call_count == 1
        assert "droplet" in mock.call_args.args[1][0]["content"]
        return r.json()


class CourseDesignTests(unittest.TestCase):
    def test_upload_persist_reopen_and_extend(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/"demo.db"
            result = create_network(path)
            world, pid = result["atlas_world"], result["id"]
            self.assertEqual(world["edition"], EDITION)
            self.assertEqual(world["islands"]["region:r1"]["design"]["applied"]["wonder"], "droplet")
            self.assertEqual(result["edges"][0]["source"], "n0")
            with TestClient(create_app(Settings(database=path))) as client:
                self.assertEqual(client.get("/api/projects/"+pid).json()["atlas_world"], world)
            store = Store(path)
            before = store.get_project(pid)["definition"]
            course = ProjectDefinition.model_validate_json(before)
            course.regions.reverse()
            extra = course.regions[0].model_copy(deep=True)
            extra.id = "extra"
            extra.nodes[0].id = "extra-node"
            course.regions.insert(0, extra)
            self.assertTrue(store.update_definition(pid, before, course))
            after = json.loads(store.get_project(pid)["definition"])["atlas_world"]
            for key, item in world["islands"].items():
                self.assertEqual(after["islands"][key], item)
            self.assertEqual(after["islands"]["region:extra"]["slot"], 4)
            self.assertEqual(after["seed"], world["seed"])

    def test_reduce_domain_carries_chapter_choices(self):
        drafts = [outline(i,i+1,i+2) for i in [1,32]]
        response = {"atlas_choices":[{"continent_id":"ppt-2-1-chapter","design":{"wonder":"scroll"}}]}
        with patch("knowterra.model.complete",side_effect=list(map(json.dumps,[*drafts,response]))) as mock:
            course = generate_project(Settings(), [material(1),material(2)])
        self.assertEqual(mock.call_count, 3)
        self.assertIn("atlas_choices", mock.call_args.args[1][0]["content"])
        world = project_world(course,"course")
        design = world["islands"]["node:course-domain-1"]["design"]
        self.assertEqual(design["applied"]["wonder"], "scroll")
        self.assertIn("ppt-2-1-chapter", design["sources"])
        self.assertEqual(world, project_world(course,"other",world))

    def test_conflict_unsafe_keys_empty_and_legacy(self):
        _, raw = network()
        for item in raw["atlas_choices"]:
            item["design"] = dict(terrain="bloom",wonder="scroll",habitat="ember",script="javascript:bad")
        raw["atlas_world"] = outline_art(raw.pop("atlas_choices"))
        course = ProjectDefinition.model_validate(raw)
        world = project_world(course,"seed")
        self.assertNotIn("javascript",json.dumps(world))
        decisions = [item["design"] for item in world["islands"].values()]
        for key in ["terrain","wonder","habitat"]:
            self.assertEqual(len({d["applied"][key] for d in decisions}),4)
        self.assertTrue(all("invalid-id" in d["reasons"] for d in decisions))
        self.assertFalse(any(d["applied"]["terrain"]=="bloom" and
                             d["applied"]["wonder"]=="scroll" for d in decisions))
        self.assertEqual(read_designs([None,42,{"continent_id":"x","design":{"terrain":[]}}])["x"]["requested"],{})
        course.atlas_world = outline_art(None)
        self.assertEqual(project_world(course,"q"),project_world(course,"q"))
        course.atlas_world = None
        old = project_world(course,"q")
        self.assertNotIn("edition",old)
        self.assertEqual(project_world(course,"q",old),old)
