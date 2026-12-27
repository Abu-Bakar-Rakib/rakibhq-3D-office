"""Lightweight background scheduler (runs only while python app.py is running)."""
import threading
import time
from datetime import datetime

from . import chat, db as store

_started = False


def _run_scheduled_job(sched_id):
    today = datetime.now().strftime("%Y-%m-%d")
    store.update_schedule(sched_id, last_run_date=today)
    if sched_id == "daily_briefing":
        store.log_activity("Scheduler fired: Daily Morning Briefing (#general)")
        chat.post_morning_briefing_to_general()
    elif sched_id == "daily_jobs":
        store.log_activity("Scheduler fired: Daily AI/ML Job Search Report (#general)")
        chat.post_daily_jobs_report_to_general()


def _loop():
    while True:
        try:
            now_dt = datetime.now()
            today = now_dt.strftime("%Y-%m-%d")
            hhmm = now_dt.strftime("%H:%M")
            for s in store.list_schedules():
                if not s.get("enabled"):
                    continue
                if s.get("last_run_date") == today:
                    continue
                if hhmm >= (s.get("time_hhmm") or "09:00"):
                    _run_scheduled_job(s["id"])
        except Exception as e:
            store.log_activity(f"Scheduler error: {e}")
        time.sleep(30)


def start_scheduler():
    """Start daemon scheduler thread once (includes catch-up check on startup)."""
    global _started
    if _started:
        return
    _started = True
    threading.Thread(target=_loop, daemon=True).start()
