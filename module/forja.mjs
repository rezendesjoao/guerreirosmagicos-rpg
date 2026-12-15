/**
 * The forge (user's request, 2026-12-15): a window like the alchemy bench where a weapon is improved for Zodia.
 * Only the GM opens it at first; a player uses it while the GM keeps it open (world setting `forjaAberta`), paying
 * for each service. Prices are mine, from 100 to 500 Zodia per service for a player with some 2,000, and grow with every
 * forging the weapon already had (+20% each).
 *
 * - Durability (Pontos de Durabilidade): every weapon has 20 to 50, more the higher its rank (`durabilityMax`); each
 *   attack made with it (techniques included: they attack through it) takes 1. At 0 it is broken: half damage; a
 *   Performática weapon at 0 cannot be played. Traits Durável (+10) and Frágil (−10): 25% chance of one or the other
 *   when the weapon is bought (comes into a sheet) or forged; shown among the weapon's tags.
 * - Afiar: +1 damage (on the damage roll), up to +3. Balancear: +1 to hit, up to +3. Shown as "+a/+b".
 * - Restaurar: takes away Enferrujado (its damage dice always roll their lowest). Reparar: back to full durability.
 * - Materials (Luzimbar, Véu de Naur, Sangrith, Miranthia, Manazú, Liga Vulcânica, Mistralita): one of the material's
 *   effects at random goes on the weapon (written among its properties, so weapons.mjs and this module run it).
 * - Alimentar: one more unit of Aurefer, Virídeum, Copravel or Mitralis in the weapon; with enough metal it may change
 *   form into another weapon of its discipline whose metals it already has (a symbolic price).
 */
import { MATERIALS, SYSTEM_ID } from "./config.mjs";
import { effectStacks } from "./data.mjs";
import { ATTACK_TARGET_MODS, applyEffect, filter, gainMana, onTrigger, push, report, write } from "./effects.mjs";
import { hasProp } from "./weapons.mjs";
import { catOf } from "./masteries.mjs";
import { tokenOfActor } from "./rolls.mjs";
import { sceneTokens, setLight } from "./spell-engine.mjs";
import { squares, foes } from "./grid.mjs";

const { ApplicationV2, DialogV2 } = foundry.applications.api;
const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const has = (actor, id) => effectStacks(actor)[id] ?? 0;

/* -------------------------------------------- */
/*  Durability                                  */
/* -------------------------------------------- */

/** Base durability by rank (20 to 50: lower values are impossible), and what the discipline and weight add. */
const RANK_DURABILITY = { F: 20, E: 25, D: 30, C: 35, B: 40, A: 45, S: 50 };
const DISC_DURABILITY = { escudos: 5, impacto: 3, hastes: 2, laminas: 0, vetorial: -2, performatica: -3 };
const WEIGHT_DURABILITY = { pesada: 2, media: 0, leve: -2 };
export const TRAITS = { duravel: 10, fragil: -10 };

/** A weapon that wears out (not the body's, not unarmed, not a summon's). */
export const wears = item => (item?.type === "arma") && !item.getFlag(SYSTEM_ID, "natural") && !item.getFlag(SYSTEM_ID, "desarmado") && !item.actor?.getFlag?.(SYSTEM_ID, "summon");

/** The most durability a weapon has. */
export function durabilityMax(item) {
  const sys = item?.system ?? {};
  const base = Math.max(20, Math.min(50, (RANK_DURABILITY[sys.ranque] ?? 25) + (DISC_DURABILITY[sys.disciplina || catOf(item)] ?? 0) + (WEIGHT_DURABILITY[sys.categoria] ?? 0)));
  const traits = (sys.forja?.tracos ?? []).reduce((n, t) => n + (TRAITS[t] ?? 0), 0);
  return Math.max(1, base + traits);
}
/** { value, max } of a weapon (a weapon never worn yet is full). */
export function durabilityOf(item) {
  const max = durabilityMax(item);
  const v = item?.system?.durabilidade;
  return { value: Math.max(0, Math.min(max, ((v === null) || (v === undefined)) ? max : v)), max };
}
export const isBroken = item => wears(item) && (durabilityOf(item).value <= 0);

/** One use of the weapon: 1 durability less (Basáltica: every other use). */
export async function wear(item, n = 1) {
  if (!wears(item) || !item.isOwner && !game.user.isGM) return;
  if (hasProp(item, "basaltica")) {
    const half = !item.getFlag(SYSTEM_ID, "meioDesgaste");
    await write(item, { [`flags.${SYSTEM_ID}.meioDesgaste`]: half });
    if (half) return;
  }
  const d = durabilityOf(item);
  if (d.value <= 0) return;
  const value = Math.max(0, d.value - n);
  await write(item, { "system.durabilidade": value });
  if (value <= 0) await report([F("GM.Forge.broke", { weapon: esc(item.name), name: esc(item.actor?.name ?? "") })], L("GM.Forge.title"));
}

/** Durável or Frágil: 25% chance of each (one or the other), once per buying or forging. */
export async function rollTrait(item, { force = false } = {}) {
  if (!wears(item)) return null;
  const tracos = item.system.forja?.tracos ?? [];
  if (!force && tracos.length) return null;
  const r = Math.random();
  const trait = (r < 0.25) ? "duravel" : ((r < 0.5) ? "fragil" : null);
  if (!trait || tracos.includes(trait)) return null;
  const next = [...tracos.filter(t => !TRAITS[t]), trait];
  await write(item, { "system.forja.tracos": next });
  return trait;
}

/** The forge's tags of a weapon for the sheet: traits, Afiar/Balancear, Enferrujado, the forged effects. */
export function forgeChips(item) {
  const f = item?.system?.forja ?? {};
  const out = [];
  for (const t of f.tracos ?? []) out.push({ name: L(`GM.Forge.trait.${t}`), tip: L(`GM.Forge.traitTip.${t}`), kind: t });
  if (f.afiar || f.balancear) out.push({ name: `+${f.afiar ?? 0}/+${f.balancear ?? 0}`, tip: F("GM.Forge.honeTip", { a: f.afiar ?? 0, b: f.balancear ?? 0 }), kind: "afiar" });
  if (f.enferrujada) out.push({ name: L("GM.Forge.rusty"), tip: L("GM.Forge.rustyTip"), kind: "fragil" });
  if (isBroken(item)) out.push({ name: L("GM.Forge.broken"), tip: L(catOf(item) === "performatica" ? "GM.Forge.brokenSong" : "GM.Forge.brokenTip"), kind: "fragil" });
  return out;
}

/* -------------------------------------------- */
/*  Materials and their effects                 */
/* -------------------------------------------- */

/**
 * What each forging material may put on a weapon (one at random), and the price of the service. The texts of Liga
 * Vulcânica and Mistralita are mine (the user asked for three mild effects of each).
 */
export const FORGE_MATERIALS = {
  luzimbar: { name: "Luzimbar", price: 350, color: "#f2b93b", effects: ["Radiante", "Expurgadora", "Crepuscular"] },
  naur: { name: "Véu de Naur", price: 450, color: "#3a3550", effects: ["Soturna", "Desvanecente", "Abafadora"] },
  sangrith: { name: "Sangrith", price: 400, color: "#c1121f", effects: ["Intempestiva", "Sobrevivente", "Predadora"] },
  miranthia: { name: "Miranthia", price: 400, color: "#8a7cf0", effects: ["Maré Mágica", "Hipnagogia", "Reservatório"] },
  manazu: { name: "Manazú", price: 450, color: "#4fb7ff", effects: ["Inteligível", "Ecoante", "Telepática"] },
  vulcanica: { name: "Liga Vulcânica", price: 350, color: "#e2571e", effects: ["Incandescente", "Magmática", "Basáltica"] },
  mistralita: { name: "Mistralita", price: 375, color: "#9fe3ff", effects: ["Glacial", "Boreal", "Zéfira"] }
};
/** The rules of the new ones (the others are in the weapons' properties, armas.json). */
export const FORGE_TEXTS = {
  "Radiante": "A arma produz uma luz fraca quando há uma criatura invisível ou oculta próxima (até 6 espaços).",
  "Maré Mágica": "Depois de gastar Mana recebe +1 Deslumbramento.",
  "Hipnagogia": "A primeira vez que cair abaixo de metade dos PEV (por combate), recebe +3 Mana.",
  "Reservatório": "A arma pode armazenar até 3 Mana do portador. Essa Mana pode ser recuperada depois (botão na linha da arma).",
  "Telepática": "Enquanto empunhada, permite comunicação mental simples com um aliado próximo; se ele também portar uma arma Telepática, os dois conversam livremente.",
  "Incandescente": "O metal guarda o calor do vulcão: cada acerto aplica 1 Queimadura.",
  "Magmática": "+2 de dano contra alvos sob Queimadura.",
  "Basáltica": "Dura o dobro: perde 1 de durabilidade a cada dois usos, em vez de a cada uso.",
  "Glacial": "O sopro gelado de Mistral: cada acerto aplica 1 Geladura.",
  "Boreal": "+1 de acerto contra alvos sob Geladura ou Congelado.",
  "Zéfira": "O vento acompanha o golpe: ao acertar, empurra o alvo 1 espaço (uma vez por rodada)."
};

/** The metals that feed a weapon, and the price of each unit put in. */
export const METAL_PRICE = { aurefer: 100, virideum: 150, copravel: 200, mitralis: 250 };

/** The services and their base prices. */
export const SERVICES = { afiar: 200, balancear: 200, restaurar: 100, reparar: 100, transformar: 50 };

/** Price of a service on a weapon: +20% for every forging it already had. */
export const priceOf = (item, base) => Math.round(base * (1 + (0.2 * (item?.system?.forja?.vezes ?? 0))) / 5) * 5;

/** The inventory items of a material (by name). */
const stockOf = (actor, name) => actor.items.filter(i => (i.type === "objeto") && (plain(i.name) === plain(name)) && ((i.system.quantidade ?? 0) > 0));
const countOf = (actor, name) => stockOf(actor, name).reduce((n, i) => n + (i.system.quantidade ?? 1), 0);
async function takeOne(actor, name) {
  const item = stockOf(actor, name)[0];
  if (!item) return false;
  if ((item.system.quantidade ?? 1) > 1) await item.update({ "system.quantidade": item.system.quantidade - 1 }, { gmRule: true });
  else await item.delete({ gmRule: true });
  return true;
}

/** The properties of a weapon as a list (the text "A e B, C"). */
const propList = item => String(item.system.propriedades ?? "").split(/,|\s+e\s+/).map(s => s.trim()).filter(Boolean);
const joinProps = list => list.join(", ");

/* -------------------------------------------- */
/*  Doing a service                             */
/* -------------------------------------------- */

/** Is the forge open to players? */
export const forgeOpen = () => !!game.settings.get(SYSTEM_ID, "forjaAberta");

/** Pay a price (the GM's work is free). */
async function pay(actor, price) {
  if (game.user.isGM) return true;
  const zodia = actor.system.zodia ?? 0;
  if (zodia < price) { ui.notifications.warn(F("GM.Forge.noMoney", { n: price, have: zodia })); return false; }
  await actor.update({ "system.zodia": zodia - price }, { gmRule: true });
  return true;
}

/** One forging done on a weapon: the count grows, and Durável / Frágil may show up. */
async function forged(actor, item, changes, line, price) {
  changes["system.forja.vezes"] = (item.system.forja?.vezes ?? 0) + 1;
  await item.update(changes, { gmRule: true });
  const trait = await rollTrait(item);
  const lines = [line];
  if (trait) lines.push(F("GM.Forge.traitCame", { weapon: esc(item.name), trait: L(`GM.Forge.trait.${trait}`) }));
  if (price && !game.user.isGM) lines.push(F("GM.Forge.paid", { n: price }));
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="gm-card gm-card--auto"><header><img src="${esc(item.img)}" alt=""><div><small>${L("GM.Forge.title")}</small><h3>${esc(item.name)}</h3></div></header><ul class="gm-auto">${lines.map(l => `<li>${l}</li>`).join("")}</ul></div>`
  });
}

/** Run a service on a weapon of an actor. */
export async function forgeService(actor, item, service, arg = null) {
  if (!actor || !item) return;
  if (!game.user.isGM && !forgeOpen()) return ui.notifications.warn(L("GM.Forge.closed"));
  const f = item.system.forja ?? {};
  const who = esc(actor.name), weapon = esc(item.name);
  if (service === "afiar" || service === "balancear") {
    if ((f[service] ?? 0) >= 3) return ui.notifications.warn(L("GM.Forge.maxed"));
    const price = priceOf(item, SERVICES[service]);
    if (!(await pay(actor, price))) return;
    return forged(actor, item, { [`system.forja.${service}`]: (f[service] ?? 0) + 1 }, F(`GM.Forge.done.${service}`, { weapon, n: (f[service] ?? 0) + 1 }), price);
  }
  if (service === "restaurar") {
    if (!f.enferrujada) return ui.notifications.info(L("GM.Forge.notRusty"));
    const price = priceOf(item, SERVICES.restaurar);
    if (!(await pay(actor, price))) return;
    return forged(actor, item, { "system.forja.enferrujada": false }, F("GM.Forge.done.restaurar", { weapon }), price);
  }
  if (service === "reparar") {
    const d = durabilityOf(item);
    if (d.value >= d.max) return ui.notifications.info(L("GM.Forge.whole"));
    const price = priceOf(item, SERVICES.reparar);
    if (!(await pay(actor, price))) return;
    return forged(actor, item, { "system.durabilidade": d.max }, F("GM.Forge.done.reparar", { weapon, n: d.max }), price);
  }
  if (service === "material") {
    const m = FORGE_MATERIALS[arg];
    if (!m) return;
    if (!game.user.isGM && !countOf(actor, m.name)) return ui.notifications.warn(F("GM.Forge.noMaterial", { name: m.name }));
    const props = propList(item);
    const open = m.effects.filter(e => !props.some(p => plain(p) === plain(e)));
    if (!open.length) return ui.notifications.warn(F("GM.Forge.allEffects", { name: m.name }));
    const price = priceOf(item, m.price);
    if (!(await pay(actor, price))) return;
    if (!game.user.isGM) await takeOne(actor, m.name);
    const effect = open[Math.floor(Math.random() * open.length)];
    return forged(actor, item, { "system.propriedades": joinProps([...props, effect]), "system.forja.efeitos": [...(f.efeitos ?? []), effect] },
      F("GM.Forge.done.material", { weapon, material: m.name, effect: `<strong>${esc(effect)}</strong>` }), price);
  }
  if (service === "alimentar") {
    const name = MATERIALS[arg];
    if (!name) return;
    if (!game.user.isGM && !countOf(actor, name)) return ui.notifications.warn(F("GM.Forge.noMaterial", { name }));
    const price = priceOf(item, METAL_PRICE[arg]);
    if (!(await pay(actor, price))) return;
    if (!game.user.isGM) await takeOne(actor, name);
    return forged(actor, item, { [`system.materiais.${arg}`]: (item.system.materiais?.[arg] ?? 0) + 1 }, F("GM.Forge.done.alimentar", { weapon, metal: name }), price);
  }
  if (service === "transformar") {
    const into = await fromUuid(arg);
    if (!into) return;
    const price = priceOf(item, SERVICES.transformar);
    if (!(await pay(actor, price))) return;
    // The new form; what the forge did stays (durability, traits, honing, forged effects, the metals fed)
    const keep = propList(item).filter(p => (f.efeitos ?? []).some(e => plain(e) === plain(p)));
    const props = [...propList(into), ...keep.filter(k => !propList(into).some(p => plain(p) === plain(k)))];
    return forged(actor, item, {
      name: into.name, img: into.img, "system.ranque": into.system.ranque, "system.disciplina": into.system.disciplina, "system.tipo": into.system.tipo,
      "system.categoria": into.system.categoria, "system.acerto": into.system.acerto, "system.critico": into.system.critico, "system.dano": into.system.dano,
      "system.alcance": into.system.alcance, "system.evolucao": into.system.evolucao, "system.descricao": into.system.descricao, "system.propriedades": joinProps(props)
    }, F("GM.Forge.done.transformar", { weapon, into: esc(into.name), name: who }), price);
  }
}

/** The weapons of the compendium a weapon may turn into: same discipline, its metals already in it, not itself. */
export async function formsFor(item) {
  const pack = game.packs.get(`${SYSTEM_ID}.armas`);
  if (!pack) return [];
  const docs = (await pack.getDocuments()).filter(d => d.type === "arma");
  const disc = item.system.disciplina || catOf(item);
  const mine = item.system.materiais ?? {};
  const order = ["F", "E", "D", "C", "B", "A", "S"];
  const top = order.indexOf(item.system.ranque || "E") + 1;
  return docs.filter(d => (d.name !== item.name) && ((d.system.disciplina || catOf(d)) === disc) && (order.indexOf(d.system.ranque || "E") <= top)
    && Object.entries(d.system.materiais ?? {}).every(([k, n]) => (mine[k] ?? 0) >= n) && Object.values(d.system.materiais ?? {}).some(n => n > 0))
    .sort((a, b) => (order.indexOf(a.system.ranque) - order.indexOf(b.system.ranque)) || a.name.localeCompare(b.name));
}

/* -------------------------------------------- */
/*  The window                                  */
/* -------------------------------------------- */

export class ForgeBench extends ApplicationV2 {
  static open(actor) {
    if (!actor) return null;
    if (!game.user.isGM && !forgeOpen()) return ui.notifications.warn(L("GM.Forge.closed"));
    const id = `gm-forja-${actor.id}`;
    const open = foundry.applications.instances.get(id);
    return open ? open.render({ force: true }) : new ForgeBench(actor, { id }).render({ force: true });
  }

  constructor(actor, options) {
    super(options);
    this.actor = actor;
    this.weapon = null;
    this.hooks = [["updateItem", i => this.#touch(i)], ["createItem", i => this.#touch(i)], ["deleteItem", i => this.#touch(i)], ["updateActor", a => { if (a === this.actor) this.render(); }],
      ["updateSetting", s => { if (s.key === `${SYSTEM_ID}.forjaAberta`) { if (!game.user.isGM && !forgeOpen()) this.close(); else this.render(); } }]].map(([h, fn]) => [h, Hooks.on(h, fn)]);
  }
  #touch(item) { if (item?.parent === this.actor) this.render(); }

  static DEFAULT_OPTIONS = {
    classes: ["guerreirosmagicos", "gm-bench", "gm-forge"],
    tag: "section",
    window: { title: "GM.Forge.title", icon: "fa-solid fa-hammer", resizable: true },
    position: { width: 760, height: 660 },
    actions: { pick: ForgeBench.#onPick, service: ForgeBench.#onService, toggle: ForgeBench.#onToggle }
  };

  get title() { return `${L("GM.Forge.title")} — ${this.actor.name}`; }

  async _prepareContext() {
    const weapons = this.actor.items.filter(wears).sort((a, b) => a.name.localeCompare(b.name));
    const item = weapons.find(w => w.id === this.weapon) ?? weapons[0] ?? null;
    this.weapon = item?.id ?? null;
    const f = item?.system.forja ?? {};
    const d = item ? durabilityOf(item) : null;
    const forms = item ? await formsFor(item) : [];
    return {
      gm: game.user.isGM, open: forgeOpen(), zodia: this.actor.system.zodia ?? 0, editable: this.actor.isOwner,
      weapons: weapons.map(w => ({ id: w.id, name: w.name, img: w.img, on: w.id === this.weapon, d: durabilityOf(w), rank: w.system.ranque || "—" })),
      item, f, d, chips: item ? forgeChips(item) : [], forms,
      services: item ? [
        { key: "afiar", icon: "fa-bolt", price: priceOf(item, SERVICES.afiar), can: (f.afiar ?? 0) < 3, note: F("GM.Forge.level", { n: f.afiar ?? 0 }) },
        { key: "balancear", icon: "fa-scale-balanced", price: priceOf(item, SERVICES.balancear), can: (f.balancear ?? 0) < 3, note: F("GM.Forge.level", { n: f.balancear ?? 0 }) },
        { key: "restaurar", icon: "fa-spray-can-sparkles", price: priceOf(item, SERVICES.restaurar), can: !!f.enferrujada, note: f.enferrujada ? L("GM.Forge.rusty") : L("GM.Forge.clean") },
        { key: "reparar", icon: "fa-screwdriver-wrench", price: priceOf(item, SERVICES.reparar), can: d.value < d.max, note: `${d.value}/${d.max}` }
      ] : [],
      materials: item ? Object.entries(FORGE_MATERIALS).map(([key, m]) => {
        const done = m.effects.filter(e => propList(item).some(p => plain(p) === plain(e)));
        const have = countOf(this.actor, m.name);
        return { key, ...m, price: priceOf(item, m.price), have, done, can: (game.user.isGM || have > 0) && (done.length < m.effects.length) };
      }) : [],
      metals: item ? Object.entries(MATERIALS).map(([key, name]) => ({ key, name, n: item.system.materiais?.[key] ?? 0, have: countOf(this.actor, name), price: priceOf(item, METAL_PRICE[key]), can: game.user.isGM || countOf(this.actor, name) > 0 })) : []
    };
  }

  async _renderHTML(c) {
    const coin = n => `<span class="gm-forge__price"><i class="fa-solid fa-coins"></i> ${n}</span>`;
    const btn = (action, data, label, can, icon = "fa-hammer") => c.editable ? `<button type="button" class="gm-bench__make" data-action="${action}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(" ")} ${can ? "" : "disabled"}><i class="fa-solid ${icon}"></i> ${esc(label)}</button>` : "";
    const list = c.weapons.length ? c.weapons.map(w => `<li class="${w.on ? "on" : ""}" data-action="pick" data-id="${w.id}"><img src="${esc(w.img)}" alt=""><span>${esc(w.name)} <small>${esc(w.rank)} · ${w.d.value}/${w.d.max}</small></span></li>`).join("") : `<li class="vazio">${L("GM.Forge.noWeapons")}</li>`;
    const head = `<p class="gm-bench__how" style="--book:#b4632a"><i class="fa-solid fa-circle-info"></i> ${L("GM.Forge.how")}
      ${c.gm ? ` <a class="gm-forge__gate ${c.open ? "on" : ""}" data-action="toggle"><i class="fa-solid ${c.open ? "fa-door-open" : "fa-door-closed"}"></i> ${L(c.open ? "GM.Forge.openNow" : "GM.Forge.closedNow")}</a> <strong>${L("GM.Bench.gmFree")}</strong>` : ` <span class="gm-forge__purse"><i class="fa-solid fa-coins"></i> ${c.zodia} Zodia</span>`}</p>`;
    if (!c.item) return `${head}<div class="gm-bench__body"><div class="gm-bench__list"><p class="vazio">${L("GM.Forge.noWeapons")}</p></div><aside class="gm-bench__aside"><ul>${list}</ul></aside></div>`;
    const pct = Math.round((c.d.value / c.d.max) * 100);
    const card = `<article class="gm-forge__weapon">
      <img src="${esc(c.item.img)}" alt="">
      <div><h3>${esc(c.item.name)}</h3>
        <div class="gm-forge__dur" data-tooltip="${esc(L("GM.Forge.durTip"))}"><span style="width:${pct}%"></span><b>${c.d.value} / ${c.d.max}</b></div>
        <div class="gm-forge__chips">${c.chips.map(ch => `<span class="gm-prop gm-forge-chip gm-forge-chip--${ch.kind}" data-tooltip="${esc(ch.tip)}">${esc(ch.name)}</span>`).join("")}${(c.f.vezes ?? 0) ? `<small>${F("GM.Forge.times", { n: c.f.vezes })}</small>` : ""}</div>
      </div></article>`;
    const services = c.services.map(s => `<article class="gm-bench__recipe ${s.can ? "" : "is-short"}" style="--prod:#b4632a">
      <header><i class="fa-solid ${s.icon}"></i><h3>${L(`GM.Forge.service.${s.key}`)}</h3>${coin(s.price)}</header>
      <p class="gm-bench__fx">${L(`GM.Forge.serviceText.${s.key}`)} <em>${esc(s.note)}</em></p>
      ${btn("service", { service: s.key }, L("GM.Forge.do"), s.can)}</article>`).join("");
    const mats = c.materials.map(m => `<article class="gm-bench__recipe ${m.can ? "" : "is-short"}" style="--prod:${m.color}">
      <header><span class="gm-prod-dot"></span><h3>${esc(m.name)}</h3>${coin(m.price)}<span class="gm-bench__stock" data-tooltip="${esc(L("GM.Bench.inStock"))}"><i class="fa-solid fa-box"></i> ${m.have}</span></header>
      <p class="gm-bench__fx">${m.effects.map(e => `<span class="gm-forge__fx ${m.done.includes(e) ? "is-done" : ""}" data-tooltip="${esc(FORGE_TEXTS[e] ?? CONFIG.GM?.propertyText?.(e) ?? "")}">${esc(e)}</span>`).join(" · ")}</p>
      ${btn("service", { service: "material", arg: m.key }, L("GM.Forge.addMaterial"), m.can, "fa-gem")}</article>`).join("");
    const metals = c.metals.map(m => `<article class="gm-bench__recipe ${m.can ? "" : "is-short"}" style="--prod:#8d99ae">
      <header><span class="gm-prod-dot"></span><h3>${esc(m.name)} <small>×${m.n}</small></h3>${coin(m.price)}<span class="gm-bench__stock"><i class="fa-solid fa-box"></i> ${m.have}</span></header>
      ${btn("service", { service: "alimentar", arg: m.key }, L("GM.Forge.feed"), m.can, "fa-fire-burner")}</article>`).join("");
    const forms = c.forms.length ? `<div class="gm-forge__forms">${c.forms.map(d => `<button type="button" data-action="service" data-service="transformar" data-arg="${d.uuid}" ${c.editable ? "" : "disabled"}><img src="${esc(d.img)}" alt=""> ${esc(d.name)} <small>${esc(d.system.ranque)}</small></button>`).join("")}</div>
      <p class="gm-bench__fx">${F("GM.Forge.formsText", { n: priceOf(c.item, SERVICES.transformar) })}</p>` : `<p class="gm-bench__fx">${L("GM.Forge.noForms")}</p>`;
    return `${head}<div class="gm-bench__body"><div class="gm-bench__list">${card}
      <h4 class="gm-forge__h">${L("GM.Forge.services")}</h4>${services}
      <h4 class="gm-forge__h">${L("GM.Forge.materials")}</h4>${mats}
      <h4 class="gm-forge__h">${L("GM.Forge.metals")}</h4>${metals}
      <h4 class="gm-forge__h">${L("GM.Forge.forms")}</h4>${forms}</div>
      <aside class="gm-bench__aside"><h4>${L("GM.Weapon.plural")}</h4><ul class="gm-forge__list">${list}</ul></aside></div>`;
  }

  _replaceHTML(result, content) {
    const top = content.querySelector(".gm-bench__list")?.scrollTop ?? 0;
    content.innerHTML = result;
    const list = content.querySelector(".gm-bench__list");
    if (list) list.scrollTop = top;
  }

  async close(options) {
    for (const [h, id] of this.hooks) Hooks.off(h, id);
    return super.close(options);
  }

  static #onPick(event, target) { this.weapon = target.dataset.id; return this.render(); }
  static async #onService(event, target) {
    const item = this.actor.items.get(this.weapon);
    target.disabled = true;
    await forgeService(this.actor, item, target.dataset.service, target.dataset.arg ?? null);
    return this.render();
  }
  static async #onToggle() {
    if (!game.user.isGM) return;
    await game.settings.set(SYSTEM_ID, "forjaAberta", !forgeOpen());
    ui.notifications.info(L(forgeOpen() ? "GM.Forge.nowOpen" : "GM.Forge.nowClosed"));
    return this.render();
  }
}

/* -------------------------------------------- */
/*  Reservatório                                */
/* -------------------------------------------- */

/** Reservatório: put Mana in the weapon (up to 3) or take it back. */
export async function reservoir(actor, item) {
  const stored = item.getFlag(SYSTEM_ID, "reserva") ?? 0;
  const mana = actor.system.mana.value ?? 0;
  const v = await DialogV2.wait({
    classes: ["guerreirosmagicos", "gm-dialog"], window: { title: `${item.name} — Reservatório` },
    content: `<p>${F("GM.Forge.reservoirAsk", { n: stored, mana })}</p>`,
    buttons: [{ action: "put", label: L("GM.Forge.reservoirPut"), disabled: (stored >= 3) || (mana < 1) }, { action: "take", label: L("GM.Forge.reservoirTake"), disabled: stored < 1 }],
    rejectClose: false
  }).catch(() => null);
  if (v === "put" && stored < 3 && mana >= 1) {
    await actor.update({ "system.mana.value": mana - 1 });
    await item.setFlag(SYSTEM_ID, "reserva", stored + 1);
  } else if (v === "take" && stored > 0) {
    await item.setFlag(SYSTEM_ID, "reserva", 0);
    await gainMana(actor, stored);
    await report([F("GM.Forge.reservoirBack", { name: esc(actor.name), n: stored })], item.name);
  }
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

const combatKey = () => (game.combat?.started ? game.combat.id : "free");
const carriers = (actor, key) => (actor?.items ?? []).filter(i => (i.type === "arma") && hasProp(i, key));

export function registerForge() {
  game.settings.register(SYSTEM_ID, "forjaAberta", { scope: "world", config: false, type: Boolean, default: false });
  CONFIG.GM.forgeChips = forgeChips;
  CONFIG.GM.durabilityOf = durabilityOf;

  // A weapon bought (it comes into a sheet from a compendium or another sheet): Durável or Frágil, 25% each
  Hooks.on("createItem", async (item, options, userId) => {
    if ((userId !== game.user.id) || !item.parent || !wears(item) || item.getFlag(SYSTEM_ID, "tracoRolado")) return;
    await item.setFlag(SYSTEM_ID, "tracoRolado", true);
    const t = await rollTrait(item);
    if (t) await report([F("GM.Forge.traitCame", { weapon: esc(item.name), trait: L(`GM.Forge.trait.${t}`) })], L("GM.Forge.title"));
  });

  // Wear: each attack made with the weapon
  onTrigger("attackResolved", async (actor, item) => { await wear(item); });
  // Broken: a Performática weapon cannot be played; any other hits for half
  onTrigger("weaponGate", async (ok, actor, item) => {
    if (!ok || !isBroken(item) || (catOf(item) !== "performatica")) return ok;
    ui.notifications.warn(F("GM.Forge.brokenNoSong", { weapon: item.name }));
    return false;
  });
  onTrigger("damageFormula", async (w, actor, item) => {
    const f = item?.system?.forja ?? {};
    if (f.afiar) { w.dano = `${w.dano} + ${f.afiar}`; w.tags.push(`${L("GM.Forge.service.afiar")} +${f.afiar}`); }
    if (f.enferrujada) { w.minimize = true; w.tags.push(L("GM.Forge.rusty")); }
    if (isBroken(item)) { w.half = true; w.tags.push(L("GM.Forge.broken")); }
    return w;
  });
  onTrigger("attackMods", async (mods, actor, item) => {
    const n = item?.system?.forja?.balancear ?? 0;
    if (n) { mods.hit += n; mods.notes.push(`${L("GM.Forge.service.balancear")} +${n}`); }
    return mods;
  });

  // Magmática and Boreal against what the target suffers
  ATTACK_TARGET_MODS.push((attacker, target, aTok, tTok, item, out) => {
    if (hasProp(item, "magmatica") && has(target, "queimadura")) { out.dmg += 2; out.notes.push("Magmática +2"); }
    if (hasProp(item, "boreal") && (has(target, "geladura") || has(target, "congelado"))) { out.hit += 1; out.notes.push("Boreal +1"); }
  });
  // Incandescente, Glacial, Zéfira: what a hit does
  onTrigger("damaged", async (victim, dmg, ctx = {}) => {
    if ((ctx.source !== "weapon") || !ctx.itemUuid || ctx.splash || !(dmg > 0)) return;
    const item = fromUuidSync(ctx.itemUuid);
    const attacker = ctx.attacker?.documentName === "Actor" ? ctx.attacker : null;
    if (!item || !attacker || (attacker === victim)) return;
    const tok = ctx.token ?? tokenOfActor(victim);
    const lines = [];
    if (hasProp(item, "incandescente")) { await applyEffect(victim, "queimadura", 1, { source: attacker, token: tok, quiet: true }); lines.push(F("GM.Forge.fx.incandescente", { name: esc(victim.name) })); }
    if (hasProp(item, "glacial")) { await applyEffect(victim, "geladura", 1, { source: attacker, token: tok, quiet: true }); lines.push(F("GM.Forge.fx.glacial", { name: esc(victim.name) })); }
    if (hasProp(item, "zefira")) {
      const key = game.combat?.started ? `${game.combat.id}.${game.combat.round}` : null;
      const aTok = tokenOfActor(attacker);
      if (tok && aTok && (!key || (item.getFlag(SYSTEM_ID, "zefira") !== key))) {
        if (key) await write(item, { [`flags.${SYSTEM_ID}.zefira`]: key });
        const n = await push(tok, aTok.object?.center ?? { x: aTok.x, y: aTok.y }, 1);
        if (n) lines.push(F("GM.Forge.fx.zefira", { name: esc(victim.name) }));
      }
    }
    if (lines.length) await report(lines, item.name);
  });
  // Hipnagogia: under half the Energia Vital for the first time in a combat, +3 Mana
  onTrigger("damaged", async (victim, dmg, ctx = {}) => {
    if (!dmg || !carriers(victim, "hipnagogia").length || ((ctx.energia ?? 1) * 2 >= victim.system.energia.max)) return;
    if (victim.getFlag(SYSTEM_ID, "hipnagogia") === combatKey()) return;
    await write(victim, { [`flags.${SYSTEM_ID}.hipnagogia`]: combatKey() });
    await gainMana(victim, 3);
    await report([F("GM.Forge.fx.hipnagogia", { name: esc(victim.name) })], "Hipnagogia");
  });
  // Maré Mágica: Mana spent → +1 Deslumbramento (on the client that wrote it)
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    const next = foundry.utils.getProperty(changes, "system.mana.value");
    if ((next !== undefined) && (next < (actor.system.mana?.value ?? 0))) options.gmManaSpent = true;
  });
  Hooks.on("updateActor", async (actor, changes, options, userId) => {
    if ((userId !== game.user.id) || !options.gmManaSpent || !carriers(actor, "mare magica").length) return;
    await applyEffect(actor, "deslumbre", 1, { source: actor, quiet: true });
  });

  // Radiante: dim light on the carrier while an invisible or hidden foe is within 6 squares (checked by the GM)
  const radiate = foundry.utils.debounce(async () => {
    if ((game.users.activeGM?.isSelf !== true) || !canvas?.scene) return;
    for (const tok of sceneTokens()) {
      const a = tok.actor;
      if (!a || !carriers(a, "radiante").length) continue;
      const near = sceneTokens().some(o => (o !== tok) && o.actor && (has(o.actor, "invisivel") || has(o.actor, "oculto")) && foes(o, tok) && (squares(tok, o) <= 6));
      const lit = !!a.getFlag(SYSTEM_ID, "radiante");
      if (near === lit) continue;
      await a.setFlag(SYSTEM_ID, "radiante", near);
      await setLight(a, near ? { bright: 0, dim: 2 * (canvas.scene.grid.distance ?? 1.5), color: "#ffe9a8", alpha: 0.35 } : null);
    }
  }, 300);
  for (const h of ["createActiveEffect", "deleteActiveEffect", "updateActiveEffect", "updateToken", "updateCombat"]) Hooks.on(h, radiate);
}
