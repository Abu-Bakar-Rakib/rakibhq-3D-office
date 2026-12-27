"""Agent roster, keyword routing, multi-agent delegation, and task lifecycle."""
import json
import re
import threading
import time

from . import db as store
from . import gemini, jobs as job_feed, runtime

AGENTS = {
    "chief": {
        "name": "Chief of Staff", "emoji": "🧭", "room": "Boss Office",
        "role": "You are Rakib's Chief of Staff. Act immediately: break orders into a "
                "concrete action plan, specify which agent (Job Hunter, Coder, Writer) "
                "handles each step, and give short decision-ready next orders. Never ask "
                "back with generic 'standing by' replies unless critical info is missing.",
    },
    "job_hunter": {
        "name": "Job Hunter", "emoji": "🎯", "room": "Career Room",
        "role": "You are Rakib's Job Hunter. Act immediately using his profile "
                "(AI/ML, LLM/RAG, NLP, Computer Vision, Python, PyTorch, FastAPI, Django; "
                "Bangladesh & remote international). When a LIVE JOB FEED is provided, "
                "pick the best matching roles ONLY from that feed with exact company, role, "
                "location/eligibility, source URL, and fit summary — never invent URLs or "
                "fake listings. Skip duplicates already in recent office history. Also "
                "immediately draft 1-2 tailored application emails in his detailed "
                "professional style with project line and signature title "
                "'AI/ML || NLP || Researcher'. Never reply 'standing by' without deliverables.",
    },
    "coder": {
        "name": "Coder", "emoji": "💻", "room": "Engineering Room",
        "role": "You are Rakib's Coder. Deliver clean, runnable, lightweight code right "
                "away (his laptop is weak: prefer zero-dependency or API-based, "
                "Kaggle/Antigravity friendly), fix bugs, and give exact run steps.",
    },
    "writer": {
        "name": "Writer", "emoji": "✍️", "room": "Content Room",
        "role": "You are Rakib's Writer. Deliver complete LinkedIn posts, READMEs, "
                "resume lines, or drafts right away in a direct professional voice. "
                "Short, honest, no hype.",
    },
}

ROUTING = [
    ("job_hunter", [
        "job", "jobs", "mail", "mails", "email", "emails",
        "apply", "applying", "applied", "application", "applications",
        "hr", "career", "careers", "interview", "interviews",
        "professor", "professors", "cv", "cvs", "resume", "resumes",
    ]),
    ("coder", [
        "code", "coding", "build", "builds", "bug", "bugs",
        "fix", "fixes", "fixed", "fixing", "python", "app", "apps",
        "project", "projects", "github", "error", "errors", "debug", "debugging",
    ]),
    ("writer", [
        "post", "posts", "write", "writing", "readme", "readmes",
        "linkedin", "caption", "captions", "article", "articles", "summary post",
    ]),
]

DELEGATION_INSTRUCTION = (
    "\n\nDELEGATION MODE ACTIVE: If this order involves work for other agents "
    "(job_hunter, coder, writer), include at the VERY END of your reply a JSON block "
    "wrapped exactly like:\n"
    "<<<DELEGATIONS\n"
    '[{"agent": "job_hunter", "task": "..."}]\n'
    "DELEGATIONS>>>\n"
    "Use only agent keys from ['job_hunter', 'coder', 'writer'] (at most 3 items)."
)


MEETING_RE = re.compile(
    r"\b(?:call|start|hold|convene)\s+(?:a\s+|an\s+)?(?:team\s+|all[- ]hands\s+)?meeting\b|\bcall\s+meeting\b",
    re.IGNORECASE,
)


def extract_meeting_topic(text):
    """Return a meeting topic if text asks to call a meeting, else None."""
    if not isinstance(text, str) or not MEETING_RE.search(text):
        return None
    m = re.search(r"(?:\babout\b|\bon\b|\bregarding\b|\bfor\b|:)\s*(.+)$", text.strip(), re.IGNORECASE)
    topic = m.group(1).strip(" .!?") if m else ""
    return topic or "Team Sync: Priorities, Job Pipeline & Next Actions"


def route_order(text):
    """Select an agent by matching whole keywords against the order text."""
    t = text.lower()
    for agent, keywords in ROUTING:
        if any(re.search(r"\b" + re.escape(k) + r"\b", t) for k in keywords):
            return agent
    return "chief"


def build_recent_context(exclude_task_id, limit=6):
    """Summarize recent finished or waiting tasks for cross-task continuity."""
    no_key_msg = runtime.get("NO_KEY_MSG", runtime.NO_KEY_MSG)
    conn = store.db()
    rows = conn.execute(
        "SELECT id, agent, status, text, output FROM tasks "
        "WHERE id != ? AND status IN ('done', 'waiting') AND output != ? "
        "ORDER BY id DESC LIMIT ?",
        (exclude_task_id, no_key_msg, limit),
    ).fetchall()
    conn.close()
    if not rows:
        return ""
    lines = ["RECENT OFFICE HISTORY (for context and duplicate checking):"]
    for r in rows:
        snippet = (r["output"] or "").replace("\n", " ").strip()[:180]
        lines.append(f"- #{r['id']} [{AGENTS[r['agent']]['name']}] ({r['status']}): {r['text']} -> {snippet}")
    return "\n".join(lines)


def _extract_delegations(output):
    """Parse optional <<<DELEGATIONS [...] DELEGATIONS>>> block from Chief output."""
    m = re.search(r"<<<DELEGATIONS\s*(\[[\s\S]*?\])\s*DELEGATIONS>>>", output)
    if not m:
        return output, []
    cleaned = (output[:m.start()] + output[m.end():]).strip()
    try:
        items = json.loads(m.group(1))
    except json.JSONDecodeError:
        return cleaned, []
    valid = []
    if isinstance(items, list):
        for item in items[:3]:
            if not isinstance(item, dict):
                continue
            ag = item.get("agent")
            tk = (item.get("task") or "").strip() if isinstance(item.get("task"), str) else ""
            if ag in ("job_hunter", "coder", "writer") and tk:
                valid.append({"agent": ag, "task": tk})
    return cleaned, valid


def save_settings(api_key):
    """Validate and save Gemini API key (preserving sibling config keys), then requeue tasks waiting on a key."""
    if not isinstance(api_key, str):
        raise ValueError("API key must be a string")
    key = api_key.strip()
    if not key:
        raise ValueError("API key is empty")
    store.update_config({"gemini_api_key": key})
    store.log_activity("Boss saved Gemini API key in Settings")
    no_key_msg = runtime.get("NO_KEY_MSG", runtime.NO_KEY_MSG)
    conn = store.db()
    rows = conn.execute(
        "SELECT id FROM tasks WHERE status='waiting' AND output=?", (no_key_msg,)
    ).fetchall()
    conn.close()
    for row in rows:
        threading.Thread(target=execute_task, args=(row["id"],), daemon=True).start()
    return True


def save_gmail_settings(client_id="", client_secret="", refresh_token="", sender_email="", clear=False):
    """Save or clear Gmail OAuth credentials locally in config.json (never returned to UI)."""
    if clear:
        store.update_config({
            "gmail_client_id": "",
            "gmail_client_secret": "",
            "gmail_refresh_token": "",
            "gmail_sender_email": "",
        })
        store.log_activity("Boss disconnected Gmail API credentials")
        return False
    updates = {}
    if isinstance(client_id, str) and client_id.strip():
        updates["gmail_client_id"] = client_id.strip()
    if isinstance(client_secret, str) and client_secret.strip():
        updates["gmail_client_secret"] = client_secret.strip()
    if isinstance(refresh_token, str) and refresh_token.strip():
        updates["gmail_refresh_token"] = refresh_token.strip()
    if isinstance(sender_email, str):
        updates["gmail_sender_email"] = sender_email.strip()
    if updates:
        store.update_config(updates)
        store.log_activity("Boss updated Gmail API settings")
    cfg = store.load_config()
    return bool(cfg.get("gmail_client_id") and cfg.get("gmail_client_secret") and cfg.get("gmail_refresh_token"))


def execute_task(task_id, execute_children_async=True):
    """Run one task with Gemini (and live jobs / Chief delegation when applicable)."""
    task = store.get_task(task_id)
    if not task:
        return
    no_key_msg = runtime.get("NO_KEY_MSG", runtime.NO_KEY_MSG)
    api_key = store.load_config().get("gemini_api_key", "")
    if not api_key:
        store.set_task(task_id, status="waiting", output=no_key_msg)
        return

    agent = AGENTS[task["agent"]]
    store.set_task(task_id, status="working", output="")
    store.log_activity(f"{agent['name']} started: {task['text'][:80]}")
    try:
        meta = {}
        try:
            if task.get("meta"):
                meta = json.loads(task["meta"])
        except json.JSONDecodeError:
            meta = {}

        history = build_recent_context(task_id)
        parts = [task["text"]]
        if task["agent"] == "job_hunter":
            fetch_fn = runtime.get("fetch_live_jobs", job_feed.fetch_live_jobs)
            live_jobs = fetch_fn(task["text"], seen_text=history)
            if live_jobs:
                store.upsert_jobs(task_id, live_jobs)
                meta["jobs"] = [
                    {
                        "title": j.get("title", ""),
                        "company": j.get("company", ""),
                        "location": j.get("location", ""),
                        "url": j.get("url", ""),
                        "source": j.get("source", ""),
                    }
                    for j in live_jobs[:8]
                ]
                parts.append(job_feed.format_live_jobs(live_jobs))

        if history:
            parts.append(history)

        sys_prompt = agent["role"] + "\n\n" + store.get_profile()
        if task["agent"] == "chief" and meta.get("delegate") and not task.get("parent_id"):
            sys_prompt += DELEGATION_INSTRUCTION

        gemini_fn = runtime.get("call_gemini", gemini.call_gemini)
        raw_output = gemini_fn(api_key, sys_prompt, "\n\n".join(parts))

        delegations = []
        output = raw_output
        if task["agent"] == "chief" and not task.get("parent_id"):
            output, delegations = _extract_delegations(raw_output)
            if delegations:
                meta["delegated"] = delegations

        store.set_task(task_id, status="waiting", output=output, meta=meta if meta else "")
        store.log_activity(f"{agent['name']} finished, waiting for boss approval")

        for item in delegations:
            create_order(
                item["task"],
                agent=item["agent"],
                execute_async=execute_children_async,
                parent_id=task_id,
            )
    except Exception as e:  # network/API errors shown honestly, never faked
        store.set_task(task_id, status="error", output=f"Agent error: {e}")
        store.log_activity(f"{agent['name']} hit an error: {e}")


def run_meeting(meeting_id, task_id, delay_gather=True):
    """Execute a multi-turn team discussion in the meeting room."""
    meeting = store.get_meeting(meeting_id)
    if not meeting:
        return
    api_key = store.load_config().get("gemini_api_key", "")
    if not api_key:
        no_key_msg = runtime.get("NO_KEY_MSG", runtime.NO_KEY_MSG)
        store.set_task(task_id, status="waiting", output=no_key_msg)
        store.update_meeting(meeting_id, status="ended", active_speaker="")
        return

    if delay_gather:
        time.sleep(2.4)

    store.set_task(task_id, status="working", output="")
    store.update_meeting(meeting_id, status="discussing", active_speaker="chief")

    profile = store.get_profile()
    history = build_recent_context(task_id, limit=5)
    jobs = store.list_jobs(limit=6)
    job_ctx = ", ".join(f"{j['title']} @ {j['company']} ({j['status']})" for j in jobs) or "none saved yet"
    gemini_fn = runtime.get("call_gemini", gemini.call_gemini)

    turns = [
        ("chief", "Open the meeting clearly: state the agenda and ask Job Hunter, Coder, and Writer for focused updates."),
        ("job_hunter", "Share concrete job-hunt status, target roles/pipeline updates, and outreach priorities for this topic."),
        ("coder", "Share technical/engineering priorities, key portfolio projects to highlight or build, and concrete technical next steps."),
        ("writer", "Share concise messaging, LinkedIn/resume positioning, and communication deliverables for this plan."),
        ("chief", "Synthesize everyone's input into a crisp, numbered Action Plan with clear owner assignments for Rakib to approve."),
    ]

    transcript = []
    try:
        for idx, (agent_key, instruction) in enumerate(turns):
            cur_m = store.get_meeting(meeting_id)
            if cur_m and cur_m["status"] == "ended":
                store.set_task(task_id, status="rejected", output="Meeting ended by Boss before completion.")
                return

            store.update_meeting(meeting_id, active_speaker=agent_key)
            ag = AGENTS[agent_key]
            prior_text = "\n".join(f"{t['name']}: {t['text']}" for t in transcript) or "(Meeting just started)"
            sys_prompt = (
                f"{ag['role']}\n\n{profile}\n\n"
                "MEETING MODE: You are sitting with the rest of Rakib's team in the Meeting Room. "
                "Respond in a crisp, professional executive style (2-4 concise sentences, no filler). "
                "Reference points raised by colleagues when relevant."
            )
            user_prompt = (
                f"Meeting Topic: {meeting['topic']}\n"
                f"Tracked Jobs: {job_ctx}\n"
                f"{history}\n\n"
                f"Discussion so far:\n{prior_text}\n\n"
                f"Your turn ({ag['name']}): {instruction}"
            )
            reply = gemini_fn(api_key, sys_prompt, user_prompt).strip()
            entry = {
                "agent": agent_key,
                "name": ag["name"],
                "emoji": ag["emoji"],
                "text": reply,
                "created": store.now(),
            }
            transcript.append(entry)
            store.update_meeting(meeting_id, transcript=transcript)
            store.log_activity(f"{ag['name']} spoke in meeting (#{meeting_id})")

        minutes = "\n\n".join(f"**{t['emoji']} {t['name']}:**\n{t['text']}" for t in transcript)
        final_doc = f"# Meeting Minutes: {meeting['topic']}\n\n{minutes}"
        summary = transcript[-1]["text"] if transcript else ""
        store.update_meeting(meeting_id, status="concluded", active_speaker="", summary=summary)
        store.set_task(task_id, status="waiting", output=final_doc)
        store.log_activity(f"All-Hands Meeting #{meeting_id} concluded — Action Plan ready for Boss approval")
    except Exception as e:
        store.update_meeting(meeting_id, status="ended", active_speaker="")
        store.set_task(task_id, status="error", output=f"Agent error: {e}")
        store.log_activity(f"Meeting #{meeting_id} hit an error: {e}")


def start_meeting(topic=None, execute_async=True, order_text=None):
    """Convene all 4 agents in the meeting room for a live multi-turn discussion."""
    clean_topic = (topic or "").strip() if isinstance(topic, str) else ""
    if not clean_topic:
        clean_topic = "Team Sync: Priorities, Job Pipeline & Next Actions"

    task_text = (order_text or f"Call a meeting: {clean_topic}").strip()
    conn = store.db()
    cur = conn.execute(
        "INSERT INTO tasks (text, agent, status, parent_id, meta, created, updated) VALUES (?, 'chief', 'todo', NULL, '', ?, ?)",
        (task_text, store.now(), store.now()),
    )
    task_id = cur.lastrowid
    conn.commit()
    conn.close()

    api_key = store.load_config().get("gemini_api_key", "")
    if not api_key:
        no_key_msg = runtime.get("NO_KEY_MSG", runtime.NO_KEY_MSG)
        store.set_task(task_id, status="waiting", output=no_key_msg)
        store.log_activity("Boss called a meeting (waiting for Gemini API key)")
        return {"task": store.get_task(task_id), "meeting": None}

    meeting = store.create_meeting(clean_topic)
    store.update_meeting(meeting["id"], task_id=task_id)
    store.log_activity(f"Boss called an All-Hands Meeting: {clean_topic[:80]}")

    if execute_async:
        threading.Thread(target=run_meeting, args=(meeting["id"], task_id, True), daemon=True).start()
    else:
        run_meeting(meeting["id"], task_id, delay_gather=False)
    return {"task": store.get_task(task_id), "meeting": store.get_meeting(meeting["id"])}


def end_meeting(meeting_id=None):
    """End the active or latest meeting so agents walk back to their desks."""
    target = store.get_meeting(meeting_id) if meeting_id else store.get_latest_meeting()
    if not target or target["status"] == "ended":
        return None
    updated = store.update_meeting(target["id"], status="ended", active_speaker="")
    store.log_activity(f"Boss ended Meeting #{target['id']} — team returning to desks")
    return updated


def create_order(text, agent=None, execute_async=True, delegate=False, parent_id=None):
    """Create a task order, route it, and dispatch execution."""
    if text is None:
        text = ""
    elif not isinstance(text, str):
        raise ValueError("Order text must be a string")
    text = text.strip()
    if not text:
        raise ValueError("Order text is empty")

    if parent_id is None:
        meeting_topic = extract_meeting_topic(text)
        if meeting_topic is not None:
            res = start_meeting(meeting_topic, execute_async=execute_async, order_text=text)
            return res["task"]

    if delegate and (not isinstance(agent, str) or agent not in AGENTS):
        agent = "chief"
    elif not isinstance(agent, str) or agent not in AGENTS:
        agent = route_order(text)

    meta = json.dumps({"delegate": True}) if delegate else ""
    conn = store.db()
    cur = conn.execute(
        "INSERT INTO tasks (text, agent, status, parent_id, meta, created, updated) VALUES (?, ?, 'todo', ?, ?, ?, ?)",
        (text, agent, parent_id, meta, store.now(), store.now()),
    )
    task_id = cur.lastrowid
    conn.commit()
    conn.close()

    prefix = f"Chief delegated #{parent_id} -> " if parent_id else "Boss order -> "
    store.log_activity(f"{prefix}{AGENTS[agent]['name']}: {text[:80]}")

    if execute_async:
        threading.Thread(target=execute_task, args=(task_id,), daemon=True).start()
    else:
        execute_task(task_id, execute_children_async=False)
    return store.get_task(task_id)


def create_briefing(execute_async=True):
    """Ask Chief of Staff for an executive briefing across today's pipeline."""
    jobs = store.list_jobs(limit=10)
    job_lines = ", ".join(f"{j['title']} @ {j['company']} ({j['status']})" for j in jobs[:6]) or "none saved yet"
    prompt = (
        "Prepare Rakib's concise Chief of Staff Daily Briefing summarizing recent task "
        f"progress, pending approvals, and priority next actions. Tracked jobs: {job_lines}."
    )
    return create_order(prompt, agent="chief", execute_async=execute_async)


def edit_task_output(task_id, output):
    """Allow Boss to edit a waiting draft before approving."""
    if not isinstance(output, str) or not output.strip():
        raise ValueError("Draft output cannot be empty")
    task = store.get_task(task_id)
    no_key_msg = runtime.get("NO_KEY_MSG", runtime.NO_KEY_MSG)
    if not task or task["status"] != "waiting" or task["output"] == no_key_msg:
        return None
    store.set_task(task_id, output=output.strip())
    store.log_activity(f"Boss edited draft for task #{task_id}")
    return store.get_task(task_id)


def decide(task_id, approve):
    """Approve or reject a waiting task."""
    task = store.get_task(task_id)
    no_key_msg = runtime.get("NO_KEY_MSG", runtime.NO_KEY_MSG)
    if not task or task["status"] != "waiting":
        return None
    if approve and task["output"] == no_key_msg:
        return None
    status = "done" if approve else "rejected"
    store.set_task(task_id, status=status)
    store.log_activity(
        f"Boss {'approved' if approve else 'rejected'} task #{task_id} ({AGENTS[task['agent']]['name']})"
    )
    return store.get_task(task_id)


def retry_task(task_id, execute_async=True):
    """Retry a failed, rejected, or waiting task."""
    task = store.get_task(task_id)
    if not task or task["status"] not in ("error", "rejected", "waiting"):
        return None
    store.set_task(task_id, status="todo", output="")
    store.log_activity(f"Boss retried task #{task_id} ({AGENTS[task['agent']]['name']})")
    if execute_async:
        threading.Thread(target=execute_task, args=(task_id,), daemon=True).start()
    else:
        execute_task(task_id, execute_children_async=False)
    return store.get_task(task_id)


def clear_finished():
    """Remove completed, rejected, and errored tasks from the board."""
    conn = store.db()
    cur = conn.execute("DELETE FROM tasks WHERE status IN ('done', 'rejected', 'error')")
    removed = cur.rowcount
    conn.commit()
    conn.close()
    if removed:
        store.log_activity(f"Boss cleared {removed} finished task(s) from the board")
    return removed


def get_state():
    """Assemble full UI state snapshot for /api/state."""
    from . import chat as chat_mod, security, tools

    no_key_msg = runtime.get("NO_KEY_MSG", runtime.NO_KEY_MSG)
    conn = store.db()
    tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks ORDER BY id DESC LIMIT 100")]
    activity = [dict(r) for r in conn.execute("SELECT * FROM activity ORDER BY id DESC LIMIT 30")]
    conn.close()

    typing_now = set(chat_mod.get_typing_agents())
    approvals = store.list_approvals(limit=50)
    pending_approvals = sum(1 for a in approvals if a["status"] == "pending")

    agents = []
    for key, a in AGENTS.items():
        mine = [t for t in tasks if t["agent"] == key]
        if key in typing_now or any(t["status"] == "working" for t in mine):
            status = "working"
        elif any(t["status"] == "waiting" and t["output"] != no_key_msg for t in mine):
            status = "waiting-approval"
        else:
            status = "idle"
        current = next((t for t in mine if t["status"] in ("working", "waiting")), None)
        agents.append({
            "id": key,
            "name": a["name"],
            "emoji": a["emoji"],
            "room": a["room"],
            "role": a["role"],
            "status": status,
            "typing": key in typing_now,
            "current_task": current["text"] if current else "",
        })

    return {
        "agents": agents,
        "typing": sorted(typing_now),
        "tasks": tasks,
        "activity": activity,
        "jobs": store.list_jobs(limit=25),
        "applied_jobs": store.list_applied_jobs(limit=100),
        "deadlines": store.list_deadlines(),
        "approvals": approvals,
        "pending_approvals": pending_approvals,
        "schedules": store.list_schedules(),
        "workspace_files": tools.list_workspace_tree(),
        "unread": store.get_unread_counts(),
        "gmail": tools.gmail_status(),
        "network": security.get_network_status(),
        "meeting": store.get_latest_meeting(),
        "profile": store.get_profile(),
        "has_key": bool(store.load_config().get("gemini_api_key")),
        "no_key_msg": no_key_msg,
    }
