import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.knowterra.main import MAX_FILES_PER_PROJECT, create_app
from backend.knowterra.model import ModelError, Settings
from backend.knowterra.schema import MAX_PROJECT_REGIONS, SourcePage


class UploadCapacityTest(unittest.TestCase):
    def test_both_endpoints_keep_one_region_for_overview(self):
        limit = MAX_PROJECT_REGIONS - 1
        self.assertEqual(MAX_FILES_PER_PROJECT, limit)
        self.assertGreaterEqual(limit, 10)
        files = [("files", (f"chapter-{i}.pptx", b"slide")) for i in range(limit + 1)]
        with (
            tempfile.TemporaryDirectory() as folder,
            TestClient(create_app(Settings(database=Path(folder) / "test.db"))) as client,
            patch("backend.knowterra.main.extract_document", return_value=(
                "pptx", [SourcePage(number=1, text="test")]
            )) as extract,
            patch("backend.knowterra.main.generate_project", side_effect=ModelError("sentinel")) as build,
        ):
            for endpoint in ("/api/projects", "/api/projects/stream"):
                extract.reset_mock()
                build.reset_mock()
                rejected = client.post(endpoint, files=files)
                self.assertEqual(rejected.status_code, 422)
                self.assertIn(str(limit), rejected.json()["detail"])
                extract.assert_not_called()
                build.assert_not_called()
                accepted = client.post(endpoint, files=files[:limit])
                self.assertIn("sentinel", accepted.text)
                build.assert_called_once()
                self.assertEqual(len(build.call_args.args[1]), limit)
