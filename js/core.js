import { api } from "./api.js";
import {
  $, $$, esc, icon, dateLabel, toast, confirmAction, modal, field, input,
  select, speech, downloadJSON, readFileAsDataURL,
} from "./ui.js";

/* ===================================================================== state */
export const state = {
  srd: null,
  campaigns: [],
  campaign: null,
  characters: [],
  maps: [],
  world: { npcs: [], quests: [], locations: [], journal: [] },
  encounters: [],
  view: "dashboard",
  map: null,
  mapTool: "select",
  selectedToken: null,
  palette: null,
  encounterId: null,
  invChar: null,
  worldTab: "npcs",
  diceLog: [],
  mapState: { image: null, imageSrc: "", drag: null, measure: null, fog: new Set() },
};

export const VIEW_META = {
  dashboard: ["Dashboard", "The state of the table at a glance"],
  characters: ["Party", "Characters, sheets, and character creation"],
  inventory: ["Inventory", "Equipment, coin, and carrying capacity"],
  maps: ["Battle maps", "Tokens, fog of war, and distance"],
  combat: ["Combat", "Initiative, turns, and hit points"],
  world: ["World", "NPCs, quests, places, and the campaign journal"],
};

export const ABILITY_LABEL = {
  str: "Strength", dex: "Dexterity", con: "Constitution",
  int: "Intelligence", wis: "Wisdom", cha: "Charisma",
};
export const ABILITY_SHORT = { str: "STR", dex: "DEX", con: "CON", int: "INT", wis: "WIS", cha: "CHA" };
export const DISPOSITIONS = ["friendly", "neutral", "wary", "hostile"];
export const QUEST_STATUSES = ["active", "completed", "failed"];

/* ===================================================================== helpers */
export const abilMod = (score) => Math.floor((Number(score) - 10) / 2);
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export const findByName = (list, name) =>
  (list || []).find((x) => x.name.toLowerCase() === String(name || "").toLowerCase());
export const srdClass = (name) => findByName(state.srd?.classes, name);
export const srdRace = (name) => findByName(state.srd?.races, name);
export const srdBackground = (name) => findByName(state.srd?.backgrounds, name);
export const srdMonster = (name) => findByName(state.srd?.monsters, name);

export function modText(mod) {
  const n = Number(mod) || 0;
  return n >= 0 ? `+${n}` : `${n}`;
}

export function campaignId() {
  return state.campaign?.id;
}

export function characterById(id) {
  return state.characters.find((c) => Number(c.id) === Number(id));
}

export function hpClass(current, max) {
  const pct = max ? (Number(current) / Number(max)) * 100 : 0;
  if (pct <= 33) return "low";
  if (pct <= 66) return "mid";
  return "";
}

export function gold(cp) {
  const value = Number(cp) || 0;
  if (value >= 100) return `${(value / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })} gp`;
  if (value >= 10) return `${(value / 10).toLocaleString(undefined, { maximumFractionDigits: 1 })} sp`;
  return `${value} cp`;
}

const VIEWS = {};
export function registerView(name, fn) {
  VIEWS[name] = fn;
}

export async function showView(name) {
  if (!VIEW_META[name]) return;
  state.view = name;
  if (window.location.hash !== `#${name}`) {
    history.replaceState(null, "", `#${name}`);
  }
  $$(".nav-item").forEach((btn) => btn.classList.toggle("is-active", btn.dataset.view === name));
  await render();
}

export async function render() {
  if (!state.srd) return;
  const meta = VIEW_META[state.view] || VIEW_META.dashboard;
  $("#view-title").textContent = meta[0];
  $("#view-subtitle").textContent = meta[1];
  const view = $("#view");
  view.innerHTML = "";
  const fn = VIEWS[state.view];
  if (!fn) {
    view.innerHTML = `<div class="empty"><p>View not loaded.</p></div>`;
    return;
  }
  try {
    await fn(view);
  } catch (err) {
    console.error(err);
    view.innerHTML = `<div class="empty"><div class="empty-icon">${icon("bolt", "icon icon-lg")}</div>
      <h3 class="empty-title">Something went wrong</h3><p class="muted">${esc(err.message)}</p>
      <button class="btn btn-ghost" data-retry>Try again</button></div>`;
    view.querySelector("[data-retry]")?.addEventListener("click", () => render());
  }
  view.classList.remove("fade-in");
  void view.offsetWidth;
  view.classList.add("fade-in");
}

/* ===================================================================== save state */
let saveTimer = null;
export function setSave(status) {
  const el = $("#save-state");
  if (!el) return;
  el.dataset.state = status;
  el.querySelector(".save-text").textContent =
    status === "saving" ? "Saving…" : status === "error" ? "Save failed" : "All changes saved";
  if (status === "saved") {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { el.dataset.state = "saved"; }, 400);
  }
}

export function updateRail() {
  const c = state.campaign;
  $("#rail-campaign-name").textContent = c ? c.name : "No campaign";
  $("#rail-campaign-meta").textContent = c
    ? `Session ${c.current_session} · ${state.characters.length} ${state.characters.length === 1 ? "hero" : "heroes"}`
    : "Create one to begin";
}

/* ===================================================================== data */
export async function refreshCampaigns() {
  state.campaigns = await api.get("/api/campaigns");
  return state.campaigns;
}

export async function loadCampaignData() {
  const cid = campaignId();
  if (!cid) return;
  const [campaign, characters, maps, world, encounters] = await Promise.all([
    api.get(`/api/campaigns/${cid}`),
    api.get(`/api/campaigns/${cid}/characters`),
    api.get(`/api/campaigns/${cid}/maps`),
    api.get(`/api/campaigns/${cid}/world`),
    api.get(`/api/campaigns/${cid}/encounters`),
  ]);
  state.campaign = campaign;
  state.characters = characters;
  state.maps = maps;
  state.world = world;
  state.encounters = encounters;
  if (!state.invChar || !characters.some((c) => Number(c.id) === Number(state.invChar))) {
    state.invChar = characters[0]?.id || null;
  }
  if (!state.encounterId || !encounters.some((e) => Number(e.id) === Number(state.encounterId))) {
    state.encounterId = (encounters.find((e) => e.active) || encounters[0])?.id || null;
  }
  updateRail();
}

export async function refreshCharacters() {
  if (!campaignId()) return;
  state.characters = await api.get(`/api/campaigns/${campaignId()}/characters`);
  updateRail();
}

export async function refreshWorld() {
  if (!campaignId()) return;
  state.world = await api.get(`/api/campaigns/${campaignId()}/world`);
}

export async function refreshEncounters() {
  if (!campaignId()) return;
  state.encounters = await api.get(`/api/campaigns/${campaignId()}/encounters`);
}

export async function refreshMaps() {
  if (!campaignId()) return;
  state.maps = await api.get(`/api/campaigns/${campaignId()}/maps`);
}

export async function selectCampaign(id) {
  setSave("saving");
  try {
    state.campaign = await api.get(`/api/campaigns/${id}`);
    state.invChar = null;
    state.map = null;
    state.encounterId = null;
    state.selectedToken = null;
    await loadCampaignData();
    await refreshCampaigns();
    setSave("saved");
    updateRail();
  } catch (err) {
    setSave("error");
    toast(err.message, "error");
  }
}

/* ===================================================================== dice */
export async function rollDice(expr = "1d20", advantage = null, { silent = false } = {}) {
  try {
    const result = await api.post("/api/roll", { expr, advantage, campaign_id: campaignId() || null });
    state.diceLog.unshift(result);
    state.diceLog = state.diceLog.slice(0, 30);
    renderDiceResult(result);
    if (!silent) {
      const crit = result.crit ? " — critical!" : result.crit_fail ? " — critical miss" : "";
      toast(`${expr}: ${result.total}${crit}`, result.crit ? "" : result.crit_fail ? "error" : "");
    }
    return result;
  } catch (err) {
    toast(err.message, "error");
    return null;
  }
}

export function renderDiceResult(result) {
  if (!result) return;
  const total = $("#dice-result");
  if (!total) return;
  total.innerHTML = `
    <span class="dice-result-total">${esc(result.total)}</span>
    <span class="dice-result-detail">${esc(result.detail)}${result.crit ? " · critical" : ""}${result.crit_fail ? " · miss" : ""}</span>`;
  const log = $("#dice-log");
  if (log) {
    log.innerHTML = state.diceLog.slice(0, 8).map((r) => `
      <li class="dice-log-item"><span class="mono">${esc(r.expr)}</span>
      <strong>${esc(r.total)}</strong><span class="muted small">${esc(r.detail)}</span></li>`).join("");
  }
}

/* ===================================================================== speech */
export async function speakPrompt(voice = {}, name = "Narrator", defaultText = "") {
  const cfg = { rate: 0, pitch: 0, volume: 100, voice: "", ...(voice || {}) };
  const box = modal({
    title: `Speak as ${name}`,
    body: `
      <div class="stack">
        <label class="field"><span class="field-label">Line to speak</span>
          <textarea class="input" name="line" rows="4" placeholder="What does ${esc(name)} say?">${esc(defaultText)}</textarea>
        </label>
        <div class="grid grid-2">
          <label class="field"><span class="field-label">Voice</span>
            <select class="select" name="voice">${speech.voiceOptions(cfg.voice)}</select></label>
          <label class="field"><span class="field-label">Rate <span class="muted small">${cfg.rate}</span></span>
            <input class="input" type="range" name="rate" min="-10" max="10" step="1" value="${cfg.rate}"></label>
          <label class="field"><span class="field-label">Pitch <span class="muted small">${cfg.pitch}</span></span>
            <input class="input" type="range" name="pitch" min="-50" max="50" step="5" value="${cfg.pitch}"></label>
          <label class="field"><span class="field-label">Volume <span class="muted small">${cfg.volume}%</span></span>
            <input class="input" type="range" name="volume" min="0" max="100" step="5" value="${cfg.volume}"></label>
        </div>
      </div>`,
    footer: `<button class="btn btn-ghost" data-close>Close</button>
      <button class="btn btn-ghost" data-stop>${icon("stop")} Stop</button>
      <button class="btn btn-primary" data-speak>${icon("speaker")} Speak</button>`,
  });
  const read = () => ({
    voice: box.body.querySelector('[name="voice"]').value,
    rate: Number(box.body.querySelector('[name="rate"]').value),
    pitch: Number(box.body.querySelector('[name="pitch"]').value),
    volume: Number(box.body.querySelector('[name="volume"]').value),
  });
  box.el.querySelector("[data-speak]").addEventListener("click", async () => {
    const text = box.body.querySelector('[name="line"]').value;
    if (!text.trim()) { toast("Write a line first.", "error"); return; }
    await speech.say(read(), text);
  });
  box.el.querySelector("[data-stop]").addEventListener("click", () => speech.stop());
  box.body.querySelector('[name="line"]').addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) box.el.querySelector("[data-speak]").click();
  });
}

/* ===================================================================== campaign forms */
export async function openCampaignForm(campaign = null, firstRun = false) {
  const c = campaign || {};
  const box = modal({
    title: campaign ? "Edit campaign" : "Start a campaign",
    size: "modal-lg",
    body: `
      <form class="stack" id="campaign-form">
        <div class="grid grid-2">
          <label class="field"><span class="field-label">Campaign name</span>
            <input class="input" name="name" required value="${esc(c.name || "")}" placeholder="The Ember Crown"></label>
          <label class="field"><span class="field-label">Setting</span>
            <input class="input" name="setting" value="${esc(c.setting || "")}" placeholder="The Ashen Marches"></label>
        </div>
        <label class="field"><span class="field-label">Premise</span>
          <textarea class="input" name="summary" rows="3" placeholder="One or two sentences the table can rally around.">${esc(c.summary || "")}</textarea></label>
        <div class="grid grid-2">
          <label class="field"><span class="field-label">Current session</span>
            <input class="input" type="number" min="1" name="current_session" value="${Number(c.current_session) || 1}"></label>
          <label class="field"><span class="field-label">Narrator voice</span>
            <select class="select" name="narrator_voice">${speech.voiceOptions(c.narrator_voice || "")}</select></label>
        </div>
        <label class="field"><span class="field-label">DM notes <span class="muted small">(kept in this campaign file)</span></span>
          <textarea class="input" name="dm_notes" rows="4" placeholder="Secrets, pacing, reminders.">${esc(c.dm_notes || "")}</textarea></label>
        <label class="checkbox"><input type="checkbox" name="seed_party" ${campaign ? "" : "checked"}> Seed a demo party and courtyard map on first run</label>
      </form>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button>
      <button class="btn btn-primary" data-save>${campaign ? "Save campaign" : "Create campaign"}</button>`,
  });
  box.el.querySelector("[data-save]").addEventListener("click", async () => {
    const form = box.body.querySelector("#campaign-form");
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form).entries());
    data.current_session = Number(data.current_session) || 1;
    try {
      setSave("saving");
      const saved = campaign
        ? await api.patch(`/api/campaigns/${campaign.id}`, data)
        : await api.post("/api/campaigns", data);
      box.close();
      await refreshCampaigns();
      await selectCampaign(saved.id);
      setSave("saved");
      toast(campaign ? "Campaign updated." : "Campaign created. The table is yours.");
      if (!campaign && data.seed_party) {
        toast("Tip: use the demo party, or create a hero from the Party view.");
      }
      if (firstRun) showView("dashboard");
      else render();
    } catch (err) {
      setSave("error");
      toast(err.message, "error");
    }
  });
}

export async function openCampaignMenu() {
  await refreshCampaigns();
  const current = state.campaign;
  const box = modal({
    title: "Campaign menu",
    size: "modal-lg",
    body: `
      <div class="stack">
        <div class="row-between">
          <div><h3 class="card-title">Your campaigns</h3><p class="hint">Everything is stored locally in SQLite.</p></div>
          <button class="btn btn-primary btn-sm" data-new>${icon("plus")} New campaign</button>
        </div>
        <div class="quest-list">
          ${state.campaigns.map((c) => `
            <div class="quest-item ${Number(c.id) === Number(current?.id) ? "is-current" : ""}">
              <div class="row-between">
                <div><strong>${esc(c.name)}</strong>
                  <div class="quest-meta">${esc(c.setting || "No setting")} · session ${c.current_session} · ${c.party_size} heroes</div></div>
                <div class="row-actions">
                  ${Number(c.id) === Number(current?.id) ? '<span class="badge badge-gold">Current</span>'
                    : `<button class="btn btn-ghost btn-sm" data-switch="${c.id}">Switch</button>`}
                </div>
              </div>
            </div>`).join("") || '<p class="muted">No campaigns yet.</p>'}
        </div>
        <div class="divider"></div>
        <div class="row row-actions">
          <button class="btn btn-ghost" data-edit ${current ? "" : "disabled"}>${icon("edit")} Edit current</button>
          <button class="btn btn-ghost" data-export ${current ? "" : "disabled"}>${icon("download")} Export current</button>
          <button class="btn btn-ghost" data-import>${icon("upload")} Import file</button>
          <span class="spacer"></span>
          <button class="btn btn-danger" data-delete ${current ? "" : "disabled"}>${icon("trash")} Delete current</button>
          <input type="file" accept="application/json" data-file hidden>
        </div>
      </div>`,
  });
  box.el.querySelector("[data-new]").addEventListener("click", () => { box.close(); openCampaignForm(null); });
  box.el.querySelector("[data-edit]")?.addEventListener("click", () => { box.close(); openCampaignForm(current); });
  box.body.querySelectorAll("[data-switch]").forEach((btn) => btn.addEventListener("click", async () => {
    box.close();
    await selectCampaign(Number(btn.dataset.switch));
    showView("dashboard");
  }));
  box.el.querySelector("[data-export]")?.addEventListener("click", async () => {
    try {
      const data = await api.get(`/api/campaigns/${current.id}/export`);
      downloadJSON(`${current.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.json`, data);
      toast("Campaign exported.");
    } catch (err) { toast(err.message, "error"); }
  });
  box.el.querySelector("[data-import]").addEventListener("click", () => box.el.querySelector("[data-file]").click());
  box.el.querySelector("[data-file]").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const imported = await api.post("/api/campaigns/import", data);
      box.close();
      await refreshCampaigns();
      await selectCampaign(imported.id);
      showView("dashboard");
      toast("Campaign imported.");
    } catch (err) { toast(`Import failed: ${err.message}`, "error"); }
  });
  box.el.querySelector("[data-delete]")?.addEventListener("click", async () => {
    box.close();
    if (!(await confirmAction(`Delete “${current.name}” and everything in it? This cannot be undone.`))) return;
    try {
      await api.del(`/api/campaigns/${current.id}`);
      state.campaign = null;
      state.map = null;
      state.characters = [];
      await refreshCampaigns();
      if (state.campaigns.length) await selectCampaign(state.campaigns[0].id);
      else openCampaignForm(null, true);
      showView("dashboard");
      toast("Campaign deleted.");
    } catch (err) { toast(err.message, "error"); }
  });
}

/* ===================================================================== journal */
export async function openJournalForm(entry = null) {
  const e = entry || {};
  const box = modal({
    title: entry ? "Edit journal entry" : "New journal entry",
    size: "modal-lg",
    body: `
      <form class="stack" id="journal-form">
        <div class="grid grid-3">
          <label class="field span-2"><span class="field-label">Title</span>
            <input class="input" name="title" required value="${esc(e.title || "")}" placeholder="Session 4 — Down the well"></label>
          <label class="field"><span class="field-label">Kind</span>
            <select class="select" name="kind">
              ${["session", "prep", "note", "lore"].map((k) => `<option value="${k}" ${e.kind === k ? "selected" : ""}>${k}</option>`).join("")}
            </select></label>
        </div>
        <label class="field"><span class="field-label">Entry</span>
          <textarea class="input" name="body" rows="10" placeholder="What happened? What did it cost?">${esc(e.body || "")}</textarea></label>
        <label class="field"><span class="field-label">Session number</span>
          <input class="input" type="number" min="1" name="session" value="${Number(e.session) || Number(state.campaign?.current_session) || 1}"></label>
      </form>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button>
      <button class="btn btn-primary" data-save>${entry ? "Save entry" : "Add to journal"}</button>`,
  });
  box.el.querySelector("[data-save]").addEventListener("click", async () => {
    const form = box.body.querySelector("#journal-form");
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form).entries());
    data.session = Number(data.session) || 1;
    try {
      if (entry) await api.patch(`/api/journal/${entry.id}`, data);
      else await api.post(`/api/campaigns/${campaignId()}/journal`, data);
      box.close();
      await refreshWorld();
      render();
      toast("Journal updated.");
    } catch (err) { toast(err.message, "error"); }
  });
}

/* ===================================================================== shell */
function bindShell() {
  $$(".nav-item").forEach((btn) => btn.addEventListener("click", () => showView(btn.dataset.view)));
  window.addEventListener("hashchange", () => {
    const name = window.location.hash.replace("#", "");
    if (VIEW_META[name] && name !== state.view) showView(name);
  });
  $("#campaign-menu-btn").addEventListener("click", openCampaignMenu);
  $("#campaign-switch-btn").addEventListener("click", openCampaignMenu);

  const drawer = $("#narrator-drawer");
  const scrim = $("#scrim");
  const closeDrawer = () => { drawer.hidden = true; scrim.hidden = true; speech.stop(); };
  const openDrawer = () => {
    drawer.hidden = false;
    scrim.hidden = false;
    $("#narrator-voice-mount").innerHTML = `
      <label class="field"><span class="field-label">Narrator voice</span>
        <select class="select" id="narrator-voice">${speech.voiceOptions(state.campaign?.narrator_voice || "")}</select></label>`;
    setTimeout(() => $("#narrator-text").focus(), 60);
  };
  $("#narrator-btn").addEventListener("click", openDrawer);
  drawer.querySelectorAll("[data-close-drawer]").forEach((b) => b.addEventListener("click", closeDrawer));
  scrim.addEventListener("click", closeDrawer);
  $("#narrator-speak").addEventListener("click", async () => {
    const text = $("#narrator-text").value;
    if (!text.trim()) { toast("Write something for the narrator to say.", "error"); return; }
    const voice = $("#narrator-voice")?.value || "";
    if (state.campaign && voice !== state.campaign.narrator_voice) {
      try { await api.patch(`/api/campaigns/${state.campaign.id}`, { narrator_voice: voice }); state.campaign.narrator_voice = voice; }
      catch { /* non-fatal */ }
    }
    $("#narrator-speak").classList.add("is-speaking");
    await speech.say({ voice, rate: 0, pitch: 0, volume: 100 }, text);
    $("#narrator-speak").classList.remove("is-speaking");
  });
  $("#narrator-stop").addEventListener("click", () => speech.stop());

  const tray = $("#dice-tray");
  const toggleTray = (force) => {
    const show = force !== undefined ? force : tray.hidden;
    tray.hidden = !show;
    if (show) {
      $("#dice-buttons").innerHTML = [4, 6, 8, 10, 12, 20, 100]
        .map((d) => `<button class="die-btn" data-die="${d}" type="button">d${d}</button>`).join("");
      $$("#dice-buttons .die-btn").forEach((b) =>
        b.addEventListener("click", () => rollDice(`1d${b.dataset.die}`)));
      renderDiceResult(state.diceLog[0]);
    }
  };
  $("#dice-btn").addEventListener("click", () => toggleTray());
  tray.querySelectorAll("[data-close-dice]").forEach((b) => b.addEventListener("click", () => toggleTray(false)));
  $("#dice-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const expr = $("#dice-expr").value.trim() || "1d20";
    rollDice(expr);
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.matches("input, textarea, select")) return;
    if (e.key === "d" || e.key === "D") toggleTray();
    if (e.key === "n" || e.key === "N") openDrawer();
    if (e.key === "Escape") { toggleTray(false); }
  });
  window.speechSynthesis?.addEventListener?.("voiceschanged", () => speech.load());
}

export function emptyState(title, message, action = "") {
  return `<div class="empty"><div class="empty-icon">${icon("d20", "icon icon-lg")}</div>
    <h3 class="empty-title">${esc(title)}</h3><p class="muted">${esc(message)}</p>${action}</div>`;
}

/* ===================================================================== boot */
export async function boot() {
  bindShell();
  try {
    state.srd = await api.get("/api/srd");
    await speech.load();
    await refreshCampaigns();
    if (state.campaigns.length) {
      await selectCampaign(state.campaigns[0].id);
    } else {
      updateRail();
      await render();
      openCampaignForm(null, true);
      return;
    }
    updateRail();
    const initial = window.location.hash.replace("#", "");
    await showView(VIEW_META[initial] ? initial : "dashboard");
  } catch (err) {
    console.error(err);
    $("#view").innerHTML = `<div class="empty"><h3 class="empty-title">Cannot reach the local server</h3>
      <p class="muted">${esc(err.message)}</p>
      <p class="hint">Start it with <code>run.ps1</code> or <code>python server/app.py</code>, then reload.</p></div>`;
  }
}
