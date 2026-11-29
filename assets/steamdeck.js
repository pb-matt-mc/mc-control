/* Settings → Steam Deck: personalized player card preview + pack download.
   Depends on chat.js globals (chatToken, chatUser, chatAuthorized). */

let _deckLoadedFor = null;

function updateSteamDeckSection() {
  const out  = document.getElementById("deck-logged-out");
  const body = document.getElementById("deck-body");
  if (!out || !body) return;
  if (!(chatToken && chatUser)) {
    out.style.display = ""; body.style.display = "none";
    _deckLoadedFor = null;
    return;
  }
  out.style.display = "none"; body.style.display = "";
  if (_deckLoadedFor === chatUser) return;
  _deckLoadedFor = chatUser;
  loadSteamDeck();
}

async function loadSteamDeck() {
  const body = document.getElementById("deck-body");
  body.innerHTML = `<span class="spinner"></span>`;
  let me;
  try {
    const r = await fetch(`${API_BASE}/api/steam/me`, { headers: { "X-Chat-Token": chatToken } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    me = await r.json();
  } catch (e) {
    body.innerHTML = `<div class="alert alert-err">Couldn't reach the server: ${escHtml(e.message)}</div>`;
    _deckLoadedFor = null;
    return;
  }
  if (!me.eligible) {
    body.innerHTML =
      `<div class="alert alert-err" style="margin-bottom:8px">${escHtml(me.reason)}</div>` +
      `<button class="btn btn-primary" style="font-size:0.85rem" onclick="openMcLinkModal()">Link Minecraft Account</button>`;
    return;
  }
  const name = encodeURIComponent(me.username);
  const card = k => `${API_BASE}/api/steam/cards/${name}/${k}.png`;
  body.innerHTML = `
    <p class="deck-lede">Play from your Steam library in Gaming Mode. Press <strong>Play</strong> and it turns the
      server on, waits for it, and joins you straight in. The art below is generated from your skin.</p>
    <div class="deck-cards">
      <img class="deck-card deck-card-portrait" src="${card("portrait")}" alt="Your Steam library card"
           onclick="openImageLightbox(this.src)" onerror="this.closest('.deck-cards').classList.add('deck-cards-failed')">
      <div class="deck-card-col">
        <img class="deck-card" src="${card("wide")}" alt="" onclick="openImageLightbox(this.src)">
        <img class="deck-card" src="${card("hero")}" alt="" onclick="openImageLightbox(this.src)">
      </div>
    </div>
    <div class="deck-meta">
      Minecraft <code>${escHtml(me.mc_version || "?")}</code> · Fabric <code>${escHtml(me.loader || "?")}</code> ·
      library entry <strong>Minecraft – ${escHtml(me.username)}</strong>
    </div>
    <div id="deck-alert"></div>
    <button class="btn btn-primary" id="deck-download-btn" onclick="downloadSteamPack()">⬇ Download Steam Deck pack (~50 MB)</button>
    <details class="deck-howto">
      <summary>What's in it and how to install</summary>
      <ol>
        <li>On the Deck, switch to <strong>Desktop Mode</strong> and download the pack.</li>
        <li>Extract it, open a terminal in the folder, and run <code>bash install.sh</code>.</li>
        <li>It installs Prism Launcher if needed, a Minecraft ${escHtml(me.mc_version || "")} + Fabric instance with every
          mod, the server in your Multiplayer list, and the <strong>Minecraft – ${escHtml(me.username)}</strong> shortcut with this art.</li>
        <li>Sign in to Prism once with the Microsoft account for <strong>${escHtml(me.username)}</strong>.</li>
      </ol>
      <p>Full steps, manual Prism setup and troubleshooting are in <code>PRISM_SETUP.html</code> inside the pack.
        No password or login token goes in the pack. When the server updates, download a new pack and run
        <code>install.sh</code> again. Your worlds and settings stay.</p>
    </details>`;
}

async function downloadSteamPack() {
  const btn = document.getElementById("deck-download-btn");
  const alertEl = document.getElementById("deck-alert");
  const label = btn.textContent;
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> Building your pack…`;
  alertEl.innerHTML = "";
  try {
    const r = await fetch(`${API_BASE}/api/steam/pack`, { headers: { "X-Chat-Token": chatToken } });
    if (!r.ok) {
      let detail = `HTTP ${r.status}`;
      try { detail = (await r.json()).detail || detail; } catch (e) { /* not JSON */ }
      throw new Error(detail);
    }
    const blob = await r.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `minecraft-deck-${chatUser.toLowerCase()}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    alertEl.innerHTML = `<div class="alert alert-ok">Downloaded. Extract it on your Deck and run <code>bash install.sh</code>.</div>`;
  } catch (e) {
    alertEl.innerHTML = `<div class="alert alert-err">${escHtml(e.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}
