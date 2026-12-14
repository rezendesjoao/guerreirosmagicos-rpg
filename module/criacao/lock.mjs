/**
 * The lock of the sheet: a player's character only changes by the rules. The GM is free (with the sheet's edit switch).
 * - Attributes: up only with points left (pointState), never past the maximum; down only by the − button
 *   (refundPoint: the point goes back to its pool, written in the history). Typing a lower number is still refused.
 * - Maestria ranks, experience, pool bonuses, legacy, destinies, size and the rest of what is set at creation: never by
 *   hand; the buttons that grow the character pass `gmRule: true`.
 * - Techniques, heritage, type, legacy and fruits: only from the wizard, the technique picker or the GM; their names and
 *   texts stay as the compendium has them.
 * - Spells: only from the wizard, the picker, a grimoire or the GM; a picked one is not given back.
 */
import { MAGICAL, PHYSICAL, SYSTEM_ID } from "../config.mjs";
import { denyValue, isBlank, isRuled, pointState, poolFor } from "./rules.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);

/** What a player cannot type on a sheet (paths under system). */
const LOCKED = ["maestria", "exp", "pontosExtra", "pontosGastos", "energia.bonus", "mana.bonus", "details.tamanho", "details.legado", "details.casa", "details.tipo", "deslocamento.base", "destinos", "capital.max", "areia.max"];
/** Items only the rules give or take. */
const RULED_ITEMS = ["tecnica", "heranca", "linhagem", "legado", "fruto"];
/** What creation sets and a player may no longer change by hand on these items. */
const FIXED = ["name", "system", "img", "type"];

let lastWarn = 0;
const warn = text => {
  if ((Date.now() - lastWarn) < 400) return;
  lastWarn = Date.now();
  ui.notifications.warn(text);
};

const free = options => game.user.isGM || options?.gmRule;

export function registerLock() {
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    if (free(options) || !isRuled(actor) || !changes.system) return;
    const sys = changes.system;
    // Attributes
    const now = { fisicos: { ...actor._source.system.fisicos }, magicos: { ...actor._source.system.magicos } };
    const extra = actor._source.system.pontosExtra;
    for (const group of ["fisicos", "magicos"]) {
      for (const key of Object.keys(sys[group] ?? {})) {
        if (!(key in PHYSICAL) && !(key in MAGICAL)) continue;
        const value = Number(sys[group][key]);
        if (value === now[group][key]) continue;
        warn(L(`GM.Lock.${isBlank(actor) ? "blank" : ((value < now[group][key]) ? "down" : (denyValue(now, extra, key, value, actor._source.system.pontosGastos, actor.getFlag(SYSTEM_ID, "criacaoBase")) ?? "button"))}`));
        delete sys[group][key];
      }
      if (sys[group] && foundry.utils.isEmpty(sys[group])) delete sys[group];
    }
    const open = game.settings.get(SYSTEM_ID, "jogadoresExp") && ("livre" in (sys.exp ?? {}));
    const typed = open ? sys.exp.livre : null;
    for (const path of LOCKED) {
      if (!foundry.utils.hasProperty(sys, path)) continue;
      const before = foundry.utils.getProperty(actor._source.system, path);
      const value = foundry.utils.getProperty(sys, path);
      const same = foundry.utils.isEmpty(foundry.utils.diffObject({ v: before }, { v: value }));
      const keys = path.split(".");
      const last = keys.pop();
      const parent = keys.length ? foundry.utils.getProperty(sys, keys.join(".")) : sys;
      if (parent) delete parent[last];
      if (!same && !((path === "exp") && open)) warn(F("GM.Lock.field", { field: L(`GM.Lock.name.${path.replace(/\./g, "_")}`) }));
    }
    if (open) sys.exp = { livre: Math.max(0, Number(typed) || 0) };
  });

  Hooks.on("preCreateItem", (item, data, options) => {
    const actor = item.parent;
    if (!(actor instanceof Actor) || free(options) || !isRuled(actor) || ![...RULED_ITEMS, "magia"].includes(item.type)) return;
    if (item.getFlag(SYSTEM_ID, "usoUnico")) return;
    warn(F("GM.Lock.item", { type: L(`TYPES.Item.${item.type}`) }));
    return false;
  });
  Hooks.on("preDeleteItem", (item, options) => {
    const actor = item.parent;
    if (!(actor instanceof Actor) || free(options) || !isRuled(actor)) return;
    if (!RULED_ITEMS.includes(item.type) && !item.getFlag(SYSTEM_ID, "escolhida")) return;
    if (item.getFlag(SYSTEM_ID, "usoUnico")) return;
    warn(F("GM.Lock.item", { type: L(`TYPES.Item.${item.type}`) }));
    return false;
  });
  Hooks.on("preUpdateItem", (item, changes, options) => {
    const actor = item.parent;
    if (!(actor instanceof Actor) || free(options) || !isRuled(actor) || !RULED_ITEMS.includes(item.type)) return;
    let blocked = false;
    for (const key of FIXED) {
      if (!(key in changes)) continue;
      delete changes[key];
      blocked = true;
    }
    if (blocked) warn(F("GM.Lock.item", { type: L(`TYPES.Item.${item.type}`) }));
  });
}

const busy = new Set();
/** One spending at a time per character: a second click waits for nothing, it is dropped. */
export async function once(actor, fn) {
  if (busy.has(actor.uuid)) return null;
  busy.add(actor.uuid);
  try { return await fn(); } finally { busy.delete(actor.uuid); }
}

/** Raise an attribute by one of the points left (asked first). */
export const spendPoint = (actor, key) => once(actor, () => spend(actor, key));
async function spend(actor, key) {
  const group = (key in PHYSICAL) ? "fisicos" : "magicos";
  const values = { fisicos: actor._source.system.fisicos, magicos: actor._source.system.magicos };
  const value = values[group][key] + 1;
  const why = isBlank(actor) ? "blank" : denyValue(values, actor._source.system.pontosExtra, key, value, actor._source.system.pontosGastos, actor.getFlag(SYSTEM_ID, "criacaoBase"));
  if (why) return warn(L(`GM.Lock.${why}`));
  const pick = () => poolFor(pointState(actor._source.system.fisicos, actor._source.system.magicos, actor._source.system.pontosExtra, actor._source.system.pontosGastos, actor.getFlag(SYSTEM_ID, "criacaoBase")), group);
  const from = pick()?.pool;
  const label = L(PHYSICAL[key] ?? MAGICAL[key]);
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: label }, classes: ["guerreirosmagicos", "gm-dialog"],
    content: `<p>${F("GM.Points.confirm", { attr: label, from: values[group][key], to: value, pool: L(`GM.Points.pool.${from}`) })}</p>`, rejectClose: false
  });
  // Read again: a second click may have spent it meanwhile
  const pool = pick();
  if (!ok || !pool || (actor._source.system[group][key] !== value - 1)) return null;
  const spent = pool.gasto ? { [`system.pontosGastos.${pool.gasto}`]: actor._source.system.pontosGastos[pool.gasto] + 1 } : {};
  await log(actor, F("GM.Log.point", { attr: label, from: values[group][key], to: value, pool: L(`GM.Points.pool.${from}`) }), { [`system.${group}.${key}`]: value, ...spent }, {}, "atributo");
  return value;
}

/** Write a change together with its line in the history of the sheet (the last 60 are kept). */
export function log(actor, text, changes = {}, options = {}, kind = null) {
  const line = { t: Date.now(), text, user: game.user.name, ...(kind ? { k: kind } : {}) };
  const lines = [...(actor.getFlag(SYSTEM_ID, "historico") ?? []), line].slice(-300);
  return actor.update({ ...changes, [`flags.${SYSTEM_ID}.historico`]: lines }, { gmRule: true, gmXp: true, ...options });
}

/**
 * An item used, made, given or received goes to the history too (user's request, 2026-12-10: the GM reads it in the
 * history window). Only characters keep it; a write on someone else's sheet is skipped (the GM's side logs that one).
 */
export function logItem(actor, text) {
  if (!actor || (actor.type !== "character") || !actor.isOwner) return null;
  return log(actor, text, {}, {}, "item").catch(() => null);
}

/**
 * Lower an attribute by one (asked first): the point goes back to where it came from, the last one spent first — the
 * free point of a fruit, then the group's fruit, then creation (whose points are counted from the attributes). The
 * line goes to the history of the sheet.
 */
export const refundPoint = (actor, key) => once(actor, () => refund(actor, key));
async function refund(actor, key) {
  const group = (key in PHYSICAL) ? "fisicos" : "magicos";
  const src = actor._source.system;
  const from = src[group][key];
  if (from <= 0) return warn(L("GM.Lock.low"));
  const g = src.pontosGastos ?? {};
  const counter = (group === "fisicos") ? ["livresFisicos", "fisicos"] : ["livresMentais", "mentais"];
  const back = counter.find(c => (g[c] ?? 0) > 0) ?? null;
  const pool = back ? ((back.startsWith("livres")) ? "livres" : ((group === "fisicos") ? "fisicos" : "mentais")) : null;
  const label = L(PHYSICAL[key] ?? MAGICAL[key]);
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: label }, classes: ["guerreirosmagicos", "gm-dialog"],
    content: `<p>${F("GM.Points.lowerConfirm", { attr: label, from, to: from - 1 })}</p>`, rejectClose: false
  });
  // Read again: a second click may have lowered it meanwhile
  if (!ok || (actor._source.system[group][key] !== from)) return null;
  const spent = back ? { [`system.pontosGastos.${back}`]: g[back] - 1 } : {};
  await log(actor, F("GM.Log.pointBack", { attr: label, from, to: from - 1, pool: pool ? L(`GM.Points.pool.${pool}`) : L("GM.Points.creation") }), { [`system.${group}.${key}`]: from - 1, ...spent }, {}, "atributo");
  return from - 1;
}
