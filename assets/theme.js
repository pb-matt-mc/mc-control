/* Drop theme: sprinkle layer.
 *
 * The look itself (season colour, status-card art) comes from theme/theme.css
 * with no script. This file only places the drop's sprites, using positions
 * baked into theme/manifest.json (same spots on every visit): a drifting
 * grid behind the status card and along the bottom of the screen. Everything is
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

  // Drifting sprite grid. Layout (cells, tilt, size, opacity) is baked into
  // manifest.grid; `rows` repeats its rows to fill a taller area. Two copies
  // of the block side by side drift -50% for a seamless loop.
  function driftGrid(cls, rows) {
    const g = manifest.grid;
    if (!g || !Array.isArray(g.cells) || !g.cells.length || !g.cols) return null;
    const files = {};
    manifest.sprites.forEach(s => { files[s.name] = "theme/" + s.file; });
    const n = Math.max(1, rows || Math.ceil(g.cells.length / g.cols)) * g.cols;
    const block = () => {
      const b = document.createElement("div");
      b.className = "theme-grid-block";
      b.style.gridTemplateColumns = `repeat(${g.cols}, ${g.cell}px)`;
      b.style.gridAutoRows = g.cell + "px";
      for (let i = 0; i < n; i++) {
        const c = g.cells[i % g.cells.length];
        const cell = document.createElement("div");
        cell.className = "theme-grid-cell" + (Math.floor(i / g.cols) % 2 ? " odd" : "");
        const src = files[c.sprite];
        if (src) {
          const img = document.createElement("img");
          img.src = src; img.alt = ""; img.decoding = "async";
          img.style.setProperty("--r", c.rot);
          img.style.setProperty("--s", c.scale);
          img.style.setProperty("--o", c.opacity);
          if (c.flip) img.style.setProperty("--fx", -1);
          cell.appendChild(img);
        }
        b.appendChild(cell);
      }
      return b;
    };
    const el = document.createElement("div");
    el.className = cls;
    el.setAttribute("aria-hidden", "true");
    const track = document.createElement("div");
    track.className = "theme-grid-track";
    track.append(block(), block());
    el.appendChild(track);
    return el;
  }

  function mount() {
    // Status card: the sprite grid drifting behind it; the older ground line
    // in its own band only when the theme has no grid
    const card = document.querySelector(".status-card");
    const stage = document.querySelector(".hero-stage");
    const grid = stage && driftGrid("theme-grid");
    if (grid) stage.prepend(grid);
    const ground = card && !grid && layer("hero", "theme-ground");
    if (ground) { card.appendChild(ground); card.classList.add("has-ground"); }
    // Bottom of the screen: the same drift, pinned to the viewport and fading
    // out toward the middle (replaces the footer strip's scenery; the walking
    // guy keeps his strip). Enough rows to fill half of the tallest screen.
    const cell = (manifest.grid || {}).cell || 48;
    const field = driftGrid("theme-screen-field", Math.ceil(Math.max(screen.height || 0, innerHeight) / 2 / cell) + 1);
    if (field) {
      document.body.appendChild(field);
      document.body.classList.add("has-screen-field");
    } else {
      const strip = document.querySelector(".walking-matt-strip");
      const scenery = strip && layer("footer", "theme-scenery");
      if (scenery) strip.insertBefore(scenery, strip.firstChild);
    }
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
