import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from assistant import job_store, jobs
from assistant.spawn import spawn
from assistant.types import TurnContext
from request_scope import RequestScope, current_scope


class JobTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "jobs.sqlite3"
        self.patch = patch.object(job_store, "DB_PATH", self.db)
        self.patch.start()
        self.scope = RequestScope("alice")
        self.marker = current_scope.set(self.scope)

    def tearDown(self):
        current_scope.reset(self.marker)
        self.patch.stop()
        self.tmp.cleanup()

    def wait(self, owner, job_id, timeout=2):
        deadline = time.time() + timeout
        while time.time() < deadline:
            job = job_store.get(owner, job_id)
            if job and job["status"] not in {"queued", "running"}:
                return job
            time.sleep(0.05)
        self.fail("job did not finish")

    def test_job_runs_and_stays_on_owner(self):
        job = jobs.start("alice", session_id="s1", kind="skill.review",
                         request={"owner": "alice"}, runner=lambda _req: {"band": "product_tool", "messages": []})
        done = self.wait("alice", job["id"])
        self.assertEqual(done["status"], "done")
        self.assertIsNone(job_store.get("bob", job["id"]))

    def test_stop_and_resume_interrupted_job(self):
        started = jobs.start("alice", session_id="s1", kind="skill.agent",
                             request={"owner": "alice", "n": 1},
                             runner=lambda _req: time.sleep(0.4) or {"ok": True})
        jobs.stop("alice", started["id"])
        stopped = self.wait("alice", started["id"])
        self.assertEqual(stopped["status"], "stopped")
        job_store.update("alice", started["id"], status="interrupted")
        resumed = jobs.resume("alice", started["id"], lambda _req: {"ok": True})
        self.assertEqual(resumed["id"], started["id"])
        done = self.wait("alice", resumed["id"])
        self.assertEqual(done["status"], "done")

    def test_restart_marks_running_jobs_interrupted(self):
        job = job_store.create("alice", session_id="s1", kind="skill.review", request={})
        job_store.update("alice", job["id"], status="running")
        self.assertEqual(job_store.mark_interrupted(), 1)
        self.assertEqual(job_store.get("alice", job["id"])["status"], "interrupted")

    def test_spawn_rejects_tools_outside_parent_set(self):
        ctx = TurnContext(message="检查", surface="workbench", authenticated=True,
                          args={"task": "检查草稿", "tools": ["sandbox.exec"]})
        result = spawn(ctx)
        self.assertEqual(result.trace.get("blocked"), "tools")
