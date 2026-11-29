/* Announcements — read-only automated log (poll results, mod/version/backup
   events). No composer: nothing here is ever user-written. */

let _annoInit    = false;
let _annoLastTs  = 0;
let _annoPoll    = null;
let _annoSSE     = null;

function initAnnouncementsTab() {
  const root = document.getElementById("announcements-root");
  if (!root) return;

  if (!_annoInit) {
    _annoInit = true;
    root.innerHTML = `<div id="announcements-list" class="chat-messages" style="max-height:none;min-height:200px"></div>`;
  }

  _annoLastTs = 0;
  document.getElementById("announcements-list").innerHTML = "";
  fetchAnnouncements();

  if (_annoPoll) clearInterval(_annoPoll);
  _annoPoll = setInterval(fetchAnnouncements, 30000);
  _startAnnouncementsSSE();
}

function _startAnnouncementsSSE() {
  if (!window.EventSource) return;
  if (_annoSSE) { _annoSSE.close(); _annoSSE = null; }
  _annoSSE = new EventSource(`${API_BASE}/api/events?channels=chat`);
  _annoSSE.addEventListener("chat", e => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.channel === "announcements") fetchAnnouncements();
    } catch (err) { /* ignore bad JSON */ }
  });
}

async function fetchAnnouncements() {
  const list = document.getElementById("announcements-list");
  if (!list) { clearInterval(_annoPoll); return; }
  try {
    const r = await fetch(`${API_BASE}/api/chat/messages?channel=announcements&since=${_annoLastTs}&limit=100`);
    if (!r.ok) return;
    const msgs = await r.json();
    if (!msgs.length) {
      if (!list.childElementCount) list.innerHTML = `<span style="color:var(--muted)">No announcements yet.</span>`;
      return;
    }
    // Newest first — this is a log to skim, not a conversation to scroll to the bottom of.
    // msgs arrives oldest→newest; inserting each at the top in that order
    // leaves the newest one on top last, i.e. overall newest-first.
    msgs.forEach(m => {
      if ((m.ts || 0) <= _annoLastTs) return;   // already shown (overlapping fetches)
      _annoLastTs = Math.max(_annoLastTs, m.ts || 0);
      list.insertBefore(buildMsgEl(m), list.firstChild);
    });
  } catch (e) {}
}
