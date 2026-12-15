import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.tests.test_course_design import network
from knowterra.atlas_recipes import outline_art, project_world
from knowterra.main import create_app
from knowterra.model import Settings
from knowterra.schema import ProjectDefinition


def fixture():
    data, raw = network()

    def layer(key, ids, *children):
        return dict(id=key, title=key, route="按先修关系学习", node_ids=ids, children=list(children))

    raw["exploration_map"] = layer("root", [], layer("isle", ["n0"],
                                    layer("area", ["n1"], layer("room", ["n2", "n3"]))))
    raw["atlas_choices"].extend([
        dict(continent_id="n1", gate="G02", room="falls"),
        dict(continent_id="room", gate="G07", room="paper"),
        dict(continent_id="missing", gate="G10"),
    ])
    return data, raw


class PortalTests(unittest.TestCase):
    def test_model_choice_persists_with_one_outline_call(self):
        data, raw = fixture()
        with TemporaryDirectory() as tmp:
            with TestClient(create_app(Settings(database=Path(tmp)/"network.db"))) as client:
                with patch("knowterra.model.complete", return_value=json.dumps(raw)) as mock:
                    result = client.post("/api/projects", files={"files": ("network.pptx", data)})
                self.assertEqual(result.status_code, 201, result.text[:400])
                self.assertEqual(mock.call_count, 1)
                self.assertIn("G12", mock.call_args.args[1][0]["content"])
                project = result.json()
                reopened = client.get("/api/projects/" + project["id"]).json()
                for version in (project, reopened):
                    world = version["atlas_world"]
                    self.assertNotIn("missing", world["by_map"])
                    for key, gate, room in [("area", "G02", "falls"), ("room", "G07", "paper")]:
                        saved = world["islands"][world["by_map"][key]]
                        self.assertEqual((saved["gate"], saved["room"]), (gate, room))

    def test_invalid_requests_do_not_add_maps_or_cross_theme_groups(self):
        _, raw = fixture()
        raw.pop("atlas_choices")
        raw["atlas_world"] = outline_art([
            dict(continent_id="area", gate="../G02", room="paper"),
            dict(continent_id="room", gate="G01", room="falls"),
            dict(continent_id="isle", gate="G01"),
            {}, None, dict(continent_id="area", gate=["G04"], room=3),
        ])
        world = project_world(ProjectDefinition.model_validate(raw), "seed")
        self.assertEqual(set(world["by_map"]), {"isle", "area", "room"})
        for key, identity in world["by_map"].items():
            saved = world["islands"][identity]
            self.assertNotIn("room", saved)
            self.assertEqual(saved.get("gate"), "G01" if key == "room" else None)
