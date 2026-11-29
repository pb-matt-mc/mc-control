/* Drop theme: sprinkle layer.
 *
 * The look itself (season colour, status-card art) comes from theme/theme.css
 * with no script. This file only places the drop's sprites, using positions
 * baked into theme/manifest.json (same spots on every visit). Everything is
 * decoration: aria-hidden, never over text or controls, hidden under
 * prefers-reduced-motion (CSS) and switchable off in Settings → Display.
 * No manifest (or no sprites) = the site renders exactly as before.
 */
(function () {
  const KEY = "mc_theme_sprinkles";              // "off" disables the layer
  let manifest = null;

  const sprinklesOn = () => localStorage.getItem(KEY) !== "off";
  const applyToggle = () => document.body.classList.toggle("no-sprinkles", !sprinklesOn());

  function spriteImg(slot, cls) {
    const s = manifest.sprites.find(x => x.name === slot.sprite);
    if (!s) return null;
    const img = document.createElement("img");
    img.src = "theme/" + s.file;
    img.alt = "";
    img.className = cls + (slot.flip ? " flip" : "");
    img.setAttribute("aria-hidden", "true");
    img.style.left = slot.x_pct + "%";
    img.style.opacity = slot.opacity;
    return img;
  }

  function layer(zone, cls) {
    const slots = (manifest.zones || {})[zone] || [];
    if (!slots.length) return null;
    const el = document.createElement("div");
    el.className = cls;
    el.setAttribute("aria-hidden", "true");
    slots.forEach(slot => { const img = spriteImg(slot, "theme-sprite"); if (img) el.appendChild(img); });
    return el.childElementCount ? el : null;
  }

  // Empty lists get one centred sprite above their message (app.js and
  // community.js call this; it returns "" until the manifest has loaded)
  window.themeEmptySprite = function () {
    const slot = manifest && ((manifest.zones || {}).empty || [])[0];
    const s = slot && manifest.sprites.find(x => x.name === slot.sprite);
    if (!s) return "";
    return `<img class="theme-empty-sprite" src="theme/${s.file}" alt="" aria-hidden="true">`;
  };

  function mount() {
    // Status card: a ground line in its own reserved band at the bottom
    const card = document.querySelector(".status-card");
    const ground = card && layer("hero", "theme-ground");
    if (ground) { card.appendChild(ground); card.classList.add("has-ground"); }
    // Footer: scenery in the walking guy's own strip, behind him, on his baseline
    const strip = document.querySelector(".walking-matt-strip");
    const scenery = strip && layer("footer", "theme-scenery");
    if (scenery) strip.insertBefore(scenery, strip.firstChild);
  }

  async function load() {
    applyToggle();
    const box = document.getElementById("theme-sprinkles-toggle");
    if (box) {
      box.checked = sprinklesOn();
      box.addEventListener("change", () => {
        localStorage.setItem(KEY, box.checked ? "on" : "off");
        applyToggle();
      });
    }
    try {
      const r = await fetch("theme/manifest.json", { cache: "no-cache" });
      if (!r.ok) return;
      manifest = await r.json();
    } catch (e) { return; }
    if (!manifest || !Array.isArray(manifest.sprites) || !manifest.sprites.length) return;
    mount();
    // Empty lists that rendered before the manifest arrived
    document.querySelectorAll('[data-empty="1"]').forEach(el => {
      if (!el.querySelector(".theme-empty-sprite")) el.insertAdjacentHTML("afterbegin", window.themeEmptySprite());
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", load);
  else load();
})();
