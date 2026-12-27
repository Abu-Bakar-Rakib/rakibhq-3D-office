window.__threeReady = false;
setTimeout(() => {
  if (!window.__threeReady) {
    const fb = document.getElementById("office3d-fallback");
    if (fb) fb.style.display = "flex";
  }
}, 7000);

const esc = s => (s || "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

const CODE_SNIPPETS = [];
function renderRichText(s) {
  let out = esc(s || "");
  out = out.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = CODE_SNIPPETS.length;
    const raw = code.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
    CODE_SNIPPETS.push(raw);
    return `<div class="code-wrap"><button type="button" class="code-copy-btn" onclick="copyCodeBlock(${idx}, this)">Copy</button><pre class="md-code">${code.trim()}</pre></div>`;
  });
  out = out.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) =>
    `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`
  );
  out = out.replace(/`([^`\n]+)`/g, (_, code) => `<code class="md-inline">${code}</code>`);
  out = out.replace(/\*\*([^*\n]+)\*\*/g, (_, b) => `<strong>${b}</strong>`);
  out = out.replace(/(?<!href="|">)(https?:\/\/[^\s<>"')]+)/g, u => {
    const m = u.match(/^(.*?)([.,;:!?]+)$/);
    const url = m ? m[1] : u, trail = m ? m[2] : "";
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${trail}`;
  });
  out = out.replace(/\n/g, "<br>");
  return out;
}

async function copyTextSafe(text, btn) {
  try { await navigator.clipboard.writeText(text); } catch {
    const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta);
    ta.select(); document.execCommand("copy"); ta.remove();
  }
  if (btn) {
    const orig = btn.textContent; btn.textContent = "Copied";
    setTimeout(() => { btn.textContent = orig; }, 1400);
  }
}
function copyCodeBlock(idx, btn) { copyTextSafe(CODE_SNIPPETS[idx] || "", btn); }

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
const AGENT_SHORT = {
  chief: "Chief",
  job_hunter: "Job Hunter",
  coder: "Coder",
  writer: "Writer",
};
const AGENT_COLORS = {
  chief: "#2563eb",
  job_hunter: "#16a34a",
  coder: "#7c3aed",
  writer: "#ea580c",
};

const VIEW_TITLES = {
  office: "3D Office Studio",
  approvals: "Approval Queue",
  tasks: "Task Explorer",
  jobs: "Live Job Pipeline",
  workspace: "Files & Code",
  activity: "Activity Log",
};

const OUTPUTS = {};
const MSG_TEXTS = {};
window.__rakibState = null;
window.__selectedAgentId = null;
window.__boardFilter = "all";
window.__selectedTaskId = null;
window.__editingTaskId = null;
window.__editingApprId = null;
window.__soundOn = false;
window.__notifOn = false;
window.__activeView = "office";
window.__activeChannel = "general";
window.__pendingAttachments = [];
window.__chatSending = false;
window.__lastWSFile = "";
let prevStatuses = {};
let prevPendingAppr = 0;
let profileLoaded = false;
let chatMessagesCache = [];
let streamingDrafts = {};
let chatScrollStick = true;
let searchTimer = null;

try {
  if (localStorage.getItem("rakibhq_sidebar") === "1") {
    document.querySelector(".app")?.classList.add("sidebar-collapsed");
  }
  if (localStorage.getItem("rakibhq_chat_collapsed") === "1") {
    document.querySelector(".app")?.classList.add("chat-collapsed");
  } else if (window.innerWidth <= 960) {
    document.querySelector(".app")?.classList.add("chat-collapsed");
  }
  window.__soundOn = localStorage.getItem("rakibhq_sound") === "1";
  window.__notifOn = localStorage.getItem("rakibhq_notif") === "1";
} catch {}

function toggleSidebar() {
  const app = document.querySelector(".app");
  if (!app) return;
  const collapsed = app.classList.toggle("sidebar-collapsed");
  try { localStorage.setItem("rakibhq_sidebar", collapsed ? "1" : "0"); } catch {}
  setTimeout(() => window.dispatchEvent(new Event("resize")), 200);
}

function toggleChatPanel(forceOpen) {
  const app = document.querySelector(".app");
  if (!app) return;
  const collapsed = typeof forceOpen === "boolean"
    ? (forceOpen ? (app.classList.remove("chat-collapsed"), false) : (app.classList.add("chat-collapsed"), true))
    : app.classList.toggle("chat-collapsed");
  try { localStorage.setItem("rakibhq_chat_collapsed", collapsed ? "1" : "0"); } catch {}
  if (window.setChatReframe) window.setChatReframe(!collapsed);
  setTimeout(() => {
    window.dispatchEvent(new Event("resize"));
    if (window.setChatReframe) window.setChatReframe(!collapsed);
  }, 220);
  if (!collapsed) {
    loadChatMessages(window.__activeChannel, true);
    setTimeout(() => document.getElementById("chat-input")?.focus(), 100);
  }
}

function switchView(name) {
  if (!VIEW_TITLES[name]) return;
  window.__activeView = name;
  Object.keys(VIEW_TITLES).forEach(k => {
    document.getElementById(`view-${k}`)?.classList.toggle("active", k === name);
    document.getElementById(`nav-${k}`)?.classList.toggle("active", k === name);
  });
  document.getElementById("view-title").textContent = VIEW_TITLES[name];
  if (name === "office") window.dispatchEvent(new Event("resize"));
  if (name === "workspace") refreshWorkspaceTree();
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

function notifyBoss(title, body) {
  playChime();
  if (!window.__notifOn || !("Notification" in window)) return;
  if (Notification.permission === "granted" && (document.hidden || !document.hasFocus())) {
    try { new Notification(title, { body: (body || "").slice(0, 140) }); } catch {}
  }
}

async function toggleBrowserNotif() {
  if (!("Notification" in window)) {
    showErr("Browser does not support desktop notifications.");
    return;
  }
  if (!window.__notifOn) {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { showErr("Notification permission denied by browser."); return; }
    window.__notifOn = true;
  } else {
    window.__notifOn = false;
  }
  try { localStorage.setItem("rakibhq_notif", window.__notifOn ? "1" : "0"); } catch {}
  const btn = document.getElementById("notif-btn");
  if (btn) btn.textContent = window.__notifOn ? "Notifications: On" : "Enable Browser Notifications";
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
function syncSoundButtons() {
  const txt = window.__soundOn ? "Sound On" : "Mute";
  const btn = document.getElementById("sound-btn");
  if (btn) btn.textContent = txt;
  const btn2 = document.getElementById("sound-btn-2");
  if (btn2) btn2.textContent = window.__soundOn ? "Sound: On" : "Sound: Off";
}
function toggleSound() {
  window.__soundOn = !window.__soundOn;
  try { localStorage.setItem("rakibhq_sound", window.__soundOn ? "1" : "0"); } catch {}
  syncSoundButtons();
  if (window.__soundOn) playChime();
}
applyTheme((() => { try { return localStorage.getItem("rakibhq_theme") || "light"; } catch { return "light"; } })());
{
  syncSoundButtons();
  const nbtn = document.getElementById("notif-btn");
  if (nbtn) nbtn.textContent = window.__notifOn ? "Notifications: On" : "Enable Browser Notifications";
}

// --- PIN Auth Overlay ---
function showPinOverlay(show) {
  const el = document.getElementById("pin-overlay");
  if (el) el.classList.toggle("open", !!show);
  if (show) setTimeout(() => document.getElementById("pin-unlock-input")?.focus(), 50);
}
async function submitPinUnlock() {
  const pin = (document.getElementById("pin-unlock-input")?.value || "").trim();
  const errEl = document.getElementById("pin-err");
  if (!pin) return;
  const r = await fetch("/api/auth/pin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.ok) {
    if (errEl) errEl.textContent = data.error || "Invalid PIN";
    return;
  }
  if (errEl) errEl.textContent = "";
  document.getElementById("pin-unlock-input").value = "";
  showPinOverlay(false);
  refresh();
  loadChatMessages(window.__activeChannel, true);
}

// --- Settings Modal & Tabs ---
function switchSettingsTab(tab) {
  ["api", "gmail", "schedules", "network", "backup"].forEach(k => {
    document.getElementById(`stab-${k}`)?.classList.toggle("active", k === tab);
    document.getElementById(`spane-${k}`)?.classList.toggle("active", k === tab);
  });
}
function openSettings(tab = "api") {
  switchSettingsTab(tab);
  if (window.__rakibState) {
    if (window.__rakibState.profile) document.getElementById("profile-input").value = window.__rakibState.profile;
    renderSettingsDynamic(window.__rakibState);
  }
  document.getElementById("settings-modal").classList.add("open");
  if (tab === "api") setTimeout(() => document.getElementById("key")?.focus(), 50);
}
function closeSettings() { document.getElementById("settings-modal").classList.remove("open"); }

function renderSettingsDynamic(s) {
  // Gmail
  const gt = document.getElementById("gmail-status-tag");
  if (gt && s.gmail) {
    gt.textContent = s.gmail.connected ? `Connected (${s.gmail.sender_email || "OAuth"})` : "Not connected";
    gt.className = s.gmail.connected ? "st-tag done" : "st-tag waiting";
    const se = document.getElementById("gmail-sender");
    if (se && !se.value && s.gmail.sender_email) se.value = s.gmail.sender_email;
  }
  // Schedules
  const sl = document.getElementById("schedules-list");
  if (sl && s.schedules) {
    sl.innerHTML = s.schedules.map(sc => `
      <div class="sched-row">
        <div>
          <strong>${esc(sc.name)}</strong>
          <div class="small">${sc.last_run_date ? `Last run: ${esc(sc.last_run_date)}` : "Not run yet"}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <input type="time" value="${esc(sc.time_hhmm)}" onchange="saveScheduleUI('${esc(sc.id)}', this.value, null)">
          <label class="delegate-toggle">
            <input type="checkbox" ${sc.enabled ? "checked" : ""} onchange="saveScheduleUI('${esc(sc.id)}', null, this.checked)"> On
          </label>
        </div>
      </div>
    `).join("");
  }
  // Network & PIN
  if (s.network) {
    const lu = document.getElementById("net-lan-url");
    if (lu) lu.textContent = s.network.lan_url;
    const mt = document.getElementById("net-mode-txt");
    if (mt) mt.textContent = s.network.bind_mode;
    const pt = document.getElementById("net-pin-txt");
    if (pt) pt.textContent = s.network.pin_enabled ? "Enabled" : "Disabled";
    const sel = document.getElementById("net-bind-mode");
    if (sel) sel.value = s.network.bind_mode;
  }
}

// --- Command Palette ---
const PALETTE_ITEMS = [
  { label: "Chat: #general", hint: "Chat", run: () => openChatChannel("general") },
  { label: "Chat: DM Chief of Staff", hint: "Chat", run: () => openAgentDM("chief") },
  { label: "Chat: DM Job Hunter", hint: "Chat", run: () => openAgentDM("job_hunter") },
  { label: "Chat: DM Coder", hint: "Chat", run: () => openAgentDM("coder") },
  { label: "Chat: DM Writer", hint: "Chat", run: () => openAgentDM("writer") },
  { label: "View: 3D Office Studio", hint: "Navigation", run: () => switchView("office") },
  { label: "View: Approvals Queue", hint: "Navigation", run: () => switchView("approvals") },
  { label: "View: Task Explorer", hint: "Navigation", run: () => switchView("tasks") },
  { label: "View: Live Job Pipeline", hint: "Navigation", run: () => switchView("jobs") },
  { label: "View: Files & Code (Workspace)", hint: "Navigation", run: () => switchView("workspace") },
  { label: "View: Activity Log", hint: "Navigation", run: () => switchView("activity") },
  { label: "Camera: Overview", hint: "3D View", run: () => { switchView("office"); window.setOfficeView && window.setOfficeView("overview"); } },
  { label: "Camera: Boss Cabin", hint: "3D View", run: () => { switchView("office"); window.setOfficeView && window.setOfficeView("boss"); } },
  { label: "Camera: Agents Close-up", hint: "3D View", run: () => { switchView("office"); window.setOfficeView && window.setOfficeView("agents"); } },
  { label: "Camera: Meeting Area", hint: "3D View", run: () => { switchView("office"); window.setOfficeView && window.setOfficeView("meeting"); } },
  { label: "Camera: Lounge Corner", hint: "3D View", run: () => { switchView("office"); window.setOfficeView && window.setOfficeView("lounge"); } },
  { label: "Toggle 3D Auto-rotate", hint: "3D View", run: () => window.toggleAutoRotate && window.toggleAutoRotate() },
  { label: "Run Chief Daily Briefing", hint: "Action", run: () => requestBriefing() },
  { label: "Call All-Hands Meeting", hint: "Action", run: () => callMeetingQuick() },
  { label: "End Active Meeting", hint: "Action", run: () => endMeetingUI() },
  { label: "Toggle Light / Dark Mode", hint: "Theme", run: () => toggleTheme() },
  { label: "Open Workspace Settings", hint: "Settings", run: () => openSettings("api") },
];

function openPalette() {
  const modal = document.getElementById("cmd-modal");
  const inp = document.getElementById("cmd-input");
  modal.classList.add("open"); inp.value = ""; renderPalette("");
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

function openAgentDM(agentId) {
  showAgentInfo(agentId);
  openChatChannel(`dm:${agentId}`);
}
window.openAgentDM = openAgentDM;

function renderHudRoster(agents) {
  const unread = (window.__rakibState && window.__rakibState.unread) || {};
  const el = document.getElementById("hud-roster");
  if (el) {
    el.innerHTML = agents.map(a => {
      const dotCls = a.status === "working" ? "working" : a.status === "waiting-approval" ? "waiting" : "idle";
      const selCls = window.__selectedAgentId === a.id ? "selected" : "";
      return `<button type="button" class="hud-agent-chip ${selCls}" onclick="openAgentDM('${a.id}')">
        <span class="dot ${dotCls}" style="margin-right:0"></span>${esc(a.name)}
      </button>`;
    }).join("");
  }
  const sideTeam = document.getElementById("side-team");
  if (sideTeam) {
    const genUnread = unread["general"] || 0;
    const genHtml = `<button type="button" class="nav-item ${window.__activeChannel === "general" ? "active" : ""}" onclick="openChatChannel('general')">
      <span class="nav-item-left"><span class="dot working" style="margin-right:2px;background:#2563eb"></span>#general</span>
      ${genUnread ? `<span class="ch-badge">${genUnread}</span>` : '<span class="tid">All</span>'}
    </button>`;
    sideTeam.innerHTML = genHtml + agents.map(a => {
      const dotCls = a.status === "working" ? "working" : a.status === "waiting-approval" ? "waiting" : "idle";
      const chKey = `dm:${a.id}`;
      const u = unread[chKey] || 0;
      const selCls = window.__activeChannel === chKey ? "active" : "";
      const stTxt = a.typing ? "Typing…" : a.status === "working" ? "Working" : a.status === "waiting-approval" ? "Waiting" : "Idle";
      return `<button type="button" class="nav-item ${selCls}" onclick="openAgentDM('${a.id}')">
        <span class="nav-item-left"><span class="dot ${dotCls}" style="margin-right:2px"></span>${esc(AGENT_SHORT[a.id] || a.name)}</span>
        ${u ? `<span class="ch-badge">${u}</span>` : `<span class="tid">${stTxt}</span>`}
      </button>`;
    }).join("");
  }
}

async function apiFetch(path, opts = {}) {
  const r = await fetch(path, opts);
  if (r.status === 401) {
    const data = await r.json().catch(() => ({}));
    if (data.pin_required) showPinOverlay(true);
    return { ok: false, status: 401, data };
  }
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok && !data.error, status: r.status, data };
}

async function post(path, body) {
  const res = await apiFetch(path, { method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body || {}) });
  if (!res.ok) { showErr(res.data.error || "Request failed"); return null; }
  showErr("");
  return res.data;
}

// --- Chat Engine (Channels, SSE Streaming, Search, Attach, Quick Actions) ---
function channelTitle(ch) {
  if (ch === "general") return ["#general", "All 4 agents"];
  if (ch.startsWith("dm:")) {
    const id = ch.slice(3);
    return [`@${AGENT_SHORT[id] || id}`, AGENT_NAMES[id] || "Direct Message"];
  }
  if (ch.startsWith("task:")) return [`#task-${ch.slice(5)}`, "Task thread"];
  return [`#${ch}`, ""];
}

function renderChatChannels() {
  const el = document.getElementById("chat-channels");
  if (!el) return;
  const unread = (window.__rakibState && window.__rakibState.unread) || {};
  const agents = (window.__rakibState && window.__rakibState.agents) || [];
  const list = [
    { id: "general", label: "#general", dot: "" },
    ...agents.map(a => ({ id: `dm:${a.id}`, label: AGENT_SHORT[a.id] || a.name, dot: a.status })),
  ];
  if (window.__activeChannel.startsWith("task:")) {
    list.push({ id: window.__activeChannel, label: `#task-${window.__activeChannel.slice(5)}`, dot: "" });
  }
  el.innerHTML = list.map(c => {
    const act = window.__activeChannel === c.id ? "active" : "";
    const u = unread[c.id] || 0;
    const dotCls = c.dot === "working" ? "working" : c.dot === "waiting-approval" ? "waiting" : c.dot === "idle" ? "idle" : "";
    return `<button type="button" class="ch-pill ${act}" onclick="openChatChannel('${esc(c.id)}')">
      ${dotCls ? `<span class="dot ${dotCls}" style="margin:0;width:7px;height:7px"></span>` : ""}
      ${esc(c.label)}
      ${u && !act ? `<span class="ch-badge">${u}</span>` : ""}
    </button>`;
  }).join("");

  const totalUnread = Object.values(unread).reduce((a, b) => a + b, 0);
  const badge = document.getElementById("chat-unread-total");
  if (badge) {
    badge.textContent = String(totalUnread);
    badge.style.display = totalUnread > 0 ? "inline-block" : "none";
  }
}

async function openChatChannel(ch) {
  window.__activeChannel = ch;
  const [title, sub] = channelTitle(ch);
  document.getElementById("chat-title").textContent = title;
  document.getElementById("chat-subtitle").textContent = sub;
  document.getElementById("chat-export-link").href = `/api/chat/export?channel=${encodeURIComponent(ch)}`;
  const inp = document.getElementById("chat-input");
  if (inp) inp.placeholder = ch === "general" ? "Message #general... (@mention an agent)" : `Message ${title}...`;
  toggleChatPanel(true);
  renderChatChannels();
  await loadChatMessages(ch, true);
  if (window.__rakibState) renderHudRoster(window.__rakibState.agents);
}

async function loadChatMessages(ch, markRead = false) {
  const res = await apiFetch(`/api/chat/messages?channel=${encodeURIComponent(ch)}&limit=150`);
  if (!res.ok) return;
  if (ch !== window.__activeChannel) return;
  chatMessagesCache = res.data.messages || [];
  renderChatMessages();
  if (markRead && chatMessagesCache.length) {
    await post("/api/chat/read", { channel: ch });
  }
}

function renderChatMessages() {
  const box = document.getElementById("chat-messages");
  if (!box) return;
  const wasAtBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 80;

  const html = chatMessagesCache.map(m => {
    MSG_TEXTS[m.id] = m.text || "";
    const isBoss = m.sender_type === "boss";
    const color = AGENT_COLORS[m.sender] || "#2563eb";
    const init = (m.sender_name || "A").slice(0, 1).toUpperCase();
    const atts = (m.attachments || []).map(a => `<span class="msg-att-chip">📎 ${esc(a.filename)}</span>`).join(" ");
    const hasAppr = m.meta && m.meta.approvals && m.meta.approvals.length > 0;
    const actions = !isBoss ? `<div class="msg-actions">
      ${hasAppr ? `<button type="button" class="msg-act-btn" style="color:var(--warn-text);border-color:var(--warn-border)" onclick="switchView('approvals')">Approve (${m.meta.approvals.length})</button>` : `<button type="button" class="msg-act-btn" onclick="switchView('approvals')">Approve</button>`}
      <button type="button" class="msg-act-btn" onclick="reviseFromMsg(${m.id}, '${esc(m.sender)}')">Revise</button>
      <button type="button" class="msg-act-btn" onclick="makeTaskFromMsg(${m.id})">Make task</button>
      <button type="button" class="msg-act-btn" onclick="copyTextSafe(MSG_TEXTS[${m.id}] || '', this)">Copy</button>
    </div>` : "";
    return `<div class="msg-row ${isBoss ? "boss" : "agent"}">
      <div class="msg-meta">
        ${!isBoss ? `<span class="msg-avatar" style="background:${color}">${esc(init)}</span>` : ""}
        <strong>${esc(isBoss ? "You" : m.sender_name)}</strong>
        <span>${esc(fmtTime(m.created))}</span>
      </div>
      <div class="msg-bubble" style="${!isBoss ? `border-left-color:${color}` : ""}">
        ${atts ? `<div style="margin-bottom:4px">${atts}</div>` : ""}
        ${renderRichText(m.text)}
      </div>
      ${actions}
    </div>`;
  }).join("");

  const draftHtml = Object.entries(streamingDrafts)
    .filter(([, d]) => d.channel === window.__activeChannel && d.text)
    .map(([ag, d]) => {
      const color = AGENT_COLORS[ag] || "#2563eb";
      const nm = AGENT_NAMES[ag] || ag;
      return `<div class="msg-row agent">
        <div class="msg-meta"><span class="msg-avatar" style="background:${color}">${esc(nm[0])}</span><strong>${esc(nm)}</strong><span>typing…</span></div>
        <div class="msg-bubble" style="border-left-color:${color}">${renderRichText(d.text)}</div>
      </div>`;
    }).join("");

  box.innerHTML = (html + draftHtml) || '<div class="empty-state" style="margin:auto 0">No messages yet. Say hi or @mention an agent!</div>';
  if (wasAtBottom || chatScrollStick) {
    box.scrollTop = box.scrollHeight;
    requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
    document.getElementById("chat-new-pill").style.display = "none";
  } else {
    document.getElementById("chat-new-pill").style.display = "block";
  }
}

function scrollChatBottom(force = false) {
  const box = document.getElementById("chat-messages");
  if (!box) return;
  box.scrollTop = box.scrollHeight;
  chatScrollStick = true;
  if (force) document.getElementById("chat-new-pill").style.display = "none";
}

document.getElementById("chat-messages")?.addEventListener("scroll", function() {
  const atBottom = (this.scrollHeight - this.scrollTop - this.clientHeight) < 80;
  chatScrollStick = atBottom;
  if (atBottom) document.getElementById("chat-new-pill").style.display = "none";
});

function setTypingBanner(agentList) {
  const el = document.getElementById("chat-typing");
  if (!el) return;
  if (!agentList || !agentList.length) { el.textContent = ""; return; }
  const names = agentList.map(k => AGENT_SHORT[k] || k).join(", ");
  el.textContent = `${names} ${agentList.length > 1 ? "are" : "is"} typing…`;
}

function reviseFromMsg(msgId, agent) {
  const inp = document.getElementById("chat-input");
  const mention = window.__activeChannel === "general" && agent ? `@${(AGENT_SHORT[agent] || agent).replace(/\s+/g, "")} ` : "";
  inp.value = `${mention}Please revise your last reply: `;
  inp.focus();
}
async function makeTaskFromMsg(msgId) {
  const res = await post("/api/chat/make-task", { id: msgId });
  if (res && res.task) {
    showErr("");
    refresh();
  }
}

async function handleFilePick(ev) {
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = "";
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    const b64 = String(reader.result).split(",")[1] || "";
    const res = await post("/api/upload", {
      channel: window.__activeChannel,
      filename: file.name,
      mime: file.type || "",
      content_base64: b64,
    });
    if (res && res.attachment) {
      window.__pendingAttachments.push(res.attachment);
      renderPendingAttachments();
    }
  };
  reader.readAsDataURL(file);
}
function removePendingAttachment(id) {
  window.__pendingAttachments = window.__pendingAttachments.filter(a => a.id !== id);
  renderPendingAttachments();
}
function renderPendingAttachments() {
  const el = document.getElementById("chat-attachments");
  if (!el) return;
  el.innerHTML = window.__pendingAttachments.map(a =>
    `<span class="msg-att-chip">📎 ${esc(a.filename)} <button type="button" style="border:0;background:none;cursor:pointer;padding:0 2px" onclick="removePendingAttachment(${a.id})">×</button></span>`
  ).join("");
}

async function sendChatMessage() {
  if (window.__chatSending) return;
  const inp = document.getElementById("chat-input");
  const text = (inp.value || "").trim();
  const attIds = window.__pendingAttachments.map(a => a.id);
  if (!text && !attIds.length) return;

  window.__chatSending = true;
  document.getElementById("chat-send-btn").disabled = true;
  inp.value = "";
  const channel = window.__activeChannel;
  window.__pendingAttachments = [];
  renderPendingAttachments();
  chatScrollStick = true;

  try {
    const resp = await fetch("/api/chat/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel, text, attachments: attIds }),
    });
    if (resp.status === 401) { showPinOverlay(true); return; }
    if (!resp.ok || !resp.body) { showErr("Chat send failed"); return; }

    const reader = resp.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const activeTyping = new Set();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const blocks = buf.split("\n\n");
      buf = blocks.pop() || "";
      for (const blk of blocks) {
        const evtMatch = blk.match(/^event:\s*(.+)$/m);
        const dataMatch = blk.match(/^data:\s*(.+)$/m);
        if (!evtMatch || !dataMatch) continue;
        const evt = evtMatch[1].trim();
        let payload = {};
        try { payload = JSON.parse(dataMatch[1]); } catch { continue; }

        if (evt === "user_message") {
          chatMessagesCache.push(payload);
          renderChatMessages();
        } else if (evt === "typing") {
          if (payload.active) {
            activeTyping.add(payload.agent);
            streamingDrafts[payload.agent] = { channel: payload.channel, text: "" };
          } else {
            activeTyping.delete(payload.agent);
            delete streamingDrafts[payload.agent];
          }
          if (window.setAgentTyping3D) window.setAgentTyping3D(payload.agent, !!payload.active);
          setTypingBanner([...activeTyping]);
          renderChatMessages();
        } else if (evt === "chunk") {
          if (!streamingDrafts[payload.agent]) streamingDrafts[payload.agent] = { channel: payload.channel, text: "" };
          streamingDrafts[payload.agent].text += payload.delta || "";
          renderChatMessages();
        } else if (evt === "message_done") {
          delete streamingDrafts[payload.sender];
          chatMessagesCache.push(payload);
          renderChatMessages();
          if (window.triggerAgentWave && payload.sender) window.triggerAgentWave(payload.sender);
          if (payload.sender && !payload.meta?.no_key) notifyBoss(`${payload.sender_name} replied`, payload.text);
        } else if (evt === "error") {
          showErr(payload.error || "Chat error");
        }
      }
    }
    await post("/api/chat/read", { channel });
    refresh();
  } catch (e) {
    showErr("Chat connection error: " + e.message);
  } finally {
    window.__chatSending = false;
    document.getElementById("chat-send-btn").disabled = false;
    streamingDrafts = {};
    setTypingBanner([]);
  }
}

document.getElementById("chat-input")?.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendChatMessage();
  }
});

function toggleChatSearch() {
  const bar = document.getElementById("chat-search-bar");
  const open = bar.style.display === "none";
  bar.style.display = open ? "block" : "none";
  if (open) document.getElementById("chat-search-input")?.focus();
}
function debouncedChatSearch(q) {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const out = document.getElementById("chat-search-results");
    if (!q.trim()) { out.innerHTML = ""; return; }
    const res = await apiFetch(`/api/chat/search?q=${encodeURIComponent(q.trim())}`);
    if (!res.ok) return;
    const rows = res.data.results || [];
    out.innerHTML = rows.length ? rows.map(r =>
      `<button type="button" class="search-hit" onclick="openChatChannel('${esc(r.channel)}')">
        <strong>#${esc(r.channel)} · ${esc(r.sender_name)}</strong>
        <div class="small">${esc((r.text || "").slice(0, 100))}</div>
      </button>`
    ).join("") : '<div class="small">No matches.</div>';
  }, 220);
}
async function clearChannelUI() {
  if (!confirm(`Clear all messages in #${window.__activeChannel}?`)) return;
  if (await post("/api/chat/clear", { channel: window.__activeChannel })) {
    chatMessagesCache = [];
    renderChatMessages();
  }
}

// --- Orders, Tasks, Approvals ---
async function sendOrder() {
  const el = document.getElementById("order");
  const text = el.value.trim();
  if (!text) return;
  const delegate = document.getElementById("delegate-chk").checked;
  const res = await post("/api/order", { text, agent: document.getElementById("agent").value || null, delegate });
  if (res) { el.value = ""; refresh(); }
}
async function requestBriefing() { if (await post("/api/briefing", {})) refresh(); }
async function callMeetingQuick() { switchView("office"); if (await post("/api/meeting", {})) refresh(); }
async function endMeetingUI() { if (await post("/api/meeting/end", {})) refresh(); }
async function decide(id, ok) {
  window.__editingTaskId = null;
  if (await post(ok ? "/api/approve" : "/api/reject", { id })) {
    if (ok && window.triggerBossNod) window.triggerBossNod();
    refresh();
  }
}
async function decideApproval(id, action) {
  let body = { id, action };
  if (action === "edit") {
    const ta = document.getElementById(`appr-edit-${id}`);
    if (!ta) return;
    body.preview = ta.value;
    const toInp = document.getElementById(`appr-to-${id}`);
    const subjInp = document.getElementById(`appr-subj-${id}`);
    const existing = (window.__rakibState?.approvals || []).find(a => a.id === id);
    const payload = Object.assign({}, existing?.payload || {});
    if (toInp) payload.to = toInp.value.trim();
    if (subjInp) payload.subject = subjInp.value.trim();
    if (existing?.action_type === "send_email") payload.body = ta.value;
    else if (existing?.action_type === "save_writer_doc" || existing?.action_type === "post_social") payload.content = ta.value;
    body.payload = payload;
  }
  const res = await post("/api/approvals/decide", body);
  if (res) {
    if (action === "edit") window.__editingApprId = null;
    if (action === "approve" && window.triggerBossNod) window.triggerBossNod();
    if (res.approval?.result && action === "approve") alert(res.approval.result);
    refresh();
  }
}
function startApprEdit(id) { window.__editingApprId = id; if (window.__rakibState) renderTray(window.__rakibState); }
function cancelApprEdit() { window.__editingApprId = null; if (window.__rakibState) renderTray(window.__rakibState); }

async function retryTask(id) { if (await post("/api/retry", { id })) refresh(); }
async function clearFinished() { if (await post("/api/clear", {})) refresh(); }
function startEdit(id) { window.__editingTaskId = id; if (window.__rakibState) renderTray(window.__rakibState); }
function cancelEdit() { window.__editingTaskId = null; if (window.__rakibState) renderTray(window.__rakibState); }
async function saveEdit(id) {
  const ta = document.getElementById(`edit-ta-${id}`);
  if (!ta) return;
  if (await post("/api/edit", { id, output: ta.value })) { window.__editingTaskId = null; refresh(); }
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
  a.href = URL.createObjectURL(blob); a.download = `rakibhq-task-${id}.${ext}`; a.click();
  URL.revokeObjectURL(a.href);
}
function followUp(id) { openChatChannel(`task:${id}`); }

// --- Jobs, Applied Jobs (Duplicate Check), Deadlines ---
async function draftJobMail(jobId, title, company, url) {
  await post("/api/job-status", { id: jobId, status: "drafted" });
  openChatChannel("dm:job_hunter");
  document.getElementById("chat-input").value = `Draft a tailored job application mail for "${title}" at ${company} (${url}). Check if already applied first.`;
  sendChatMessage();
}
async function setJobStatus(jobId, status) { if (await post("/api/job-status", { id: jobId, status })) refresh(); }
async function addAppliedJobUI() {
  const company = document.getElementById("app-company").value.trim();
  const role = document.getElementById("app-role").value.trim();
  const notes = document.getElementById("app-notes").value.trim();
  if (!company || !role) return;
  if (await post("/api/applied", { company, role, notes })) {
    document.getElementById("app-company").value = "";
    document.getElementById("app-role").value = "";
    document.getElementById("app-notes").value = "";
    refresh();
  }
}
async function deleteAppliedUI(id) { if (await post("/api/applied/delete", { id })) refresh(); }
async function addDeadlineUI() {
  const title = document.getElementById("dl-title").value.trim();
  const due_date = document.getElementById("dl-date").value;
  if (!title || !due_date) return;
  if (await post("/api/deadlines", { title, due_date })) {
    document.getElementById("dl-title").value = "";
    refresh();
  }
}
async function deleteDeadlineUI(id) { if (await post("/api/deadlines/delete", { id })) refresh(); }

// --- Workspace Files & Python Snippet Runner ---
async function refreshWorkspaceTree() {
  const res = await apiFetch("/api/workspace/tree");
  if (!res.ok) return;
  const files = res.data.files || [];
  document.getElementById("nav-ws-badge").textContent = String(files.length);
  const el = document.getElementById("ws-tree");
  if (!el) return;
  el.innerHTML = files.length ? files.map(f =>
    `<button type="button" class="task-row" onclick="viewWorkspaceFile('${esc(f.path)}')">
      <div class="task-row-top"><strong>${esc(f.path)}</strong><span class="tid">${f.size}B</span></div>
    </button>`
  ).join("") : '<div class="empty-state">No workspace files yet. Ask @Coder to build something or approve a @Writer draft!</div>';
}
async function viewWorkspaceFile(path) {
  const res = await apiFetch(`/api/workspace/file?path=${encodeURIComponent(path)}`);
  if (!res.ok) return;
  window.__lastWSFile = res.data.content || "";
  document.getElementById("ws-viewer-title").textContent = `workspace/${res.data.path}`;
  document.getElementById("ws-viewer-body").textContent = window.__lastWSFile;
  document.getElementById("ws-copy-btn").style.display = "inline-flex";
}
function copyWorkspaceFile() { copyTextSafe(window.__lastWSFile, document.getElementById("ws-copy-btn")); }
async function runSnippetUI() {
  const code = document.getElementById("py-snippet").value;
  if (!code.trim()) return;
  const out = document.getElementById("py-output");
  const note = document.getElementById("py-note");
  out.style.display = "block"; out.textContent = "Running…";
  const res = await post("/api/workspace/run", { code, timeout: 5 });
  if (!res) { out.textContent = "Error executing snippet."; return; }
  note.textContent = res.note || "";
  out.textContent = [res.stdout && `STDOUT:\n${res.stdout}`, res.stderr && `STDERR:\n${res.stderr}`].filter(Boolean).join("\n") || "(no output)";
}

// --- Settings Save Handlers ---
async function saveKey() {
  const k = document.getElementById("key").value.trim();
  if (!k) return;
  if (await post("/api/settings", { gemini_api_key: k })) { document.getElementById("key").value = ""; refresh(); }
}
async function saveProfile() {
  const ctx = document.getElementById("profile-input").value.trim();
  if (!ctx) return;
  if (await post("/api/profile", { context: ctx })) { closeSettings(); refresh(); }
}
async function saveGmailUI(clear) {
  const body = clear ? { clear: true } : {
    sender_email: document.getElementById("gmail-sender").value.trim(),
    client_id: document.getElementById("gmail-client-id").value.trim(),
    client_secret: document.getElementById("gmail-client-secret").value.trim(),
    refresh_token: document.getElementById("gmail-refresh-token").value.trim(),
  };
  if (await post("/api/settings/gmail", body)) {
    document.getElementById("gmail-client-secret").value = "";
    document.getElementById("gmail-refresh-token").value = "";
    refresh();
  }
}
async function saveScheduleUI(id, time_hhmm, enabled) {
  const body = { id };
  if (time_hhmm !== null) body.time_hhmm = time_hhmm;
  if (enabled !== null) body.enabled = enabled;
  if (await post("/api/schedules", body)) refresh();
}
async function saveNetworkUI(clear_pin) {
  const bind_mode = document.getElementById("net-bind-mode").value;
  const pin = document.getElementById("net-pin").value.trim();
  const res = await post("/api/settings/network", { bind_mode, pin: clear_pin ? "" : pin, clear_pin });
  if (res) {
    document.getElementById("net-pin").value = "";
    document.getElementById("net-note").textContent = res.note || "Saved.";
    refresh();
  }
}
async function importBackupUI(ev) {
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = "";
  if (!file) return;
  if (!confirm("Restore backup? This replaces current tasks/messages and matching workspace files.")) return;
  const statusEl = document.getElementById("backup-status");
  statusEl.textContent = "Restoring…";
  const r = await fetch("/api/backup/import", {
    method: "POST",
    headers: { "Content-Type": "application/zip" },
    body: await file.arrayBuffer(),
  });
  const data = await r.json().catch(() => ({}));
  statusEl.textContent = r.ok ? `Restored ${data.restored_files} workspace file(s).` : (data.error || "Restore failed.");
  if (r.ok) { refresh(); loadChatMessages(window.__activeChannel, true); }
}

document.getElementById("order").addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); sendOrder(); }
});
document.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); }
  else if (e.key === "Escape") { closeSettings(); closePalette(); }
});

// --- Rendering ---
function setBoardFilter(f) { window.__boardFilter = f; if (window.__rakibState) renderBoard(window.__rakibState); }
function selectTask(id) { window.__selectedTaskId = id; if (window.__rakibState) renderBoard(window.__rakibState); }

function renderTray(s) {
  const pendingActions = (s.approvals || []).filter(a => a.status === "pending");
  const tray = s.tasks.filter(t => t.status === "waiting" && t.output && t.output !== s.no_key_msg);
  const total = pendingActions.length + tray.length;
  document.getElementById("tray-count").textContent = String(total);
  document.getElementById("nav-tray-badge").textContent = String(total);

  const actionHtml = pendingActions.map(a => {
    const isEditing = window.__editingApprId === a.id;
    const bodyText = a.action_type === "send_email"
      ? (a.payload?.body || a.preview)
      : (a.payload?.content || a.preview);
    return `<div class="card appr-action-card">
      <div class="card-top">
        <span class="who">⚡ ${esc(a.action_type)} · ${esc(a.title)}</span>
        <span class="tid">#A${a.id}</span>
      </div>
      ${isEditing ? `
        ${a.action_type === "send_email" ? `
          <div class="form-grid" style="margin:6px 0">
            <input id="appr-to-${a.id}" value="${esc(a.payload?.to || "")}" placeholder="Recipient email">
            <input id="appr-subj-${a.id}" value="${esc(a.payload?.subject || "")}" placeholder="Subject">
          </div>` : ""}
        <textarea id="appr-edit-${a.id}" class="edit-area">${esc(bodyText)}</textarea>
      ` : `<div class="appr-preview">${esc(a.preview)}</div>`}
      <div class="row">
        ${isEditing
          ? `<button class="btn-primary" onclick="decideApproval(${a.id},'edit')">Save</button><button class="btn-ghost" onclick="cancelApprEdit()">Cancel</button>`
          : `<button class="btn-approve" onclick="decideApproval(${a.id},'approve')">Approve</button><button class="btn-reject" onclick="decideApproval(${a.id},'reject')">Reject</button><button class="btn-ghost" onclick="startApprEdit(${a.id})">Edit</button>`}
      </div>
    </div>`;
  }).join("");

  const taskHtml = tray.map(t => {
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
          : `<button class="btn-approve" onclick="decide(${t.id},true)">Approve</button><button class="btn-reject" onclick="decide(${t.id},false)">Reject</button><button class="btn-ghost" onclick="startEdit(${t.id})">Edit</button><button class="btn-ghost" onclick="followUp(${t.id})">Thread</button><button class="btn-ghost" onclick="copyTextSafe(OUTPUTS[${t.id}],this)">Copy</button>`}
      </div>
    </div>`;
  }).join("");

  const html = (actionHtml + taskHtml) || '<div class="empty-state">No drafts or external actions awaiting approval.</div>';
  document.getElementById("tray").innerHTML = html;
  const fullEl = document.getElementById("tray-full");
  if (fullEl) fullEl.innerHTML = html;
}

function renderJobs(s) {
  const jobs = s.jobs || [];
  document.getElementById("nav-jobs-badge").textContent = String(jobs.length);
  const tbody = document.getElementById("jobs-tbody");
  if (tbody) {
    tbody.innerHTML = jobs.length ? jobs.map(j => `
      <tr>
        <td><strong>${esc(j.title)}</strong></td>
        <td>${esc(j.company)}</td>
        <td class="small">${esc(j.location || "Remote")}</td>
        <td><span class="st-tag">${esc(j.source)}</span></td>
        <td><span class="st-tag ${j.status === "applied" ? "done" : j.status === "drafted" ? "waiting" : ""}">${esc(j.status)}</span></td>
        <td><div style="display:flex;gap:6px;flex-wrap:wrap">
          <a class="btn-ghost" style="text-decoration:none" href="${esc(j.url)}" target="_blank" rel="noopener noreferrer">Open</a>
          <button type="button" class="btn-primary" style="padding:4px 9px;font-size:11.5px" onclick='draftJobMail(${j.id}, ${JSON.stringify(j.title)}, ${JSON.stringify(j.company)}, ${JSON.stringify(j.url)})'>Draft Mail</button>
          <button type="button" class="btn-ghost" onclick="setJobStatus(${j.id}, 'applied')">Applied</button>
          <button type="button" class="btn-ghost" onclick="setJobStatus(${j.id}, 'dismissed')">Dismiss</button>
        </div></td>
      </tr>
    `).join("") : '<tr><td colspan="6"><div class="empty-state" style="border:0">No live jobs fetched yet.</div></td></tr>';
  }
  const at = document.getElementById("applied-tbody");
  if (at) {
    const rows = s.applied_jobs || [];
    at.innerHTML = rows.length ? rows.map(r => `
      <tr>
        <td><strong>${esc(r.company)}</strong></td>
        <td>${esc(r.role)}</td>
        <td class="small">${esc(r.applied_date)}</td>
        <td><span class="st-tag done">${esc(r.status)}</span></td>
        <td><button type="button" class="icon-btn" onclick="deleteAppliedUI(${r.id})" title="Delete">✕</button></td>
      </tr>
    `).join("") : '<tr><td colspan="5" class="small" style="padding:10px;text-align:center">No applied roles recorded yet.</td></tr>';
  }
  const dl = document.getElementById("deadlines-list");
  if (dl) {
    const rows = s.deadlines || [];
    dl.innerHTML = rows.length ? rows.map(d => `
      <div class="deadline-row">
        <span><strong>${esc(d.title)}</strong> · <span class="tid">${esc(d.due_date)}</span></span>
        <button type="button" class="icon-btn" onclick="deleteDeadlineUI(${d.id})" title="Delete">✕</button>
      </div>
    `).join("") : '<div class="small">No deadlines added.</div>';
  }
}

function renderBoard(s) {
  const counts = { todo: 0, working: 0, waiting: 0, done: 0, error: 0, rejected: 0 };
  for (const t of s.tasks) counts[t.status] = (counts[t.status] || 0) + 1;
  document.getElementById("status-strip").innerHTML = [["todo","To Do"],["working","Working"],["waiting","Waiting Approval"],["done","Done"]].map(([st, label]) =>
    `<button type="button" class="st-pill ${window.__boardFilter === st ? "active" : ""}" onclick="setBoardFilter('${window.__boardFilter === st ? "all" : st}')">
      <span>${label}</span><span class="count-pill">${counts[st]}</span>
    </button>`
  ).join("");
  const otherCount = counts.error + counts.rejected;
  const otherBtn = document.getElementById("filter-other-btn");
  if (otherBtn) { otherBtn.style.display = otherCount ? "inline-flex" : "none"; otherBtn.textContent = `Errors / Rejected (${otherCount})`; }

  const filtered = s.tasks.filter(t => window.__boardFilter === "all" ? true : window.__boardFilter === "other" ? (t.status === "error" || t.status === "rejected") : t.status === window.__boardFilter);
  const boardEl = document.getElementById("board");
  if (!filtered.length) { boardEl.innerHTML = '<div class="empty-state" style="grid-column:1/-1">No tasks in this view.</div>'; return; }

  let selected = filtered.find(t => t.id === window.__selectedTaskId) || filtered[0];
  window.__selectedTaskId = selected.id;
  OUTPUTS[selected.id] = selected.output || "";

  const listHtml = `<div class="task-list">${filtered.map(t => {
    OUTPUTS[t.id] = t.output || "";
    return `<button type="button" class="task-row ${t.id === selected.id ? "selected" : ""}" onclick="selectTask(${t.id})">
      <div class="task-row-top"><span class="who">${AGENT_NAMES[t.agent] || t.agent}</span><span class="st-tag ${t.status}">${esc(t.status)}</span></div>
      <div class="task-row-title">${esc(t.text)}</div>
      <div class="task-row-top"><span class="tid">#${t.id}</span><span class="tid">${esc(fmtTime(t.updated || t.created))}</span></div>
    </button>`;
  }).join("")}</div>`;

  const canCopy = selected.output && selected.output !== s.no_key_msg;
  const canApprove = selected.status === "waiting" && canCopy;
  const actionBtns = [`<button class="btn-primary" style="padding:4px 10px;font-size:11.5px" onclick="openChatChannel('task:${selected.id}')">Open Thread</button>`];
  if (canApprove) {
    actionBtns.push(`<button class="btn-approve" onclick="decide(${selected.id},true)">Approve</button>`);
    actionBtns.push(`<button class="btn-reject" onclick="decide(${selected.id},false)">Reject</button>`);
  }
  if (canCopy) actionBtns.push(`<button class="btn-ghost" onclick="copyTextSafe(OUTPUTS[${selected.id}],this)">Copy</button>`);
  if (selected.status === "done" && canCopy) {
    actionBtns.push(`<button class="btn-ghost" onclick="downloadDeliverable(${selected.id}, '${selected.agent}')">Download</button>`);
    if (selected.agent === "job_hunter" || /subject:/i.test(selected.output || "")) {
      actionBtns.push(`<button class="btn-ghost" onclick="openMailto(${selected.id})">Open Mail</button>`);
    }
  }
  if (selected.status === "error" || selected.status === "rejected") actionBtns.push(`<button class="btn-ghost" onclick="retryTask(${selected.id})">Retry</button>`);

  boardEl.innerHTML = listHtml + `<div class="task-detail">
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
}

function renderMeeting(m) {
  const panel = document.getElementById("meeting-panel");
  if (!panel) return;
  const active = !!(m && (m.status === "gathering" || m.status === "discussing" || m.status === "concluded"));
  panel.classList.toggle("open", active);
  if (!active) return;
  const badge = document.getElementById("meeting-badge");
  if (m.status === "gathering") { badge.textContent = "Walking to table…"; badge.className = "st-tag waiting"; }
  else if (m.status === "discussing") { badge.textContent = `Speaking: ${AGENT_NAMES[m.active_speaker] || "Team"}`; badge.className = "st-tag working"; }
  else { badge.textContent = "Concluded"; badge.className = "st-tag done"; }
  document.getElementById("meeting-topic").textContent = `Topic: ${m.topic}`;
  const listEl = document.getElementById("meeting-transcript");
  const turns = m.transcript || [];
  listEl.innerHTML = turns.length ? turns.map((t, i) =>
    `<div class="meeting-msg ${i === turns.length - 1 && m.status === "discussing" ? "active-speaker" : ""}">
      <div class="meeting-msg-head"><span class="who">${esc(t.name)}</span><span class="tid">${esc(fmtTime(t.created))}</span></div>
      <div class="meeting-msg-text">${renderRichText(t.text)}</div>
    </div>`
  ).join("") : '<div class="empty-state" style="padding:14px">Team is walking to the Meeting Room…</div>';
  listEl.scrollTop = listEl.scrollHeight;
}

async function refresh() {
  try {
    const res = await apiFetch("/api/state");
    if (!res.ok) {
      if (res.status !== 401) showErr("Could not reach server");
      return;
    }
    const s = res.data;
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
    document.getElementById("top-agents-pill").textContent = workingCount ? `${workingCount} agent(s) working` : "4 agents ready";
    document.getElementById("nav-agents-badge").textContent = workingCount ? `${workingCount} active` : "4";
    document.getElementById("nav-ws-badge").textContent = String((s.workspace_files || []).length);

    let needAlert = false;
    for (const a of s.agents) {
      const prev = prevStatuses[a.id];
      if (prev && prev !== a.status) {
        if (a.status === "working" && window.spawnOfficeBeam) window.spawnOfficeBeam("boss", a.id, 0x16a34a);
        if (a.status === "waiting-approval") {
          if (window.spawnOfficeBeam) window.spawnOfficeBeam(a.id, "boss", 0xd97706);
          needAlert = true;
        }
      }
      prevStatuses[a.id] = a.status;
    }
    if ((s.pending_approvals || 0) > prevPendingAppr) needAlert = true;
    prevPendingAppr = s.pending_approvals || 0;
    if (needAlert) notifyBoss("RakibHQ Approval Needed", "An agent draft or external action is waiting for your approval.");

    renderHudRoster(s.agents);
    renderChatChannels();
    // Auto-refresh active open chat when scheduler/background posts new messages
    const chatOpen = !document.querySelector(".app")?.classList.contains("chat-collapsed");
    if (chatOpen && !document.hidden && !window.__chatSending && (s.unread?.[window.__activeChannel] || 0) > 0) {
      loadChatMessages(window.__activeChannel, true);
    }
    renderMeeting(s.meeting);
    renderTray(s);
    renderJobs(s);
    renderSettingsDynamic(s);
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

(async function boot() {
  const auth = await fetch("/api/auth/status").then(r => r.json()).catch(() => ({}));
  if (auth.pin_required && !auth.authorized) {
    showPinOverlay(true);
    return;
  }
  await refresh();
  await loadChatMessages(window.__activeChannel, false);
  setInterval(refresh, 2500);
})();
