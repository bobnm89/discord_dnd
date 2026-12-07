import { api } from "./api.js";
import {
  $, $$, esc, icon, toast, confirmAction, modal, speech, field, input, select, money,
} from "./ui.js";
import {
  state, registerView, campaignId, refreshCharacters, render, showView,
  ABILITY_LABEL, ABILITY_SHORT, abilMod, modText, hpClass, gold,
} from "./core.js";
import { openCharacterWizard } from "./views-wizard.js";

export { openCharacterWizard };

function skillRows(ch) {
  const skills = state.srd.skills;
  const d = ch.derived;
  const prof = ch.proficiencies || [];
  const exp = ch.expertise || [];
  return Object.keys(skills).sort().map((name) => {
    const isProf = prof.includes(name);
    const isExp = exp.includes(name);
    return `<div class="skill-row" data-skill="${esc(name)}" role="button" tabindex="0" title="Click to toggle proficiency">
      <span class="prof-dot ${isProf || isExp ? "is-on" : ""}" aria-label="${isProf ? "proficient" : "not proficient"}"></span>
      <span>${esc(name)}</span>
      <span class="spacer"></span>
      <strong class="mono">${modText(d.skills[name])}</strong>
      <span class="muted small">${ABILITY_SHORT[skills[name]]}</span>
      ${isExp ? '<span class="badge badge-gold">exp</span>' : ""}
    </div>`;
  }).join("");
}

function abilityBoxes(ch) {
  return ["str", "dex", "con", "int", "wis", "cha"].map((a) => `
    <div class="ability-box">
      <span class="ability-name">${ABILITY_SHORT[a]}</span>
      <span class="ability-score">${ch[a]}</span>
      <span class="ability-mod">${modText(abilMod(ch[a]))}</span>
    </div>`).join("");
}

function characterCard(ch) {
  const d = ch.derived;
  const pct = ch.hp_max ? Math.round((ch.hp_current / ch.hp_max) * 100) : 0;
  return `
    <article class="card pc-card" data-open="${ch.id}">
      <div class="pc-avatar" style="--pc-color:${esc(ch.color)}">${esc(ch.name.slice(0, 1))}</div>
      <div class="pc-body">
        <div class="row-between">
          <span class="pc-name">${esc(ch.name)}</span>
          <span class="badge badge-gray">Lv ${ch.level}</span>
        </div>
        <div class="pc-meta">${esc(ch.race)}${ch.subrace ? ` (${esc(ch.subrace)})` : ""} ${esc(ch.klass)}${ch.subclass ? ` · ${esc(ch.subclass)}` : ""}</div>
        <div class="hp-bar ${hpClass(ch.hp_current, ch.hp_max)}"><span class="hp-fill" style="width:${pct}%"></span></div>
        <div class="pc-foot"><span class="hp-text">${ch.hp_current}/${ch.hp_max} HP</span>
          <span class="muted small">AC ${ch.ac} · ${d.passive_perception} PP</span></div>
        <div class="row-actions" style="margin-top:8px">
          <button class="btn btn-ghost btn-sm" data-sheet="${ch.id}">${icon("scroll")} Sheet</button>
          <button class="btn btn-ghost btn-sm" data-voice="${ch.id}">${icon("speaker")} Speak</button>
          <button class="btn btn-ghost btn-sm" data-inv="${ch.id}">${icon("backpack")} Gear</button>
        </div>
      </div>
    </article>`;
}

export async function charactersView(view) {
  if (!state.campaign) {
    view.innerHTML = `<div class="empty"><p>Start a campaign first.</p></div>`;
    return;
  }
  view.innerHTML = `
    <div class="row-between" style="margin-bottom:16px">
      <div><h2 class="card-title" style="font-size:1.35rem">The party</h2>
        <p class="hint">${state.characters.length} heroes · average level ${state.characters.length ? (state.characters.reduce((s, c) => s + c.level, 0) / state.characters.length).toFixed(1) : "—"}</p></div>
      <button class="btn btn-primary" data-create>${icon("plus")} Create character</button>
    </div>
    <div class="grid grid-3">
      ${state.characters.map(characterCard).join("")}
      <button class="card empty" data-create style="min-height:220px">
        <div class="empty-icon">${icon("plus", "icon icon-lg")}</div>
        <strong>New hero</strong><span class="muted small">Race, class, abilities, voice</span>
      </button>
    </div>`;

  view.querySelectorAll("[data-create]").forEach((b) => b.addEventListener("click", openCharacterWizard));
  view.querySelectorAll("[data-open]").forEach((card) => card.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    openCharacterSheet(Number(card.dataset.open));
  }));
  view.querySelectorAll("[data-sheet]").forEach((b) => b.addEventListener("click", () => openCharacterSheet(Number(b.dataset.sheet))));
  view.querySelectorAll("[data-inv]").forEach((b) => b.addEventListener("click", () => {
    state.invChar = Number(b.dataset.inv);
    showView("inventory");
  }));
  view.querySelectorAll("[data-voice]").forEach((b) => b.addEventListener("click", () => {
    const ch = state.characters.find((x) => Number(x.id) === Number(b.dataset.voice));
    if (ch) import("./core.js").then((m) => m.speakPrompt(ch.voice, ch.name, ch.notes || `${ch.name}, ${ch.race} ${ch.klass}, speaks.`));
  }));
}

function sheetHTML(ch) {
  const d = ch.derived;
  const pct = ch.hp_max ? Math.round((ch.hp_current / ch.hp_max) * 100) : 0;
  const spellAbility = d.spell_ability;
  const dc = spellAbility ? 8 + d.prof + abilMod(ch[spellAbility]) : null;
  const atk = spellAbility ? d.prof + abilMod(ch[spellAbility]) : null;
  const conditions = ch.conditions || [];
  const invWeight = ch.encumbrance || { weight: 0, capacity: 1 };
  return `
    <div class="row-between" style="align-items:flex-start;gap:16px">
      <div class="row" style="gap:14px;align-items:center">
        <div class="pc-avatar" style="--pc-color:${esc(ch.color)};width:64px;height:64px;font-size:1.6rem">${esc(ch.name.slice(0, 1))}</div>
        <div>
          <h3 class="card-title" style="font-size:1.5rem">${esc(ch.name)}</h3>
          <div class="pc-meta">${esc(ch.race)}${ch.subrace ? ` (${esc(ch.subrace)})` : ""} · ${esc(ch.klass)}${ch.subclass ? ` (${esc(ch.subclass)})` : ""} · level ${ch.level}</div>
          <div class="pc-meta">${esc(ch.background)}${ch.alignment ? ` · ${esc(ch.alignment)}` : ""} · ${ch.xp} XP</div>
        </div>
      </div>
      <div class="chips">
        <span class="badge badge-gold">AC ${ch.ac}</span>
        <span class="badge badge-blue">Speed ${ch.speed} ft</span>
        <span class="badge badge-gray">Prof ${modText(d.prof)}</span>
        ${dc ? `<span class="badge badge-purple">Spell DC ${dc}</span>` : ""}
      </div>
    </div>

    <div class="sheet-grid" style="margin-top:18px">
      <section class="sheet-section">
        <h4 class="sheet-title">Abilities & saves</h4>
        <div class="ability-grid">${abilityBoxes(ch)}</div>
        <div class="divider"></div>
        <div class="skill-list">
          ${["str", "dex", "con", "int", "wis", "cha"].map((a) => `
            <div class="save-row"><span>${ABILITY_LABEL[a]}</span><span class="spacer"></span>
              <strong class="mono">${modText(d.saves[a])}</strong>
              ${d.class_saves?.includes(a) ? '<span class="prof-dot is-on"></span>' : '<span class="prof-dot"></span>'}</div>`).join("")}
        </div>
        <div class="row-actions" style="margin-top:8px">
          <button class="btn btn-ghost btn-sm" data-roll="1d20${modText(d.initiative)}">${icon("dice")} Initiative ${modText(d.initiative)}</button>
          <button class="btn btn-ghost btn-sm" data-roll="1d20${modText(d.passive_perception - 10)}">${icon("eye")} Perception</button>
        </div>
      </section>

      <section class="sheet-section">
        <h4 class="sheet-title">Skills <span class="muted small">(click a row)</span></h4>
        <div class="skill-list">${skillRows(ch)}</div>
      </section>

      <section class="sheet-section">
        <h4 class="sheet-title">Hit points</h4>
        <div class="hp-bar ${hpClass(ch.hp_current, ch.hp_max)}" style="height:14px">
          <span class="hp-fill" style="width:${pct}%"></span></div>
        <div class="row-between" style="margin:8px 0">
          <strong class="mono" style="font-size:1.3rem">${ch.hp_current} / ${ch.hp_max}</strong>
          <span class="muted">${ch.temp_hp ? `+${ch.temp_hp} temp` : ""}</span>
        </div>
        <div class="hp-controls">
          <button class="btn btn-ghost btn-sm" data-hp="-5">−5</button>
          <button class="btn btn-ghost btn-sm" data-hp="-1">−1</button>
          <button class="btn btn-ghost btn-sm" data-hp="1">+1</button>
          <button class="btn btn-ghost btn-sm" data-hp="5">+5</button>
        </div>
        <div class="row-actions" style="margin-top:8px">
          <button class="btn btn-ghost btn-sm" data-rest="short">${icon("moon")} Short rest</button>
          <button class="btn btn-ghost btn-sm" data-rest="long">${icon("star")} Long rest</button>
        </div>
        <p class="hint">Hit dice: ${ch.hit_dice_left}/${ch.level} d${d.hit_die_sides}</p>

        <div class="divider"></div>
        <h4 class="sheet-title">Conditions</h4>
        <div class="chips" data-conditions>
          ${conditions.map((c) => `<span class="chip">${esc(c)} <button class="icon-btn" data-cond-remove="${esc(c)}" aria-label="Remove ${esc(c)}">×</button></span>`).join("") || '<span class="muted small">None</span>'}
        </div>
        <div class="row-actions" style="margin-top:8px">
          <select class="select" data-cond-select style="max-width:190px">
            <option value="">Add condition…</option>
            ${state.srd.conditions.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join("")}
          </select>
          <button class="btn btn-ghost btn-sm" data-cond-add>Add</button>
        </div>
      </section>

      <section class="sheet-section">
        <h4 class="sheet-title">Features</h4>
        <div class="stack-sm">
          ${(ch.features || []).map((f) => `<div><strong>${esc(f.name)}</strong> <span class="muted small">Lv ${f.level || 1}</span>
            <div class="muted small">${esc(f.desc || "")}</div></div>`).join("") || '<p class="muted small">No features recorded.</p>'}
        </div>
        <div class="divider"></div>
        <div class="row-between"><h4 class="sheet-title">Spells</h4>
          <button class="btn btn-ghost btn-sm" data-spell-add>${icon("plus")} Add</button></div>
        <div class="chips">
          ${(ch.spells || []).map((s) => `<span class="chip">${esc(s)} <button class="icon-btn" data-spell-remove="${esc(s)}" aria-label="Remove ${esc(s)}">×</button></span>`).join("") || '<span class="muted small">No spells prepared.</span>'}
        </div>
        ${spellAbility ? `<p class="hint">Spell attack ${modText(atk)} · save DC ${dc} · ${ABILITY_LABEL[spellAbility]}</p>` : ""}
        <div class="divider"></div>
        <h4 class="sheet-title">Notes</h4>
        <p class="muted small">${esc(ch.notes || "No notes.")}</p>
        <p class="muted small">${esc(ch.appearance || "")}</p>
      </section>

      <section class="sheet-section">
        <h4 class="sheet-title">Voice</h4>
        <div class="stack-sm">
          <label class="field"><span class="field-label">Windows voice</span>
            <select class="select" data-voice-select>${speech.voiceOptions(ch.voice?.voice || "")}</select></label>
          <div class="grid grid-2">
            <label class="field"><span class="field-label">Rate</span>
              <input class="input" type="range" min="-10" max="10" step="1" data-voice-rate value="${ch.voice?.rate ?? 0}"></label>
            <label class="field"><span class="field-label">Pitch</span>
              <input class="input" type="range" min="-50" max="50" step="5" data-voice-pitch value="${ch.voice?.pitch ?? 0}"></label>
          </div>
          <label class="field"><span class="field-label">Test line</span>
            <textarea class="input" rows="3" data-voice-line>${esc(ch.notes || `I am ${ch.name}. The road is long, but I have not lost it yet.`)}</textarea></label>
          <div class="row-actions">
            <button class="btn btn-primary btn-sm" data-voice-speak>${icon("speaker")} Speak</button>
            <button class="btn btn-ghost btn-sm" data-voice-save>Save voice</button>
            <button class="btn btn-ghost btn-sm" data-voice-stop>${icon("stop")} Stop</button>
          </div>
        </div>
        <div class="divider"></div>
        <h4 class="sheet-title">Carrying</h4>
        <div class="weight-bar"><span class="weight-fill ${invWeight.weight > invWeight.capacity ? "is-over" : ""}" style="width:${Math.min(100, (invWeight.weight / (invWeight.capacity || 1)) * 100)}%"></span></div>
        <p class="hint">${invWeight.weight} / ${invWeight.capacity} lb · ${invWeight.status} · ${gold(ch.gold_cp)}</p>
        <button class="btn btn-ghost btn-sm" data-go-inv>${icon("backpack")} Open inventory</button>
      </section>
    </div>`;
}

export async function openCharacterSheet(id) {
  const ch = state.characters.find((c) => Number(c.id) === Number(id));
  if (!ch) { toast("Character not found.", "error"); return; }
  const reopen = async () => {
    box.close();
    await refreshCharacters();
    await openCharacterSheet(id);
    render();
  };
  const box = modal({
    title: "Character sheet",
    size: "modal-lg",
    body: sheetHTML(ch),
    footer: `
      <button class="btn btn-danger btn-sm" data-delete>${icon("trash")} Delete</button>
      <span class="spacer"></span>
      <button class="btn btn-ghost btn-sm" data-rest="long">${icon("star")} Long rest</button>
      <button class="btn btn-ghost btn-sm" data-level>${icon("star")} Level up</button>
      <button class="btn btn-ghost btn-sm" data-edit>${icon("edit")} Edit</button>
      <button class="btn btn-primary btn-sm" data-close>Done</button>`,
  });
  const body = box.body;

  body.querySelectorAll("[data-hp]").forEach((b) => b.addEventListener("click", async () => {
    const next = Math.max(0, Math.min(ch.hp_max, ch.hp_current + Number(b.dataset.hp)));
    try {
      await api.patch(`/api/characters/${id}`, { hp_current: next });
      await reopen();
    } catch (err) { toast(err.message, "error"); }
  }));
  box.el.querySelectorAll("[data-rest]").forEach((b) => b.addEventListener("click", async () => {
    try {
      const res = await api.post(`/api/characters/${id}/rest`, { kind: b.dataset.rest });
      toast(b.dataset.rest === "long"
        ? `Long rest complete. Hit points restored, ${res.character.hit_dice_left} hit dice available.`
        : `Short rest: spent ${res.spent} hit die, regained ${res.healed} HP (${res.hit_dice_left} left).`);
      await reopen();
    } catch (err) { toast(err.message, "error"); }
  }));
  body.querySelectorAll("[data-skill]").forEach((row) => row.addEventListener("click", async () => {
    const name = row.dataset.skill;
    const prof = new Set(ch.proficiencies || []);
    if (prof.has(name)) prof.delete(name); else prof.add(name);
    try {
      await api.patch(`/api/characters/${id}`, { proficiencies: [...prof] });
      await reopen();
    } catch (err) { toast(err.message, "error"); }
  }));
  body.querySelector("[data-cond-add]").addEventListener("click", async () => {
    const value = body.querySelector("[data-cond-select]").value;
    if (!value) return;
    try {
      await api.patch(`/api/characters/${id}`, { conditions: [...new Set([...(ch.conditions || []), value])] });
      await reopen();
    } catch (err) { toast(err.message, "error"); }
  });
  body.querySelectorAll("[data-cond-remove]").forEach((b) => b.addEventListener("click", async () => {
    try {
      await api.patch(`/api/characters/${id}`, { conditions: (ch.conditions || []).filter((c) => c !== b.dataset.condRemove) });
      await reopen();
    } catch (err) { toast(err.message, "error"); }
  }));
  body.querySelector("[data-spell-add]").addEventListener("click", () => openSpellPicker(ch, reopen));
  body.querySelectorAll("[data-spell-remove]").forEach((b) => b.addEventListener("click", async () => {
    try {
      await api.patch(`/api/characters/${id}`, { spells: (ch.spells || []).filter((s) => s !== b.dataset.spellRemove) });
      await reopen();
    } catch (err) { toast(err.message, "error"); }
  }));
  body.querySelectorAll("[data-roll]").forEach((b) => b.addEventListener("click", () => import("./core.js").then((m) => m.rollDice(b.dataset.roll))));

  const readVoice = () => ({
    voice: body.querySelector("[data-voice-select]").value,
    rate: Number(body.querySelector("[data-voice-rate]").value),
    pitch: Number(body.querySelector("[data-voice-pitch]").value),
    volume: 100,
  });
  body.querySelector("[data-voice-speak]").addEventListener("click", () => {
    const text = body.querySelector("[data-voice-line]").value;
    speech.say(readVoice(), text);
  });
  body.querySelector("[data-voice-stop]").addEventListener("click", () => speech.stop());
  body.querySelector("[data-voice-save]").addEventListener("click", async () => {
    try {
      await api.patch(`/api/characters/${id}`, { voice: readVoice() });
      ch.voice = readVoice();
      toast("Voice saved.");
    } catch (err) { toast(err.message, "error"); }
  });
  body.querySelector("[data-go-inv]").addEventListener("click", () => {
    box.close();
    state.invChar = id;
    showView("inventory");
  });

  box.el.querySelector("[data-edit]").addEventListener("click", () => { box.close(); openCharacterEdit(ch, reopen); });
  box.el.querySelector("[data-level]").addEventListener("click", async () => {
    try {
      const res = await api.post(`/api/characters/${id}/level-up`, {});
      toast(`Level ${res.level}! +${res.hp_gain} max HP.`);
      await reopen();
    } catch (err) { toast(err.message, "error"); }
  });
  box.el.querySelector("[data-delete]").addEventListener("click", async () => {
    box.close();
    if (!(await confirmAction(`Delete ${ch.name}? Their inventory will go with them.`))) return;
    try {
      await api.del(`/api/characters/${id}`);
      await refreshCharacters();
      render();
      toast("Character deleted.");
    } catch (err) { toast(err.message, "error"); }
  });
}

function openSpellPicker(ch, reopen) {
  const spells = state.srd.spells.filter((s) => !(ch.spells || []).includes(s.name));
  const box = modal({
    title: "Add a spell",
    body: `
      <div class="stack">
        <label class="field"><span class="field-label">Spell</span>
          <select class="select" data-spell>${spells.map((s) => `<option value="${esc(s.name)}">${esc(s.name)} · ${s.level === 0 ? "cantrip" : `level ${s.level}`} · ${esc(s.school)}</option>`).join("")}</select></label>
        <p class="hint" data-preview></p>
      </div>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-add>Add spell</button>`,
  });
  const sel = box.el.querySelector("[data-spell]");
  const update = () => {
    const spell = spells.find((s) => s.name === sel.value);
    box.el.querySelector("[data-preview]").textContent = spell ? `${spell.casting_time} · ${spell.range} · ${spell.duration}. ${spell.desc}` : "";
  };
  sel.addEventListener("change", update);
  update();
  box.el.querySelector("[data-add]").addEventListener("click", async () => {
    try {
      await api.patch(`/api/characters/${ch.id}`, { spells: [...(ch.spells || []), sel.value] });
      box.close();
      await reopen();
    } catch (err) { toast(err.message, "error"); }
  });
}

export function openCharacterEdit(ch, onSaved) {
  const voice = ch.voice || {};
  const box = modal({
    title: `Edit ${ch.name}`,
    size: "modal-lg",
    body: `
      <form class="stack" id="char-edit">
        <div class="grid grid-3">
          <label class="field span-2"><span class="field-label">Name</span>
            <input class="input" name="name" required value="${esc(ch.name)}"></label>
          <label class="field"><span class="field-label">Level</span>
            <input class="input" type="number" min="1" max="20" name="level" value="${ch.level}"></label>
          <label class="field"><span class="field-label">XP</span>
            <input class="input" type="number" min="0" name="xp" value="${ch.xp}"></label>
          <label class="field"><span class="field-label">Subclass</span>
            <input class="input" name="subclass" value="${esc(ch.subclass || "")}"></label>
          <label class="field"><span class="field-label">Alignment</span>
            <input class="input" name="alignment" value="${esc(ch.alignment || "")}"></label>
          <label class="field"><span class="field-label">Current HP</span>
            <input class="input" type="number" name="hp_current" value="${ch.hp_current}"></label>
          <label class="field"><span class="field-label">Max HP</span>
            <input class="input" type="number" name="hp_max" value="${ch.hp_max}"></label>
          <label class="field"><span class="field-label">Temp HP</span>
            <input class="input" type="number" min="0" name="temp_hp" value="${ch.temp_hp}"></label>
          <label class="field"><span class="field-label">AC</span>
            <input class="input" type="number" name="ac" value="${ch.ac}"></label>
          <label class="field"><span class="field-label">Speed</span>
            <input class="input" type="number" name="speed" value="${ch.speed}"></label>
          <label class="field"><span class="field-label">Gold (gp)</span>
            <input class="input" type="number" step="0.01" name="gold_gp" value="${(ch.gold_cp / 100).toFixed(2)}"></label>
          <label class="field"><span class="field-label">Color</span>
            <input class="input" type="color" name="color" value="${esc(ch.color)}"></label>
        </div>
        <label class="field"><span class="field-label">Appearance</span>
          <textarea class="input" name="appearance" rows="2">${esc(ch.appearance || "")}</textarea></label>
        <label class="field"><span class="field-label">Notes</span>
          <textarea class="input" name="notes" rows="3">${esc(ch.notes || "")}</textarea></label>
        <div class="grid grid-3">
          <label class="field"><span class="field-label">Voice</span>
            <select class="select" name="voice">${speech.voiceOptions(voice.voice || "")}</select></label>
          <label class="field"><span class="field-label">Rate</span>
            <input class="input" type="number" min="-10" max="10" name="rate" value="${voice.rate ?? 0}"></label>
          <label class="field"><span class="field-label">Pitch</span>
            <input class="input" type="number" min="-50" max="50" name="pitch" value="${voice.pitch ?? 0}"></label>
        </div>
      </form>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>Save changes</button>`,
  });
  box.el.querySelector("[data-save]").addEventListener("click", async () => {
    const form = box.body.querySelector("#char-edit");
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form).entries());
    const payload = {
      name: data.name, level: Number(data.level), xp: Number(data.xp), subclass: data.subclass,
      alignment: data.alignment, hp_current: Number(data.hp_current), hp_max: Number(data.hp_max),
      temp_hp: Number(data.temp_hp), ac: Number(data.ac), speed: Number(data.speed),
      gold_cp: Math.round(Number(data.gold_gp) * 100), color: data.color,
      appearance: data.appearance, notes: data.notes,
      voice: { voice: data.voice, rate: Number(data.rate), pitch: Number(data.pitch), volume: 100 },
    };
    try {
      await api.patch(`/api/characters/${ch.id}`, payload);
      box.close();
      await refreshCharacters();
      if (onSaved) await onSaved(); else render();
      toast("Character updated.");
    } catch (err) { toast(err.message, "error"); }
  });
}

registerView("characters", charactersView);
