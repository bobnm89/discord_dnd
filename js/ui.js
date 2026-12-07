import { api } from "./api.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function icon(name, cls = "icon") {
  return `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

export function money(cp) {
  cp = Math.round(Number(cp) || 0);
  const gp = Math.floor(cp / 100);
  const sp = Math.floor((cp % 100) / 10);
  const copper = cp % 100;
  const parts = [];
  if (gp) parts.push(`${gp.toLocaleString()} gp`);
  if (sp) parts.push(`${sp} sp`);
  if (copper || !parts.length) parts.push(`${copper} cp`);
  return parts.join(" ");
}

export function modLabel(mod) {
  const n = Number(mod) || 0;
  return n >= 0 ? `+${n}` : `${n}`;
}

export function dateLabel(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function toast(message, type = "") {
  const root = $("#toast-root");
  if (!root) return;
  const node = document.createElement("div");
  node.className = `toast ${type ? `toast-${type}` : ""}`;
  node.innerHTML = `<span>${esc(message)}</span>`;
  root.appendChild(node);
  setTimeout(() => {
    node.classList.add("is-leaving");
    setTimeout(() => node.remove(), 260);
  }, 3600);
}

export function confirmAction(message, confirmText = "Delete") {
  return new Promise((resolve) => {
    const box = modal({
      title: "Are you sure?",
      size: "modal-sm",
      body: `<p class="muted">${esc(message)}</p>`,
      footer: `
        <button class="btn btn-ghost" data-close>Cancel</button>
        <button class="btn btn-danger" data-confirm>${esc(confirmText)}</button>`,
    });
    box.el.querySelector("[data-confirm]").addEventListener("click", () => {
      box.close();
      resolve(true);
    });
    box.el.addEventListener("modal:closed", () => resolve(false), { once: true });
  });
}

export function modal({ title = "", body = "", footer = "", size = "", onOpen = null }) {
  const root = $("#modal-root");
  const scrim = document.createElement("div");
  scrim.className = "modal-scrim";
  scrim.innerHTML = `
    <section class="modal ${size}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <header class="modal-head">
        <h2 class="modal-title">${esc(title)}</h2>
        <button class="icon-btn modal-close" type="button" data-close aria-label="Close">${icon("close")}</button>
      </header>
      <div class="modal-body"></div>
      ${footer ? `<footer class="modal-foot">${footer}</footer>` : ""}
    </section>`;
  const bodyEl = scrim.querySelector(".modal-body");
  if (typeof body === "string") bodyEl.innerHTML = body;
  else if (body) bodyEl.appendChild(body);
  root.appendChild(scrim);
  requestAnimationFrame(() => scrim.classList.add("is-open"));

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    scrim.classList.remove("is-open");
    scrim.dispatchEvent(new Event("modal:closed"));
    setTimeout(() => scrim.remove(), 180);
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  scrim.addEventListener("click", (e) => {
    if (e.target === scrim || e.target.closest("[data-close]")) close();
  });
  if (onOpen) onOpen(scrim, close);
  return { el: scrim, close, body: bodyEl };
}

export function field(label, control, hint = "") {
  return `<label class="field"><span class="field-label">${esc(label)}</span>${control}${hint ? `<span class="hint">${esc(hint)}</span>` : ""}</label>`;
}

export function input(name, value = "", opts = {}) {
  return `<input class="input" name="${esc(name)}" value="${esc(value)}" ${opts.type ? `type="${opts.type}"` : ""} ${opts.placeholder ? `placeholder="${esc(opts.placeholder)}"` : ""} ${opts.min !== undefined ? `min="${opts.min}"` : ""} ${opts.max !== undefined ? `max="${opts.max}"` : ""} ${opts.step !== undefined ? `step="${opts.step}"` : ""} ${opts.required ? "required" : ""}>`;
}

export function select(name, options, selected = "", opts = {}) {
  return `<select class="select" name="${esc(name)}">${options.map((opt) => {
    const value = typeof opt === "string" ? opt : opt.value;
    const label = typeof opt === "string" ? opt : opt.label;
    return `<option value="${esc(value)}" ${String(value) === String(selected) ? "selected" : ""}>${esc(label)}</option>`;
  }).join("")}</select>`;
}

export function formValues(form) {
  const data = {};
  for (const [key, value] of new FormData(form).entries()) {
    if (key.endsWith("[]")) {
      const k = key.slice(0, -2);
      (data[k] ||= []).push(value);
    } else if (key in data) {
      data[key] = Array.isArray(data[key]) ? [...data[key], value] : [data[key], value];
    } else {
      data[key] = value;
    }
  }
  form.querySelectorAll('input[type="checkbox"][name]').forEach((cb) => {
    if (cb.name.endsWith("[]")) return;
    data[cb.name] = cb.checked;
  });
  return data;
}

/* ---------------------------------------------------------------- speech */
let audioEl = null;
let browserUtterance = null;

export const speech = {
  serverVoices: [],
  browserVoices: [],
  current: null,

  async load() {
    try {
      const data = await api.get("/api/tts/voices");
      this.serverVoices = data.voices || [];
    } catch {
      this.serverVoices = [];
    }
    if ("speechSynthesis" in window) {
      this.browserVoices = speechSynthesis.getVoices();
      speechSynthesis.onvoiceschanged = () => { this.browserVoices = speechSynthesis.getVoices(); };
    }
    return this;
  },

  voiceOptions(selected = "") {
    const names = this.serverVoices.map((v) => v.name);
    // The Windows SAPI list is the reliable one. Only fall back to the
    // browser's voices when the server has none, otherwise Edge exposes
    // hundreds of online voices and the picker becomes unusable.
    const extra = names.length ? [] : this.browserVoices.map((v) => v.name);
    const all = [...new Set([...names, ...extra])];
    if (selected && !all.includes(selected)) all.unshift(selected);
    return [`<option value="">Narrator (default)</option>`, ...all.map((n) =>
      `<option value="${esc(n)}" ${n === selected ? "selected" : ""}>${esc(n)}</option>`)].join("");
  },

  pickBrowserVoice(name) {
    if (!name) return null;
    const exact = this.browserVoices.find((v) => v.name === name);
    if (exact) return exact;
    const short = name.replace(/^Microsoft\s+/i, "").split(/\s+[-–]/)[0].trim();
    return this.browserVoices.find((v) => v.name.toLowerCase().includes(short.toLowerCase())) || null;
  },

  stop() {
    if (audioEl) { audioEl.pause(); audioEl.currentTime = 0; audioEl = null; }
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    browserUtterance = null;
    this.current = null;
    document.querySelectorAll(".is-speaking").forEach((el) => el.classList.remove("is-speaking"));
  },

  async say(cfg = {}, text = "") {
    text = String(text || "").trim();
    if (!text) return;
    this.stop();
    const voice = cfg.voice || "";
    const rate = Number(cfg.rate) || 0;
    const pitch = Number(cfg.pitch) || 0;
    const volume = Number(cfg.volume ?? 100);
    this.current = text;
    try {
      const res = await api.post("/api/tts", { text, voice, rate, pitch, volume });
      audioEl = new Audio(res.url);
      audioEl.volume = Math.max(0, Math.min(1, volume / 100));
      await audioEl.play();
      audioEl.addEventListener("ended", () => { audioEl = null; this.current = null; }, { once: true });
      return "server";
    } catch (err) {
      return this.sayInBrowser({ voice, rate, pitch, volume, text });
    }
  },

  sayInBrowser({ voice, rate, pitch, volume, text }) {
    if (!("speechSynthesis" in window)) {
      toast("No speech engine available in this browser.", "error");
      return "none";
    }
    const utter = new SpeechSynthesisUtterance(text);
    const bv = this.pickBrowserVoice(voice);
    if (bv) utter.voice = bv;
    utter.rate = Math.max(0.5, Math.min(2, 1 + rate * 0.08));
    utter.pitch = Math.max(0, Math.min(2, 1 + pitch / 50));
    utter.volume = Math.max(0, Math.min(1, volume / 100));
    utter.onend = () => { browserUtterance = null; this.current = null; };
    browserUtterance = utter;
    speechSynthesis.speak(utter);
    return "browser";
  },
};

export function downloadJSON(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".json") ? filename : `${filename}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
