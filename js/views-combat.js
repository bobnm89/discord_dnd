import { api } from "./api.js";
import { esc, icon, toast, confirmAction, modal } from "./ui.js";
import {
  state, registerView, campaignId, refreshEncounters, refreshCharacters, render,
  abilMod, modText,
} from "./core.js";

let selectedCombatant = null;

function currentEncounter() {
  return state.encounters.find((e) => Number(e.id) === Number(state.encounterId)) || state.encounters[0] || null;
}

function hpPct(c) {
  return c.hp_max ? Math.max(0, Math.min(100, (Number(c.hp) / Number(c.hp_max)) * 100)) : 0;
}

function encounterCard(enc, activeId) {
  return `
    <div class="quest-item ${Number(enc.id) === Number(activeId) ? "is-current" : ""}">
      <div class="row-between">
        <div><strong>${esc(enc.name)}</strong>
          <div class="quest-meta">Round ${enc.round} · ${(enc.combatants || []).length} combatants · ${enc.active ? "running" : "paused"}</div></div>
        <div class="row-actions">
          <button class="btn btn-ghost btn-sm" data-open-enc="${enc.id}">Open</button>
          <button class="icon-btn" data-del-enc="${enc.id}" title="Delete">${icon("trash", "icon icon-sm")}</button>
        </div>
      </div>
    </div>`;
}

function combatantRow(c, idx, turnIndex) {
  const active = idx === Number(turnIndex);
  return `
    <div class="combatant ${active ? "is-active" : ""} ${Number(c.hp) <= 0 ? "is-down" : ""}" data-combatant="${esc(c.id)}">
      <span class="initiative">${c.initiative}</span>
      <div class="combatant-main">
        <div class="row-between">
          <span class="combatant-name">${esc(c.name)}</span>
          <span class="badge ${c.kind === "pc" ? "badge-gold" : "badge-red"}">${c.kind === "pc" ? "PC" : "NPC"}</span>
        </div>
        <div class="hp-mini"><span class="hp-mini-fill" style="width:${hpPct(c)}%"></span></div>
        <div class="row-between small muted"><span>${c.hp} / ${c.hp_max} HP · AC ${c.ac ?? "—"}</span>
          <span>${(c.conditions || []).map((x) => `<span class="condition-chip">${esc(x)}</span>`).join(" ")}</span></div>
      </div>
    </div>`;
}

export async function combatView(view) {
  if (!state.campaign) { view.innerHTML = `<div class="empty"><p>Start a campaign first.</p></div>`; return; }
  await refreshEncounters();
  const enc = currentEncounter();
  if (enc) {
    state.encounterId = enc.id;
    if (!selectedCombatant || !(enc.combatants || []).some((c) => String(c.id) === String(selectedCombatant))) {
      selectedCombatant = enc.combatants?.[0]?.id || null;
    }
  }
  const combatants = enc ? [...(enc.combatants || [])].sort((a, b) => b.initiative - a.initiative) : [];
  const turnIndex = enc?.turn_index ?? 0;
  const current = combatants[turnIndex];
  const selected = combatants.find((c) => String(c.id) === String(selectedCombatant)) || combatants[0];

  view.innerHTML = `
    <div class="row-between" style="margin-bottom:16px">
      <div><h2 class="card-title" style="font-size:1.35rem">Encounters</h2>
        <p class="hint">Initiative, turns, damage, and conditions — HP stays in sync with character sheets.</p></div>
      <button class="btn btn-primary" data-new-enc>${icon("plus")} New encounter</button>
    </div>

    ${state.encounters.length ? `<div class="card" style="margin-bottom:16px">
      <div class="quest-list">${state.encounters.map((e) => encounterCard(e, enc?.id)).join("")}</div>
    </div>` : ""}

    ${enc ? `
      <div class="combat-layout">
        <section class="card">
          <header class="card-head">
            <div class="turn-banner">
              <span class="round-pill">Round ${enc.round}</span>
              <div><h3 class="card-title">${esc(enc.name)}</h3>
                <p class="card-sub">${current ? `Current turn: ${esc(current.name)}` : "No combatants"}</p></div>
            </div>
            <div class="row-actions">
              <button class="btn btn-ghost btn-sm" data-turn="-1">${icon("chevron-left")} Prev</button>
              <button class="btn btn-primary btn-sm" data-turn="1">Next turn ${icon("chevron-right")}</button>
            </div>
          </header>
          <div class="combat-list">
            ${combatants.map((c, i) => combatantRow(c, i, turnIndex)).join("") || '<p class="muted">Add combatants from the party and the monster manual.</p>'}
          </div>
        </section>

        <aside class="stack">
          <section class="card">
            <header class="card-head"><h3 class="card-title">${selected ? esc(selected.name) : "Select a combatant"}</h3>
              ${selected ? `<span class="badge badge-red">${selected.hp}/${selected.hp_max} HP</span>` : ""}</header>
            ${selected ? `
              <div class="card-body">
                <div class="row-actions">
                  <input class="input" type="number" min="0" value="5" data-dmg style="width:90px">
                  <button class="btn btn-danger btn-sm" data-damage>Damage</button>
                  <button class="btn btn-ghost btn-sm" data-heal>Heal</button>
                </div>
                <div class="divider"></div>
                <label class="field"><span class="field-label">Add condition</span>
                  <div class="row-actions">
                    <select class="select" data-cond>${state.srd.conditions.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join("")}</select>
                    <button class="btn btn-ghost btn-sm" data-add-cond>Add</button>
                  </div>
                </label>
                <div class="chips" style="margin-top:8px">
                  ${(selected.conditions || []).map((c) => `<span class="condition-chip">${esc(c)} <button class="icon-btn" data-rm-cond="${esc(c)}">×</button></span>`).join("") || '<span class="muted small">No conditions</span>'}
                </div>
                ${selected.character_id ? '<p class="hint">Linked to a character sheet — HP changes are written through.</p>' : ""}
              </div>` : ""}
          </section>
          <section class="card">
            <header class="card-head"><h3 class="card-title">Combat log</h3>
              <span class="badge ${enc.active ? "badge-green" : "badge-gray"}">${enc.active ? "Running" : "Paused"}</span></header>
            <div class="card-body scroll-y" style="max-height:240px">
              ${(enc.log || []).slice().reverse().map((l) => `<div class="small"><span class="muted">R${l.round || "?"}</span> ${esc(l.text)}</div>`).join("") || '<p class="muted small">Nothing yet.</p>'}
            </div>
            <footer class="card-body row-actions">
              <button class="btn btn-ghost btn-sm" data-toggle-active>${enc.active ? "Pause" : "Resume"}</button>
              <button class="btn btn-danger btn-sm" data-end>End encounter</button>
            </footer>
          </section>
        </aside>
      </div>` : `<div class="empty"><div class="empty-icon">${icon("swords", "icon icon-lg")}</div>
        <h3 class="empty-title">No encounter running</h3>
        <p class="muted">Build one from the party and the monster manual.</p>
        <button class="btn btn-primary" data-new-enc>Create encounter</button></div>`}`;

  view.querySelectorAll("[data-new-enc]").forEach((b) => b.addEventListener("click", openEncounterBuilder));
  view.querySelectorAll("[data-open-enc]").forEach((b) => b.addEventListener("click", async () => {
    state.encounterId = Number(b.dataset.openEnc);
    selectedCombatant = null;
    render();
  }));
  view.querySelectorAll("[data-del-enc]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await confirmAction("Delete this encounter and its log?"))) return;
    try {
      await api.del(`/api/encounters/${b.dataset.delEnc}`);
      if (Number(state.encounterId) === Number(b.dataset.delEnc)) state.encounterId = null;
      await refreshEncounters();
      render();
    } catch (err) { toast(err.message, "error"); }
  }));
  view.querySelectorAll("[data-combatant]").forEach((row) => row.addEventListener("click", () => {
    selectedCombatant = row.dataset.combatant;
    render();
  }));
  view.querySelectorAll("[data-turn]").forEach((b) => b.addEventListener("click", () => nextTurn(b)));
  view.querySelector("[data-damage]")?.addEventListener("click", () => applyDamage(false));
  view.querySelector("[data-heal]")?.addEventListener("click", () => applyDamage(true));
  view.querySelector("[data-add-cond]")?.addEventListener("click", () => changeConditions("add"));
  view.querySelectorAll("[data-rm-cond]").forEach((b) => b.addEventListener("click", () => changeConditions("remove", b.dataset.rmCond)));
  view.querySelector("[data-toggle-active]")?.addEventListener("click", async () => {
    try {
      await api.patch(`/api/encounters/${enc.id}`, { active: enc.active ? 0 : 1 });
      await refreshEncounters();
      render();
    } catch (err) { toast(err.message, "error"); }
  });
  view.querySelector("[data-end]")?.addEventListener("click", async () => {
    if (!(await confirmAction("End this encounter? The log is kept."))) return;
    try {
      await api.patch(`/api/encounters/${enc.id}`, { active: 0 });
      await refreshEncounters();
      render();
    } catch (err) { toast(err.message, "error"); }
  });

  async function nextTurn(btn) {
    try {
      const res = await api.post(`/api/encounters/${enc.id}/next`, { direction: Number(btn.dataset.turn) });
      state.encounterId = res.id;
      selectedCombatant = res.current?.id || selectedCombatant;
      await refreshEncounters();
      render();
    } catch (err) { toast(err.message, "error"); }
  }

  async function applyDamage(heal) {
    if (!selected) return;
    const amount = Number(view.querySelector("[data-dmg]").value);
    if (!amount || amount < 0) { toast("Enter an amount.", "error"); return; }
    try {
      await api.post(`/api/encounters/${enc.id}/damage`, { combatant_id: selected.id, amount, heal });
      await refreshEncounters();
      render();
    } catch (err) { toast(err.message, "error"); }
  }

  async function changeConditions(mode, name = "") {
    if (!selected) return;
    let conditions = [...(selected.conditions || [])];
    if (mode === "add") {
      const value = view.querySelector("[data-cond]").value;
      if (value && !conditions.includes(value)) conditions.push(value);
    } else {
      conditions = conditions.filter((c) => c !== name);
    }
    const combatants = enc.combatants.map((c) => String(c.id) === String(selected.id) ? { ...c, conditions } : c);
    try {
      await api.patch(`/api/encounters/${enc.id}`, { combatants });
      await refreshEncounters();
      render();
    } catch (err) { toast(err.message, "error"); }
  }
}

function openEncounterBuilder() {
  if (!state.characters.length) { toast("Create a character first.", "error"); return; }
  const monsters = state.srd.monsters;
  const box = modal({
    title: "Build an encounter",
    size: "modal-lg",
    body: `
      <div class="stack">
        <label class="field"><span class="field-label">Encounter name</span>
          <input class="input" name="name" value="Ambush at the courtyard"></label>
        <div>
          <h4 class="sheet-title">Party</h4>
          <div class="grid grid-3">
            ${state.characters.map((c) => `<label class="checkbox"><input type="checkbox" name="party" value="${c.id}" checked>
              ${esc(c.name)} <span class="muted small">${c.hp_current}/${c.hp_max} HP</span></label>`).join("")}
          </div>
        </div>
        <div class="divider"></div>
        <h4 class="sheet-title">Monsters</h4>
        <div class="grid grid-2">
          ${monsters.map((m) => `<label class="checkbox" style="justify-content:space-between">
            <span><input type="checkbox" name="monster" value="${esc(m.name)}"> ${esc(m.name)} <span class="muted small">CR ${esc(m.cr)} · ${m.hp} HP</span></span>
            <input class="input" type="number" min="0" max="12" value="1" data-qty="${esc(m.name)}" style="width:64px"></label>`).join("")}
        </div>
        <p class="hint">Initiative is rolled automatically from each combatant's Dexterity. Monster HP is seeded from the SRD stat block.</p>
      </div>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-create>Roll initiative</button>`,
  });
  box.el.querySelector("[data-create]").addEventListener("click", async () => {
    const name = box.body.querySelector('[name="name"]').value.trim() || "New encounter";
    const combatants = [];
    box.body.querySelectorAll('[name="party"]:checked').forEach((cb) => {
      const ch = state.characters.find((c) => Number(c.id) === Number(cb.value));
      if (!ch) return;
      combatants.push({
        id: `c${Date.now()}${Math.floor(Math.random() * 999)}`,
        name: ch.name, hp: ch.hp_current, hp_max: ch.hp_max, ac: ch.ac,
        kind: "pc", character_id: ch.id, conditions: [],
        initiative_bonus: ch.derived?.initiative ?? abilMod(ch.dex),
      });
    });
    box.body.querySelectorAll('[name="monster"]:checked').forEach((cb) => {
      const mon = monsters.find((m) => m.name === cb.value);
      const qty = Math.max(1, Number(cb.closest("label").querySelector("[data-qty]").value) || 1);
      for (let i = 0; i < qty; i += 1) {
        combatants.push({
          id: `c${Date.now()}${Math.floor(Math.random() * 999)}${i}`,
          name: qty > 1 ? `${mon.name} ${i + 1}` : mon.name,
          hp: mon.hp, hp_max: mon.hp, ac: mon.ac, kind: "monster", character_id: null,
          conditions: [], initiative_bonus: abilMod(mon.abilities?.dex ?? 10),
        });
      }
    });
    if (!combatants.length) { toast("Pick at least one combatant.", "error"); return; }
    try {
      const created = await api.post(`/api/campaigns/${campaignId()}/encounters`, {
        name, combatants, active: true,
      });
      box.close();
      state.encounterId = created.id;
      selectedCombatant = created.combatants?.[0]?.id || null;
      await refreshEncounters();
      await refreshCharacters();
      render();
      toast("Roll for initiative.");
    } catch (err) { toast(err.message, "error"); }
  });
}

registerView("combat", combatView);
