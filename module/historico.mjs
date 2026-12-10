/**
 * The history of a sheet in a window of its own (user's request, 2026-12-10: "histórico dos itens usados deve estar no
 * final em uma janela separada pronta para fácil visualização do mestre"). Every line of `flags.historico` — creation,
 * attribute points, Maestria ranks and techniques, XP, items used, made, given and received — grouped by day, newest
 * first, with a filter by kind. It follows the actor live.
 */
import { SYSTEM_ID } from "./config.mjs";

const { ApplicationV2 } = foundry.applications.api;
const L = key => game.i18n.localize(key);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** The kinds of line, their icon and color. */
export const LOG_KINDS = {
  criacao: { icon: "fa-star-of-life", color: "#7c3aed" },
  atributo: { icon: "fa-dumbbell", color: "#2563a8" },
  maestria: { icon: "fa-star", color: "#b7791f" },
  xp: { icon: "fa-gem", color: "#0e7490" },
  item: { icon: "fa-sack", color: "#c0458f" }
};

/** The kind of a line (old lines, written before the kinds, are read from their text). */
export function logKind(line) {
  if (line?.k && LOG_KINDS[line.k]) return line.k;
  const t = String(line?.text ?? "");
  if (/criou o personagem|criado|criação/i.test(t)) return "criacao";
  if (/XP do mestre|XP livre/i.test(t)) return "xp";
  if (/^Aprendeu|XP\)$/.test(t)) return "maestria";
  if (/^(Usou|Fabricou|Deu|Recebeu) /.test(t)) return "item";
  return "atributo";
}

export class HistoryWindow extends ApplicationV2 {
  /** Open (or bring forward) the history of an actor. */
  static open(actor) {
    if (!actor) return null;
    const id = `gm-historico-${actor.uuid.replace(/\./g, "-")}`;
    const open = foundry.applications.instances.get(id);
    return open ? open.render({ force: true }) : new HistoryWindow(actor, { id }).render({ force: true });
  }

  constructor(actor, options) {
    super(options);
    this.actor = actor;
    this.filter = "all";
    this.hook = Hooks.on("updateActor", a => { if (a === this.actor) this.render(); });
  }

  static DEFAULT_OPTIONS = {
    classes: ["guerreirosmagicos", "gm-history"],
    tag: "section",
    window: { title: "GM.Log.title", icon: "fa-solid fa-scroll", resizable: true },
    position: { width: 560, height: 620 },
    actions: { filter: HistoryWindow.#onFilter }
  };

  get title() { return `${L("GM.Log.title")} — ${this.actor.name}`; }

  async _prepareContext() {
    const lines = (this.actor.getFlag(SYSTEM_ID, "historico") ?? []).map(l => ({ ...l, kind: logKind(l) })).reverse();
    const counts = { all: lines.length };
    for (const l of lines) counts[l.kind] = (counts[l.kind] ?? 0) + 1;
    const shown = lines.filter(l => (this.filter === "all") || (l.kind === this.filter));
    const days = [];
    for (const l of shown) {
      const d = new Date(l.t);
      const day = d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
      if (days.at(-1)?.day !== day) days.push({ day, lines: [] });
      days.at(-1).lines.push({ ...l, time: d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }), ...LOG_KINDS[l.kind] });
    }
    const filters = [{ key: "all", icon: "fa-list", color: "#475569" }, ...Object.entries(LOG_KINDS).map(([key, v]) => ({ key, ...v }))]
      .map(f => ({ ...f, label: L(`GM.Log.kind.${f.key}`), n: counts[f.key] ?? 0, on: f.key === this.filter }))
      .filter(f => (f.key === "all") || f.n || f.on);
    return { filters, days, empty: !shown.length };
  }

  async _renderHTML(c) {
    const chips = c.filters.map(f => `<button type="button" class="gm-history__chip ${f.on ? "on" : ""}" style="--k:${f.color}" data-action="filter" data-kind="${f.key}"><i class="fa-solid ${f.icon}"></i> ${esc(f.label)} <small>${f.n}</small></button>`).join("");
    const days = c.days.map(d => `<section class="gm-history__day"><h4>${esc(d.day)}</h4><ol>${d.lines.map(l => `
      <li style="--k:${l.color}"><span class="gm-history__icon" data-tooltip="${esc(L(`GM.Log.kind.${l.kind}`))}"><i class="fa-solid ${l.icon}"></i></span>
        <span class="gm-history__text">${esc(l.text)}</span><small class="gm-history__meta">${esc(l.time)} · ${esc(l.user)}</small></li>`).join("")}</ol></section>`).join("");
    return `<nav class="gm-history__filters">${chips}</nav>
      <div class="gm-history__list">${c.empty ? `<p class="gm-history__empty">${L("GM.Log.empty")}</p>` : days}</div>`;
  }

  _replaceHTML(result, content) {
    const top = content.querySelector(".gm-history__list")?.scrollTop ?? 0;
    content.innerHTML = result;
    const list = content.querySelector(".gm-history__list");
    if (list) list.scrollTop = top;
  }

  async close(options) {
    Hooks.off("updateActor", this.hook);
    return super.close(options);
  }

  static #onFilter(event, target) {
    this.filter = target.dataset.kind;
    return this.render();
  }
}
