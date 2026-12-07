import { api } from "./api.js";
import {
  $, $$, esc, icon, dateLabel, toast, modal, speech,
} from "./ui.js";
import {
  state, registerView, campaignId, refreshWorld, render, showView,
  gold, hpClass, openJournalForm, openCampaignForm, rollDice, speakPrompt,
} from "./core.js";
import { openCharacterSheet, openCharacterWizard } from "./views-characters.js";
import { downloadJSON } from "./ui.js";

function partyCard(ch) {
  const d = ch.derived || {};
  const pct = ch.hp_max ? Math.round((ch.hp_current / ch.hp_max) * 100) : 0;
  return `
    <article class="pc-card" data-char="${ch.id}" tabindex="0" role="button" aria-label="Open ${esc(ch.name)}">
      <div class="pc-avatar" style="--pc-color:${esc(ch.color)}">${esc(ch.name.slice(0, 1))}</div>
      <div class="pc-body">
        <div class="row-between">
          <span class="pc-name">${esc(ch.name)}</span>
          <button class="icon-btn" data-speak="${ch.id}" title="Speak as ${esc(ch.name)}">${icon("speaker", "icon icon-sm")}</button>
        </div>
        <div class="pc-meta">${esc(ch.race)} ${esc(ch.klass)} · level ${ch.level}</div>
        <div class="hp-bar ${hpClass(ch.hp_current, ch.hp_max)}"><span class="hp-fill" style="width:${pct}%"></span></div>
        <div class="pc-foot">
          <span class="hp-text">${ch.hp_current}/${ch.hp_max} HP</span>
          <span class="muted small">AC ${ch.ac} · PP ${d.passive_perception ?? "—"}</span>
        </div>
      </div>
    </article>`;
}

export async function dashboardView(view) {
  if (!state.campaign) {
    view.innerHTML = `<div class="empty"><h3 class="empty-title">No campaign yet</h3>
      <p class="muted">Start one to build characters, maps, and a living world.</p>
      <button class="btn btn-primary" data-start>Start a campaign</button></div>`;
    view.querySelector("[data-start]").addEventListener("click", () => openCampaignForm(null, true));
    return;
  }
  const c = state.campaign;
  const chars = state.characters;
  const world = state.world;
  const activeQuests = world.quests.filter((q) => q.status === "active");
  const avgLevel = chars.length ? (chars.reduce((s, ch) => s + Number(ch.level), 0) / chars.length).toFixed(1) : "—";
  const totalGold = chars.reduce((s, ch) => s + Number(ch.gold_cp || 0), 0);
  const recent = world.journal.slice(0, 3);
  const rolls = state.diceLog.slice(0, 4);

  view.innerHTML = `
    <section class="hero">
      <div class="hero-inner">
        <div>
          <div class="hero-meta"><span class="badge badge-gold">Session ${c.current_session}</span>
            <span>${esc(c.setting || "Uncharted setting")}</span></div>
          <h2 class="hero-title">${esc(c.name)}</h2>
          <p class="hero-meta">${esc(c.summary || "No premise written yet. Add one from the campaign menu.")}</p>
        </div>
        <div class="hero-actions">
          <button class="btn btn-primary" data-journal-new>${icon("plus")} Journal entry</button>
          <button class="btn btn-ghost" data-campaign-edit>${icon("edit")} Campaign</button>
          <button class="btn btn-ghost" data-export title="Export campaign JSON">${icon("download")}</button>
        </div>
      </div>
    </section>

    <div class="stat-grid">
      <div class="stat"><span class="stat-label">Party</span><span class="stat-value">${chars.length}</span>
        <span class="stat-sub">${chars.length ? "heroes in the field" : "no heroes yet"}</span></div>
      <div class="stat"><span class="stat-label">Average level</span><span class="stat-value">${avgLevel}</span>
        <span class="stat-sub">${chars.length ? "party strength" : "—"}</span></div>
      <div class="stat"><span class="stat-label">Active quests</span><span class="stat-value">${activeQuests.length}</span>
        <span class="stat-sub">${world.quests.filter((q) => q.status === "completed").length} completed</span></div>
      <div class="stat"><span class="stat-label">Party coin</span><span class="stat-value gold">${gold(totalGold)}</span>
        <span class="stat-sub">across all characters</span></div>
    </div>

    <div class="grid grid-2">
      <section class="card">
        <header class="card-head"><div><h3 class="card-title">The party</h3>
          <p class="card-sub">Open a sheet, or give someone a voice.</p></div>
          <button class="btn btn-ghost btn-sm" data-add-char>${icon("plus")} New hero</button></header>
        <div class="party-strip">
          ${chars.map(partyCard).join("") || `<p class="muted">No characters yet. Build the first hero.</p>`}
        </div>
      </section>

      <section class="card">
        <header class="card-head"><div><h3 class="card-title">Open threads</h3>
          <p class="card-sub">Quests the table is chasing.</p></div>
          <button class="btn btn-ghost btn-sm" data-world>${icon("scroll")} World</button></header>
        <div class="quest-list">
          ${activeQuests.map((q) => `
            <div class="quest-item">
              <div class="row-between">
                <div><div class="quest-title">${esc(q.title)}</div>
                  <div class="quest-meta">${esc(q.description || "No description")}</div></div>
                <button class="icon-btn" data-quest-done="${q.id}" title="Mark completed">${icon("check", "icon icon-sm")}</button>
              </div>
              ${q.reward ? `<div class="quest-meta gold">Reward: ${esc(q.reward)}</div>` : ""}
            </div>`).join("") || `<p class="muted">Nothing active. Give the party a thread to pull.</p>`}
        </div>
      </section>
    </div>

    <div class="grid grid-2">
      <section class="card">
        <header class="card-head"><div><h3 class="card-title">Campaign journal</h3>
          <p class="card-sub">What happened, and what it cost.</p></div>
          <button class="btn btn-ghost btn-sm" data-journal-new>${icon("plus")} Add</button></header>
        <div class="journal-list">
          ${recent.map((j) => `
            <article class="journal-item">
              <div class="row-between"><strong>${esc(j.title)}</strong>
                <span class="journal-date">S${j.session} · ${esc(dateLabel(j.created_at))}</span></div>
              <div class="journal-body">${esc((j.body || "").slice(0, 220))}${(j.body || "").length > 220 ? "…" : ""}</div>
            </article>`).join("") || `<p class="muted">The journal is empty. Write the first line.</p>`}
        </div>
      </section>

      <div class="stack">
        <section class="card">
          <header class="card-head"><div><h3 class="card-title">DM screen</h3>
            <p class="card-sub">Notes stay on this PC.</p></div>
            <button class="btn btn-ghost btn-sm" data-reveal-dm>${icon("eye")} Reveal</button></header>
          <div class="card-body" id="dm-notes" hidden>
            <p class="muted">${esc(c.dm_notes || "No DM notes yet.")}</p>
            <button class="btn btn-ghost btn-sm" data-campaign-edit>${icon("edit")} Edit notes</button>
          </div>
        </section>
        <section class="card">
          <header class="card-head"><div><h3 class="card-title">At the table</h3>
            <p class="card-sub">Quick rolls and jumps.</p></div></header>
          <div class="card-body">
            <div class="row row-actions">
              <button class="btn btn-ghost btn-sm" data-quick-roll="1d20">${icon("dice")} d20</button>
              <button class="btn btn-ghost btn-sm" data-quick-roll="1d20" data-adv="adv">Advantage</button>
              <button class="btn btn-ghost btn-sm" data-go="maps">${icon("map")} Maps</button>
              <button class="btn btn-ghost btn-sm" data-go="combat">${icon("swords")} Combat</button>
            </div>
            <div class="divider"></div>
            <div id="dash-rolls">
              ${rolls.map((r) => `<div class="row-between small"><span class="mono">${esc(r.expr)}</span><strong>${r.total}</strong><span class="muted">${esc(r.detail)}</span></div>`).join("") || '<p class="muted small">No rolls yet this campaign.</p>'}
            </div>
          </div>
        </section>
      </div>
    </div>`;

  view.querySelectorAll("[data-journal-new]").forEach((b) => b.addEventListener("click", () => openJournalForm()));
  view.querySelector("[data-campaign-edit]")?.addEventListener("click", () => openCampaignForm(c));
  view.querySelectorAll("[data-campaign-edit]").forEach((b) => b.addEventListener("click", () => openCampaignForm(c)));
  view.querySelector("[data-add-char]").addEventListener("click", openCharacterWizard);
  view.querySelector("[data-world]").addEventListener("click", () => showView("world"));
  view.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => showView(b.dataset.go)));
  view.querySelectorAll("[data-quick-roll]").forEach((b) => b.addEventListener("click", () => rollDice(b.dataset.quickRoll, b.dataset.adv || null)));
  view.querySelectorAll("[data-quest-done]").forEach((b) => b.addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      await api.patch(`/api/quests/${b.dataset.questDone}`, { status: "completed" });
      await refreshWorld();
      render();
      toast("Quest completed. The table earns its reward.");
    } catch (err) { toast(err.message, "error"); }
  }));
  view.querySelectorAll("[data-char]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-speak]")) return;
      openCharacterSheet(Number(card.dataset.char));
    });
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") openCharacterSheet(Number(card.dataset.char));
    });
  });
  view.querySelectorAll("[data-speak]").forEach((btn) => btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const ch = state.characters.find((x) => Number(x.id) === Number(btn.dataset.speak));
    if (ch) speakPrompt(ch.voice, ch.name, ch.notes || `${ch.name}, ${ch.race} ${ch.klass}, speaks.`);
  }));
  view.querySelector("[data-reveal-dm]")?.addEventListener("click", () => {
    const notes = view.querySelector("#dm-notes");
    notes.hidden = !notes.hidden;
  });
  view.querySelector("[data-export]").addEventListener("click", async () => {
    try {
      const data = await api.get(`/api/campaigns/${campaignId()}/export`);
      downloadJSON(`${c.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.json`, data);
      toast("Campaign exported.");
    } catch (err) { toast(err.message, "error"); }
  });
}

registerView("dashboard", dashboardView);
