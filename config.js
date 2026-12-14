// Candidate API bases, tried in order at boot. First responder wins and is
// cached in sessionStorage — surviving a tunnel hostname change just means
// appending the new URL here.
const API_BASES = [
  "https://minecraftserver.tailfd0db9.ts.net", // Tailscale Funnel (primary)
];

let API_BASE = sessionStorage.getItem("mc_api_base") || API_BASES[0];

(async () => {
  // Probe the cached/primary base first; fall through the list on failure.
  // Pages fetch against API_BASE before this resolves — that's fine, the
  // next poll cycle uses the switched base.
  const candidates = [API_BASE, ...API_BASES.filter(b => b !== API_BASE)];
  for (const base of candidates) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 4000);
      const r = await fetch(`${base}/api/status`, { signal: ctl.signal });
      clearTimeout(t);
      if (r.ok) {
        if (base !== API_BASE && typeof showToast === "function")
          showToast(`Switched API endpoint`, "ok");
        API_BASE = base;
        sessionStorage.setItem("mc_api_base", base);
        return;
      }
    } catch (e) { /* try next candidate */ }
  }
})();

// Safe in text AND in quoted attributes (title="…", data-…="…"), so a quote in
// a mod description or scraped name can't end the attribute early
function escHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// A value as a JS string literal for an inline handler: onclick="f(${jsArg(x)})".
// JSON quoting stops it breaking out of the JS string, and HTML escaping stops
// it ending the attribute (the browser decodes entities before running the JS,
// which is why escHtml alone inside '…' isn't enough).
function jsArg(s) {
  return escHtml(JSON.stringify(String(s ?? "")));
}

/** Format seconds-until-expiry as "Xd Xh Xm". expiryTs is a Unix timestamp. */
function fmtCountdown(expiryTs) {
  const secs = Math.max(0, Math.floor(expiryTs - Date.now() / 1000));
  if (secs <= 0) return "expired";
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const parts = [];
  if (d > 0) parts.push(`${d}d`);
  parts.push(`${h}h`);
  parts.push(`${m}m`);
  return parts.join(" ");
}

