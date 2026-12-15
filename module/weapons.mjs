/**
 * The weapons (compendium Armas, src/data/armas.json): the rank of Maestria they ask for and their properties, every one
 * of them working by itself.
 * - Rank: a weapon belongs to a Maestria discipline (`system.disciplina`) and has a rank (F…S); attacking with a weapon
 *   above the character's grade in that discipline is allowed but the card says so. A hybrid weapon ("Impacto /
 *   Lâmina") asks how the blow is struck: the choice (flag `modo`) is what `catOf` gives to the techniques.
 * - Properties: read from `system.propriedades` (`propsOf`); they hang on the triggers of the pipelines: weaponGate (before
 *   an attack: broken, unloaded, thrown, the hybrid's mode, the performances), attackMods / ATTACK_TARGET_MODS,
 *   attackResolved, attackReactions (buttons: Ágil, Embainhar, Desarmar), damageFormula (the damage roll), ignoreRD,
 *   damaged (what a hit does: Afiada, Ancoradora, Ampla, Sísmica, Trespasse…), maintenance (Defensora, Inquieta,
 *   Iaijutsu, reload, the thrown weapons come back), maneuverCost (Acelerada, Retaliadora), resistBonus (Opressora),
 *   combatStart (the blades go back to the sheath).
 * - State of a weapon in its flags: `quebrada`, `descarregada`, `arremessada`, `sacada` (Bushido: out of the sheath),
 *   `saque` (the next damage is the draw's); of a character, `flags.armaUso` (Clandestina and Afobada, per combat) and
 *   `flags.semVoo` (Anti-Aéreo).
 * - Performances: a Performática weapon plays its innate songs and the scores ("Partitura: …" objects) the character
 *   carries and has the grade of Performática to read; the effect lands on every ally / foe within 2 squares.
 */
import { GRADES, RANK_PENALTY, SYSTEM_ID } from "./config.mjs";
import { effectStacks } from "./data.mjs";
import {
  ATTACK_TARGET_MODS, CHAT_ACTIONS, EFFECTS, applyDamage, applyEffect, applyHealing, applyBarrier, beginAction, gainMana, gmOp, onTrigger,
  filter, fire, push, registerGMOp, report, resist, setStacks, write
} from "./effects.mjs";
import { adjacent, allies, foes, squares } from "./grid.mjs";
import { spendTurnAction } from "./combat.mjs";
import { actorOfToken, attributeValue, reachOf, resolveFormula, rollAttack, tokenOfActor } from "./rolls.mjs";
import { cellOf, cellFree, choose, dirTo, kind, lineCells, pathCells, payResources, pickCell, pickFrom, sceneTokens, squaresToCell, tokensOn, askNumber } from "./spell-engine.mjs";
import { catOf, knows, walkOf } from "./masteries.mjs";
import WEAPON_DATA from "./armas-data.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const W = (key, data) => (data ? F(`GM.Arms.${key}`, data) : L(`GM.Arms.${key}`));
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));
const who = actor => `<strong>${escape(actor?.name ?? "—")}</strong>`;
const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const has = (actor, id) => effectStacks(actor)[id] ?? 0;
const combatKey = () => (game.combat?.started ? game.combat.id : "free");
const isWeapon = item => item?.type === "arma";

/** The Maestria disciplines, key → name, and a weapon type word → its discipline. */
const DISC = { laminas: "Lâminas", hastes: "Hastes", impacto: "Impacto", vetorial: "Vetorial", escudos: "Escudos", performatica: "Performática" };
const TYPE_DISC = { lamina: "laminas", haste: "hastes", impacto: "impacto", contundente: "impacto", vetorial: "vetorial", escudo: "escudos", performatica: "performatica" };

/** The songs and dances (name → data) of armas-data.mjs. */
export const SONGS = Object.fromEntries(WEAPON_DATA.songs.map(s => [plain(s.name), s]));

/** The properties of a weapon, plain ("agil", "duas maos", "canto da pedra", "defesa +1", the songs…). */
export const propsOf = item => new Set(String(item?.system?.propriedades ?? "").split(/,|\s+e\s+/).map(plain).filter(Boolean));
export const hasProp = (item, key) => isWeapon(item) && (propsOf(item).has(key) || ((key === "acrobatica") && !!CONFIG.GM?.acrobatic?.(item)));
/** The rules text of each property (plain name → text), from armas-data.mjs. */
const PROPERTY_TEXT = Object.fromEntries(Object.entries(WEAPON_DATA.properties ?? {}).map(([k, v]) => [plain(k), v]));
/** The properties of a weapon as written, each with its rules text (the sheet shows the text only on hover). */
export function propertyChips(item) {
  return String(item?.system?.propriedades ?? "").split(/,|\s+e\s+/).map(s => s.trim()).filter(Boolean).map(name => {
    const key = plain(name);
    const base = key.replace(/\s*[+\-−]?\d+.*$/, "").trim();
    const song = SONGS[key];
    return { name, tip: PROPERTY_TEXT[key] ?? PROPERTY_TEXT[base] ?? (song ? `${song.subtitulo ? `${song.subtitulo}. ` : ""}${song.efeito ?? ""}` : "") };
  });
}
const weapons = actor => (actor?.items ?? []).filter(isWeapon);
const carries = (actor, key) => weapons(actor).some(w => hasProp(w, key));

/** The disciplines a weapon can be used as (its type words, then its own discipline). */
export function disciplinesOf(item) {
  const out = String(item?.system?.tipo ?? "").split("/").map(t => TYPE_DISC[plain(t).replace(/s$/, "")]).filter(Boolean);
  if (item?.system?.disciplina && !out.includes(item.system.disciplina)) out.unshift(item.system.disciplina);
  return [...new Set(out)];
}

/** The weapon's state (flags on the item). */
const stateOf = (item, key) => item?.getFlag?.(SYSTEM_ID, key) ?? null;
const setState = (item, changes) => write(item, Object.fromEntries(Object.entries(changes).map(([k, v]) => [(v === null) ? `flags.${SYSTEM_ID}.-=${k}` : `flags.${SYSTEM_ID}.${k}`, v])));

/** What a character did with a weapon in this combat (Clandestina, Afobada). */
function usageOf(actor, item) {
  const u = actor?.getFlag?.(SYSTEM_ID, "armaUso")?.[item.id];
  return (u && (u.combat === combatKey())) ? u : { combat: combatKey(), clandestina: false, alvos: [] };
}
const setUsage = (actor, item, u) => write(actor, { [`flags.${SYSTEM_ID}.armaUso.${item.id}`]: u });

/** Does the actor have the grade of Maestria the weapon (or score) asks for? */
export function gradeOk(actor, disc, rank) {
  const grade = actor?.system?.maestria?.[disc];
  if (!grade || !rank || !GRADES.includes(rank)) return true;
  return GRADES.indexOf(grade) >= GRADES.indexOf(rank);
}

/** The Defesa the weapons carried give (Defesa +1 of the shields: once). */
export function weaponMods(actor) {
  return carries(actor, "defesa +1") ? { defesa: 1 } : {};
}

/** The category a weapon counts as next to the one in the other hand (Companheira takes its partner's). */
const handOf = (item, pair) => (hasProp(item, "companheira") && pair ? pair.system.categoria : item.system.categoria);
/** Can it be held in one hand (not Pesada, not Duas Mãos, not a Versátil held in two)? */
export const oneHanded = item => isWeapon(item) && (item.system.categoria !== "pesada") && !hasProp(item, "duas maos") && !hasProp(item, "duas-maos") && !item.system.duasMaos;

/** A creature with blood (not a construct, an undead, a plant, an elemental or a spirit). */
const bleeds = actor => !/construto|mimico|morto|planta|elemental|espirito|golem/.test(plain(actor?.system?.details?.tipo));
const kindIs = (actor, re) => re.test(plain(actor?.system?.details?.tipo));
/** Damage dice one category up / down ("1d8" → "1d10"; d12 → d20). */
const STEPS = [2, 4, 6, 8, 10, 12, 20];
function dieStep(formula, n) {
  return String(formula).replace(/(\d*)d(\d+)/i, (m, k, f) => {
    const i = STEPS.indexOf(Number(f));
    const to = STEPS[Math.max(0, Math.min(STEPS.length - 1, (i < 0 ? 3 : i) + n))];
    return `${k}d${to}`;
  });
}
const hostile = foes;
const owners = actor => game.users.filter(u => actor?.testUserPermission?.(u, "OWNER")).map(u => u.id);
/** A whispered card to the owners of an actor (and the GM). */
const whisper = (actor, html, flags = {}) => ChatMessage.create({
  speaker: ChatMessage.getSpeaker({ actor }), whisper: [...new Set([...owners(actor), ...game.users.filter(u => u.isGM).map(u => u.id)])],
  content: `<div class="gm-card gm-card--auto">${html}</div>`, flags: { [SYSTEM_ID]: { kind: "weapon", actorUuid: actor.uuid, ...flags } }
});
const card = (actor, title, lines, buttons = "", flags = {}) => ChatMessage.create({
  speaker: ChatMessage.getSpeaker({ actor }),
  content: `<div class="gm-card gm-card--auto"><header><div><small>${W("label")}</small><h3>${title}</h3></div></header>${lines.length ? `<ul class="gm-auto">${lines.map(l => `<li>${l}</li>`).join("")}</ul>` : ""}${buttons ? `<div class="gm-card__buttons">${buttons}</div>` : ""}</div>`,
  flags: { [SYSTEM_ID]: { kind: "weapon", actorUuid: actor?.uuid, ...flags } }
});
const button = (op, label, icon, data = {}) => `<button type="button" data-gm-action="weaponAct" data-op="${op}" ${Object.entries(data).map(([k, v]) => `data-${k}="${escape(v)}"`).join(" ")}><i class="fa-solid ${icon}"></i> ${label}</button>`;

/* -------------------------------------------- */
/*  Before the attack                           */
/* -------------------------------------------- */

/** Quebrável: repair with 1 metal of the ones the weapon is made of (an object named after it). */
async function repair(actor, item) {
  const metals = Object.entries(item.system.materiais ?? {}).filter(([, n]) => n > 0).map(([k]) => CONFIG.GM.MATERIALS[k]);
  const stock = actor.items.filter(i => (i.type === "objeto") && metals.some(m => plain(i.name).includes(plain(m))) && ((i.system.quantidade ?? 0) > 0));
  if (!stock.length) return ui.notifications.warn(W("noMetal", { metals: metals.join(", ") || "—" }));
  const id = (stock.length === 1) ? stock[0].id : await pickFrom(W("repair"), W("metal"), stock.map(i => ({ value: i.id, label: `${i.name} (${i.system.quantidade})` })));
  const metal = actor.items.get(id);
  if (!metal) return null;
  await metal.update({ "system.quantidade": metal.system.quantidade - 1 });
  await setState(item, { quebrada: null });
  return card(actor, escape(item.name), [W("repaired", { name: who(actor), weapon: escape(item.name), metal: escape(metal.name) })]);
}

/** A hybrid weapon: how is this blow struck? (the last choice first) */
async function askMode(item) {
  const list = disciplinesOf(item);
  if (list.length < 2) return true;
  const last = stateOf(item, "modo");
  const ordered = last && list.includes(last) ? [last, ...list.filter(d => d !== last)] : list;
  const mode = await choose(W("modeTitle", { name: item.name }), ordered.map(d => ({ value: d, label: DISC[d] })), W("modeHint"));
  if (!mode) return false;
  if (mode !== last) await item.setFlag(SYSTEM_ID, "modo", mode);
  return true;
}

/* -------------------------------------------- */
/*  Performances                                */
/* -------------------------------------------- */

/** What a Performática weapon can perform for this character: its innate songs and the scores it can read. */
export function repertoireOf(actor, item) {
  const innate = [...propsOf(item)].map(p => SONGS[p]).filter(Boolean).map(s => ({ song: s, innate: true }));
  const scores = (actor?.items ?? []).filter(i => (i.type === "objeto") && /^partitura\s*:/i.test(i.name))
    .map(i => SONGS[plain(i.name.replace(/^partitura\s*:\s*/i, ""))]).filter(Boolean)
    .map(s => ({ song: s, innate: false, readable: gradeOk(actor, "performatica", s.partitura) }));
  const out = [];
  for (const e of [...innate, ...scores]) if (!out.some(o => o.song.name === e.song.name)) out.push(e);
  return out;
}

const PERFORM_COST = 5;

/** Perform a song or dance: its stacks on every ally / foe within its reach, or the sound orb of Acorde Perfeito. */
export async function perform(actor, item) {
  const list = repertoireOf(actor, item);
  if (!list.length) return ui.notifications.warn(W("noSongs", { name: item.name }));
  const unread = list.filter(e => e.readable === false);
  const ok = list.filter(e => e.readable !== false);
  if (!ok.length) return ui.notifications.warn(W("cannotRead", { rank: unread.map(e => e.song.partitura).join("/") }));
  const name = (ok.length === 1) ? ok[0].song.name : await pickFrom(W("performTitle", { name: item.name }), W("performWhat"),
    ok.map(e => ({ value: e.song.name, label: `${e.song.name} — ${e.song.efeito}` })));
  const song = name ? SONGS[plain(name)] : null;
  if (!song) return null;
  if (!(await beginAction(actor, "perform", { reach: song.raio, damaging: !!song.dano, item }))) return null;
  // Every performance costs 5 resources (Mana or PEVs)
  if (!(await payResources(actor, PERFORM_COST, song.name))) return null;
  const me = tokenOfActor(actor);
  const lines = [];
  if (song.dano) {
    // Acorde Perfeito: an orb that hits the first one on the way to the aimed token
    const aim = [...game.user.targets][0]?.document;
    if (!aim || !me) return ui.notifications.warn(W("needTarget"));
    const reach = Math.max(...String(song.alcance || "4").match(/\d+/g).map(Number));
    if (squares(me, aim) > reach) return ui.notifications.warn(W("outOfReach", { n: reach }));
    const path = pathCells(cellOf(me), cellOf(aim)).slice(1);
    let hit = aim;
    for (const cell of path) {
      const t = tokensOn([cell], t => (t !== me) && !!actorOfToken(t))[0];
      if (t) {
        hit = t;
        break;
      }
    }
    const roll = await new Roll(`${resolveFormula(actor, song.dano)}`).evaluate();
    await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `<span class="gm-flavor">${escape(song.name)} — ${L("GM.Weapon.dano")}</span>` });
    const r = await applyDamage(actorOfToken(hit), roll.total, { type: "magico", source: "ability", attacker: actor, token: hit, quiet: true });
    lines.push(W("orbHit", { name: escape(hit.name), n: r.damage ?? roll.total }));
  } else {
    const friends = song.alvo === "aliados";
    const reached = me ? sceneTokens().filter(t => actorOfToken(t) && (squares(me, t) <= song.raio) && (friends ? (t === me || allies(t, me)) : hostile(t, me))) : [];
    if (!reached.length) lines.push(W("nobody"));
    for (const t of reached) {
      const target = actorOfToken(t);
      for (const e of song.efeitos) await applyEffect(target, e.id, e.n, { source: actor, sourceToken: me, token: t, quiet: true, ...(friends ? {} : { resist: "mente", dc: 10 + attributeValue(actor, "precisao") }) });
      lines.push(`${escape(t.name)}: ${song.efeitos.map(e => `${EFFECTS[e.id]?.name ?? e.id} ×${e.n}`).join(", ")}`);
    }
  }
  return card(actor, `${escape(song.name)} <small>(${escape(item.name)})</small>`, [`<em>${escape(song.subtitulo)}</em>`, ...lines]);
}

/* -------------------------------------------- */
/*  Splash: Ampla, Sísmica, Trespasse            */
/* -------------------------------------------- */

async function splash(victim, ctx, item, attacker) {
  const vTok = ctx.token ?? tokenOfActor(victim);
  const aTok = tokenOfActor(attacker);
  if (!vTok || !aTok) return;
  const lines = [];
  const others = sceneTokens().filter(t => (t !== vTok) && (t !== aTok) && actorOfToken(t) && hostile(t, aTok));
  const hurt = async (t, amount, why) => {
    const r = await applyDamage(actorOfToken(t), amount, { ...ctx, token: t, splash: true, bonus: 0, quiet: true });
    lines.push(W("splash", { why, name: escape(t.name), n: r.damage ?? amount }));
  };
  if (hasProp(item, "ampla")) {
    for (const t of others.filter(t => adjacent(t, vTok))) await hurt(t, Math.floor(ctx.raw / 2), "Ampla");
  }
  if (hasProp(item, "sismica") && !has(victim, "voador")) {
    const formula = resolveFormula(attacker, dieStep(String(item.system.dano).split(" / ")[0].replace(/\([^)]*\)/g, ""), -2));
    for (const t of others.filter(t => adjacent(t, vTok))) {
      const a = actorOfToken(t);
      if (has(a, "voador") || knows(a, "movimentacao.acrobacia") || weapons(a).some(w => hasProp(w, "acrobatica"))) continue;
      const roll = await new Roll(formula).evaluate();
      await hurt(t, roll.total, "Sísmica");
    }
  }
  if (hasProp(item, "trespasse")) {
    const behind = lineCells(cellOf(vTok), dirTo(aTok, vTok), 2);
    for (const t of others.filter(t => tokensOn(behind).includes(t))) await hurt(t, ctx.raw, "Trespasse");
  }
  if (lines.length) await report(lines, W("label"));
}

/* -------------------------------------------- */
/*  Registering                                 */
/* -------------------------------------------- */

/* -------------------------------------------- */
/*  Weapons in hand                             */
/* -------------------------------------------- */

/** A weapon that is held (not the unarmed attack nor a natural weapon). */
const holdable = item => isWeapon(item) && !item.getFlag(SYSTEM_ID, "desarmado") && !item.getFlag(SYSTEM_ID, "natural");
/** The weapons in the character's hands (flag `emMaos`: ids, at most two hands' worth). */
export const handsOf = actor => (actor?.getFlag(SYSTEM_ID, "emMaos") ?? []).filter(id => holdable(actor.items.get(id)));
/** The weapons a new one leaves in hand: a two-handed one alone; a one-handed one with the last one-handed one. */
function handsWith(actor, item) {
  if (!oneHanded(item)) return [item.id];
  const keep = handsOf(actor).filter(id => oneHanded(actor.items.get(id))).slice(-1);
  return [...keep, item.id];
}
/**
 * Swap weapons (user's request, 2026-12-08): told in the chat and paid with the Ação de Movimento in one's turn of a
 * combat. Returns false when the swap was given up. `first`: the first weapon taken up costs nothing.
 */
export async function drawWeapon(actor, item, { first = false } = {}) {
  if (!actor || !holdable(item)) return true;
  const before = handsOf(actor);
  if (before.includes(item.id)) return true;
  // Saque Rápido (Lâminas): drawing or swapping to a blade costs no action (CONFIG.GM.freeDraw, masteries.mjs)
  const free = first || !!CONFIG.GM?.freeDraw?.(actor, item);
  if (!free && !(await filter("spendAction", true, actor, "swap", { acao: "movimento", item }))) return false;
  const after = handsWith(actor, item);
  await write(actor, { [`flags.${SYSTEM_ID}.emMaos`]: after });
  await fire("weaponDrawn", actor, item, { first, free });
  const away = before.filter(id => !after.includes(id)).map(id => actor.items.get(id)?.name).filter(Boolean);
  if (first) return true;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="gm-card gm-card--auto"><header><img src="${foundry.utils.escapeHTML(item.img)}" alt=""><div><small>${W("swapLabel")}</small><h3>${foundry.utils.escapeHTML(actor.name)}</h3></div></header><p>${W(away.length ? "swapped" : "drawn", { name: foundry.utils.escapeHTML(actor.name), weapon: foundry.utils.escapeHTML(item.name), away: foundry.utils.escapeHTML(away.join(", ")) })}</p></div>`
  });
  return true;
}

export function registerWeapons() {
  CONFIG.GM.weaponMods = weaponMods;

  // Attacking with a weapon that is not in hand swaps to it first (the very first one is free)
  onTrigger("weaponGate", async (ok, actor, item, opts = {}) => {
    if (!ok || !holdable(item) || opts.second || stateOf(item, "quebrada") || stateOf(item, "arremessada") || stateOf(item, "descarregada")) return ok;
    return drawWeapon(actor, item, { first: !handsOf(actor).length });
  });

  /* ---------- Before an attack ---------- */
  onTrigger("weaponGate", async (ok, actor, item, opts = {}) => {
    if (!ok) return false;
    if (stateOf(item, "quebrada")) {
      const go = await choose(W("broken", { name: item.name }), [{ value: "repair", label: W("repair") }, { value: "no", label: L("Cancel") }]);
      if (go === "repair") await repair(actor, item);
      return false;
    }
    if (stateOf(item, "arremessada")) {
      ui.notifications.warn(W("thrownAway", { name: item.name }));
      return false;
    }
    if (stateOf(item, "descarregada")) {
      const go = await choose(W("unloaded", { name: item.name }), [{ value: "reload", label: W("reload") }, { value: "no", label: L("Cancel") }], W("reloadHint"));
      if (go === "reload") {
        await setState(item, { descarregada: null });
        await card(actor, escape(item.name), [W("reloaded", { name: who(actor), weapon: escape(item.name) })]);
      }
      return false;
    }
    if (!opts.free && !opts.agil && !(await askMode(item))) return false;
    // A Performática weapon (or a fan used as one) performs instead of striking
    const perf = disciplinesOf(item).includes("performatica");
    if (perf && (!item.system.dano || (catOf(item) === "performatica"))) {
      await perform(actor, item);
      return false;
    }
    return true;
  });

  /* ---------- The attack ---------- */
  onTrigger("attackMods", async (mods, actor, item, opts = {}) => {
    if (!isWeapon(item)) return mods;
    const disc = catOf(item);
    if (disc && DISC[disc] && !gradeOk(actor, disc, item.system.ranque)) {
      // −2 to hit and damage for each rank the weapon is above the Maestria
      const n = RANK_PENALTY * (GRADES.indexOf(item.system.ranque) - GRADES.indexOf(actor.system.maestria?.[disc] ?? "F"));
      mods.hit -= n;
      mods.dmg -= n;
      mods.notes.push(W("aboveGrade", { rank: item.system.ranque, disc: DISC[disc], grade: actor.system.maestria?.[disc] ?? "F", n }));
    }
    // Two weapons in the Ataque Padrão: Média with Leve, the Média at −2; two Médias, both at −2 (Companheira takes its partner's category)
    const pair = opts.pair ? actor.items.get(opts.pair) : null;
    if (pair && (handOf(item, pair) === "media")) {
      mods.hit -= 2;
      mods.notes.push(W("twoWeapons"));
    }
    if (hasProp(item, "predadora")) {
      const prey = (opts.targets ?? [...game.user.targets].map(t => t.document)).map(actorOfToken).filter(Boolean);
      if (prey.length && prey.every(t => t.system.energia.value < actor.system.energia.value)) {
        mods.hit += 1;
        mods.dmg += 1;
        mods.notes.push("Predadora +1");
      }
    }
    if (hasProp(item, "clandestina") && !usageOf(actor, item).clandestina) {
      mods.autoHit = true;
      mods.notes.push(W("clandestine"));
    }
    const tok = tokenOfActor(actor);
    if (hasProp(item, "posturada") && tok && !walkOf(tok).n) {
      mods.hit += 2;
      mods.dmg += 2;
      mods.notes.push(W("posture"));
    }
    if (hasProp(item, "grande")) mods.hitDice += 1;
    // Anti-Lâmina / Anti-Haste / Anti-Vetorial: every target carries one against this discipline → −1 die
    const anti = { laminas: "anti-lamina", hastes: "anti-haste", vetorial: "anti-vetorial" }[disc];
    const targets = (opts.targets ?? [...game.user.targets].map(t => t.document)).map(actorOfToken).filter(Boolean);
    if (anti && targets.length && targets.every(t => carries(t, anti))) {
      mods.hitDice -= 1;
      mods.notes.push(W("anti", { disc: DISC[disc] }));
    }
    if (stateOf(item, "sacada") !== true && hasProp(item, "bushido")) mods.notes.push(W("draw"));
    return mods;
  });

  ATTACK_TARGET_MODS.push((attacker, target, aTok, tTok, item, out) => {
    if (!isWeapon(item)) return;
    if (hasProp(item, "afobada") && usageOf(attacker, item).alvos.includes(target.uuid)) {
      out.hit += 1;
      out.notes.push("Afobada +1");
    }
    if (hasProp(item, "intrujona")) {
      const t = effectStacks(target);
      const flank = t.flanqueado || (aTok && tTok && sceneTokens().some(b => (b !== aTok) && (b !== tTok) && actorOfToken(b) && allies(b, aTok) && adjacent(b, tTok) && adjacent(aTok, tTok)));
      const base = 10 + Math.floor((attributeValue(target, "agilidade") + attributeValue(target, "percepcao")) / 2);
      const lowered = (target.system.derivados?.defesa ?? base) < base;
      if (flank || lowered) {
        const p = attributeValue(attacker, "precisao");
        out.dmg += p;
        out.notes.push(`Intrujona +${p}`);
      }
    }
  });

  onTrigger("attackResolved", async (actor, item, results, info, auto) => {
    if (!isWeapon(item)) return;
    const hits = results.filter(r => r.hit && r.actor);
    const u = usageOf(actor, item);
    let changed = false;
    if (hasProp(item, "clandestina") && !u.clandestina) {
      u.clandestina = true;
      changed = true;
    }
    if (hasProp(item, "afobada")) {
      u.alvos = [...new Set([...u.alvos, ...results.filter(r => r.uuid).map(r => r.uuid)])];
      changed = true;
    }
    if (changed) await setUsage(actor, item, u);
    if (hasProp(item, "bushido") && (stateOf(item, "sacada") !== true)) await setState(item, { sacada: true, saque: true });
    if (hasProp(item, "recarregavel")) {
      await setState(item, { descarregada: true });
      auto.push(W("nowUnloaded", { weapon: escape(item.name) }));
    }
    const me = tokenOfActor(actor);
    // Arremessável: a target beyond the weapon's own reach was hit by throwing it (it comes back at the maintenance)
    if (me && hasProp(item, "arremessavel")) {
      const base = Math.max(1, ...(String(item.system.alcance ?? "").match(/\d+/g) ?? ["1"]).map(Number));
      const far = results.some(r => r.uuid && tokenOfActor(fromUuidSync(r.uuid)) && (squares(me, tokenOfActor(fromUuidSync(r.uuid))) > base));
      if (far) {
        await setState(item, { arremessada: true });
        auto.push(W("thrown", { weapon: escape(item.name) }));
      }
    }
    // Inteligível: the next spell gets 3 Deslumbre; Ecoante: the stored element lands with the blow; Munição Mágica: so does the spell
    if (hasProp(item, "inteligivel") && !has(actor, "deslumbre")) {
      await applyEffect(actor, "deslumbre", 3, { source: actor, quiet: true });
      auto.push(W("intelligible", { name: who(actor) }));
    }
    const eco = stateOf(item, "eco");
    if (eco && hits.length && (!game.combat?.started || (game.combat.round <= eco.until))) {
      for (const r of hits) await applyEffect(r.actor, eco.id, eco.n, { source: actor, quiet: true });
      auto.push(W("echo", { effect: `${EFFECTS[eco.id].name} ×${eco.n}` }));
      await setState(item, { eco: null });
    }
    const shot = stateOf(item, "municao");
    if (shot && results.length) {
      for (const r of hits) for (const e of shot.efeitos) await applyEffect(r.actor, e.id, e.n, { source: actor, quiet: true, via: "spell", resist: allies(me, tokenOfActor(r.actor)) ? null : (e.resist || null), dc: shot.total, spellLevel: shot.nivel });
      auto.push(W("magicShot", { spell: escape(shot.nome) }));
      await setState(item, { municao: null });
    }
    for (const r of hits) {
      if (hasProp(item, "lacerante")) await applyEffect(r.actor, "fragil", 2, { source: actor, quiet: true });
    }
    if (hits.length && hasProp(item, "lacerante")) auto.push(W("lacerate", { names: hits.map(r => escape(r.name)).join(", ") }));
    // Acrobática: over the first target hit of the same size or smaller, to the cell behind it
    if (me && hasProp(item, "acrobatica")) {
      const sizes = Object.keys(CONFIG.GM.SIZES ?? {});
      const mine = sizes.indexOf(actor.system.details?.tamanho ?? "medio");
      const r = hits.find(h => sizes.indexOf(h.actor.system.details?.tamanho ?? "medio") <= mine);
      const tTok = r && tokenOfActor(r.actor);
      if (tTok) {
        const d = dirTo(me, tTok);
        const at = cellOf(tTok);
        const cell = { c: at.c + (d.dx * tTok.width), r: at.r + (d.dy * tTok.height) };
        if (cellFree(cell)) {
          await write(me, { x: cell.c * canvas.grid.size, y: cell.r * canvas.grid.size }, { gmForced: true });
          auto.push(W("acrobatic", { name: who(actor), target: escape(r.name) }));
        }
      }
    }
    // Concentração: a foe beside the user may strike back
    if (me && hasProp(item, "concentracao")) {
      const near = sceneTokens().filter(t => actorOfToken(t) && hostile(t, me) && adjacent(t, me));
      for (const t of near) {
        await whisper(actorOfToken(t), `<p>${W("concentration", { name: escape(actor.name), foe: escape(t.name), weapon: escape(item.name) })}</p>
          <div class="gm-card__buttons">${button("aoo", W("aoo"), "fa-bolt", { actor: actorOfToken(t).uuid, target: me.uuid })}</div>`);
      }
    }
  });

  onTrigger("attackReactions", (html, attacker, results, info = {}) => {
    const item = info.item;
    if (!isWeapon(item)) return html;
    // Ágil strikes twice by itself now (rollAttack → strikeSeries, user's rule of 2026-12-14): no button
    if (hasProp(item, "bushido")) html += button("sheath", W("sheath"), "fa-hand-holding");
    if (hasProp(item, "desvanecente") && results.some(r => r.actor && (has(r.actor, "desavisado") || has(attacker, "invisivel")))) html += button("fade", W("fade"), "fa-ghost");
    // Repulsora: a melee blow that missed whoever carries it pushes the attacker back
    if ((item.system.disciplina !== "vetorial") && (reachOf(item) <= 2)) {
      for (const r of results) if (!r.hit && !r.blocked && r.actor && carries(r.actor, "repulsora")) html += button("repel", W("repel", { name: r.name }), "fa-hand", { actor: r.actor.uuid, target: attacker.uuid });
    }
    if (hasProp(item, "desarmar") && results.some(r => r.hit)) html += button("disarm", W("disarm"), "fa-hand-back-fist");
    return html;
  });

  /* ---------- The damage roll ---------- */
  onTrigger("damageFormula", async (w, actor, item, attack = {}) => {
    if (!isWeapon(item)) return w;
    let dano = String(w.dano ?? "");
    // Alternatives ("1d8 + Força(Lâmina) / 1d6 + Força(Corrente)", "1d6 + Força / 1d6 + Percepção"): by the mode, or asked
    const LABEL = /\(([A-Za-zÀ-ú ]+)\)\s*$/;
    const same = (a, b) => plain(a).replace(/s$/, "") === plain(b).replace(/s$/, "");
    const parts = dano.split(/\s+\/\s+/).map(p => ({ label: p.match(LABEL)?.[1] ?? "", formula: p.replace(LABEL, "").trim() }));
    if (parts.length > 1) {
      const mode = catOf(item);
      let pick = parts.find(p => p.label && same(p.label, DISC[mode] ?? ""));
      // Kusarigama: the other mode takes the part not named after the first discipline (the chain)
      if (!pick && mode && parts.every(p => p.label) && (parts.length === 2)) pick = parts.find(p => !disciplinesOf(item).some(d => same(p.label, DISC[d])));
      if (!pick) {
        const v = await pickFrom(W("damageTitle", { name: item.name }), L("GM.Weapon.dano"), parts.map((p, i) => ({ value: String(i), label: p.label ? `${p.formula} (${p.label})` : p.formula })));
        if (v === null || v === undefined) return { ...w, cancel: true };
        pick = parts[Number(v)];
      }
      dano = pick.formula;
    } else dano = dano.replace(LABEL, "").trim();
    if (hasProp(item, "sutil")) dano = dano.replace(/For[çc]a/gi, "Percepção");
    if (hasProp(item, "enferrujada")) dano = dano.replace(/(\d*)d(\d+)/i, (m, k, f) => `${k}d${Math.max(2, Math.floor(Number(f) / 2))}`);
    if (hasProp(item, "grande")) dano = dano.replace(/(\d*)d(\d+)/i, (m, k, f) => `${(Number(k) || 1) + 1}d${f}`);
    if (hasProp(item, "bushido") && stateOf(item, "saque")) {
      const n = knows(actor, "laminas.wugenji") ? 2 : 1;
      dano = dieStep(dano, n);
      w.tags.push(W("drawTag", { n }));
      w.ctx = { ...(w.ctx ?? {}), saque: true };
      await setState(item, { saque: null });
    }
    if (hasProp(item, "versatil") && item.system.duasMaos) {
      const faces = String(dano).match(/d(\d+)/i)?.[1] ?? "6";
      dano = `${dano} + 1d${faces} + Força/2`;
      w.tags.push(W("twoHands"));
    }
    if (hasProp(item, "cruel")) {
      dano = dano.replace(/(\d+d\d+)(?!r)/gi, "$1r<3");
      w.tags.push("Cruel");
    }
    if (hasProp(item, "penetrante")) w.pen += 2;
    w.dano = dano;
    return w;
  });

  onTrigger("ignoreRD", async (skip, actor, ctx = {}) => {
    if (skip || (ctx.source !== "weapon") || !ctx.itemUuid) return skip;
    const item = fromUuidSync(ctx.itemUuid);
    return hasProp(item, "canto da pedra") && kindIs(actor, /construto|mimico/);
  });

  /* ---------- What a hit does ---------- */
  onTrigger("damaged", async (victim, dmg, ctx = {}) => {
    if ((ctx.source !== "weapon") || !ctx.itemUuid || ctx.splash) return;
    const item = fromUuidSync(ctx.itemUuid);
    const attacker = ctx.attacker?.documentName === "Actor" ? ctx.attacker : null;
    if (!isWeapon(item) || !attacker || (attacker === victim)) return;
    const lines = [];
    const dc = ctx.total ?? (10 + attributeValue(attacker, "precisao"));
    const tok = ctx.token ?? tokenOfActor(victim);
    const fx = (id, n, extra = {}) => applyEffect(victim, id, n, { source: attacker, token: tok, quiet: true, ...extra });
    if (dmg > 0) {
      if (hasProp(item, "afiada") && bleeds(victim)) {
        await fx("sangramento", 1);
        lines.push(W("bleed", { name: who(victim) }));
      }
      if (hasProp(item, "ancoradora")) await fx("enraizado", 1, { resist: "corpo", dc });
      if (hasProp(item, "seladora")) await fx("selo", 1, { resist: "corpo", dc });
      if (hasProp(item, "enferrujada")) await fx("veneno", 1);
      if (hasProp(item, "anti-aereo") && has(victim, "voador")) {
        await write(victim, { [`flags.${SYSTEM_ID}.semVoo`]: has(victim, "voador") });
        await setStacks(victim, "voador", 0);
        lines.push(W("grounded", { name: who(victim) }));
      }
      if (hasProp(item, "anti-cavalaria") && has(victim, "montado")) {
        await fx("derrubado", 1);
        lines.push(W("unhorsed", { name: who(victim) }));
      }
      if (hasProp(item, "interceptadora") && ctx.opportunity && !(hasProp(item, "montada") && has(attacker, "montado"))) {
        await fx("enraizado", 1);
        lines.push(W("intercepted", { name: who(victim) }));
      }
      if (hasProp(item, "canto da colheita") && kindIs(victim, /planta/) && has(victim, "regeneracao")) {
        await setStacks(victim, "regeneracao", 0);
        lines.push(W("harvest", { name: who(victim) }));
      }
      if (hasProp(item, "abafadora") && (dmg >= 10)) {
        await fx("silencio", 1);
        lines.push(W("muffled", { name: who(victim) }));
      }
      if (hasProp(item, "quebravel")) {
        await setState(item, { quebrada: true });
        lines.push(W("breaks", { weapon: escape(item.name) }));
      }
    }
    if (hasProp(item, "executora") && ((ctx.energia ?? 0) <= (victim.system.energia.max / 2))) {
      await gainMana(attacker, 2);
      lines.push(W("executes", { name: who(attacker) }));
    }
    if ((ctx.energia ?? 1) <= 0) {
      if (hasProp(item, "morbida")) {
        await gainMana(attacker, 2);
        await applyHealing(attacker, 2, { quiet: true });
        lines.push(W("morbid", { name: who(attacker) }));
      }
      if (hasProp(item, "exorcista") && kindIs(victim, /morto/)) {
        await write(victim, { [`flags.${SYSTEM_ID}.semRetorno`]: true });
        lines.push(W("exorcised", { name: who(victim) }));
      }
      if (ctx.saque && hasProp(item, "bushido")) {
        await setState(item, { sacada: false, saque: null });
        await applyHealing(attacker, 5, { quiet: true });
        lines.push(W("sheathedKill", { name: who(attacker), weapon: escape(item.name) }));
      }
    }
    if (ctx.raw && (hasProp(item, "ampla") || hasProp(item, "sismica") || hasProp(item, "trespasse"))) await splash(victim, { ...ctx, token: tok }, item, attacker);
    if (lines.length) await report(lines, W("label"));
  });

  // Forged metals: falling under half the Energia Vital (once per combat); Expurgadora throws back the profane
  onTrigger("damaged", async (victim, dmg, ctx = {}) => {
    if (!dmg) return;
    const u = victim.getFlag(SYSTEM_ID, "forja");
    const done = (u && (u.combat === combatKey())) ? u.feito : [];
    const now = [];
    if ((ctx.energia ?? 1) * 2 < victim.system.energia.max) {
      for (const [prop, id, n] of [["intempestiva", "penetracao", 5], ["sobrevivente", "guarda", 3], ["crepuscular", "bencao", 2]]) {
        if (done.includes(prop) || !carries(victim, prop)) continue;
        await applyEffect(victim, id, n, { source: victim, quiet: true });
        now.push(prop);
      }
      if (now.length) await write(victim, { [`flags.${SYSTEM_ID}.forja`]: { combat: combatKey(), feito: [...done, ...now] } });
      if (now.length) await report([W("forged", { name: who(victim), what: now.map(p => p[0].toUpperCase() + p.slice(1)).join(", ") })], W("label"));
    }
    const attacker = ctx.attacker?.documentName === "Actor" ? ctx.attacker : null;
    if (attacker && (attacker !== victim) && carries(victim, "expurgadora") && (kind.undead(attacker) || kind.demon(attacker) || kind.pagan(attacker))) {
      const key = game.combat?.started ? `${game.combat.id}.${game.combat.round}` : null;
      if (key && (victim.getFlag(SYSTEM_ID, "expurgou") === key)) return;
      const vTok = tokenOfActor(victim);
      const aTok = tokenOfActor(attacker);
      if (!vTok || !aTok) return;
      await write(victim, { [`flags.${SYSTEM_ID}.expurgou`]: key });
      const n = await push(aTok, vTok.object.center, 2);
      await report([W("expelled", { name: who(attacker), n: n ?? 2 })], W("label"));
    }
  });
  // Soturna: attacking with it does not give the invisible away
  onTrigger("keepInvisible", (keep, actor, kindOf, info = {}) => keep || ((kindOf === "attack") && hasProp(info.item, "soturna")));
  // Ecoante keeps the element of the spell cast; Munição Mágica takes a quick spell's effects
  const ECHO = { calor: ["queimadura", 2], frio: ["geladura", 2], eletrico: ["choque", 2], sol: ["ofuscado", 2], ceu: ["desorientar", 2], agua: ["molhado", 3], terra: ["quebrado", 2], lua: ["azarado", 2], proibida: ["maldicao", 2], ruina: ["anticura", 2], estrela: ["sonolento", 2] };
  onTrigger("cast", async (actor, item, message, info = {}) => {
    if (info.accident) return;
    const e = ECHO[item.system.elemento] ?? ECHO[item.system.arcano];
    if (!e) return;
    for (const w of weapons(actor).filter(x => hasProp(x, "ecoante"))) await setState(w, { eco: { id: e[0], n: e[1], until: (game.combat?.started ? game.combat.round : 0) + 3 } });
  });
  onTrigger("castMods", async (mods, actor, item) => {
    if ((item.system.conjuracao !== "Rápida") || !(item.system.efeitos ?? []).length) return mods;
    const list = weapons(actor).filter(w => hasProp(w, "municao magica"));
    if (!list.length) return mods;
    const v = await choose(item.name, [{ value: "", label: W("castNormal") }, ...list.map(w => ({ value: w.id, label: W("castShot", { weapon: w.name }) }))], W("castShotHint"));
    if (v) mods.load = v;
    return mods;
  });

  /* ---------- Opressora: the Corpo tests it imposes are harder ---------- */
  onTrigger("resistBonus", async (bonus, target, kind, id, ctx = {}) => {
    const src = ctx.source?.documentName === "Actor" ? ctx.source : null;
    if ((kind === "corpo") && src && (src !== target) && carries(src, "opressora")) return bonus - 1;
    return bonus;
  });

  /* ---------- Maneuvers ---------- */
  onTrigger("maneuverCost", async (cost, actor, item, ctx = {}) => {
    const key = plain(item?.name);
    if ((key === "golpe relampago") && hasProp(ctx.weapon, "acelerada")) return Math.max(0, cost - 2);
    if ((key === "contra-ataque") && hasProp(ctx.weapon, "retaliadora")) return Math.max(0, cost - 1);
    return cost;
  });

  /* ---------- The maintenance ---------- */
  onTrigger("maintenance", async (actor, parts) => {
    const list = weapons(actor);
    if (!list.length && !actor.getFlag(SYSTEM_ID, "semVoo")) return;
    if (list.some(w => hasProp(w, "defensora"))) {
      const n = Math.max(3, attributeValue(actor, "resiliencia"));
      await applyBarrier(actor, n, { quiet: true });
      parts.push(W("defender", { n }));
    }
    for (const w of list) {
      const back = {};
      if (stateOf(w, "descarregada")) back.descarregada = null;
      if (stateOf(w, "arremessada")) back.arremessada = null;
      if (Object.keys(back).length) await setState(w, back);
    }
    const flew = actor.getFlag(SYSTEM_ID, "semVoo");
    if (flew) {
      await setStacks(actor, "voador", flew);
      await actor.unsetFlag(SYSTEM_ID, "semVoo");
      parts.push(W("fliesAgain"));
    }
    const restless = list.filter(w => hasProp(w, "inquieta"));
    const iai = list.some(w => hasProp(w, "iaijutsu"));
    if (restless.length || iai) {
      await whisper(actor, `<header><div><small>${W("label")}</small><h3>${escape(actor.name)}</h3></div></header>
        <div class="gm-card__buttons">${restless.map(w => button("restless", W("restless", { weapon: w.name }), "fa-bolt", { item: w.id })).join("")}${iai ? button("iaijutsu", W("iaijutsu"), "fa-eye-slash") : ""}</div>`);
    }
  });

  /* ---------- A new combat: blades in the sheath, the weapons ready ---------- */
  onTrigger("combatStart", async combat => {
    for (const actor of new Set(combat.combatants.map(c => c.actor).filter(Boolean))) {
      for (const w of weapons(actor)) {
        const reset = {};
        if (hasProp(w, "bushido") && stateOf(w, "sacada")) Object.assign(reset, { sacada: null, saque: null });
        if (stateOf(w, "descarregada")) reset.descarregada = null;
        if (stateOf(w, "arremessada")) reset.arremessada = null;
        if (Object.keys(reset).length) await setState(w, reset);
      }
    }
  });

  /* ---------- The buttons ---------- */
  CHAT_ACTIONS.weaponAct = {
    allowed: (message, actor, btn) => (btn.dataset.actor ? !!fromUuidSync(btn.dataset.actor)?.isOwner : !!actor?.isOwner),
    run: async (message, btn, actor) => {
      const data = message.flags[SYSTEM_ID] ?? {};
      const op = btn.dataset.op;
      const item = actor?.items.get(btn.dataset.item ?? data.itemId);
      const spend = async () => {
        if (message.canUserModify(game.user, "update")) await message.update({ [`flags.${SYSTEM_ID}.wUsed`]: [...(data.wUsed ?? []), op] });
        btn.disabled = true;
      };
      if ((data.wUsed ?? []).includes(op)) return ui.notifications.warn(W("used"));
      if (op === "agil" && item) {
        const targets = (data.checks ?? []).map(c => tokenOfActor(fromUuidSync(c.uuid))).filter(Boolean);
        await spend();
        return rollAttack(item, { free: true, agil: true, targets: targets.length ? targets : undefined, label: W("agile") });
      }
      if (op === "sheath" && item) {
        if (stateOf(item, "sacada") !== true) return ui.notifications.info(W("alreadySheathed"));
        if (!(await spendTurnAction(actor, "rapida", W("sheath")))) return null;
        await setState(item, { sacada: false, saque: null });
        await applyHealing(actor, 5, { quiet: true });
        await spend();
        return card(actor, escape(item.name), [W("sheathed", { name: who(actor), weapon: escape(item.name) })]);
      }
      if (op === "fade") {
        const me = tokenOfActor(actor);
        const cell = me && await pickCell(W("fadeWhere"));
        if (!cell || (squaresToCell(me, cell) > 1) || !cellFree(cell)) return null;
        await spend();
        return write(me, { x: cell.c * canvas.grid.size, y: cell.r * canvas.grid.size }, { gmForced: true });
      }
      if (op === "repel") {
        const me = fromUuidSync(btn.dataset.actor);
        const foe = fromUuidSync(btn.dataset.target);
        const mTok = tokenOfActor(me);
        const fTok = tokenOfActor(foe);
        if (!mTok || !fTok) return null;
        await spend();
        const sizes = Object.keys(CONFIG.GM.SIZES);
        if (sizes.indexOf(foe.system.details.tamanho) > sizes.indexOf(me.system.details.tamanho)) {
          const { passed } = await resist(foe, "corpo", 10 + attributeValue(me, "corpo"), null, { source: me, label: "Repulsora" });
          if (passed) return null;
        }
        return push(fTok, mTok.object.center, 1);
      }
      if (op === "disarm" && item) {
        const hit = (data.hitUuids ?? []).map(u => fromUuidSync(u)).filter(Boolean);
        const id = (hit.length === 1) ? hit[0].uuid : await pickFrom(W("disarm"), W("whom"), hit.map(a => ({ value: a.uuid, label: a.name })));
        const target = id ? fromUuidSync(id) : null;
        if (!target) return null;
        const arms = weapons(target);
        if (!arms.length) return ui.notifications.warn(W("unarmed", { name: target.name }));
        await spend();
        const { passed } = await resist(target, "corpo", data.total ?? 10, null, { source: actor, label: W("disarm") });
        if (passed) return card(actor, W("disarm"), [W("disarmFail", { name: who(target) })]);
        const wid = (arms.length === 1) ? arms[0].id : await pickFrom(W("disarm"), W("whichWeapon"), arms.map(w => ({ value: w.id, label: w.name })));
        if (!wid) return null;
        const name = target.items.get(wid)?.name;
        await gmOp("weaponTake", target.uuid, wid, actor.uuid);
        return card(actor, W("disarm"), [W("disarmed", { name: who(actor), target: who(target), weapon: escape(name) })]);
      }
      if (op === "aoo") {
        const me = fromUuidSync(btn.dataset.actor);
        const foe = fromUuidSync(btn.dataset.target);
        const arms = weapons(me).filter(w => !stateOf(w, "quebrada") && !stateOf(w, "arremessada"));
        const weapon = me.items.get(btn.dataset.item) ?? ((arms.length === 1) ? arms[0] : me.items.get(await pickFrom(W("aoo"), L("GM.Weapon.plural"), arms.map(w => ({ value: w.id, label: w.name })))));
        if (!weapon || !foe) return null;
        await spend();
        return rollAttack(weapon, { free: true, opportunity: true, targets: [foe], label: W("aoo") });
      }
      if (op === "restless" && item) {
        await spend();
        return rollAttack(item, { free: true, label: W("restless", { weapon: item.name }) });
      }
      if (op === "iaijutsu") {
        const combatant = game.combat?.combatants.find(c => c.actor === actor);
        const init = Math.max(0, Math.floor(combatant?.initiative ?? 0));
        const most = Math.min(10, init);
        if (!most) return ui.notifications.warn(W("noInitiative"));
        const brave = await askNumber(W("iaijutsu"), W("iaiBrave", { n: most }), { min: 0, max: most, value: 0 });
        if (brave === null) return null;
        const pen = await askNumber(W("iaijutsu"), W("iaiPen", { n: most - brave }), { min: 0, max: most - brave, value: most - brave });
        if (pen === null) return null;
        const mult = knows(actor, "laminas.wugenji") ? 2 : 1;
        const s = effectStacks(actor);
        const gotB = Math.max(0, Math.min(5 - (s.bravura ?? 0), brave * mult));
        const gotP = Math.max(0, Math.min(5 - (s.penetracao ?? 0), pen * mult));
        if (combatant) await gmOp("initiative", combatant.uuid, (combatant.initiative ?? 0) - brave - pen);
        if (gotB) await applyEffect(actor, "bravura", gotB, { source: actor, quiet: true });
        if (gotP) await applyEffect(actor, "penetracao", gotP, { source: actor, quiet: true });
        await spend();
        return card(actor, W("iaijutsu"), [W("iaiDone", { name: who(actor), i: brave + pen, b: gotB, p: gotP })]);
      }
      return null;
    }
  };

  /* ---------- What only the GM writes ---------- */
  registerGMOp("weaponTake", async (fromUuid, itemId, toUuid) => {
    const from = fromUuidSync(fromUuid);
    const to = fromUuidSync(toUuid);
    const item = from?.items.get(itemId);
    if (!item || !to) return;
    const data = item.toObject();
    delete data._id;
    await to.createEmbeddedDocuments("Item", [data]);
    await item.delete();
  });
  registerGMOp("initiative", async (uuid, value) => {
    const c = fromUuidSync(uuid);
    if (c) await c.update({ initiative: value });
  });
}
