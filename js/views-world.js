import { api } from "./api.js";
import { esc, icon, toast, confirmAction, modal, speech, dateLabel } from "./ui.js";
import {
  state, registerView, campaignId, refreshWorld, render, speakPrompt,
  openJournalForm, DISPOSITIONS, QUEST_STATUSES,
} from "./core.js";

const TABS = [
  ["npcs", "NPCs", "users"],
  ["quests", "Quests", "scroll"],
  ["locations", "Places", "map"],
  ["journal", "Journal", "book"],
];

function dispositionClass(d) {
  return d === "friendly" ? "badge-green" : d === "hostile" ? "badge-red" : d === "wary" ? "badge-gold" : "badge-blue";
}

function npcCard(n) {
  return `
    <article class="card npc-card">
      <div class="npc-head">
        <div class="npc-avatar" style="--pc-color:${esc(n.color)}">${esc(n.name.slice(0, 1))}</div>
        <div style="min-width:0"><div class="row-between"><strong class="truncate">${esc(n.name)}</strong>
          <span class="badge ${dispositionClass(n.disposition)}">${esc(n.disposition)}</span></div>
          <div class="muted small truncate">${esc(n.role || "—")}</div>
          <div class="muted small truncate">${esc(n.faction || "No faction")} · ${esc(n.location || "Somewhere")}</div></div>
      </div>
      <p class="muted small" style="margin:10px 0">${esc(n.appearance || n.notes || "No description.")}</p>
      <div class="row-actions">
        <button class="btn btn-ghost btn-sm" data-npc-speak="${n.id}">${icon("speaker")} Speak</button>
        <button class="btn btn-ghost btn-sm" data-npc-edit="${n.id}">${icon("edit")} Edit</button>
        <button class="icon-btn" data-npc-del="${n.id}" title="Delete">${icon("trash", "icon icon-sm")}</button>
      </div>
    </article>`;
}

function questCard(q) {
  return `
    <div class="quest-item">
      <div class="row-between"><strong class="quest-title">${esc(q.title)}</strong>
        <span class="quest-status badge ${q.status === "active" ? "badge-gold" : q.status === "completed" ? "badge-green" : "badge-red"}">${esc(q.status)}</span></div>
      <div class="quest-meta">${esc(q.description || "No description")}</div>
      ${q.reward ? `<div class="quest-meta gold">Reward: ${esc(q.reward)}</div>` : ""}
      <div class="row-actions" style="margin-top:8px">
        ${QUEST_STATUSES.filter((s) => s !== q.status).map((s) => `<button class="btn btn-ghost btn-sm" data-quest-status="${q.id}" data-status="${s}">${s}</button>`).join("")}
        <button class="icon-btn" data-quest-edit="${q.id}" title="Edit">${icon("edit", "icon icon-sm")}</button>
        <button class="icon-btn" data-quest-del="${q.id}" title="Delete">${icon("trash", "icon icon-sm")}</button>
      </div>
    </div>`;
}

export async function worldView(view) {
  if (!state.campaign) { view.innerHTML = `<div class="empty"><p>Start a campaign first.</p></div>`; return; }
  await refreshWorld();
  const w = state.world;
  const tab = state.worldTab;
  const addLabels = { npcs: "New NPC", quests: "New quest", locations: "New place", journal: "New entry" };

  view.innerHTML = `
    <div class="row-between" style="margin-bottom:14px">
      <div><h2 class="card-title" style="font-size:1.35rem">${esc(state.campaign.setting || "The world")}</h2>
        <p class="hint">People, promises, places, and the record of what happened.</p></div>
      <button class="btn btn-primary" data-add>${icon("plus")} ${addLabels[tab]}</button>
    </div>
    <div class="tabs">
      ${TABS.map(([key, label, ico]) => `<button class="tab ${tab === key ? "is-active" : ""}" data-tab="${key}">
        ${icon(ico, "icon icon-sm")} ${label}
        <span class="badge badge-gray">${(w[key] || []).length}</span></button>`).join("")}
    </div>

    ${tab === "npcs" ? `
      <div class="npc-grid">${w.npcs.map(npcCard).join("") || '<p class="muted">No NPCs yet. Give the world a face.</p>'}</div>
    ` : ""}

    ${tab === "quests" ? `
      <div class="grid grid-3">
        ${QUEST_STATUSES.map((status) => `
          <section class="card">
            <header class="card-head"><h3 class="card-title" style="text-transform:capitalize">${status}</h3>
              <span class="badge badge-gray">${w.quests.filter((q) => q.status === status).length}</span></header>
            <div class="quest-list">${w.quests.filter((q) => q.status === status).map(questCard).join("") || '<p class="muted small">Nothing here.</p>'}</div>
          </section>`).join("")}
      </div>
    ` : ""}

    ${tab === "locations" ? `
      <div class="grid grid-2">
        ${w.locations.map((l) => `
          <article class="card location-card">
            <div class="row-between"><strong>${esc(l.name)}</strong><span class="badge badge-gray">${esc(l.kind)}</span></div>
            <p class="muted small">${esc(l.description || "No description.")}</p>
            <p class="hint">${esc(l.notes || "")}</p>
            <div class="row-actions">
              <button class="btn btn-ghost btn-sm" data-loc-edit="${l.id}">${icon("edit")} Edit</button>
              <button class="icon-btn" data-loc-del="${l.id}" title="Delete">${icon("trash", "icon icon-sm")}</button>
            </div>
          </article>`).join("") || '<p class="muted">No places yet.</p>'}
      </div>
    ` : ""}

    ${tab === "journal" ? `
      <div class="journal-list">
        ${w.journal.map((j) => `
          <article class="journal-item">
            <div class="row-between"><strong>${esc(j.title)}</strong>
              <span class="journal-date">S${j.session} · ${esc(j.kind)} · ${esc(dateLabel(j.created_at))}</span></div>
            <div class="journal-body">${esc(j.body || "")}</div>
            <div class="row-actions">
              <button class="btn btn-ghost btn-sm" data-journal-edit="${j.id}">${icon("edit")} Edit</button>
              <button class="icon-btn" data-journal-del="${j.id}" title="Delete">${icon("trash", "icon icon-sm")}</button>
            </div>
          </article>`).join("") || '<p class="muted">The journal is empty.</p>'}
      </div>
    ` : ""}`;

  view.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
    state.worldTab = b.dataset.tab;
    render();
  }));
  view.querySelector("[data-add]").addEventListener("click", () => {
    if (tab === "npcs") openNpcForm();
    else if (tab === "quests") openQuestForm();
    else if (tab === "locations") openLocationForm();
    else openJournalForm();
  });
  view.querySelectorAll("[data-npc-speak]").forEach((b) => b.addEventListener("click", () => {
    const n = w.npcs.find((x) => Number(x.id) === Number(b.dataset.npcSpeak));
    speakPrompt(n.voice, n.name, n.notes || `${n.name}, ${n.role}, speaks.`);
  }));
  view.querySelectorAll("[data-npc-edit]").forEach((b) => b.addEventListener("click", () => {
    openNpcForm(w.npcs.find((x) => Number(x.id) === Number(b.dataset.npcEdit)));
  }));
  view.querySelectorAll("[data-npc-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await confirmAction("Delete this NPC?"))) return;
    try { await api.del(`/api/npcs/${b.dataset.npcDel}`); await refreshWorld(); render(); }
    catch (err) { toast(err.message, "error"); }
  }));
  view.querySelectorAll("[data-quest-status]").forEach((b) => b.addEventListener("click", async () => {
    try {
      await api.patch(`/api/quests/${b.dataset.questStatus}`, { status: b.dataset.status });
      await refreshWorld(); render();
    } catch (err) { toast(err.message, "error"); }
  }));
  view.querySelectorAll("[data-quest-edit]").forEach((b) => b.addEventListener("click", () => {
    openQuestForm(w.quests.find((x) => Number(x.id) === Number(b.dataset.questEdit)));
  }));
  view.querySelectorAll("[data-quest-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await confirmAction("Delete this quest?"))) return;
    try { await api.del(`/api/quests/${b.dataset.questDel}`); await refreshWorld(); render(); }
    catch (err) { toast(err.message, "error"); }
  }));
  view.querySelectorAll("[data-loc-edit]").forEach((b) => b.addEventListener("click", () => {
    openLocationForm(w.locations.find((x) => Number(x.id) === Number(b.dataset.locEdit)));
  }));
  view.querySelectorAll("[data-loc-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await confirmAction("Delete this place?"))) return;
    try { await api.del(`/api/locations/${b.dataset.locDel}`); await refreshWorld(); render(); }
    catch (err) { toast(err.message, "error"); }
  }));
  view.querySelectorAll("[data-journal-edit]").forEach((b) => b.addEventListener("click", () => {
    openJournalForm(w.journal.find((x) => Number(x.id) === Number(b.dataset.journalEdit)));
  }));
  view.querySelectorAll("[data-journal-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await confirmAction("Delete this journal entry?"))) return;
    try { await api.del(`/api/journal/${b.dataset.journalDel}`); await refreshWorld(); render(); }
    catch (err) { toast(err.message, "error"); }
  }));
}

function openNpcForm(npc = null) {
  const n = npc || { disposition: "neutral", color: "#6f95c9", voice: {} };
  const box = modal({
    title: npc ? `Edit ${npc.name}` : "New NPC",
    size: "modal-lg",
    body: `
      <form class="stack" id="npc-form">
        <div class="grid grid-3">
          <label class="field span-2"><span class="field-label">Name</span><input class="input" name="name" required value="${esc(n.name || "")}"></label>
          <label class="field"><span class="field-label">Disposition</span>
            <select class="select" name="disposition">${DISPOSITIONS.map((d) => `<option ${n.disposition === d ? "selected" : ""}>${d}</option>`).join("")}</select></label>
          <label class="field"><span class="field-label">Role</span><input class="input" name="role" value="${esc(n.role || "")}"></label>
          <label class="field"><span class="field-label">Faction</span><input class="input" name="faction" value="${esc(n.faction || "")}"></label>
          <label class="field"><span class="field-label">Location</span><input class="input" name="location" value="${esc(n.location || "")}"></label>
        </div>
        <label class="field"><span class="field-label">Appearance</span><textarea class="input" name="appearance" rows="2">${esc(n.appearance || "")}</textarea></label>
        <label class="field"><span class="field-label">What the party knows</span><textarea class="input" name="notes" rows="3">${esc(n.notes || "")}</textarea></label>
        <label class="field"><span class="field-label">DM secret</span><textarea class="input" name="secret" rows="2">${esc(n.secret || "")}</textarea></label>
        <div class="grid grid-2">
          <label class="field"><span class="field-label">Voice</span><select class="select" name="voice">${speech.voiceOptions(n.voice?.voice || "")}</select></label>
          <label class="field"><span class="field-label">Color</span><input class="input" type="color" name="color" value="${esc(n.color || "#6f95c9")}"></label>
        </div>
      </form>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>${npc ? "Save" : "Add NPC"}</button>`,
  });
  box.el.querySelector("[data-save]").addEventListener("click", async () => {
    const form = box.body.querySelector("#npc-form");
    if (!form.reportValidity()) return;
    const d = Object.fromEntries(new FormData(form).entries());
    d.voice = { voice: d.voice, rate: 0, pitch: 0, volume: 100 };
    try {
      if (npc) await api.patch(`/api/npcs/${npc.id}`, d);
      else await api.post(`/api/campaigns/${campaignId()}/npcs`, d);
      box.close(); await refreshWorld(); render(); toast("NPC saved.");
    } catch (err) { toast(err.message, "error"); }
  });
}

function openQuestForm(quest = null) {
  const q = quest || { status: "active" };
  const box = modal({
    title: quest ? "Edit quest" : "New quest",
    body: `
      <form class="stack" id="quest-form">
        <label class="field"><span class="field-label">Title</span><input class="input" name="title" required value="${esc(q.title || "")}"></label>
        <div class="grid grid-2">
          <label class="field"><span class="field-label">Status</span>
            <select class="select" name="status">${QUEST_STATUSES.map((s) => `<option ${q.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>
          <label class="field"><span class="field-label">Reward</span><input class="input" name="reward" value="${esc(q.reward || "")}"></label>
        </div>
        <label class="field"><span class="field-label">Description</span><textarea class="input" name="description" rows="3">${esc(q.description || "")}</textarea></label>
        <label class="field"><span class="field-label">Notes</span><textarea class="input" name="notes" rows="2">${esc(q.notes || "")}</textarea></label>
      </form>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>${quest ? "Save" : "Add quest"}</button>`,
  });
  box.el.querySelector("[data-save]").addEventListener("click", async () => {
    const form = box.body.querySelector("#quest-form");
    if (!form.reportValidity()) return;
    const d = Object.fromEntries(new FormData(form).entries());
    try {
      if (quest) await api.patch(`/api/quests/${quest.id}`, d);
      else await api.post(`/api/campaigns/${campaignId()}/quests`, d);
      box.close(); await refreshWorld(); render(); toast("Quest saved.");
    } catch (err) { toast(err.message, "error"); }
  });
}

function openLocationForm(loc = null) {
  const l = loc || {};
  const box = modal({
    title: loc ? "Edit place" : "New place",
    body: `
      <form class="stack" id="loc-form">
        <div class="grid grid-2">
          <label class="field"><span class="field-label">Name</span><input class="input" name="name" required value="${esc(l.name || "")}"></label>
          <label class="field"><span class="field-label">Kind</span><input class="input" name="kind" value="${esc(l.kind || "Site")}" placeholder="Settlement, dungeon, wilderness…"></label>
        </div>
        <label class="field"><span class="field-label">Description</span><textarea class="input" name="description" rows="3">${esc(l.description || "")}</textarea></label>
        <label class="field"><span class="field-label">Notes</span><textarea class="input" name="notes" rows="2">${esc(l.notes || "")}</textarea></label>
      </form>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>${loc ? "Save" : "Add place"}</button>`,
  });
  box.el.querySelector("[data-save]").addEventListener("click", async () => {
    const form = box.body.querySelector("#loc-form");
    if (!form.reportValidity()) return;
    const d = Object.fromEntries(new FormData(form).entries());
    try {
      if (loc) await api.patch(`/api/locations/${loc.id}`, d);
      else await api.post(`/api/campaigns/${campaignId()}/locations`, d);
      box.close(); await refreshWorld(); render(); toast("Place saved.");
    } catch (err) { toast(err.message, "error"); }
  });
}

registerView("world", worldView);
