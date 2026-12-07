import { api } from "./api.js";
import { esc, icon, toast, confirmAction, modal } from "./ui.js";
import {
  state, registerView, campaignId, refreshMaps, refreshCharacters, render, showView,
} from "./core.js";

const M = { cell: 40, ctx: null, canvas: null, drag: null, measure: null, fogBatch: null };

function cellKey(x, y) { return `${x},${y}`; }

function distanceLabel(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return `${Math.round(Math.hypot(dx, dy) * 5)} ft`;
}

function drawMap(map) {
  const ctx = M.ctx;
  if (!ctx) return;
  const cell = M.cell;
  const W = map.width * cell;
  const H = map.height * cell;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#181712";
  ctx.fillRect(0, 0, W, H);
  if (state.mapState.image && state.mapState.image.complete) {
    ctx.globalAlpha = 0.92;
    ctx.drawImage(state.mapState.image, 0, 0, W, H);
    ctx.globalAlpha = 1;
  } else {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, "#252117");
    grad.addColorStop(0.5, "#1d1b16");
    grad.addColorStop(1, "#232019");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(176,141,79,0.06)";
    for (let i = 0; i < 140; i += 1) {
      const x = (i * 97) % W;
      const y = (i * 53) % H;
      ctx.beginPath();
      ctx.arc(x, y, 1 + (i % 3), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // grid
  ctx.strokeStyle = "rgba(216,181,106,0.16)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= map.width; x += 1) {
    ctx.beginPath(); ctx.moveTo(x * cell + 0.5, 0); ctx.lineTo(x * cell + 0.5, H); ctx.stroke();
  }
  for (let y = 0; y <= map.height; y += 1) {
    ctx.beginPath(); ctx.moveTo(0, y * cell + 0.5); ctx.lineTo(W, y * cell + 0.5); ctx.stroke();
  }
  // coordinates
  ctx.fillStyle = "rgba(233,228,216,0.28)";
  ctx.font = `${Math.max(9, cell * 0.22)}px Segoe UI`;
  for (let x = 0; x < map.width; x += 2) ctx.fillText(String(x + 1), x * cell + 3, 11);

  // fog of war
  if (map.fog_on) {
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        if (state.mapState.fog.has(cellKey(x, y))) continue;
        ctx.fillStyle = "rgba(6,7,8,0.94)";
        ctx.fillRect(x * cell, y * cell, cell, cell);
        ctx.strokeStyle = "rgba(255,255,255,0.025)";
        ctx.beginPath();
        ctx.moveTo(x * cell, y * cell);
        ctx.lineTo((x + 1) * cell, (y + 1) * cell);
        ctx.stroke();
      }
    }
  }

  // tokens
  for (const t of map.tokens || []) {
    const cx = (Number(t.x) + Number(t.size) / 2) * cell;
    const cy = (Number(t.y) + Number(t.size) / 2) * cell;
    const r = Math.max(8, (Number(t.size) * cell) / 2 - 3);
    ctx.save();
    if (t.hidden) ctx.globalAlpha = 0.48;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = t.color || "#b08d4f";
    ctx.shadowColor = "rgba(0,0,0,0.55)";
    ctx.shadowBlur = 6;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = Number(state.selectedToken) === Number(t.id) ? 3 : 2;
    ctx.strokeStyle = Number(state.selectedToken) === Number(t.id) ? "#f2d99b" : "rgba(9,10,11,0.85)";
    ctx.stroke();
    if (t.hp_max > 0) {
      const pct = Math.max(0, Math.min(1, Number(t.hp) / Number(t.hp_max)));
      ctx.beginPath();
      ctx.arc(cx, cy, r + 2.5, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
      ctx.strokeStyle = pct > 0.5 ? "#6fae7c" : pct > 0.25 ? "#d8b56a" : "#c5695f";
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    ctx.fillStyle = "#101214";
    ctx.font = `600 ${Math.max(10, r * 0.9)}px Segoe UI`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(t.icon || (t.name || "?").slice(0, 1).toUpperCase(), cx, cy + 1);
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
    if (t.hidden) {
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = "rgba(255,255,255,0.5)";
      ctx.beginPath(); ctx.arc(cx, cy, r + 1, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // measurement
  if (M.measure?.end) {
    const a = M.measure.start;
    const b = M.measure.end;
    ctx.save();
    ctx.strokeStyle = "#f2d99b";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo((a.x + 0.5) * cell, (a.y + 0.5) * cell);
    ctx.lineTo((b.x + 0.5) * cell, (b.y + 0.5) * cell);
    ctx.stroke();
    ctx.setLineDash([]);
    const label = distanceLabel(a, b);
    const lx = ((a.x + b.x) / 2 + 0.5) * cell;
    const ly = ((a.y + b.y) / 2 + 0.5) * cell;
    ctx.fillStyle = "rgba(10,11,12,0.9)";
    ctx.fillRect(lx - 24, ly - 10, 48, 18);
    ctx.fillStyle = "#f2d99b";
    ctx.font = "600 11px Segoe UI";
    ctx.textAlign = "center";
    ctx.fillText(label, lx, ly + 3);
    ctx.textAlign = "start";
    ctx.restore();
  }
}

function canvasPoint(map, evt) {
  const rect = M.canvas.getBoundingClientRect();
  const gx = ((evt.clientX - rect.left) / rect.width) * map.width;
  const gy = ((evt.clientY - rect.top) / rect.height) * map.height;
  return { x: gx, y: gy };
}

function tokenAt(map, pt) {
  const tokens = map.tokens || [];
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const t = tokens[i];
    if (state.mapTool !== "select" || true) {
      const cx = Number(t.x) + Number(t.size) / 2;
      const cy = Number(t.y) + Number(t.size) / 2;
      if (Math.hypot(pt.x - cx, pt.y - cy) <= Number(t.size) / 2 + 0.15) return t;
    }
  }
  return null;
}

function bindCanvas(map) {
  const canvas = M.canvas;
  const paintFog = (pt) => {
    const x = Math.floor(pt.x);
    const y = Math.floor(pt.y);
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) return;
    const key = cellKey(x, y);
    if (state.mapState.fog.has(key)) return;
    state.mapState.fog.add(key);
    M.fogBatch?.add(key);
    drawMap(map);
  };
  canvas.addEventListener("mousedown", (evt) => {
    if (evt.button !== 0) return;
    const pt = canvasPoint(map, evt);
    if (state.mapTool === "fog") {
      M.fogBatch = new Set();
      paintFog(pt);
      return;
    }
    if (state.mapTool === "measure") {
      M.measure = { start: pt, end: pt };
      drawMap(map);
      return;
    }
    const token = tokenAt(map, pt);
    if (token) {
      state.selectedToken = token.id;
      M.drag = { token, dx: pt.x - Number(token.x), dy: pt.y - Number(token.y) };
      drawMap(map);
    } else {
      state.selectedToken = null;
      drawMap(map);
      render();
    }
  });
  canvas.addEventListener("mousemove", (evt) => {
    const pt = canvasPoint(map, evt);
    if (M.drag) {
      const t = M.drag.token;
      t.x = Math.max(0, Math.min(map.width - Number(t.size), pt.x - M.drag.dx));
      t.y = Math.max(0, Math.min(map.height - Number(t.size), pt.y - M.drag.dy));
      drawMap(map);
      return;
    }
    if (state.mapTool === "fog" && evt.buttons === 1) paintFog(pt);
    if (M.measure) {
      M.measure.end = pt;
      drawMap(map);
    }
  });
  const finish = async () => {
    if (M.drag) {
      const t = M.drag.token;
      M.drag = null;
      try {
        await api.patch(`/api/tokens/${t.id}`, { x: t.x, y: t.y });
        state.map.tokens = map.tokens;
        render();
      } catch (err) { toast(err.message, "error"); }
      return;
    }
    if (M.fogBatch && M.fogBatch.size) {
      const cells = [...M.fogBatch].map((k) => k.split(",").map(Number));
      M.fogBatch = null;
      try {
        const res = await api.post(`/api/maps/${map.id}/fog`, { mode: "reveal", cells });
        map.revealed = res.revealed;
        state.mapState.fog = new Set(res.revealed.map(([x, y]) => cellKey(x, y)));
        drawMap(map);
      } catch (err) { toast(err.message, "error"); }
    }
  };
  canvas.addEventListener("mouseup", finish);
  canvas.addEventListener("mouseleave", () => { if (M.drag) finish(); });
}

function initCanvas(map) {
  const canvas = document.querySelector(".map-canvas");
  if (!canvas) return;
  const wrap = canvas.parentElement;
  const cell = Math.max(22, Math.min(52,
    Math.floor((wrap.clientWidth - 24) / map.width),
    Math.floor(620 / map.height)));
  const dpr = window.devicePixelRatio || 1;
  const W = map.width * cell;
  const H = map.height * cell;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  M.cell = cell;
  M.ctx = ctx;
  M.canvas = canvas;
  M.drag = null;
  M.measure = null;
  state.mapState.fog = new Set((map.revealed || []).map(([x, y]) => cellKey(x, y)));
  if (map.image && state.mapState.imageSrc !== map.image) {
    const img = new Image();
    img.onload = () => { state.mapState.image = img; drawMap(map); };
    img.src = map.image;
    state.mapState.imageSrc = map.image;
    state.mapState.image = null;
  } else if (!map.image) {
    state.mapState.image = null;
    state.mapState.imageSrc = "";
  }
  drawMap(map);
  bindCanvas(map);
}

function tokenPanel() {
  const map = state.map;
  if (!map) return "";
  const selected = (map.tokens || []).find((t) => Number(t.id) === Number(state.selectedToken));
  return `
    <div class="panel" style="margin-top:12px">
      <div class="row-between"><h4 class="sheet-title">Tokens</h4>
        <button class="icon-btn" data-add-token title="Add token">${icon("plus", "icon icon-sm")}</button></div>
      <div class="token-list">
        ${(map.tokens || []).map((t) => `<button class="token-chip ${Number(t.id) === Number(state.selectedToken) ? "is-active" : ""}" data-token="${t.id}">
          <span class="token-swatch" style="background:${esc(t.color)}">${esc((t.icon || t.name.slice(0, 1)).toUpperCase())}</span>
          <span class="truncate">${esc(t.name)}</span>
          <span class="muted small">${t.hp}/${t.hp_max}</span>
        </button>`).join("") || '<p class="muted small">No tokens yet.</p>'}
      </div>
      ${selected ? `
        <div class="divider"></div>
        <div class="stack-sm" data-token-form>
          <label class="field"><span class="field-label">Name</span><input class="input" name="name" value="${esc(selected.name)}"></label>
          <div class="grid grid-2">
            <label class="field"><span class="field-label">HP</span><input class="input" type="number" name="hp" value="${selected.hp}"></label>
            <label class="field"><span class="field-label">Max HP</span><input class="input" type="number" name="hp_max" value="${selected.hp_max}"></label>
            <label class="field"><span class="field-label">Size</span><input class="input" type="number" step="0.5" min="0.5" max="4" name="size" value="${selected.size}"></label>
            <label class="field"><span class="field-label">Color</span><input class="input" type="color" name="color" value="${esc(selected.color)}"></label>
          </div>
          <label class="checkbox"><input type="checkbox" name="hidden" ${selected.hidden ? "checked" : ""}> Hidden from players</label>
          <div class="row-actions">
            <button class="btn btn-primary btn-sm" data-save-token>Save token</button>
            <button class="btn btn-danger btn-sm" data-delete-token>${icon("trash")} Remove</button>
          </div>
        </div>` : ""}
    </div>`;
}

export async function mapsView(view) {
  if (!state.campaign) { view.innerHTML = `<div class="empty"><p>Start a campaign first.</p></div>`; return; }
  if (!state.maps.length) {
    view.innerHTML = `<div class="empty"><div class="empty-icon">${icon("map", "icon icon-lg")}</div>
      <h3 class="empty-title">No maps yet</h3><p class="muted">Draw a courtyard, a dungeon, or a tavern floor.</p>
      <button class="btn btn-primary" data-new-map>Create a map</button></div>`;
    view.querySelector("[data-new-map]").addEventListener("click", () => openMapForm());
    return;
  }
  if (!state.map || !state.maps.some((m) => Number(m.id) === Number(state.map.id))) {
    state.map = await api.get(`/api/maps/${state.maps[0].id}`);
  }
  const map = state.map;
  view.innerHTML = `
    <div class="map-layout">
      <aside class="map-sidebar">
        <div class="row-between"><h3 class="card-title">Maps</h3>
          <button class="icon-btn" data-new-map title="New map">${icon("plus", "icon icon-sm")}</button></div>
        <div class="token-list" style="margin-top:8px">
          ${state.maps.map((m) => `<button class="token-chip ${Number(m.id) === Number(map.id) ? "is-active" : ""}" data-map="${m.id}">
            ${icon("map", "icon icon-sm")} <span class="truncate">${esc(m.name)}</span>
            <span class="muted small">${m.token_count}</span></button>`).join("")}
        </div>
        <div class="divider"></div>
        <h4 class="sheet-title">Place from party</h4>
        <select class="select" data-party-token>
          ${state.characters.map((c) => `<option value="${c.id}">${esc(c.name)} · ${c.hp_current}/${c.hp_max} HP</option>`).join("")}
        </select>
        <button class="btn btn-ghost btn-sm" data-place-party style="margin-top:8px;width:100%">${icon("plus")} Place token</button>
        ${tokenPanel()}
      </aside>
      <div class="map-main">
        <div class="map-toolbar">
          <div class="tool-group">
            <button class="tool-btn ${state.mapTool === "select" ? "is-active" : ""}" data-tool="select" title="Select and move">${icon("pointer")} Select</button>
            <button class="tool-btn ${state.mapTool === "fog" ? "is-active" : ""}" data-tool="fog" title="Paint revealed area">${icon("fog")} Reveal</button>
            <button class="tool-btn ${state.mapTool === "measure" ? "is-active" : ""}" data-tool="measure" title="Measure distance">${icon("ruler")} Measure</button>
          </div>
          <span class="spacer"></span>
          <div class="tool-group">
            <button class="tool-btn" data-add-token title="Add token">${icon("plus")} Token</button>
            <button class="tool-btn" data-upload-image title="Set map image">${icon("image")}</button>
            <button class="tool-btn" data-toggle-fog title="Toggle fog">${icon(map.fog_on ? "eye-off" : "eye")}</button>
            <button class="tool-btn" data-edit-map title="Map settings">${icon("settings")}</button>
          </div>
        </div>
        <div class="map-canvas-wrap">
          <canvas class="map-canvas" aria-label="Battle map ${esc(map.name)}"></canvas>
        </div>
        <div class="map-hud">
          <span><strong>${esc(map.name)}</strong> · ${map.width}×${map.height} · 5 ft squares</span>
          <span class="range-note">${map.fog_on ? `${map.revealed.length} squares revealed` : "Fog off"} · click a token to edit</span>
          <div class="row-actions">
            <button class="btn btn-ghost btn-sm" data-reveal-all>Reveal all</button>
            <button class="btn btn-ghost btn-sm" data-reset-fog>Reset fog</button>
            <button class="btn btn-ghost btn-sm" data-delete-map>${icon("trash")} Map</button>
          </div>
        </div>
        <input type="file" accept="image/*" data-image-file hidden>
      </div>
    </div>`;

  initCanvas(map);

  view.querySelectorAll("[data-map]").forEach((b) => b.addEventListener("click", async () => {
    try {
      state.map = await api.get(`/api/maps/${b.dataset.map}`);
      state.selectedToken = null;
      state.mapState.image = null;
      state.mapState.imageSrc = "";
      render();
    } catch (err) { toast(err.message, "error"); }
  }));
  view.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => {
    state.mapTool = b.dataset.tool;
    view.querySelectorAll("[data-tool]").forEach((x) => x.classList.toggle("is-active", x.dataset.tool === state.mapTool));
    if (M.canvas) M.canvas.style.cursor = state.mapTool === "select" ? "default" : "crosshair";
  }));
  view.querySelectorAll("[data-token]").forEach((b) => b.addEventListener("click", () => {
    state.selectedToken = Number(b.dataset.token);
    render();
  }));
  view.querySelector("[data-add-token]")?.addEventListener("click", () => openTokenForm(map));
  view.querySelector("[data-new-map]")?.addEventListener("click", () => openMapForm());
  view.querySelector("[data-edit-map]")?.addEventListener("click", () => openMapForm(map));
  view.querySelector("[data-place-party]").addEventListener("click", async () => {
    const cid = Number(view.querySelector("[data-party-token]").value);
    const ch = state.characters.find((c) => Number(c.id) === cid);
    if (!ch) return;
    try {
      await api.post(`/api/maps/${map.id}/tokens`, {
        character_id: ch.id, name: ch.name, x: 1, y: 1, size: 1, color: ch.color,
        icon: ch.name.slice(0, 1), hp: ch.hp_current, hp_max: ch.hp_max, kind: "pc",
      });
      state.map = await api.get(`/api/maps/${map.id}`);
      await refreshMaps();
      render();
      toast(`${ch.name} placed at the top-left. Drag to position.`);
    } catch (err) { toast(err.message, "error"); }
  });
  view.querySelector("[data-save-token]")?.addEventListener("click", async () => {
    const form = view.querySelector("[data-token-form]");
    const data = {
      name: form.querySelector('[name="name"]').value,
      hp: Number(form.querySelector('[name="hp"]').value),
      hp_max: Number(form.querySelector('[name="hp_max"]').value),
      size: Number(form.querySelector('[name="size"]').value),
      color: form.querySelector('[name="color"]').value,
      hidden: form.querySelector('[name="hidden"]').checked ? 1 : 0,
    };
    try {
      await api.patch(`/api/tokens/${state.selectedToken}`, data);
      state.map = await api.get(`/api/maps/${map.id}`);
      render();
      toast("Token saved.");
    } catch (err) { toast(err.message, "error"); }
  });
  view.querySelector("[data-delete-token]")?.addEventListener("click", async () => {
    if (!(await confirmAction("Remove this token from the map?"))) return;
    try {
      await api.del(`/api/tokens/${state.selectedToken}`);
      state.selectedToken = null;
      state.map = await api.get(`/api/maps/${map.id}`);
      await refreshMaps();
      render();
    } catch (err) { toast(err.message, "error"); }
  });
  view.querySelector("[data-toggle-fog]").addEventListener("click", async () => {
    try {
      await api.patch(`/api/maps/${map.id}`, { fog_on: map.fog_on ? 0 : 1 });
      state.map = await api.get(`/api/maps/${map.id}`);
      render();
    } catch (err) { toast(err.message, "error"); }
  });
  view.querySelector("[data-reveal-all]").addEventListener("click", async () => {
    try {
      const res = await api.post(`/api/maps/${map.id}/fog`, { mode: "reveal-all" });
      map.revealed = res.revealed;
      state.mapState.fog = new Set(res.revealed.map(([x, y]) => cellKey(x, y)));
      drawMap(map);
      render();
    } catch (err) { toast(err.message, "error"); }
  });
  view.querySelector("[data-reset-fog]").addEventListener("click", async () => {
    try {
      await api.post(`/api/maps/${map.id}/fog`, { mode: "clear" });
      state.map = await api.get(`/api/maps/${map.id}`);
      render();
    } catch (err) { toast(err.message, "error"); }
  });
  view.querySelector("[data-delete-map]").addEventListener("click", async () => {
    if (!(await confirmAction(`Delete map “${map.name}” and all its tokens?`))) return;
    try {
      await api.del(`/api/maps/${map.id}`);
      state.map = null;
      await refreshMaps();
      render();
      toast("Map deleted.");
    } catch (err) { toast(err.message, "error"); }
  });
  const file = view.querySelector("[data-image-file]");
  view.querySelector("[data-upload-image]").addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const f = file.files[0];
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) { toast("Image must be under 8 MB.", "error"); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await api.patch(`/api/maps/${map.id}`, { image: reader.result });
        map.image = reader.result;
        state.mapState.image = null;
        state.mapState.imageSrc = "";
        render();
        toast("Map image set.");
      } catch (err) { toast(err.message, "error"); }
    };
    reader.readAsDataURL(f);
  });
  if (M.canvas) M.canvas.style.cursor = state.mapTool === "select" ? "default" : "crosshair";
}

function openTokenForm(map) {
  const box = modal({
    title: "Add a token",
    body: `
      <form class="stack" id="token-form">
        <div class="grid grid-2">
          <label class="field"><span class="field-label">Name</span><input class="input" name="name" required placeholder="Goblin archer"></label>
          <label class="field"><span class="field-label">Link to character</span>
            <select class="select" name="character_id"><option value="">— none —</option>
              ${state.characters.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></label>
          <label class="field"><span class="field-label">HP</span><input class="input" type="number" name="hp" value="7"></label>
          <label class="field"><span class="field-label">Max HP</span><input class="input" type="number" name="hp_max" value="7"></label>
          <label class="field"><span class="field-label">Size (squares)</span><input class="input" type="number" step="0.5" min="0.5" name="size" value="1"></label>
          <label class="field"><span class="field-label">Color</span><input class="input" type="color" name="color" value="#c5695f"></label>
        </div>
        <label class="checkbox"><input type="checkbox" name="hidden"> Hidden from players</label>
        <p class="hint">The token appears at the top-left; drag it into place.</p>
      </form>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>Add token</button>`,
  });
  box.body.querySelector('[name="character_id"]').addEventListener("change", (e) => {
    const ch = state.characters.find((c) => Number(c.id) === Number(e.target.value));
    if (!ch) return;
    const form = box.body.querySelector("#token-form");
    form.elements.name.value = ch.name;
    form.elements.hp.value = ch.hp_current;
    form.elements.hp_max.value = ch.hp_max;
    form.elements.color.value = ch.color;
  });
  box.el.querySelector("[data-save]").addEventListener("click", async () => {
    const form = box.body.querySelector("#token-form");
    if (!form.reportValidity()) return;
    const d = Object.fromEntries(new FormData(form).entries());
    try {
      await api.post(`/api/maps/${map.id}/tokens`, {
        name: d.name, character_id: d.character_id ? Number(d.character_id) : null,
        hp: Number(d.hp), hp_max: Number(d.hp_max), size: Number(d.size), color: d.color,
        icon: d.name.slice(0, 1), hidden: d.hidden === "on",
        kind: d.character_id ? "pc" : "monster",
      });
      box.close();
      state.map = await api.get(`/api/maps/${map.id}`);
      await refreshMaps();
      render();
      toast("Token added.");
    } catch (err) { toast(err.message, "error"); }
  });
}

function openMapForm(map = null) {
  const m = map || {};
  const box = modal({
    title: map ? "Map settings" : "Create a map",
    body: `
      <form class="stack" id="map-form">
        <label class="field"><span class="field-label">Map name</span>
          <input class="input" name="name" required value="${esc(m.name || "")}" placeholder="Ashen Keep — Courtyard"></label>
        <div class="grid grid-3">
          <label class="field"><span class="field-label">Width (squares)</span><input class="input" type="number" min="4" max="80" name="width" value="${m.width || 24}"></label>
          <label class="field"><span class="field-label">Height</span><input class="input" type="number" min="4" max="80" name="height" value="${m.height || 18}"></label>
          <label class="field"><span class="field-label">Base cell px</span><input class="input" type="number" min="16" max="90" name="grid" value="${m.grid || 44}"></label>
        </div>
        <label class="checkbox"><input type="checkbox" name="fog_on" ${m.fog_on === 0 ? "" : "checked"}> Start with fog of war</label>
        <label class="field"><span class="field-label">Map image <span class="muted small">(optional, stays local)</span></span>
          <input class="input" type="file" accept="image/*" data-img></label>
        <p class="hint">The image is stored inside the campaign database. Without one you get a parchment grid.</p>
      </form>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>${map ? "Save map" : "Create map"}</button>`,
  });
  let image = m.image || "";
  box.el.querySelector("[data-img]").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) { toast("Image must be under 8 MB.", "error"); return; }
    image = await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.readAsDataURL(f);
    });
  });
  box.el.querySelector("[data-save]").addEventListener("click", async () => {
    const form = box.body.querySelector("#map-form");
    if (!form.reportValidity()) return;
    const d = Object.fromEntries(new FormData(form).entries());
    const payload = {
      name: d.name, width: Number(d.width), height: Number(d.height), grid: Number(d.grid),
      fog_on: form.elements.fog_on.checked ? 1 : 0, image,
    };
    try {
      if (map) {
        await api.patch(`/api/maps/${map.id}`, payload);
        state.map = await api.get(`/api/maps/${map.id}`);
      } else {
        const created = await api.post(`/api/campaigns/${campaignId()}/maps`, payload);
        state.map = await api.get(`/api/maps/${created.id}`);
      }
      box.close();
      await refreshMaps();
      state.mapState.image = null;
      state.mapState.imageSrc = "";
      state.selectedToken = null;
      render();
      toast(map ? "Map updated." : "Map created.");
    } catch (err) { toast(err.message, "error"); }
  });
}

registerView("maps", mapsView);
