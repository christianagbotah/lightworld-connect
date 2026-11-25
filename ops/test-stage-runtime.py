"""Regression coverage for atomic runtime staging, without VPS access."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("staging", Path(__file__).with_name("stage-runtime.py"))
staging = importlib.util.module_from_spec(spec)
spec.loader.exec_module(staging)
SHA = "a" * 40
OTHER = "b" * 40

class StageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.releases = self.root / "releases"
        self.releases.mkdir()
        self.archive = self.root / "fixture.tar.gz"

    def fake_extract(self, archive, sha, destination):
        destination.mkdir()
        (destination / "server.js").write_text(sha)

    def test_atomic_stage(self):
        with patch.object(staging.extractor, "verify_and_extract", side_effect=self.fake_extract):
            path = staging.stage(self.archive, SHA, self.releases, 2)
        self.assertEqual(path, self.releases / SHA)
        self.assertEqual((path / "server.js").read_text(), SHA)
        self.assertEqual(list(self.releases.iterdir()), [path])

    def test_no_duplicate_or_overwrite(self):
        existing = self.releases / SHA
        existing.mkdir()
        marker = existing / "keep"
        marker.write_text("original")
        with patch.object(staging.extractor, "verify_and_extract") as extract:
            with self.assertRaises(ValueError):
                staging.stage(self.archive, SHA, self.releases, 2)
            extract.assert_not_called()
        self.assertEqual(marker.read_text(), "original")

    def test_legacy_slot_reserved(self):
        (self.releases / OTHER).mkdir()
        with patch.object(staging.extractor, "verify_and_extract") as extract:
            with self.assertRaises(ValueError):
                staging.stage(self.archive, SHA, self.releases, 1)
            extract.assert_not_called()

    def test_reject_unknown_entry(self):
        (self.releases / "unmanaged").mkdir()
        with self.assertRaises(ValueError):
            staging.stage(self.archive, SHA, self.releases, 2)

    def test_partial_extraction_cleaned(self):
        def fail(archive, sha, destination):
            self.fake_extract(archive, sha, destination)
            raise ValueError("invalid fixture")
        with patch.object(staging.extractor, "verify_and_extract", side_effect=fail):
            with self.assertRaises(ValueError):
                staging.stage(self.archive, SHA, self.releases, 2)
        self.assertEqual(list(self.releases.iterdir()), [])

    def test_existing_release_survives_failed_candidate(self):
        old = self.releases / OTHER
        old.mkdir()
        marker = old / "keep"
        marker.write_text("rollback")
        with patch.object(staging.extractor, "verify_and_extract", side_effect=ValueError("invalid fixture")):
            with self.assertRaises(ValueError):
                staging.stage(self.archive, SHA, self.releases, 2)
        self.assertEqual(marker.read_text(), "rollback")
        self.assertEqual(list(self.releases.iterdir()), [old])

if __name__ == "__main__":
    unittest.main()
