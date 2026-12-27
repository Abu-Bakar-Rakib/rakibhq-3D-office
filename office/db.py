"""SQLite persistence, settings, profile, and saved jobs storage."""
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


def db():
    """Open a SQLite connection with row mapping and lock timeout."""
    path = db_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    conn = sqlite3.connect(path, timeout=15.0)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    """Initialize schema, run lightweight column migrations, and recover interrupted tasks."""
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
    """Append an audit entry to the activity log."""
    conn = db()
    conn.execute("INSERT INTO activity (message, created) VALUES (?, ?)", (message, now()))
    conn.commit()
    conn.close()


def set_task(task_id, status=None, output=None, meta=None):
    """Update status, output, and/or metadata for a task."""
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
    """Fetch a single task dict by ID."""
    conn = db()
    row = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def get_profile():
    """Return the editable Boss profile context string."""
    conn = db()
    row = conn.execute("SELECT context FROM settings_profile WHERE id=1").fetchone()
    conn.close()
    return row["context"] if row else runtime.DEFAULT_RAKIB_CONTEXT


def save_profile(context):
    """Validate and persist the editable Boss profile context."""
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


def upsert_jobs(task_id, jobs):
    """Persist newly discovered live jobs without overwriting existing statuses."""
    if not jobs:
        return
    conn = db()
    ts = now()
    for j in jobs:
        conn.execute(
            "INSERT OR IGNORE INTO saved_jobs (task_id, title, company, location, url, source, status, created) "
            "VALUES (?, ?, ?, ?, ?, ?, 'found', ?)",
            (
                task_id,
                j.get("title", ""),
                j.get("company", ""),
                j.get("location", ""),
                j.get("url", ""),
                j.get("source", ""),
                ts,
            ),
        )
    conn.commit()
    conn.close()


def list_jobs(limit=25):
    """Return recent discovered jobs for the Job Pipeline panel."""
    conn = db()
    rows = conn.execute("SELECT * FROM saved_jobs ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def update_job_status(job_id, status):
    """Update tracked status for a saved job (found, drafted, applied, dismissed)."""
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


def create_meeting(topic):
    """Create a new meeting session in gathering status."""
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
    """Fetch a single meeting by ID."""
    conn = db()
    row = conn.execute("SELECT * FROM meetings WHERE id=?", (meeting_id,)).fetchone()
    conn.close()
    return _decode_meeting(row)


def get_latest_meeting():
    """Return the most recent meeting (if any)."""
    conn = db()
    row = conn.execute("SELECT * FROM meetings ORDER BY id DESC LIMIT 1").fetchone()
    conn.close()
    return _decode_meeting(row)


def update_meeting(meeting_id, status=None, active_speaker=None, transcript=None, summary=None, task_id=None):
    """Update fields on a meeting record."""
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


def load_config():
    """Load local config.json safely."""
    try:
        with open(config_path(), encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return {}
