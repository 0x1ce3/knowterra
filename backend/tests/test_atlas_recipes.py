import json
import unittest
from pathlib import Path

from knowterra.atlas_recipes import CATALOGUE, PADS, assemble, resolve_world, valid_choices


class AtlasAssemblyTests(unittest.TestCase):
    def test_atlas_entry_resolves_to_a_renderable_local_course(self):
        import tempfile
        from fastapi.testclient import TestClient
        from knowterra.main import create_app
        from knowterra.model import Settings
        with tempfile.TemporaryDirectory() as tmp:
            with TestClient(create_app(Settings(database=Path(tmp)/"test.db"))) as client:
                status = client.get("/api/status").json()
                self.assertEqual(status["atlas_version"], "atlas-1")
                self.assertEqual(status["example_id"], "data-structures")
                project = client.get("/api/projects/" + status["atlas_example_id"]).json()
                children = project["exploration_map"]["children"]
                self.assertTrue(children)
                atlas = project["atlas_world"]
                self.assertEqual(atlas["version"], status["atlas_version"])
                for child in children:
                    self.assertIn(atlas["by_map"][child["id"]], atlas["islands"])

    def test_continuous_world_reorder_append_and_legacy(self):
        from types import SimpleNamespace
        from knowterra.atlas_recipes import project_world
        regions = [SimpleNamespace(id=str(i), nodes=[]) for i in range(4)]
        course = SimpleNamespace(exploration_map=None, regions=regions, atlas_world=None)
        legacy = project_world(course, "same")
        self.assertNotIn("layout", legacy)
        course.atlas_world = {"suggestions": {"2": {"ground": "C04"}}}
        self.assertEqual(project_world(course, "same", legacy), legacy)
        self.assertNotIn("layout", project_world(course, "same", {}))
        before = project_world(course, "same")
        self.assertEqual(len({i["coast"]["profile"] for i in before["islands"].values()}), 4)
        self.assertEqual(before["islands"]["region:2"]["coast"]["profile"], "mesa")
        regions.reverse()
        regions.insert(0, SimpleNamespace(id="new", nodes=[]))
        course.atlas_world = {"suggestions": {"2": {"ground": "C01"}, "new": {"ground": "C02"}}}
        after = project_world(course, "other", json.loads(json.dumps(before)))
        for key, island in before["islands"].items():
            self.assertEqual(after["islands"][key], island)
        self.assertEqual(after["islands"]["region:new"]["slot"], 4)
        self.assertEqual(after["islands"]["region:new"]["coast"]["profile"], "fjord")
        self.assertEqual(after, project_world(course, "same", after))

    def test_continuous_choices_are_bounded_and_conflicts_explained(self):
        from types import SimpleNamespace
        from knowterra.atlas_recipes import project_world, COASTS
        def resolve(**choices):
            course = SimpleNamespace(exploration_map=None, regions=[SimpleNamespace(id="a", nodes=[])],
                                     atlas_world={"suggestions": {"a": choices}})
            return project_world(course, "same")["islands"]["region:a"]["coast"]
        self.assertEqual(resolve(ground="C01")["profile"], "grove")
        self.assertEqual(resolve(landmark="D06")["profile"], "grove")
        self.assertEqual(resolve(ground="C02", landmark="D06")["reasons"], ["tree-requires-grove"])
        self.assertIn("unsupported-ground", resolve(ground="C07")["reasons"])
        self.assertEqual(resolve(ground="bad", url="bad"), resolve())
        self.assertIn(resolve()["profile"], COASTS)

    def test_assets_match_all_anchors(self):
        directory = Path(__file__).resolve().parents[2]/"frontend/src/asset-lab/models"
        coasts = json.loads((directory/"coasts.json").read_text())
        for shape, (x, z) in zip(CATALOGUE["shape"], PADS, strict=True):
            a, b = coasts[shape]["anchor"]
            self.assertAlmostEqual(a, x, places=5)
            self.assertAlmostEqual(b, z, places=5)
        for key in ("shape", "landmark", "flora"):
            for name in CATALOGUE[key]:
                if name != "E01":  # original woodland is part of the coast
                    for suffix in [".glb", "-far.glb"]:
                        self.assertTrue((directory/(name+suffix)).is_file())

    def test_replay_extension_and_slot_isolation(self):
        scopes = {"root": ["a", "b", "c"], "a": ["d", "e"]}
        before = resolve_world("seed", scopes)
        self.assertEqual(before, resolve_world("seed", scopes))
        self.assertNotEqual(before, resolve_world("other", scopes))
        scopes["root"].insert(0, "new")
        after = resolve_world("newseed", scopes, {"a": {"ground": "C04"}}, json.loads(json.dumps(before)))
        for key, island in before["islands"].items():
            self.assertEqual(after["islands"][key], island)
        for seed in range(20):
            base = assemble(seed, "a", {}, set(), set())
            actual = assemble(seed, "a", {"landmark": "D07"}, set(), set())
            self.assertEqual(actual, dict(base, landmark="D07"))

    def test_extremes_and_unknown_ids(self):
        for value in [None, [], "https://invalid", {}, {"ground": [], "shape": "A00", "script": "x"}]:
            self.assertEqual(valid_choices(value), {})
        for n in range(1, 9):
            chosen = {key: list(ids)[n-1] for key, ids in CATALOGUE.items()}
            chosen.update(shape="A02", flora="E03", ground="C02")
            self.assertEqual(assemble("seed", "a", chosen, set(), set()), chosen)
        for invalid in ["F06", "F02", "F77", {}, []]:
            actual = assemble("s", "i", {"feature": invalid, "shape": "A07", "landmark": "D08"}, set(), set())
            self.assertEqual((actual["shape"], actual["landmark"]), ("A07","D08"))
            self.assertNotIn(actual["feature"], ("F02", "F06"))

    def test_batch_uniqueness_and_exhaustion(self):
        ids = [str(n) for n in range(75)]
        proposals = {key: {"landmark": "D03", "shape": "A01"} for key in ids}
        for seed in range(32):
            world = resolve_world(seed, {"root": ids}, proposals)
            islands = list(world["islands"].values())
            pairs = [(i["choices"]["shape"], i["choices"]["landmark"]) for i in islands]
            self.assertEqual(len(set(pairs[:64])), 64)
            self.assertEqual(len(set(i["choices"]["ground"] for i in islands[:8])), 8)
            self.assertEqual(len(set(tuple(i["position"]) for i in islands)), len(ids))
            for island in islands:
                self.assertEqual(len(valid_choices(island["choices"])),7)
                if len(island["mounts"]["feature"]) == 2:
                    self.assertEqual(island["choices"]["shape"], "A02")

    def test_round_trip_and_untrusted_model_choices(self):
        from unittest.mock import patch
        from tempfile import TemporaryDirectory
        from backend.knowterra.model import Settings, generate_project, WORLD_INSTRUCTIONS
        from backend.knowterra.store import Store
        from backend.knowterra.schema import ProjectDefinition
        from backend.tests.test_multi_ppt_outline import material, outline

        self.assertIn('atlas_choices', WORLD_INSTRUCTIONS)
        raw = outline(1, 2, 3)
        raw["atlas_world"] = {"seed":"spoof","url":"https://invalid"}
        raw["atlas_choices"] = [None, {"continent_id": "chapter",
            "choices": {"ground": "C02", "landmark": "D04", "air": "javascript:", "url": "bad"}}]
        with patch("backend.knowterra.model.complete", return_value=json.dumps(raw)) as call:
            definition = generate_project(Settings(), [material(1)])
        self.assertEqual(call.call_count, 1)
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/"class.db"
            store = Store(path)
            store.initialize()
            pid = store.create_project(definition, [material(1)])
            before = Store(path).get_project(pid)["definition"]
            project = ProjectDefinition.model_validate_json(before)
            world = project.atlas_world
            self.assertEqual(world["seed"], pid)
            island = world["islands"]["node:chapter"]
            self.assertEqual(world["layout"], "coast-1")
            self.assertEqual(island["coast"], {
                "requested": {"ground": "C02", "landmark": "D04"},
                "profile": "fjord", "reasons": ["unsupported-landmark"],
            })
            self.assertEqual(island["choices"]["ground"], "C02")
            self.assertEqual(island["choices"]["landmark"], "D04")
            self.assertNotIn("javascript", before)
            self.assertNotIn("spoof", before)
            project.title = "改名"
            self.assertTrue(store.update_definition(pid, before, project))
            self.assertEqual(world, json.loads(Store(path).get_project(pid)["definition"])["atlas_world"])

    def test_reduce_choices_and_new_sibling_survive(self):
        from unittest.mock import patch
        from backend.knowterra.model import Settings, generate_project
        from backend.knowterra.atlas_recipes import project_world
        from backend.tests.test_multi_ppt_outline import material, outline

        combined = {"atlas_choices": [{"continent_id": "ppt-2-1-chapter",
                                       "choices": {"landmark": "D05", "ground": "C07"}}]}
        with patch("backend.knowterra.model.complete",
                   side_effect=[json.dumps(o) for o in [outline(1,2,3), outline(32,33,34), combined]]) as model:
            definition = generate_project(Settings(), [material(1), material(2)])
        self.assertEqual(model.call_count, 3)
        before = project_world(definition, "demo")
        key = "node:ppt-2-1-chapter"
        self.assertEqual(before["islands"][key]["choices"]["landmark"], "D05")
        definition.exploration_map.children[0].children.reverse()
        after = project_world(definition, "demo", before)
        self.assertEqual(after["islands"], before["islands"])
