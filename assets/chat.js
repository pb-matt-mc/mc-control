/* Chat panel — channel-based messaging */

const CHAT_TOKEN_KEY = "mc_chat_token";
const CHAT_USER_KEY  = "mc_chat_user";

let chatToken      = null;
let chatUser       = null;
let chatPerms      = null;
let chatAuthorized = false;
let chatRole       = null;
let chatTempSince  = null; // unix timestamp — set when role is "temp"
let lastMsgTs      = 0;
let chatPollTimer  = null;
let _chatSSE       = null;
let _usernameCache = null;
let currentChannel = "general";
let _channelList   = [];

// ── Bootstrap ────────────────────────────────────────────────────────────────

const _CHAT_KEYS = [CHAT_TOKEN_KEY, CHAT_USER_KEY, "mc_chat_perms", "mc_chat_authorized",
                    "mc_chat_role", "mc_chat_temp_since"];

document.addEventListener("DOMContentLoaded", () => {
  // Logins used to live in sessionStorage (lost when the tab closed); carry
  // an open tab's login over to localStorage so it persists on this device.
  if (!localStorage.getItem(CHAT_TOKEN_KEY) && sessionStorage.getItem(CHAT_TOKEN_KEY)) {
    for (const k of _CHAT_KEYS) {
      const v = sessionStorage.getItem(k);
      if (v !== null) localStorage.setItem(k, v);
    }
  }
  for (const k of _CHAT_KEYS) sessionStorage.removeItem(k);

  chatToken      = localStorage.getItem(CHAT_TOKEN_KEY);
  chatUser       = localStorage.getItem(CHAT_USER_KEY);
  chatPerms      = JSON.parse(localStorage.getItem("mc_chat_perms") || "null");
  chatAuthorized = localStorage.getItem("mc_chat_authorized") === "true";
  chatRole       = localStorage.getItem("mc_chat_role") || null;
  chatTempSince  = parseFloat(localStorage.getItem("mc_chat_temp_since") || "0") || null;

  initChatTab();
  updateHeaderUser();
  prefetchUsernames();
  refreshChatSession();

  document.getElementById("header-login-btn")?.addEventListener("click", openLoginModal);
  document.getElementById("header-logout-btn")?.addEventListener("click", chatLogout);
  document.getElementById("login-cancel-btn")?.addEventListener("click", closeLoginModal);
  document.getElementById("login-submit-btn")?.addEventListener("click", doLogin);
  document.getElementById("register-open-btn")?.addEventListener("click", openRegisterModal);

  document.getElementById("reg-submit-btn")?.addEventListener("click", submitRegister);
  document.getElementById("reg-back-btn")?.addEventListener("click", () => { closeRegisterModal(); openLoginModal(); });

  document.getElementById("mc-link-submit-btn")?.addEventListener("click", submitMcLink);
  document.getElementById("mc-link-cancel-btn")?.addEventListener("click", closeMcLinkModal);
  document.getElementById("mc-link-modal")?.addEventListener("click", e => { if (e.target === e.currentTarget) closeMcLinkModal(); });
  document.getElementById("chat-register-modal")?.addEventListener("click", e => { if (e.target === e.currentTarget) closeRegisterModal(); });
  document.getElementById("uuid-confirm-modal")?.addEventListener("click", e => { if (e.target === e.currentTarget) document.getElementById("uuid-confirm-no")?.click(); });
  document.getElementById("no-uuid-modal")?.addEventListener("click", e => { if (e.target === e.currentTarget) document.getElementById("no-uuid-back")?.click(); });

  document.getElementById("login-username-trigger")?.addEventListener("click", _toggleUsernameDropdown);
  document.getElementById("login-username-trigger")?.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") _toggleUsernameDropdown();
  });

  document.getElementById("login-password")?.addEventListener("keydown", e => {
    if (e.key === "Enter") doLogin();
  });

  document.addEventListener("click", e => {
    const trigger = document.getElementById("login-username-trigger");
    const drop    = document.getElementById("username-dropdown");
    if (drop && trigger && !trigger.contains(e.target) && !drop.contains(e.target)) {
      drop.style.display = "none";
    }
  });

  document.getElementById("chat-login-modal")?.addEventListener("click", e => {
    if (e.target === e.currentTarget) closeLoginModal();
  });
});

// ── Header ───────────────────────────────────────────────────────────────────

function updateHeaderUser() {
  const loginBtn  = document.getElementById("header-login-btn");
  const userInfo  = document.getElementById("header-user-info");
  const nameEl    = document.getElementById("header-username");
  const avatarEl  = document.getElementById("header-avatar");

  if (chatToken && chatUser) {
    if (loginBtn)  loginBtn.style.display  = "none";
    if (userInfo)  userInfo.style.display  = "flex";
    if (nameEl)    nameEl.textContent      = chatUser;
    if (avatarEl) {
      const name = chatUser;
      avatarEl.onerror = () => {
        avatarEl.src = `https://mc-heads.net/avatar/${encodeURIComponent(name)}/28`;
        avatarEl.onerror = null;
      };
      avatarEl.src = `${API_BASE}/api/chat/avatar/${encodeURIComponent(name.toLowerCase())}`;
    }
  } else {
    if (loginBtn)  loginBtn.style.display  = "";
    if (userInfo)  userInfo.style.display  = "none";
  }

  updateSettingsAccount();
}

// A saved login can be weeks old: re-check it on load so a revoked login
// signs out cleanly and role/permission changes show up. The server renews
// the session on this call, so regular visitors stay logged in.
async function refreshChatSession() {
  if (!chatToken) return;
  const token = chatToken;
  let r;
  try {
    r = await fetch(`${API_BASE}/api/chat/me`, { headers: { "X-Chat-Token": token } });
  } catch (e) { return; }  // offline / API down: keep the saved login
  if (chatToken !== token) return;  // logged out or in again meanwhile
  if (r.status === 401) { chatLogout(); return; }
  if (!r.ok) return;
  const d = await r.json().catch(() => null);
  if (!d || !d.username) return;
  const before = JSON.stringify([chatUser, chatPerms, chatAuthorized, chatRole, chatTempSince]);
  chatUser       = d.username;
  chatPerms      = d.permissions || null;
  chatAuthorized = d.authorized  || false;
  chatRole       = d.role        || null;
  chatTempSince  = d.temp_since  || null;
  if (JSON.stringify([chatUser, chatPerms, chatAuthorized, chatRole, chatTempSince]) === before) return;
  localStorage.setItem(CHAT_USER_KEY, chatUser);
  if (chatPerms) localStorage.setItem("mc_chat_perms", JSON.stringify(chatPerms));
  else localStorage.removeItem("mc_chat_perms");
  localStorage.setItem("mc_chat_authorized", chatAuthorized ? "true" : "false");
  localStorage.setItem("mc_chat_role", chatRole || "");
  localStorage.setItem("mc_chat_temp_since", chatTempSince ? String(chatTempSince) : "");
  updateHeaderUser();
  updateSettingsAccount();
  initChatTab();
}

function chatLogout() {
  chatToken      = null;
  chatUser       = null;
  chatPerms      = null;
  chatAuthorized = false;
  chatRole       = null;
  chatTempSince  = null;
  lastMsgTs      = 0;
  localStorage.removeItem(CHAT_TOKEN_KEY);
  localStorage.removeItem(CHAT_USER_KEY);
  localStorage.removeItem("mc_chat_perms");
  localStorage.removeItem("mc_chat_authorized");
  localStorage.removeItem("mc_chat_role");
  localStorage.removeItem("mc_chat_temp_since");
  if (chatPollTimer) { clearInterval(chatPollTimer); chatPollTimer = null; }
  if (_chatSSE) { _chatSSE.close(); _chatSSE = null; }
  updateHeaderUser();
  initChatTab();
}

// ── Login Modal ──────────────────────────────────────────────────────────────

async function openLoginModal() {
  const modal = document.getElementById("chat-login-modal");
  if (!modal) return;
  modal.style.display = "flex";
  const alertEl = document.getElementById("login-alert");
  if (alertEl) alertEl.innerHTML = "";
  if (!_usernameCache) await prefetchUsernames();
  _populateUsernameSelect();
  const drop = document.getElementById("username-dropdown");
  if (drop) drop.style.display = "block";
  const search = document.getElementById("username-search");
  if (search) { search.value = ""; _renderUsernameItems(); search.focus(); }
}

function closeLoginModal() {
  const modal = document.getElementById("chat-login-modal");
  if (modal) modal.style.display = "none";
  document.getElementById("username-dropdown").style.display = "none";
}

// ── Username Autocomplete ────────────────────────────────────────────────────

async function prefetchUsernames() {
  try {
    const r = await fetch(`${API_BASE}/api/chat/usernames`);
    if (r.ok) {
      _usernameCache = await r.json();
      _populateUsernameSelect();
    }
  } catch (e) {}
}

function _renderUsernameItems(filter = "") {
  const list = document.getElementById("username-options");
  if (!list || !_usernameCache) return;
  const lower = filter.toLowerCase();
  const matches = lower
    ? _usernameCache.filter(u => u.toLowerCase().startsWith(lower))
    : _usernameCache;
  list.innerHTML = matches.map(u =>
    `<div class="username-select-item" onmousedown="_pickLoginUsername(${jsArg(u)})">`+
    `<img src="https://mc-heads.net/avatar/${encodeURIComponent(u)}/20" width="20" height="20" `+
    `style="border-radius:3px;flex-shrink:0" onerror="this.style.display='none'">`+
    `${escHtml(u)}</div>`
  ).join("") || `<div style="padding:8px 10px;color:var(--muted);font-size:0.85rem">No match</div>`;
}

function _populateUsernameSelect() {
  const drop = document.getElementById("username-dropdown");
  if (!drop) return;
  if (!drop.querySelector("#username-search")) {
    drop.innerHTML =
      `<div style="padding:6px 8px;border-bottom:1px solid var(--border)">` +
      `<input id="username-search" type="text" placeholder="Type to filter…" autocomplete="off" `+
      `style="width:100%;box-sizing:border-box;font-size:0.85rem"></div>`+
      `<div id="username-options"></div>`;
    drop.querySelector("#username-search").addEventListener("input", e => {
      _renderUsernameItems(e.target.value);
    });
    drop.querySelector("#username-search").addEventListener("keydown", e => {
      if (e.key === "Escape") { drop.style.display = "none"; }
    });
  }
  _renderUsernameItems();
}

function _toggleUsernameDropdown() {
  const drop = document.getElementById("username-dropdown");
  if (!drop) return;
  const open = drop.style.display !== "none" && drop.style.display !== "";
  if (open) {
    drop.style.display = "none";
  } else {
    _populateUsernameSelect();
    drop.style.display = "block";
    const search = document.getElementById("username-search");
    if (search) { search.value = ""; _renderUsernameItems(); search.focus(); }
  }
}

function _pickLoginUsername(name) {
  document.getElementById("login-username").value = name;
  const label = document.getElementById("login-username-label");
  if (label) {
    label.style.color = "";
    label.innerHTML =
      `<img src="https://mc-heads.net/avatar/${encodeURIComponent(name)}/20" width="20" height="20" `+
      `style="border-radius:3px;vertical-align:middle;margin-right:7px" onerror="this.style.display='none'">`+
      escHtml(name);
  }
  document.getElementById("username-dropdown").style.display = "none";
  document.getElementById("login-password")?.focus();
}

// ── Login ────────────────────────────────────────────────────────────────────

async function _doAuth(endpoint) {
  const uname   = document.getElementById("login-username")?.value.trim();
  const pw      = document.getElementById("login-password")?.value;
  const alertEl = document.getElementById("login-alert");
  if (!uname || !pw) {
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">Enter username and password.</div>`;
    return;
  }
  try {
    const r = await fetch(`${API_BASE}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: uname, password: pw }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || r.status);
    onAuthSuccess(d);
  } catch (e) {
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">${escHtml(e.message)}</div>`;
  }
}

function doLogin() { return _doAuth("/api/chat/login"); }

// ── Register modal ────────────────────────────────────────────────────────────

function openRegisterModal() {
  closeLoginModal();
  const modal = document.getElementById("chat-register-modal");
  if (!modal) return;
  modal.style.display = "flex";
  const alertEl = document.getElementById("reg-alert");
  if (alertEl) alertEl.innerHTML = "";
  const pwEl = document.getElementById("reg-password");
  if (pwEl) pwEl.value = "";
  document.getElementById("reg-username")?.focus();
}

function closeRegisterModal() {
  const modal = document.getElementById("chat-register-modal");
  if (modal) modal.style.display = "none";
}

async function submitRegister() {
  const username = document.getElementById("reg-username")?.value.trim();
  const password = document.getElementById("reg-password")?.value;
  const alertEl  = document.getElementById("reg-alert");

  if (!username || !password) {
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">Enter a username and password.</div>`;
    return;
  }
  if (password.length < 8) {
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">Password must be at least 8 characters.</div>`;
    return;
  }

  const btn = document.getElementById("reg-submit-btn");
  btn.disabled = true;
  btn.textContent = "Checking…";

  try {
    const r = await fetch(`${API_BASE}/api/chat/lookup/${encodeURIComponent(username)}`);
    const d = await r.json();
    closeRegisterModal();
    if (d.found === true) {
      _showUuidConfirm(d.name, d.uuid, password);
    } else {
      _showNoUuidWarn(username, password);
    }
  } catch (e) {
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">Lookup failed: ${escHtml(e.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Register";
  }
}

function _showUuidConfirm(mcName, uuid, password) {
  const modal   = document.getElementById("uuid-confirm-modal");
  const headImg = document.getElementById("uuid-confirm-head");
  const nameEl  = document.getElementById("uuid-confirm-name");
  if (headImg) headImg.src = `https://mc-heads.net/avatar/${encodeURIComponent(mcName)}/64`;
  if (nameEl)  nameEl.textContent = mcName;
  if (modal)   modal.style.display = "flex";

  document.getElementById("uuid-confirm-yes").onclick = () => {
    modal.style.display = "none";
    _finalRegister(mcName, password, uuid, mcName);
  };
  document.getElementById("uuid-confirm-no").onclick = () => {
    modal.style.display = "none";
    openRegisterModal();
  };
}

function _showNoUuidWarn(username, password) {
  const modal  = document.getElementById("no-uuid-modal");
  const nameEl = document.getElementById("no-uuid-name");
  if (nameEl) nameEl.textContent = username;
  if (modal)  modal.style.display = "flex";

  document.getElementById("no-uuid-continue").onclick = () => {
    modal.style.display = "none";
    _finalRegister(username, password, "", "");
  };
  document.getElementById("no-uuid-back").onclick = () => {
    modal.style.display = "none";
    openRegisterModal();
  };
}

async function _finalRegister(username, password, uuid, mc_username) {
  try {
    const body = { username, password };
    if (uuid)        body.uuid = uuid;
    if (mc_username) body.mc_username = mc_username;
    const r = await fetch(`${API_BASE}/api/chat/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || r.status);
    onAuthSuccess(d);
  } catch (e) {
    openRegisterModal();
    const alertEl = document.getElementById("reg-alert");
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">${escHtml(e.message)}</div>`;
  }
}

function onAuthSuccess(d) {
  chatToken      = d.token;
  chatUser       = d.username;
  chatPerms      = d.permissions || null;
  chatAuthorized = d.authorized  || false;
  chatRole       = d.role        || null;
  chatTempSince  = d.temp_since  || null;
  localStorage.setItem(CHAT_TOKEN_KEY, chatToken);
  localStorage.setItem(CHAT_USER_KEY,  chatUser);
  if (chatPerms) localStorage.setItem("mc_chat_perms", JSON.stringify(chatPerms));
  localStorage.setItem("mc_chat_authorized", chatAuthorized ? "true" : "false");
  localStorage.setItem("mc_chat_role", chatRole || "");
  localStorage.setItem("mc_chat_temp_since", chatTempSince ? String(chatTempSince) : "");
  closeLoginModal();
  closeRegisterModal();
  updateHeaderUser();
  prefetchUsernames();
  const root = document.getElementById("chat-root");
  if (root) initChatTab();
}

// ── Restriction helpers ───────────────────────────────────────────────────────

/** True only when role="temp" (no linked Minecraft account). */
function _isRestricted() {
  return chatRole === "temp";
}

// ── Toast + permission check ──────────────────────────────────────────────────

function showToast(msg, type) {
  let toast = document.getElementById("mc-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "mc-toast";
    toast.className = "toast";
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.style.borderColor = type === "err" ? "var(--red)" : type === "ok" ? "var(--green)" : "var(--border)";
  toast.style.color       = type === "err" ? "var(--red)" : type === "ok" ? "var(--green)" : "var(--text)";
  toast.classList.add("toast-show");
  clearTimeout(toast._timer);
  // errors linger longer — they carry information the user didn't ask for
  toast._timer = setTimeout(() => toast.classList.remove("toast-show"), type === "err" ? 5000 : 3000);
}

function checkPerm(perm) {
  if (!chatToken) {
    showToast("Log in to use this feature");
    openLoginModal();
    return false;
  }
  if (chatPerms && chatPerms[perm] === false) {
    // Unverified/temp accounts unlock it by linking Minecraft; for a verified
    // account it means an admin switched this permission off
    showToast(_isRestricted()
      ? "Link a Minecraft account in Settings to unlock this"
      : "An admin has turned this off for your account");
    return false;
  }
  return true;
}

// ── Chat Tab ─────────────────────────────────────────────────────────────────

function initChatTab() {
  const root = document.getElementById("chat-root");
  if (!root) return;

  root.innerHTML = `
    <div class="chat-layout">
      <div class="chat-sidebar" id="chat-sidebar">
        <div class="chat-sidebar-section">
          <button class="chat-ch-btn ${currentChannel === "general" ? "active" : ""}" data-ch="general" id="chat-general-btn"># General</button>
          <button class="chat-ch-btn ${currentChannel === "announcements" ? "active" : ""}" data-ch="announcements" id="chat-announce-btn"># Announcements</button>
        </div>
        ${chatToken ? `
        <div class="chat-sidebar-section" id="chat-dm-section" style="display:none">
          <div class="chat-sidebar-label">Direct Messages</div>
          <div id="chat-dm-channels"></div>
        </div>
        <div class="chat-sidebar-section" id="chat-admin-dm-section" style="display:none">
          <div class="chat-sidebar-label">Admin DMs</div>
          <div id="chat-admin-dm-channels"></div>
        </div>
        ${(!chatPerms || chatPerms.can_dm !== false) ? `<button class="btn btn-secondary" id="btn-new-dm" style="font-size:0.75rem;padding:3px 8px;margin-top:8px;width:100%">+ New DM</button>` : ""}` : ""}
      </div>
      <div class="chat-main">
        <div class="chat-channel-header" id="chat-channel-header"># general</div>
        <div class="chat-discord-bar" id="chat-discord-bar" style="display:none"></div>
        <div id="chat-messages" class="chat-messages"></div>
        <div class="chat-readonly-note" id="chat-readonly-note" style="display:none">
          Read-only: server news, version upgrades, mod changes and admin updates.
        </div>
        <div id="poll-maker-slot"></div>
        <div id="chat-compose" style="display:flex;gap:8px;margin-top:8px">
          <input type="text" id="chat-input"
            placeholder="${chatToken ? "Message #general" : "Log in to chat"}"
            style="flex:1" maxlength="500" autocomplete="off"
            ${chatToken ? "" : "readonly"}>
          ${chatToken && !_isRestricted() ? `<button class="btn btn-secondary chat-poll-btn" id="chat-poll-btn" title="Make a poll (shows on Discord too)">📊</button>` : ""}
          <button class="btn btn-primary" id="chat-send-btn">
            ${chatToken ? "Send" : "Log in"}
          </button>
        </div>
      </div>
    </div>`;

  document.getElementById("chat-general-btn")?.addEventListener("click", () => switchChannel("general"));
  document.getElementById("chat-announce-btn")?.addEventListener("click", () => switchChannel("announcements"));
  _loadDynamicChannels();
  _loadDiscordInfo();

  const sendBtn = document.getElementById("chat-send-btn");
  const input   = document.getElementById("chat-input");

  if (chatToken) {
    sendBtn.addEventListener("click", sendMessage);
    input.addEventListener("keydown", e => { if (e.key === "Enter") sendMessage(); });
    document.getElementById("btn-new-dm")?.addEventListener("click", _showNewDmPicker);
    document.getElementById("chat-poll-btn")?.addEventListener("click", togglePollMaker);
  } else {
    sendBtn.addEventListener("click", openLoginModal);
    input.addEventListener("click",   openLoginModal);
  }

  lastMsgTs = 0;
  switchChannel(currentChannel);
  if (chatPollTimer) clearInterval(chatPollTimer);
  chatPollTimer = setInterval(() => fetchMessages(), 3000);
  _startChatSSE();
}

function _startChatSSE() {
  if (!window.EventSource) return;
  if (_chatSSE) { _chatSSE.close(); _chatSSE = null; }
  _chatSSE = new EventSource(`${API_BASE}/api/events?channels=chat,chat_delete,chat_edit,poll`);
  _chatSSE.addEventListener("poll", e => {
    try { _pollUpdated(JSON.parse(e.data)); } catch (err) { /* ignore bad JSON */ }
  });
  const _onPrivate = () => currentChannel.startsWith("dm");   // dm: and dm-admin:
  _chatSSE.addEventListener("chat", e => {
    try {
      const msg = JSON.parse(e.data);
      // Private channels only get a content-free ping; fetch through the API
      if (msg.private ? _onPrivate() : msg.channel === currentChannel) fetchMessages();
    } catch (err) { /* ignore bad JSON */ }
  });
  // A message was deleted or edited (Discord bridge): redraw the channel
  const _redraw = e => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.private ? _onPrivate() : msg.channel === currentChannel) switchChannel(currentChannel);
    } catch (err) { /* ignore bad JSON */ }
  };
  _chatSSE.addEventListener("chat_delete", _redraw);
  _chatSSE.addEventListener("chat_edit", _redraw);
  _chatSSE.onopen = () => {
    clearInterval(chatPollTimer);
    chatPollTimer = setInterval(() => fetchMessages(), 30000);
  };
  _chatSSE.onerror = () => {
    clearInterval(chatPollTimer);
    chatPollTimer = setInterval(() => fetchMessages(), 3000);
  };
}

async function _loadDynamicChannels() {
  if (!chatToken) return;
  try {
    const r = await fetch(`${API_BASE}/api/chat/channels`, {
      headers: { "X-Chat-Token": chatToken },
    });
    if (!r.ok) return;
    _channelList = await r.json();

    const dmChannels = _channelList.filter(c => c.type === "dm");
    const adminDmChannels = _channelList.filter(c => c.type === "dm-admin");

    const dmSection = document.getElementById("chat-dm-section");
    const dmEl = document.getElementById("chat-dm-channels");
    if (dmChannels.length && dmEl && dmSection) {
      dmSection.style.display = "";
      dmEl.innerHTML = dmChannels.map(ch =>
        `<button class="chat-ch-btn ${ch.id === currentChannel ? "active" : ""}" data-ch="${escHtml(ch.id)}">@ ${escHtml(ch.name)}</button>`
      ).join("");
      dmEl.querySelectorAll(".chat-ch-btn").forEach(btn => {
        btn.addEventListener("click", () => switchChannel(btn.dataset.ch));
      });
    }

    const adminSection = document.getElementById("chat-admin-dm-section");
    const adminEl = document.getElementById("chat-admin-dm-channels");
    if (adminDmChannels.length && adminEl && adminSection) {
      adminSection.style.display = "";
      adminEl.innerHTML = adminDmChannels.map(ch => {
        const icon = ch.type === "dm-admin" ? "📬" : "@";
        return `<button class="chat-ch-btn ${ch.id === currentChannel ? "active" : ""}" data-ch="${escHtml(ch.id)}">${icon} ${escHtml(ch.name)}</button>`;
      }).join("");
      adminEl.querySelectorAll(".chat-ch-btn").forEach(btn => {
        btn.addEventListener("click", () => switchChannel(btn.dataset.ch));
      });
    }
  } catch (e) {}
}

function switchChannel(channelId) {
  currentChannel = channelId;
  lastMsgTs = 0;
  _renderDiscordBar();

  // Update active states
  document.querySelectorAll("#chat-sidebar .chat-ch-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.ch === channelId);
  });

  // Update header
  const header = document.getElementById("chat-channel-header");
  if (header) {
    const ch = _channelList.find(c => c.id === channelId);
    if (channelId.startsWith("dm:")) {
      header.textContent = `@ ${ch ? ch.name : channelId}`;
    } else if (channelId.startsWith("dm-admin:")) {
      header.textContent = `📬 ${ch ? ch.name : "Admin DMs"}`;
    } else {
      header.textContent = `# ${ch ? ch.name : channelId}`;
    }
  }

  // Update input placeholder
  const input = document.getElementById("chat-input");
  if (input && chatToken) {
    if (channelId.startsWith("dm:")) {
      const ch = _channelList.find(c => c.id === channelId);
      input.placeholder = `Message ${ch ? ch.name : "DM"}`;
    } else if (channelId.startsWith("dm-admin:")) {
      input.placeholder = "Message admins…";
    } else {
      input.placeholder = `Message #${channelId}`;
    }
  }

  // #announcements is a read-only log: no composer
  const readOnly = channelId === "announcements";
  const compose = document.getElementById("chat-compose");
  const note = document.getElementById("chat-readonly-note");
  if (compose) compose.style.display = readOnly ? "none" : "flex";
  // Player polls live in #general only
  const pollBtn = document.getElementById("chat-poll-btn");
  if (pollBtn) pollBtn.style.display = channelId === "general" ? "" : "none";
  if (channelId !== "general") document.getElementById("poll-maker")?.remove();
  if (note) note.style.display = readOnly ? "" : "none";

  // Clear and reload messages
  const container = document.getElementById("chat-messages");
  if (container) container.innerHTML = "";
  fetchMessages();
}

// ── New DM picker ────────────────────────────────────────────────────────────

function _showNewDmPicker() {
  if (!checkPerm("can_dm")) return;

  const existing = document.getElementById("new-dm-picker");
  if (existing) { existing.remove(); return; }

  const sidebar = document.getElementById("chat-sidebar");
  if (!sidebar) return;

  const picker = document.createElement("div");
  picker.id = "new-dm-picker";
  picker.className = "new-dm-picker";
  picker.innerHTML = `
    <input type="text" id="new-dm-search" placeholder="Search users…" autocomplete="off"
      style="width:100%;font-size:0.82rem;margin-bottom:6px">
    <div id="new-dm-results" style="max-height:120px;overflow-y:auto"></div>`;
  sidebar.appendChild(picker);

  const search = document.getElementById("new-dm-search");
  search.focus();
  _filterNewDmResults("");
  search.addEventListener("input", e => _filterNewDmResults(e.target.value));
  search.addEventListener("keydown", e => {
    if (e.key === "Escape") picker.remove();
  });
  document.addEventListener("click", function closePicker(e) {
    if (!picker.contains(e.target) && e.target.id !== "btn-new-dm") {
      picker.remove();
      document.removeEventListener("click", closePicker);
    }
  });
}

function _filterNewDmResults(filter) {
  const el = document.getElementById("new-dm-results");
  if (!el || !_usernameCache) return;
  const lower = filter.toLowerCase();
  const self = chatUser ? chatUser.toLowerCase() : "";
  const matches = _usernameCache.filter(u => {
    if (u.toLowerCase() === self) return false;
    return !lower || u.toLowerCase().includes(lower);
  });
  el.innerHTML = matches.map(u =>
    `<div class="new-dm-item" data-user="${escHtml(u.toLowerCase())}">
      <img src="https://mc-heads.net/avatar/${encodeURIComponent(u)}/18" width="18" height="18"
        style="border-radius:3px" onerror="this.style.display='none'">
      ${escHtml(u)}</div>`
  ).join("") || `<div style="color:var(--muted);font-size:0.82rem;padding:4px">No users found</div>`;
  el.querySelectorAll(".new-dm-item").forEach(item => {
    item.addEventListener("click", async () => {
      const target = item.dataset.user;
      try {
        const r = await fetch(`${API_BASE}/api/chat/dm-start/${encodeURIComponent(target)}`, {
          headers: { "X-Chat-Token": chatToken },
        });
        if (!r.ok) throw new Error((await r.json()).detail || r.status);
        const d = await r.json();
        document.getElementById("new-dm-picker")?.remove();
        // Add channel to list if not present
        const info = _usernameCache.find(u => u.toLowerCase() === target) || target;
        if (!_channelList.find(c => c.id === d.channel)) {
          _channelList.push({ id: d.channel, name: info, type: "dm" });
        }
        await _loadDynamicChannels();
        switchChannel(d.channel);
      } catch (e) {
        alert("Failed: " + e.message);
      }
    });
  });
}

// ── Messages ─────────────────────────────────────────────────────────────────

// One fetch at a time: sendMessage and the SSE ping often fire together, and
// two overlapping fetches with the same `since` would both append the message.
let _fetchInFlight = null, _fetchAgain = false;
async function fetchMessages() {
  if (_fetchInFlight) { _fetchAgain = true; return _fetchInFlight; }
  _fetchInFlight = (async () => {
    try {
      do { _fetchAgain = false; await _fetchMessagesOnce(); } while (_fetchAgain);
    } finally { _fetchInFlight = null; }
  })();
  return _fetchInFlight;
}

async function _fetchMessagesOnce() {
  const container = document.getElementById("chat-messages");
  if (!container) { clearInterval(chatPollTimer); return; }
  const channelAtStart = currentChannel;
  const headers = {};
  if (chatToken) headers["X-Chat-Token"] = chatToken;
  try {
    const r = await fetch(`${API_BASE}/api/chat/messages?channel=${encodeURIComponent(currentChannel)}&since=${lastMsgTs}&limit=50`, { headers });
    if (!r.ok) return;
    const msgs = await r.json();
    if (!msgs.length || currentChannel !== channelAtStart) return;
    const atBottom = container.scrollHeight - container.scrollTop <= container.clientHeight + 40;
    msgs.forEach(m => {
      if ((m.ts || 0) <= lastMsgTs) return;   // already shown
      lastMsgTs = Math.max(lastMsgTs, m.ts || 0);
      container.appendChild(buildMsgEl(m));
    });
    if (atBottom) container.scrollTop = container.scrollHeight;
  } catch (e) {}
}

// ── Discord bridge ────────────────────────────────────────────────────────────

let _discordInfo = null;

async function _loadDiscordInfo() {
  try {
    if (!_discordInfo) {
      const r = await fetch(`${API_BASE}/api/chat/discord-info`);
      if (!r.ok) return;
      _discordInfo = await r.json();
    }
    _renderDiscordBar();
  } catch (e) {}
}

function _renderDiscordBar() {
  const bar = document.getElementById("chat-discord-bar");
  if (!bar || !_discordInfo || !_discordInfo.enabled) return;
  const show = currentChannel === "general";
  bar.style.display = show ? "" : "none";
  if (!show || bar.childElementCount) return;
  const label = document.createElement("span");
  label.textContent = "#general is linked with our Discord server";
  bar.appendChild(label);
  if (_discordInfo.invite_url) {
    const a = document.createElement("a");
    a.href = _discordInfo.invite_url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = "Join on Discord →";
    bar.appendChild(a);
  }
}

/** A message that came from Discord. Built with DOM APIs, never innerHTML:
 *  Discord names and text are arbitrary. */
function _buildDiscordMsgEl(m) {
  const div = document.createElement("div");
  div.className = "chat-msg chat-from-discord";
  const img = document.createElement("img");
  img.className = "chat-avatar";
  img.width = img.height = 20;
  img.alt = "";
  if (m.linked_user && m.mc_username) {
    // Linked to a web account: same avatar as their web messages
    img.src = `${API_BASE}/api/chat/avatar/${encodeURIComponent(m.mc_username.toLowerCase())}`;
    img.onerror = () => { img.onerror = null; img.src = `https://mc-heads.net/avatar/${encodeURIComponent(m.uuid || m.mc_username)}/20`; };
  } else {
    img.src = /^https:\/\/(cdn|media)\.discordapp\.(com|net)\//.test(m.avatar_url || "")
      ? m.avatar_url : "https://cdn.discordapp.com/embed/avatars/0.png";
  }
  const badge = document.createElement("span");
  badge.className = "chat-discord-badge";
  badge.textContent = "Discord";
  badge.title = "Sent from Discord";
  const name = document.createElement("span");
  name.className = "chat-name chat-name-other";
  name.textContent = m.username || "Discord user";
  const text = document.createElement("span");
  text.className = "chat-text";
  text.style.whiteSpace = "pre-wrap";
  text.textContent = m.text + (m.edited ? " (edited)" : "");
  const ts = document.createElement("span");
  ts.className = "chat-ts";
  ts.textContent = m.ts ? new Date(m.ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  div.append(img, badge, name, text, ts);
  return div;
}

// Links in automated posts (e.g. the version announcement's Mods-tab link).
// Runs on already-escaped text. Links to this site stay in the tab, so
// "#mods" just switches tabs; anything else opens a new tab.
function _linkify(escaped) {
  return escaped.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)]/g, url => {
    let same = false;
    try { same = new URL(url.replace(/&amp;/g, "&")).origin === location.origin; } catch (e) { /* leave as text */ }
    return `<a href="${url}"${same ? "" : ' target="_blank" rel="noopener"'} style="color:var(--accent)">${url}</a>`;
  });
}

function buildMsgEl(m) {
  if (m.kind === "poll") return _buildPollCard(m);
  if (m.source === "discord") return _buildDiscordMsgEl(m);
  const div = document.createElement("div");

  if (m.kind === "system") {
    div.className = "chat-msg chat-system";
    div.textContent = m.text;
    return div;
  }

  if (m.kind === "automated") {
    div.className = "chat-msg chat-automated";
    const ts = m.ts ? new Date(m.ts * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
    div.innerHTML =
      `<span class="chat-auto-badge">AUTO</span> ` +
      `<span class="chat-text" style="white-space:pre-wrap">${_linkify(escHtml(m.text))}</span>` +
      `<span class="chat-ts">${ts}</span>`;
    if (m.images && m.images.length) {
      const row = document.createElement("div");
      row.className = "chat-images";
      for (const name of m.images) {
        const src = `${API_BASE}/api/community/updates/image/${encodeURIComponent(name)}`;
        const im = document.createElement("img");
        im.src = src; im.alt = ""; im.loading = "lazy";
        im.onclick = () => openImageLightbox(src);
        im.onerror = () => im.remove();
        row.appendChild(im);
      }
      div.appendChild(row);
    }
    return div;
  }

  div.className = "chat-msg";
  const ts = m.ts ? new Date(m.ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  const mcName = m.mc_username || m.username;
  // Own messages read mint, everyone else diamond-blue (per the design system)
  const isMe = chatUser && mcName.toLowerCase() === chatUser.toLowerCase();
  const avatarSrc = `${API_BASE}/api/chat/avatar/${encodeURIComponent(mcName.toLowerCase())}`;
  const fallbackSrc = `https://mc-heads.net/avatar/${encodeURIComponent(m.uuid || m.username)}/20`;
  // Built with DOM calls: names and UUIDs never go through HTML or inline JS
  const img = document.createElement("img");
  img.src = avatarSrc; img.alt = ""; img.width = 20; img.height = 20;
  img.className = "chat-avatar";
  img.onerror = () => { img.onerror = null; img.src = fallbackSrc; };
  const name = document.createElement("span");
  name.className = "chat-name" + (isMe ? "" : " chat-name-other");
  name.textContent = m.username;
  const text = document.createElement("span");
  text.className = "chat-text"; text.textContent = m.text;
  const time = document.createElement("span");
  time.className = "chat-ts"; time.textContent = ts;
  div.append(img, name, text, time);
  return div;
}

async function sendMessage() {
  const input = document.getElementById("chat-input");
  const text  = input?.value.trim();
  if (!text || !chatToken) return;
  input.disabled = true;
  try {
    const r = await fetch(`${API_BASE}/api/chat/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chat-Token": chatToken },
      body: JSON.stringify({ text, channel: currentChannel }),
    });
    if (!r.ok) {
      const d = await r.json();
      if (r.status === 401) {
        chatToken = null; chatUser = null;
        localStorage.removeItem(CHAT_TOKEN_KEY);
        localStorage.removeItem(CHAT_USER_KEY);
        updateHeaderUser();
        initChatTab();
        openLoginModal();
        const alertEl = document.getElementById("login-alert");
        if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">Session expired — please log in again.</div>`;
        return;
      }
      if (r.status === 403) {
        showToast(d.detail || "Permission denied");
        return;
      }
      throw new Error(d.detail || r.status);
    }
    input.value = "";
    await fetchMessages();
    // Refresh channels if this was a new DM
    if (currentChannel.startsWith("dm:") || currentChannel.startsWith("dm-admin:")) {
      _loadDynamicChannels();
    }
  } catch (e) {
    const container = document.getElementById("chat-messages");
    if (container) {
      const err = document.createElement("div");
      err.className = "chat-msg chat-system";
      err.style.color = "var(--red)";
      err.textContent = "Send failed: " + e.message;
      container.appendChild(err);
    }
  } finally {
    if (input) input.disabled = false;
    input?.focus();
  }
}

// ── Settings: Account ────────────────────────────────────────────────────────

function updateSettingsAccount() {
  const loggedIn   = document.getElementById("settings-logged-in");
  const loggedOut  = document.getElementById("settings-logged-out");
  if (!loggedIn || !loggedOut) return;
  if (chatToken && chatUser) {
    loggedOut.style.display = "none";
    loggedIn.style.display  = "";

    const restricted = _isRestricted();

    // Show/hide full settings based on restriction
    const fieldsToToggle = [
      "acct-field-display-name",
      "acct-field-new-password",
      "acct-field-confirm-password",
      "acct-field-current-password",
      "acct-save-btn",
      "acct-field-avatar",
    ];
    fieldsToToggle.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = restricted ? "none" : "";
    });

    // Expiry notice for temp/unverified accounts
    const notice = document.getElementById("acct-temp-notice");
    if (notice) {
      if (restricted && chatTempSince) {
        const expiryTs  = chatTempSince + 7 * 86400;
        const countdown = fmtCountdown(expiryTs);
        const expired   = countdown === "expired";
        notice.innerHTML =
          `<div class="alert alert-err" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">` +
          `<span>⏱ Temporary account</span>` +
          `<strong style="font-size:1.05rem;font-variant-numeric:tabular-nums">${countdown}</strong>` +
          `<span>${expired ? "— account will be deleted soon" : "remaining"}</span>` +
          `</div>`;
        notice.style.display = "";
      } else if (restricted) {
        notice.innerHTML = `<div class="alert alert-err">⏱ Temporary account. Link a Minecraft account to keep access.</div>`;
        notice.style.display = "";
      } else {
        notice.style.display = "none";
      }
    }

    const nameInput = document.getElementById("acct-display-name");
    if (nameInput) nameInput.placeholder = chatUser;

    const mcLinkEl = document.getElementById("mc-link-display");
    if (mcLinkEl) {
      if (chatAuthorized) {
        mcLinkEl.innerHTML =
          `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">` +
          `<img src="https://mc-heads.net/avatar/${encodeURIComponent(chatUser)}/32" ` +
          `width="32" height="32" style="border-radius:4px" onerror="this.style.display='none'">` +
          `<span style="font-weight:600">${escHtml(chatUser)}</span>` +
          `<button class="btn btn-secondary" style="font-size:0.78rem;padding:3px 10px" onclick="openMcLinkModal()">Change</button>` +
          `</div>`;
      } else {
        mcLinkEl.innerHTML =
          `<div class="alert alert-err" style="margin-bottom:8px">No Minecraft account linked — you can't start/stop the server, vote, or send DMs.</div>` +
          `<button class="btn btn-primary" style="font-size:0.85rem" onclick="openMcLinkModal()">Link Minecraft Account</button>`;
      }
    }
  } else {
    loggedIn.style.display  = "none";
    loggedOut.style.display = "";
  }
  if (typeof updateSteamDeckSection === "function") updateSteamDeckSection();
  updateDiscordLinkSection();
}

// ── Settings: Personal notifications ─────────────────────────────────────────
// Every type is trinary: On / Off / If On Server (fires only while your
// linked MC account is online on the server).

async function saveAccountSettings() {
  if (!chatToken) return;
  const alertEl = document.getElementById("acct-alert");

  const display  = document.getElementById("acct-display-name")?.value.trim() || null;
  const newPw    = document.getElementById("acct-new-password")?.value || null;
  const confPw   = document.getElementById("acct-confirm-password")?.value || null;

  const curPw    = document.getElementById("acct-current-password")?.value || "";

  if (newPw && newPw !== confPw) {
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">Passwords do not match.</div>`;
    return;
  }
  if (newPw && !curPw) {
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">Enter your current password to change it.</div>`;
    return;
  }

  const body = {};
  if (display !== null) body.display_name = display || null;
  if (newPw) { body.password = newPw; body.current_password = curPw; }

  try {
    const r = await fetch(`${API_BASE}/api/chat/account`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Chat-Token": chatToken },
      body: JSON.stringify(body),
    });
    if (!r.ok) { const d = await r.json(); throw new Error(d.detail || r.status); }
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-ok">${newPw
      ? "Password changed. Other devices were logged out." : "Settings saved."}</div>`;
    setTimeout(() => { if (alertEl) alertEl.innerHTML = ""; }, 3000);
    if (newPw) {
      ["acct-new-password", "acct-confirm-password", "acct-current-password"]
        .forEach(id => { document.getElementById(id).value = ""; });
    }
  } catch (e) {
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">${escHtml(e.message)}</div>`;
  }
}

async function uploadAvatar() {
  if (!chatToken) return;
  const input   = document.getElementById("acct-avatar-input");
  const alertEl = document.getElementById("acct-alert");
  const file    = input?.files[0];
  if (!file) return;
  const fd = new FormData();
  fd.append("file", file);
  try {
    const r = await fetch(`${API_BASE}/api/chat/avatar`, {
      method: "POST",
      headers: { "X-Chat-Token": chatToken },
      body: fd,
    });
    if (!r.ok) { const d = await r.json(); throw new Error(d.detail || r.status); }
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-ok">Avatar updated.</div>`;
    setTimeout(() => { if (alertEl) alertEl.innerHTML = ""; }, 3000);
    const avatarEl = document.getElementById("header-avatar");
    if (avatarEl) {
      avatarEl.src = `${API_BASE}/api/chat/avatar/${encodeURIComponent(chatUser.toLowerCase())}?t=${Date.now()}`;
    }
  } catch (e) {
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">${escHtml(e.message)}</div>`;
  }
}

// ── MC link modal ─────────────────────────────────────────────────────────────

function openMcLinkModal() {
  const modal = document.getElementById("mc-link-modal");
  if (!modal) return;
  modal.style.display = "flex";
  const alertEl = document.getElementById("mc-link-alert");
  if (alertEl) alertEl.innerHTML = "";
  const input = document.getElementById("mc-link-username");
  if (input) { input.value = ""; input.focus(); }
}

function closeMcLinkModal() {
  const modal = document.getElementById("mc-link-modal");
  if (modal) modal.style.display = "none";
}

async function submitMcLink() {
  const username = document.getElementById("mc-link-username")?.value.trim();
  const alertEl  = document.getElementById("mc-link-alert");
  if (!username) {
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">Enter a username.</div>`;
    return;
  }

  const btn = document.getElementById("mc-link-submit-btn");
  btn.disabled = true;
  btn.textContent = "Checking…";

  try {
    const r = await fetch(`${API_BASE}/api/chat/lookup/${encodeURIComponent(username)}`);
    const d = await r.json();
    closeMcLinkModal();

    if (d.found === true) {
      // Show UUID confirm before linking
      const modal   = document.getElementById("uuid-confirm-modal");
      const headImg = document.getElementById("uuid-confirm-head");
      const nameEl  = document.getElementById("uuid-confirm-name");
      if (headImg) headImg.src = `https://mc-heads.net/avatar/${encodeURIComponent(d.name)}/64`;
      if (nameEl)  nameEl.textContent = d.name;
      if (modal)   modal.style.display = "flex";

      document.getElementById("uuid-confirm-yes").onclick = async () => {
        modal.style.display = "none";
        await _saveMcLink(d.name, d.uuid);
      };
      document.getElementById("uuid-confirm-no").onclick = () => {
        modal.style.display = "none";
        openMcLinkModal();
      };
    } else {
      if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">${escHtml(username)} has no linked Java account.</div>`;
      openMcLinkModal();
    }
  } catch (e) {
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">Lookup failed: ${escHtml(e.message)}</div>`;
    openMcLinkModal();
  } finally {
    btn.disabled = false;
    btn.textContent = "Verify & Link";
  }
}

async function _saveMcLink(mc_username, uuid) {
  try {
    const r = await fetch(`${API_BASE}/api/chat/mc-link`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Chat-Token": chatToken },
      body: JSON.stringify({ mc_username, uuid }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || r.status);
    // Update local state — role cleared server-side when MC account is linked
    chatUser       = d.username;
    chatPerms      = d.permissions;
    chatAuthorized = true;
    chatRole       = d.role ?? null;
    chatTempSince  = null;
    localStorage.setItem(CHAT_USER_KEY, chatUser);
    localStorage.setItem("mc_chat_perms", JSON.stringify(chatPerms));
    localStorage.setItem("mc_chat_authorized", "true");
    localStorage.setItem("mc_chat_role", chatRole || "");
    localStorage.setItem("mc_chat_temp_since", "");
    updateHeaderUser();
    updateSettingsAccount();  // re-render settings immediately — no page reload needed
    initChatTab();            // re-render channel list to show all channels
    showToast("Minecraft account linked!");
  } catch (e) {
    openMcLinkModal();
    const alertEl = document.getElementById("mc-link-alert");
    if (alertEl) alertEl.innerHTML = `<div class="alert alert-err">${escHtml(e.message)}</div>`;
  }
}


// ── Discord account link (Settings → Discord) ────────────────────────────────

let _discordLinkPoll = null;

async function updateDiscordLinkSection() {
  const sec = document.getElementById("sec-discord");
  const root = document.getElementById("discord-link-root");
  if (!sec || !root) return;
  if (_discordInfo === null) await _loadDiscordInfo();
  if (!_discordInfo || !_discordInfo.enabled) { sec.style.display = "none"; return; }
  sec.style.display = "";
  root.replaceChildren();
  if (!chatToken) {
    const a = document.createElement("a");
    a.href = "javascript:void(0)"; a.style.color = "var(--accent)"; a.textContent = "Log in";
    a.addEventListener("click", openLoginModal);
    root.append(a, " to link your Discord account.");
    return;
  }
  let st;
  try {
    const r = await fetch(`${API_BASE}/api/chat/discord-link`, { headers: { "X-Chat-Token": chatToken } });
    if (!r.ok) return;
    st = await r.json();
  } catch (e) { return; }
  _renderDiscordLink(root, st);
}

function _renderDiscordLink(root, st, code) {
  root.replaceChildren();
  const p = (txt) => { const el = document.createElement("p"); el.style.margin = "0 0 10px"; el.textContent = txt; return el; };
  if (st.linked) {
    clearInterval(_discordLinkPoll); _discordLinkPoll = null;
    const line = p("");
    line.append("✅ Linked to ");
    const b = document.createElement("strong"); b.textContent = st.discord_name || "your Discord account";
    line.append(b, ". Your messages from Discord show under your website name, and you can use /start there.");
    const btn = document.createElement("button");
    btn.className = "btn btn-secondary"; btn.style.fontSize = "0.82rem"; btn.textContent = "Unlink Discord";
    btn.addEventListener("click", async () => {
      if (!confirm("Unlink your Discord account?")) return;
      await fetch(`${API_BASE}/api/chat/discord-link`, { method: "DELETE", headers: { "X-Chat-Token": chatToken } });
      updateDiscordLinkSection();
    });
    root.append(line, btn);
    return;
  }
  root.append(p("Link your Discord account so your Discord messages show under your website name, and so you can start the server with /start in Discord."));
  if (code) {
    const box = document.createElement("div");
    box.style.cssText = "display:flex;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap";
    const c = document.createElement("code");
    c.textContent = code;
    c.style.cssText = "font-size:1.4rem;letter-spacing:0.2em;padding:4px 10px;background:var(--surface2,#222);border-radius:6px";
    const cmd = `/link code:${code}`;
    const copy = document.createElement("button");
    copy.className = "btn btn-secondary"; copy.style.fontSize = "0.8rem"; copy.textContent = "Copy /link command";
    copy.addEventListener("click", () => {
      navigator.clipboard?.writeText(cmd).then(() => showToast("Copied — paste it in Discord", "ok"));
    });
    box.append(c, copy);
    root.append(box, p("In any channel on our Discord server, type /link and paste this code. It works once and expires in 10 minutes. This page updates when it's done."));
    clearInterval(_discordLinkPoll);
    const until = Date.now() + 10 * 60 * 1000;
    _discordLinkPoll = setInterval(async () => {
      if (Date.now() > until || !document.getElementById("discord-link-root")) {
        clearInterval(_discordLinkPoll); _discordLinkPoll = null; return;
      }
      try {
        const r = await fetch(`${API_BASE}/api/chat/discord-link`, { headers: { "X-Chat-Token": chatToken } });
        if (r.ok && (await r.json()).linked) updateDiscordLinkSection();
      } catch (e) {}
    }, 5000);
  }
  const btn = document.createElement("button");
  btn.className = "btn btn-primary"; btn.style.fontSize = "0.85rem";
  btn.textContent = code ? "Get a new code" : "Link Discord";
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const r = await fetch(`${API_BASE}/api/chat/discord-link`, { method: "POST", headers: { "X-Chat-Token": chatToken } });
      const d = await r.json();
      if (!r.ok) { showToast(d.detail || "Couldn't get a code", "err"); return; }
      _renderDiscordLink(root, { linked: false }, d.code);
    } catch (e) { showToast("Couldn't get a code", "err"); }
    finally { btn.disabled = false; }
  });
  root.append(btn);
  if (_discordInfo.invite_url) {
    const a = document.createElement("a");
    a.href = _discordInfo.invite_url; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.style.cssText = "margin-left:12px;color:var(--accent)"; a.textContent = "Not on the Discord yet? Join →";
    root.append(a);
  }
}


// ── Sign up / link from Discord (/register link: ?discord_signup=<token>) ────
// ── and password reset (/resetpassword link: ?discord_reset=<token>) ─────────

document.addEventListener("DOMContentLoaded", () => {
  const params = new URLSearchParams(location.search);
  const param = ["discord_signup", "discord_reset"].find(p => params.get(p));
  if (!param) return;
  const token = params.get(param);
  const api = param === "discord_reset" ? "discord-reset" : "discord-signup";
  // Drop the one-time token from the address bar and history right away
  const clean = new URL(location.href);
  clean.searchParams.delete(param);
  history.replaceState(null, "", clean.pathname + clean.search + clean.hash);
  // API_BASE is picked at boot; wait for it
  const start = Date.now();
  const go = () => (typeof API_BASE === "string" && API_BASE) ? _openDiscordSignup(token, api)
    : (Date.now() - start < 15000 ? setTimeout(go, 200) : null);
  go();
});

async function _openDiscordSignup(token, api = "discord-signup") {
  const modal = document.getElementById("discord-signup-modal");
  if (!modal) return;
  const $ = id => document.getElementById(id);
  const alertBox = $("ds-alert");
  const showErr = msg => {
    alertBox.replaceChildren();
    const d = document.createElement("div");
    d.className = "alert alert-err"; d.textContent = msg;
    alertBox.append(d);
  };
  modal.style.display = "flex";
  $("ds-cancel").onclick = () => { modal.style.display = "none"; };

  let info;
  try {
    const r = await fetch(`${API_BASE}/api/chat/${api}/${encodeURIComponent(token)}`);
    info = await r.json();
    if (!r.ok) throw new Error(info.detail || "This link doesn't work any more.");
  } catch (e) {
    $("ds-title").textContent = "Link expired";
    $("ds-body").style.display = "none";
    showErr(e.message);
    return;
  }

  const login = info.mode === "login";
  const reset = info.mode === "reset";
  $("ds-title").textContent = reset ? "Reset your password" : login ? "Log in to link Discord" : "Create your account";
  $("ds-head").src = `https://mc-heads.net/avatar/${encodeURIComponent(info.uuid || info.mc_username)}/96`;
  $("ds-name").textContent = info.username;
  $("ds-sub").textContent = reset
    ? "Pick a new password for your website account. Any other devices logged in to it will be logged out."
    : login
    ? `You already have a website account. Enter its password to link it to Discord user ${info.discord_name || ""}.`
    : `Pick a password for your website account. It will be linked to Discord user ${info.discord_name || ""}.`;
  $("ds-confirm-field").style.display = login ? "none" : "";
  $("ds-password").autocomplete = login ? "current-password" : "new-password";
  $("ds-password").placeholder = login ? "" : "At least 8 characters";
  $("ds-submit").textContent = reset ? "Save new password" : login ? "Log in and link" : "Create account";
  $("ds-password").focus();

  const submit = async () => {
    const pw = $("ds-password").value;
    if (!login) {
      if (pw.length < 8) return showErr("Password must be at least 8 characters.");
      if (pw !== $("ds-confirm").value) return showErr("The passwords don't match.");
    }
    $("ds-submit").disabled = true;
    try {
      const r = await fetch(`${API_BASE}/api/chat/${api}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password: pw }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Something went wrong.");
      modal.style.display = "none";
      onAuthSuccess(d);
      if (reset) return showToast("Password changed ✓ You're logged in.", "ok");
      showToast(d.discord_linked
        ? (login ? "Logged in and linked to Discord ✓" : "Account created and linked to Discord ✓")
        : "Logged in, but your Discord account is linked elsewhere", d.discord_linked ? "ok" : "err");
    } catch (e) {
      showErr(e.message);
    } finally {
      $("ds-submit").disabled = false;
    }
  };
  $("ds-submit").onclick = submit;
  ["ds-password", "ds-confirm"].forEach(id =>
    $(id).onkeydown = e => { if (e.key === "Enter") submit(); });
}


// Jump straight to the announcements channel (Server tab's version banner)
function openAnnouncements() {
  currentChannel = "announcements";
  document.querySelector('.tab-btn[data-tab="chat"]')?.click();
  switchChannel("announcements");
}


// ── Polls in chat (one shared tally with Discord) ────────────────────────────

const _pollCache = {};          // poll id -> latest poll JSON
const _myVotes = {};            // poll id -> option index this browser's user picked

function _buildPollCard(m) {
  const div = document.createElement("div");
  div.className = "chat-msg chat-poll-msg";
  div.dataset.pollId = m.poll_id;
  div.innerHTML = `<div class="poll-card"><div class="poll-q">🗳 ${escHtml(m.text.replace(/^🗳 Poll: /, ""))}</div><div class="poll-loading">Loading poll…</div></div>`;
  if (_pollCache[m.poll_id]) _renderPollCard(div, _pollCache[m.poll_id]);
  _fetchPoll(m.poll_id);
  return div;
}

async function _fetchPoll(id) {
  try {
    const r = await fetch(`${API_BASE}/api/community/polls/${encodeURIComponent(id)}`,
      { headers: chatToken ? { "X-Chat-Token": chatToken } : {} });
    if (r.status === 404) {
      document.querySelectorAll(`.chat-poll-msg[data-poll-id="${id}"]`).forEach(el => el.remove());
      return;
    }
    if (!r.ok) return;
    const p = await r.json();
    if (p.voted_option !== null && p.voted_option !== undefined) _myVotes[id] = p.voted_option;
    _pollUpdated(p);
  } catch (e) { /* offline: card keeps its last state */ }
}

function _pollUpdated(p) {
  _pollCache[p.id] = p;
  document.querySelectorAll(`.chat-poll-msg[data-poll-id="${p.id}"]`).forEach(el => _renderPollCard(el, p));
}

function _renderPollCard(el, p) {
  const total = p.total_votes || 0;
  const mine = _myVotes[p.id];
  const canVote = p.active && chatToken && !_isRestricted();
  const isAdmin = typeof chatRole !== "undefined" && chatRole === "admin";
  const canClose = p.active && chatToken && (isAdmin || (p.creator && p.creator === (chatUser || "").toLowerCase()));
  const lead = Math.max(0, ...p.options.map((_, i) => (p.votes[i] || {}).count || 0));
  const rows = p.options.map((opt, i) => {
    const n = (p.votes[i] || {}).count || 0;
    const pct = total ? Math.round(100 * n / total) : 0;
    const cls = ["poll-opt", mine === i ? "mine" : "", !p.active && n === lead && n > 0 ? "winner" : ""].join(" ");
    return `<button class="${cls}" data-idx="${i}" ${canVote ? "" : "disabled"}>
        <span class="poll-fill" style="width:${pct}%"></span>
        <span class="poll-label">${mine === i ? "✓ " : ""}${escHtml(opt)}</span>
        <span class="poll-num">${n} · ${pct}%</span>
      </button>`;
  }).join("");
  const hint = !p.active ? "Closed: final results"
    : !chatToken ? `<a href="javascript:void(0)" onclick="openLoginModal()">Log in</a> to vote`
    : _isRestricted() ? "Link a Minecraft account to vote"
    : "Vote here or on Discord: one vote each, change it any time";
  el.innerHTML = `
    <div class="poll-card ${p.active ? "" : "closed"}">
      <div class="poll-q">${p.active ? "🗳" : "🔒"} ${escHtml(p.question)}</div>
      <div class="poll-opts">${rows}</div>
      <div class="poll-foot">
        <span>${escHtml(p.created_by || "Admin")} · ${total} vote${total === 1 ? "" : "s"} · ${hint}</span>
        ${canClose ? `<button class="poll-close" title="End the poll">Close poll</button>` : ""}
      </div>
    </div>`;
  el.querySelectorAll(".poll-opt:not([disabled])").forEach(b =>
    b.addEventListener("click", () => _votePoll(p.id, +b.dataset.idx)));
  el.querySelector(".poll-close")?.addEventListener("click", () => _closePoll(p.id));
}

async function _votePoll(id, idx) {
  try {
    const r = await fetch(`${API_BASE}/api/community/polls/${encodeURIComponent(id)}/vote`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Chat-Token": chatToken },
      body: JSON.stringify({ option_index: idx }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { alert(d.detail || "Vote failed"); return; }
    _myVotes[id] = idx;
    _pollUpdated(d);
  } catch (e) { alert("Vote failed: " + e.message); }
}

async function _closePoll(id) {
  if (!confirm("Close this poll? Voting ends here and on Discord.")) return;
  const r = await fetch(`${API_BASE}/api/community/polls/${encodeURIComponent(id)}/close`, {
    method: "POST", headers: { "X-Chat-Token": chatToken } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { alert(d.detail || "Couldn't close the poll"); return; }
  _pollUpdated(d);
}

function togglePollMaker() {
  const existing = document.getElementById("poll-maker");
  if (existing) { existing.remove(); return; }
  const slot = document.getElementById("poll-maker-slot");
  if (!slot) return;
  const box = document.createElement("div");
  box.id = "poll-maker";
  box.className = "poll-maker";
  box.innerHTML = `
    <div class="poll-maker-head"><strong>New poll</strong><span>Posts in #general here and on Discord</span></div>
    <input type="text" id="pm-question" maxlength="300" placeholder="Ask a question…">
    <div id="pm-options"></div>
    <div class="poll-maker-actions">
      <button class="btn btn-secondary" id="pm-add">+ Option</button>
      <span class="poll-maker-err" id="pm-err"></span>
      <button class="btn btn-secondary" id="pm-cancel">Cancel</button>
      <button class="btn btn-primary" id="pm-post">Post poll</button>
    </div>`;
  slot.appendChild(box);
  const opts = box.querySelector("#pm-options");
  const addOpt = () => {
    if (opts.children.length >= 8) return;
    const i = document.createElement("input");
    i.type = "text"; i.maxLength = 100; i.className = "pm-opt";
    i.placeholder = `Option ${opts.children.length + 1}`;
    opts.appendChild(i);
    box.querySelector("#pm-add").disabled = opts.children.length >= 8;
    return i;
  };
  addOpt(); addOpt();
  box.querySelector("#pm-add").onclick = () => addOpt()?.focus();
  box.querySelector("#pm-cancel").onclick = () => box.remove();
  box.querySelector("#pm-post").onclick = async () => {
    const err = box.querySelector("#pm-err");
    const question = box.querySelector("#pm-question").value.trim();
    const options = [...opts.querySelectorAll(".pm-opt")].map(i => i.value.trim()).filter(Boolean);
    if (!question) { err.textContent = "Add a question"; return; }
    if (options.length < 2) { err.textContent = "Add at least 2 options"; return; }
    const btn = box.querySelector("#pm-post"); btn.disabled = true; err.textContent = "";
    try {
      const r = await fetch(`${API_BASE}/api/community/polls`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Chat-Token": chatToken },
        body: JSON.stringify({ question, options }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { err.textContent = r.status === 429 ? "Too many polls, try later" : (d.detail || "Couldn't post"); btn.disabled = false; return; }
      box.remove();
      fetchMessages();
    } catch (e) { err.textContent = e.message; btn.disabled = false; }
  };
  box.addEventListener("keydown", e => { if (e.key === "Escape") box.remove(); });
  box.querySelector("#pm-question").focus();
}
