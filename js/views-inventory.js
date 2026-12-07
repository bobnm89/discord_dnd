import { api } from "./api.js";
import { esc, icon, toast, confirmAction, modal, field, money } from "./ui.js";
import {
  state, registerView, campaignId, refreshCharacters, render, showView,
  gold, hpClass,
} from "./core.js";

let cache = { items: [], charId: null };

function summary(ch, items) {
  const weight = items.reduce((s, i) => s + Number(i.weight || 0) * Number(i.qty || 0), 0);
  const value = items.reduce((s, i) => s + Number(i.cost_cp || 0) * Number(i.qty || 0), 0);
  const capacity = Number(ch.str) * 15;
  const equipped = items.filter((i) => i.equipped).length;
  return { weight, value, capacity, equipped, pct: Math.min(100, (weight / (capacity || 1)) * 100) };
}

function itemRow(item, chars, ch) {
  const totalWeight = (Number(item.weight || 0) * Number(item.qty || 0)).toFixed(1);
  return `
    <tr data-item="${item.id}">
      <td>
        <strong>${esc(item.name)}</strong>
        ${item.container ? `<span class="muted small"> · ${esc(item.container)}</span>` : ""}
        <div class="muted small truncate" style="max-width:340px">${esc(item.description || item.category)}</div>
      </td>
      <td><span class="badge badge-gray">${esc(item.category)}</span></td>
      <td class="num">
        <div class="row" style="gap:2px;justify-content:flex-end">
          <button class="icon-btn" data-qty="${item.id}" data-delta="-1" aria-label="Decrease">−</button>
          <strong class="mono">${item.qty}</strong>
          <button class="icon-btn" data-qty="${item.id}" data-delta="1" aria-label="Increase">+</button>
        </div>
      </td>
      <td class="num mono">${totalWeight} lb</td>
      <td class="num mono">${money(item.cost_cp)}</td>
      <td class="center">
        <input type="checkbox" class="checkbox" data-equip="${item.id}" ${item.equipped ? "checked" : ""} title="Equipped">
      </td>
      <td class="center">
        <div class="row-actions" style="justify-content:flex-end">
          <select class="select" data-target="${item.id}" style="width:130px" title="Transfer to">
            <option value="">Transfer…</option>
            ${chars.filter((c) => Number(c.id) !== Number(ch.id)).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}
          </select>
          <button class="btn btn-ghost btn-sm" data-transfer="${item.id}">Go</button>
          <button class="icon-btn" data-delete="${item.id}" title="Delete">${icon("trash", "icon icon-sm")}</button>
        </div>
      </td>
    </tr>`;
}

export async function inventoryView(view) {
  if (!state.campaign) { view.innerHTML = `<div class="empty"><p>Start a campaign first.</p></div>`; return; }
  if (!state.characters.length) {
    view.innerHTML = `<div class="empty"><div class="empty-icon">${icon("backpack", "icon icon-lg")}</div>
      <h3 class="empty-title">No one to carry the loot</h3><p class="muted">Create a character first.</p>
      <button class="btn btn-primary" data-party>Go to the party</button></div>`;
    view.querySelector("[data-party]").addEventListener("click", () => showView("characters"));
    return;
  }
  if (!state.invChar || !state.characters.some((c) => Number(c.id) === Number(state.invChar))) {
    state.invChar = state.characters[0].id;
  }
  const all = await api.get(`/api/campaigns/${campaignId()}/inventory`);
  const ch = state.characters.find((c) => Number(c.id) === Number(state.invChar)) || state.characters[0];
  const items = all.filter((i) => Number(i.character_id) === Number(ch.id));
  cache = { items, charId: ch.id };
  const s = summary(ch, items);

  view.innerHTML = `
    <div class="tabs" data-tabs>
      ${state.characters.map((c) => `<button class="tab ${Number(c.id) === Number(ch.id) ? "is-active" : ""}" data-char="${c.id}">
        <span class="dot" style="background:${esc(c.color)}"></span> ${esc(c.name)}
        <span class="badge badge-gray">${c.inventory_count ?? ""}</span></button>`).join("")}
    </div>

    <div class="stat-grid">
      <div class="stat"><span class="stat-label">Carried weight</span><span class="stat-value">${s.weight.toFixed(1)} lb</span>
        <span class="stat-sub">capacity ${s.capacity} lb</span></div>
      <div class="stat"><span class="stat-label">Coin</span><span class="stat-value gold">${gold(ch.gold_cp)}</span>
        <span class="stat-sub">on ${esc(ch.name)} <button class="btn btn-ghost btn-sm" data-gold>adjust</button></span></div>
      <div class="stat"><span class="stat-label">Items</span><span class="stat-value">${items.length}</span>
        <span class="stat-sub">${s.equipped} equipped</span></div>
      <div class="stat"><span class="stat-label">Inventory value</span><span class="stat-value">${money(s.value)}</span>
        <span class="stat-sub">at listed cost</span></div>
    </div>

    <div class="weight-bar" style="margin-bottom:16px"><span class="weight-fill ${s.weight > s.capacity ? "is-over" : ""}" style="width:${s.pct}%"></span></div>

    <section class="card">
      <header class="card-head">
        <div><h3 class="card-title">${esc(ch.name)}'s pack</h3><p class="card-sub">${esc(ch.race)} ${esc(ch.klass)} · ${money(ch.gold_cp)} · ${s.weight.toFixed(1)} / ${s.capacity} lb</p></div>
        <div class="row-actions">
          <button class="btn btn-ghost btn-sm" data-add>${icon("plus")} Add item</button>
          <button class="btn btn-primary btn-sm" data-add-from>${icon("search")} From catalog</button>
        </div>
      </header>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Item</th><th>Type</th><th class="num">Qty</th><th class="num">Weight</th><th class="num">Value</th><th class="center">Equipped</th><th></th></tr></thead>
          <tbody>
            ${items.map((i) => itemRow(i, state.characters, ch)).join("") || `<tr><td colspan="7"><div class="empty" style="padding:28px"><p class="muted">This pack is empty. Add something.</p></div></td></tr>`}
          </tbody>
        </table>
      </div>
    </section>`;

  view.querySelectorAll("[data-char]").forEach((b) => b.addEventListener("click", () => {
    state.invChar = Number(b.dataset.char);
    render();
  }));
  view.querySelectorAll("[data-qty]").forEach((b) => b.addEventListener("click", async () => {
    const item = items.find((i) => Number(i.id) === Number(b.dataset.qty));
    try {
      await api.patch(`/api/inventory/${item.id}`, { qty: Number(item.qty) + Number(b.dataset.delta) });
      await refreshCharacters();
      render();
    } catch (err) { toast(err.message, "error"); }
  }));
  view.querySelectorAll("[data-equip]").forEach((cb) => cb.addEventListener("change", async () => {
    try {
      await api.patch(`/api/inventory/${cb.dataset.equip}`, { equipped: cb.checked ? 1 : 0 });
      await refreshCharacters();
      render();
    } catch (err) { toast(err.message, "error"); }
  }));
  view.querySelectorAll("[data-delete]").forEach((b) => b.addEventListener("click", async () => {
    const item = items.find((i) => Number(i.id) === Number(b.dataset.delete));
    if (!(await confirmAction(`Remove ${item.name} from ${ch.name}?`))) return;
    try {
      await api.del(`/api/inventory/${item.id}`);
      await refreshCharacters();
      render();
    } catch (err) { toast(err.message, "error"); }
  }));
  view.querySelectorAll("[data-transfer]").forEach((b) => b.addEventListener("click", async () => {
    const target = view.querySelector(`[data-target="${b.dataset.transfer}"]`).value;
    if (!target) { toast("Pick a character to transfer to.", "error"); return; }
    try {
      await api.post(`/api/inventory/${b.dataset.transfer}/transfer`, { character_id: Number(target) });
      await refreshCharacters();
      render();
      toast("Item transferred.");
    } catch (err) { toast(err.message, "error"); }
  }));
  view.querySelectorAll("[data-add], [data-add-from]").forEach((b) => b.addEventListener("click", () => openAddItem(ch)));
  view.querySelector("[data-gold]").addEventListener("click", () => openGold(ch));
}

function openAddItem(ch) {
  const catalog = state.srd.equipment;
  const options = catalog.map((e) => `<option value="${esc(e.name)}">${esc(e.name)} · ${esc(e.category)} · ${e.cost_cp ? money(e.cost_cp) : "—"}</option>`).join("");
  const box = modal({
    title: `Add item to ${ch.name}`,
    size: "modal-lg",
    body: `
      <form class="stack" id="add-item">
        <div class="grid grid-2">
          <label class="field"><span class="field-label">Search the catalog</span>
            <input class="input" data-search placeholder="Potion, rope, longsword…"></label>
          <label class="field"><span class="field-label">Catalog item</span>
            <select class="select" data-catalog size="1">${options}</select></label>
        </div>
        <div class="divider"></div>
        <div class="grid grid-2">
          <label class="field"><span class="field-label">Name</span><input class="input" name="name" required></label>
          <label class="field"><span class="field-label">Category</span>
            <select class="select" name="category">${["Weapon", "Armor", "Shield", "Pack", "Gear", "Tool", "Potion", "Treasure", "Focus"].map((c) => `<option>${c}</option>`).join("")}</select></label>
          <label class="field"><span class="field-label">Quantity</span><input class="input" type="number" min="1" name="qty" value="1"></label>
          <label class="field"><span class="field-label">Weight each (lb)</span><input class="input" type="number" step="0.01" min="0" name="weight" value="0"></label>
          <label class="field"><span class="field-label">Cost each (gp)</span><input class="input" type="number" step="0.01" min="0" name="cost_gp" value="0"></label>
          <label class="field"><span class="field-label">Container</span><input class="input" name="container" placeholder="Backpack, belt pouch…"></label>
        </div>
        <label class="field"><span class="field-label">Description</span><textarea class="input" name="description" rows="2"></textarea></label>
        <label class="checkbox"><input type="checkbox" name="equipped"> Equip immediately</label>
      </form>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>Add to pack</button>`,
  });
  const form = box.body.querySelector("#add-item");
  const sel = box.el.querySelector("[data-catalog]");
  const fill = (item) => {
    form.elements.name.value = item?.name || "";
    form.elements.category.value = item?.category || "Gear";
    form.elements.weight.value = item?.weight ?? 0;
    form.elements.cost_gp.value = ((item?.cost_cp || 0) / 100).toFixed(2);
    form.elements.description.value = item?.desc || "";
    form.elements.equipped.checked = ["Weapon", "Armor", "Shield"].includes(item?.category);
  };
  sel.addEventListener("change", () => fill(catalog.find((e) => e.name === sel.value)));
  box.el.querySelector("[data-search]").addEventListener("input", (e) => {
    const q = e.target.value.toLowerCase();
    const filtered = catalog.filter((item) => `${item.name} ${item.category}`.toLowerCase().includes(q));
    sel.innerHTML = filtered.map((item) => `<option value="${esc(item.name)}">${esc(item.name)} · ${esc(item.category)}</option>`).join("");
    if (filtered.length) fill(filtered[0]);
  });
  fill(catalog[0]);
  box.el.querySelector("[data-save]").addEventListener("click", async () => {
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      await api.post(`/api/characters/${ch.id}/inventory`, {
        name: data.name, qty: Number(data.qty) || 1, weight: Number(data.weight) || 0,
        cost_gp: Number(data.cost_gp) || 0, category: data.category, description: data.description,
        container: data.container, equipped: form.elements.equipped.checked,
      });
      box.close();
      await refreshCharacters();
      render();
      toast(`${data.name} added.`);
    } catch (err) { toast(err.message, "error"); }
  });
}

function openGold(ch) {
  const box = modal({
    title: `Coin for ${ch.name}`,
    body: `
      <div class="stack">
        <p class="muted">Current: <strong>${gold(ch.gold_cp)}</strong> (${ch.gold_cp} cp)</p>
        <label class="field"><span class="field-label">Set gold (gp)</span>
          <input class="input" type="number" step="0.01" min="0" name="gp" value="${(ch.gold_cp / 100).toFixed(2)}"></label>
        <div class="row-actions">
          ${[1, 10, 50, -1, -10].map((d) => `<button class="btn btn-ghost btn-sm" data-delta="${d}">${d > 0 ? "+" : ""}${d} gp</button>`).join("")}
        </div>
      </div>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>Save</button>`,
  });
  const input = box.body.querySelector('[name="gp"]');
  box.body.querySelectorAll("[data-delta]").forEach((b) => b.addEventListener("click", () => {
    input.value = (Number(input.value) + Number(b.dataset.delta)).toFixed(2);
  }));
  box.el.querySelector("[data-save]").addEventListener("click", async () => {
    try {
      await api.patch(`/api/characters/${ch.id}`, { gold_cp: Math.round(Number(input.value) * 100) });
      box.close();
      await refreshCharacters();
      render();
      toast("Coin updated.");
    } catch (err) { toast(err.message, "error"); }
  });
}

registerView("inventory", inventoryView);
