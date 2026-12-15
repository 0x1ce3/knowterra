import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError

from knowterra.main import create_app
from knowterra.model import Settings, generate_project, _map_from_hierarchy
from knowterra.schema import ProjectDefinition, SourcePage
from knowterra.store import MaterialRecord, Store


def sample(key="slides", extra=0):
    path = [("course", "数据结构", "domain"), ("tree", "树", "chapter"),
            ("binary", "二叉树", "section"), ("bst", "二叉搜索树", "section")]
    path.extend((f"part{i}", f"深层分支{i}", "section") for i in range(extra))
    path.append(("insert", "插入算法", "leaf"))
    nodes = [dict(id=name, title=title, summary=title+"的核心问题", level=level,
                  parent_id=path[i-1][0] if i else None, source_pages=[i+1])
             for i, (name, title, level) in enumerate(path)]
    nodes.extend([dict(id="basic", title="树的度", summary="直接学习", parent_id="tree", source_pages=[2]),
                  dict(id="find", title="查找算法", summary="先查找", parent_id="bst", source_pages=[4])])
    raw = dict(title="数据结构", description="树与搜索", regions=[
        dict(id="structures", title="树结构", summary="层次关系", nodes=nodes)],
        edges=[dict(source="find", target="insert", label="先修")])
    material = MaterialRecord(key, "搜索树.pptx", "pptx", [
        SourcePage(number=i+1, text=t+"的核心问题与实例") for i, (_, t, _) in enumerate(path)])
    with patch("knowterra.model.complete", return_value=json.dumps(raw)):
        return generate_project(Settings(), [material]), [material]


class RecursiveWorldTests(unittest.TestCase):
    def test_mixed_depth_without_collapsing_single_branches(self):
        course, _ = sample()
        root = course.exploration_map
        tree = root.children[0]
        binary = tree.children[0]
        bst = binary.children[0]
        self.assertEqual([m.title for m in (root, tree, binary, bst)],
                         ["数据结构", "树", "二叉树", "二叉搜索树"])
        self.assertEqual(tree.node_ids, ["tree", "basic"])
        self.assertEqual(bst.node_ids, ["bst", "insert", "find"])
        self.assertEqual([n.id for n in course.ancestor_index()["insert"]],
                         ["course", "tree", "binary", "bst"])
        self.assertEqual(course.edges[0].target, "insert")
        course.exploration_map = None
        course.regions[0].nodes.reverse()
        self.assertEqual(_map_from_hierarchy(course).exploration_map.children[0].id, tree.id)

    def test_duplicate_stop_keeps_guides_sources_and_prerequisites(self):
        course, _ = sample()
        course.exploration_map = None
        nodes = course._nodes_by_id()
        nodes["binary"].title = nodes["bst"].title
        result = _map_from_hierarchy(course)
        tree = result.exploration_map.children[0]
        self.assertEqual(tree.node_ids, ["tree", "basic"])
        self.assertEqual(tree.children[0].node_ids, ["binary", "bst", "insert", "find"])
        self.assertFalse(tree.children[0].children)
        self.assertEqual(result.regions, course.regions)
        self.assertEqual(result.edges, course.edges)

    def test_nesting_guidance_and_mixed_branch(self):
        from knowterra.model import WORLD_INSTRUCTIONS, MAP_OUTLINE_INSTRUCTIONS
        for prompt in (WORLD_INSTRUCTIONS, MAP_OUTLINE_INSTRUCTIONS):
            self.assertIn("独立目标", prompt)
        course, _ = sample()
        course.exploration_map = None
        nodes = course._nodes_by_id()
        nodes["tree"].title = nodes["binary"].title
        self.assertEqual(_map_from_hierarchy(course).exploration_map.children[0].children[0].id, "binary")

    def test_version_guard_cycles_orphans_and_duplicate_placement(self):
        course, _ = sample()
        raw = course.model_dump()
        raw.pop("hierarchy_version")
        with self.assertRaisesRegex(ValidationError, "higher level"):
            ProjectDefinition.model_validate(raw)
        for child, parent in [("binary", "bst"), ("bst", "unknown"), ("bst", "basic"),
                              ("course", "tree"), ("tree", "binary")]:
            invalid = course.model_copy(deep=True)
            invalid._nodes_by_id()[child].parent_id = parent
            with self.assertRaises(ValidationError):
                ProjectDefinition.model_validate(invalid.model_dump())
        course.exploration_map.node_ids.append("insert")
        with self.assertRaisesRegex(ValidationError, "once"):
            ProjectDefinition.model_validate(course.model_dump())

    def test_same_local_id_distinct_origins_and_progress(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/"test.db"
            with TestClient(create_app(Settings(database=path))) as client:
                store = Store(path)
                first, second = [store.create_project(*sample(k)) for k in ("first", "second")]

                def read(pid):
                    data = client.get("/api/projects/"+pid).json()
                    item = next(n for n in data["regions"][0]["nodes"] if n["id"] == "insert")
                    return data, item

                _, original = read(first)
                store.update_progress(first, "insert", "mark")
                left, a = read(first)
                right, b = read(second)
                self.assertEqual(original["origin"], a["origin"])
                self.assertEqual(a["origin"]["project_id"], first)
                self.assertEqual(b["origin"]["project_id"], second)
                self.assertEqual(a["source_refs"], [{"material_id":"first", "page":5}])
                self.assertNotEqual(a["origin"]["revision"], b["origin"]["revision"])
                self.assertTrue(left["progress"]["insert"]["explored"])
                self.assertNotIn("insert", right["progress"])
                self.assertEqual(left["exploration_summary"]["by_node"]["bst"]["explored_rate"], .5)

    def test_over_budget_returns_directory_without_truncating_ancestry(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/"test.db"
            with TestClient(create_app(Settings(database=path))) as client:
                course, materials = sample(extra=10)
                self.assertEqual(len(course.ancestors("insert")), 14)
                pid = Store(path).create_project(course, materials)
                data = client.get("/api/projects/"+pid).json()
                self.assertEqual(data["map_fallback"], "depth")
                self.assertCountEqual(data["exploration_map"]["children"][0]["node_ids"],
                                      course._nodes_by_id().keys())
