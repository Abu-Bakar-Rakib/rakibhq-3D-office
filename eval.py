#!/usr/bin/env python3
"""Eval: routing, no-key behavior, task lifecycle (mocked Gemini), approval flow.
Run: python eval.py
"""
import os
import tempfile

import app

# Isolate eval DB/config in a temp dir - never touches real office data.
_tmp = tempfile.mkdtemp(prefix="rakibhq-eval-")
app.DB_PATH = os.path.join(_tmp, "office.db")
app.CONFIG_PATH = os.path.join(_tmp, "config.json")
app.init_db()

passed = failed = 0


def check(name, cond):
    global passed, failed
    if cond:
        passed += 1
        print(f"PASS {name}")
    else:
        failed += 1
        print(f"FAIL {name}")


# 1. Routing (singular & plural/inflected forms)
check("route job/mail -> job_hunter", app.route_order("Draft a job application mail") == "job_hunter")
check("route jobs/applications -> job_hunter", app.route_order("Find AI jobs and applications") == "job_hunter")
check("route code/bug -> coder", app.route_order("Fix this python bug") == "coder")
check("route bugs/errors -> coder", app.route_order("Debug these python bugs and errors") == "coder")
check("route post -> writer", app.route_order("Write a LinkedIn post") == "writer")
check("route posts -> writer", app.route_order("Draft two LinkedIn posts") == "writer")
check("route other -> chief", app.route_order("Plan my week") == "chief")

# 2. No-key behavior: task waits with clear message, no fake output, cannot approve
task = app.create_order("Draft a job mail for AI Engineer", execute_async=False)
check("no-key task assigned to job_hunter", task["agent"] == "job_hunter")
check("no-key task waiting", task["status"] == "waiting")
check("no-key message shown", task["output"] == app.NO_KEY_MSG)
check("no-key task cannot be approved", app.decide(task["id"], approve=True) is None)
check("state has_key False", app.get_state()["has_key"] is False)

# 3. Lifecycle with mocked Gemini (and mocked job feed for background requeue)
_orig_fetch = app._fetch_json
def _mock_fetch(url, timeout=6):
    if "remotive" in url:
        return {"jobs": [
            {"title": "Junior AI/ML Engineer", "company_name": "DhakaAI", "candidate_required_location": "Worldwide", "tags": ["python", "llm", "rag"], "url": "https://example.com/j1", "publication_date": "2026-12-27"},
            {"title": "Senior Sales Manager", "company_name": "SalesCorp", "candidate_required_location": "US Only", "tags": ["sales"], "url": "https://example.com/j2", "publication_date": "2026-12-26"},
        ]}
    if "remoteok" in url:
        return [{"legal": "notice"}, {"position": "Junior AI/ML Engineer", "company": "DhakaAI", "location": "Worldwide", "tags": ["ai"], "url": "https://example.com/j1", "date": "2026-12-27"}]
    return {}

app._fetch_json = _mock_fetch
app.call_gemini = lambda key, system, user: f"MOCK OUTPUT for: {user}"
app.save_settings("test-key-123")
import time as _time
for _ in range(30):
    t1 = app.get_task(task["id"])
    if t1 and t1["status"] == "waiting" and t1["output"] != app.NO_KEY_MSG:
        break
    _time.sleep(0.05)
check("state has_key True after save", app.get_state()["has_key"] is True)
check("key never in state", "test-key-123" not in str(app.get_state()))

task2 = app.create_order("Write a LinkedIn post about VoltFix", execute_async=False)
check("mocked task waiting approval", task2["status"] == "waiting")
check("mocked output stored", task2["output"].startswith("MOCK OUTPUT"))
agent_state = {a["id"]: a["status"] for a in app.get_state()["agents"]}
check("writer shows waiting-approval", agent_state["writer"] == "waiting-approval")

# 4. Approval flow
approved = app.decide(task2["id"], approve=True)
check("approve -> done", approved["status"] == "done")
check("double approve refused", app.decide(task2["id"], approve=True) is None)

task3 = app.create_order("Fix the login bug in python", execute_async=False)
rejected = app.decide(task3["id"], approve=False)
check("reject -> rejected", rejected["status"] == "rejected")

# 5. Direct assign overrides routing
task4 = app.create_order("Plan my week", agent="coder", execute_async=False)
check("direct assign respected", task4["agent"] == "coder")

# 6. API error handling + retry + recent context
def _boom(key, system, user):
    raise RuntimeError("boom")

app.call_gemini = _boom
task5 = app.create_order("Write a README for VoltFix", execute_async=False)
check("error task status == error", task5["status"] == "error")
check("error task output recorded", task5["output"].startswith("Agent error: boom"))
check("error task cannot be approved", app.decide(task5["id"], approve=True) is None)
agent_state_err = {a["id"]: a["status"] for a in app.get_state()["agents"]}
check("writer idle after error", agent_state_err["writer"] == "idle")

seen_prompts = []
def _capture(key, system, user):
    seen_prompts.append(user)
    return f"MOCK OUTPUT for: {user}"

app.call_gemini = _capture
retried = app.retry_task(task5["id"], execute_async=False)
check("retry error task -> waiting", retried["status"] == "waiting")
check("history passed to agent", "RECENT OFFICE HISTORY" in seen_prompts[-1])

# 7. Live job feed normalization, ranking, deduplication, and job_hunter injection
live_jobs = app.fetch_live_jobs("find remote AI ML job")
check("live jobs fetched, deduped & filtered", len(live_jobs) == 1 and live_jobs[0]["title"] == "Junior AI/ML Engineer")
task6 = app.create_order("find remote AI ML job", execute_async=False)
job_prompt = next((p for p in reversed(seen_prompts) if "find remote AI ML job" in p), "")
check("job_hunter receives LIVE JOB FEED", "LIVE JOB FEED" in job_prompt and "https://example.com/j1" in job_prompt)
app._fetch_json = _orig_fetch

# 8. Startup recovery for orphaned 'working' tasks
app.set_task(task5["id"], status="working", output="")
app.init_db()
recovered = app.get_task(task5["id"])
check("interrupted working task -> error on init_db", recovered["status"] == "error")

# 9. Multi-agent Chief delegation + editable draft + Boss profile
def _delegate_mock(key, system, user):
    return (
        "Chief Plan: Delegating to Job Hunter and Writer.\n"
        '<<<DELEGATIONS\n[{"agent":"job_hunter","task":"Find AI jobs"},{"agent":"writer","task":"Write post"}]\nDELEGATIONS>>>'
    )

app.call_gemini = _delegate_mock
app._fetch_json = _mock_fetch
parent_task = app.create_order("Run full outreach", delegate=True, execute_async=False)
check("chief strips DELEGATIONS block", "DELEGATIONS" not in parent_task["output"])
all_tasks = app.get_state()["tasks"]
children = [t for t in all_tasks if t.get("parent_id") == parent_task["id"]]
check("chief spawns child tasks", len(children) == 2 and {c["agent"] for c in children} == {"job_hunter", "writer"})
app._fetch_json = _orig_fetch

# Edit draft before approval
edited = app.edit_task_output(parent_task["id"], "Edited Chief Plan")
check("edit waiting draft succeeds", edited is not None and edited["output"] == "Edited Chief Plan")
app.decide(parent_task["id"], approve=True)
check("edit done draft refused", app.edit_task_output(parent_task["id"], "Late edit") is None)

# 9b. All-Hands Meeting Mode ("call a meeting")
check("extract_meeting_topic default", app.extract_meeting_topic("call a meeting") is not None)
check("extract_meeting_topic custom", app.extract_meeting_topic("call a meeting about AI job strategy") == "AI job strategy")
check("non-meeting not detected", app.extract_meeting_topic("Write a LinkedIn post") is None)

app.call_gemini = lambda key, system, user: "Let us focus on LLM/RAG outreach and VoltFix demo."
meet_task = app.create_order("call a meeting about Q1 goals", execute_async=False)
st_after_meet = app.get_state()
m_obj = st_after_meet["meeting"]
check("meeting created and concluded", m_obj is not None and m_obj["status"] == "concluded")
check("meeting topic extracted", m_obj["topic"] == "Q1 goals")
check("meeting has 5 speaker turns across 4 agents", len(m_obj["transcript"]) == 5 and {t["agent"] for t in m_obj["transcript"]} == {"chief", "job_hunter", "coder", "writer"})
check("meeting minutes waiting boss approval", meet_task["status"] == "waiting" and "Meeting Minutes: Q1 goals" in meet_task["output"])
ended_m = app.end_meeting(m_obj["id"])
check("end_meeting transitions to ended", ended_m is not None and ended_m["status"] == "ended")
check("double end_meeting returns None", app.end_meeting(m_obj["id"]) is None)

# 10. HTTP handler input validation, static assets, profile, job status, retry/clear
import http.client
import json
import threading
from http.server import ThreadingHTTPServer

srv = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

def req(method, path, body=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    headers = {"Content-Type": "application/json"} if body is not None else {}
    raw = json.dumps(body) if body is not None and not isinstance(body, str) else body
    conn.request(method, path, body=raw, headers=headers)
    resp = conn.getresponse()
    data = resp.read()
    conn.close()
    return resp.status, data

st, _ = req("GET", "/?foo=bar")
check("GET / with query returns 200", st == 200)
st, _ = req("GET", "/assets/styles.css")
check("GET /assets/styles.css returns 200", st == 200)
st, _ = req("GET", "/assets/app.js")
check("GET /assets/app.js returns 200", st == 200)
st, _ = req("GET", "/assets/office3d.js")
check("GET /assets/office3d.js returns 200", st == 200)
st, _ = req("GET", "/assets/../app.py")
check("path traversal blocked -> 404", st == 404)

st, _ = req("POST", "/api/approve", {"id": "not-an-int"})
check("POST /api/approve invalid id -> 400", st == 400)
st, _ = req("POST", "/api/reject", {"id": None})
check("POST /api/reject null id -> 400", st == 400)
st, _ = req("POST", "/api/retry", {"id": "bad"})
check("POST /api/retry invalid id -> 400", st == 400)
st, _ = req("POST", "/api/retry", {"id": task2["id"]})
check("POST /api/retry done task -> 400", st == 400)
st, _ = req("POST", "/api/edit", {"id": parent_task["id"], "output": "x"})
check("POST /api/edit done task -> 400", st == 400)
st, _ = req("POST", "/api/settings", {"gemini_api_key": "   "})
check("POST /api/settings empty key -> 400", st == 400)
st, _ = req("POST", "/api/settings", {"gemini_api_key": 123})
check("POST /api/settings non-str key -> 400", st == 400)
st, _ = req("POST", "/api/profile", {"context": "Custom Rakib profile context"})
check("POST /api/profile saves -> 200", st == 200 and app.get_state()["profile"] == "Custom Rakib profile context")
st, _ = req("POST", "/api/profile", {"context": "   "})
check("POST /api/profile empty -> 400", st == 400)
jobs_saved = app.get_state()["jobs"]
check("saved_jobs populated from live feed", len(jobs_saved) >= 1)
st, _ = req("POST", "/api/job-status", {"id": jobs_saved[0]["id"], "status": "applied"})
check("POST /api/job-status -> 200", st == 200 and app.get_state()["jobs"][0]["status"] == "applied")
st, _ = req("POST", "/api/job-status", {"id": jobs_saved[0]["id"], "status": "bad"})
check("POST /api/job-status invalid -> 400", st == 400)
st, _ = req("POST", "/api/order", {"text": 123, "agent": []})
check("POST /api/order invalid types -> 400", st == 400)
st, _ = req("POST", "/api/order", "[1, 2, 3]")
check("POST /api/order non-dict JSON -> 400", st == 400)
st, _ = req("POST", "/api/meeting", {"topic": 123})
check("POST /api/meeting non-str topic -> 400", st == 400)
st, body = req("POST", "/api/meeting", {"topic": "Weekly standup"})
m_http = json.loads(body).get("meeting")
check("POST /api/meeting starts -> 200", st == 200 and m_http is not None)
st, _ = req("POST", "/api/meeting/end", {"id": m_http["id"]})
check("POST /api/meeting/end -> 200", st == 200)
st, _ = req("POST", "/api/meeting/end", {"id": m_http["id"]})
check("POST /api/meeting/end twice -> 400", st == 400)

st, body = req("POST", "/api/clear", {})
check("POST /api/clear returns 200", st == 200 and json.loads(body)["cleared"] >= 1)
srv.shutdown()
srv.server_close()

# 11. 3D frontend & Windows RUN.bat checks
base_dir = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(base_dir, "frontend", "index.html"), encoding="utf-8") as f:
    html = f.read()
with open(os.path.join(base_dir, "frontend", "office3d.js"), encoding="utf-8") as f:
    o3d = f.read()
check("index.html has Three.js CDN importmap", "three@0.160" in html and "OrbitControls" in o3d)
check("index.html has 3D canvas container", 'id="office3d"' in html and 'id="office3d-fallback"' in html)

run_bat = os.path.join(base_dir, "RUN.bat")
check("RUN.bat exists", os.path.isfile(run_bat))
with open(run_bat, encoding="utf-8") as f:
    bat_txt = f.read().lower()
check("RUN.bat has py/python fallback & pause", "py app.py" in bat_txt and "python app.py" in bat_txt and "pause" in bat_txt)

agents_state = app.get_state()["agents"]
check("agents state has 4 agents with roles", len(agents_state) == 4 and all(a.get("role") for a in agents_state))

# 12. Activity log written
check("activity log has entries", len(app.get_state()["activity"]) >= 5)

print(f"\n{passed}/{passed + failed} passed")
raise SystemExit(1 if failed else 0)
