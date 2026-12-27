#!/usr/bin/env python3
"""RakibHQ - virtual 3D AI office. Zero dependencies, Python stdlib only.
Run: python app.py  ->  http://localhost:8000
"""
import base64
import json
import os
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from office import agents as _agents
from office import chat as _chat
from office import db as _db
from office import gemini as _gemini
from office import jobs as _jobs
from office import runtime as _runtime
from office import scheduler as _scheduler
from office import security as _security
from office import tools as _tools

BASE = _runtime.BASE
DB_PATH = _runtime.DEFAULT_DB_PATH
CONFIG_PATH = _runtime.DEFAULT_CONFIG_PATH
WORKSPACE_DIR = _runtime.DEFAULT_WORKSPACE_DIR
FRONTEND_DIR = _runtime.FRONTEND_DIR
FRONTEND = os.path.join(FRONTEND_DIR, "index.html")
GEMINI_MODEL = _runtime.GEMINI_MODEL
NO_KEY_MSG = _runtime.NO_KEY_MSG
MAX_AGENT_TURNS = _runtime.MAX_AGENT_TURNS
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
update_config = _db.update_config
save_settings = _agents.save_settings
save_gmail_settings = _agents.save_gmail_settings
call_gemini = _gemini.call_gemini
stream_gemini = _gemini.stream_gemini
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

# Chat, tools, security, scheduler re-exports
handle_chat_message = _chat.handle_chat_message
build_chat_memory = _chat.build_chat_memory
extract_mentions = _chat.extract_mentions
export_channel_markdown = _chat.export_channel_markdown
make_task_from_message = _chat.make_task_from_message
get_messages = _db.get_messages
search_messages = _db.search_messages
clear_channel_messages = _db.clear_channel_messages
mark_channel_read = _db.mark_channel_read
get_unread_counts = _db.get_unread_counts
list_applied_jobs = _db.list_applied_jobs
add_applied_job = _db.add_applied_job
check_duplicate_applied = _db.check_duplicate_applied
create_approval = _db.create_approval
list_approvals = _db.list_approvals
execute_approved_action = _tools.execute_approved_action
write_workspace_file = _tools.write_workspace_file
safe_workspace_path = _tools.safe_workspace_path
run_python_snippet = _tools.run_python_snippet
process_upload = _tools.process_upload
build_backup_zip_bytes = _tools.build_backup_zip_bytes
restore_backup_zip = _tools.restore_backup_zip
set_network_settings = _security.set_network_settings
verify_pin_value = _security.verify_pin_value
is_pin_required = _security.is_pin_required

_runtime.register_host(sys.modules[__name__])

STATIC_MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
}

AUTH_EXEMPT_API = {"/api/auth/status", "/api/auth/pin"}


def _decide_approval(approval_id, action, preview=None, payload=None):
    """Apply Boss decision to a queued external action approval."""
    appr = _db.get_approval(approval_id)
    if not appr:
        return None
    if action == "edit":
        if appr["status"] != "pending":
            return None
        new_payload = payload if isinstance(payload, dict) else appr["payload"]
        new_prev = preview if isinstance(preview, str) and preview.strip() else appr["preview"]
        return _db.update_approval(approval_id, "pending", appr.get("result", ""), preview=new_prev, payload=new_payload)
    if appr["status"] != "pending":
        return None
    if action == "reject":
        res = _db.update_approval(approval_id, "rejected", "Rejected by Boss — nothing executed.")
        _db.log_activity(f"Boss rejected approval #{approval_id}: {appr['title']}")
        return res
    if action == "approve":
        if isinstance(payload, dict):
            appr["payload"] = payload
        ok, msg = _tools.execute_approved_action(appr)
        new_status = "executed" if ok else "approved_manual"
        res = _db.update_approval(approval_id, new_status, msg, payload=appr["payload"])
        _db.log_activity(f"Boss approved #{approval_id}: {msg}")
        return res
    raise ValueError("action must be approve, reject, or edit")


class Handler(BaseHTTPRequestHandler):
    """HTTP request handler serving static UI files, JSON APIs, and SSE chat stream."""

    def log_message(self, *args):
        pass

    def send_json(self, obj, code=200, extra_headers=None):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def send_bytes(self, data, mime, filename=None, code=200):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def send_file(self, path, mime):
        with open(path, "rb") as f:
            body = f.read()
        self.send_bytes(body, mime)

    def _read_raw_body(self, max_bytes=12 * 1024 * 1024):
        try:
            length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            return b""
        if length <= 0 or length > max_bytes:
            return b""
        return self.rfile.read(length) or b""

    def read_json(self):
        raw = self._read_raw_body()
        if not raw:
            return {}
        try:
            parsed = json.loads(raw)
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

    def _check_auth(self, path):
        if path.startswith("/api/") and path not in AUTH_EXEMPT_API:
            if not _security.is_authorized(self.headers):
                self.send_json({"error": "PIN required", "pin_required": True}, 401)
                return False
        return True

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if not self._check_auth(path):
            return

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
        elif path == "/health":
            self.send_json({"ok": True, "service": "RakibHQ"})
        elif path == "/api/auth/status":
            net = _security.get_network_status()
            self.send_json({
                "pin_required": net["pin_enabled"],
                "authorized": _security.is_authorized(self.headers),
                "network": net,
            })
        elif path == "/api/state":
            self.send_json(get_state())
        elif path == "/api/chat/messages":
            ch = (qs.get("channel") or ["general"])[0]
            try:
                limit = max(1, min(int((qs.get("limit") or ["100"])[0]), 500))
            except ValueError:
                limit = 100
            self.send_json({
                "channel": _chat.normalize_channel(ch),
                "messages": _db.get_messages(_chat.normalize_channel(ch), limit=limit),
                "typing": _chat.get_typing_agents(),
                "unread": _db.get_unread_counts(),
            })
        elif path == "/api/chat/search":
            q = (qs.get("q") or [""])[0]
            ch = (qs.get("channel") or [None])[0]
            norm = _chat.normalize_channel(ch) if ch else None
            self.send_json({"results": _db.search_messages(q, channel=norm)})
        elif path == "/api/chat/export":
            ch = _chat.normalize_channel((qs.get("channel") or ["general"])[0])
            md = _chat.export_channel_markdown(ch).encode("utf-8")
            safe_name = ch.replace(":", "-")
            self.send_bytes(md, "text/markdown; charset=utf-8", filename=f"rakibhq-{safe_name}.md")
        elif path == "/api/workspace/tree":
            self.send_json({"files": _tools.list_workspace_tree()})
        elif path == "/api/workspace/file":
            rel = (qs.get("path") or [""])[0]
            try:
                content = _tools.read_workspace_file(rel)
                if content is None:
                    self.send_json({"error": "file not found"}, 404)
                else:
                    self.send_json({"path": rel, "content": content})
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/workspace/zip":
            zbytes = _tools.build_workspace_zip_bytes()
            self.send_bytes(zbytes, "application/zip", filename="rakibhq-workspace.zip")
        elif path == "/api/applied":
            self.send_json({"applied_jobs": _db.list_applied_jobs()})
        elif path == "/api/deadlines":
            self.send_json({"deadlines": _db.list_deadlines()})
        elif path == "/api/backup/export":
            zbytes = _tools.build_backup_zip_bytes()
            self.send_bytes(zbytes, "application/zip", filename="rakibhq-backup.zip")
        else:
            self.send_json({"error": "not found"}, 404)

    def _handle_chat_send_sse(self, data):
        channel = data.get("channel", "general")
        text = data.get("text", "")
        att_ids = data.get("attachments") if isinstance(data.get("attachments"), list) else None
        if (not isinstance(text, str) or not text.strip()) and not att_ids:
            self.send_json({"error": "Message cannot be empty"}, 400)
            return

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        def _emit(evt, payload):
            chunk = f"event: {evt}\ndata: {json.dumps(payload)}\n\n".encode("utf-8")
            try:
                self.wfile.write(chunk)
                self.wfile.flush()
            except OSError:
                pass

        try:
            _chat.handle_chat_message(channel, text, attachment_ids=att_ids, emit=_emit)
        except Exception as e:
            _emit("error", {"error": str(e)})

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if not self._check_auth(path):
            return

        if path == "/api/backup/import" and "zip" in (self.headers.get("Content-Type") or "").lower():
            raw = self._read_raw_body(max_bytes=50 * 1024 * 1024)
            try:
                res = _tools.restore_backup_zip(raw)
                self.send_json({"ok": True, **res})
            except Exception as e:
                self.send_json({"error": str(e)}, 400)
            return

        data = self.read_json()

        if path == "/api/auth/pin":
            pin = str(data.get("pin", ""))
            tok = _security.create_session_for_pin(pin)
            if not tok:
                self.send_json({"error": "Invalid PIN"}, 401)
                return
            self.send_json(
                {"ok": True},
                extra_headers={"Set-Cookie": f"{_security.AUTH_COOKIE}={tok}; HttpOnly; SameSite=Lax; Path=/"},
            )
        elif path == "/api/chat/send":
            self._handle_chat_send_sse(data)
        elif path == "/api/chat/read":
            ch = _chat.normalize_channel(data.get("channel", "general"))
            _db.mark_channel_read(ch)
            self.send_json({"ok": True, "unread": _db.get_unread_counts()})
        elif path == "/api/chat/clear":
            ch = _chat.normalize_channel(data.get("channel", "general"))
            removed = _db.clear_channel_messages(ch)
            self.send_json({"cleared": removed})
        elif path == "/api/chat/make-task":
            mid = self._parse_int(data)
            task = _chat.make_task_from_message(mid) if mid is not None else None
            self.send_json({"task": task} if task else {"error": "message not found"}, 200 if task else 400)
        elif path == "/api/upload":
            try:
                channel = _chat.normalize_channel(data.get("channel", "general"))
                filename = str(data.get("filename", "upload.txt"))
                mime = str(data.get("mime", ""))
                if isinstance(data.get("content_base64"), str):
                    raw = base64.b64decode(data["content_base64"])
                elif isinstance(data.get("content_text"), str):
                    raw = data["content_text"].encode("utf-8")
                else:
                    raise ValueError("Missing file content")
                att = _tools.process_upload(channel, filename, raw, mime)
                self.send_json({"attachment": att})
            except Exception as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/workspace/run":
            try:
                res = _tools.run_python_snippet(data.get("code", ""), timeout=data.get("timeout", 5))
                self.send_json(res)
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/approvals/decide":
            aid = self._parse_int(data)
            action = str(data.get("action", "")).lower()
            try:
                res = _decide_approval(aid, action, preview=data.get("preview"), payload=data.get("payload")) if aid is not None else None
                self.send_json({"approval": res} if res else {"error": "cannot process approval"}, 200 if res else 400)
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/applied":
            try:
                row = _db.add_applied_job(
                    data.get("company", ""),
                    data.get("role", ""),
                    url=data.get("url", ""),
                    status=data.get("status", "applied"),
                    notes=data.get("notes", ""),
                )
                self.send_json({"applied_job": row})
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/applied/update":
            jid = self._parse_int(data)
            row = _db.update_applied_job(
                jid,
                company=data.get("company"),
                role=data.get("role"),
                status=data.get("status"),
                notes=data.get("notes"),
            ) if jid is not None else None
            self.send_json({"applied_job": row} if row else {"error": "not found"}, 200 if row else 400)
        elif path == "/api/applied/delete":
            jid = self._parse_int(data)
            ok = _db.delete_applied_job(jid) if jid is not None else False
            self.send_json({"ok": ok}, 200 if ok else 400)
        elif path == "/api/deadlines":
            try:
                row = _db.add_deadline(data.get("title", ""), data.get("due_date", ""))
                self.send_json({"deadline": row})
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/deadlines/delete":
            did = self._parse_int(data)
            ok = _db.delete_deadline(did) if did is not None else False
            self.send_json({"ok": ok}, 200 if ok else 400)
        elif path == "/api/schedules":
            sid = str(data.get("id", ""))
            row = _db.update_schedule(sid, time_hhmm=data.get("time_hhmm"), enabled=data.get("enabled"))
            self.send_json({"schedule": row} if row else {"error": "schedule not found"}, 200 if row else 400)
        elif path == "/api/settings/gmail":
            connected = save_gmail_settings(
                client_id=data.get("client_id", ""),
                client_secret=data.get("client_secret", ""),
                refresh_token=data.get("refresh_token", ""),
                sender_email=data.get("sender_email", ""),
                clear=bool(data.get("clear")),
            )
            self.send_json({"connected": connected})
        elif path == "/api/settings/network":
            try:
                net = _security.set_network_settings(
                    bind_mode=data.get("bind_mode"),
                    pin=data.get("pin"),
                    clear_pin=bool(data.get("clear_pin")),
                )
                self.send_json({"network": net, "note": "Restart python app.py to apply localhost/LAN bind mode change."})
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/backup/import":
            try:
                b64 = data.get("zip_base64", "")
                if not isinstance(b64, str) or not b64:
                    raise ValueError("Missing zip_base64 payload")
                res = _tools.restore_backup_zip(base64.b64decode(b64))
                self.send_json({"ok": True, **res})
            except Exception as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/order":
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
    _scheduler.start_scheduler()
    net = _security.get_network_status()
    host = net["bind_host"]
    print(f"RakibHQ office open at http://localhost:8000  (bind: {host})")
    if net["bind_mode"] == "lan":
        print(f"Phone / LAN URL: {net['lan_url']}  (PIN {'enabled' if net['pin_enabled'] else 'NOT set — set one in Settings!'})")
    ThreadingHTTPServer((host, 8000), Handler).serve_forever()
