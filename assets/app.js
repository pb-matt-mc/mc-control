/* Public dashboard logic */

let logOpen = false;
let _logSkip = 0;
let timerRemaining = null; // local countdown value in seconds
let timerPhase = null;     // "join" (waiting for a first player) | "empty" (last player left) | "playing"

function fmt_uptime(secs) {
  if (secs == null) return "—";
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

// ── Status ────────────────────────────────────────────────────────────────────

async function fetchStatus() {
  try {
    const r = await fetch(`${API_BASE}/api/status`);
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    updateStatus(d);
  } catch (e) {
    setStatusUnknown();
  }
}

function updateStatus(d) {
  const dot = document.getElementById("status-dot");
  const label = document.getElementById("status-label");
  const meta = document.getElementById("status-meta");
  const uptime = document.getElementById("val-uptime");
  const players = document.getElementById("val-players");
  const playerList = document.getElementById("player-list");
  const version = document.getElementById("val-version");
  const playit = document.getElementById("val-playit");
  const startBtn = document.getElementById("btn-public-start");

  const state = !d.running ? "off" : d.port_listening ? "on" : "starting";
  dot.className = "status-dot " + state;
  document.querySelector(".status-card")?.classList.remove("is-on", "is-starting", "is-off");
  document.querySelector(".status-card")?.classList.add("is-" + state);

  // Header status pill: a dot plus words, so status never relies on colour
  // alone. (The header mark is the drop's art now, not a status light.)
  setHeaderStatus(state, state === "on" ? "Online" : state === "starting" ? "Starting…" : "Offline");
  label.textContent = state === "on" ? "ON" : state === "starting" ? "Starting…" : "OFF";
  meta.textContent = state === "on"
    ? `${d.players_online} online · up ${fmt_uptime(d.uptime_seconds)} · port open`
    : state === "starting"
    ? "Booting the world — hang tight"
    : "Tap to turn on — boots in ~30–60s";

  uptime.textContent = fmt_uptime(d.uptime_seconds);
  players.textContent = d.running ? `${d.players_online} / ${d.max_players}` : "—";
  version.textContent = d.version || "—";

  // Keep the Instructions tab's version mentions honest
  if (d.version) {
    const major = parseInt(d.version, 10);
    const java = major >= 26 ? "25" : "21";
    document.querySelectorAll(".mc-version").forEach(el => { el.textContent = d.version; });
    document.querySelectorAll(".java-version").forEach(el => { el.textContent = java; });
  }
  if (d.loader_version) {
    document.querySelectorAll(".loader-version").forEach(el => { el.textContent = d.loader_version; });
  }
  playit.textContent = d.playit_ok ? "✓ Online" : "✗ Offline";
  playit.style.color = d.playit_ok ? "var(--green)" : "var(--red)";

  if (playerList) {
    playerList.innerHTML = "";
    delete playerList.dataset.empty;
    const names = d.names && d.names.length > 0 ? d.names : [];
    if (names.length > 0) {
      names.forEach(name => {
        const tag = document.createElement("span");
        tag.className = "player-tag";
        tag.innerHTML =
          `<img src="https://mc-heads.net/avatar/${encodeURIComponent(name)}/20" ` +
          `alt="" width="20" height="20" style="border-radius:2px;vertical-align:middle;margin-right:5px" ` +
          `onerror="this.style.display='none'">` +
          escHtml(name);
        playerList.appendChild(tag);
      });
    } else if (d.running) {
      playerList.innerHTML = (window.themeEmptySprite ? themeEmptySprite() : "") + "<span style='color:var(--muted)'>No players online</span>";
      playerList.dataset.empty = "1";   // theme.js adds the sprite if it loads later
    }
  }

  // Turn On / Turn Off buttons + lock message
  const lockMsg = document.getElementById("lock-msg");
  const stopBtn = document.getElementById("btn-public-stop");
  if (startBtn) {
    const locked = !!d.locked;
    startBtn.disabled = d.running || locked;
    startBtn.style.display = locked ? "none" : "";
    if (lockMsg) lockMsg.style.display = locked ? "" : "none";
    startBtn.title = d.running ? "Server is already running" : "";
  }
  if (stopBtn) {
    const canStop = d.running && !d.locked && d.players_online === 0;
    stopBtn.disabled = !canStop;
    stopBtn.style.display = d.running ? "" : "none";
    stopBtn.title = d.players_online > 0 ? `${d.players_online} player(s) still online` : "";
  }

  // Update browser tab title + favicon
  if (state === "on") {
    document.title = `MC Server — ${d.players_online}/${d.max_players} online`;
    document.getElementById("favicon")?.setAttribute("href", "favicon_on.png");
  } else if (state === "starting") {
    document.title = "MC Server — Starting…";
    document.getElementById("favicon")?.setAttribute("href", "favicon_on.png");
  } else {
    document.title = "MC Server — Offline";
    document.getElementById("favicon")?.setAttribute("href", "favicon_off.png");
  }
}

function setHeaderStatus(state, text) {
  const pill = document.getElementById("header-status");
  if (!pill) return;
  pill.className = "status-pill " + state;
  pill.querySelector(".status-dot").className = "status-dot " + state;
  pill.querySelector(".status-pill-label").textContent = text;
}

function setStatusUnknown() {
  setHeaderStatus("unknown", "Unknown");
  const dot = document.getElementById("status-dot");
  const label = document.getElementById("status-label");
  const meta = document.getElementById("status-meta");
  dot.className = "status-dot unknown";
  document.querySelector(".status-card")?.classList.remove("is-on", "is-starting", "is-off");
  label.textContent = "Status unknown";
  meta.textContent = "Could not reach API";
}

// ── Timer ─────────────────────────────────────────────────────────────────────

async function fetchTimer() {
  try {
    const r = await fetch(`${API_BASE}/api/timer`);
    if (!r.ok) return;
    const d = await r.json();
    timerRemaining = d.active ? d.remaining_seconds : null;
    timerPhase = d.phase || null;
    renderTimer();
  } catch (e) {
    // silent
  }
}

function renderTimer() {
  const display = document.getElementById("timer-display");
  const label = document.getElementById("timer-label");
  if (!display || !label) return;

  if (timerRemaining === null || timerRemaining <= 0) {
    display.style.display = "none";
    return;
  }
  display.style.display = "";
  const left = fmt_uptime(timerRemaining);
  label.textContent = timerPhase === "join"  ? `Turns off in ${left} unless someone joins`
                    : timerPhase === "empty" ? `Nobody on: turns off in ${left}`
                    : `Auto-stops in ${left}`;
  display.classList.toggle("timer-warning", timerRemaining < 600 && timerRemaining >= 60);
  display.classList.toggle("timer-critical", timerRemaining < 60);
}

// Tick the local countdown every second between API polls
setInterval(() => {
  if (timerRemaining !== null && timerRemaining > 0) {
    timerRemaining--;
    renderTimer();
  }
}, 1000);

async function publicStart() {
  if (typeof checkPerm === "function" && !checkPerm("can_start")) return;
  const btn = document.getElementById("btn-public-start");
  const msg = document.getElementById("start-msg");
  btn.disabled = true;
  msg.textContent = "Starting…";
  try {
    const r = await fetch(`${API_BASE}/api/public/start`, { method: "POST" });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || r.status);
    timerRemaining = d.remaining_seconds;
    renderTimer();
    msg.textContent = "Server started!";
    setTimeout(() => { msg.textContent = ""; }, 4000);
  } catch (e) {
    msg.textContent = e.message;
    btn.disabled = false;
  }
}

async function publicStop() {
  if (typeof checkPerm === "function" && !checkPerm("can_stop")) return;
  const btn = document.getElementById("btn-public-stop");
  const msg = document.getElementById("start-msg");
  btn.disabled = true;
  msg.textContent = "Stopping…";
  try {
    const r = await fetch(`${API_BASE}/api/public/stop`, { method: "POST" });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || r.status);
    msg.textContent = "Server stopped.";
    setTimeout(() => { msg.textContent = ""; }, 4000);
    fetchStatus();
    fetchTimer();
  } catch (e) {
    msg.textContent = e.message;
    btn.disabled = false;
  }
}

async function extendTimer() {
  const btn = document.getElementById("btn-extend");
  const msg = document.getElementById("start-msg");
  btn.disabled = true;
  try {
    const r = await fetch(`${API_BASE}/api/timer/extend`, { method: "POST" });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || r.status);
    timerRemaining = d.remaining_seconds;
    renderTimer();
  } catch (e) {
    if (msg) { msg.textContent = "Extend failed: " + e.message; setTimeout(() => { msg.textContent = ""; }, 4000); }
  } finally {
    btn.disabled = false;
  }
}

// ── Log ───────────────────────────────────────────────────────────────────────

function _buildLogLine(l) {
  const cls = l.kind || "system";
  const date = l.date ? `${l.date} ` : "";
  const ts = l.ts ? `[${date}${l.ts}] ` : (l.date ? `[${l.date}] ` : "");
  return `<div class="log-line ${cls}">${ts}${escHtml(l.text)}</div>`;
}

async function fetchLog() {
  _logSkip = 0;
  const panel = document.getElementById("log-panel");
  const olderWrap = document.getElementById("log-older-wrap");
  if (!panel) return;
  try {
    const r = await fetch(`${API_BASE}/api/log/history?lines=100`);
    if (!r.ok) throw new Error(r.status);
    const lines = await r.json();
    panel.innerHTML = lines.map(_buildLogLine).join("");
    _logSkip = lines.length;
    if (olderWrap) olderWrap.style.display = lines.length === 100 ? "" : "none";
    panel.scrollTop = panel.scrollHeight;
  } catch (e) {
    panel.innerHTML = `<div class="log-line error">Could not load log: ${escHtml(e.message)}</div>`;
  }
}

async function loadOlderLog() {
  const panel = document.getElementById("log-panel");
  const olderWrap = document.getElementById("log-older-wrap");
  if (!panel) return;
  try {
    const r = await fetch(`${API_BASE}/api/log/history?skip=${_logSkip}&lines=100`);
    if (!r.ok) throw new Error(r.status);
    const lines = await r.json();
    if (!lines.length) { if (olderWrap) olderWrap.style.display = "none"; return; }
    const savedScroll = panel.scrollHeight - panel.scrollTop;
    panel.insertAdjacentHTML("afterbegin", lines.map(_buildLogLine).join(""));
    panel.scrollTop = panel.scrollHeight - savedScroll;
    _logSkip += lines.length;
    if (olderWrap) olderWrap.style.display = lines.length === 100 ? "" : "none";
  } catch (e) {}
}

function toggleLog() {
  const panel = document.getElementById("log-panel");
  const btn = document.getElementById("log-toggle-btn");
  if (!panel) return;
  logOpen = !logOpen;
  panel.classList.toggle("open", logOpen);
  btn.textContent = logOpen ? "▾ Hide log" : "▸ View log";
  if (logOpen) fetchLog();
}

// ── Settings tab ──────────────────────────────────────────────────────────────



// ── Player stats ──────────────────────────────────────────────────────────────

function fmt_playtime(secs) {
  if (!secs) return "0m";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h >= 100) return `${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function fmt_lastseen(epoch, online) {
  if (online) return `<span style="color:var(--green)">online now</span>`;
  if (!epoch) return "—";
  const d = Math.floor((Date.now() / 1000 - epoch) / 86400);
  if (d < 1) return "today";
  if (d === 1) return "yesterday";
  return `${d}d ago`;
}

function _statsTable(players) {
  const th = `style="text-align:left;font-family:var(--font-mono);font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:0.06em"`;
  // class names drive the stacked phone layout (style.css .stats-table)
  return `<table class="stats-table" style="width:100%"><thead>
    <tr><th ${th}>Player</th><th ${th}>Playtime</th><th ${th}>Joins</th><th ${th}>Last seen</th></tr>
    </thead><tbody>` +
    players.map(p => `<tr>
      <td class="st-name"><img src="https://mc-heads.net/avatar/${encodeURIComponent(p.name)}/22" alt="" width="22" height="22"
           style="border-radius:var(--radius-pixel);image-rendering:pixelated;vertical-align:middle;margin-right:8px" onerror="this.style.display='none'">${escHtml(p.name)}</td>
      <td class="st-time" style="font-family:var(--font-mono)">${fmt_playtime(p.playtime_seconds)}</td>
      <td class="st-joins" style="font-family:var(--font-mono)">${p.joins}</td>
      <td class="st-seen">${fmt_lastseen(p.last_seen, p.online)}</td>
    </tr>`).join("") + "</tbody></table>";
}

let _statsShowArchive = false;

async function loadStats() {
  const el = document.getElementById("stats-list");
  if (!el) return;
  if (_statsShowArchive) return;  // don't clobber the archive view on the poll
  try {
    const r = await fetch(`${API_BASE}/api/stats?limit=10`);
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    const since = d.since
      ? `<div style="color:var(--muted);font-size:0.8rem;margin-top:10px">
           Counting since ${new Date(d.since * 1000).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })} (fresh world) ·
           <a href="javascript:void(0)" onclick="showStatsArchive()" style="color:var(--accent)">${escHtml(d.since_label || "previous")} stats</a>
         </div>` : "";
    el.innerHTML = (d.players.length
      ? _statsTable(d.players)
      : "<span style='color:var(--muted)'>No player activity on this world yet</span>") + since;
  } catch (e) {
    el.innerHTML = `<span style="color:var(--muted)">Stats unavailable</span>`;
  }
}

async function showStatsArchive() {
  const el = document.getElementById("stats-list");
  _statsShowArchive = true;
  el.innerHTML = `<span class="spinner"></span>`;
  try {
    const r = await fetch(`${API_BASE}/api/stats/archive`);
    if (!r.ok) throw new Error(r.status);
    const a = (await r.json())[0];
    if (!a) throw new Error("no archive");
    el.innerHTML =
      `<div style="color:var(--muted);font-size:0.8rem;margin-bottom:8px">Archived ${escHtml(a.label || "")} stats, frozen
         ${new Date(a.covers_until * 1000).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}</div>` +
      _statsTable(a.players.slice(0, 20).map(p => ({ ...p, online: false }))) +
      `<div style="margin-top:10px;font-size:0.8rem"><a href="javascript:void(0)" onclick="hideStatsArchive()" style="color:var(--accent)">← Back to this world</a></div>`;
  } catch (e) {
    el.innerHTML = `<span style="color:var(--muted)">Archive unavailable</span>`;
    _statsShowArchive = false;
  }
}

function hideStatsArchive() {
  _statsShowArchive = false;
  loadStats();
}

// ── Leaderboard (hero card) ───────────────────────────────────────────────────
// The admin's chosen metric, top three. Stats files flush every few minutes,
// so this polls slowly and says "as of" when. Any failure hides it: no
// empty frame.

function _lbAsOf(ts) {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  const sameDay = d.toDateString() === new Date().toDateString();
  return "as of " + (sameDay
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" }));
}

async function loadLeaderboard() {
  const box = document.getElementById("leaderboard");
  if (!box) return;
  const hide = () => { box.hidden = true; document.querySelector(".status-card")?.classList.remove("has-board"); };
  try {
    const r = await fetch(`${API_BASE}/api/leaderboard`);
    if (!r.ok) return hide();
    const d = await r.json();
    if (!d.visible || !Array.isArray(d.rows) || !d.rows.length) return hide();
    document.getElementById("lb-label").textContent = d.metric.name;
    document.getElementById("lb-rows").innerHTML = d.rows.map((p, i) => `
      <li class="lb-row">
        <span class="lb-rank">${i + 1}</span>
        <img class="lb-head" src="https://mc-heads.net/avatar/${encodeURIComponent(p.name)}/22" alt="" width="20" height="20"
             onerror="this.style.visibility='hidden'">
        <span class="lb-name" title="${escHtml(p.name)}">${escHtml(p.name)}</span>
        <span class="lb-val" title="${escHtml(p.display)}"><span class="lb-full">${escHtml(p.display)}</span><span class="lb-short">${escHtml(p.short)}</span></span>
      </li>`).join("");
    // Phones: heads only; tapping one shows that player's rank, name and value
    const heads = document.getElementById("lb-heads");
    const detail = document.getElementById("lb-detail");
    const prevName = heads.querySelector(".lb-headbtn.on")?.dataset.name;
    const ord = ["1st", "2nd", "3rd"];
    heads.innerHTML = d.rows.map((p, i) => `
      <button type="button" class="lb-headbtn" data-i="${i}" data-name="${escHtml(p.name)}" aria-controls="lb-detail" aria-expanded="false"
              aria-label="${ord[i]}: ${escHtml(p.name)}, ${escHtml(p.display)}">
        <img src="https://mc-heads.net/avatar/${encodeURIComponent(p.name)}/32" alt="" width="28" height="28"
             onerror="this.style.visibility='hidden'"><span class="lb-headrank" aria-hidden="true">${i + 1}</span>
      </button>`).join("");
    const pick = i => {
      heads.querySelectorAll(".lb-headbtn").forEach(b => {
        const on = +b.dataset.i === i;
        b.classList.toggle("on", on);
        b.setAttribute("aria-expanded", on ? "true" : "false");
      });
      if (i == null) { detail.hidden = true; detail.textContent = ""; return; }
      const p = d.rows[i];
      detail.innerHTML = `<span class="lb-detail-rank">${ord[i]}</span> <strong>${escHtml(p.name)}</strong> <span class="lb-detail-val">${escHtml(p.display)}</span>`;
      detail.hidden = false;
    };
    heads.querySelectorAll(".lb-headbtn").forEach(b => b.addEventListener("click", e => {
      e.stopPropagation();
      pick(b.classList.contains("on") ? null : +b.dataset.i);
    }));
    // the minute refresh keeps a tapped player's detail open (if they're still on the board)
    const keep = d.rows.findIndex(p => p.name === prevName);
    pick(keep >= 0 ? keep : null);
    document.getElementById("lb-asof").textContent = _lbAsOf(d.as_of);
    box.hidden = false;
    document.querySelector(".status-card")?.classList.add("has-board");
  } catch (e) {
    hide();
  }
}

// Tapping anywhere else closes the leaderboard's player detail
document.addEventListener("click", e => {
  if (e.target.closest && e.target.closest("#lb-heads")) return;
  const open = document.querySelector("#lb-heads .lb-headbtn.on");
  if (open) open.click();
});

// ── Client-mod update detection ───────────────────────────────────────────────

let _modsSig = null;

async function checkModUpdates() {
  try {
    const r = await fetch(`${API_BASE}/api/mods/client`);
    if (!r.ok) return;
    const mods = await r.json();
    _modsSig = mods.map(m => m.sha256).sort().join("|");
    const prev = localStorage.getItem("mc_mods_sig");
    if (prev === null) { localStorage.setItem("mc_mods_sig", _modsSig); return; }
    if (prev !== _modsSig) {
      const banner = document.getElementById("mods-updated-banner");
      if (banner) banner.style.display = "";
      if (typeof showToast === "function")
        showToast("Client mods changed — re-download from the Mods tab", "ok");
    }
  } catch (e) { /* non-critical */ }
}

function ackModUpdates() {
  if (_modsSig) localStorage.setItem("mc_mods_sig", _modsSig);
  const banner = document.getElementById("mods-updated-banner");
  if (banner) banner.style.display = "none";
}

// ── Connection mode indicator ─────────────────────────────────────────────────

function _setConnMode(live) {
  const el = document.getElementById("conn-mode");
  if (!el) return;
  el.textContent = live ? "● live" : "○ polling";
  el.style.color = live ? "var(--green)" : "var(--muted)";
  el.title = live ? "Push updates connected" : "Falling back to periodic refresh";
}

// ── SSE push ──────────────────────────────────────────────────────────────────

let _statusPollTimer = null;

function _setStatusPollInterval(ms) {
  clearInterval(_statusPollTimer);
  _statusPollTimer = setInterval(() => { fetchStatus(); fetchTimer(); }, ms);
}

function _startDashboardSSE() {
  if (!window.EventSource) return; // not supported — polling only
  const es = new EventSource(`${API_BASE}/api/events?channels=status,timer`);
  es.addEventListener("status", () => {
    fetchStatus();
  });
  es.addEventListener("timer", e => {
    try {
      const d = JSON.parse(e.data);
      timerRemaining = d.active ? d.remaining_seconds : null;
      timerPhase = d.phase || null;
      renderTimer();
    } catch (err) { /* ignore bad JSON */ }
  });
  let wasConnected = false;
  let warnedDrop = false;
  es.onopen = () => {
    // SSE live — slow the polling fallback way down
    _setStatusPollInterval(30000);
    _setConnMode(true);
    if (wasConnected && warnedDrop && typeof showToast === "function") {
      showToast("Live updates restored", "ok");
      warnedDrop = false;
    }
    wasConnected = true;
  };
  es.onerror = () => {
    // SSE lost — fall back to fast polling; browser auto-retries the stream
    _setStatusPollInterval(5000);
    _setConnMode(false);
    // Only warn after a previously-working stream drops (not on first
    // connect attempts) and only once per outage
    if (wasConnected && !warnedDrop && typeof showToast === "function") {
      showToast("Live updates lost — using polling", "err");
      warnedDrop = true;
    }
  };
}

// ── Boot ──────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
  fetchStatus();
  fetchTimer();
  loadStats();
  loadLeaderboard();
  checkModUpdates();
  setInterval(loadStats, 120000); // playtime moves slowly — 2 min is plenty
  setInterval(loadLeaderboard, 60000); // the server recomputes it once a minute
  _setStatusPollInterval(5000);
  _setConnMode(false);
  _startDashboardSSE();

  document.getElementById("log-toggle-btn")?.addEventListener("click", toggleLog);
  document.getElementById("btn-log-older")?.addEventListener("click", loadOlderLog);
  document.getElementById("btn-public-start")?.addEventListener("click", publicStart);
  document.getElementById("btn-public-stop")?.addEventListener("click", publicStop);
  document.getElementById("btn-extend")?.addEventListener("click", extendTimer);
});

// Called by index.html tab switcher when settings tab activates
function onSettingsTabOpen() {
  if (typeof updateSettingsAccount === "function") updateSettingsAccount();
}


// ── Mod checker ───────────────────────────────────────────────────────────────

let _modCheckerFiles = [];
let _modCheckerServerData = null;
let _modCheckerInited = false;
let _modCheckerRunning = false;

function initModChecker(serverData) {
  if (serverData) _modCheckerServerData = serverData;
  if (_modCheckerInited) return;
  _modCheckerInited = true;

  if (!window.isSecureContext) {
    const dz = document.getElementById("mod-checker-dropzone");
    if (dz) dz.innerHTML = `<span style="color:var(--muted);font-size:0.85rem">Mod checker requires HTTPS — not available on this connection.</span>`;
    return;
  }

  const folderInput = document.getElementById("mod-checker-folder-input");
  const filesInput  = document.getElementById("mod-checker-files-input");
  const dropzone    = document.getElementById("mod-checker-dropzone");
  const recheckBtn  = document.getElementById("mod-checker-recheck-btn");
  const clearBtn    = document.getElementById("mod-checker-clear-btn");
  const incRec      = document.getElementById("mod-checker-include-rec");

  folderInput?.addEventListener("change", e => onModCheckerFilesSelected(e.target.files));
  filesInput?.addEventListener("change",  e => onModCheckerFilesSelected(e.target.files));
  recheckBtn?.addEventListener("click", runModCheck);
  clearBtn?.addEventListener("click", clearModChecker);
  incRec?.addEventListener("change", runModCheck);

  if (dropzone) {
    dropzone.addEventListener("dragover",  e => { e.preventDefault(); dropzone.classList.add("dragover"); });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", e => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      onModCheckerFilesSelected(e.dataTransfer.files);
    });
  }
}

function onModCheckerFilesSelected(fileList) {
  _modCheckerFiles = Array.from(fileList).filter(f => f.name.toLowerCase().endsWith(".jar"));
  const opts = document.getElementById("mod-checker-options");
  if (opts) opts.style.display = _modCheckerFiles.length ? "flex" : "none";
  if (_modCheckerFiles.length) runModCheck();
}

async function _computeSha256(file) {
  const buf = await file.arrayBuffer();
  const hashBuf = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function runModCheck() {
  if (_modCheckerRunning || !_modCheckerFiles.length) return;
  _modCheckerRunning = true;

  const statusEl  = document.getElementById("mod-checker-status");
  const resultsEl = document.getElementById("mod-checker-results");
  const incRec    = document.getElementById("mod-checker-include-rec");

  if (statusEl) {
    statusEl.style.display = "";
    statusEl.innerHTML = `<span class="spinner"></span> Hashing ${_modCheckerFiles.length} file${_modCheckerFiles.length !== 1 ? "s" : ""}…`;
  }
  if (resultsEl) resultsEl.innerHTML = "";

  try {
    const hashes = await Promise.all(_modCheckerFiles.map(async f => ({
      name: f.name.toLowerCase(),
      hash: await _computeSha256(f),
    })));
    const byName = new Map(hashes.map(h => [h.name, h.hash]));
    const byHash = new Map(hashes.map(h => [h.hash, h.name]));
    if (statusEl) statusEl.style.display = "none";
    renderModCheckerResults(byName, byHash, incRec?.checked || false);
  } catch (e) {
    if (statusEl) statusEl.innerHTML = `<span style="color:var(--red)">Error: ${escHtml(e.message)}</span>`;
  }
  _modCheckerRunning = false;
}

function renderModCheckerResults(byName, byHash, includeRec) {
  const el = document.getElementById("mod-checker-results");
  if (!el || !_modCheckerServerData) return;

  const { required, recommended } = _modCheckerServerData;
  const serverMods = includeRec ? [...required, ...recommended] : required;
  const knownHashes = new Set(serverMods.map(m => m.sha256));

  let okCount = 0, warnCount = 0, missingCount = 0, optCount = 0;

  function renderSection(mods, label, isRequired) {
    if (!mods.length) return "";
    const rows = mods.map(m => {
      const localHash = byName.get(m.filename.toLowerCase());
      let badge, cls, note;
      if (localHash === m.sha256) {
        badge = "✓"; cls = "mod-check-ok"; note = ""; okCount++;
      } else if (localHash !== undefined) {
        badge = "⚠"; cls = "mod-check-warn"; note = "wrong version"; warnCount++;
      } else if (!isRequired) {
        // Recommended mods improve the experience but aren't needed to join
        badge = "○"; cls = "mod-check-opt"; note = "optional — not installed"; optCount++;
      } else {
        badge = "✗"; cls = "mod-check-missing"; note = "missing"; missingCount++;
      }
      const dlUrl = cls !== "mod-check-ok"
        ? (isRequired ? `${API_BASE}/api/mods/required.zip` : `${API_BASE}/api/mods/client/${encodeURIComponent(m.filename)}`)
        : null;
      return `
        <div class="mod-entry" style="display:flex;align-items:center;gap:10px">
          <span class="mod-check-badge ${cls}" title="${note || "up to date"}">${badge}</span>
          <div style="flex:1">
            <div class="mod-header">
              <span class="mod-name">${escHtml(m.name || m.filename)}</span>
              ${m.version ? `<span class="mod-version">v${escHtml(m.version)}</span>` : ""}
            </div>
            ${note ? `<div style="font-size:0.75rem;color:${cls === "mod-check-warn" ? "var(--orange)" : cls === "mod-check-opt" ? "var(--muted)" : "var(--red)"}">${note}</div>` : ""}
          </div>
          ${dlUrl ? `<a href="${dlUrl}" class="btn btn-secondary" style="font-size:0.75rem;padding:3px 8px;flex-shrink:0" title="${isRequired ? "Download required zip" : "Download"}">⬇</a>` : ""}
        </div>`;
    }).join("");
    return `<div style="margin-bottom:${includeRec ? "16px" : "0"}">
      ${includeRec ? `<div style="font-size:0.75rem;text-transform:uppercase;letter-spacing:0.08em;color:var(--muted);margin-bottom:8px">${escHtml(label)}</div>` : ""}
      ${rows}
    </div>`;
  }

  const requiredHtml = renderSection(required, "Required", true);
  const recHtml = includeRec ? renderSection(recommended, "Recommended", false) : "";

  // Local jars not matching anything in the server list
  const unknowns = _modCheckerFiles.filter(f => {
    const hash = byName.get(f.name.toLowerCase());
    return hash && !knownHashes.has(hash);
  });
  const unknownHtml = unknowns.length ? `
    <details class="mod-check-unknowns" style="margin-top:12px">
      <summary>${unknowns.length} unknown file${unknowns.length !== 1 ? "s" : ""} (not in mod list)</summary>
      <div style="margin-top:6px">
        ${unknowns.map(f => `<div class="mod-entry" style="font-size:0.85rem;padding:6px 0">${escHtml(f.name)}</div>`).join("")}
      </div>
    </details>` : "";

  const total = required.length + (includeRec ? recommended.length : 0);
  const allOk = missingCount === 0 && warnCount === 0;
  const optNote = optCount > 0
    ? ` <span style="color:var(--muted)">· ${optCount} optional not installed</span>` : "";
  const summaryHtml = (allOk
    ? `<span style="color:var(--green)">All ${okCount} mod${okCount !== 1 ? "s" : ""} up to date ✓</span>`
    : `<span style="color:${missingCount > 0 ? "var(--red)" : "var(--orange)"}">${okCount}/${total} correct · ${missingCount} missing · ${warnCount} wrong version</span>`)
    + optNote;

  el.innerHTML = `<div class="mod-check-summary">${summaryHtml}</div>${requiredHtml}${recHtml}${unknownHtml}`;
}

function clearModChecker() {
  _modCheckerFiles = [];
  _modCheckerRunning = false;
  const opts    = document.getElementById("mod-checker-options");
  const status  = document.getElementById("mod-checker-status");
  const results = document.getElementById("mod-checker-results");
  const fi      = document.getElementById("mod-checker-folder-input");
  const fj      = document.getElementById("mod-checker-files-input");
  if (opts)    opts.style.display = "none";
  if (status)  { status.style.display = "none"; status.innerHTML = ""; }
  if (results) results.innerHTML = "";
  if (fi) fi.value = "";
  if (fj) fj.value = "";
}

// ── Footer easter egg: pixel-Matt's 7-frame walk cycle ───────────────────────
// CSS moves him across the footer; this just flips the sprite frames.
(function () {
  const matt = document.getElementById("walking-matt");
  if (!matt || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let frame = 1;
  setInterval(() => {
    if (document.hidden) return;
    frame = frame % 7 + 1;
    matt.src = `assets/fun/walk-${frame}.png`;
  }, 120);
})();

// ── Server tab: latest version banner (was in community.js) ──────────────────

async function loadVersionBanner() {
  const link = document.getElementById("version-banner");
  const img  = document.getElementById("version-banner-img");
  if (!link || !img) return;
  try {
    const r = await fetch(`${API_BASE}/api/community/version-banner`);
    if (!r.ok) return;
    const b = await r.json();
    if (!b) { link.hidden = true; return; }
    const src = `${API_BASE}/api/community/updates/image/${encodeURIComponent(b.image)}`;
    if (img.getAttribute("src") !== src) {
      img.onload  = () => { link.hidden = false; };
      img.onerror = () => { link.hidden = true; };
      img.src = src;
      img.alt = b.title;
    }
  } catch (e) { /* API unreachable: leave the tab as it was */ }
}

document.addEventListener("DOMContentLoaded", () => {
  loadVersionBanner();
  setInterval(loadVersionBanner, 5 * 60 * 1000);
});

// Full-size view for clicked images (Steam Deck card previews)
function openImageLightbox(src) {
  let lb = document.getElementById("img-lightbox");
  if (!lb) {
    lb = document.createElement("div");
    lb.id = "img-lightbox";
    lb.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:2000;cursor:zoom-out";
    lb.addEventListener("click", () => lb.remove());
    document.body.appendChild(lb);
  }
  lb.innerHTML = `<img src="${escHtml(src)}" style="max-width:90vw;max-height:90vh;border-radius:8px;box-shadow:0 4px 40px #000">`;
  lb.style.display = "flex";
}

// ── Tab search (Mods, Instructions) ──────────────────────────────────────────
// Hides what doesn't match every typed word; Escape clears.

function _searchWords(input) {
  return (input?.value || "").toLowerCase().split(/\s+/).filter(Boolean);
}
function _matches(el, words) {
  const text = el.textContent.toLowerCase();
  return words.every(w => text.includes(w));
}
function _setCount(id, words, n, noun) {
  const el = document.getElementById(id);
  if (el) el.textContent = words.length ? (n ? `${n} ${noun}${n === 1 ? "" : "s"}` : "No matches") : "";
}

function applyModsSearch() {
  const words = _searchWords(document.getElementById("mods-search"));
  let shown = 0;
  document.querySelectorAll("#required-mods-list .mod-entry, #recommended-mods-list .mod-entry").forEach(e => {
    const ok = _matches(e, words);
    e.style.display = ok ? "" : "none";
    if (ok) shown++;
  });
  // Hide a whole list card when none of its mods match
  ["required-mods-list", "recommended-mods-list"].forEach(id => {
    const list = document.getElementById(id);
    const card = list?.closest(".card");
    if (!card) return;
    const any = [...list.querySelectorAll(".mod-entry")].some(e => e.style.display !== "none");
    card.style.display = !words.length || any ? "" : "none";
  });
  _setCount("mods-search-count", words, shown, "mod");
}

function applyInstructionsSearch() {
  const words = _searchWords(document.getElementById("instr-search"));
  const cards = document.querySelectorAll("#tab-instructions > .card");
  let shown = 0;
  cards.forEach(card => {
    const items = card.querySelectorAll("details");
    let ok;
    if (words.length && items.length && !_matches(card.querySelector("h3") || card, words)) {
      // Card with collapsible items (Troubleshooting): show only matching ones, opened
      let any = false;
      items.forEach(d => {
        const m = _matches(d, words);
        d.style.display = m ? "" : "none";
        if (m) { d.open = true; any = true; }
      });
      ok = any || _matches(card, words);
    } else {
      items.forEach(d => { d.style.display = ""; if (!words.length) d.open = false; });
      ok = _matches(card, words);
    }
    card.style.display = ok ? "" : "none";
    if (ok) shown++;
  });
  _setCount("instr-search-count", words, shown, "section");
}

document.addEventListener("DOMContentLoaded", () => {
  [["mods-search", applyModsSearch], ["instr-search", applyInstructionsSearch]].forEach(([id, fn]) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("input", fn);
    el.addEventListener("keydown", e => { if (e.key === "Escape") { el.value = ""; fn(); } });
  });
});
