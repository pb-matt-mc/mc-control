/* Community tab: polls, updates, suggestions */

let _communityLoaded = false;

function _communityCardStyle(bg, border) {
  if (!bg && !border) return "";
  const parts = [];
  if (bg) parts.push(`background:${bg}`);
  if (border) parts.push(`border-color:${border}`);
  return ` style="${parts.join(";")}"`;
}

// ── Init ──────────────────────────────────────────────────────────────────────

function initCommunityTab() {
  _setupSuggestionForms();
  loadCommunityPolls();
  loadCommunityUpdates();
  _updateSuggestLoginNote();
  if (typeof loadNotifyInfo === "function") loadNotifyInfo();
}

function _updateSuggestLoginNote() {
  const note = document.getElementById("suggest-login-note");
  if (!note) return;
  if (chatToken) {
    note.style.display = "none";
  } else {
    note.style.display = "";
  }
}

// ── Polls ─────────────────────────────────────────────────────────────────────

async function loadCommunityPolls() {
  const el = document.getElementById("community-polls");
  if (!el) return;
  try {
    const r = await fetch(`${API_BASE}/api/community/polls`, {
      headers: chatToken ? { "X-Chat-Token": chatToken } : {},
    });
    if (!r.ok) throw new Error(r.status);
    const polls = await r.json();
    if (!polls.length) {
      el.innerHTML = (window.themeEmptySprite ? themeEmptySprite() : "") + `<span style="color:var(--muted)">No ongoing polls.</span>`;
      el.dataset.empty = "1";
      return;
    }
    delete el.dataset.empty;
    el.innerHTML = polls.map(p => _renderPoll(p)).join("");
    // Attach vote listeners
    el.querySelectorAll(".poll-vote-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        if (!chatToken) { openLoginModal(); return; }
        const pollId = btn.dataset.poll;
        const idx    = parseInt(btn.dataset.idx, 10);
        castVote(pollId, idx);
      });
    });
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">Failed to load polls: ${escHtml(e.message)}</span>`;
  }
}

function _renderPoll(p) {
  const totalVotes = p.total_votes || 0;
  const optionsHtml = p.options.map((opt, i) => {
    const vd       = p.votes[String(i)] || { count: 0 };
    const count    = vd.count || 0;
    const pct      = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
    const voted    = p.voted_option === i;
    const voters   = (!p.anonymous && vd.voters && vd.voters.length)
      ? `<span class="poll-voters">${escHtml(vd.voters.join(", "))}</span>` : "";
    return `
      <div class="poll-option">
        <div class="poll-option-header">
          <button class="poll-vote-btn ${voted ? "voted" : ""}" data-poll="${escHtml(p.id)}" data-idx="${i}">
            ${voted ? "✓" : "○"}
          </button>
          <span class="poll-option-label">${escHtml(opt)}</span>
          <span class="poll-option-count">${count} vote${count !== 1 ? "s" : ""} (${pct}%)</span>
        </div>
        <div class="poll-bar-wrap">
          <div class="poll-bar" style="width:${pct}%"></div>
        </div>
        ${voters}
      </div>`;
  }).join("");

  const anonBadge = p.anonymous
    ? `<span class="poll-badge muted">Anonymous</span>`
    : `<span class="poll-badge">Public votes</span>`;

  const customStyle = _communityCardStyle(p.bg_color, p.border_color);

  return `
    <div class="poll-card" id="poll-${escHtml(p.id)}"${customStyle}>
      <div class="poll-question">${escHtml(p.question)}</div>
      <div class="poll-meta">${anonBadge} · ${totalVotes} total vote${totalVotes !== 1 ? "s" : ""}</div>
      <div class="poll-options">${optionsHtml}</div>
      ${!chatToken ? `<p class="poll-login-note"><a href="javascript:void(0)" onclick="openLoginModal()" style="color:var(--accent)">Log in</a> to vote</p>` : ""}
    </div>`;
}

async function castVote(pollId, optionIndex) {
  try {
    const r = await fetch(`${API_BASE}/api/community/polls/${pollId}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chat-Token": chatToken },
      body: JSON.stringify({ option_index: optionIndex }),
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { openLoginModal(); return; }
      throw new Error(d.detail || r.status);
    }
    const updated = await r.json();
    const container = document.getElementById(`poll-${pollId}`);
    if (container) {
      container.outerHTML = _renderPoll(updated);
      // Re-attach listeners for the new element
      document.querySelectorAll(".poll-vote-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          if (!chatToken) { openLoginModal(); return; }
          castVote(btn.dataset.poll, parseInt(btn.dataset.idx, 10));
        });
      });
    }
  } catch (e) {
    alert("Vote failed: " + e.message);
  }
}

// ── Updates ───────────────────────────────────────────────────────────────────

async function loadCommunityUpdates() {
  const el = document.getElementById("community-updates");
  if (!el) return;
  try {
    const r = await fetch(`${API_BASE}/api/community/updates`);
    if (!r.ok) throw new Error(r.status);
    const updates = await r.json();
    if (!updates.length) {
      el.innerHTML = (window.themeEmptySprite ? themeEmptySprite() : "") + `<span style="color:var(--muted)">No updates yet.</span>`;
      el.dataset.empty = "1";
      return;
    }
    delete el.dataset.empty;
    el.innerHTML = updates.map(u => _renderUpdate(u)).join("");
  } catch (e) {
    el.innerHTML = `<span style="color:var(--red)">Failed to load updates: ${escHtml(e.message)}</span>`;
  }
}

function _renderMarkdown(raw) {
  // Escape HTML first (XSS safety), then apply inline markdown.
  let s = String(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  // Bold before italic so **text** isn't partially consumed by *...*
  s = s.replace(/\*\*([^\n*]+?)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^\n_]+?)__/g,      "<u>$1</u>");
  s = s.replace(/\*([^\n*]+?)\*/g,      "<em>$1</em>");
  s = s.replace(/_([^\n_]+?)_/g,        "<em>$1</em>");
  return s.replace(/\n/g, "<br>");
}

function _renderUpdate(u) {
  const date   = new Date(u.created_at * 1000).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
  const pinBadge = u.pinned ? `<span class="poll-badge" style="background:var(--orange);color:#fff">📌 Pinned</span> ` : "";
  const images = u.images && u.images.length
    ? `<div class="update-images${u.images.length === 1 ? " update-images-single" : ""}">${u.images.map(fn =>
        `<img src="${API_BASE}/api/community/updates/image/${encodeURIComponent(fn)}"
              class="update-img" alt="" loading="lazy"
              onclick="openImageLightbox('${API_BASE}/api/community/updates/image/${encodeURIComponent(fn)}')">`
      ).join("")}</div>` : "";
  const customStyle = _communityCardStyle(u.bg_color, u.border_color);

  return `
    <div class="update-card"${customStyle}>
      <div class="update-header">
        <span class="update-title">${pinBadge}${escHtml(u.title)}</span>
        <span class="update-date">${date}</span>
      </div>
      ${u.description ? `<div class="update-description">${_renderMarkdown(u.description)}</div>` : ""}
      ${images}
    </div>`;
}

function openImageLightbox(src) {
  let lb = document.getElementById("img-lightbox");
  if (!lb) {
    lb = document.createElement("div");
    lb.id = "img-lightbox";
    lb.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:2000;cursor:zoom-out";
    lb.addEventListener("click", () => lb.remove());
    document.body.appendChild(lb);
  }
  lb.innerHTML = `<img src="${src}" style="max-width:90vw;max-height:90vh;border-radius:8px;box-shadow:0 4px 40px #000">`;
  lb.style.display = "flex";
}

// ── Suggestion forms ──────────────────────────────────────────────────────────

function _setupSuggestionForms() {
  const btnPoll   = document.getElementById("btn-suggest-poll");
  const btnUpdate = document.getElementById("btn-suggest-update");
  const _gatedSuggest = (type) => {
    if (!chatToken) { openLoginModal(); return; }
    if (typeof _isRestricted === "function" && _isRestricted()) { showToast("Link a Minecraft account to submit suggestions"); return; }
    _toggleSuggestForm(type);
  };
  if (btnPoll)   btnPoll.onclick   = () => _gatedSuggest("poll");
  if (btnUpdate) btnUpdate.onclick = () => _gatedSuggest("update");

  const addOpt = document.getElementById("btn-suggest-add-option");
  if (addOpt) addOpt.onclick = _addSuggestOption;

  document.getElementById("suggest-poll-options")?.addEventListener("click", e => {
    if (e.target.classList.contains("btn-remove-option")) {
      const rows = document.querySelectorAll("#suggest-poll-options .poll-option-row");
      if (rows.length > 2) e.target.closest(".poll-option-row").remove();
    }
  });

  document.getElementById("btn-suggest-poll-submit")?.addEventListener("click", submitSuggestPoll);
  document.getElementById("btn-suggest-update-submit")?.addEventListener("click", submitSuggestUpdate);
}

function _toggleSuggestForm(type) {
  const pollForm   = document.getElementById("suggest-poll-form");
  const updateForm = document.getElementById("suggest-update-form");
  if (type === "poll") {
    const open = pollForm.style.display !== "none";
    pollForm.style.display   = open ? "none" : "";
    updateForm.style.display = "none";
  } else {
    const open = updateForm.style.display !== "none";
    updateForm.style.display = open ? "none" : "";
    pollForm.style.display   = "none";
  }
}

function _addSuggestOption() {
  const container = document.getElementById("suggest-poll-options");
  if (!container) return;
  const rows = container.querySelectorAll(".poll-option-row");
  if (rows.length >= 10) return;
  const row = document.createElement("div");
  row.className = "poll-option-row";
  row.innerHTML = `<input type="text" placeholder="Option ${rows.length + 1}" maxlength="100"><button class="btn-remove-option" title="Remove">✕</button>`;
  container.appendChild(row);
}

async function submitSuggestPoll() {
  if (!chatToken) { openLoginModal(); return; }
  if (typeof _isRestricted === "function" && _isRestricted()) { showToast("Link a Minecraft account to submit suggestions"); return; }
  const alertEl  = document.getElementById("suggest-poll-alert");
  const question = document.getElementById("suggest-poll-question")?.value.trim();
  const optEls   = document.querySelectorAll("#suggest-poll-options .poll-option-row input");
  const options  = Array.from(optEls).map(i => i.value.trim()).filter(Boolean);

  if (!question) { _showSuggestAlert(alertEl, "Question is required", "err"); return; }
  if (options.length < 2) { _showSuggestAlert(alertEl, "At least 2 options required", "err"); return; }

  try {
    const r = await fetch(`${API_BASE}/api/community/suggest/poll`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chat-Token": chatToken },
      body: JSON.stringify({ question, options }),
    });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.detail || r.status); }
    _showSuggestAlert(alertEl, "Poll suggestion submitted!", "ok");
    document.getElementById("suggest-poll-question").value = "";
    document.querySelectorAll("#suggest-poll-options .poll-option-row input").forEach((inp, i) => { inp.value = ""; });
    setTimeout(() => { document.getElementById("suggest-poll-form").style.display = "none"; }, 1500);
  } catch (e) {
    _showSuggestAlert(alertEl, "Failed: " + e.message, "err");
  }
}

async function submitSuggestUpdate() {
  if (!chatToken) { openLoginModal(); return; }
  if (typeof _isRestricted === "function" && _isRestricted()) { showToast("Link a Minecraft account to submit suggestions"); return; }
  const alertEl   = document.getElementById("suggest-update-alert");
  const title     = document.getElementById("suggest-update-title")?.value.trim();
  const description = document.getElementById("suggest-update-description")?.value.trim() || "";

  if (!title) { _showSuggestAlert(alertEl, "Title is required", "err"); return; }

  try {
    const r = await fetch(`${API_BASE}/api/community/suggest/update`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chat-Token": chatToken },
      body: JSON.stringify({ title, description }),
    });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.detail || r.status); }
    _showSuggestAlert(alertEl, "Update suggestion submitted!", "ok");
    document.getElementById("suggest-update-title").value = "";
    document.getElementById("suggest-update-description").value = "";
    setTimeout(() => { document.getElementById("suggest-update-form").style.display = "none"; }, 1500);
  } catch (e) {
    _showSuggestAlert(alertEl, "Failed: " + e.message, "err");
  }
}

function _showSuggestAlert(el, msg, type) {
  if (!el) return;
  el.innerHTML = `<div class="alert alert-${type}" style="margin-bottom:8px">${escHtml(msg)}</div>`;
  if (type === "ok") setTimeout(() => { el.innerHTML = ""; }, 3000);
}


// ── Server tab header: latest version banner ─────────────────────────────────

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
