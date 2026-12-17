import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from discovery_survey import CHANNELS, collection_enabled, record_event, read_totals


class DiscoverySurveyTests(unittest.TestCase):
    def test_collection_default_off(self):
        with patch.dict(os.environ, {}, clear=True):
            os.environ.pop("SEMANTIC_SAND_DISCOVERY_COLLECT", None)
            self.assertFalse(collection_enabled())

    def test_record_when_enabled(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "discovery-survey.sqlite3"
            with patch.dict(os.environ, {"SEMANTIC_SAND_DISCOVERY_COLLECT": "1"}):
                with patch("discovery_survey.DB_PATH", db):
                    record_event(
                        channel="github",
                        dismissed=False,
                        locale="zh",
                        username=None,
                        client_id="abc12345",
                    )
                    totals = read_totals()
            self.assertEqual(totals.get("github"), 1)

    def test_channel_whitelist(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "discovery-survey.sqlite3"
            with patch.dict(os.environ, {"SEMANTIC_SAND_DISCOVERY_COLLECT": "1"}):
                with patch("discovery_survey.DB_PATH", db):
                    with self.assertRaises(ValueError):
                        record_event(
                            channel="not-a-channel",
                            dismissed=False,
                            locale="en",
                            username="alice",
                            client_id=None,
                        )
                    self.assertIn("github", CHANNELS)


if __name__ == "__main__":
    unittest.main()