import json
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from export_static_preview import export_static_preview  # noqa: E402


class StaticPreviewExportTests(unittest.TestCase):
    def test_exports_builtin_projects_and_static_assets(self):
        with TemporaryDirectory() as temp_dir:
            out = Path(temp_dir) / "static-preview"
            summary = export_static_preview(out)

            status = json.loads((out / "status.json").read_text(encoding="utf-8"))
            projects = json.loads((out / "projects.json").read_text(encoding="utf-8"))

            self.assertFalse(status["model_configured"])
            self.assertTrue(status["static_preview"])
            self.assertEqual(status["atlas_example_id"], "binary-tree-traversal")
            self.assertEqual(status["example_id"], "data-structures")
            self.assertEqual({item["id"] for item in projects}, {
                "binary-tree-traversal",
                "tree-representation",
                "data-structures",
            })
            self.assertEqual(len(summary["projects"]), 3)

            traversal = json.loads((out / "projects" / "binary-tree-traversal.json").read_text(encoding="utf-8"))
            self.assertEqual(traversal["project"]["id"], "binary-tree-traversal")
            self.assertTrue(traversal["project"].get("exploration_map"))
            self.assertGreaterEqual(len(traversal["materials"]), 1)
            self.assertEqual(len(traversal["practices"]), 12)
            self.assertIsNotNone(traversal["knowledge_audit"])

            ds = json.loads((out / "projects" / "data-structures.json").read_text(encoding="utf-8"))
            self.assertEqual(len(ds["quizzes"]), 6)


if __name__ == "__main__":
    unittest.main()
