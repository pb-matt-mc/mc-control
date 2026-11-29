/* Admin panel logic */

let adminToken = null;
let chatAdminToken = null; // chat token of a user with admin role
let logOpen = false;
let activeTab = "control";

// ── Auth gate ────────────────────────────────────────────────────────────────

function getToken() {
  return sessionStorage.getItem("mc_admin_token");
}

function setToken(t) {
  sessionStorage.setItem("mc_admin_token", t);
  adminToken = t;
}

function clearToken() {
  sessionStorage.removeItem("mc_admin_token");
  adminToken = null;
}

async function adminLogin(password) {
  // Exchanges the password for a session token — the password itself is
  // never stored or replayed after this call.
  const r = await fetch(`${API_BASE}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(_detailMsg(d.detail) || "Login failed");
  return d.token;
}

async function validateToken(token) {
  const r = await fetch(`${API_BASE}/api/admin/whitelist`, {
    headers: { "X-Admin-Token": token },
  });
  return r.ok || r.status === 404;
}

async function tryLoginWithChatToken(token) {
  const r = await fetch(`${API_BASE}/api/admin/whitelist`, {
    headers: { "Content-Type": "application/json", "X-Chat-Token": token },
  });
  return r.ok || r.status === 404;
}

document.getElementById("gate-submit").addEventListener("click", async () => {
  const pw = document.getElementById("gate-password").value;
  const errEl = document.getElementById("gate-error");
  errEl.style.display = "none";
  if (!pw) return;
  try {
    const token = await adminLogin(pw);
    setToken(token);
    showAdmin();
  } catch (e) {
    errEl.textContent = e.message === "Failed to fetch" ? "Could not reach API" : e.message;
    errEl.style.display = "";
  }
});

document.getElementById("gate-password").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("gate-submit").click();
});

document.getElementById("gate-chat-login")?.addEventListener("click", async () => {
  const token = sessionStorage.getItem("mc_chat_token");
  const errEl = document.getElementById("gate-error");
  if (!token) {
    errEl.textContent = "No chat session found — log in to chat on the dashboard first";
    errEl.style.display = "";
    return;
  }
  try {
    const ok = await tryLoginWithChatToken(token);
    if (ok) {
      chatAdminToken = token;
      showAdmin();
    } else {
      errEl.textContent = "Your chat account does not have admin role";
      errEl.style.display = "";
    }
  } catch (e) {
    errEl.textContent = "Could not reach API: " + e.message;
    errEl.style.display = "";
  }
});

document.getElementById("logout-btn").addEventListener("click", async () => {
  try { await apiFetch("/api/admin/logout", { method: "POST" }); } catch (e) {}
  clearToken();
  location.reload();
});

function showAdmin() {
  document.getElementById("password-gate").style.display = "none";
  document.getElementById("admin-content").style.display = "";
  initAdmin();
}

// ── API helpers ──────────────────────────────────────────────────────────────

async function apiFetch(path, opts = {}, token = null) {
  const t = token ?? adminToken;
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (opts.body instanceof FormData) delete headers["Content-Type"];
  if (t) headers["X-Admin-Token"] = t;
  if (chatAdminToken) headers["X-Chat-Token"] = chatAdminToken;
  return fetch(`${API_BASE}${path}`, { ...opts, headers });
}

async function apiJSON(path, opts = {}) {
  const r = await apiFetch(path, opts);
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    if (r.status === 401) {
      // Session died (TTL or mobile sessionStorage wipe) — silent failures
      // here look like broken buttons, so force a visible re-login
      clearToken();
      chatAdminToken = null;
      const gate = document.getElementById("password-gate");
      const err = document.getElementById("gate-error");
      if (gate) gate.style.display = "";
      if (err) { err.textContent = "Session expired — log in again"; err.style.display = ""; }
      adminToast("Session expired — log in again", "err");
    }
    throw new Error(body.detail || r.status);
  }
  return r.json();
}

function showAlert(elId, msg, type = "ok") {
  // All admin action feedback flows through the unified toast system
  // (bottom-center toast → floats into the info icon with history).
  // elId is kept so the ~40 call sites don't need to change.
  adminToast(msg, type);
}

// ── Tabs ─────────────────────────────────────────────────────────────────────

document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    activeTab = btn.dataset.tab;
    document.getElementById(`tab-${activeTab}`).classList.add("active");
    onTabActivate(activeTab);
  });
});

function onTabActivate(tab) {
  if (tab === "mods") {
    // Sequential, not concurrent: firing these together races Firefox's
    // Local Network Access permission check (private-network target) —
    // only one simultaneous request resolves, the other fails with a
    // bare CORS error. Serializing avoids the race.
    (async () => {
      await loadMods();
      await loadClientMods();
      await _resumeApplyIfRunning();
    })();
  }
  if (tab === "users") { loadWhitelist(); loadUsersTab(); loadAdminDmInbox(); }
  if (tab === "config") { loadVersions(); loadConfig(); }
  if (tab === "community") initCommunityAdmin();
}

// ── Init ─────────────────────────────────────────────────────────────────────

let _adminStatusPollTimer = null;
let _adminSSE = null;

function _setAdminStatusPollInterval(ms) {
  clearInterval(_adminStatusPollTimer);
  _adminStatusPollTimer = setInterval(pollStatus, ms);
}

function _startAdminSSE() {
  if (!window.EventSource) return;
  if (_adminSSE) { _adminSSE.close(); }
  _adminSSE = new EventSource(`${API_BASE}/api/events?channels=status`);
  _adminSSE.addEventListener("status", () => { pollStatus(); });
  _adminSSE.onopen = () => { _setAdminStatusPollInterval(30000); };
  _adminSSE.onerror = () => { _setAdminStatusPollInterval(5000); };
}

function initAdmin() {
  setupControlTab();
  setupModsTab();
  setupWhitelistTab();
  setupConfigTab();
  setupVersionsTab();
  pollStatus();
  _setAdminStatusPollInterval(5000);
  _startAdminSSE();
}

// ── Users tab ─────────────────────────────────────────────────────────────────

async function loadUsersTab() {
  const el = document.getElementById("users-list");
  if (!el) return;
  el.innerHTML = "<span class='spinner'></span>";
  try {
    const users = await apiJSON("/api/admin/users");
    if (!users.length) { el.innerHTML = "<span style='color:var(--muted)'>No registered users</span>"; return; }
    el.innerHTML = `<table style="width:100%">
      <thead><tr>
        <th>Username</th>
        <th>Display Name</th>
        <th>Role</th>
        <th>Permissions</th>
        <th>In-Game</th>
        <th></th>
      </tr></thead>
      <tbody>
        ${users.map(u => `<tr id="user-row-${escHtml(u.username.toLowerCase())}">
          <td style="font-weight:600">${escHtml(u.username)}</td>
          <td style="color:var(--muted);font-size:0.85rem">${escHtml(u.display_name || "")}</td>
          <td>
            <select class="user-role" data-user="${escHtml(u.username)}" style="width:80px">
              <option value="" ${!u.role ? "selected" : ""}>user</option>
              <option value="admin" ${u.role === "admin" ? "selected" : ""}>admin</option>
              <option value="temp"  ${u.role === "temp"  ? "selected" : ""}>temp</option>
            </select>
            ${u.role === "temp" ? (() => {
              if (u.temp_since) {
                const countdown = fmtCountdown(u.temp_since + 7 * 86400);
                const color = countdown === "expired" ? "var(--red)" : "var(--orange)";
                return `<span style="font-size:0.78rem;color:${color};display:block;margin-top:3px;font-variant-numeric:tabular-nums">` +
                       `⏱ ${countdown}</span>`;
              }
              return `<span style="font-size:0.78rem;color:var(--orange);display:block;margin-top:3px">⏱ &lt; 7d</span>`;
            })() : ""}
          </td>
          <td>
            <label style="font-size:0.78rem;gap:4px;display:flex;align-items:center;flex-wrap:wrap">
              ${["can_start","can_stop","can_chat"].map(p =>
                `<label style="display:flex;align-items:center;gap:3px;margin-right:6px">
                  <input type="checkbox" class="user-perm" data-user="${escHtml(u.username)}" data-perm="${p}"
                    ${(u.permissions || {})[p] !== false ? "checked" : ""}>
                  ${p.replace("can_","")}</label>`
              ).join("")}
            </label>
          </td>
          <td>
            <select class="user-ingame" data-user="${escHtml(u.username)}" style="width:90px">
              <option value="player" ${u.is_op ? "" : "selected"}>player</option>
              <option value="op" ${u.is_op ? "selected" : ""}>op${u.is_op ? " ✓" : ""}</option>
              <option value="spectator">spectator</option>
            </select>
          </td>
          <td>
            <div style="display:flex;gap:6px">
              <button class="btn btn-secondary" style="padding:3px 8px;font-size:0.8rem"
                onclick="saveUserRow('${escHtml(u.username)}')">Save</button>
              <button class="btn btn-danger" style="padding:3px 8px;font-size:0.8rem"
                onclick="deleteUser('${escHtml(u.username)}')">Delete</button>
            </div>
          </td>
        </tr>`).join("")}
      </tbody></table>`;
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${escHtml(e.message)}</span>`;
  }
}

async function deleteUser(username) {
  if (!confirm(`Delete account for ${username}? This cannot be undone.`)) return;
  try {
    await apiJSON(`/api/admin/users/${encodeURIComponent(username)}`, { method: "DELETE" });
    showAlert("users-alert", `${username} deleted`, "ok");
    loadUsersTab();
  } catch (e) {
    showAlert("users-alert", "Failed: " + e.message, "err");
  }
}

async function clearChat() {
  if (!confirm("Clear all chat messages? This cannot be undone.")) return;
  try {
    await apiJSON("/api/admin/chat", { method: "DELETE" });
    showAlert("users-alert", "Chat messages cleared", "ok");
  } catch (e) {
    showAlert("users-alert", "Failed: " + e.message, "err");
  }
}

async function saveUserRow(username) {
  const key = username.toLowerCase();
  const roleEl    = document.querySelector(`.user-role[data-user="${username}"]`);
  const ingameEl  = document.querySelector(`.user-ingame[data-user="${username}"]`);
  const permEls   = document.querySelectorAll(`.user-perm[data-user="${username}"]`);

  const role      = roleEl?.value || null;
  const ingame    = ingameEl?.value;
  const perms     = {};
  permEls.forEach(el => { perms[el.dataset.perm] = el.checked; });

  try {
    const d = await apiJSON(`/api/admin/users/${encodeURIComponent(username)}`, {
      method: "PATCH",
      body: JSON.stringify({ role, permissions: perms, ingame_role: ingame }),
    });
    showAlert("users-alert", `${username} updated${d.rcon ? " · RCON: " + d.rcon : ""}`, "ok");
  } catch (e) {
    showAlert("users-alert", "Failed: " + e.message, "err");
  }
}

async function pollStatus() {
  try {
    const d = await apiJSON("/api/status");
    document.getElementById("header-status").textContent =
      d.running ? `ON · ${d.players_online}/${d.max_players} players` : "OFF";
    updateLockBtn(!!d.locked);
  } catch (e) {
    document.getElementById("header-status").textContent = "API unreachable";
  }
}

function updateLockBtn(locked) {
  const btn = document.getElementById("btn-lock");
  if (!btn) return;
  btn.textContent = locked ? "🔓 Unlock Server" : "🔒 Lock Server";
  btn.className = locked ? "btn btn-danger" : "btn btn-secondary";
}

async function toggleLock() {
  const btn = document.getElementById("btn-lock");
  const locked = btn.textContent.startsWith("🔓");
  try {
    const d = await apiJSON("/api/admin/lock", { method: locked ? "DELETE" : "POST" });
    updateLockBtn(d.locked);
    showAlert("control-alert", d.locked ? "Server locked — public start disabled" : "Server unlocked", "ok");
  } catch (e) {
    showAlert("control-alert", "Lock toggle failed: " + e.message, "err");
  }
}

// ── Control tab ──────────────────────────────────────────────────────────────

function setupControlTab() {
  const spinner = document.getElementById("control-spinner");

  async function serverAction(path, label) {
    spinner.style.display = "";
    try {
      await apiJSON(path, { method: "POST" });
      showAlert("control-alert", `${label} sent`, "ok");
    } catch (e) {
      showAlert("control-alert", `${label} failed: ${e.message}`, "err");
    } finally {
      spinner.style.display = "none";
    }
  }

  document.getElementById("btn-start").addEventListener("click", () => serverAction("/api/admin/start", "Start"));
  document.getElementById("btn-lock").addEventListener("click", toggleLock);
  document.getElementById("btn-stop").addEventListener("click", () => {
    if (!confirm("Stop the server? Players will be disconnected.")) return;
    serverAction("/api/admin/stop", "Stop");
  });
  document.getElementById("btn-restart").addEventListener("click", () => {
    if (!confirm("Restart the server?")) return;
    serverAction("/api/admin/restart", "Restart");
  });

  document.getElementById("btn-say").addEventListener("click", async () => {
    const msg = document.getElementById("say-input").value.trim();
    if (!msg) return;
    try {
      await apiJSON("/api/admin/say", { method: "POST", body: JSON.stringify({ message: msg }) });
      document.getElementById("say-input").value = "";
      showAlert("control-alert", "Message sent", "ok");
    } catch (e) {
      showAlert("control-alert", "Say failed: " + e.message, "err");
    }
  });

  document.getElementById("btn-cmd").addEventListener("click", async () => {
    const cmd = document.getElementById("cmd-input").value.trim();
    if (!cmd) return;
    if (!confirm(`Run command: ${cmd}?`)) return;
    const out = document.getElementById("cmd-output");
    try {
      const d = await apiJSON("/api/admin/command", { method: "POST", body: JSON.stringify({ command: cmd }) });
      out.textContent = d.response || "(no output)";
      out.style.display = "";
    } catch (e) {
      out.textContent = "Error: " + e.message;
      out.style.display = "";
    }
  });

  document.getElementById("btn-backup-create")?.addEventListener("click", createBackup);
  document.getElementById("btn-nightly-save")?.addEventListener("click", saveBackupSettings);
  loadBackups();
  loadBackupSettings();

  document.getElementById("audit-card")?.addEventListener("toggle", e => {
    if (e.target.open) loadAuditLog();
  });
  document.getElementById("btn-audit-refresh")?.addEventListener("click", loadAuditLog);
  document.getElementById("audit-action-filter")?.addEventListener("change", loadAuditLog);

  const logToggle = document.getElementById("log-toggle-btn");
  if (logToggle) logToggle.addEventListener("click", toggleLog);

  document.getElementById("btn-clear-log")?.addEventListener("click", async () => {
    if (!confirm("Clear the in-memory log buffer?")) return;
    try {
      await apiJSON("/api/admin/log/clear", { method: "POST" });
      const panel = document.getElementById("log-panel");
      if (panel) panel.innerHTML = "";
      showAlert("control-alert", "Log cleared", "ok");
    } catch (e) {
      showAlert("control-alert", "Failed: " + e.message, "err");
    }
  });
}

// ── Audit log viewer ──────────────────────────────────────────────────────────

let _auditActionsSeen = new Set();

async function loadAuditLog() {
  const el = document.getElementById("audit-list");
  if (!el) return;
  const filter = document.getElementById("audit-action-filter")?.value || "";
  el.innerHTML = "<span class='spinner'></span>";
  try {
    const qs = filter ? `&action=${encodeURIComponent(filter)}` : "";
    const entries = await apiJSON(`/api/admin/audit?lines=300${qs}`);

    // Keep the dropdown populated with every action type we've seen
    entries.forEach(e => _auditActionsSeen.add(e.action));
    const sel = document.getElementById("audit-action-filter");
    if (sel) {
      const current = sel.value;
      sel.innerHTML = `<option value="">All actions</option>` +
        [..._auditActionsSeen].sort().map(a =>
          `<option value="${escHtml(a)}" ${a === current ? "selected" : ""}>${escHtml(a)}</option>`
        ).join("");
    }

    if (!entries.length) {
      el.innerHTML = "<span style='color:var(--muted)'>No audit entries</span>";
      return;
    }
    el.innerHTML = `<table style="width:100%"><thead><tr><th>Time</th><th>IP</th><th>Action</th><th>Detail</th></tr></thead><tbody>
      ${[...entries].reverse().map(e => `<tr>
        <td style="color:var(--muted);white-space:nowrap;font-family:monospace;font-size:0.75rem">${escHtml(e.ts.replace("T", " ").slice(0, 19))}</td>
        <td style="color:var(--muted);font-family:monospace;font-size:0.75rem">${escHtml(e.ip)}</td>
        <td style="font-weight:600">${escHtml(e.action)}</td>
        <td style="color:var(--muted);word-break:break-word">${escHtml(e.detail)}</td>
      </tr>`).join("")}
    </tbody></table>`;
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${escHtml(e.message)}</span>`;
  }
}

// ── World backups ─────────────────────────────────────────────────────────────

function _fmtBytes(n) {
  if (n >= 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
  return (n / 1024).toFixed(0) + " KB";
}

async function loadBackups() {
  const el = document.getElementById("backups-list");
  if (!el) return;
  try {
    const backups = await apiJSON("/api/admin/backups");
    if (!backups.length) {
      el.innerHTML = "<span style='color:var(--muted);font-size:0.85rem'>No backups yet</span>";
      return;
    }
    el.innerHTML = `<table><thead><tr><th>Backup</th><th>Size</th><th>Created</th><th></th></tr></thead><tbody>
      ${backups.map(b => `<tr>
        <td style="font-family:monospace;font-size:0.82rem">${escHtml(b.filename)}</td>
        <td style="color:var(--muted)">${_fmtBytes(b.size_bytes)}</td>
        <td style="color:var(--muted);font-size:0.82rem">${new Date(b.created_at * 1000).toLocaleString()}</td>
        <td><div style="display:flex;gap:6px">
          <button class="btn btn-secondary" style="padding:3px 8px;font-size:0.8rem" onclick="downloadBackup('${escHtml(b.filename)}')">⬇</button>
          <button class="btn btn-secondary" style="padding:3px 8px;font-size:0.8rem" onclick="restoreBackup('${escHtml(b.filename)}')">↩ Restore</button>
          <button class="btn btn-danger" style="padding:3px 8px;font-size:0.8rem" onclick="deleteBackup('${escHtml(b.filename)}')">✕</button>
        </div></td>
      </tr>`).join("")}
    </tbody></table>`;
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${escHtml(e.message)}</span>`;
  }
}

function _renderBackupSettings(d) {
  const enabled = document.getElementById("nightly-enabled");
  const time = document.getElementById("nightly-time");
  const keep = document.getElementById("nightly-keep");
  const next = document.getElementById("nightly-next");
  if (enabled) enabled.checked = !!d.enabled;
  if (time) time.value = `${String(d.hour).padStart(2, "0")}:${String(d.minute).padStart(2, "0")}`;
  if (keep) keep.value = d.keep;
  if (next) {
    next.textContent = d.enabled && d.next_run_at
      ? `Next run: ${new Date(d.next_run_at * 1000).toLocaleString()}`
      : "Nightly backups off";
  }
}

async function loadBackupSettings() {
  try {
    _renderBackupSettings(await apiJSON("/api/admin/backups/settings"));
  } catch (e) {
    const next = document.getElementById("nightly-next");
    if (next) next.textContent = "Settings unavailable: " + e.message;
  }
}

async function saveBackupSettings() {
  const enabled = document.getElementById("nightly-enabled")?.checked;
  const [hour, minute] = (document.getElementById("nightly-time")?.value || "04:00")
    .split(":").map(Number);
  const keep = parseInt(document.getElementById("nightly-keep")?.value, 10);
  if (!(keep >= 1 && keep <= 100)) {
    adminToast("Keep count must be between 1 and 100", "err");
    return;
  }
  try {
    const d = await apiJSON("/api/admin/backups/settings", {
      method: "PATCH",
      body: JSON.stringify({ enabled, hour, minute, keep }),
    });
    _renderBackupSettings(d);
    adminToast(d.enabled
      ? `Nightly backup on — daily at ${String(d.hour).padStart(2, "0")}:${String(d.minute).padStart(2, "0")}, keeping ${d.keep}`
      : "Nightly backup turned off", "ok");
  } catch (e) {
    adminToast("Saving backup settings failed: " + e.message, "err");
  }
}

async function createBackup() {
  const btn = document.getElementById("btn-backup-create");
  const prog = document.getElementById("backup-progress");
  btn.disabled = true;
  prog.textContent = "Creating backup… (large worlds can take a few minutes)";
  try {
    const d = await apiJSON("/api/admin/backups", { method: "POST" });
    adminToast(`Backup created (${_fmtBytes(d.size_bytes)})`, "ok");
    loadBackups();
  } catch (e) {
    adminToast("Backup failed: " + e.message, "err");
  } finally {
    btn.disabled = false;
    prog.textContent = "";
  }
}

async function downloadBackup(filename) {
  // <a href> can't send the auth header — fetch as blob, then save
  try {
    adminToast("Preparing download…", "ok");
    const r = await apiFetch(`/api/admin/backups/${encodeURIComponent(filename)}`);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.status);
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    adminToast("Download failed: " + e.message, "err");
  }
}

async function deleteBackup(filename) {
  if (!confirm(`Delete backup ${filename}? This cannot be undone.`)) return;
  try {
    await apiJSON(`/api/admin/backups/${encodeURIComponent(filename)}`, { method: "DELETE" });
    adminToast("Backup deleted", "ok");
    loadBackups();
  } catch (e) {
    adminToast("Delete failed: " + e.message, "err");
  }
}

async function restoreBackup(filename) {
  if (!confirm(`Restore ${filename}?\n\nThe server must be STOPPED. The current world will be moved aside (not deleted).`)) return;
  if (!confirm("Second confirmation: replace the live world with this backup?")) return;
  try {
    const d = await apiJSON(`/api/admin/backups/${encodeURIComponent(filename)}/restore`, { method: "POST" });
    adminToast(`World restored from ${filename}` + (d.previous_world ? ` (old world kept as ${d.previous_world})` : ""), "ok");
  } catch (e) {
    adminToast("Restore failed: " + e.message, "err");
  }
}

async function toggleLog() {
  const panel = document.getElementById("log-panel");
  const btn = document.getElementById("log-toggle-btn");
  logOpen = !logOpen;
  panel.classList.toggle("open", logOpen);
  btn.textContent = logOpen ? "▲ Hide log" : "▼ View log";
  if (logOpen) await refreshLog();
}

async function refreshLog() {
  const panel = document.getElementById("log-panel");
  try {
    const lines = await apiJSON("/api/log?lines=200");
    panel.innerHTML = lines.map(l => {
      const cls = l.kind || "system";
      const ts = l.ts ? `[${l.ts}] ` : "";
      return `<div class="log-line ${cls}">${ts}${escHtml(l.text)}</div>`;
    }).join("");
    panel.scrollTop = panel.scrollHeight;
  } catch (e) {
    panel.innerHTML = `<div class="log-line error">Could not load log: ${e.message}</div>`;
  }
}

// ── Whitelist tab ─────────────────────────────────────────────────────────────

function setupWhitelistTab() {
  document.getElementById("btn-wl-add").addEventListener("click", async () => {
    const name = document.getElementById("wl-add-input").value.trim();
    if (!name) return;
    try {
      await apiJSON(`/api/admin/whitelist/${encodeURIComponent(name)}`, { method: "POST" });
      document.getElementById("wl-add-input").value = "";
      showAlert("users-alert", `${name} added`, "ok");
      setTimeout(loadWhitelist, 800);
    } catch (e) {
      showAlert("users-alert", "Failed: " + e.message, "err");
    }
  });
}

async function loadWhitelist() {
  const el = document.getElementById("whitelist-list");
  try {
    const list = await apiJSON("/api/admin/whitelist");
    if (!list.length) { el.innerHTML = "<span style='color:var(--muted)'>Empty</span>"; return; }
    el.innerHTML = `<table><thead><tr><th>Player</th><th>UUID</th><th></th></tr></thead><tbody>
      ${list.map(p => `<tr>
        <td>${escHtml(p.name)}</td>
        <td style="color:var(--muted);font-size:0.8rem">${escHtml(p.uuid || "")}</td>
        <td><button class="btn btn-danger" style="padding:3px 8px;font-size:0.8rem" onclick="removeWhitelist('${escHtml(p.name)}')">Remove</button></td>
      </tr>`).join("")}
    </tbody></table>`;
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${e.message}</span>`;
  }
}

async function removeWhitelist(name) {
  if (!confirm(`Remove ${name} from whitelist?`)) return;
  try {
    await apiJSON(`/api/admin/whitelist/${encodeURIComponent(name)}`, { method: "DELETE" });
    showAlert("users-alert", `${name} removed`, "ok");
    setTimeout(loadWhitelist, 800);
  } catch (e) {
    showAlert("users-alert", "Failed: " + e.message, "err");
  }
}

// ── Mods tab ──────────────────────────────────────────────────────────────────

function _detailMsg(d) {
  if (!d) return "";
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return d.map(e => e.msg || JSON.stringify(e)).join("; ");
  return JSON.stringify(d);
}

function setupModsTab() {
  const dropzone = document.getElementById("mod-dropzone");
  const fileInput = document.getElementById("mod-file-input");
  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("dragover", e => { e.preventDefault(); dropzone.classList.add("dragover"); });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
  dropzone.addEventListener("drop", e => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
    const f = e.dataTransfer.files[0];
    if (f) uploadMod(f);
  });
  fileInput.addEventListener("change", () => {
    if (fileInput.files[0]) uploadMod(fileInput.files[0]);
  });

  const cdz = document.getElementById("client-mod-dropzone");
  const cfi = document.getElementById("client-mod-file-input");
  cdz.addEventListener("click", () => cfi.click());
  cdz.addEventListener("dragover", e => { e.preventDefault(); cdz.classList.add("dragover"); });
  cdz.addEventListener("dragleave", () => cdz.classList.remove("dragover"));
  cdz.addEventListener("drop", e => {
    e.preventDefault();
    cdz.classList.remove("dragover");
    const f = e.dataTransfer.files[0];
    if (f) uploadClientMod(f);
  });
  cfi.addEventListener("change", () => {
    if (cfi.files[0]) uploadClientMod(cfi.files[0]);
  });

  document.getElementById("btn-compat-check")?.addEventListener("click", () => loadCompat(false));
  document.getElementById("btn-compat-refresh")?.addEventListener("click", () => loadCompat(true));
  document.getElementById("btn-sanity-check")?.addEventListener("click", runSanityCheck);
}

// ── Mod sanity check ──────────────────────────────────────────────────────────

const _SANITY_BADGES = {
  ok:      { icon: "✓", color: "var(--green)",  label: "build matches" },
  near:    { icon: "≈", color: "var(--orange)", label: "same version line — verify" },
  bad:     { icon: "✗", color: "var(--red)",    label: "stale build" },
  unknown: { icon: "?", color: "var(--muted)",  label: "not on Modrinth — check manually" },
};

async function runSanityCheck() {
  const prog = document.getElementById("sanity-progress");
  const out = document.getElementById("sanity-results");
  prog.textContent = "Hashing jars + querying Modrinth…";
  out.innerHTML = "";
  try {
    const d = await apiJSON("/api/admin/compat/sanity");
    prog.textContent = "";
    renderSanityResults(d);
  } catch (e) {
    prog.textContent = "";
    out.innerHTML = `<span style="color:var(--red)">${escHtml(e.message)}</span>`;
  }
}

function renderSanityResults(d) {
  const out = document.getElementById("sanity-results");
  const cur = d.current_version || "?";
  const c = d.counts;
  const allOk = c.bad === 0 && c.near === 0 && c.unknown === 0;

  const headline = allOk
    ? `<span style="color:var(--green)">✓ All ${c.ok} installed builds match Minecraft ${escHtml(cur)}</span>`
    : `<span style="color:${c.bad > 0 ? "var(--red)" : "var(--orange)"}">` +
      `${c.ok} ok · ${c.near} near · ${c.bad} stale · ${c.unknown} unknown — running ${escHtml(cur)}</span>`;

  const rows = d.mods
    .filter(m => !allOk || m.status !== "ok")  // all green → headline only
    .map(m => {
      const b = _SANITY_BADGES[m.status];
      const supported = m.supported.length
        ? `supports ${m.supported.map(escHtml).join(", ")}`
        : b.label;
      return `<div class="mod-entry" style="display:flex;align-items:center;gap:10px;padding:5px 0">
        <span style="color:${b.color};font-weight:700;width:18px;text-align:center" title="${b.label}">${b.icon}</span>
        <div style="flex:1">
          <span class="mod-name">${escHtml(m.name || m.filename)}</span>
          <span class="mod-version" style="margin-left:6px">v${escHtml(m.installed_version || "?")}</span>
          <span style="font-size:0.72rem;color:var(--muted);margin-left:6px">[${m.location}]</span>
          <div style="font-size:0.75rem;color:${m.status === "ok" ? "var(--muted)" : b.color}">${supported}</div>
        </div>
      </div>`;
    }).join("");

  out.innerHTML = `<div style="font-size:0.92rem;margin-bottom:${rows ? "10px" : "0"}">${headline}</div>${rows}`;
}

// ── Upgrade advisor ───────────────────────────────────────────────────────────

let _compatData = null;

async function loadCompat(force) {
  const prog = document.getElementById("compat-progress");
  const summary = document.getElementById("compat-summary");
  prog.textContent = force ? "Querying Modrinth (30–60 s)…" : "Checking…";
  try {
    _compatData = await apiJSON(`/api/admin/compat${force ? "?refresh=true" : ""}`);
    prog.textContent = "";
    renderCompat();
  } catch (e) {
    prog.textContent = "";
    summary.innerHTML = `<span style="color:var(--red)">${escHtml(e.message)}</span>`;
  }
}

function renderCompat() {
  const d = _compatData;
  const summary = document.getElementById("compat-summary");
  const detail = document.getElementById("compat-detail");
  if (!d) return;

  const checked = new Date(d.checked_at * 1000).toLocaleString();
  const cur = d.current_version || "?";
  const max = d.max_covered;
  const headline = max
    ? (max === cur
        ? `<span style="color:var(--green)">✓ You're on the newest fully-covered version (${escHtml(cur)})</span>`
        : `<span style="color:var(--orange)">⬆ Newest fully-covered version: <strong>${escHtml(max)}</strong> (you run ${escHtml(cur)})</span>`)
    : `<span style="color:var(--red)">No version has full mod coverage yet</span>`;

  const unresolvedHtml = d.unresolved.length
    ? `<div style="font-size:0.8rem;color:var(--muted);margin-top:6px">⚠ Not on Modrinth (check manually): ${d.unresolved.map(escHtml).join(", ")}</div>`
    : "";

  // Only offer versions at-or-above current as targets
  const targets = d.versions.filter(v => v.covered || v.missing.length <= 3);
  summary.innerHTML = `
    <div style="font-size:0.95rem">${headline}</div>
    <div style="font-size:0.75rem;color:var(--muted);margin-top:4px">Checked ${checked}${d.cached ? " (cached)" : ""}</div>
    ${unresolvedHtml}
    <div style="display:flex;gap:10px;align-items:center;margin-top:12px;flex-wrap:wrap">
      <label style="font-size:0.85rem">Target:</label>
      <select id="compat-target" style="font-size:0.85rem">
        ${d.versions.slice().reverse().map(v =>
          `<option value="${escHtml(v.version)}" ${v.version === (max || cur) ? "selected" : ""}>
            ${escHtml(v.version)} ${v.covered ? "✓ full coverage" : `— ${v.missing.length} missing`}
          </option>`).join("")}
      </select>
      <button class="btn btn-secondary" id="btn-compat-stage" style="font-size:0.82rem">⬇ Stage downloads</button>
      <button class="btn btn-primary" id="btn-compat-apply" style="font-size:0.82rem">🚀 Apply staged upgrade</button>
    </div>`;

  document.getElementById("compat-target").addEventListener("change", renderCompatDetail);
  document.getElementById("btn-compat-stage").addEventListener("click", stageCompat);
  document.getElementById("btn-compat-apply").addEventListener("click", applyUpgrade);
  renderCompatDetail();
}

function renderCompatDetail() {
  const d = _compatData;
  const detail = document.getElementById("compat-detail");
  const target = document.getElementById("compat-target")?.value;
  if (!d || !target) return;

  detail.innerHTML = `<table style="width:100%"><thead><tr><th>Mod</th><th>Installed</th><th>For ${escHtml(target)}</th><th></th></tr></thead><tbody>
    ${d.mods.map(m => {
      const dl = (m.downloads || {})[target];
      const status = !m.project_id
        ? `<span style="color:var(--muted)">not on Modrinth</span>`
        : dl
          ? `<span style="color:var(--green)">✓ ${escHtml(dl.version_number)}</span>`
          : `<span style="color:var(--red)">✗ no release</span>`;
      const link = m.modrinth_url
        ? `<a href="${escHtml(m.modrinth_url)}" target="_blank" rel="noopener" style="color:var(--accent);font-size:0.8rem">Modrinth ↗</a>`
        : "";
      return `<tr>
        <td>${escHtml(m.name || m.filename)}</td>
        <td style="color:var(--muted);font-size:0.8rem">${escHtml(m.installed_version || "?")}</td>
        <td>${status}</td>
        <td>${link}</td>
      </tr>`;
    }).join("")}
  </tbody></table>`;
}

async function stageCompat() {
  const target = document.getElementById("compat-target")?.value;
  if (!target) return;
  if (!confirm(`Download all available ${target} builds into a staging folder?\n\nThe live mods folders are NOT touched — you review and apply manually (backup first!).`)) return;
  const prog = document.getElementById("compat-progress");
  prog.textContent = `Downloading ${target} builds…`;
  try {
    const d = await apiJSON("/api/admin/compat/stage", {
      method: "POST",
      body: JSON.stringify({ target_version: target }),
    });
    prog.textContent = "";
    const parts = [`${d.downloaded.length} new`];
    if (d.skipped_existing.length) parts.push(`${d.skipped_existing.length} already staged`);
    if (d.removed_stale?.length) parts.push(`${d.removed_stale.length} stale removed`);
    if (d.unavailable.length) parts.push(`${d.unavailable.length} unavailable`);
    adminToast(`Staging ${target}: ${parts.join(" · ")}`, "ok");
  } catch (e) {
    prog.textContent = "";
    adminToast("Staging failed: " + e.message, "err");
  }
}

async function applyUpgrade() {
  const target = document.getElementById("compat-target")?.value;
  if (!target) return;
  if (!confirm(
    `Apply the staged ${target} upgrade?\n\n` +
    `This will:\n` +
    `1. Back up the world\n` +
    `2. Stop the server (if running)\n` +
    `3. Swap mods (old jars kept for rollback)\n` +
    `4. Install the matching Fabric loader\n` +
    `5. Start the server\n\n` +
    `⚠ The world is upgraded to ${target} on first boot — going back afterwards requires the backup.`
  )) return;
  if (!confirm(`Second confirmation: upgrade the live server to ${target} now?`)) return;
  try {
    await apiJSON("/api/admin/compat/apply", {
      method: "POST",
      body: JSON.stringify({ target_version: target }),
    });
    adminToast(`🚀 World upgrade to ${target} initiated`, "ok");
    _applyLogSeen = 0;
    _pollApplyStatus();
  } catch (e) {
    adminToast("Upgrade failed to start: " + e.message, "err");
  }
}

let _applyPollTimer = null;
let _applyLogSeen = 0;

function _applyLineType(line) {
  if (line.startsWith("❌")) return "err";
  if (line.startsWith("⚠")) return "warn";
  return "ok";
}

async function _pollApplyStatus() {
  const box = document.getElementById("compat-apply-log");
  if (!box) return;
  box.style.display = "";
  if (_applyPollTimer) clearInterval(_applyPollTimer);
  _applyPollTimer = setInterval(async () => {
    try {
      const s = await apiJSON("/api/admin/compat/apply/status");
      const lines = s.log || [];
      box.textContent = lines.join("\n") || "Starting…";
      box.scrollTop = box.scrollHeight;
      // Toast each step as it happens (full history lives in the info icon)
      for (let i = _applyLogSeen; i < lines.length; i++) {
        adminToast(lines[i], _applyLineType(lines[i]));
      }
      _applyLogSeen = lines.length;
      if (!s.running && (s.done || s.error)) {
        clearInterval(_applyPollTimer);
        _applyPollTimer = null;
        adminToast(s.error ? "Upgrade failed: " + s.error : `Upgrade to ${s.target} complete 🎉`, s.error ? "err" : "ok");
        if (!s.error) { loadMods(); loadClientMods(); }
      }
    } catch (e) { /* keep polling — transient errors are fine mid-upgrade */ }
  }, 2000);
}

async function _resumeApplyIfRunning() {
  // Page reloaded mid-upgrade? Pick the progress view back up —
  // without replaying old lines as toasts.
  try {
    const s = await apiJSON("/api/admin/compat/apply/status");
    if (s.running) {
      _applyLogSeen = (s.log || []).length;
      _pollApplyStatus();
    }
  } catch (e) {}
}

async function _uploadJar(endpoint, file, progressId, onSuccess) {
  const progress = document.getElementById(progressId);
  if (!file.name.toLowerCase().endsWith(".jar")) {
    adminToast("Only .jar files allowed", "err"); return;
  }
  if (file.size > 50 * 1024 * 1024) {
    adminToast("File too large (max 50 MB)", "err"); return;
  }
  const fd = new FormData();
  fd.append("file", file);
  if (progress) progress.textContent = `Uploading ${file.name}…`;
  try {
    let r = await apiFetch(endpoint, { method: "POST", body: fd });
    if (r.status === 409) {
      // Already exists — replace it via the PUT endpoint
      if (progress) progress.textContent = `Replacing ${file.name}…`;
      r = await apiFetch(`${endpoint}/${encodeURIComponent(file.name)}`, { method: "PUT", body: fd });
    }
    const d = await r.json();
    if (!r.ok) throw new Error(_detailMsg(d.detail) || r.status);
    if (progress) progress.textContent = "";
    adminToast(`Uploaded ${file.name}`, "ok");
    onSuccess();
  } catch (e) {
    if (progress) progress.textContent = "";
    adminToast("Upload failed: " + e.message, "err");
  }
}

// ── Toast + info icon ─────────────────────────────────────────────────────────

const _toastLog = [];

function _infoIcon() {
  let ic = document.getElementById("admin-info-icon");
  if (ic) return ic;
  ic = document.createElement("div");
  ic.id = "admin-info-icon";
  ic.style.cssText = [
    "position:fixed;bottom:20px;left:20px;width:36px;height:36px",
    "z-index:2998;opacity:0;transform:scale(0.4)",
    "transition:opacity 0.25s,transform 0.25s;cursor:pointer;pointer-events:auto",
  ].join(";");
  ic.innerHTML = `
    <svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
      <circle cx="18" cy="18" r="17" fill="var(--bg3)" stroke="var(--border)" stroke-width="1.5"/>
      <circle cx="18" cy="12" r="1.8" fill="var(--muted)"/>
      <rect x="16.2" y="15.5" width="3.6" height="9" rx="1.4" fill="var(--muted)"/>
    </svg>
    <div id="admin-info-badge" style="position:absolute;top:-5px;right:-5px;min-width:17px;height:17px;background:var(--red);color:#fff;border-radius:9px;font-size:10px;font-weight:700;display:none;align-items:center;justify-content:center;padding:0 3px;font-family:sans-serif;line-height:1;box-sizing:border-box"></div>`;
  ic.addEventListener("click", _toggleToastLog);
  document.body.appendChild(ic);
  return ic;
}

function _bumpInfoIcon() {
  const ic = _infoIcon();
  const badge = document.getElementById("admin-info-badge");
  badge.textContent = _toastLog.length > 99 ? "99+" : String(_toastLog.length);
  badge.style.display = "flex";
  ic.style.opacity = "1";
  ic.style.transform = "scale(1.25)";
  setTimeout(() => { ic.style.transform = "scale(1)"; }, 220);
}

function _toggleToastLog() {
  let panel = document.getElementById("admin-toast-log");
  if (panel) { panel.remove(); return; }

  panel = document.createElement("div");
  panel.id = "admin-toast-log";
  panel.style.cssText = [
    "position:fixed;bottom:64px;left:20px;width:320px;max-height:320px",
    "background:var(--bg2);border:1px solid var(--border);border-radius:var(--radius)",
    "overflow-y:auto;z-index:2997;font-size:0.82rem;box-shadow:0 4px 16px rgba(0,0,0,0.4)",
  ].join(";");

  if (!_toastLog.length) {
    panel.innerHTML = `<div style="padding:14px;color:var(--muted);text-align:center">No notifications yet</div>`;
  } else {
    const header = document.createElement("div");
    header.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:8px 12px;border-bottom:1px solid var(--border);color:var(--muted);font-size:0.78rem";
    header.innerHTML = `<span>Notification history</span><button id="admin-toast-log-clear" style="background:none;border:none;color:var(--muted);cursor:pointer;font-size:0.78rem;padding:2px 6px">Clear</button>`;
    panel.appendChild(header);

    const list = document.createElement("div");
    [..._toastLog].reverse().forEach(entry => {
      const row = document.createElement("div");
      row.style.cssText = "padding:7px 12px;border-bottom:1px solid var(--border);display:flex;gap:8px;align-items:flex-start;user-select:text";
      const dot = document.createElement("span");
      dot.style.cssText = `width:7px;height:7px;border-radius:50%;margin-top:4px;flex-shrink:0;background:${entry.type === "ok" ? "var(--green)" : entry.type === "err" ? "var(--red)" : "var(--muted)"}`;
      const txt = document.createElement("span");
      txt.style.cssText = `color:${entry.type === "ok" ? "var(--green)" : entry.type === "err" ? "var(--red)" : "var(--text)"};word-break:break-word;line-height:1.4`;
      txt.textContent = entry.msg;
      const ts = document.createElement("span");
      ts.style.cssText = "color:var(--muted);font-size:0.72rem;flex-shrink:0;margin-top:2px";
      ts.textContent = new Date(entry.ts).toLocaleTimeString();
      row.append(dot, txt, ts);
      list.appendChild(row);
    });
    panel.appendChild(list);

    panel.querySelector("#admin-toast-log-clear").addEventListener("click", () => {
      _toastLog.length = 0;
      const badge = document.getElementById("admin-info-badge");
      if (badge) badge.style.display = "none";
      panel.remove();
    });
  }

  document.body.appendChild(panel);
  // close if clicking outside
  setTimeout(() => {
    document.addEventListener("click", function _outside(e) {
      if (!panel.contains(e.target) && e.target !== document.getElementById("admin-info-icon")) {
        panel.remove();
        document.removeEventListener("click", _outside);
      }
    });
  }, 0);
}

function adminToast(msg, type) {
  _toastLog.push({ msg, type, ts: Date.now() });

  let el = document.getElementById("admin-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "admin-toast";
    el.style.cssText = [
      "position:fixed;bottom:24px;left:50%",
      "transform:translateX(-50%) translateY(14px)",
      "background:var(--bg3);border:1px solid var(--border)",
      "border-radius:var(--radius);padding:10px 18px",
      "font-size:0.88rem;color:var(--text);z-index:3000",
      "pointer-events:auto;user-select:text",
      "opacity:0;transition:opacity 0.2s,transform 0.2s",
      "white-space:nowrap;max-width:calc(100vw - 40px)",
    ].join(";");
    document.body.appendChild(el);
    el.addEventListener("mouseenter", () => clearTimeout(el._t));
    el.addEventListener("mouseleave", () => { if (el._pendingDismiss) _dismissToast(el); });
  }

  el.textContent = msg;
  el.style.borderColor = type === "ok" ? "var(--green)" : type === "err" ? "var(--red)" : "var(--border)";
  el.style.color      = type === "ok" ? "var(--green)" : type === "err" ? "var(--red)" : "var(--text)";
  el.style.transition = "opacity 0.2s,transform 0.2s";
  el.style.opacity    = "1";
  el.style.transform  = "translateX(-50%) translateY(0)";
  el._pendingDismiss  = false;
  _infoIcon(); // pre-render so getBoundingClientRect is ready

  clearTimeout(el._t);
  el._t = setTimeout(() => { el._pendingDismiss = true; _dismissToast(el); }, 2000);
}

function _dismissToast(el) {
  el._pendingDismiss = false;
  const tr = el.getBoundingClientRect();
  const ic = _infoIcon().getBoundingClientRect();
  const dx = (ic.left + ic.width / 2)  - (tr.left + tr.width / 2);
  const dy = (ic.top  + ic.height / 2) - (tr.top  + tr.height / 2);
  el.style.transition = "opacity 0.38s,transform 0.38s";
  el.style.opacity    = "0";
  el.style.transform  = `translateX(calc(-50% + ${dx}px)) translateY(${dy}px) scale(0.2)`;
  setTimeout(() => {
    _bumpInfoIcon();
    el.style.transition = "none";
    el.style.transform  = "translateX(-50%) translateY(14px)";
    el.style.opacity    = "0";
  }, 400);
}

async function uploadMod(file) {
  await _uploadJar("/api/admin/mods", file, "upload-progress", loadMods);
}

async function loadMods() {
  const el = document.getElementById("mods-list");
  try {
    const mods = await apiJSON("/api/mods");
    if (!mods.length) { el.innerHTML = "<span style='color:var(--muted)'>No mods installed</span>"; return; }
    el.innerHTML = `<table><thead><tr><th>Filename</th><th>Size</th><th>SHA256</th><th></th></tr></thead><tbody>
      ${mods.map(m => `<tr>
        <td>${escHtml(m.filename)}</td>
        <td style="color:var(--muted)">${(m.size_bytes/1024).toFixed(0)} KB</td>
        <td style="color:var(--muted);font-size:0.78rem;font-family:monospace">${m.sha256.slice(0,16)}…</td>
        <td><button class="btn btn-danger" style="padding:3px 8px;font-size:0.8rem" onclick="deleteMod('${escHtml(m.filename)}')">Delete</button></td>
      </tr>`).join("")}
    </tbody></table>`;
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${e.message}</span>`;
  }
}

async function deleteMod(filename) {
  if (!confirm(`Delete ${filename}? (moved to .trash/)`)) return;
  try {
    await apiJSON(`/api/admin/mods/${encodeURIComponent(filename)}`, { method: "DELETE" });
    showAlert("mods-alert", `${filename} deleted`, "ok");
    loadMods();
  } catch (e) {
    showAlert("mods-alert", "Failed: " + e.message, "err");
  }
}

async function uploadClientMod(file) {
  await _uploadJar("/api/admin/mods/client", file, "client-upload-progress", loadClientMods);
}

async function loadClientMods() {
  const el = document.getElementById("client-mods-list");
  try {
    const mods = await apiJSON("/api/mods/client");
    if (!mods.length) { el.innerHTML = "<span style='color:var(--muted)'>No client mods installed</span>"; return; }
    el.innerHTML = `<table><thead><tr><th>Filename</th><th>Size</th><th>SHA256</th><th></th></tr></thead><tbody>
      ${mods.map(m => `<tr>
        <td>${escHtml(m.filename)}</td>
        <td style="color:var(--muted)">${(m.size_bytes/1024).toFixed(0)} KB</td>
        <td style="color:var(--muted);font-size:0.78rem;font-family:monospace">${m.sha256.slice(0,16)}…</td>
        <td><button class="btn btn-danger" style="padding:3px 8px;font-size:0.8rem" onclick="deleteClientMod('${escHtml(m.filename)}')">Delete</button></td>
      </tr>`).join("")}
    </tbody></table>`;
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${e.message}</span>`;
  }
}

async function deleteClientMod(filename) {
  if (!confirm(`Delete ${filename}? (moved to .trash/)`)) return;
  try {
    await apiJSON(`/api/admin/mods/client/${encodeURIComponent(filename)}`, { method: "DELETE" });
    showAlert("mods-alert", `${filename} deleted`, "ok");
    loadClientMods();
  } catch (e) {
    showAlert("mods-alert", "Failed: " + e.message, "err");
  }
}

// ── Config tab ────────────────────────────────────────────────────────────────

let configData = {};
let showAdvanced = false;

function setupConfigTab() {
  document.getElementById("btn-advanced-toggle").addEventListener("click", () => {
    showAdvanced = !showAdvanced;
    const ta = document.getElementById("config-advanced");
    ta.style.display = showAdvanced ? "" : "none";
    document.getElementById("btn-advanced-toggle").textContent =
      showAdvanced ? "Hide advanced" : "Show advanced (raw)";
    if (showAdvanced) syncAdvancedTextarea();
  });

  document.getElementById("btn-config-save").addEventListener("click", saveConfig);
}

async function loadConfig() {
  const el = document.getElementById("config-form");
  try {
    configData = await apiJSON("/api/admin/config");
    renderConfigForm(el, configData);
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${e.message}</span>`;
  }
}

const KNOWN_KEYS = [
  { key: "motd", label: "MOTD", type: "text" },
  { key: "max-players", label: "Max players", type: "number" },
  { key: "difficulty", label: "Difficulty", type: "select", options: ["peaceful","easy","normal","hard"] },
  { key: "gamemode", label: "Default gamemode", type: "select", options: ["survival","creative","adventure","spectator"] },
  { key: "pvp", label: "PVP", type: "bool" },
  { key: "online-mode", label: "Online mode", type: "bool" },
  { key: "white-list", label: "Whitelist enabled", type: "bool" },
  { key: "view-distance", label: "View distance", type: "number" },
  { key: "simulation-distance", label: "Simulation distance", type: "number" },
  { key: "spawn-protection", label: "Spawn protection radius", type: "number" },
  { key: "allow-flight", label: "Allow flight", type: "bool" },
  { key: "level-name", label: "World name", type: "text" },
  { key: "level-seed", label: "World seed", type: "text" },
  { key: "server-port", label: "Server port", type: "number" },
];

function renderConfigForm(el, data) {
  el.innerHTML = KNOWN_KEYS.map(k => {
    const v = data[k.key] ?? "";
    if (k.type === "bool") {
      return `<div class="field"><label>${escHtml(k.label)} (<code>${k.key}</code>)</label>
        <select name="${k.key}"><option value="true" ${v==="true"?"selected":""}>true</option><option value="false" ${v!=="true"?"selected":""}>false</option></select></div>`;
    } else if (k.type === "select") {
      return `<div class="field"><label>${escHtml(k.label)} (<code>${k.key}</code>)</label>
        <select name="${k.key}">${k.options.map(o=>`<option value="${o}" ${v===o?"selected":""}>${o}</option>`).join("")}</select></div>`;
    } else {
      return `<div class="field"><label>${escHtml(k.label)} (<code>${k.key}</code>)</label>
        <input type="text" name="${k.key}" value="${escHtml(v)}"></div>`;
    }
  }).join("");
}

function syncAdvancedTextarea() {
  const form = document.getElementById("config-form");
  const inputs = form.querySelectorAll("[name]");
  const merged = { ...configData };
  inputs.forEach(i => { merged[i.name] = i.value; });
  document.getElementById("config-advanced").value =
    Object.entries(merged).map(([k,v]) => `${k}=${v}`).join("\n");
}

async function saveConfig() {
  const form = document.getElementById("config-form");
  const patch = {};
  form.querySelectorAll("[name]").forEach(i => { patch[i.name] = i.value; });

  // Merge advanced textarea if open
  if (showAdvanced) {
    document.getElementById("config-advanced").value.split("\n").forEach(line => {
      const idx = line.indexOf("=");
      if (idx < 0) return;
      patch[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    });
  }

  try {
    const d = await _patchConfig(patch, false);
    showAlert("config-alert", "Saved", "ok");
    if (d.restart_required) {
      document.getElementById("config-restart-note").style.display = "";
    }
  } catch (e) {
    showAlert("config-alert", "Save failed: " + e.message, "err");
  }
}

async function _patchConfig(patch, force) {
  try {
    return await apiJSON(`/api/admin/config${force ? "?force=true" : ""}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  } catch (e) {
    // Dangerous settings need explicit confirmation naming the consequence
    if (!force && String(e.message).startsWith("Protected settings changed")) {
      const ok = confirm(
        "⚠ DANGEROUS SETTING CHANGE\n\n" + e.message.replace("Protected settings changed: ", "") +
        "\n\nApply anyway?"
      );
      if (ok) return _patchConfig(patch, true);
      throw new Error("Cancelled — protected settings unchanged");
    }
    throw e;
  }
}

// ── Versions tab ──────────────────────────────────────────────────────────────

function setupVersionsTab() {
  document.getElementById("btn-ver-install").addEventListener("click", async () => {
    const mc = document.getElementById("ver-mc").value.trim();
    const loader = document.getElementById("ver-loader").value.trim();
    const installer = document.getElementById("ver-installer").value.trim();
    if (!mc || !loader || !installer) {
      showAlert("config-alert", "Fill in all version fields", "err"); return;
    }
    const prog = document.getElementById("ver-install-progress");
    prog.textContent = "Downloading…";
    try {
      await apiJSON("/api/admin/versions/install", {
        method: "POST",
        body: JSON.stringify({ minecraft_version: mc, loader_version: loader, installer_version: installer }),
      });
      prog.textContent = "";
      showAlert("config-alert", `Fabric ${mc} installed`, "ok");
      loadVersions();
    } catch (e) {
      prog.textContent = "";
      showAlert("config-alert", "Install failed: " + e.message, "err");
    }
  });
}

async function loadVersions() {
  const el = document.getElementById("versions-list");
  try {
    const d = await apiJSON("/api/admin/versions");
    if (!d.versions.length) { el.innerHTML = "<span style='color:var(--muted)'>No versions found</span>"; return; }
    el.innerHTML = `<table><thead><tr><th>Jar</th><th>Status</th><th></th></tr></thead><tbody>
      ${d.versions.map(v => `<tr>
        <td style="font-family:monospace;font-size:0.85rem">${escHtml(v)}</td>
        <td>${v === d.active ? '<span style="color:var(--green)">● Active</span>' : ""}</td>
        <td>${v !== d.active ? `<button class="btn btn-secondary" style="padding:3px 8px;font-size:0.8rem" onclick="activateVersion('${escHtml(v)}')">Activate</button>` : ""}</td>
      </tr>`).join("")}
    </tbody></table>`;
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${e.message}</span>`;
  }
}

async function activateVersion(name) {
  if (!confirm(`Switch to ${name}? Server must be stopped first.`)) return;
  try {
    await apiJSON(`/api/admin/versions/${encodeURIComponent(name)}/activate`, { method: "POST" });
    showAlert("config-alert", `Switched to ${name}`, "ok");
    loadVersions();
  } catch (e) {
    showAlert("config-alert", "Failed: " + e.message, "err");
  }
}

async function postVersionBanner() {
  const btn = document.getElementById("btn-ver-banner");
  if (!confirm("Generate the version banner and post it (Server tab banner + #announcements)?")) return;
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> Rendering…`;
  try {
    const u = await apiJSON("/api/admin/versions/banner", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    });
    showAlert("config-alert", `Posted "${u.title}"`, "ok");
  } catch (e) {
    showAlert("config-alert", "Banner failed: " + e.message, "err");
  } finally {
    btn.disabled = false;
    btn.textContent = "🖼 Post version banner";
  }
}

// ── Admin DM Inbox ───────────────────────────────────────────────────────────

let _adminDmChannel = null;
let _adminDmPollTimer = null;
let _adminDmLastTs = 0;

async function loadAdminDmInbox() {
  const el = document.getElementById("admin-dm-inbox");
  if (!el) return;
  try {
    const threads = await apiJSON("/api/admin/chat/inbox");
    if (!threads.length) {
      el.innerHTML = `<span style="color:var(--muted)">No admin DMs yet.</span>`;
      return;
    }
    el.innerHTML = threads.map(t => {
      const date = new Date(t.last_ts * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      return `
        <div class="admin-community-item" style="cursor:pointer" onclick="openAdminDmThread('${escHtml(t.channel)}', '${escHtml(t.display_name)}')">
          <div style="display:flex;align-items:center;gap:10px">
            <div style="flex:1">
              <div style="font-weight:600">📬 ${escHtml(t.display_name)}</div>
              <div style="font-size:0.82rem;color:var(--muted);margin-top:2px">${escHtml(t.last_text)}</div>
            </div>
            <div style="font-size:0.75rem;color:var(--muted);flex-shrink:0">${date} · ${t.count} msg${t.count !== 1 ? "s" : ""}</div>
          </div>
        </div>`;
    }).join("");
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${escHtml(e.message)}</span>`;
  }
}

async function openAdminDmThread(channel, displayName) {
  _adminDmChannel = channel;
  _adminDmLastTs = 0;
  const card = document.getElementById("admin-dm-thread-card");
  const title = document.getElementById("admin-dm-thread-title");
  const msgEl = document.getElementById("admin-dm-messages");
  if (!card || !msgEl) return;

  card.style.display = "";
  if (title) title.textContent = `📬 ${displayName}`;
  msgEl.innerHTML = "";
  await fetchAdminDmMessages();

  if (_adminDmPollTimer) clearInterval(_adminDmPollTimer);
  _adminDmPollTimer = setInterval(fetchAdminDmMessages, 3000);

  document.getElementById("admin-dm-input")?.focus();
}

function closeAdminDmThread() {
  _adminDmChannel = null;
  document.getElementById("admin-dm-thread-card").style.display = "none";
  if (_adminDmPollTimer) { clearInterval(_adminDmPollTimer); _adminDmPollTimer = null; }
}

async function fetchAdminDmMessages() {
  if (!_adminDmChannel) return;
  const container = document.getElementById("admin-dm-messages");
  if (!container) return;
  try {
    const r = await apiFetch(`/api/admin/chat/messages?channel=${encodeURIComponent(_adminDmChannel)}&since=${_adminDmLastTs}&limit=100`);
    if (!r.ok) return;
    const msgs = await r.json();
    if (!msgs.length) return;
    const atBottom = container.scrollHeight - container.scrollTop <= container.clientHeight + 40;
    msgs.forEach(m => {
      _adminDmLastTs = Math.max(_adminDmLastTs, m.ts || 0);
      const div = document.createElement("div");
      div.className = "chat-msg";
      const ts = m.ts ? new Date(m.ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
      div.innerHTML =
        `<span class="chat-name">${escHtml(m.username || "")}</span>` +
        `<span class="chat-text">${escHtml(m.text)}</span>` +
        `<span class="chat-ts">${ts}</span>`;
      container.appendChild(div);
    });
    if (atBottom) container.scrollTop = container.scrollHeight;
  } catch (e) {}
}

async function sendAdminDmReply() {
  if (!_adminDmChannel) return;
  const input = document.getElementById("admin-dm-input");
  const text = input?.value.trim();
  if (!text) return;
  input.disabled = true;
  try {
    const r = await apiFetch("/api/admin/chat/send", {
      method: "POST",
      body: JSON.stringify({ text, channel: _adminDmChannel }),
    });
    if (!r.ok) { const d = await r.json(); throw new Error(d.detail || r.status); }
    input.value = "";
    await fetchAdminDmMessages();
  } catch (e) {
    showAlert("users-alert", "Send failed: " + e.message, "err");
  } finally {
    if (input) input.disabled = false;
    input?.focus();
  }
}

// ── Community admin ───────────────────────────────────────────────────────────

let _communityAdminInit = false;

function initCommunityAdmin() {
  loadDiscordAdmin();
  loadAdminPolls();
  loadAdminUpdates();
  loadSuggestions("pending");
  if (_communityAdminInit) return;
  _communityAdminInit = true;

  document.getElementById("btn-clear-chat")?.addEventListener("click", clearChat);
  document.getElementById("btn-discord-refresh")?.addEventListener("click", loadDiscordAdmin);
  document.getElementById("btn-discord-welcome")?.addEventListener("click", postDiscordWelcome);

  // Chat log
  document.getElementById("admin-chat-log-channel")?.addEventListener("change", () => loadAdminChatLog());
  document.getElementById("btn-admin-chat-refresh")?.addEventListener("click", () => loadAdminChatLog());
  document.getElementById("btn-admin-chat-older")?.addEventListener("click", _loadOlderAdminChat);
  loadAdminChatLog();

  // Poll option add/remove
  document.getElementById("btn-admin-add-poll-option")?.addEventListener("click", () => {
    const container = document.getElementById("admin-poll-options");
    const rows = container.querySelectorAll(".poll-option-row");
    if (rows.length >= 10) return;
    const row = document.createElement("div");
    row.className = "poll-option-row";
    row.innerHTML = `<input type="text" placeholder="Option ${rows.length + 1}" maxlength="100"><button class="btn-remove-option" title="Remove">✕</button>`;
    container.appendChild(row);
  });
  document.getElementById("admin-poll-options")?.addEventListener("click", e => {
    if (e.target.classList.contains("btn-remove-option")) {
      const rows = document.querySelectorAll("#admin-poll-options .poll-option-row");
      if (rows.length > 2) e.target.closest(".poll-option-row").remove();
    }
  });

  document.getElementById("btn-admin-create-poll")?.addEventListener("click", createAdminPoll);
  document.getElementById("btn-admin-create-update")?.addEventListener("click", createAdminUpdate);

  // Live color previews
  _bindColorPreview("admin-poll-bg-color", "admin-poll-border-color", "admin-poll-color-preview");
  _bindColorPreview("admin-update-bg-color", "admin-update-border-color", "admin-update-color-preview");
}

// ── Admin chat log ────────────────────────────────────────────────────────────

let _adminChatLogOldestTs = 0;

async function loadAdminChatLog() {
  _adminChatLogOldestTs = 0;
  const container = document.getElementById("admin-chat-log-messages");
  const olderBtn  = document.getElementById("admin-chat-log-older");
  if (container) container.innerHTML = `<span class="spinner"></span>`;
  if (olderBtn)  olderBtn.style.display = "none";
  await _fetchAdminChatPage(false);
}

async function _loadOlderAdminChat() {
  await _fetchAdminChatPage(true);
}

async function _fetchAdminChatPage(prepend) {
  const container = document.getElementById("admin-chat-log-messages");
  const olderBtn  = document.getElementById("admin-chat-log-older");
  if (!container) return;
  const channel = document.getElementById("admin-chat-log-channel")?.value || "general";
  const params = new URLSearchParams({ channel, limit: "100", since: "0" });
  if (prepend && _adminChatLogOldestTs > 0) params.set("before", String(_adminChatLogOldestTs));
  try {
    const r = await apiFetch(`/api/admin/chat/messages?${params}`);
    if (!r.ok) { if (!prepend) container.innerHTML = `<span style="color:var(--red)">Failed to load</span>`; return; }
    const msgs = await r.json();
    if (!prepend) container.innerHTML = "";
    if (!msgs.length) {
      if (!prepend) container.innerHTML = `<span style="color:var(--muted)">No messages in this channel.</span>`;
      if (olderBtn) olderBtn.style.display = "none";
      return;
    }
    _adminChatLogOldestTs = Math.min(...msgs.map(m => m.ts || Infinity));
    if (olderBtn) olderBtn.style.display = msgs.length === 100 ? "" : "none";
    const frag = document.createDocumentFragment();
    msgs.forEach(m => frag.appendChild(_buildAdminChatMsgEl(m)));
    if (prepend) {
      const savedTop = container.scrollHeight - container.scrollTop;
      container.insertBefore(frag, container.firstChild);
      container.scrollTop = container.scrollHeight - savedTop;
    } else {
      container.appendChild(frag);
      container.scrollTop = container.scrollHeight;
    }
  } catch (e) {
    if (!prepend) container.innerHTML = `<span style="color:var(--red)">${escHtml(e.message)}</span>`;
  }
}

function _buildAdminChatMsgEl(m) {
  const div = document.createElement("div");
  if (m.kind === "system") {
    div.className = "chat-msg chat-system";
    div.textContent = m.text;
    return div;
  }
  if (m.kind === "automated") {
    div.className = "chat-msg chat-automated";
    div.innerHTML = `<span class="chat-auto-badge">AUTO</span> <span class="chat-text">${escHtml(m.text)}</span>`;
    return div;
  }
  div.className = "chat-msg";
  const d = m.ts ? new Date(m.ts * 1000) : null;
  const ts = d ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  const date = d ? d.toLocaleDateString([], { month: "short", day: "numeric" }) : "";
  div.innerHTML =
    `<span class="chat-name">${escHtml(m.username || "")}</span>` +
    `<span class="chat-text">${escHtml(m.text)}</span>` +
    `<span class="chat-ts">${date} ${ts}</span>`;
  return div;
}

function _bindColorPreview(bgId, borderId, previewId) {
  const bg = document.getElementById(bgId);
  const border = document.getElementById(borderId);
  const preview = document.getElementById(previewId);
  if (!bg || !border || !preview) return;
  function update() {
    preview.style.background = bg.value;
    preview.style.borderColor = border.value;
  }
  bg.addEventListener("input", update);
  border.addEventListener("input", update);
  update();
}

async function createAdminPoll() {
  const question  = document.getElementById("admin-poll-question")?.value.trim();
  const optEls    = document.querySelectorAll("#admin-poll-options .poll-option-row input");
  const options   = Array.from(optEls).map(i => i.value.trim()).filter(Boolean);
  const anonymous = document.getElementById("admin-poll-anonymous")?.checked ?? true;
  const bgColor     = _getColorOrNull("admin-poll-bg-color", "#1a1a1a");
  const borderColor = _getColorOrNull("admin-poll-border-color", "#333333");

  if (!question) { showAlert("community-alert", "Question is required", "err"); return; }
  if (options.length < 2) { showAlert("community-alert", "At least 2 options required", "err"); return; }

  try {
    await apiJSON("/api/admin/community/polls", {
      method: "POST",
      body: JSON.stringify({ question, options, anonymous, bg_color: bgColor, border_color: borderColor }),
    });
    showAlert("community-alert", "Poll created", "ok");
    document.getElementById("admin-poll-question").value = "";
    document.querySelectorAll("#admin-poll-options .poll-option-row input").forEach(i => { i.value = ""; });
    loadAdminPolls();
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  }
}

// ── Markdown toolbar ──────────────────────────────────────────────────────────

function mdWrap(textareaId, marker) {
  const ta = document.getElementById(textareaId);
  if (!ta) return;
  const start  = ta.selectionStart;
  const end    = ta.selectionEnd;
  const inside = ta.value.slice(start, end) || "text";
  ta.setRangeText(`${marker}${inside}${marker}`, start, end, "select");
  ta.focus();
}

async function createAdminUpdate() {
  const title       = document.getElementById("admin-update-title")?.value.trim();
  const description = document.getElementById("admin-update-description")?.value.trim() || "";
  const pinned      = document.getElementById("admin-update-pinned")?.checked ?? false;
  const bgColor     = _getColorOrNull("admin-update-bg-color", "#1a1a1a");
  const borderColor = _getColorOrNull("admin-update-border-color", "#333333");
  const spinner     = document.getElementById("admin-update-creating");

  if (!title) { showAlert("community-alert", "Title is required", "err"); return; }

  if (spinner) spinner.style.display = "";
  try {
    const created = await apiJSON("/api/admin/community/updates", {
      method: "POST",
      body: JSON.stringify({ title, description, pinned, bg_color: bgColor, border_color: borderColor }),
    });
    showAlert("community-alert", "Update posted", "ok");
    document.getElementById("admin-update-title").value = "";
    document.getElementById("admin-update-description").value = "";
    document.getElementById("admin-update-pinned").checked = false;
    loadAdminUpdates();
    // Open image upload immediately for the new update
    setTimeout(() => _openUpdateImageUpload(created.id), 300);
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  } finally {
    if (spinner) spinner.style.display = "none";
  }
}

async function loadAdminPolls() {
  const el = document.getElementById("admin-polls-list");
  if (!el) return;
  el.innerHTML = "<span class='spinner'></span>";
  try {
    const polls = await apiJSON("/api/admin/community/polls");
    if (!polls.length) { el.innerHTML = "<span style='color:var(--muted)'>No polls yet</span>"; return; }
    el.innerHTML = polls.map(p => {
      const totalVotes = p.total_votes || 0;
      const optSummary = p.options.map((opt, i) => {
        const vd = p.votes[String(i)] || { count: 0 };
        const voters = vd.voters && vd.voters.length ? ` (${escHtml(vd.voters.join(", "))})` : "";
        return `<div style="font-size:0.82rem;color:var(--muted);padding:2px 0">${escHtml(opt)}: ${vd.count}${voters}</div>`;
      }).join("");
      return `
        <div class="admin-community-item" id="admin-poll-${escHtml(p.id)}">
          <div style="display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap">
            <div style="flex:1">
              <div style="font-weight:600;margin-bottom:4px">${escHtml(p.question)}</div>
              ${optSummary}
              <div style="font-size:0.78rem;color:var(--muted);margin-top:4px">
                ${p.anonymous ? "Anonymous" : "Public"} · ${totalVotes} votes ·
                <span style="color:${p.active ? "var(--green)" : "var(--muted)"}">${p.active ? "Active" : "Closed"}</span>
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap;align-items:center">
              ${p.bg_color || p.border_color ? `<span class="color-swatch" style="background:${p.bg_color || 'var(--bg2)'};border-color:${p.border_color || 'var(--border)'}"></span>` : ""}
              <button class="btn btn-secondary" style="padding:3px 8px;font-size:0.8rem"
                onclick="editPollColors('${escHtml(p.id)}', '${escHtml(p.bg_color || '')}', '${escHtml(p.border_color || '')}')">🎨</button>
              <button class="btn btn-secondary" style="padding:3px 8px;font-size:0.8rem"
                onclick="togglePollActive('${escHtml(p.id)}', ${!p.active})">${p.active ? "Close" : "Reopen"}</button>
              <button class="btn btn-danger" style="padding:3px 8px;font-size:0.8rem"
                onclick="deleteAdminPoll('${escHtml(p.id)}')">Delete</button>
            </div>
          </div>
        </div>`;
    }).join("");
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${escHtml(e.message)}</span>`;
  }
}

async function togglePollActive(pollId, active) {
  try {
    await apiJSON(`/api/admin/community/polls/${pollId}`, {
      method: "PATCH",
      body: JSON.stringify({ active }),
    });
    loadAdminPolls();
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  }
}

async function deleteAdminPoll(pollId) {
  if (!confirm("Delete this poll? All votes will be lost.")) return;
  try {
    await apiJSON(`/api/admin/community/polls/${pollId}`, { method: "DELETE" });
    showAlert("community-alert", "Poll deleted", "ok");
    loadAdminPolls();
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  }
}

async function loadAdminUpdates() {
  const el = document.getElementById("admin-updates-list");
  if (!el) return;
  el.innerHTML = "<span class='spinner'></span>";
  try {
    const updates = await apiJSON("/api/community/updates");
    if (!updates.length) { el.innerHTML = "<span style='color:var(--muted)'>No updates yet</span>"; return; }
    el.innerHTML = updates.map(u => {
      const date = new Date(u.created_at * 1000).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
      const imgList = u.images && u.images.length
        ? u.images.map(fn => `<span class="update-img-tag">${escHtml(fn)}
            <button class="btn-copy" style="font-size:0.75rem" onclick="deleteUpdateImage('${escHtml(u.id)}','${escHtml(fn)}')">✕</button>
          </span>`).join("")
        : "";
      return `
        <div class="admin-community-item" data-update-id="${escHtml(u.id)}">
          <div style="display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap">
            <div style="flex:1">
              <div style="font-weight:600">${escHtml(u.title)} ${u.pinned ? '<span style="color:var(--orange);font-size:0.78rem">📌</span>' : ""}</div>
              ${u.description ? `<div style="font-size:0.82rem;color:var(--muted);margin-top:2px;max-height:60px;overflow:hidden">${escHtml(u.description.slice(0, 200))}${u.description.length > 200 ? "…" : ""}</div>` : ""}
              <div style="font-size:0.78rem;color:var(--muted);margin-top:4px">${date} · ${u.images.length} image${u.images.length !== 1 ? "s" : ""}</div>
              ${imgList ? `<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px">${imgList}</div>` : ""}
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap;align-items:center">
              ${u.bg_color || u.border_color ? `<span class="color-swatch" style="background:${u.bg_color || 'var(--bg2)'};border-color:${u.border_color || 'var(--border)'}"></span>` : ""}
              <button class="btn btn-secondary" style="padding:3px 8px;font-size:0.8rem"
                onclick="editUpdateColors('${escHtml(u.id)}', '${escHtml(u.bg_color || '')}', '${escHtml(u.border_color || '')}')">🎨</button>
              <button class="btn btn-secondary" style="padding:3px 8px;font-size:0.8rem"
                onclick="_openUpdateImageUpload('${escHtml(u.id)}')">+ Image</button>
              <button class="btn btn-secondary" style="padding:3px 8px;font-size:0.8rem"
                onclick="toggleUpdatePinned('${escHtml(u.id)}', ${!u.pinned})">${u.pinned ? "Unpin" : "Pin"}</button>
              <button class="btn btn-danger" style="padding:3px 8px;font-size:0.8rem"
                onclick="deleteAdminUpdate('${escHtml(u.id)}')">Delete</button>
            </div>
          </div>
          <input type="file" id="img-upload-${escHtml(u.id)}" accept="image/png,image/jpeg" style="display:none"
            onchange="uploadUpdateImage('${escHtml(u.id)}', this)">
        </div>`;
    }).join("");
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${escHtml(e.message)}</span>`;
  }
}

function _openUpdateImageUpload(updateId) {
  const input = document.getElementById(`img-upload-${updateId}`);
  if (input) input.click();
}

async function uploadUpdateImage(updateId, input) {
  const file = input.files[0];
  if (!file) return;
  const fd = new FormData();
  fd.append("file", file);
  try {
    const r = await apiFetch(`/api/admin/community/updates/${updateId}/image`, {
      method: "POST",
      body: fd,
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || r.status);
    showAlert("community-alert", "Image uploaded", "ok");
    loadAdminUpdates();
  } catch (e) {
    showAlert("community-alert", "Upload failed: " + e.message, "err");
  }
  input.value = "";
}

async function deleteUpdateImage(updateId, filename) {
  if (!confirm(`Remove image ${filename}?`)) return;
  try {
    await apiJSON(`/api/admin/community/updates/${updateId}/image/${encodeURIComponent(filename)}`, { method: "DELETE" });
    loadAdminUpdates();
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  }
}

async function toggleUpdatePinned(updateId, pinned) {
  try {
    await apiJSON(`/api/admin/community/updates/${updateId}`, {
      method: "PATCH",
      body: JSON.stringify({ pinned }),
    });
    loadAdminUpdates();
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  }
}

async function deleteAdminUpdate(updateId) {
  if (!confirm("Delete this update? Images will also be removed.")) return;
  try {
    await apiJSON(`/api/admin/community/updates/${updateId}`, { method: "DELETE" });
    showAlert("community-alert", "Update deleted", "ok");
    loadAdminUpdates();
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  }
}

async function loadSuggestions(status) {
  const el = document.getElementById("admin-suggestions-list");
  if (!el) return;
  el.innerHTML = "<span class='spinner'></span>";
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  try {
    const suggestions = await apiJSON(`/api/admin/community/suggestions${qs}`);
    if (!suggestions.length) {
      el.innerHTML = `<span style="color:var(--muted)">${status === "pending" ? "No pending suggestions" : "No suggestions"}</span>`;
      return;
    }
    el.innerHTML = suggestions.map(s => _renderSuggestionRow(s)).join("");
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">${escHtml(e.message)}</span>`;
  }
}

function _renderSuggestionRow(s) {
  const date = new Date(s.created_at * 1000).toLocaleDateString([], { month: "short", day: "numeric" });
  const statusColor = { pending: "var(--orange)", approved: "var(--green)", rejected: "var(--muted)" }[s.status] || "var(--muted)";
  const isPending = s.status === "pending";

  let content = "";
  if (s.type === "poll") {
    const opts = (s.options || []).map(o => `<div style="font-size:0.82rem;color:var(--muted)">• ${escHtml(o)}</div>`).join("");
    content = `<div style="font-weight:600;margin-bottom:4px">${escHtml(s.question || "")}</div>${opts}`;
  } else {
    content = `
      <div style="font-weight:600;margin-bottom:2px">${escHtml(s.title || "")}</div>
      ${s.description ? `<div style="font-size:0.82rem;color:var(--muted)">${escHtml(s.description.slice(0, 150))}${s.description.length > 150 ? "…" : ""}</div>` : ""}`;
  }

  const actions = isPending ? `
    <button class="btn btn-primary" style="padding:3px 10px;font-size:0.8rem"
      onclick="approveSuggestion('${escHtml(s.id)}', '${escHtml(s.type)}')">✓ Approve</button>
    <button class="btn btn-secondary" style="padding:3px 8px;font-size:0.8rem"
      onclick="editSuggestionInline('${escHtml(s.id)}')">Edit</button>
    <button class="btn btn-danger" style="padding:3px 8px;font-size:0.8rem"
      onclick="rejectSuggestion('${escHtml(s.id)}')">✕ Reject</button>` : "";

  return `
    <div class="admin-community-item" id="suggestion-${escHtml(s.id)}">
      <div style="display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap">
        <div style="flex:1">
          <div style="font-size:0.75rem;color:var(--muted);margin-bottom:4px">
            <span style="background:var(--bg3);padding:1px 7px;border-radius:var(--radius-pixel);margin-right:6px">${escHtml(s.type)}</span>
            by <strong>${escHtml(s.suggested_by)}</strong> · ${date} ·
            <span style="color:${statusColor}">${escHtml(s.status)}</span>
          </div>
          ${content}
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap">${actions}</div>
      </div>
    </div>`;
}

async function approveSuggestion(id, type) {
  // For polls, ask about anonymity; for updates ask about pinning
  let overrides = {};
  if (type === "poll") {
    const anon = confirm("Make this poll anonymous? (OK = anonymous, Cancel = show voters)");
    overrides.anonymous = anon;
  } else {
    const pin = confirm("Pin this update to the top? (OK = pin, Cancel = don't pin)");
    overrides.pinned = pin;
  }
  try {
    await apiJSON(`/api/admin/community/suggestions/${id}/approve`, {
      method: "POST",
      body: JSON.stringify(overrides),
    });
    showAlert("community-alert", "Suggestion approved and published", "ok");
    loadSuggestions("pending");
    if (type === "poll") loadAdminPolls(); else loadAdminUpdates();
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  }
}

async function rejectSuggestion(id) {
  if (!confirm("Reject this suggestion?")) return;
  const reason = prompt("Optional: add a message explaining why (leave blank for none):");
  const body = {};
  if (reason && reason.trim()) body.message = reason.trim();
  try {
    await apiJSON(`/api/admin/community/suggestions/${id}/reject`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    showAlert("community-alert", "Suggestion rejected", "ok");
    loadSuggestions("pending");
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  }
}

function editSuggestionInline(id) {
  const row = document.getElementById(`suggestion-${id}`);
  if (!row) return;
  // Fetch current data from rendered content is fragile — load fresh
  apiJSON(`/api/admin/community/suggestions?status=pending`).then(list => {
    const s = list.find(x => x.id === id);
    if (!s) return;
    let formHtml = "";
    if (s.type === "poll") {
      const opts = (s.options || []).map((o, i) =>
        `<div class="poll-option-row"><input type="text" value="${escHtml(o)}" maxlength="100"><button class="btn-remove-option" title="Remove">✕</button></div>`
      ).join("");
      formHtml = `
        <div class="field"><label>Question</label>
          <input type="text" id="edit-sug-question" value="${escHtml(s.question || "")}" maxlength="300">
        </div>
        <div class="field"><label>Options</label>
          <div id="edit-sug-options">${opts}</div>
          <button class="btn btn-secondary" id="btn-edit-sug-add-opt" style="font-size:0.78rem;padding:4px 10px;margin-top:6px">+ Add option</button>
        </div>`;
    } else {
      formHtml = `
        <div class="field"><label>Title</label>
          <input type="text" id="edit-sug-title" value="${escHtml(s.title || "")}" maxlength="200">
        </div>
        <div class="field"><label>Description</label>
          <textarea id="edit-sug-description" rows="3" maxlength="5000" style="font-family:inherit">${escHtml(s.description || "")}</textarea>
        </div>`;
    }
    row.innerHTML = `
      <div style="font-size:0.75rem;color:var(--muted);margin-bottom:8px">
        Editing suggestion from <strong>${escHtml(s.suggested_by)}</strong> (${escHtml(s.type)})
      </div>
      ${formHtml}
      <div style="display:flex;gap:8px;margin-top:8px">
        <button class="btn btn-primary" style="font-size:0.82rem" onclick="saveSuggestionEdit('${escHtml(id)}','${escHtml(s.type)}')">Save</button>
        <button class="btn btn-secondary" style="font-size:0.82rem" onclick="loadSuggestions('pending')">Cancel</button>
      </div>`;

    if (s.type === "poll") {
      row.querySelector("#btn-edit-sug-add-opt")?.addEventListener("click", () => {
        const c = row.querySelector("#edit-sug-options");
        const cnt = c.querySelectorAll(".poll-option-row").length;
        if (cnt >= 10) return;
        const d = document.createElement("div");
        d.className = "poll-option-row";
        d.innerHTML = `<input type="text" placeholder="Option ${cnt+1}" maxlength="100"><button class="btn-remove-option" title="Remove">✕</button>`;
        c.appendChild(d);
      });
      row.querySelector("#edit-sug-options")?.addEventListener("click", e => {
        if (e.target.classList.contains("btn-remove-option")) {
          const rows = row.querySelectorAll("#edit-sug-options .poll-option-row");
          if (rows.length > 2) e.target.closest(".poll-option-row").remove();
        }
      });
    }
  });
}

async function saveSuggestionEdit(id, type) {
  let fields = {};
  if (type === "poll") {
    const q    = document.getElementById("edit-sug-question")?.value.trim();
    const opts = Array.from(document.querySelectorAll("#edit-sug-options .poll-option-row input")).map(i => i.value.trim()).filter(Boolean);
    if (!q || opts.length < 2) { showAlert("community-alert", "Question and 2+ options required", "err"); return; }
    fields = { question: q, options: opts };
  } else {
    const t = document.getElementById("edit-sug-title")?.value.trim();
    const d = document.getElementById("edit-sug-description")?.value.trim() || "";
    if (!t) { showAlert("community-alert", "Title required", "err"); return; }
    fields = { title: t, description: d };
  }
  try {
    await apiJSON(`/api/admin/community/suggestions/${id}`, {
      method: "PATCH",
      body: JSON.stringify(fields),
    });
    showAlert("community-alert", "Suggestion updated", "ok");
    loadSuggestions("pending");
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  }
}

function _getColorOrNull(inputId, defaultVal) {
  const el = document.getElementById(inputId);
  if (!el) return null;
  return el.value.toLowerCase() === defaultVal.toLowerCase() ? null : el.value;
}

async function editPollColors(pollId, currentBg, currentBorder) {
  const container = document.getElementById(`admin-poll-${pollId}`);
  if (!container) return;
  const existing = container.querySelector(".inline-color-edit");
  if (existing) { existing.remove(); return; }
  const div = document.createElement("div");
  div.className = "inline-color-edit";
  div.style.cssText = "display:flex;align-items:flex-end;gap:12px;margin-top:10px;flex-wrap:wrap";
  div.innerHTML = `
    <div class="field" style="margin-bottom:0"><label>Background</label>
      <input type="color" id="edit-poll-bg-${pollId}" value="${currentBg || "#1a1a1a"}" class="color-input"></div>
    <div class="field" style="margin-bottom:0"><label>Border</label>
      <input type="color" id="edit-poll-border-${pollId}" value="${currentBorder || "#333333"}" class="color-input"></div>
    <button class="btn btn-primary" style="padding:4px 12px;font-size:0.8rem" onclick="savePollColors('${escHtml(pollId)}')">Save</button>
    <button class="btn btn-secondary" style="padding:4px 8px;font-size:0.8rem" onclick="this.closest('.inline-color-edit').remove()">Cancel</button>`;
  container.appendChild(div);
}

async function savePollColors(pollId) {
  const bg = document.getElementById(`edit-poll-bg-${pollId}`)?.value || null;
  const border = document.getElementById(`edit-poll-border-${pollId}`)?.value || null;
  try {
    await apiJSON(`/api/admin/community/polls/${pollId}`, {
      method: "PATCH",
      body: JSON.stringify({ bg_color: bg, border_color: border }),
    });
    showAlert("community-alert", "Poll colors updated", "ok");
    loadAdminPolls();
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  }
}

async function editUpdateColors(updateId, currentBg, currentBorder) {
  const container = document.querySelector(`[data-update-id="${updateId}"]`);
  if (!container) return;
  const existing = container.querySelector(".inline-color-edit");
  if (existing) { existing.remove(); return; }
  const div = document.createElement("div");
  div.className = "inline-color-edit";
  div.style.cssText = "display:flex;align-items:flex-end;gap:12px;margin-top:10px;flex-wrap:wrap";
  div.innerHTML = `
    <div class="field" style="margin-bottom:0"><label>Background</label>
      <input type="color" id="edit-upd-bg-${updateId}" value="${currentBg || "#1a1a1a"}" class="color-input"></div>
    <div class="field" style="margin-bottom:0"><label>Border</label>
      <input type="color" id="edit-upd-border-${updateId}" value="${currentBorder || "#333333"}" class="color-input"></div>
    <button class="btn btn-primary" style="padding:4px 12px;font-size:0.8rem" onclick="saveUpdateColors('${escHtml(updateId)}')">Save</button>
    <button class="btn btn-secondary" style="padding:4px 8px;font-size:0.8rem" onclick="this.closest('.inline-color-edit').remove()">Cancel</button>`;
  container.appendChild(div);
}

async function saveUpdateColors(updateId) {
  const bg = document.getElementById(`edit-upd-bg-${updateId}`)?.value || null;
  const border = document.getElementById(`edit-upd-border-${updateId}`)?.value || null;
  try {
    await apiJSON(`/api/admin/community/updates/${updateId}`, {
      method: "PATCH",
      body: JSON.stringify({ bg_color: bg, border_color: border }),
    });
    showAlert("community-alert", "Update colors updated", "ok");
    loadAdminUpdates();
  } catch (e) {
    showAlert("community-alert", "Failed: " + e.message, "err");
  }
}

// ── Boot ──────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", async () => {
  const saved = getToken();
  if (saved) {
    // Validate the saved session token before showing admin UI
    try {
      const ok = await validateToken(saved);
      if (ok) {
        adminToken = saved;
        showAdmin();
        return;
      }
    } catch (e) {}
    // Token expired/rejected or API unreachable — clear it, fall through to gate
    clearToken();
  }
  // Auto-try chat token if available
  const chatToken = sessionStorage.getItem("mc_chat_token");
  if (chatToken) {
    try {
      const ok = await tryLoginWithChatToken(chatToken);
      if (ok) {
        chatAdminToken = chatToken;
        showAdmin();
      }
    } catch (e) {}
  }
});


// ── Discord bridge status (Community tab) ────────────────────────────────────

async function loadDiscordAdmin() {
  const box = document.getElementById("admin-discord-status");
  if (!box) return;
  let st;
  try { st = await apiJSON("/api/admin/discord/status"); }
  catch (e) { box.textContent = "Couldn't load Discord status."; return; }
  if (!st.enabled) {
    box.innerHTML = `<span style="color:var(--muted)">Not configured. See docs/DISCORD_SETUP.md.</span>`;
    return;
  }
  const ago = t => t ? new Date(t * 1000).toLocaleString() : "—";
  const dot = st.connected ? `<span style="color:var(--ok,#3fb950)">● Connected</span>`
                           : `<span style="color:var(--err,#f85149)">● Disconnected</span>`;
  const q = st.queues || {};
  const qline = Object.entries(q).map(([n, v]) =>
    `${escHtml(n)}: ${v.sent} sent${v.failed ? `, <b>${v.failed} failed</b>` : ""}${v.dropped ? `, ${v.dropped} dropped` : ""}${v.depth ? `, ${v.depth} waiting` : ""}`
  ).join(" · ") || "—";
  const rows = [
    ["Status", `${dot}${st.latency_ms != null ? ` · ${st.latency_ms} ms` : ""}${st.fatal ? " · <b>stopped retrying</b>" : ""}`],
    ["Server", st.guild ? escHtml(st.guild.name) : "—"],
    ["Channels", [st.general_channel && `#${escHtml(st.general_channel.name)}`,
                  st.announce_channel && `#${escHtml(st.announce_channel)} (announcements)`,
                  st.ingame_channel && `#${escHtml(st.ingame_channel)} (in-game)`,
                  st.logs_channel && `#${escHtml(st.logs_channel)} (logs)`].filter(Boolean).join(", ") || "—"],
    ["Linked users", String(st.linked_users ?? 0)],
    ["Head emojis", String(st.player_emojis ?? 0)],
    ["Messages", qline],
    ["Connected since", ago(st.connected_at)],
    ["Last error", st.last_error ? `<span style="color:var(--err,#f85149)">${escHtml(st.last_error)}</span> <span style="color:var(--muted)">(${ago(st.last_error_at)})</span>` : "none"],
  ];
  box.innerHTML = `<table style="border-collapse:collapse">` + rows.map(([k, v]) =>
    `<tr><td style="color:var(--muted);padding:2px 14px 2px 0;vertical-align:top;white-space:nowrap">${k}</td><td style="padding:2px 0">${v}</td></tr>`
  ).join("") + `</table>`;
}

async function postDiscordWelcome() {
  const out = document.getElementById("admin-discord-welcome-result");
  const btn = document.getElementById("btn-discord-welcome");
  if (!confirm("Post the welcome message in Discord #general (or update the existing one)?")) return;
  btn.disabled = true;
  out.textContent = "Posting…";
  try {
    const r = await apiJSON("/api/admin/discord/welcome", { method: "POST" });
    out.textContent = (r.edited ? "Updated the existing message" : "Posted") +
      (r.pinned ? " and pinned it." : `. ${r.pin_error || "Not pinned."}`);
  } catch (e) {
    out.textContent = "Failed: " + (e.message || e);
  } finally {
    btn.disabled = false;
  }
}
