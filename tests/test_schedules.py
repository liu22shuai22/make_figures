import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from assistant import schedule_store
from assistant.scheduler import tick


class ScheduleStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "schedules.sqlite3"
        self.patch = patch.object(schedule_store, "DB_PATH", self.db)
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        try:
            self.tmp.cleanup()
        except PermissionError:
            pass

    def test_first_run_and_weekly_advance(self):
        hour, minute, tz = 9, 0, -480
        slot = schedule_store.first_run(hour, minute, tz)
        self.assertGreater(slot, datetime.now(timezone.utc))
        nxt = schedule_store.advance_run("weekly", schedule_store._iso(slot))
        self.assertEqual((nxt - slot).days, 7)

    def test_claim_moves_next_run(self):
        created = schedule_store.create(
            "alice",
            title="周审",
            skill_id="uml-er-review",
            repeat="daily",
            hour=0,
            minute=0,
            tz_offset=0,
            enabled=True,
            providers={"active_id": "t", "providers": [{"id": "t", "kind": "openai", "base_url": "https://x/v1", "model": "m", "api_key": "k"}]},
        )
        past = "2000-01-01T00:00:00+00:00"
        with schedule_store._connect() as db, db:
            db.execute("UPDATE schedules SET next_run=? WHERE id=?", (past, created["id"]))
        claimed = schedule_store.claim_due(datetime.fromisoformat("2020-01-01T00:00:00+00:00"))
        self.assertEqual(claimed["id"], created["id"])
        self.assertEqual(claimed["next_run"], "2000-01-02T00:00:00+00:00")
        refreshed = schedule_store.get("alice", created["id"])
        self.assertEqual(refreshed["next_run"], "2000-01-02T00:00:00+00:00")


class SchedulerTests(unittest.TestCase):
    def test_tick_skips_without_draft(self):
        due = {"id": "s1", "owner": "a", "skill_id": "x", "title": "t", "providers_json": "{}"}
        with patch("assistant.schedule_store.claim_due", side_effect=[due, None]), \
                patch("assistant.schedule_store.record_run") as record:
            tick()
            record.assert_called()


if __name__ == "__main__":
    unittest.main()