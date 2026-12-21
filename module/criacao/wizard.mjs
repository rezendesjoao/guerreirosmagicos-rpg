/**
 * The creation wizard: a character not started yet is made step by step, under a night sky that fills the screen. On
 * the left the astrolabe: the steps are stars on its ring (a star opens when the ones before it are lit), the eight
 * attributes are its rays and the portrait its heart, always showing the character as it stands. On the right, the
 * step. A draft in memory, a preview actor prepared like the sheet (so every number is the sheet's own), and everything
 * written at once at the end.
 *
 *   1. Sangue      the heritage and its type, with every choice they ask (free attributes, scales, house, senses)
 *   2. Estrelas    the attributes: 7 physical, 7 mental, 7 free, at most 7 each; what does not fit cannot be lit
 *   3. Passado     the legacy
 *   4. Destino     three cards of the Tarôs drawn once (kept on the actor), one discarded
 *   5. Maestria    the experience the GM gives at creation, the techniques and the spells of each rank reached, the languages
 *   6. Arsenal     the weapons, of ranks the Maestria allows
 *   7. Nome        who the warrior is
 */
import { ATTRIBUTES, DISCIPLINES, DISCIPLINE_NAMES, GODS, GRADES, MAGICAL, PHYSICAL, SYSTEM_ID } from "../config.mjs";
import { fromPack, loadCatalog, pickedSpell, resetCatalog } from "./catalog.mjs";
import { DEITIES, deityCard, deityKey, runeSVG } from "../divindades.mjs";
import { tarotArt } from "../taros-arte.mjs";
import { legacyItemText } from "../legados-itens.mjs";
import { LANGUAGES, denyValue, isBlank, languageCount, nextRank, openSlots, pointState, spellCount, spellSlots, SPELL_RANKS } from "./rules.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const DIR = `systems/${SYSTEM_ID}/templates/criacao`;
const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const W = key => L(`GM.Wizard.${key}`);
const WF = (key, data) => F(`GM.Wizard.${key}`, data);
const setting = key => game.settings.get(SYSTEM_ID, key);
const signed = n => (n > 0 ? `+${n}` : (n < 0 ? `−${Math.abs(n)}` : "0"));
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));
const lines = text => String(text ?? "").split(/\n+/).map(s => s.trim()).filter(Boolean);

export const STEPS = [
  { id: "sangue", icon: "fa-droplet" }, { id: "estrelas", icon: "fa-star" }, { id: "passado", icon: "fa-scroll" },
  { id: "destino", icon: "fa-eye" }, { id: "maestria", icon: "fa-fire" }, { id: "arsenal", icon: "fa-khanda" }, { id: "nome", icon: "fa-feather" }
];
const TAROT_FLAG = "taroCriacao";
const SENSES = ["audicao", "visao", "faro"];
/** Gladiador: two weapons more at the start. */
const LEGACY_WEAPONS = { "Gladiador": 2 };
/** The d100 of the heritages (table Frequência das Heranças): up to → the heritages of the line. */
const FREQUENCY = [[20, ["Deva", "Dracun Squama"]], [40, ["Titã", "Marebito", "Folkas"]], [70, ["Vathal", "Eranko", "Ta-Ur"]], [100, ["Morleniano"]]];

/** Geometry of the astrolabe (an SVG of 600 × 600). */
const C = 300;
const RING = 290;
const RAY = [96, 206];
const polar = (angle, r) => ({ x: Math.round((C + (Math.cos(angle) * r)) * 10) / 10, y: Math.round((C + (Math.sin(angle) * r)) * 10) / 10 });

export class CreationWizard extends HandlebarsApplicationMixin(ApplicationV2) {
  static idFor(actor) { return `gm-criacao-${actor.id}`; }

  /** May this user make this character here? Only one not started yet. */
  static canCreate(actor) { return !!actor?.isOwner && !actor.pack && !actor.isToken && isBlank(actor); }

  static open(actor) {
    if (!CreationWizard.canCreate(actor)) {
      ui.notifications.warn(W("notAllowed"));
      return null;
    }
    const open = foundry.applications.instances.get(CreationWizard.idFor(actor));
    if (open) return open.render({ force: true });
    return new CreationWizard(actor).render({ force: true });
  }

  constructor(actor, options = {}) {
    super({ ...options, id: CreationWizard.idFor(actor) });
    this.actor = actor;
    this.step = "sangue";
    this.draft = {
      herancaNome: "", tipo: null, attrs: [], opcaoTipo: "", opcaoHeranca: "", sentidos: [], sorteio: null,
      pts: Object.fromEntries(Object.keys(ATTRIBUTES).map(k => [k, 0])), legado: null, descarte: null,
      maestria: {}, tecnicas: {}, magias: {}, linguas: [], armas: [], foco: "laminas", filtro: "",
      nome: /^(novo|new) /i.test(actor.name) ? "" : actor.name, img: actor.img,
      ident: { alcunha: "", genero: "", idade: "", altura: "", peso: "", divindade: "", divindade2: "" }, historia: ""
    };
  }

  static DEFAULT_OPTIONS = {
    classes: ["guerreirosmagicos", "gm-ceu"],
    tag: "section",
    window: { frame: false, positioned: false },
    actions: {
      fechar: CreationWizard.#onClose, passo: CreationWizard.#onStep, adiante: CreationWizard.#onNext, volta: CreationWizard.#onBack,
      heranca: CreationWizard.#onHeritage, tipo: CreationWizard.#onType, atributoLivre: CreationWizard.#onFreeAttr,
      opcaoTipo: CreationWizard.#onTypeOption, opcaoHeranca: CreationWizard.#onHeritageOption, sentido: CreationWizard.#onSense, sortear: CreationWizard.#onRollHeritage,
      estrela: CreationWizard.#onStar, limpar: CreationWizard.#onClearPoints, legado: CreationWizard.#onLegacy,
      puxar: CreationWizard.#onDraw, descartar: CreationWizard.#onDiscard, disciplina: CreationWizard.#onDiscipline,
      subir: CreationWizard.#onRaise, descer: CreationWizard.#onLower, tecnica: CreationWizard.#onTechnique, magia: CreationWizard.#onSpell, lingua: CreationWizard.#onLanguage,
      arma: CreationWizard.#onWeapon, tirarArma: CreationWizard.#onDropWeapon, retrato: CreationWizard.#onPortrait, divindade: CreationWizard.#onDeity, criar: CreationWizard.#onCreate
    }
  };

  static PARTS = {
    astro: { template: `${DIR}/astro.hbs` },
    passo: { template: `${DIR}/passo.hbs`, scrollable: [".gm-ceu__corpo", ".gm-ceu__lista", ".gm-ceu__leitura"] }
  };

  get title() { return WF("title", { name: this.draft.nome || this.actor.name }); }

  #cat = null;
  #busy = false;
  #deny = null;

  /* -------------------------------------------- */
  /*  The draft                                   */
  /* -------------------------------------------- */

  #type() { return this.#cat?.byUuid.get(this.draft.tipo) ?? null; }
  #heritage() { return this.#cat?.herancas.find(h => h.doc.name === this.draft.herancaNome) ?? null; }
  #legacy() { return this.#cat?.byUuid.get(this.draft.legado) ?? null; }
  #cards() { return (this.actor.getFlag(SYSTEM_ID, TAROT_FLAG) ?? []).map(id => this.#cat?.cartas.find(c => c.id === id)).filter(Boolean); }
  #values() {
    const p = this.draft.pts;
    return { fisicos: Object.fromEntries(Object.keys(PHYSICAL).map(k => [k, p[k]])), magicos: Object.fromEntries(Object.keys(MAGICAL).map(k => [k, p[k]])) };
  }
  #points() { const v = this.#values(); return pointState(v.fisicos, v.magicos, {}); }
  #grades() { return Object.fromEntries(Object.keys(DISCIPLINE_NAMES).map(k => [k, this.draft.maestria[k] ?? "F"])); }
  #xp() {
    const total = setting("criacaoExp");
    let spent = 0;
    for (const g of Object.values(this.draft.maestria)) for (let i = 1; i <= GRADES.indexOf(g); i++) spent += nextRank(GRADES[i - 1]).cost;
    return { total, spent, left: total - spent };
  }
  #known() { return new Set(Object.values(this.draft.tecnicas).flat()); }
  #slots() { return openSlots(this.#cat.tecnicas, this.#grades(), this.#known(), setting("tecnicasPorRanque")); }
  /** Spells of a discipline's rank the draft may have. */
  #spells(disc, rank) { return this.#cat.magias.filter(m => (m.disciplina === disc) && (m.ranque === rank)); }
  #spellMax(disc, rank) { return Math.min(spellCount(this.#grades()[disc], rank), this.#spells(disc, rank).length); }
  #spellSlots() {
    const d = this.draft.magias;
    const names = new Set(Object.values(d).flat().map(uuid => this.#cat.magias.find(m => m.uuid === uuid)?.name));
    return spellSlots(this.#cat.magias, this.#grades(), Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.length])), names);
  }
  #languages() { return this.#cat.tecnicas.filter(t => LANGUAGES.includes(t.chave)); }
  #weaponCount() { return setting("criacaoArmas") + (LEGACY_WEAPONS[this.#legacy()?.name] ?? 0); }
  /** Weapons the Maestria of the draft allows (of a rank up to the grade in the weapon's discipline). */
  #weaponList() {
    const g = this.#grades();
    return this.#cat.armas.filter(w => GRADES.indexOf(w.system.ranque || "F") <= GRADES.indexOf(g[w.system.disciplina] ?? "F"));
  }

  /** What a step still asks for (null: done). */
  #missing(id) {
    const d = this.draft;
    if (id === "sangue") {
      const t = this.#type();
      if (!d.herancaNome) return W("need.heranca");
      if (!t) return W("need.tipo");
      if (t.system.livres && (d.attrs.length !== t.system.livres)) return WF("need.livres", { n: t.system.livres - d.attrs.length });
      if (t.system.escolha.options.length && !d.opcaoTipo) return WF("need.opcao", { what: t.system.escolha.label });
      const h = this.#heritage().doc;
      if (h.system.escolha.options.length && !d.opcaoHeranca) return WF("need.opcao", { what: h.system.escolha.label });
      if ((d.herancaNome === "Eranko") && (d.sentidos.length !== 2)) return W("need.sentidos");
      return null;
    }
    if (id === "estrelas") {
      const p = this.#points();
      return p.restam ? WF("need.pontos", { n: p.restam }) : null;
    }
    if (id === "passado") return d.legado ? null : W("need.legado");
    if (id === "destino") return !this.#cards().length ? W("need.cartas") : ((d.descarte === null) ? W("need.descarte") : null);
    if (id === "maestria") {
      const open = this.#slots();
      if (open.length) return WF("need.tecnica", { disc: DISCIPLINE_NAMES[open[0].disciplina], rank: open[0].ranque });
      const spells = this.#spellSlots();
      return spells.length ? WF("need.magia", { n: spells[0].abertas, disc: DISCIPLINE_NAMES[spells[0].disciplina], rank: spells[0].ranque }) : null;
    }
    if (id === "arsenal") {
      const n = this.#weaponCount() - d.armas.length;
      const ok = new Set(this.#weaponList().map(w => w.uuid));
      if (d.armas.some(u => !ok.has(u))) return W("need.armaRanque");
      return (n > 0) ? WF("need.armas", { n }) : ((n < 0) ? WF("need.armasDemais", { n: -n }) : null);
    }
    if (id === "nome") return String(d.nome).trim() ? null : W("need.nome");
    return null;
  }
  #reachable(id) { return STEPS.slice(0, STEPS.findIndex(s => s.id === id)).every(s => this.#missing(s.id) === null); }

  /** The character as it stands: an actor in memory, prepared like the sheet. */
  #preview() {
    const d = this.draft;
    const items = [];
    const t = this.#type();
    if (t) {
      const data = fromPack(t);
      data.system.escolhidos = d.attrs;
      items.push({ ...data, _id: foundry.utils.randomID() });
    }
    const v = this.#values();
    return new Actor.implementation({ name: d.nome || this.actor.name, type: "character", system: { fisicos: v.fisicos, magicos: v.magicos, maestria: this.#grades(), details: { tamanho: t?.system.tamanho || "medio" } }, items });
  }

  /* -------------------------------------------- */
  /*  Context                                     */
  /* -------------------------------------------- */

  async _prepareContext(options) {
    this.#cat ??= await loadCatalog();
    if (!this.#reachable(this.step)) this.step = STEPS.find(s => this.#missing(s.id) !== null)?.id ?? "nome";
    const index = STEPS.findIndex(s => s.id === this.step);
    return {
      stepId: this.step, index, first: index === 0, last: index === STEPS.length - 1, missing: this.#missing(this.step),
      next: STEPS[index + 1] ? W(`step.${STEPS[index + 1].id}`) : "", deny: this.#deny, is: { [this.step]: true },
      roman: ["I", "II", "III", "IV", "V", "VI", "VII"][index], heading: W(`heading.${this.step}`), lead: W(`lead.${this.step}`)
    };
  }

  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    return Object.assign(context, partId === "astro" ? this.#astroContext() : await this.#stepContext());
  }

  #astroContext() {
    const p = this.#preview();
    const sys = p.system;
    const keys = [...Object.keys(PHYSICAL), ...Object.keys(MAGICAL)];
    const angle = i => (-Math.PI / 2) + ((i * 2 * Math.PI) / keys.length) + (Math.PI / keys.length);
    const scale = n => RAY[0] + ((RAY[1] - RAY[0]) * Math.min(1, Math.max(0, n) / 10));
    const rays = keys.map((key, i) => {
      const a = sys.atributos[key];
      const ang = angle(i);
      const label = polar(ang, 226);
      return { key, label: L(ATTRIBUTES[key]), total: a.total, bonus: a.bonus ? signed(a.bonus) : "", from: polar(ang, RAY[0]), to: polar(ang, RAY[1]), dot: polar(ang, scale(a.total)), lx: label.x, ly: label.y, phys: key in PHYSICAL };
    });
    const start = -Math.PI * 0.86;
    const span = Math.PI * 0.72;
    const stars = STEPS.map((s, i) => {
      const at = polar(start + ((span * i) / (STEPS.length - 1)), RING);
      return { ...s, ...at, label: W(`step.${s.id}`), done: (this.#missing(s.id) === null) && this.#reachable(s.id), current: s.id === this.step, open: this.#reachable(s.id), px: (at.x + 20) / 6.4, py: (at.y + 20) / 6.4 };
    });
    const t = this.#type();
    return {
      rays, stars, polygon: rays.map(r => `${r.dot.x},${r.dot.y}`).join(" "), img: this.draft.img, name: this.draft.nome || W("unnamed"),
      blood: [this.draft.herancaNome, t?.name].filter(Boolean).join(" · "), legacy: this.#legacy()?.name ?? "",
      facts: [
        { label: L("GM.Pool.energiaShort"), value: sys.energia.max }, { label: L("GM.Pool.manaShort"), value: sys.mana.max },
        { label: L("GM.Derived.defesa"), value: sys.derivados.defesa }, { label: L("GM.Derived.corpo"), value: sys.derivados.corpo }, { label: L("GM.Derived.mente"), value: sys.derivados.mente }
      ]
    };
  }

  async #stepContext() {
    const d = this.draft;
    switch (this.step) {
      case "sangue": return this.#bloodContext();
      case "estrelas": return this.#starsContext();
      case "passado": {
        const sel = this.#legacy();
        return {
          grupos: [...new Set(this.#cat.legados.map(l => l.system.grupo))].map(g => ({ nome: g, lista: this.#cat.legados.filter(l => l.system.grupo === g).map(l => ({ uuid: l.uuid, name: l.name, on: l.uuid === d.legado })) })),
          legado: sel && { name: sel.name, itens: sel.system.itens, zodia: sel.system.zodia, textos: lines(sel.system.descricao).filter(x => !/^Inventário inicial:/.test(x)) }
        };
      }
      case "destino": {
        const cards = this.#cards();
        return { drawn: cards.length > 0, cartas: (cards.length ? cards : [1, 2, 3].map(() => null)).map((c, i) => ({ i, name: c?.name, text: c?.text, num: c ? tarotArt(c.name).num : ["I", "II", "III"][i], art: c ? tarotArt(c.name) : null, out: d.descarte === i, kept: (d.descarte !== null) && (d.descarte !== i) })) };
      }
      case "maestria": return this.#masteryContext();
      case "arsenal": {
        const all = this.#weaponList();
        const need = this.#weaponCount();
        return {
          need, count: d.armas.length, full: d.armas.length >= need, filtro: d.filtro,
          escolhidas: d.armas.map((u, i) => ({ i, name: this.#cat.byUuid.get(u)?.name, img: this.#cat.byUuid.get(u)?.img })),
          armas: all.map(w => ({ uuid: w.uuid, name: w.name, img: w.img, disc: DISCIPLINE_NAMES[w.system.disciplina] ?? "", ranque: w.system.ranque, dano: w.system.dano || "—", acerto: w.system.acerto, alcance: w.system.alcance, props: w.system.propriedades, n: d.armas.filter(u => u === w.uuid).length, busca: foundry.applications.ux?.SearchFilter?.cleanQuery?.(`${w.name} ${DISCIPLINE_NAMES[w.system.disciplina] ?? ""} ${w.system.propriedades}`) ?? w.name }))
        };
      }
      case "nome": return { nome: d.nome, img: d.img, ident: d.ident, historia: d.historia, gods: GODS,
        deuses: Object.keys(DEITIES).map(k => ({ k, name: DEITIES[k].name, color: DEITIES[k].color, domains: DEITIES[k].domains, rune: runeSVG(k, { size: 54 }), on: [d.ident.divindade, d.ident.divindade2].some(n => deityKey(n) === k) })),
        escolhidos: [d.ident.divindade, d.ident.divindade2].map(n => deityCard(deityKey(n))).filter(Boolean), campos: ["alcunha", "genero", "idade", "altura", "peso"].map(k => ({ k, label: L(`GM.Details.${k}`), v: d.ident[k] })), resumo: this.#summary() };
    }
    return {};
  }

  #bloodContext() {
    const d = this.draft;
    const h = this.#heritage();
    const t = this.#type();
    const allowed = d.sorteio?.nomes ?? null;
    const bonusOf = doc => {
      const b = doc.system.bonus;
      const names = { ...Object.fromEntries(Object.entries(ATTRIBUTES).map(([k, v]) => [k, L(v)])), energia: L("GM.Pool.energia"), mana: L("GM.Pool.manaMax") };
      return [...Object.entries(b).filter(([, n]) => n).map(([k, n]) => ({ txt: `${signed(n)} ${names[k]}`, neg: n < 0 })), ...(doc.system.livres ? [{ txt: WF("freeAttrs", { n: doc.system.livres }) }] : [])];
    };
    const strip = html => String(html ?? "");
    return {
      sorteio: d.sorteio && { total: d.sorteio.total, nomes: d.sorteio.nomes.join(", ") },
      podeSortear: !d.sorteio,
      herancas: this.#cat.herancas.map(x => ({ name: x.doc.name, img: x.doc.img, chave: x.doc.system.chave, on: x.doc.name === d.herancaNome, off: !!allowed && !allowed.includes(x.doc.name) })),
      heranca: h && { name: h.doc.name, html: strip(h.doc.system.descricao), tipos: h.tipos.map(x => ({ uuid: x.uuid, name: x.name, on: x.uuid === d.tipo, bonus: bonusOf(x) })) },
      tipo: t && { name: t.name, html: strip(t.system.descricao), bonus: bonusOf(t) },
      livres: t?.system.livres ? { n: t.system.livres, resta: t.system.livres - d.attrs.length, lista: Object.entries(ATTRIBUTES).map(([k, v]) => ({ k, label: L(v), on: d.attrs.includes(k), off: !d.attrs.includes(k) && (d.attrs.length >= t.system.livres) })) } : null,
      opcaoTipo: t?.system.escolha.options.length ? { label: t.system.escolha.label, lista: t.system.escolha.options.map(o => ({ o, on: o === d.opcaoTipo })) } : null,
      opcaoHeranca: h?.doc.system.escolha.options.length ? { label: h.doc.system.escolha.label, lista: h.doc.system.escolha.options.map(o => ({ o, on: o === d.opcaoHeranca })) } : null,
      sentidos: (d.herancaNome === "Eranko") ? SENSES.map(k => ({ k, label: L(`GM.Ability.sense.${k}`), on: d.sentidos.includes(k), off: !d.sentidos.includes(k) && (d.sentidos.length >= 2) })) : null
    };
  }

  #starsContext() {
    const p = this.#points();
    const v = this.#values();
    const preview = this.#preview().system.atributos;
    const col = keys => Object.entries(keys).map(([key, label]) => ({
      key, label: L(label), base: this.draft.pts[key], bonus: preview[key].bonus ? signed(preview[key].bonus) : "", total: preview[key].total, menos: this.draft.pts[key] > 0,
      mais: denyValue(v, {}, key, this.draft.pts[key] + 1) === null,
      stars: Array.from({ length: 7 }, (_, i) => ({ n: 7 - i, lit: (7 - i) <= this.draft.pts[key], no: ((7 - i) > this.draft.pts[key]) && (denyValue(v, {}, key, 7 - i) !== null) }))
    }));
    return {
      p, grupos: [{ nome: L("GM.Attr.physical"), cls: "fis", lista: col(PHYSICAL) }, { nome: L("GM.Attr.magical"), cls: "men", lista: col(MAGICAL) }],
      bolsas: [
        { nome: L("GM.Points.pool.fisicos"), resta: p.left.fisicos, total: p.minFisicos, cls: "fis" },
        { nome: L("GM.Points.pool.mentais"), resta: p.left.mentais, total: p.minMentais, cls: "men" },
        { nome: L("GM.Points.pool.livres"), resta: p.left.livres, total: p.livres, cls: "liv" }
      ]
    };
  }

  #masteryContext() {
    const d = this.draft;
    const g = this.#grades();
    const xp = this.#xp();
    const open = [...this.#slots(), ...this.#spellSlots()];
    const focus = d.foco;
    const nr = nextRank(g[focus]);
    const langs = this.#languages();
    const nLang = languageCount(g);
    return {
      xp, disciplinas: DISCIPLINES.flatMap(row => Object.entries(row)).map(([key, name]) => ({ key, name, grade: g[key], on: key === focus, learned: g[key] !== "F", pend: open.some(o => o.disciplina === key) })),
      foco: {
        key: focus, name: DISCIPLINE_NAMES[focus], grade: g[focus], prox: nr && { ...nr, pode: xp.left >= nr.cost }, desce: g[focus] !== "F",
        ranques: ["E", "D", "C", "B"].filter(r => GRADES.indexOf(g[focus]) >= GRADES.indexOf(r)).map(r => {
          const all = this.#cat.tecnicas.filter(t => (t.disciplina === focus) && (t.ranque === r) && !["informacao", "vazio"].includes(t.tipo));
          const mine = d.tecnicas[`${focus}.${r}`] ?? [];
          const max = Math.min(setting("tecnicasPorRanque"), all.length);
          return { r, resta: max - mine.length, vazio: !all.length, lista: all.map(t => ({ chave: t.chave, name: t.name, img: t.img, texto: t.descricao, on: mine.includes(t.chave), off: !mine.includes(t.chave) && (mine.length >= max) })) };
        }).filter(r => !r.vazio || !this.#cat.magias.some(m => m.disciplina === focus)),
        magias: SPELL_RANKS.filter(r => this.#spellMax(focus, r)).map(r => {
          const mine = d.magias[`${focus}.${r}`] ?? [];
          const max = this.#spellMax(focus, r);
          return { r, resta: max - mine.length, lista: this.#spells(focus, r).map(m => ({ uuid: m.uuid, name: m.name, tipo: m.tipo, arcano: m.arcano, custo: m.custo, texto: m.descricao, on: mine.includes(m.uuid), off: !mine.includes(m.uuid) && (mine.length >= max) })) };
        })
      },
      linguas: { n: nLang, resta: nLang - d.linguas.length, lista: langs.map(t => ({ chave: t.chave, name: t.name, texto: t.descricao, on: d.linguas.includes(t.chave), off: !d.linguas.includes(t.chave) && (d.linguas.length >= nLang) })) }
    };
  }

  #summary() {
    const d = this.draft;
    const cards = this.#cards().filter((c, i) => i !== d.descarte).map(c => c.name).join(", ");
    return [
      [W("step.sangue"), [d.herancaNome, this.#type()?.name, d.opcaoTipo, d.opcaoHeranca].filter(Boolean).join(" · ")],
      [W("step.passado"), this.#legacy()?.name], [W("step.destino"), cards],
      [W("step.maestria"), Object.entries(d.maestria).filter(([, g]) => g !== "F").map(([k, g]) => `${DISCIPLINE_NAMES[k]} ${g}`).join(", ") || "—"],
      [W("step.arsenal"), d.armas.map(u => this.#cat.byUuid.get(u)?.name).join(", ") || "—"]
    ].map(([label, value]) => ({ label, value }));
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.actor.sheet?.close?.({ animate: false });
    const el = this.element;
    el.addEventListener("input", ev => {
      const field = ev.target.closest("[data-campo]");
      if (!field) return;
      const path = field.dataset.campo;
      foundry.utils.setProperty(this.draft, path, field.value);
      if (path === "filtro") this.#filter();
      if (path === "nome") {
        const n = el.querySelector(".gm-ceu__quem strong");
        if (n) n.textContent = field.value || W("unnamed");
        this.#touchNext();
      }
    });
    el.addEventListener("keydown", ev => { if (ev.target.matches("input, textarea")) ev.stopPropagation(); });
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#deny = null;
    this.#filter();
  }

  #filter() {
    const q = String(this.draft.filtro ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
    for (const row of this.element?.querySelectorAll("[data-busca]") ?? []) {
      row.hidden = !!q && !row.dataset.busca.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().includes(q);
    }
  }
  /** The name is typed without drawing the step again: the last button follows it. */
  #touchNext() {
    const b = this.element.querySelector("[data-action=criar]");
    if (b) b.disabled = STEPS.some(s => this.#missing(s.id) !== null);
    const m = this.element.querySelector(".gm-ceu__falta");
    if (m) m.textContent = this.#missing(this.step) ?? W("ready");
  }

  #refresh() { return this.render({ parts: ["astro", "passo"] }); }
  /** Not allowed: say why, and shake the step. */
  #no(text) {
    this.#deny = text;
    ui.notifications.warn(text);
    const box = this.element.querySelector(".gm-ceu__painel");
    box?.classList.remove("is-no");
    void box?.offsetWidth;
    box?.classList.add("is-no");
    return null;
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static async #onClose() {
    await this.close({ animate: false });
    return this.actor.sheet?.render({ force: true });
  }
  static #onStep(event, target) {
    const id = target.dataset.passo;
    if (!this.#reachable(id)) return this.#no(this.#missing(STEPS.find(s => this.#missing(s.id) !== null).id));
    this.step = id;
    return this.#refresh();
  }
  static #onNext() {
    const why = this.#missing(this.step);
    if (why) return this.#no(why);
    this.step = STEPS[Math.min(STEPS.length - 1, STEPS.findIndex(s => s.id === this.step) + 1)].id;
    return this.#refresh();
  }
  static #onBack() {
    this.step = STEPS[Math.max(0, STEPS.findIndex(s => s.id === this.step) - 1)].id;
    return this.#refresh();
  }

  static #onHeritage(event, target) {
    const name = target.dataset.nome;
    const d = this.draft;
    if (d.sorteio && !d.sorteio.nomes.includes(name)) return this.#no(WF("need.sorteio", { nomes: d.sorteio.nomes.join(", ") }));
    if (name !== d.herancaNome) Object.assign(d, { herancaNome: name, tipo: null, attrs: [], opcaoTipo: "", opcaoHeranca: "", sentidos: [] });
    const h = this.#heritage();
    if (h?.tipos.length === 1) d.tipo = h.tipos[0].uuid;
    return this.#refresh();
  }
  static #onType(event, target) {
    const d = this.draft;
    if (d.tipo !== target.dataset.uuid) Object.assign(d, { tipo: target.dataset.uuid, attrs: [], opcaoTipo: "" });
    return this.#refresh();
  }
  static #onFreeAttr(event, target) {
    const d = this.draft;
    const k = target.dataset.k;
    const max = this.#type()?.system.livres ?? 0;
    if (d.attrs.includes(k)) d.attrs = d.attrs.filter(x => x !== k);
    else if (d.attrs.length >= max) return this.#no(WF("deny.livres", { n: max }));
    else d.attrs.push(k);
    return this.#refresh();
  }
  static #onTypeOption(event, target) { this.draft.opcaoTipo = target.dataset.o; return this.#refresh(); }
  static #onHeritageOption(event, target) { this.draft.opcaoHeranca = target.dataset.o; return this.#refresh(); }
  static #onSense(event, target) {
    const d = this.draft;
    const k = target.dataset.k;
    if (d.sentidos.includes(k)) d.sentidos = d.sentidos.filter(x => x !== k);
    else if (d.sentidos.length >= 2) return this.#no(W("need.sentidos"));
    else d.sentidos.push(k);
    return this.#refresh();
  }
  /** The d100 of the heritages: from then on only the ones of its line may be chosen. */
  static async #onRollHeritage() {
    if (this.draft.sorteio) return null;
    const roll = await new Roll("1d100").evaluate();
    await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), flavor: `<span class="gm-flavor">${W("rollFlavor")}</span>` });
    const nomes = FREQUENCY.find(([to]) => roll.total <= to)[1];
    this.draft.sorteio = { total: roll.total, nomes };
    if (this.draft.herancaNome && !nomes.includes(this.draft.herancaNome)) Object.assign(this.draft, { herancaNome: "", tipo: null, attrs: [], opcaoTipo: "", opcaoHeranca: "", sentidos: [] });
    return this.#refresh();
  }

  /** Light the stars up to one (or put out the last one lit). Nothing that does not fit is ever set. */
  static #onStar(event, target) {
    const { key } = target.dataset;
    const now = this.draft.pts[key];
    let value = target.dataset.delta ? now + Number(target.dataset.delta) : Number(target.dataset.n);
    if (!target.dataset.delta && (value === now)) value = now - 1;
    if (value < 0) return null;
    const why = denyValue(this.#values(), {}, key, value);
    if (why) return this.#no(L(`GM.Lock.${why}`));
    this.draft.pts[key] = value;
    return this.#refresh();
  }
  static #onClearPoints() {
    for (const k of Object.keys(this.draft.pts)) this.draft.pts[k] = 0;
    return this.#refresh();
  }

  static #onLegacy(event, target) {
    this.draft.legado = target.dataset.uuid;
    this.draft.armas = this.draft.armas.slice(0, this.#weaponCount());
    return this.#refresh();
  }

  /** Three different cards, drawn once and kept on the actor. */
  static async #onDraw() {
    if (this.#busy || this.#cards().length) return null;
    this.#busy = true;
    try {
      const bag = this.#cat.cartas.map(c => c.id);
      const picked = [];
      while ((picked.length < 3) && bag.length) {
        const roll = await new Roll(`1d${bag.length}`).evaluate();
        picked.push(...bag.splice(roll.total - 1, 1));
      }
      await this.actor.update({ [`flags.${SYSTEM_ID}.${TAROT_FLAG}`]: picked }, { gmRule: true });
      this.draft.descarte = null;
      const names = this.#cards().map(c => escape(c.name)).join(", ");
      await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), content: `<div class="gm-card gm-card--auto"><header><div><small>${L("GM.Destiny.tarotTable")}</small><h3>${escape(this.draft.nome || this.actor.name)}</h3></div></header><p>${names}</p></div>` });
    } finally { this.#busy = false; }
    return this.#refresh();
  }
  static #onDiscard(event, target) {
    if (!this.#cards().length) return null;
    this.draft.descarte = Number(target.dataset.i);
    return this.#refresh();
  }

  static #onDiscipline(event, target) { this.draft.foco = target.dataset.key; return this.#refresh(); }
  static #onRaise() {
    const key = this.draft.foco;
    const nr = nextRank(this.#grades()[key]);
    const xp = this.#xp();
    if (!nr) return null;
    if (xp.left < nr.cost) return this.#no(WF("deny.xp", { cost: nr.cost, left: xp.left }));
    this.draft.maestria[key] = nr.grade;
    return this.#refresh();
  }
  static #onLower() {
    const key = this.draft.foco;
    const g = this.#grades()[key];
    if (g === "F") return null;
    this.draft.maestria[key] = GRADES[GRADES.indexOf(g) - 1];
    delete this.draft.tecnicas[`${key}.${g}`];
    for (const r of SPELL_RANKS) {
      const slot = `${key}.${r}`;
      if (this.draft.magias[slot]) this.draft.magias[slot] = this.draft.magias[slot].slice(0, this.#spellMax(key, r));
    }
    this.draft.linguas = this.draft.linguas.slice(0, languageCount(this.#grades()));
    return this.#refresh();
  }
  static #onTechnique(event, target) {
    const { chave, ranque } = target.dataset;
    const slot = `${this.draft.foco}.${ranque}`;
    const mine = this.draft.tecnicas[slot] ?? [];
    const all = this.#cat.tecnicas.filter(t => (t.disciplina === this.draft.foco) && (t.ranque === ranque)).length;
    if (mine.includes(chave)) this.draft.tecnicas[slot] = mine.filter(x => x !== chave);
    else if (mine.length >= Math.min(setting("tecnicasPorRanque"), all)) {
      if (setting("tecnicasPorRanque") !== 1) return this.#no(WF("deny.tecnica", { n: setting("tecnicasPorRanque"), rank: ranque }));
      this.draft.tecnicas[slot] = [chave];
    } else this.draft.tecnicas[slot] = [...mine, chave];
    return this.#refresh();
  }
  static #onSpell(event, target) {
    const { uuid, ranque } = target.dataset;
    const slot = `${this.draft.foco}.${ranque}`;
    const max = this.#spellMax(this.draft.foco, ranque);
    const mine = this.draft.magias[slot] ?? [];
    if (mine.includes(uuid)) this.draft.magias[slot] = mine.filter(x => x !== uuid);
    else if (mine.length >= max) {
      if (max !== 1) return this.#no(WF("deny.magia", { n: max, rank: ranque }));
      this.draft.magias[slot] = [uuid];
    } else this.draft.magias[slot] = [...mine, uuid];
    return this.#refresh();
  }
  /** The deities, two at most: a click on a rune picks it (again: leaves it). */
  static #onDeity(event, target) {
    const name = DEITIES[target.dataset.deus]?.name ?? "";
    const now = [this.draft.ident.divindade, this.draft.ident.divindade2].filter(Boolean);
    const next = now.includes(name) ? now.filter(n => n !== name) : ((now.length < 2) ? [...now, name] : [now[1], name]);
    this.draft.ident.divindade = next[0] ?? "";
    this.draft.ident.divindade2 = next[1] ?? "";
    return this.#refresh();
  }

  static #onLanguage(event, target) {
    const { chave } = target.dataset;
    const d = this.draft;
    const n = languageCount(this.#grades());
    if (d.linguas.includes(chave)) d.linguas = d.linguas.filter(x => x !== chave);
    else if (d.linguas.length >= n) {
      if (n > 1) return this.#no(WF("deny.linguas", { n }));
      d.linguas = [chave];
    } else d.linguas.push(chave);
    return this.#refresh();
  }

  static #onWeapon(event, target) {
    if (this.draft.armas.length >= this.#weaponCount()) return this.#no(WF("deny.armas", { n: this.#weaponCount() }));
    this.draft.armas.push(target.dataset.uuid);
    return this.#refresh();
  }
  static #onDropWeapon(event, target) {
    this.draft.armas.splice(Number(target.dataset.i), 1);
    return this.#refresh();
  }

  static #onPortrait() {
    const Picker = foundry.applications.apps.FilePicker.implementation;
    return new Picker({ type: "image", current: this.draft.img, callback: path => { this.draft.img = path; this.#refresh(); } }).browse();
  }

  /* -------------------------------------------- */
  /*  Creating                                    */
  /* -------------------------------------------- */

  static async #onCreate() {
    if (this.#busy) return null;
    const bad = STEPS.find(s => this.#missing(s.id) !== null);
    if (bad) {
      this.step = bad.id;
      await this.#refresh();
      return this.#no(this.#missing(bad.id));
    }
    if (!CreationWizard.canCreate(this.actor)) return this.#no(W("notAllowed"));
    this.#busy = true;
    try {
      const actor = await this.#write();
      await this.close({ animate: false });
      await actor.sheet.render({ force: true });
      await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="gm-card"><header><img src="${escape(actor.img)}" alt=""><div><small>${W("created")}</small><h3>${escape(actor.name)}</h3></div></header><p>${this.#summary().filter(r => r.value && (r.value !== "—")).map(r => `<strong>${escape(r.label)}:</strong> ${escape(r.value)}`).join("<br>")}</p></div>` });
      return actor;
    } finally { this.#busy = false; }
  }

  async #write() {
    const d = this.draft;
    const actor = this.actor;
    // Foundry writes on the options it is given: a fresh object each time
    const rule = () => ({ gmRule: true, gmXp: true });
    const type = this.#type();
    const heritage = this.#heritage().doc;
    const legacy = this.#legacy();
    const v = this.#values();
    const cards = this.#cards().filter((c, i) => i !== d.descarte);
    const name = String(d.nome).trim();

    const items = [];
    const her = fromPack(heritage);
    if (d.opcaoHeranca) her.system.escolha.chosen = d.opcaoHeranca;
    const lin = fromPack(type);
    lin.system.escolhidos = d.attrs;
    if (d.opcaoTipo) lin.system.escolha.chosen = d.opcaoTipo;
    items.push(her, lin, fromPack(legacy));
    for (const item of legacy.system.itens) items.push({ name: item, type: "objeto", system: { quantidade: 1, descricao: [legacyItemText(item), F("GM.Legacy.from", { name: legacy.name })].filter(Boolean).join(" ") } });
    for (const uuid of d.armas) items.push(fromPack(this.#cat.byUuid.get(uuid)));
    for (const chave of [...this.#known(), ...d.linguas]) {
      const t = this.#cat.tecnicas.find(x => x.chave === chave);
      if (t) items.push(fromPack(t.doc));
    }
    // A Mana technique is in four lists under one uuid: the slot says which list it was picked from
    for (const [slot, uuids] of Object.entries(d.magias)) for (const uuid of uuids) {
      const disc = slot.split(".")[0];
      const m = this.#cat.magias.find(x => (x.uuid === uuid) && (x.disciplina === disc)) ?? this.#cat.magias.find(x => x.uuid === uuid);
      if (m && !items.some(i => i.name === m.name)) items.push(pickedSpell(m));
    }
    // The Mana maneuvers are everybody's
    // (a sheet may already have them: every new character gets them when it is made)
    const known = new Set(actor.items.filter(i => i.type === "manobra").map(i => i.name));
    for (const m of this.#cat.manobras) if (!known.has(m.name)) items.push(fromPack(m));

    const card = i => ({ nome: cards[i]?.name ?? "", descricao: cards[i]?.text ?? "" });
    const historia = lines(d.historia).map(p => `<p>${escape(p)}</p>`).join("");
    const blank = !actor.prototypeToken?.texture?.src || /mystery-man/.test(actor.prototypeToken.texture.src) || (actor.prototypeToken.texture.src === actor.img);
    await actor.update({
      name, img: d.img, "prototypeToken.name": name, "prototypeToken.actorLink": true, ...(blank ? { "prototypeToken.texture.src": d.img } : {}),
      "system.fisicos": v.fisicos, "system.magicos": v.magicos, "system.pontosExtra": { fisicos: 0, mentais: 0, livres: 0 }, "system.pontosGastos": { fisicos: 0, mentais: 0, livresFisicos: 0, livresMentais: 0 },
      "system.maestria": this.#grades(), "system.exp": { livre: this.#xp().left, ...Object.fromEntries(Object.keys(DISCIPLINE_NAMES).map(k => [k, 0])) },
      "system.details.legado": legacy.name, "system.details.tamanho": type.system.tamanho || "medio", "system.details.casa": type.system.capital ? d.opcaoTipo : "",
      ...Object.fromEntries(Object.entries(d.ident).map(([k, x]) => [`system.details.${k}`, String(x)])),
      "system.destinos": { a: card(0), b: card(1) }, "system.biografia.historia": historia,
      "system.zodia": setting("criacaoZodia") + (legacy.system.zodia || 0), "system.capital": type.system.capital ? { value: 1, max: 1 } : { value: 0, max: 0 },
      [`flags.${SYSTEM_ID}.criacao`]: { versao: game.system.version, quando: Date.now(), quem: game.user.name },
      [`flags.${SYSTEM_ID}.historico`]: [{ t: Date.now(), user: game.user.name, k: "criacao", text: WF("log", { xp: setting("criacaoExp") }) }],
      ...((d.herancaNome === "Eranko") ? { [`flags.${SYSTEM_ID}.sentidos`]: [...d.sentidos] } : {})
    }, rule());
    await actor.createEmbeddedDocuments("Item", items, rule());
    const { unarmed } = await import("../combat.mjs");
    await unarmed(actor);
    await actor.update({ "system.energia.value": actor.system.energia.max, "system.mana.value": 0, "system.barreira.value": 0 }, rule());
    return actor;
  }
}

/* -------------------------------------------- */
/*  Registering                                 */
/* -------------------------------------------- */

const opened = new Set();

/** The sheet of a character not started yet was opened by its owner: the wizard opens (once per session). */
export function maybeOpenWizard(actor) {
  if (!actor || opened.has(actor.id) || !CreationWizard.canCreate(actor) || (game.user.isGM && !setting("criacaoMestre"))) return;
  opened.add(actor.id);
  setTimeout(() => CreationWizard.open(actor), 200);
}

export function registerWizard() {
  const number = (key, def) => game.settings.register(SYSTEM_ID, key, { name: `GM.Wizard.setting.${key}`, hint: `GM.Wizard.setting.${key}Hint`, scope: "world", config: true, type: Number, default: def });
  number("criacaoExp", 70);
  number("criacaoArmas", 2);
  number("criacaoZodia", 0);
  number("tecnicasPorRanque", 1);
  game.settings.register(SYSTEM_ID, "criacaoMestre", { name: "GM.Wizard.setting.criacaoMestre", hint: "GM.Wizard.setting.criacaoMestreHint", scope: "world", config: true, type: Boolean, default: false });
  foundry.applications.handlebars.loadTemplates(STEPS.map(s => `${DIR}/${s.id}.hbs`));
  Hooks.on("updateCompendium", () => resetCatalog());
}
