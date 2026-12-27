#!/usr/bin/env python3
"""RakibHQ - virtual 3D AI office. Zero dependencies, Python stdlib only.
Run: python app.py  ->  http://localhost:8000
"""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from office import agents as _agents
from office import db as _db
from office import gemini as _gemini
from office import jobs as _jobs
from office import runtime as _runtime

BASE = _runtime.BASE
DB_PATH = _runtime.DEFAULT_DB_PATH
CONFIG_PATH = _runtime.DEFAULT_CONFIG_PATH
FRONTEND_DIR = _runtime.FRONTEND_DIR
FRONTEND = os.path.join(FRONTEND_DIR, "index.html")
GEMINI_MODEL = _runtime.GEMINI_MODEL
NO_KEY_MSG = _runtime.NO_KEY_MSG
RAKIB_CONTEXT = _runtime.DEFAULT_RAKIB_CONTEXT

AGENTS = _agents.AGENTS
ROUTING = _agents.ROUTING

# Re-export core symbols so eval.py and tests can import/monkeypatch app.* directly.
route_order = _agents.route_order
now = _db.now
db = _db.db
init_db = _db.init_db
log_activity = _db.log_activity
load_config = _db.load_config
save_settings = _agents.save_settings
call_gemini = _gemini.call_gemini
set_task = _db.set_task
get_task = _db.get_task
get_profile = _db.get_profile
save_profile = _db.save_profile
list_jobs = _db.list_jobs
update_job_status = _db.update_job_status
_fetch_json = _jobs._fetch_json
_normalize_jobs = _jobs._normalize_jobs
_score_job = _jobs._score_job
fetch_live_jobs = _jobs.fetch_live_jobs
format_live_jobs = _jobs.format_live_jobs
build_recent_context = _agents.build_recent_context
execute_task = _agents.execute_task
create_order = _agents.create_order
create_briefing = _agents.create_briefing
start_meeting = _agents.start_meeting
end_meeting = _agents.end_meeting
run_meeting = _agents.run_meeting
extract_meeting_topic = _agents.extract_meeting_topic
edit_task_output = _agents.edit_task_output
decide = _agents.decide
retry_task = _agents.retry_task
clear_finished = _agents.clear_finished
get_state = _agents.get_state

_runtime.register_host(sys.modules[__name__])

STATIC_MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
}


class Handler(BaseHTTPRequestHandler):
    """HTTP request handler serving static UI files and JSON office APIs."""

    def log_message(self, *args):
        pass

    def send_json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path, mime):
        with open(path, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            return {}
        if length <= 0:
            return {}
        try:
            parsed = json.loads(self.rfile.read(length) or b"{}")
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}

    def _parse_int(self, data, key="id"):
        raw = data.get(key, 0)
        if isinstance(raw, bool):
            return None
        try:
            return int(raw)
        except (TypeError, ValueError):
            return None

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/":
            self.send_file(FRONTEND, "text/html; charset=utf-8")
        elif path.startswith("/assets/"):
            rel = path[len("/assets/"):]
            ext = os.path.splitext(rel)[1].lower()
            target = os.path.abspath(os.path.join(FRONTEND_DIR, rel))
            root = os.path.abspath(FRONTEND_DIR)
            if (
                ext not in STATIC_MIME
                or not rel
                or os.path.commonpath([root, target]) != root
                or not os.path.isfile(target)
            ):
                self.send_json({"error": "not found"}, 404)
                return
            self.send_file(target, STATIC_MIME[ext])
        elif path == "/api/state":
            self.send_json(get_state())
        elif path == "/health":
            self.send_json({"ok": True, "service": "RakibHQ"})
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        data = self.read_json()
        if path == "/api/order":
            try:
                task = create_order(
                    data.get("text", ""),
                    data.get("agent"),
                    delegate=bool(data.get("delegate")),
                )
                self.send_json({"task": task})
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/briefing":
            task = create_briefing()
            self.send_json({"task": task})
        elif path == "/api/meeting":
            topic = data.get("topic", "")
            if topic is not None and not isinstance(topic, str):
                self.send_json({"error": "topic must be a string"}, 400)
                return
            res = start_meeting(topic)
            self.send_json(res)
        elif path == "/api/meeting/end":
            mid = self._parse_int(data) if "id" in data else None
            if "id" in data and mid is None:
                self.send_json({"error": "invalid meeting id"}, 400)
                return
            m = end_meeting(mid)
            self.send_json({"meeting": m} if m else {"error": "no active meeting"}, 200 if m else 400)
        elif path == "/api/edit":
            task_id = self._parse_int(data)
            try:
                task = edit_task_output(task_id, data.get("output", "")) if task_id is not None else None
                self.send_json({"task": task} if task else {"error": "cannot edit"}, 200 if task else 400)
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/approve":
            task_id = self._parse_int(data)
            task = decide(task_id, approve=True) if task_id is not None else None
            self.send_json({"task": task} if task else {"error": "cannot approve"}, 200 if task else 400)
        elif path == "/api/reject":
            task_id = self._parse_int(data)
            task = decide(task_id, approve=False) if task_id is not None else None
            self.send_json({"task": task} if task else {"error": "cannot reject"}, 200 if task else 400)
        elif path == "/api/retry":
            task_id = self._parse_int(data)
            task = retry_task(task_id) if task_id is not None else None
            self.send_json({"task": task} if task else {"error": "cannot retry"}, 200 if task else 400)
        elif path == "/api/clear":
            self.send_json({"cleared": clear_finished()})
        elif path == "/api/settings":
            try:
                has_key = save_settings(data.get("gemini_api_key", ""))
                self.send_json({"has_key": has_key})  # key itself never returned
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/profile":
            try:
                ctx = save_profile(data.get("context", ""))
                self.send_json({"profile": ctx})
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/job-status":
            job_id = self._parse_int(data)
            try:
                job = update_job_status(job_id, data.get("status", "")) if job_id is not None else None
                self.send_json({"job": job} if job else {"error": "cannot update job"}, 200 if job else 400)
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
        else:
            self.send_json({"error": "not found"}, 404)


if __name__ == "__main__":
    init_db()
    print("RakibHQ office open at http://localhost:8000  (Ctrl+C to close)")
    ThreadingHTTPServer(("127.0.0.1", 8000), Handler).serve_forever()
