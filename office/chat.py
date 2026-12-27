"""Real-time multi-channel chat, SQLite memory, streaming, tool orchestration, and handoffs."""
import json
import re
import threading

from . import agents as team
from . import db as store
from . import gemini, jobs as job_feed, runtime, tools

MENTION_MAP = {
    "chief": "chief",
    "chiefofstaff": "chief",
    "cos": "chief",
    "jobhunter": "job_hunter",
    "job_hunter": "job_hunter",
    "job": "job_hunter",
    "coder": "coder",
    "dev": "coder",
    "writer": "writer",
}

AGENT_COLORS = {
    "chief": "#2563eb",
    "job_hunter": "#16a34a",
    "coder": "#7c3aed",
    "writer": "#ea580c",
}

JOB_SEARCH_RE = re.compile(
    r"\b(find|search|hunt|list|show|get|latest|open|new|remote|bd|bangladesh)\b.*\b(job|jobs|role|roles|opening|openings|intern|internship|engineer|developer|ml|ai|nlp|rag)\b"
    r"|\b(job|jobs|role|roles|openings?)\b.*\b(in bd|bangladesh|dhaka|remote|ai|ml|python|llm|rag)\b",
    re.IGNORECASE,
)
REVISE_RE = re.compile(
    r"\b(change|revise|rewrite|update|shorten|shorter|longer|expand|polish|edit|tweak|fix|make it|modify|replace|improve|adjust|rephrase)\b",
    re.IGNORECASE,
)
SOCIAL_RE = re.compile(r"\b(post on linkedin|publish|post this|linkedin post)\b", re.IGNORECASE)
BRIEFING_RE = re.compile(r"\b(morning briefing|daily briefing|status report|today'?s summary)\b", re.IGNORECASE)

_TYPING_LOCK = threading.Lock()
_TYPING_AGENTS = set()


def set_agent_typing(agent_key, is_typing):
    with _TYPING_LOCK:
        if is_typing:
            _TYPING_AGENTS.add(agent_key)
        else:
            _TYPING_AGENTS.discard(agent_key)


def get_typing_agents():
    with _TYPING_LOCK:
        return sorted(_TYPING_AGENTS)


def normalize_channel(channel):
    ch = (channel or "general").strip().lower()
    if ch == "general" or ch == "#general":
        return "general"
    if ch.startswith("dm:"):
        ag = ch[3:].strip()
        if ag in team.AGENTS:
            return f"dm:{ag}"
    if ch.startswith("task:"):
        tid = ch[5:].strip()
        if tid.isdigit():
            return f"task:{tid}"
    return "general"


def extract_mentions(text):
    """Return ordered unique agent keys @mentioned in text."""
    found = []
    for m in re.finditer(r"@([A-Za-z_]+)", text or ""):
        raw = m.group(1).lower()
        key = MENTION_MAP.get(raw)
        if key and key not in found:
            found.append(key)
    return found


def pick_initial_responders(channel, text):
    """Decide which agent(s) reply first to a Boss message."""
    ch = normalize_channel(channel)
    if ch.startswith("dm:"):
        return [ch[3:]]
    if ch.startswith("task:"):
        tid = int(ch[5:])
        task = store.get_task(tid)
        mentions = extract_mentions(text)
        if mentions:
            return mentions[:1]
        if task and task["agent"] in team.AGENTS:
            return [task["agent"]]
        return ["chief"]
    mentions = extract_mentions(text)
    if mentions:
        return mentions[:3]
    return ["chief"]


def build_chat_memory(channel, agent_key, task_id=None, attachment_ids=None, limit=20):
    """Assemble role + Boss profile + last 20 messages + task context + attachments + applied jobs."""
    ag = team.AGENTS[agent_key]
    profile = store.get_profile()
    ch = normalize_channel(channel)

    msgs = store.get_messages(ch, limit=limit)
    hist_lines = []
    for m in msgs:
        who = "Boss (Rakib)" if m["sender_type"] == "boss" else m["sender_name"]
        snippet = (m["text"] or "").strip()
        if len(snippet) > 900:
            snippet = snippet[:900] + "…"
        hist_lines.append(f"[{who}]: {snippet}")
    history_block = "\n".join(hist_lines) if hist_lines else "(No prior messages in this channel.)"

    extra = []
    if task_id is None and ch.startswith("task:"):
        task_id = int(ch[5:])
    if task_id:
        task = store.get_task(task_id)
        if task:
            extra.append(
                f"LINKED TASK #{task['id']} ({team.AGENTS[task['agent']]['name']}, status={task['status']}):\n"
                f"Order: {task['text']}\n"
                f"Current Output:\n{(task.get('output') or '(empty)')[:3000]}"
            )

    if attachment_ids:
        atts = store.get_attachments(attachment_ids)
        for att in atts:
            extra.append(
                f"ATTACHED FILE: {att['filename']} ({att['size']} bytes)\n"
                f"---\n{(att['content_text'] or '')[:12000]}\n---"
            )

    if agent_key == "job_hunter":
        applied = store.list_applied_jobs(limit=30)
        if applied:
            alines = [f"- {r['company']} | {r['role']} ({r['status']}, {r['applied_date']})" for r in applied]
            extra.append("ALREADY APPLIED JOBS (do NOT recommend duplicates without warning):\n" + "\n".join(alines))

    if agent_key == "chief":
        deadlines = [d for d in store.list_deadlines() if d.get("status") == "open"]
        if deadlines:
            dlines = [f"- {d['title']} (due {d['due_date']})" for d in deadlines[:10]]
            extra.append("UPCOMING DEADLINES:\n" + "\n".join(dlines))
        pending_appr = [a for a in store.list_approvals(limit=20) if a["status"] == "pending"]
        if pending_appr:
            extra.append(f"PENDING ACTION APPROVALS: {len(pending_appr)} waiting for Boss.")

    ws_files = tools.list_workspace_tree()
    if agent_key in ("coder", "writer") and ws_files:
        extra.append("WORKSPACE FILES:\n" + ", ".join(f["path"] for f in ws_files[:30]))

    tool_rules = [
        f"You are replying inside RakibHQ channel '#{ch}' as {ag['name']} ({ag['emoji']}).",
        "Speak naturally, directly, and concisely like a real trusted colleague. Use Markdown when helpful.",
        "HONESTY RULE: Never claim you sent an email, posted on LinkedIn, pushed code, or performed an external action. "
        "External actions ALWAYS go to Boss's Approval Tray first.",
    ]
    if ch in ("general",) or ch.startswith("dm:"):
        tool_rules.append(
            "HANDOFF TOOL: Only if another teammate truly needs to jump in next, end your reply with:\n"
            '<<<HANDOFF {"agent":"coder|job_hunter|writer|chief","message":"short request for colleague"} HANDOFF>>>'
        )
    if agent_key == "job_hunter":
        tool_rules.append(
            "EMAIL DRAFT TOOL: When drafting an application mail for Boss to review/send, include at the end:\n"
            "<<<EMAIL\n"
            '{"to":"hr@company.com","company":"Company","role":"Role","url":"https://...","subject":"Subject line","body":"Full email body"}\n'
            "EMAIL>>>\n"
            "Use Rakib's approved style: detailed, professional, AI-engineer stack, briefly mention 15 IEEE/ACM papers, "
            "and use the approved project line from Boss Profile covering Banglish-RAG-Assistant, BanglaDocs RAG Platform, "
            "LlamaLink, BIT_01, RakibHQ (3D multi-agent office with chat, memory, and approval-gated tools), NailDCMNet, "
            "VoltFix, and Scholarly Research Notebook (published AI agent skill on Agensi) — use the shorter variant when "
            "the mail gets long. Mention expected salary BDT 30,000/month ONLY if the job post asks."
        )
    elif agent_key == "coder":
        tool_rules.append(
            "FILE WRITE TOOL: When creating real code/project files for Rakib's workspace/, wrap each file strictly like:\n"
            '<<<FILE path="folder/filename.py">>>\n'
            "# real code here\n"
            "<<<ENDFILE>>>"
        )
    elif agent_key == "writer":
        tool_rules.append(
            "WRITER SAVE TOOL: When delivering a final LinkedIn post, README, or cover letter draft for approval, wrap it with:\n"
            '<<<DOC filename="slug.md">>>\n'
            "# full draft markdown\n"
            "<<<ENDDOC>>>\n"
            "If Rakib explicitly asks to publish/post externally, also mention it will queue in Approval Tray (no account auto-post)."
        )
    elif agent_key == "chief":
        tool_rules.append(
            "TASK BREAKDOWN TOOL: When Rakib gives a big multi-step order and asks to break it into tasks/assign the team, end with:\n"
            "<<<TASKS\n"
            '[{"agent":"job_hunter|coder|writer","task":"concrete deliverable"}]\n'
            "TASKS>>>"
        )

    sys_prompt = f"{ag['role']}\n\n{profile}\n\n" + "\n".join(tool_rules)
    ctx_parts = [f"RECENT CHANNEL CONVERSATION (#{ch}, last {len(msgs)} messages):\n{history_block}"]
    ctx_parts.extend(extra)
    return sys_prompt, "\n\n".join(ctx_parts)


def _strip_and_process_tools(agent_key, channel, raw_text, user_text, task_id=None):
    """Extract tool blocks from an agent reply, execute safe local tools, and queue external actions."""
    text = raw_text or ""
    actions = []
    handoff = None
    meta = {}

    # 1. Agent-to-agent handoff
    m_ho = re.search(r"<<<HANDOFF\s*(\{[\s\S]*?\})\s*HANDOFF>>>", text)
    if m_ho:
        text = (text[:m_ho.start()] + text[m_ho.end():]).strip()
        try:
            ho = json.loads(m_ho.group(1))
            ag_to = ho.get("agent")
            ho_msg = (ho.get("message") or "").strip()
            if ag_to in team.AGENTS and ag_to != agent_key and ho_msg:
                handoff = {"agent": ag_to, "message": ho_msg}
        except json.JSONDecodeError:
            pass

    # 2. Coder workspace files
    if agent_key == "coder":
        saved = tools.extract_file_blocks(text)
        if saved:
            meta["files_saved"] = saved
            text = re.sub(r'<<<FILE\s+path=["\']([^"\']+)["\']\s*>>>\s*\n?[\s\S]*?<<<ENDFILE>>>', "", text).strip()
            names = ", ".join(f"`workspace/{s['path']}`" for s in saved)
            text = (text + f"\n\nSaved to workspace: {names}").strip()

    # 3. Job Hunter email draft -> Approval Tray (NEVER sends directly!)
    m_em = re.search(r"<<<EMAIL\s*(\{[\s\S]*?\})\s*EMAIL>>>", text)
    if m_em:
        text = (text[:m_em.start()] + text[m_em.end():]).strip()
        try:
            em = json.loads(m_em.group(1))
            if isinstance(em, dict) and (em.get("subject") or em.get("body")):
                comp = (em.get("company") or "").strip()
                role = (em.get("role") or "").strip()
                dups = store.check_duplicate_applied(comp, role) if comp else []
                gmail = tools.gmail_status()
                note = (
                    "Gmail API connected — will send ONLY after you tap Approve."
                    if gmail["connected"]
                    else "Gmail API not connected in Settings — approving keeps copy-ready draft (NOT sent)."
                )
                preview = (
                    f"To: {em.get('to') or '(not provided)'}\n"
                    f"Subject: {em.get('subject', '')}\n"
                    f"Company: {comp} | Role: {role}\n"
                    f"Status: {note}\n\n"
                    f"{em.get('body', '')}"
                )
                appr = store.create_approval(
                    action_type="send_email",
                    title=f"Email: {role or em.get('subject', 'Application')}{' @ ' + comp if comp else ''}",
                    preview=preview,
                    payload=em,
                    task_id=task_id,
                )
                actions.append(appr)
                if dups:
                    dup_txt = "; ".join(f"{d['company']} — {d['role']} ({d['applied_date']})" for d in dups[:3])
                    text += f"\n\n⚠️ **Duplicate warning:** You may have already applied to: {dup_txt}."
                text += f"\n\n🟡 Queued in **Approval Tray (#{appr['id']})** — {note}"
        except json.JSONDecodeError:
            pass

    # 4. Writer doc save / social post -> Approval Tray
    m_doc = re.search(r'<<<DOC\s+filename=["\']([^"\']+)["\']\s*>>>\s*\n?([\s\S]*?)<<<ENDDOC>>>', text)
    if m_doc:
        fname = m_doc.group(1).strip()
        body = m_doc.group(2).strip()
        text = (text[:m_doc.start()] + text[m_doc.end():]).strip()
        if not text:
            text = body
        is_social = bool(SOCIAL_RE.search(user_text or ""))
        atype = "post_social" if is_social else "save_writer_doc"
        label = "Social post" if is_social else f"Save doc: workspace/content/{fname}"
        appr = store.create_approval(
            action_type=atype,
            title=label,
            preview=body,
            payload={"filename": fname, "content": body},
            task_id=task_id,
        )
        actions.append(appr)
        if is_social:
            text += f"\n\n🟡 Queued in **Approval Tray (#{appr['id']})** — no social account connected, copy-ready only (NOT posted)."
        else:
            text += f"\n\n🟡 Queued in **Approval Tray (#{appr['id']})** — approve to save to `workspace/content/{fname}`."

    # 5. Chief task breakdown -> create board tasks
    m_tk = re.search(r"<<<(?:TASKS|DELEGATIONS)\s*(\[[\s\S]*?\])\s*(?:TASKS|DELEGATIONS)>>>", text)
    if m_tk:
        text = (text[:m_tk.start()] + text[m_tk.end():]).strip()
        try:
            items = json.loads(m_tk.group(1))
            created = []
            if isinstance(items, list):
                for item in items[:4]:
                    if not isinstance(item, dict):
                        continue
                    ag = item.get("agent")
                    tk = (item.get("task") or "").strip() if isinstance(item.get("task"), str) else ""
                    if ag in ("job_hunter", "coder", "writer") and tk:
                        t_row = team.create_order(tk, agent=ag, execute_async=True)
                        created.append({"id": t_row["id"], "agent": ag, "text": tk})
            if created:
                meta["created_tasks"] = created
                lines = [f"- **#{c['id']} [{team.AGENTS[c['agent']]['name']}]**: {c['text']}" for c in created]
                text += "\n\n**Created tasks on Board:**\n" + "\n".join(lines)
        except json.JSONDecodeError:
            pass

    if actions:
        meta["approvals"] = [{"id": a["id"], "action_type": a["action_type"], "title": a["title"]} for a in actions]

    return text.strip(), meta, handoff


def _call_model_streaming(api_key, sys_prompt, user_prompt, on_chunk):
    """Use real Gemini SSE streaming unless host module monkeypatched app.call_gemini."""
    fn = runtime.get("call_gemini", gemini.call_gemini)
    if fn is not gemini.call_gemini:
        full = fn(api_key, sys_prompt, user_prompt) or ""
        step = max(24, len(full) // 8) if full else 1
        for i in range(0, len(full), step):
            on_chunk(full[i:i + step])
        return full
    return gemini.stream_gemini(api_key, sys_prompt, user_prompt, on_chunk=on_chunk)


def handle_chat_message(channel, text, attachment_ids=None, emit=None, max_turns=None):
    """Persist Boss message, route to responder(s), stream replies, run tools, cap handoffs."""
    ch = normalize_channel(channel)
    clean_text = (text or "").strip()
    if not clean_text and not attachment_ids:
        raise ValueError("Message cannot be empty")
    if not clean_text:
        clean_text = "Please review the attached file(s)."

    emit_fn = emit or (lambda evt, data: None)
    att_meta = []
    if attachment_ids:
        att_meta = [
            {"id": a["id"], "filename": a["filename"], "size": a["size"]}
            for a in store.get_attachments(attachment_ids)
        ]

    user_msg = store.add_message(
        ch, "boss", "Abu Bakar Rakib", "boss", clean_text, attachments=att_meta
    )
    emit_fn("user_message", user_msg)

    cap = runtime.get("MAX_AGENT_TURNS", runtime.MAX_AGENT_TURNS)
    if max_turns is not None:
        cap = max(1, min(int(max_turns), cap))

    api_key = store.load_config().get("gemini_api_key", "")
    no_key_msg = runtime.get("NO_KEY_MSG", runtime.NO_KEY_MSG)
    if not api_key:
        bot = store.add_message(
            ch, "chief", team.AGENTS["chief"]["name"], "agent", no_key_msg,
            reply_to=user_msg["id"], meta={"no_key": True}
        )
        emit_fn("message_done", bot)
        emit_fn("done", {"turns": 1, "no_key": True})
        return {"user_message": user_msg, "replies": [bot], "turns": 1}

    task_id = int(ch[5:]) if ch.startswith("task:") else None
    queue = [(ag, clean_text, True) for ag in pick_initial_responders(ch, clean_text)]
    replies = []
    turns_used = 0

    # Check if Boss is asking for a quick meeting directly in chat
    if ch == "general" and team.extract_meeting_topic(clean_text):
        topic = team.extract_meeting_topic(clean_text)
        team.start_meeting(topic, execute_async=True, order_text=clean_text)

    while queue and turns_used < cap:
        agent_key, prompt_msg, is_direct = queue.pop(0)
        ag = team.AGENTS[agent_key]
        turns_used += 1

        set_agent_typing(agent_key, True)
        emit_fn("typing", {"agent": agent_key, "name": ag["name"], "channel": ch, "active": True})

        try:
            sys_prompt, memory_ctx = build_chat_memory(
                ch, agent_key, task_id=task_id, attachment_ids=attachment_ids if is_direct else None, limit=20
            )
            extra_blocks = []

            if agent_key == "job_hunter" and JOB_SEARCH_RE.search(prompt_msg):
                fetch_fn = runtime.get("fetch_live_jobs", job_feed.fetch_live_jobs)
                live = fetch_fn(prompt_msg)
                if live:
                    store.upsert_jobs(task_id, live)
                    extra_blocks.append(job_feed.format_live_jobs(live))
                else:
                    extra_blocks.append("LIVE JOB FEED returned 0 matches right now — say so honestly, do NOT invent jobs.")

            if agent_key == "coder":
                gh_match = re.search(r"https?://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", prompt_msg)
                if gh_match:
                    gh = tools.fetch_github_repo(gh_match.group(0))
                    extra_blocks.append(tools.format_github_context(gh))

            if agent_key == "chief" and BRIEFING_RE.search(prompt_msg):
                extra_blocks.append(_build_briefing_snapshot())

            user_prompt = memory_ctx
            if extra_blocks:
                user_prompt += "\n\n" + "\n\n".join(extra_blocks)
            user_prompt += f"\n\nCURRENT MESSAGE TO RESPOND TO:\n{prompt_msg}"

            if ch.startswith("task:") and REVISE_RE.search(clean_text):
                user_prompt += (
                    "\n\nREVISION MODE: Boss asked to modify the linked task output. "
                    "Provide the complete updated deliverable directly."
                )

            def _on_delta(chunk, _ag=agent_key):
                emit_fn("chunk", {"agent": _ag, "channel": ch, "delta": chunk})

            raw_reply = _call_model_streaming(api_key, sys_prompt, user_prompt, _on_delta)
            cleaned, meta, handoff = _strip_and_process_tools(agent_key, ch, raw_reply, prompt_msg, task_id=task_id)

            if task_id and is_direct and REVISE_RE.search(clean_text) and cleaned:
                store.set_task(task_id, output=cleaned)
                meta["revised_task_id"] = task_id
                store.log_activity(f"{ag['name']} revised task #{task_id} via task thread")

            bot_msg = store.add_message(
                ch, agent_key, ag["name"], "agent", cleaned or "(Empty response)",
                reply_to=user_msg["id"], meta=meta
            )
            replies.append(bot_msg)
            store.log_activity(f"{ag['name']} replied in #{ch}")
            emit_fn("message_done", bot_msg)

            if handoff and turns_used < cap and ch != f"dm:{agent_key}":
                queue.append((handoff["agent"], f"[Handoff from {ag['name']}]: {handoff['message']}", False))
        except Exception as e:
            err_msg = store.add_message(
                ch, agent_key, ag["name"], "agent", f"Agent error: {e}",
                reply_to=user_msg["id"], meta={"error": True}
            )
            replies.append(err_msg)
            store.log_activity(f"{ag['name']} chat error in #{ch}: {e}")
            emit_fn("message_done", err_msg)
        finally:
            set_agent_typing(agent_key, False)
            emit_fn("typing", {"agent": agent_key, "name": ag["name"], "channel": ch, "active": False})

    emit_fn("done", {"turns": turns_used, "cap": cap})
    return {"user_message": user_msg, "replies": replies, "turns": turns_used}


def _build_briefing_snapshot():
    st = team.get_state()
    pending_tasks = [t for t in st["tasks"] if t["status"] == "waiting" and t["output"] != st["no_key_msg"]]
    pending_appr = [a for a in store.list_approvals(limit=20) if a["status"] == "pending"]
    working = [t for t in st["tasks"] if t["status"] == "working"]
    deadlines = [d for d in store.list_deadlines() if d.get("status") == "open"]
    jobs = store.list_jobs(limit=10)
    applied = store.list_applied_jobs(limit=10)
    lines = [
        "OFFICE BRIEFING SNAPSHOT:",
        f"- Pending task approvals: {len(pending_tasks)}",
        f"- Pending external action approvals: {len(pending_appr)}",
        f"- Active working tasks: {len(working)}",
        f"- Saved live jobs: {len(jobs)} | Applied jobs tracked: {len(applied)}",
    ]
    if deadlines:
        lines.append("- Open deadlines: " + ", ".join(f"{d['title']} ({d['due_date']})" for d in deadlines[:8]))
    return "\n".join(lines)


def make_task_from_message(msg_id):
    """Turn any chat message into a task on the Task Board."""
    msg = store.get_message(msg_id)
    if not msg:
        return None
    ag = msg["sender"] if msg["sender"] in team.AGENTS else None
    text = (msg["text"] or "").strip()
    if len(text) > 500:
        text = text[:497] + "..."
    task = team.create_order(text, agent=ag, execute_async=False)
    return task


def export_channel_markdown(channel):
    ch = normalize_channel(channel)
    msgs = store.get_messages(ch, limit=500)
    lines = [f"# RakibHQ Chat Export — #{ch}", ""]
    for m in msgs:
        who = "Abu Bakar Rakib (Boss)" if m["sender_type"] == "boss" else m["sender_name"]
        lines.append(f"### {who} · {m['created']}")
        lines.append(m["text"])
        lines.append("")
    return "\n".join(lines)


def post_morning_briefing_to_general():
    """Scheduled or manual morning briefing posted by Chief of Staff in #general."""
    snap = _build_briefing_snapshot()
    api_key = store.load_config().get("gemini_api_key", "")
    if not api_key:
        store.add_message(
            "general", "chief", team.AGENTS["chief"]["name"], "agent",
            f"**Morning Briefing (no Gemini key — snapshot only)**\n\n{snap}"
        )
        return
    try:
        sys_prompt, _ = build_chat_memory("general", "chief", limit=8)
        fn = runtime.get("call_gemini", gemini.call_gemini)
        out = fn(api_key, sys_prompt, f"Write Rakib's concise Morning Briefing in #general.\n\n{snap}")
        store.add_message("general", "chief", team.AGENTS["chief"]["name"], "agent", out)
    except Exception as e:
        store.add_message("general", "chief", team.AGENTS["chief"]["name"], "agent", f"Briefing error: {e}")


def post_daily_jobs_report_to_general():
    """Scheduled daily live job search report posted by Job Hunter in #general."""
    fetch_fn = runtime.get("fetch_live_jobs", job_feed.fetch_live_jobs)
    live = fetch_fn("AI ML Python LLM RAG remote Bangladesh", limit=8)
    if not live:
        store.add_message(
            "general", "job_hunter", team.AGENTS["job_hunter"]["name"], "agent",
            "Daily Job Report: live job feeds returned 0 matching listings right now."
        )
        return
    store.upsert_jobs(None, live)
    lines = ["**Daily Live AI/ML Job Report**", ""]
    for i, j in enumerate(live, 1):
        lines.append(f"{i}. **[{j['title']}]({j['url']})** — {j['company']} ({j['location']}, {j['source']})")
    store.add_message(
        "general", "job_hunter", team.AGENTS["job_hunter"]["name"], "agent", "\n".join(lines)
    )
