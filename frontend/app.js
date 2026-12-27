window.__threeReady = false;
setTimeout(() => {
  if (!window.__threeReady) {
    const fb = document.getElementById("office3d-fallback");
    if (fb) fb.style.display = "flex";
  }
}, 7000);

const esc = s => (s || "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

function renderRichText(s) {
  let out = esc(s || "");
  out = out.replace(/```(?:\w+)?\n?([\s\S]*?)```/g, (_, code) => `<pre class="md-code">${code.trim()}</pre>`);
  out = out.replace(/`([^`\n]+)`/g, (_, code) => `<code class="md-inline">${code}</code>`);
  out = out.replace(/\*\*([^*\n]+)\*\*/g, (_, b) => `<strong>${b}</strong>`);
  out = out.replace(/https?:\/\/[^\s<>"')]+/g, u => {
    const m = u.match(/^(.*?)([.,;:!?]+)$/);
    const url = m ? m[1] : u, trail = m ? m[2] : "";
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${trail}`;
  });
  return out;
}

const fmtTime = iso => {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? iso : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch { return iso; }
};

const AGENT_NAMES = {
  chief: "Chief of Staff",
  job_hunter: "Job Hunter",
  coder: "Coder",
  writer: "Writer",
};

const VIEW_TITLES = {
  office: "3D Office Studio",
  approvals: "Approval Queue",
  tasks: "Task Explorer",
  jobs: "Live Job Pipeline",
  activity: "Activity Log",
};

const OUTPUTS = {};
window.__rakibState = null;
window.__selectedAgentId = null;
window.__boardFilter = "all";
window.__selectedTaskId = null;
window.__editingTaskId = null;
window.__soundOn = false;
window.__activeView = "office";
let prevStatuses = {};
let profileLoaded = false;

function toggleSidebar() {
  const app = document.querySelector(".app");
  if (!app) return;
  const collapsed = app.classList.toggle("sidebar-collapsed");
  try { localStorage.setItem("rakibhq_sidebar", collapsed ? "1" : "0"); } catch {}
  setTimeout(() => window.dispatchEvent(new Event("resize")), 200);
}
try {
  if (localStorage.getItem("rakibhq_sidebar") === "1") {
    document.querySelector(".app")?.classList.add("sidebar-collapsed");
  }
} catch {}

function switchView(name) {
  if (!VIEW_TITLES[name]) return;
  window.__activeView = name;
  Object.keys(VIEW_TITLES).forEach(k => {
    document.getElementById(`view-${k}`)?.classList.toggle("active", k === name);
    document.getElementById(`nav-${k}`)?.classList.toggle("active", k === name);
  });
  document.getElementById("view-title").textContent = VIEW_TITLES[name];
  if (name === "office") {
    window.dispatchEvent(new Event("resize"));
  }
}

function playChime() {
  if (!window.__soundOn) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(660, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
    g.gain.setValueAtTime(0.05, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    o.connect(g); g.connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.26);
  } catch {}
}

function applyTheme(t) {
  const isDark = t === "dark";
  document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
  const btn = document.getElementById("theme-btn");
  if (btn) btn.textContent = isDark ? "Light" : "Dark";
  try { localStorage.setItem("rakibhq_theme", isDark ? "dark" : "light"); } catch {}
  if (window.setOfficeTheme) window.setOfficeTheme(isDark);
}
function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  applyTheme(cur === "dark" ? "light" : "dark");
}
function toggleSound() {
  window.__soundOn = !window.__soundOn;
  const btn = document.getElementById("sound-btn");
  if (btn) btn.textContent = window.__soundOn ? "Sound On" : "Mute";
  if (window.__soundOn) playChime();
}
applyTheme((() => { try { return localStorage.getItem("rakibhq_theme") || "light"; } catch { return "light"; } })());

function openSettings() {
  if (window.__rakibState && window.__rakibState.profile) {
    document.getElementById("profile-input").value = window.__rakibState.profile;
  }
  document.getElementById("settings-modal").classList.add("open");
  setTimeout(() => document.getElementById("key").focus(), 50);
}
function closeSettings() { document.getElementById("settings-modal").classList.remove("open"); }

const PALETTE_ITEMS = [
  { label: "View: 3D Office Studio", hint: "Navigation", run: () => switchView("office") },
  { label: "View: Approvals Queue", hint: "Navigation", run: () => switchView("approvals") },
  { label: "View: Task Explorer", hint: "Navigation", run: () => switchView("tasks") },
  { label: "View: Live Job Pipeline", hint: "Navigation", run: () => switchView("jobs") },
  { label: "View: Activity Log", hint: "Navigation", run: () => switchView("activity") },
  { label: "Camera: Overview", hint: "3D View", run: () => { switchView("office"); window.setOfficeView && window.setOfficeView("overview"); } },
  { label: "Camera: Boss Cabin", hint: "3D View", run: () => { switchView("office"); window.setOfficeView && window.setOfficeView("boss"); } },
  { label: "Camera: Agents Close-up", hint: "3D View", run: () => { switchView("office"); window.setOfficeView && window.setOfficeView("agents"); } },
  { label: "Camera: Meeting Area", hint: "3D View", run: () => { switchView("office"); window.setOfficeView && window.setOfficeView("meeting"); } },
  { label: "Camera: Lounge Corner", hint: "3D View", run: () => { switchView("office"); window.setOfficeView && window.setOfficeView("lounge"); } },
  { label: "Toggle 3D Auto-rotate", hint: "3D View", run: () => window.toggleAutoRotate && window.toggleAutoRotate() },
  { label: "Select Chief of Staff", hint: "Agent", run: () => showAgentInfo("chief") },
  { label: "Select Job Hunter", hint: "Agent", run: () => showAgentInfo("job_hunter") },
  { label: "Select Coder", hint: "Agent", run: () => showAgentInfo("coder") },
  { label: "Select Writer", hint: "Agent", run: () => showAgentInfo("writer") },
  { label: "Run Chief Daily Briefing", hint: "Action", run: () => requestBriefing() },
  { label: "Call All-Hands Meeting", hint: "Action", run: () => callMeetingQuick() },
  { label: "End Active Meeting", hint: "Action", run: () => endMeetingUI() },
  { label: "Toggle Light / Dark Mode", hint: "Theme", run: () => toggleTheme() },
  { label: "Open Workspace Settings", hint: "Settings", run: () => openSettings() },
];

function openPalette() {
  const modal = document.getElementById("cmd-modal");
  const inp = document.getElementById("cmd-input");
  modal.classList.add("open");
  inp.value = "";
  renderPalette("");
  setTimeout(() => inp.focus(), 40);
}
function closePalette() { document.getElementById("cmd-modal").classList.remove("open"); }
function renderPalette(q) {
  const term = (q || "").toLowerCase().trim();
  const list = PALETTE_ITEMS.filter(x => !term || x.label.toLowerCase().includes(term) || x.hint.toLowerCase().includes(term));
  document.getElementById("cmd-list").innerHTML = list.map((item, idx) =>
    `<button type="button" class="cmd-item" onclick="runPalette(${idx}, '${esc(term)}')"><span>${esc(item.label)}</span><span class="count-pill">${esc(item.hint)}</span></button>`
  ).join("") || '<div class="empty-state">No matching command.</div>';
}
function runPalette(idx, term) {
  const list = PALETTE_ITEMS.filter(x => !term || x.label.toLowerCase().includes(term) || x.hint.toLowerCase().includes(term));
  closePalette();
  if (list[idx]) list[idx].run();
}

function showErr(msg) {
  const el = document.getElementById("errmsg");
  el.textContent = msg || "";
  el.style.display = msg ? "block" : "none";
}

function useTemplate(text, agentId) {
  const el = document.getElementById("order");
  el.value = text;
  if (agentId) document.getElementById("agent").value = agentId;
  el.focus();
  el.setSelectionRange(el.value.length, el.value.length);
}

function showAgentInfo(agentId) {
  window.__selectedAgentId = agentId;
  const sel = document.getElementById("agent");
  if (sel && agentId) sel.value = agentId;
  const st = window.__rakibState;
  if (!st || !st.agents) return;
  const a = st.agents.find(x => x.id === agentId);
  if (!a) return;
  const label = a.status === "working" ? "Working" : a.status === "waiting-approval" ? "Waiting approval" : "Idle";
  document.getElementById("ac-title").textContent = a.name;
  document.getElementById("ac-meta").textContent = `${a.room} · ${label}`;
  document.getElementById("ac-role").textContent = a.role || "";
  document.getElementById("ac-task").textContent = a.current_task ? `Current task: ${a.current_task}` : "No active task — ready for order.";
  document.getElementById("agent-info").style.display = "block";
  renderHudRoster(st.agents);
  if (window.highlightAgent3D) window.highlightAgent3D(agentId);
}
window.showAgentInfo = showAgentInfo;

function renderHudRoster(agents) {
  const el = document.getElementById("hud-roster");
  if (el) {
    el.innerHTML = agents.map(a => {
      const dotCls = a.status === "working" ? "working" : a.status === "waiting-approval" ? "waiting" : "idle";
      const selCls = window.__selectedAgentId === a.id ? "selected" : "";
      return `<button type="button" class="hud-agent-chip ${selCls}" onclick="showAgentInfo('${a.id}')">
        <span class="dot ${dotCls}" style="margin-right:0"></span>${esc(a.name)}
      </button>`;
    }).join("");
  }
  const sideTeam = document.getElementById("side-team");
  if (sideTeam) {
    sideTeam.innerHTML = agents.map(a => {
      const dotCls = a.status === "working" ? "working" : a.status === "waiting-approval" ? "waiting" : "idle";
      const selCls = window.__selectedAgentId === a.id ? "active" : "";
      const stTxt = a.status === "working" ? "Working" : a.status === "waiting-approval" ? "Waiting" : "Idle";
      return `<button type="button" class="nav-item ${selCls}" onclick="switchView('office'); showAgentInfo('${a.id}')">
        <span class="nav-item-left"><span class="dot ${dotCls}" style="margin-right:2px"></span>${esc(a.name)}</span>
        <span class="tid">${stTxt}</span>
      </button>`;
    }).join("");
  }
}

async function post(path, body) {
  const r = await fetch(path, { method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body || {}) });
  const data = await r.json();
  if (!r.ok || data.error) { showErr(data.error || "Request failed"); return null; }
  showErr("");
  return data;
}

async function sendOrder() {
  const el = document.getElementById("order");
  const text = el.value.trim();
  if (!text) return;
  const delegate = document.getElementById("delegate-chk").checked;
  const res = await post("/api/order", { text, agent: document.getElementById("agent").value || null, delegate });
  if (res) { el.value = ""; refresh(); }
}

async function requestBriefing() {
  if (await post("/api/briefing", {})) refresh();
}
async function callMeetingQuick() {
  switchView("office");
  if (await post("/api/meeting", {})) refresh();
}
async function endMeetingUI() {
  if (await post("/api/meeting/end", {})) refresh();
}
async function decide(id, ok) {
  window.__editingTaskId = null;
  if (await post(ok ? "/api/approve" : "/api/reject", { id })) {
    if (ok && window.triggerBossNod) window.triggerBossNod();
    refresh();
  }
}
async function retryTask(id) { if (await post("/api/retry", { id })) refresh(); }
async function clearFinished() { if (await post("/api/clear", {})) refresh(); }

function startEdit(id) {
  window.__editingTaskId = id;
  if (window.__rakibState) renderTray(window.__rakibState);
}
function cancelEdit() {
  window.__editingTaskId = null;
  if (window.__rakibState) renderTray(window.__rakibState);
}
async function saveEdit(id) {
  const ta = document.getElementById(`edit-ta-${id}`);
  if (!ta) return;
  if (await post("/api/edit", { id, output: ta.value })) {
    window.__editingTaskId = null;
    refresh();
  }
}

async function copyOutput(id, btn) {
  const text = OUTPUTS[id] || "";
  try { await navigator.clipboard.writeText(text); } catch {
    const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta);
    ta.select(); document.execCommand("copy"); ta.remove();
  }
  const orig = btn.textContent; btn.textContent = "Copied";
  setTimeout(() => btn.textContent = orig, 1500);
}

function openMailto(id) {
  const text = OUTPUTS[id] || "";
  const subjMatch = text.match(/Subject:\s*(.+)/i);
  const subject = subjMatch ? subjMatch[1].trim() : "Application — Abu Bakar Rakib";
  const body = text.replace(/Subject:.*\n?/i, "").trim();
  window.open(`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, "_blank");
}

function downloadDeliverable(id, agent) {
  const text = OUTPUTS[id] || "";
  let ext = "md";
  if (agent === "coder" && /(def |import |class )/.test(text)) ext = "py";
  else if (agent === "job_hunter") ext = "txt";
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `rakibhq-task-${id}.${ext}`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function followUp(id) {
  const el = document.getElementById("order");
  el.value = `Follow up on task #${id}: `;
  switchView("office");
  el.focus();
}

async function draftJobMail(jobId, title, company, url) {
  await post("/api/job-status", { id: jobId, status: "drafted" });
  await post("/api/order", {
    text: `Draft a tailored job application mail for "${title}" at ${company} (${url}).`,
    agent: "job_hunter",
  });
  switchView("approvals");
  refresh();
}
async function setJobStatus(jobId, status) {
  if (await post("/api/job-status", { id: jobId, status })) refresh();
}

async function saveKey() {
  const k = document.getElementById("key").value.trim();
  if (!k) return;
  if (await post("/api/settings", { gemini_api_key: k })) {
    document.getElementById("key").value = "";
    refresh();
  }
}
async function saveProfile() {
  const ctx = document.getElementById("profile-input").value.trim();
  if (!ctx) return;
  if (await post("/api/profile", { context: ctx })) {
    closeSettings();
    refresh();
  }
}

document.getElementById("order").addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); sendOrder(); }
});
document.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); }
  else if (e.key === "Escape") { closeSettings(); closePalette(); }
});

function setBoardFilter(f) {
  window.__boardFilter = f;
  if (window.__rakibState) renderBoard(window.__rakibState);
}
function selectTask(id) {
  window.__selectedTaskId = id;
  if (window.__rakibState) renderBoard(window.__rakibState);
}

function renderTray(s) {
  const tray = s.tasks.filter(t => t.status === "waiting" && t.output && t.output !== s.no_key_msg);
  document.getElementById("tray-count").textContent = String(tray.length);
  document.getElementById("nav-tray-badge").textContent = String(tray.length);
  const html = tray.length ? tray.map(t => {
    OUTPUTS[t.id] = t.output || "";
    const isEditing = window.__editingTaskId === t.id;
    return `<div class="card">
      <div class="card-top">
        <span class="who">${AGENT_NAMES[t.agent] || t.agent}</span>
        <span class="tid">#${t.id} · ${esc(fmtTime(t.updated || t.created))}</span>
      </div>
      <div class="card-text">${esc(t.text)}</div>
      ${isEditing
        ? `<textarea id="edit-ta-${t.id}" class="edit-area">${esc(t.output)}</textarea>`
        : `<div class="rich-out card-out">${renderRichText(t.output)}</div>`}
      <div class="row">
        ${isEditing
          ? `<button class="btn-primary" onclick="saveEdit(${t.id})">Save Draft</button><button class="btn-ghost" onclick="cancelEdit()">Cancel</button>`
          : `<button class="btn-approve" onclick="decide(${t.id},true)">Approve</button><button class="btn-reject" onclick="decide(${t.id},false)">Reject</button><button class="btn-ghost" onclick="startEdit(${t.id})">Edit</button><button class="btn-ghost" onclick="copyOutput(${t.id},this)">Copy</button>`}
      </div>
    </div>`;
  }).join("") : '<div class="empty-state">No drafts awaiting approval. Submit an order to begin.</div>';

  document.getElementById("tray").innerHTML = html;
  const fullEl = document.getElementById("tray-full");
  if (fullEl) fullEl.innerHTML = html;
}

function renderJobs(s) {
  const jobs = s.jobs || [];
  document.getElementById("nav-jobs-badge").textContent = String(jobs.length);
  const tbody = document.getElementById("jobs-tbody");
  if (!tbody) return;
  tbody.innerHTML = jobs.length ? jobs.map(j => `
    <tr>
      <td><strong>${esc(j.title)}</strong></td>
      <td>${esc(j.company)}</td>
      <td class="small">${esc(j.location || "Remote")}</td>
      <td><span class="st-tag">${esc(j.source)}</span></td>
      <td><span class="st-tag ${j.status === "applied" ? "done" : j.status === "drafted" ? "waiting" : ""}">${esc(j.status)}</span></td>
      <td>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <a class="btn-ghost" style="text-decoration:none" href="${esc(j.url)}" target="_blank" rel="noopener noreferrer">Open</a>
          <button type="button" class="btn-primary" style="padding:4px 9px;font-size:11.5px" onclick='draftJobMail(${j.id}, ${JSON.stringify(j.title)}, ${JSON.stringify(j.company)}, ${JSON.stringify(j.url)})'>Draft Mail</button>
          <button type="button" class="btn-ghost" onclick="setJobStatus(${j.id}, 'applied')">Applied</button>
          <button type="button" class="btn-ghost" onclick="setJobStatus(${j.id}, 'dismissed')">Dismiss</button>
        </div>
      </td>
    </tr>
  `).join("") : '<tr><td colspan="6"><div class="empty-state" style="border:0">No live jobs fetched yet. Click Run Job Scan above.</div></td></tr>';
}

function renderBoard(s) {
  const counts = { todo: 0, working: 0, waiting: 0, done: 0, error: 0, rejected: 0 };
  for (const t of s.tasks) counts[t.status] = (counts[t.status] || 0) + 1;

  const stripMeta = [
    ["todo", "To Do"],
    ["working", "Working"],
    ["waiting", "Waiting Approval"],
    ["done", "Done"],
  ];
  document.getElementById("status-strip").innerHTML = stripMeta.map(([st, label]) => {
    const active = window.__boardFilter === st ? "active" : "";
    return `<button type="button" class="st-pill ${active}" onclick="setBoardFilter('${window.__boardFilter === st ? "all" : st}')">
      <span>${label}</span>
      <span class="count-pill">${counts[st]}</span>
    </button>`;
  }).join("");

  const allBtn = document.getElementById("filter-all-btn");
  if (allBtn) allBtn.style.opacity = window.__boardFilter === "all" ? "1" : "0.65";

  const otherCount = counts.error + counts.rejected;
  const otherBtn = document.getElementById("filter-other-btn");
  if (otherBtn) {
    otherBtn.style.display = otherCount ? "inline-flex" : "none";
    otherBtn.textContent = `Errors / Rejected (${otherCount})`;
  }

  const filtered = s.tasks.filter(t => {
    if (window.__boardFilter === "all") return true;
    if (window.__boardFilter === "other") return t.status === "error" || t.status === "rejected";
    return t.status === window.__boardFilter;
  });

  const boardEl = document.getElementById("board");
  if (!filtered.length) {
    boardEl.innerHTML = '<div class="empty-state" style="grid-column:1/-1">No tasks in this view.</div>';
    return;
  }

  let selected = filtered.find(t => t.id === window.__selectedTaskId) || filtered[0];
  window.__selectedTaskId = selected.id;
  OUTPUTS[selected.id] = selected.output || "";

  const listHtml = `<div class="task-list">${filtered.map(t => {
    OUTPUTS[t.id] = t.output || "";
    const selCls = t.id === selected.id ? "selected" : "";
    return `<button type="button" class="task-row ${selCls}" onclick="selectTask(${t.id})">
      <div class="task-row-top">
        <span class="who">${AGENT_NAMES[t.agent] || t.agent}${t.parent_id ? ` <span class="tid">(#${t.parent_id})</span>` : ""}</span>
        <span class="st-tag ${t.status}">${esc(t.status)}</span>
      </div>
      <div class="task-row-title">${esc(t.text)}</div>
      <div class="task-row-top"><span class="tid">#${t.id}</span><span class="tid">${esc(fmtTime(t.updated || t.created))}</span></div>
    </button>`;
  }).join("")}</div>`;

  const canCopy = selected.output && selected.output !== s.no_key_msg;
  const canApprove = selected.status === "waiting" && selected.output && selected.output !== s.no_key_msg;
  const canRetry = selected.status === "error" || selected.status === "rejected";
  const actionBtns = [];
  if (canApprove) {
    actionBtns.push(`<button class="btn-approve" onclick="decide(${selected.id},true)">Approve</button>`);
    actionBtns.push(`<button class="btn-reject" onclick="decide(${selected.id},false)">Reject</button>`);
  }
  if (canCopy) actionBtns.push(`<button class="btn-ghost" onclick="copyOutput(${selected.id},this)">Copy</button>`);
  if (selected.status === "done" && canCopy) {
    actionBtns.push(`<button class="btn-ghost" onclick="downloadDeliverable(${selected.id}, '${selected.agent}')">Download</button>`);
    if (selected.agent === "job_hunter" || /subject:/i.test(selected.output || "")) {
      actionBtns.push(`<button class="btn-ghost" onclick="openMailto(${selected.id})">Open Mail</button>`);
    }
  }
  if (canRetry) actionBtns.push(`<button class="btn-ghost" onclick="retryTask(${selected.id})">Retry</button>`);
  if (selected.status === "done") actionBtns.push(`<button class="btn-ghost" onclick="followUp(${selected.id})">Follow up</button>`);

  const detailHtml = `<div class="task-detail">
    <div class="task-detail-head">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="who">${AGENT_NAMES[selected.agent] || selected.agent}</span>
          <span class="tid">#${selected.id} · ${esc(fmtTime(selected.updated || selected.created))}</span>
          <span class="st-tag ${selected.status}">${esc(selected.status)}</span>
        </div>
        <div style="margin-top:4px;font-weight:600;font-size:14px">${esc(selected.text)}</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">${actionBtns.join("")}</div>
    </div>
    <div class="rich-out">${selected.output ? renderRichText(selected.output) : '<span class="small">Agent is preparing output…</span>'}</div>
  </div>`;

  boardEl.innerHTML = listHtml + detailHtml;
}

function renderMeeting(m) {
  const panel = document.getElementById("meeting-panel");
  if (!panel) return;
  const active = !!(m && (m.status === "gathering" || m.status === "discussing" || m.status === "concluded"));
  panel.classList.toggle("open", active);
  if (!active) return;

  const badge = document.getElementById("meeting-badge");
  if (m.status === "gathering") {
    badge.textContent = "Walking to table…";
    badge.className = "st-tag waiting";
  } else if (m.status === "discussing") {
    const sp = AGENT_NAMES[m.active_speaker] || "Team";
    badge.textContent = `Speaking: ${sp}`;
    badge.className = "st-tag working";
  } else {
    badge.textContent = "Concluded";
    badge.className = "st-tag done";
  }

  document.getElementById("meeting-topic").textContent = `Topic: ${m.topic}`;
  const listEl = document.getElementById("meeting-transcript");
  const turns = m.transcript || [];
  listEl.innerHTML = turns.length ? turns.map((t, i) => {
    const isLatest = i === turns.length - 1 && m.status === "discussing";
    return `<div class="meeting-msg ${isLatest ? "active-speaker" : ""}">
      <div class="meeting-msg-head">
        <span class="who">${esc(t.name)}</span>
        <span class="tid">${esc(fmtTime(t.created))}</span>
      </div>
      <div class="meeting-msg-text">${renderRichText(t.text)}</div>
    </div>`;
  }).join("") : '<div class="empty-state" style="padding:14px">Team is walking to the Meeting Room to start discussion…</div>';
  listEl.scrollTop = listEl.scrollHeight;
}

async function refresh() {
  try {
    const s = await (await fetch("/api/state")).json();
    window.__rakibState = s;

    if (!profileLoaded && s.profile) {
      document.getElementById("profile-input").value = s.profile;
      profileLoaded = true;
    }

    const nokey = document.getElementById("nokey");
    nokey.style.display = s.has_key ? "none" : "block";
    nokey.textContent = s.no_key_msg + " Click here to configure your API key.";

    const ks = document.getElementById("keystatus");
    ks.textContent = s.has_key ? "Connected" : "Missing";
    ks.className = s.has_key ? "st-tag done" : "st-tag waiting";

    const sideKey = document.getElementById("top-key-pill");
    sideKey.className = s.has_key ? "sidebar-status ok" : "sidebar-status warn";
    document.getElementById("keystatus-side").textContent = s.has_key ? "Active" : "Add Key";

    const workingCount = s.agents.filter(a => a.status === "working").length;
    document.getElementById("top-agents-pill").textContent = workingCount
      ? `${workingCount} agent(s) working`
      : "4 agents ready";
    document.getElementById("nav-agents-badge").textContent = workingCount ? `${workingCount} active` : "4";

    let chimeNeeded = false;
    for (const a of s.agents) {
      const prev = prevStatuses[a.id];
      if (prev && prev !== a.status) {
        if (a.status === "working" && window.spawnOfficeBeam) window.spawnOfficeBeam("boss", a.id, 0x16a34a);
        if (a.status === "waiting-approval") {
          if (window.spawnOfficeBeam) window.spawnOfficeBeam(a.id, "boss", 0xd97706);
          chimeNeeded = true;
        }
      }
      prevStatuses[a.id] = a.status;
    }
    if (chimeNeeded) playChime();

    renderHudRoster(s.agents);
    renderMeeting(s.meeting);
    renderTray(s);
    renderJobs(s);
    document.getElementById("board-total").textContent = String(s.tasks.length);
    document.getElementById("nav-tasks-badge").textContent = String(s.tasks.length);
    renderBoard(s);

    document.getElementById("nav-feed-badge").textContent = String(s.activity.length);
    document.getElementById("feed").innerHTML = s.activity.length
      ? s.activity.map(a => `<div class="feed-item"><span>${esc(a.message)}</span><span class="tid" title="${esc(a.created)}">${esc(fmtTime(a.created))}</span></div>`).join("")
      : '<div class="empty-state">No activity yet.</div>';

    if (window.__selectedAgentId && document.getElementById("agent-info").style.display === "block") {
      showAgentInfo(window.__selectedAgentId);
    }
    if (window.onRakibStateUpdate) window.onRakibStateUpdate(s);
  } catch (err) {
    showErr("Could not reach server: " + err.message);
  }
}

refresh();
setInterval(refresh, 2000);
