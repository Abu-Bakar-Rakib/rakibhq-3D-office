"""SQLite persistence: tasks, chat, approvals, tools, schedules, and config."""
import json
import os
import sqlite3
from datetime import datetime, timezone

from . import runtime


def now():
    """Return current UTC ISO-8601 timestamp with seconds precision."""
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def db_path():
    return runtime.get("DB_PATH", runtime.DEFAULT_DB_PATH)


def config_path():
    return runtime.get("CONFIG_PATH", runtime.DEFAULT_CONFIG_PATH)


def workspace_dir():
    return runtime.get("WORKSPACE_DIR", runtime.DEFAULT_WORKSPACE_DIR)


def db():
    """Open a SQLite connection with row mapping and lock timeout."""
    path = db_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    conn = sqlite3.connect(path, timeout=15.0)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    """Initialize schema, run column migrations, seed defaults, recover stuck tasks."""
    conn = db()
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            text TEXT NOT NULL,
            agent TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'todo',
            output TEXT DEFAULT '',
            parent_id INTEGER DEFAULT NULL,
            meta TEXT DEFAULT '',
            created TEXT NOT NULL,
            updated TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS activity (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            message TEXT NOT NULL,
            created TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS settings_profile (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            context TEXT NOT NULL,
            updated TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS saved_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id INTEGER,
            title TEXT NOT NULL,
            company TEXT NOT NULL,
            location TEXT DEFAULT '',
            url TEXT NOT NULL UNIQUE,
            source TEXT DEFAULT '',
            status TEXT NOT NULL DEFAULT 'found',
            created TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS meetings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            topic TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'gathering',
            active_speaker TEXT DEFAULT '',
            transcript TEXT NOT NULL DEFAULT '[]',
            summary TEXT DEFAULT '',
            task_id INTEGER DEFAULT NULL,
            created TEXT NOT NULL,
            updated TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            channel TEXT NOT NULL,
            sender TEXT NOT NULL,
            sender_name TEXT NOT NULL,
            sender_type TEXT NOT NULL,
            text TEXT NOT NULL,
            reply_to INTEGER DEFAULT NULL,
            attachments TEXT DEFAULT '',
            meta TEXT DEFAULT '',
            created TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel, id);
        CREATE TABLE IF NOT EXISTS channel_reads (
            channel TEXT PRIMARY KEY,
            last_read_id INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS applied_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company TEXT NOT NULL,
            role TEXT NOT NULL,
            url TEXT DEFAULT '',
            applied_date TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'applied',
            notes TEXT DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS deadlines (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            due_date TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'open',
            created TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS approvals (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id INTEGER DEFAULT NULL,
            action_type TEXT NOT NULL,
            title TEXT NOT NULL,
            preview TEXT NOT NULL,
            payload TEXT NOT NULL DEFAULT '{}',
            status TEXT NOT NULL DEFAULT 'pending',
            result TEXT DEFAULT '',
            created TEXT NOT NULL,
            updated TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS schedules (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            time_hhmm TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 0,
            last_run_date TEXT DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS attachments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            channel TEXT DEFAULT '',
            filename TEXT NOT NULL,
            mime TEXT DEFAULT '',
            content_text TEXT NOT NULL,
            size INTEGER NOT NULL DEFAULT 0,
            created TEXT NOT NULL
        );
        """
    )
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(tasks)").fetchall()}
    if "parent_id" not in cols:
        conn.execute("ALTER TABLE tasks ADD COLUMN parent_id INTEGER DEFAULT NULL")
    if "meta" not in cols:
        conn.execute("ALTER TABLE tasks ADD COLUMN meta TEXT DEFAULT ''")

    row = conn.execute("SELECT context FROM settings_profile WHERE id=1").fetchone()
    if not row:
        conn.execute(
            "INSERT INTO settings_profile (id, context, updated) VALUES (1, ?, ?)",
            (runtime.DEFAULT_RAKIB_CONTEXT, now()),
        )

    for sid, name, hhmm in (
        ("daily_briefing", "Daily Morning Briefing (#general)", "09:00"),
        ("daily_jobs", "Daily AI/ML Job Search Report (#general)", "09:30"),
    ):
        conn.execute(
            "INSERT OR IGNORE INTO schedules (id, name, time_hhmm, enabled, last_run_date) VALUES (?, ?, ?, 0, '')",
            (sid, name, hhmm),
        )

    cur = conn.execute(
        "UPDATE tasks SET status='error', output=?, updated=? WHERE status='working'",
        ("Agent error: interrupted by server restart", now()),
    )
    recovered = cur.rowcount
    conn.execute(
        "UPDATE meetings SET status='ended', active_speaker='', updated=? WHERE status IN ('gathering', 'discussing')",
        (now(),),
    )
    conn.commit()
    conn.close()
    if recovered:
        log_activity(f"Marked {recovered} interrupted task(s) as error after restart")


def log_activity(message):
    conn = db()
    conn.execute("INSERT INTO activity (message, created) VALUES (?, ?)", (message, now()))
    conn.commit()
    conn.close()


# --- Config (safe partial updates, never drops sibling keys) ---
def load_config():
    try:
        with open(config_path(), encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def update_config(updates):
    cfg = load_config()
    cfg.update(updates)
    path = config_path()
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)
    return cfg


# --- Tasks ---
def set_task(task_id, status=None, output=None, meta=None):
    fields = []
    params = []
    if status is not None:
        fields.append("status=?")
        params.append(status)
    if output is not None:
        fields.append("output=?")
        params.append(output)
    if meta is not None:
        fields.append("meta=?")
        params.append(meta if isinstance(meta, str) else json.dumps(meta))
    if not fields:
        return
    fields.append("updated=?")
    params.extend([now(), task_id])
    conn = db()
    conn.execute(f"UPDATE tasks SET {', '.join(fields)} WHERE id=?", params)
    conn.commit()
    conn.close()


def get_task(task_id):
    conn = db()
    row = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


# --- Boss Profile ---
def get_profile():
    conn = db()
    row = conn.execute("SELECT context FROM settings_profile WHERE id=1").fetchone()
    conn.close()
    return row["context"] if row else runtime.DEFAULT_RAKIB_CONTEXT


def save_profile(context):
    if not isinstance(context, str):
        raise ValueError("Profile context must be a string")
    cleaned = context.strip()
    if not cleaned:
        raise ValueError("Profile context cannot be empty")
    conn = db()
    conn.execute(
        "INSERT INTO settings_profile (id, context, updated) VALUES (1, ?, ?) "
        "ON CONFLICT(id) DO UPDATE SET context=excluded.context, updated=excluded.updated",
        (cleaned, now()),
    )
    conn.commit()
    conn.close()
    log_activity("Boss updated profile & rules in Settings")
    return cleaned


# --- Saved Live Jobs ---
def upsert_jobs(task_id, jobs):
    if not jobs:
        return
    conn = db()
    ts = now()
    for j in jobs:
        conn.execute(
            "INSERT OR IGNORE INTO saved_jobs (task_id, title, company, location, url, source, status, created) "
            "VALUES (?, ?, ?, ?, ?, ?, 'found', ?)",
            (
                task_id, j.get("title", ""), j.get("company", ""),
                j.get("location", ""), j.get("url", ""), j.get("source", ""), ts,
            ),
        )
    conn.commit()
    conn.close()


def list_jobs(limit=25):
    conn = db()
    rows = conn.execute("SELECT * FROM saved_jobs ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def update_job_status(job_id, status):
    if status not in ("found", "drafted", "applied", "dismissed"):
        raise ValueError("Invalid job status")
    conn = db()
    cur = conn.execute("UPDATE saved_jobs SET status=? WHERE id=?", (status, job_id))
    updated = cur.rowcount
    row = conn.execute("SELECT * FROM saved_jobs WHERE id=?", (job_id,)).fetchone()
    conn.commit()
    conn.close()
    if not updated or not row:
        return None
    log_activity(f"Marked job '{row['title']}' at {row['company']} as {status}")
    return dict(row)


# --- Applied Jobs (Duplicate Check Table) ---
def list_applied_jobs(limit=100):
    conn = db()
    rows = conn.execute("SELECT * FROM applied_jobs ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def add_applied_job(company, role, url="", status="applied", notes="", applied_date=None):
    company = (company or "").strip()
    role = (role or "").strip()
    if not company or not role:
        raise ValueError("Company and role are required")
    conn = db()
    cur = conn.execute(
        "INSERT INTO applied_jobs (company, role, url, applied_date, status, notes) VALUES (?, ?, ?, ?, ?, ?)",
        (company, role, (url or "").strip(), applied_date or now()[:10], (status or "applied").strip(), (notes or "").strip()),
    )
    jid = cur.lastrowid
    row = conn.execute("SELECT * FROM applied_jobs WHERE id=?", (jid,)).fetchone()
    conn.commit()
    conn.close()
    log_activity(f"Recorded applied role: {role} at {company}")
    return dict(row)


def update_applied_job(job_id, company=None, role=None, status=None, notes=None):
    conn = db()
    row = conn.execute("SELECT * FROM applied_jobs WHERE id=?", (job_id,)).fetchone()
    if not row:
        conn.close()
        return None
    conn.execute(
        "UPDATE applied_jobs SET company=?, role=?, status=?, notes=? WHERE id=?",
        (
            company.strip() if isinstance(company, str) and company.strip() else row["company"],
            role.strip() if isinstance(role, str) and role.strip() else row["role"],
            status.strip() if isinstance(status, str) and status.strip() else row["status"],
            notes.strip() if isinstance(notes, str) else row["notes"],
            job_id,
        ),
    )
    out = conn.execute("SELECT * FROM applied_jobs WHERE id=?", (job_id,)).fetchone()
    conn.commit()
    conn.close()
    return dict(out)


def delete_applied_job(job_id):
    conn = db()
    cur = conn.execute("DELETE FROM applied_jobs WHERE id=?", (job_id,))
    ok = cur.rowcount > 0
    conn.commit()
    conn.close()
    return ok


def check_duplicate_applied(company, role=""):
    c_low = (company or "").strip().lower()
    r_low = (role or "").strip().lower()
    if not c_low:
        return []
    matches = []
    for row in list_applied_jobs(limit=200):
        rc = row["company"].lower()
        rr = row["role"].lower()
        if c_low in rc or rc in c_low:
            if not r_low or r_low in rr or rr in r_low:
                matches.append(row)
    return matches


# --- Deadlines ---
def list_deadlines():
    conn = db()
    rows = conn.execute("SELECT * FROM deadlines ORDER BY due_date ASC, id DESC").fetchall()
    conn.close()
    return [dict(r) for r in rows]


def add_deadline(title, due_date):
    title = (title or "").strip()
    due_date = (due_date or "").strip()
    if not title or not due_date:
        raise ValueError("Title and due date are required")
    conn = db()
    cur = conn.execute(
        "INSERT INTO deadlines (title, due_date, status, created) VALUES (?, ?, 'open', ?)",
        (title, due_date, now()),
    )
    row = conn.execute("SELECT * FROM deadlines WHERE id=?", (cur.lastrowid,)).fetchone()
    conn.commit()
    conn.close()
    log_activity(f"Added deadline: {title} (due {due_date})")
    return dict(row)


def delete_deadline(deadline_id):
    conn = db()
    cur = conn.execute("DELETE FROM deadlines WHERE id=?", (deadline_id,))
    ok = cur.rowcount > 0
    conn.commit()
    conn.close()
    return ok


# --- Chat Messages, Reads, Search, Export ---
def _decode_message(row):
    if not row:
        return None
    d = dict(row)
    try:
        d["attachments"] = json.loads(d["attachments"]) if d.get("attachments") else []
    except json.JSONDecodeError:
        d["attachments"] = []
    try:
        d["meta"] = json.loads(d["meta"]) if d.get("meta") else {}
    except json.JSONDecodeError:
        d["meta"] = {}
    return d


def add_message(channel, sender, sender_name, sender_type, text, reply_to=None, attachments=None, meta=None):
    conn = db()
    cur = conn.execute(
        "INSERT INTO messages (channel, sender, sender_name, sender_type, text, reply_to, attachments, meta, created) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            channel,
            sender,
            sender_name,
            sender_type,
            text,
            reply_to,
            json.dumps(attachments or []),
            json.dumps(meta or {}),
            now(),
        ),
    )
    row = conn.execute("SELECT * FROM messages WHERE id=?", (cur.lastrowid,)).fetchone()
    conn.commit()
    conn.close()
    return _decode_message(row)


def get_messages(channel, limit=100):
    conn = db()
    rows = conn.execute(
        "SELECT * FROM messages WHERE channel=? ORDER BY id DESC LIMIT ?",
        (channel, limit),
    ).fetchall()
    conn.close()
    return [_decode_message(r) for r in reversed(rows)]


def get_message(msg_id):
    conn = db()
    row = conn.execute("SELECT * FROM messages WHERE id=?", (msg_id,)).fetchone()
    conn.close()
    return _decode_message(row)


def search_messages(query, channel=None, limit=50):
    q = (query or "").strip()
    if not q:
        return []
    conn = db()
    like = f"%{q}%"
    if channel:
        rows = conn.execute(
            "SELECT * FROM messages WHERE channel=? AND (text LIKE ? OR sender_name LIKE ?) ORDER BY id DESC LIMIT ?",
            (channel, like, like, limit),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM messages WHERE text LIKE ? OR sender_name LIKE ? ORDER BY id DESC LIMIT ?",
            (like, like, limit),
        ).fetchall()
    conn.close()
    return [_decode_message(r) for r in rows]


def clear_channel_messages(channel):
    conn = db()
    cur = conn.execute("DELETE FROM messages WHERE channel=?", (channel,))
    removed = cur.rowcount
    conn.execute("DELETE FROM channel_reads WHERE channel=?", (channel,))
    conn.commit()
    conn.close()
    log_activity(f"Cleared {removed} message(s) in #{channel}")
    return removed


def mark_channel_read(channel, last_read_id=None):
    conn = db()
    if last_read_id is None:
        row = conn.execute("SELECT MAX(id) AS mx FROM messages WHERE channel=?", (channel,)).fetchone()
        last_read_id = row["mx"] or 0
    conn.execute(
        "INSERT INTO channel_reads (channel, last_read_id) VALUES (?, ?) "
        "ON CONFLICT(channel) DO UPDATE SET last_read_id=MAX(channel_reads.last_read_id, excluded.last_read_id)",
        (channel, int(last_read_id)),
    )
    conn.commit()
    conn.close()


def get_unread_counts():
    conn = db()
    reads = {r["channel"]: r["last_read_id"] for r in conn.execute("SELECT * FROM channel_reads").fetchall()}
    rows = conn.execute(
        "SELECT channel, id FROM messages WHERE sender_type != 'boss'"
    ).fetchall()
    conn.close()
    counts = {}
    for r in rows:
        ch = r["channel"]
        if r["id"] > reads.get(ch, 0):
            counts[ch] = counts.get(ch, 0) + 1
    return counts


# --- Attachments ---
def save_attachment(channel, filename, mime, content_text, size):
    conn = db()
    cur = conn.execute(
        "INSERT INTO attachments (channel, filename, mime, content_text, size, created) VALUES (?, ?, ?, ?, ?, ?)",
        (channel or "", filename, mime or "", content_text, int(size), now()),
    )
    row = conn.execute("SELECT id, channel, filename, mime, size, created FROM attachments WHERE id=?", (cur.lastrowid,)).fetchone()
    conn.commit()
    conn.close()
    return dict(row)


def get_attachments(ids):
    clean = [int(i) for i in (ids or []) if str(i).isdigit()]
    if not clean:
        return []
    placeholders = ",".join("?" for _ in clean)
    conn = db()
    rows = conn.execute(
        f"SELECT * FROM attachments WHERE id IN ({placeholders}) ORDER BY id ASC", clean
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


# --- Action Approvals (External Action Gate) ---
def _decode_approval(row):
    if not row:
        return None
    d = dict(row)
    try:
        d["payload"] = json.loads(d.get("payload") or "{}")
    except json.JSONDecodeError:
        d["payload"] = {}
    return d


def create_approval(action_type, title, preview, payload, task_id=None):
    conn = db()
    ts = now()
    cur = conn.execute(
        "INSERT INTO approvals (task_id, action_type, title, preview, payload, status, result, created, updated) "
        "VALUES (?, ?, ?, ?, ?, 'pending', '', ?, ?)",
        (task_id, action_type, title, preview, json.dumps(payload or {}), ts, ts),
    )
    row = conn.execute("SELECT * FROM approvals WHERE id=?", (cur.lastrowid,)).fetchone()
    conn.commit()
    conn.close()
    log_activity(f"Queued approval: {title} ({action_type})")
    return _decode_approval(row)


def get_approval(approval_id):
    conn = db()
    row = conn.execute("SELECT * FROM approvals WHERE id=?", (approval_id,)).fetchone()
    conn.close()
    return _decode_approval(row)


def list_approvals(limit=50):
    conn = db()
    rows = conn.execute("SELECT * FROM approvals ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    conn.close()
    return [_decode_approval(r) for r in rows]


def update_approval(approval_id, status, result="", preview=None, payload=None):
    fields = ["status=?", "result=?", "updated=?"]
    params = [status, result, now()]
    if preview is not None:
        fields.append("preview=?")
        params.append(preview)
    if payload is not None:
        fields.append("payload=?")
        params.append(json.dumps(payload))
    params.append(approval_id)
    conn = db()
    conn.execute(f"UPDATE approvals SET {', '.join(fields)} WHERE id=?", params)
    row = conn.execute("SELECT * FROM approvals WHERE id=?", (approval_id,)).fetchone()
    conn.commit()
    conn.close()
    return _decode_approval(row)


# --- Schedules ---
def list_schedules():
    conn = db()
    rows = conn.execute("SELECT * FROM schedules ORDER BY id ASC").fetchall()
    conn.close()
    return [dict(r) for r in rows]


def update_schedule(sched_id, time_hhmm=None, enabled=None, last_run_date=None):
    conn = db()
    row = conn.execute("SELECT * FROM schedules WHERE id=?", (sched_id,)).fetchone()
    if not row:
        conn.close()
        return None
    new_time = row["time_hhmm"]
    if isinstance(time_hhmm, str) and len(time_hhmm) == 5 and time_hhmm[2] == ":":
        new_time = time_hhmm
    new_en = row["enabled"] if enabled is None else (1 if enabled else 0)
    new_last = row["last_run_date"] if last_run_date is None else last_run_date
    conn.execute(
        "UPDATE schedules SET time_hhmm=?, enabled=?, last_run_date=? WHERE id=?",
        (new_time, new_en, new_last, sched_id),
    )
    out = conn.execute("SELECT * FROM schedules WHERE id=?", (sched_id,)).fetchone()
    conn.commit()
    conn.close()
    return dict(out)


# --- Meetings ---
def create_meeting(topic):
    conn = db()
    ts = now()
    cur = conn.execute(
        "INSERT INTO meetings (topic, status, active_speaker, transcript, summary, created, updated) "
        "VALUES (?, 'gathering', 'chief', '[]', '', ?, ?)",
        (topic, ts, ts),
    )
    mid = cur.lastrowid
    conn.commit()
    conn.close()
    return get_meeting(mid)


def _decode_meeting(row):
    if not row:
        return None
    d = dict(row)
    try:
        d["transcript"] = json.loads(d.get("transcript") or "[]")
    except json.JSONDecodeError:
        d["transcript"] = []
    return d


def get_meeting(meeting_id):
    conn = db()
    row = conn.execute("SELECT * FROM meetings WHERE id=?", (meeting_id,)).fetchone()
    conn.close()
    return _decode_meeting(row)


def get_latest_meeting():
    conn = db()
    row = conn.execute("SELECT * FROM meetings ORDER BY id DESC LIMIT 1").fetchone()
    conn.close()
    return _decode_meeting(row)


def update_meeting(meeting_id, status=None, active_speaker=None, transcript=None, summary=None, task_id=None):
    fields = []
    params = []
    if status is not None:
        fields.append("status=?")
        params.append(status)
    if active_speaker is not None:
        fields.append("active_speaker=?")
        params.append(active_speaker)
    if transcript is not None:
        fields.append("transcript=?")
        params.append(json.dumps(transcript))
    if summary is not None:
        fields.append("summary=?")
        params.append(summary)
    if task_id is not None:
        fields.append("task_id=?")
        params.append(task_id)
    if not fields:
        return get_meeting(meeting_id)
    fields.append("updated=?")
    params.extend([now(), meeting_id])
    conn = db()
    conn.execute(f"UPDATE meetings SET {', '.join(fields)} WHERE id=?", params)
    conn.commit()
    conn.close()
    return get_meeting(meeting_id)
