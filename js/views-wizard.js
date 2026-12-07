import { api } from "./api.js";
import { esc, icon, toast, modal, speech } from "./ui.js";
import {
  state, campaignId, refreshCharacters, showView, ABILITY_LABEL, ABILITY_SHORT,
  abilMod, modText, srdClass, srdRace, srdBackground, clamp,
} from "./core.js";

const ORDER = ["str", "dex", "con", "int", "wis", "cha"];

function roll4d6() {
  return Array.from({ length: 4 }, () => 1 + Math.floor(Math.random() * 6))
    .sort((a, b) => b - a).slice(0, 3).reduce((s, n) => s + n, 0);
}

function racialBonuses(wiz) {
  const race = srdRace(wiz.race) || {};
  const sub = (race.subraces || []).find((s) => s.name === wiz.subrace);
  const out = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  for (const [k, v] of Object.entries(race.ability_bonuses || {})) out[k] = (out[k] || 0) + Number(v);
  for (const [k, v] of Object.entries(sub?.ability_bonuses || {})) out[k] = (out[k] || 0) + Number(v);
  return out;
}

function finalScores(wiz) {
  const bonus = racialBonuses(wiz);
  const out = {};
  for (const a of ORDER) out[a] = clamp(Number(wiz.base[a]) + bonus[a], 1, 30);
  return out;
}

function preview(wiz) {
  const scores = finalScores(wiz);
  const klass = srdClass(wiz.klass);
  const race = srdRace(wiz.race);
  const sides = klass?.hit_die || 8;
  const con = abilMod(scores.con);
  const level = Number(wiz.level) || 1;
  const hp = Math.max(1, sides + con + (level - 1) * (Math.floor(sides / 2) + 1 + con));
  return {
    scores, hp, ac: 10 + abilMod(scores.dex), speed: race?.speed || 30,
    prof: level >= 5 ? 3 : 2, sides,
  };
}

function readStep(wiz, root) {
  root.querySelectorAll("[name]").forEach((el) => {
    const name = el.name;
    if (el.type === "checkbox") {
      if (name === "skills[]") {
        wiz.skills = Array.from(root.querySelectorAll('[name="skills[]"]:checked')).map((x) => x.value);
      } else {
        wiz[name] = el.checked;
      }
      return;
    }
    if (name.startsWith("ability_")) {
      wiz.base[name.slice(8)] = clamp(Number(el.value) || 10, 1, 30);
      return;
    }
    if (name === "voice") {
      wiz.voice = { ...(wiz.voice || {}), voice: el.value };
      return;
    }
    if (["level", "rate", "pitch"].includes(name)) wiz[name] = Number(el.value);
    else wiz[name] = el.value;
  });
}

function identityStep(wiz) {
  const race = srdRace(wiz.race) || {};
  const subraces = race.subraces || [];
  const klass = srdClass(wiz.klass) || {};
  const bonus = racialBonuses(wiz);
  return `
    <div class="wizard">
      <div class="grid grid-3">
        <label class="field span-2"><span class="field-label">Character name</span>
          <input class="input" name="name" value="${esc(wiz.name)}" placeholder="Rowan Ashford" autofocus></label>
        <label class="field"><span class="field-label">Level</span>
          <input class="input" type="number" min="1" max="20" name="level" value="${wiz.level}"></label>
        <label class="field"><span class="field-label">Race</span>
          <select class="select" name="race">${state.srd.races.map((r) => `<option value="${esc(r.name)}" ${r.name === wiz.race ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select></label>
        <label class="field"><span class="field-label">Subrace</span>
          <select class="select" name="subrace">
            <option value="">— none —</option>
            ${subraces.map((s) => `<option value="${esc(s.name)}" ${s.name === wiz.subrace ? "selected" : ""}>${esc(s.name)}</option>`).join("")}
          </select></label>
        <label class="field"><span class="field-label">Class</span>
          <select class="select" name="klass">${state.srd.classes.map((c) => `<option value="${esc(c.name)}" ${c.name === wiz.klass ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
        <label class="field"><span class="field-label">Background</span>
          <select class="select" name="background">${state.srd.backgrounds.map((b) => `<option value="${esc(b.name)}" ${b.name === wiz.background ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select></label>
        <label class="field"><span class="field-label">Alignment</span>
          <input class="input" name="alignment" value="${esc(wiz.alignment)}" placeholder="Neutral Good"></label>
      </div>

      <div class="divider"></div>
      <div class="row-between">
        <div><h4 class="sheet-title">Ability scores</h4><p class="hint">Base scores. Racial bonuses are applied on creation.</p></div>
        <div class="row-actions">
          <button class="btn btn-ghost btn-sm" type="button" data-method="standard">Standard array</button>
          <button class="btn btn-ghost btn-sm" type="button" data-method="roll">Roll 4d6</button>
          <button class="btn btn-ghost btn-sm" type="button" data-method="reset">Reset to 10</button>
        </div>
      </div>
      <div class="ability-grid" style="margin-top:10px">
        ${ORDER.map((a) => {
          const score = Number(wiz.base[a]);
          const final = score + bonus[a];
          return `<label class="ability-box" style="cursor:default">
            <span class="ability-name">${ABILITY_SHORT[a]}</span>
            <input class="input" type="number" min="8" max="18" name="ability_${a}" value="${score}" style="text-align:center;padding:6px">
            <span class="ability-mod">${modText(abilMod(final))}</span>
            <span class="muted small">${bonus[a] ? `+${bonus[a]} racial` : ""}</span>
          </label>`;
        }).join("")}
      </div>
      <p class="hint">${esc(race.desc || "")} ${esc(klass.desc || "")}</p>
      <div class="preview-box" data-preview></div>
    </div>`;
}

function skillsStep(wiz) {
  const klass = srdClass(wiz.klass) || {};
  const bg = srdBackground(wiz.background) || {};
  const choices = klass.skill_choices || [];
  const selected = wiz.skills || [];
  const p = preview(wiz);
  return `
    <div class="wizard">
      <div class="grid grid-2">
        <div>
          <h4 class="sheet-title">Class skills <span class="muted small">(${selected.length}/${klass.num_skills || 2})</span></h4>
          <p class="hint">Choose ${klass.num_skills || 2} from your class list.</p>
          <div class="choice-grid" data-skills>
            ${choices.map((s) => `<label class="choice ${selected.includes(s) ? "is-selected" : ""}">
              <input type="checkbox" name="skills[]" value="${esc(s)}" ${selected.includes(s) ? "checked" : ""} style="display:none">
              <span class="choice-title">${esc(s)}</span></label>`).join("")}
          </div>
        </div>
        <div>
          <h4 class="sheet-title">Background</h4>
          <p class="hint">${esc(bg.name)} grants ${esc((bg.skills || []).join(", "))}. ${esc(bg.feature?.desc || "")}</p>
          <div class="divider"></div>
          <h4 class="sheet-title">Subclass <span class="muted small">(optional)</span></h4>
          <label class="field"><input class="input" name="subclass" value="${esc(wiz.subclass)}" placeholder="Champion, Evocation…"></label>
          <div class="grid grid-2">
            <label class="field"><span class="field-label">Token color</span>
              <input class="input" type="color" name="color" value="${esc(wiz.color)}"></label>
            <label class="field"><span class="field-label">Voice</span>
              <select class="select" name="voice">${speech.voiceOptions(wiz.voice?.voice || "")}</select></label>
            <label class="field"><span class="field-label">Rate</span>
              <input class="input" type="number" min="-10" max="10" name="rate" value="${wiz.voice?.rate ?? 0}"></label>
            <label class="field"><span class="field-label">Pitch</span>
              <input class="input" type="number" min="-50" max="50" name="pitch" value="${wiz.voice?.pitch ?? 0}"></label>
          </div>
          <label class="field"><span class="field-label">Appearance</span>
            <textarea class="input" name="appearance" rows="2" placeholder="What does the table see?">${esc(wiz.appearance)}</textarea></label>
          <label class="field"><span class="field-label">Notes & ties</span>
            <textarea class="input" name="notes" rows="2" placeholder="Hooks, debts, people they love.">${esc(wiz.notes)}</textarea></label>
        </div>
      </div>
      <div class="preview-box" data-preview>
        <strong>${esc(wiz.name || "Unnamed hero")}</strong> · ${esc(wiz.race)} ${esc(wiz.klass)} ${wiz.level}
        · ${p.hp} HP · AC ${p.ac} · Speed ${p.speed} ft · Proficiency ${modText(p.prof)}
      </div>
    </div>`;
}

function reviewStep(wiz) {
  const p = preview(wiz);
  const bg = srdBackground(wiz.background) || {};
  const profs = [...new Set([...(bg.skills || []), ...(wiz.skills || [])])];
  return `
    <div class="wizard">
      <div class="row" style="gap:14px;align-items:center">
        <div class="pc-avatar" style="--pc-color:${esc(wiz.color)};width:60px;height:60px;font-size:1.5rem">${esc((wiz.name || "?").slice(0, 1))}</div>
        <div><h3 class="card-title" style="font-size:1.4rem">${esc(wiz.name || "Unnamed hero")}</h3>
          <div class="pc-meta">${esc(wiz.race)}${wiz.subrace ? ` (${esc(wiz.subrace)})` : ""} · ${esc(wiz.klass)}${wiz.subclass ? ` (${esc(wiz.subclass)})` : ""} · level ${wiz.level}</div>
          <div class="pc-meta">${esc(wiz.background)}${wiz.alignment ? ` · ${esc(wiz.alignment)}` : ""}</div></div>
      </div>
      <div class="grid grid-2" style="margin-top:16px">
        <div class="preview-box">
          <div class="row-between"><span>Hit points</span><strong>${p.hp}</strong></div>
          <div class="row-between"><span>Armor class</span><strong>${p.ac} <span class="muted small">before armor</span></strong></div>
          <div class="row-between"><span>Speed</span><strong>${p.speed} ft</strong></div>
          <div class="row-between"><span>Proficiency</span><strong>${modText(p.prof)}</strong></div>
          <div class="row-between"><span>Hit die</span><strong>d${p.sides}</strong></div>
        </div>
        <div class="preview-box">
          <div class="ability-grid">
            ${ORDER.map((a) => `<div class="ability-box"><span class="ability-name">${ABILITY_SHORT[a]}</span>
              <span class="ability-score">${p.scores[a]}</span><span class="ability-mod">${modText(abilMod(p.scores[a]))}</span></div>`).join("")}
          </div>
        </div>
      </div>
      <p class="hint"><strong>Skills:</strong> ${esc(profs.join(", ") || "none")}</p>
      <p class="hint"><strong>Starting gear:</strong> ${esc([...(srdClass(wiz.klass)?.starting_equipment || []), ...(bg.equipment || [])].join(", "))}</p>
      <label class="checkbox"><input type="checkbox" name="starting_equipment" ${wiz.starting_equipment ? "checked" : ""}> Add class and background starting equipment</label>
      <p class="hint">Everything else — XP, HP, armor class, proficiencies, features, and voice — is set automatically. You can edit it all later.</p>
    </div>`;
}

export function openCharacterWizard() {
  if (!state.campaign) { toast("Start a campaign first.", "error"); return; }
  const wiz = {
    step: 0,
    name: "", race: "Human", subrace: "", klass: "Fighter", background: "Soldier",
    alignment: "", level: 1, subclass: "", color: "#b08d4f",
    base: { str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 },
    skills: [], appearance: "", notes: "", starting_equipment: true,
    voice: { voice: "", rate: 0, pitch: 0, volume: 100 },
  };
  const box = modal({
    title: "Create a character",
    size: "modal-lg",
    body: "",
    footer: `<button class="btn btn-ghost" data-cancel>Cancel</button>
      <button class="btn btn-ghost" data-back>Back</button>
      <button class="btn btn-primary" data-next>Next</button>`,
  });
  const steps = ["Identity & abilities", "Skills & voice", "Review"];
  const draw = () => {
    box.el.querySelector(".modal-title").textContent = `Create a character — ${steps[wiz.step]}`;
    const bodyHTML = wiz.step === 0 ? identityStep(wiz) : wiz.step === 1 ? skillsStep(wiz) : reviewStep(wiz);
    box.body.innerHTML = `
      <div class="wizard-steps">
        ${steps.map((s, i) => `<div class="wizard-step ${i === wiz.step ? "is-active" : ""} ${i < wiz.step ? "is-done" : ""}">
          <span class="badge ${i === wiz.step ? "badge-gold" : "badge-gray"}">${i + 1}</span> ${esc(s)}</div>`).join("")}
      </div>
      ${bodyHTML}`;
    box.el.querySelector("[data-back]").disabled = wiz.step === 0;
    box.el.querySelector("[data-next]").innerHTML = wiz.step === 2
      ? `${icon("check")} Create character` : `Next ${icon("chevron-right")}`;
    if (wiz.step === 0) {
      const updatePreview = () => {
        const p = preview(wiz);
        const el = box.el.querySelector("[data-preview]");
        if (el) el.innerHTML = `<span class="muted small">Preview:</span> <strong>${p.hp} HP</strong> · AC ${p.ac} · Speed ${p.speed} ft · ${modText(p.prof)} proficiency`;
      };
      box.body.querySelectorAll('input[name^="ability_"]').forEach((inp) => inp.addEventListener("input", () => {
        wiz.base[inp.name.slice(8)] = Number(inp.value) || 10;
        updatePreview();
      }));
      box.body.querySelectorAll("[data-method]").forEach((btn) => btn.addEventListener("click", () => {
        readStep(wiz, box.body);
        const method = btn.dataset.method;
        if (method === "standard") {
          [15, 14, 13, 12, 10, 8].forEach((v, i) => { wiz.base[ORDER[i]] = v; });
        } else if (method === "roll") {
          const rolls = ORDER.map(() => roll4d6()).sort((a, b) => b - a);
          ORDER.forEach((a, i) => { wiz.base[a] = rolls[i]; });
        } else {
          ORDER.forEach((a) => { wiz.base[a] = 10; });
        }
        draw();
      }));
      box.body.querySelector('[name="race"]').addEventListener("change", () => { readStep(wiz, box.body); wiz.subrace = ""; draw(); });
      box.body.querySelector('[name="klass"]').addEventListener("change", () => { readStep(wiz, box.body); wiz.skills = []; draw(); });
      box.body.querySelector('[name="background"]').addEventListener("change", () => { readStep(wiz, box.body); draw(); });
      updatePreview();
    }
    if (wiz.step === 1) {
      box.body.querySelectorAll('[name="skills[]"]').forEach((cb) => cb.addEventListener("change", () => {
        const klass = srdClass(wiz.klass) || {};
        const checked = box.body.querySelectorAll('[name="skills[]"]:checked');
        if (checked.length > (klass.num_skills || 2)) {
          cb.checked = false;
          toast(`Choose only ${klass.num_skills || 2} class skills.`, "error");
          return;
        }
        box.body.querySelectorAll(".choice").forEach((label) => {
          label.classList.toggle("is-selected", !!label.querySelector("input:checked"));
        });
      }));
    }
  };
  box.el.querySelector("[data-cancel]").addEventListener("click", () => box.close());
  box.el.querySelector("[data-back]").addEventListener("click", () => {
    readStep(wiz, box.body);
    wiz.step = Math.max(0, wiz.step - 1);
    draw();
  });
  box.el.querySelector("[data-next]").addEventListener("click", async () => {
    readStep(wiz, box.body);
    if (wiz.step === 0) {
      if (!wiz.name.trim()) { toast("Give your hero a name.", "error"); return; }
      wiz.step = 1; draw(); return;
    }
    if (wiz.step === 1) {
      const klass = srdClass(wiz.klass) || {};
      if ((wiz.skills || []).length !== (klass.num_skills || 2)) {
        toast(`Choose ${klass.num_skills || 2} class skills before continuing.`, "error");
        return;
      }
      wiz.voice = { voice: wiz.voice || "", rate: wiz.rate ?? 0, pitch: wiz.pitch ?? 0, volume: 100 };
      wiz.step = 2; draw(); return;
    }
    // create
    const bg = srdBackground(wiz.background) || {};
    const scores = finalScores(wiz);
    const bgSkills = bg.skills || [];
    const payload = {
      name: wiz.name.trim(), race: wiz.race, subrace: wiz.subrace, klass: wiz.klass,
      subclass: wiz.subclass, background: wiz.background, alignment: wiz.alignment,
      level: Number(wiz.level) || 1,
      xp: state.srd.xp_thresholds[(Number(wiz.level) || 1) - 1] || 0,
      str: wiz.base.str, dex: wiz.base.dex, con: wiz.base.con,
      int: wiz.base.int, wis: wiz.base.wis, cha: wiz.base.cha,
      apply_racial: true,
      proficiencies: [...new Set([...bgSkills, ...(wiz.skills || [])])],
      skill_choices: wiz.skills || [],
      color: wiz.color, notes: wiz.notes, appearance: wiz.appearance,
      voice: { voice: wiz.voice?.voice || "", rate: Number(wiz.rate) || 0, pitch: Number(wiz.pitch) || 0, volume: 100 },
      starting_equipment: !!wiz.starting_equipment,
      is_npc: 0,
    };
    try {
      const btn = box.el.querySelector("[data-next]");
      btn.disabled = true;
      btn.textContent = "Creating…";
      const created = await api.post(`/api/campaigns/${campaignId()}/characters`, payload);
      box.close();
      await refreshCharacters();
      await showView("characters");
      toast(`${created.name} joins the party. ${created.hp_max} HP, AC ${created.ac}.`);
    } catch (err) {
      toast(err.message, "error");
      box.el.querySelector("[data-next]").disabled = false;
      box.el.querySelector("[data-next]").textContent = "Create character";
    }
  });
  draw();
}
