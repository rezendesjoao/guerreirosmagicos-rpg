/**
 * Growing after creation: raise a Maestria rank with the experience it costs, pick the techniques of the rank reached
 * and the spells each rank gives (only the ones of the compendium), the languages, and eat the fruits the GM gives.
 */
import { DISCIPLINE_NAMES, FRUITS, SYSTEM_ID } from "../config.mjs";
import { fromPack, isPickedSpell, loadCatalog, pickedSpell } from "./catalog.mjs";
import { LANGUAGES, languageCount, nextRank, openSlots, optionsOf, spellSlots } from "./rules.mjs";
import { log, once } from "./lock.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));
const perRank = () => game.settings.get(SYSTEM_ID, "tecnicasPorRanque");
const tell = (actor, title, text) => ChatMessage.create({
  speaker: ChatMessage.getSpeaker({ actor }),
  content: `<div class="gm-card gm-card--auto"><header><div><small>${escape(actor.name)}</small><h3>${escape(title)}</h3></div></header><p>${text}</p></div>`
});

const knownOf = actor => new Set(actor.items.filter(i => i.type === "tecnica").map(i => i.system.chave));

const spellsOf = actor => new Set(actor.items.filter(isPickedSpell).map(i => i.name));
function takenOf(actor) {
  const out = {};
  for (const i of actor.items) {
    const key = isPickedSpell(i) && i.getFlag(SYSTEM_ID, "escolhida");
    if (key) out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

/** What the character may pick now: techniques of the ranks reached, spells, and languages. */
export async function pendingPicks(actor) {
  const cat = await loadCatalog();
  const known = knownOf(actor);
  const tecnicas = openSlots(cat.tecnicas, actor.system.maestria, known, perRank());
  const langs = LANGUAGES.filter(k => known.has(k)).length;
  const linguas = Math.max(0, Math.min(languageCount(actor.system.maestria), LANGUAGES.length) - langs);
  const magias = spellSlots(cat.magias, actor.system.maestria, takenOf(actor), spellsOf(actor));
  return { tecnicas, magias, linguas };
}

/** Raise a discipline one rank: only with the experience of the whole rank. */
export const raiseRank = (actor, key) => once(actor, () => raise(actor, key));
async function raise(actor, key) {
  const sys = actor.system;
  const nr = nextRank(sys.maestria[key], sys.exp[key]);
  const name = DISCIPLINE_NAMES[key];
  if (!nr) return ui.notifications.info(L("GM.XP.top"));
  if (sys.exp.livre < nr.missing) return ui.notifications.warn(F("GM.XP.short", { disc: name, grade: nr.grade, missing: nr.missing, free: sys.exp.livre }));
  const ok = await DialogV2.confirm({
    window: { title: name }, classes: ["guerreirosmagicos", "gm-dialog"], rejectClose: false,
    content: `<p>${F("GM.XP.confirm", { disc: name, from: sys.maestria[key], to: nr.grade, cost: nr.missing, left: sys.exp.livre - nr.missing })}</p>`
  });
  if (!ok) return null;
  const from = sys.maestria[key];
  await log(actor, F("GM.Log.rank", { disc: name, from, to: nr.grade, cost: nr.missing }), {
    "system.exp.livre": sys.exp.livre - nr.missing, [`system.exp.${key}`]: 0, [`system.maestria.${key}`]: nr.grade
  }, { gmGrow: true }, "maestria");
  await tell(actor, name, F("GM.XP.up", { name: `<strong>${escape(actor.name)}</strong>`, disc: name, from, to: nr.grade }));
  await openNext(actor, key);
  return nr.grade;
}

/** Open the next thing a discipline has to be picked: the technique, then the spells from the lowest rank. */
async function openNext(actor, key) {
  const { tecnicas, magias } = await pendingPicks(actor);
  const slot = tecnicas.find(s => s.disciplina === key);
  if (slot) return TechniquePicker.open(actor, { disciplina: key, ranque: slot.ranque });
  const spell = magias.find(s => s.disciplina === key);
  if (spell) return TechniquePicker.open(actor, { disciplina: key, ranque: spell.ranque, magia: true });
  return null;
}

/** A fruit eaten from the inventory: its point (or its experience) is there to be spent, the fruit is gone. */
export const eatFruit = (actor, item) => once(actor, () => eat(actor, item));
async function eat(actor, item) {
  if (item?.parent !== actor) return null;
  const { ponto, quantia } = item.system;
  const ok = await DialogV2.confirm({
    window: { title: item.name }, classes: ["guerreirosmagicos", "gm-dialog"], rejectClose: false,
    content: `<p>${F("GM.Fruit.confirm", { fruit: escape(item.name), point: fruitLabel(item) })}</p>`
  });
  if (!ok || !actor.items.has(item.id)) return null;
  await item.delete({ gmRule: true });
  const change = (ponto === "maestria") ? { "system.exp.livre": actor.system.exp.livre + Math.max(1, quantia) }
    : (() => { const k = { fisico: "fisicos", mental: "mentais", livre: "livres" }[ponto] ?? "livres"; return { [`system.pontosExtra.${k}`]: actor.system.pontosExtra[k] + 1 }; })();
  await log(actor, F("GM.Log.fruit", { fruit: item.name, point: fruitLabel(item) }), change, {}, "atributo");
  return tell(actor, item.name, F("GM.Fruit.eaten", { name: `<strong>${escape(actor.name)}</strong>`, point: fruitLabel(item) }));
}
export const fruitLabel = item => ((item.system.ponto === "maestria") ? F("GM.Fruit.maestriaN", { n: item.system.quantia }) : L(FRUITS[item.system.ponto]));

/* -------------------------------------------- */
/*  The picker                                  */
/* -------------------------------------------- */

/** The techniques or the spells of a discipline's rank (or the languages), straight from the compendium: choose and confirm. */
export class TechniquePicker extends HandlebarsApplicationMixin(ApplicationV2) {
  static open(actor, { disciplina, ranque, magia = false }) {
    const id = `gm-${magia ? "magia" : "tecnica"}-${actor.id}-${disciplina}-${ranque}`;
    const open = foundry.applications.instances.get(id);
    return open ? open.render({ force: true }) : new TechniquePicker(actor, disciplina, ranque, magia, { id }).render({ force: true });
  }

  constructor(actor, disciplina, ranque, magia, options) {
    super(options);
    this.actor = actor;
    this.disciplina = disciplina;
    this.ranque = ranque;
    this.magia = magia;
    this.picked = [];
  }

  static DEFAULT_OPTIONS = {
    classes: ["guerreirosmagicos", "gm-ceu", "gm-ceu--menor"],
    tag: "section",
    window: { frame: false, positioned: false },
    actions: { fechar: TechniquePicker.#onClose, escolher: TechniquePicker.#onPick, confirmar: TechniquePicker.#onConfirm }
  };
  static PARTS = { corpo: { template: `systems/${SYSTEM_ID}/templates/criacao/escolha.hbs`, scrollable: [".gm-ceu__lista"] } };

  async #state() {
    const cat = await loadCatalog();
    const known = knownOf(this.actor);
    if (this.magia) {
      const slot = (await pendingPicks(this.actor)).magias.find(s => (s.disciplina === this.disciplina) && (s.ranque === this.ranque));
      const names = spellsOf(this.actor);
      const opcoes = cat.magias.filter(m => (m.disciplina === this.disciplina) && (m.ranque === this.ranque) && !names.has(m.name)).map(m => ({ ...m, chave: m.uuid }));
      return { abertas: slot?.abertas ?? 0, opcoes, cat };
    }
    if (this.ranque === "lingua") {
      const { linguas } = await pendingPicks(this.actor);
      return { abertas: linguas, opcoes: cat.tecnicas.filter(t => LANGUAGES.includes(t.chave) && !known.has(t.chave)), cat };
    }
    const slot = (await pendingPicks(this.actor)).tecnicas.find(s => (s.disciplina === this.disciplina) && (s.ranque === this.ranque));
    return { abertas: slot?.abertas ?? 0, opcoes: optionsOf(cat.tecnicas, this.disciplina, this.ranque).filter(t => !known.has(t.chave)), cat };
  }

  async _prepareContext() {
    const { abertas, opcoes } = await this.#state();
    this.picked = this.picked.filter(k => opcoes.some(o => o.chave === k));
    return {
      titulo: (this.ranque === "lingua") ? L("GM.Pick.linguas") : DISCIPLINE_NAMES[this.disciplina], ranque: (this.ranque === "lingua") ? "" : this.ranque,
      abertas, pronto: (this.picked.length > 0) && (abertas > 0), texto: F("GM.Pick.lead", { n: abertas }),
      opcoes: opcoes.map(t => ({ chave: t.chave, name: t.name, img: t.img, texto: t.descricao, arcano: this.magia ? t.arcano : "", tipo: this.magia ? t.tipo : (CONFIG.GM.TECHNIQUE_KINDS[t.tipo] ?? ""), custo: t.custo ? `${t.custo} ${(this.magia || (t.recurso === "recurso")) ? L("GM.Technique.recursos") : "PEV"}` : "", on: this.picked.includes(t.chave), off: !this.picked.includes(t.chave) && (this.picked.length >= abertas) && (abertas > 1) }))
    };
  }

  static #onClose() { return this.close({ animate: false }); }
  static async #onPick(event, target) {
    const { abertas } = await this.#state();
    const k = target.dataset.chave;
    if (this.picked.includes(k)) this.picked = this.picked.filter(x => x !== k);
    else if (abertas === 1) this.picked = [k];
    else if (this.picked.length < abertas) this.picked.push(k);
    return this.render();
  }
  static async #onConfirm() {
    const { abertas, opcoes } = await this.#state();
    const chosen = opcoes.filter(t => this.picked.includes(t.chave)).slice(0, abertas);
    if (!chosen.length || !this.actor.isOwner || this.done) return null;
    this.done = true;
    await this.close({ animate: false });
    await this.actor.createEmbeddedDocuments("Item", chosen.map(t => this.magia ? pickedSpell(t) : fromPack(t.doc)), { gmRule: true });
    const names = chosen.map(t => t.name).join(", ");
    await log(this.actor, F("GM.Log.learn", { names, disc: (this.ranque === "lingua") ? L("GM.Pick.linguas") : `${DISCIPLINE_NAMES[this.disciplina]} ${this.ranque}` }), {}, {}, "maestria");
    await tell(this.actor, L(this.magia ? "GM.Pick.learnedSpell" : "GM.Pick.learned"), `<strong>${escape(this.actor.name)}</strong>: ${escape(names)}`);
    return (this.ranque === "lingua") ? null : openNext(this.actor, this.disciplina);
  }
}
