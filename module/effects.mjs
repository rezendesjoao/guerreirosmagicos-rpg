/**
 * Effects with stacks (acúmulos): Queimadura, Lentidão, Bravura… Each one is a status effect of Foundry (its icon on the
 * token, toggled from the token HUD) whose stacks live in flags.guerreirosmagicos.stacks. A stack is both strength and
 * duration: at every maintenance (the start of a new round) the effects act and lose one stack.
 *
 * Everything that touches a character goes through the pipelines here, so every effect acts by itself:
 * - applyEffect: resistance test, Véu, immunities (Molhado × Queimadura, Voador × Enraizado), Reflexão, the
 *   conversions (8 Geladura → Congelado, 5 Veneno → Peçonha, 8 Sonolento → Sono), what happens when it lands (Molhado washes Queimadura,
 *   Ignição and Fedorento; Medo and Fedorento push; Pesadelo burns the Mana; Silêncio strips the good effects…) and
 *   Fogo de Bruxa spreading it.
 * - applyDamage: damage types (Molhado, Veneno, Congelado, Peçonha, Bolha Mágica, Desorientar), Redução de Dano
 *   (Fortificar, Frágil, the stone, Penetração), Barreira, Gaia and Graça, and what damage ends (Sono, Invisível).
 * - applyHealing / applyBarrier: Esmero, Bolha Mágica, Reflexão and the body and soul of Desalmado.
 * - beginAction: what forbids an action (Congelado, the stone, Plasma, Sono, Silêncio, Desorientar, Voador) and what
 *   an action sets off (Invisível ends, Sangramento counts, Petrificação counts down, Coral petrifies).
 * - maintenance: Queimadura, Ignição, Sangramento, Regeneração, Álgido, Karma, Escravo, then every effect loses a stack.
 * A player acting on a character they do not own is relayed to the GM through the system socket.
 */
import { MAX_STACKS, SYSTEM_ID } from "./config.mjs";
import EFFECT_DATA from "./efeitos-data.mjs";
import { effectStacks } from "./data.mjs";
import { adjacent, allies, foes as hostiles, pushAway, setImpeto, setTorch, squares, stepAwayFrom, tokensOf } from "./grid.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));

/** id → { name, kind, img, mods, html, stackable, cap }. */
export const EFFECTS = Object.fromEntries(EFFECT_DATA.efeitos.map(e => [e.id, e]));
export const STACKS_RULE = EFFECT_DATA.acumulos;

/** Damage types: weapons are physical unless told otherwise; spells are magical unless they have an element. */
export const DAMAGE_TYPES = { fisico: "GM.Damage.fisico", magico: "GM.Damage.magico", calor: "GM.Damage.calor", frio: "GM.Damage.frio", eletrico: "GM.Damage.eletrico" };

/* -------------------------------------------- */
/*  Triggers (the heritages hang their abilities here)                            */
/* -------------------------------------------- */

const TRIGGERS = {};
/** Register a handler: fire-style ones just run, filter-style ones may return a new value. */
export function onTrigger(name, fn) { (TRIGGERS[name] ??= []).push(fn); }
/** Run every handler of a moment, in order. */
export async function fire(name, ...args) {
  for (const fn of TRIGGERS[name] ?? []) {
    try { await fn(...args); } catch(err) { console.error(`${SYSTEM_ID} | trigger ${name}`, err); }
  }
}
/** Pass a value through every handler of a moment (a handler returning undefined keeps it). */
export async function filter(name, value, ...args) {
  for (const fn of TRIGGERS[name] ?? []) {
    try {
      const r = await fn(value, ...args);
      if (r !== undefined) value = r;
    } catch(err) { console.error(`${SYSTEM_ID} | trigger ${name}`, err); }
  }
  return value;
}
/** Chat buttons the abilities add: action → { run(message, button, actor), allowed(message, actor) }. */
export const CHAT_ACTIONS = {};
/** What each Mana maneuver does: key → { check(actor, ctx), run(actor, item, ctx) } (module/maneuvers.mjs). */
export const MANEUVER_RUN = {};
/** What each spell does when cast: key → { resolve, canCast } (module/spells.mjs). */
export const SPELL_RUN = {};
/** What changes the distances a weapon reaches: fn(item, Set of squares) adds to the set. */
export const REACH_MODS = [];
/** Per-target attack modifiers the spells add (Bafagem, Agarrado, Aço…): fn(attacker, target, aTok, tTok, item, out). */
export const ATTACK_TARGET_MODS = [];

/**
 * Who may aim at whom, beyond the effects: `sees(attacker, target)` true lets an attacker aim at the Invisível and
 * ignore Oculto (Nada se Esconde, Olhar do Predador); `blocks(attacker, target, opts)` returning a reason forbids it
 * (Desaparecer na Multidão). Filled by module/masteries.mjs.
 */
export const TARGET_RULES = { sees: [], blocks: [] };

/** Silêncio takes away the good magical effects: every positive one and these states. */
const GOOD_STATES = ["gaia", "graca", "veu", "invisivel", "reflexao"];

/** Spell levels Reflexão sends back. */
const REFLECTED_LEVELS = /novato|aprendiz/i;

/** The status effects of the system replace Foundry's (the defeated one stays). */
export function registerEffects() {
  const dead = CONFIG.statusEffects.find(s => s.id === CONFIG.specialStatusEffects?.DEFEATED) ?? { id: "dead", img: "icons/svg/skull.svg" };
  CONFIG.statusEffects = [
    { ...dead, name: "GM.Effect.defeated" },
    ...EFFECT_DATA.efeitos.map(e => ({ id: e.id, name: e.name, img: e.icon, description: e.html }))
  ];
}

const stacksOf = effect => Math.max(1, effect.getFlag(SYSTEM_ID, "stacks") ?? 1);
const label = (id, n, suffix = "") => `${EFFECTS[id]?.name ?? id}${n > 1 ? ` ×${n}` : ""}${suffix}`;
const random = list => list[Math.floor(Math.random() * list.length)];

/** The effect document of a status on an actor. */
export const effectOf = (actor, id) => actor?.effects.find(e => e.statuses?.has(id));
export const has = (actor, id) => effectStacks(actor)[id] ?? 0;

/* -------------------------------------------- */
/*  Relay to the GM                             */
/* -------------------------------------------- */

const SOCKET = `system.${SYSTEM_ID}`;
const pending = new Map();

/** What the GM does for a player: plain writes on documents. */
const GM_OPS = {
  update: async (uuid, changes, options) => { await (await fromUuid(uuid))?.update(changes, options); },
  delete: async uuid => { await (await fromUuid(uuid))?.delete(); },
  createEffect: async (actorUuid, data) => { await (await fromUuid(actorUuid))?.createEmbeddedDocuments("ActiveEffect", [data], { gmPiped: true }); },
  push: async (tokenUuid, from, n) => { await pushAway(await fromUuid(tokenUuid), from, n); },
  pipeline: async (name, args) => {
    const fn = { applyDamage, applyHealing, applyBarrier, applyEffect }[name];
    const target = await fromUuid(args.targetUuid);
    if (fn && target) await fn(target, args.amount ?? args.id, ...(name === "applyEffect" ? [args.n, await thawContext(args.ctx)] : [await thawContext(args.ctx)]));
  }
};

/** Register an operation the GM does for players (the spells create tokens, drawings, scene state…). */
export function registerGMOp(name, fn) { GM_OPS[name] = fn; }

/** Run an operation as the GM: here when this user is a GM, else relayed to the active GM. */
export const gmOp = (name, ...args) => (game.user.isGM ? GM_OPS[name]?.(...args) : relay(name, ...args));

/** What every client does when told (the miracle of the Areia Divina…). */
const BROADCASTS = {};
export function onBroadcast(name, fn) { BROADCASTS[name] = fn; }
/** Run it here and on every other client. */
export function broadcast(name, data) {
  game.socket.emit(SOCKET, { broadcast: name, data });
  return BROADCASTS[name]?.(data);
}

/** The socket: the active GM does what a player asked and answers when it is done. */
export function registerSocket() {
  game.socket.on(SOCKET, async msg => {
    if (msg.broadcast) {
      try { await BROADCASTS[msg.broadcast]?.(msg.data); } catch(err) { console.error(`${SYSTEM_ID} | broadcast`, err); }
      return;
    }
    if (msg.reply) {
      pending.get(msg.reply)?.();
      pending.delete(msg.reply);
      return;
    }
    if (game.users.activeGM?.isSelf !== true) return;
    try { await GM_OPS[msg.op]?.(...msg.args); } catch(err) { console.error(`${SYSTEM_ID} | relay`, err); }
    game.socket.emit(SOCKET, { reply: msg.id });
  });
}

/** Ask the GM to do it (and wait, at most a few seconds). */
export function relay(op, ...args) {
  if (!game.users.activeGM) {
    ui.notifications.warn(L("GM.Auto.noGM"));
    return Promise.resolve();
  }
  const id = foundry.utils.randomID();
  return new Promise(resolve => {
    pending.set(id, resolve);
    game.socket.emit(SOCKET, { id, op, args });
    setTimeout(() => { if (pending.delete(id)) resolve(); }, 5000);
  });
}

/** Write on a document, by the GM when this user cannot. */
export const write = (doc, changes, options = {}) => (doc.isOwner ? doc.update(changes, options) : relay("update", doc.uuid, changes, options));
const remove = doc => (!doc.parent?.effects?.has(doc.id) ? null : (doc.isOwner ? doc.delete() : relay("delete", doc.uuid)));
export const push = (doc, from, n) => (doc.isOwner ? pushAway(doc, from, n) : relay("push", doc.uuid, from, n));

/** A context sent through the socket carries uuids instead of documents. */
function freezeContext(ctx = {}) {
  const out = { ...ctx };
  for (const key of ["source", "sourceToken", "token", "attacker", "healer"]) if (out[key]?.uuid) out[key] = { uuid: out[key].uuid };
  return out;
}
async function thawContext(ctx = {}) {
  const out = { ...ctx };
  for (const key of ["source", "sourceToken", "token", "attacker", "healer"]) if (out[key]?.uuid) out[key] = await fromUuid(out[key].uuid);
  return out;
}

/** Run a whole pipeline on the GM's side when this user does not own the target (so the reads are fresh there). */
function viaGM(name, target, payload) {
  return relay("pipeline", name, { targetUuid: target.uuid, ...payload, ctx: freezeContext(payload.ctx) });
}

/* -------------------------------------------- */
/*  Stacks                                      */
/* -------------------------------------------- */

/** Set the stacks of an effect on an actor (0 removes it). Extra flags ride along (origin, counter…). */
export async function setStacks(actor, id, n, { flags = {}, suffix = "" } = {}) {
  const effect = effectOf(actor, id);
  n = Math.max(0, Math.round(n));
  if (!n) return effect ? remove(effect) : null;
  const flagData = Object.fromEntries(Object.entries(flags).map(([k, v]) => [`flags.${SYSTEM_ID}.${k}`, v]));
  if (effect) return write(effect, { name: label(id, n, suffix), [`flags.${SYSTEM_ID}.stacks`]: n, ...flagData });
  const data = EFFECTS[id];
  const doc = {
    name: label(id, n, suffix), img: data?.icon ?? "icons/svg/aura.svg", statuses: [id], description: data?.html ?? "",
    flags: { [SYSTEM_ID]: { stacks: n, ...flags } }
  };
  return actor.isOwner ? actor.createEmbeddedDocuments("ActiveEffect", [doc], { gmPiped: true }) : relay("createEffect", actor.uuid, doc);
}

/** Add (or take away) stacks, with no rule in between (the sheet's +/− and the maintenance). */
export const addStacks = (actor, id, n) => setStacks(actor, id, has(actor, id) + n);

/** Gelo Negro keeps Geladura and Congelado from going away. */
const frozenLock = (actor, id) => ((id === "geladura") || (id === "congelado")) && has(actor, "gelonegro");

/** A token to stand for an actor on the canvas (the one given, or its first one). */
const tokenFor = (actor, token = null) => token ?? tokensOf(actor)[0] ?? null;

/** An actor's line in the chat (the automatic effects tell the table what they did). */
export function report(lines, title = L("GM.Auto.label")) {
  if (!lines.length) return null;
  return ChatMessage.create({
    content: `<div class="gm-card gm-card--auto"><header><div><small>${L("GM.Auto.label")}</small><h3>${escape(title)}</h3></div></header><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul></div>`
  });
}
const who = actor => `<strong>${escape(actor.name)}</strong>`;

/* -------------------------------------------- */
/*  Resistance                                  */
/* -------------------------------------------- */

/**
 * The resistance test of the target: 3d6 + Corpo or Mente against the difficulty. Molhado cannot be resisted with
 * Corpo or Mente (only the dice). Passing gives 1 Mana.
 */
export async function resist(target, kind, dc, id, ctx = {}) {
  const { attributeValue, critOf, applyLuck } = await import("./rolls.mjs");
  const value = ((id === "molhado") ? 0 : attributeValue(target, kind)) + await filter("resistBonus", 0, target, kind, id, { ...ctx, dc });
  const mana = target.system.manaBonus ?? 0;
  const roll = await applyLuck(target, await new Roll(`3d6 + ${value}${mana ? ` + ${mana}` : ""}`).evaluate());
  const crit = critOf(roll, 3).crit;
  const passed = (crit === "hit" || crit === "supreme") || ((crit !== "fumble") && (roll.total >= dc));
  if (passed) await gainMana(target);
  else if (kind === "mente") await fire("mindFail", target);
  if (!passed) await fire("testFailed", target, kind, id, ctx);
  await roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor: target }),
    flavor: `<span class="gm-flavor">${F("GM.Auto.resistFlavor", { attr: L(kind === "corpo" ? "GM.Derived.corpo" : "GM.Derived.mente"), dc, effect: EFFECTS[id]?.name ?? ctx.label ?? L(`GM.Auto.resistWhat.${id}`) })} — <strong>${L(passed ? "GM.Auto.resisted" : "GM.Auto.notResisted")}</strong></span>`
  });
  return { passed, margin: dc - roll.total };
}

/* -------------------------------------------- */
/*  Effects landing                             */
/* -------------------------------------------- */

/**
 * An effect lands on a target (from a spell, a weapon, a maneuver, the token HUD or the sheet's list).
 * ctx: { source (Actor), sourceToken, token (of the target), resist ("corpo" | "mente"), dc, spellLevel, viaWitch,
 * quiet, origin (extra flags) }.
 */
export async function applyEffect(target, id, n = 1, ctx = {}) {
  const data = EFFECTS[id];
  if (!target || !data || n <= 0) return false;
  if (!target.isOwner) return viaGM("applyEffect", target, { id, n, ctx });
  const lines = [];
  const source = ctx.source ?? null;

  // Reflexão sends spells of Novato or Aprendiz back to the caster
  if (ctx.spellLevel && REFLECTED_LEVELS.test(ctx.spellLevel) && has(target, "reflexao") && source && (source !== target) && !ctx.reflected) {
    await report([F("GM.Auto.reflected", { name: who(target), caster: who(source) })]);
    return applyEffect(source, id, n, { ...ctx, reflected: true, source: target, token: null });
  }

  // What the creature's sheet says it is immune to
  if ((target.getFlag(SYSTEM_ID, "criatura")?.imunidades ?? []).includes(id) && (source !== target)) {
    if (!ctx.quiet) await report([F("GM.Auto.immuneCreature", { name: who(target), effect: data.name })]);
    return false;
  }

  // What the heritages change before it lands (immunities, sharper senses)
  n = await filter("effectIn", n, target, id, ctx);
  if (n <= 0) return false;

  // The resistance test
  let margin = null;
  if (ctx.resist && ctx.dc) {
    const r = await resist(target, ctx.resist, ctx.dc, id, ctx);
    if (r.passed) return false;
    margin = r.margin;
  }

  // Immunities and Véu (which only stops the simple negative effects)
  if ((id === "queimadura") && has(target, "molhado")) {
    if (!ctx.quiet) await report([F("GM.Auto.immuneWet", { name: who(target) })]);
    return false;
  }
  if ((id === "enraizado") && has(target, "voador")) {
    if (!ctx.quiet) await report([F("GM.Auto.immuneFlying", { name: who(target), effect: data.name })]);
    return false;
  }
  if ((data.kind === "neg") && !data.complex && has(target, "veu")) {
    await setStacks(target, "veu", has(target, "veu") - 1);
    await report([F("GM.Auto.veil", { name: who(target), effect: data.name })]);
    return false;
  }

  // The stacks: most add up; the non-cumulative ones keep the highest
  const before = has(target, id);
  const cap = data.cap ?? MAX_STACKS;
  let after = Math.min(cap, (data.stackable === false) ? Math.max(before, n) : before + n);
  const flags = { ...(ctx.origin ?? {}) };
  if (source && ["provocar", "escravo", "karma", "medo"].includes(id)) flags.origin = source.uuid;
  if (id === "petrificacao") flags.contador = after = (before || 3);

  // Conversions: 8 Geladura freeze, 5 Veneno turn into Peçonha, 8 Sonolento fall asleep
  if ((id === "sonolento") && (after >= 8)) {
    await setStacks(target, "sonolento", 0);
    lines.push(F("GM.Auto.asleep", { name: who(target) }));
    await applyEffect(target, "sono", 3, { ...ctx, resist: null, quiet: true });
    await report(lines);
    return true;
  }
  if ((id === "geladura") && (after >= 8)) {
    await setStacks(target, "geladura", 0);
    lines.push(F("GM.Auto.frozen", { name: who(target) }));
    await applyEffect(target, "congelado", 1, { ...ctx, resist: null, quiet: true });
    await report(lines);
    return true;
  }
  if ((id === "veneno") && (after >= 5)) {
    await setStacks(target, "veneno", 0);
    lines.push(F("GM.Auto.venom", { name: who(target) }));
    await applyEffect(target, "peconha", 1, { ...ctx, resist: null, quiet: true });
    await report(lines);
    return true;
  }
  await setStacks(target, id, after, { flags });
  if (after > before) await onLand(target, id, after - before, { ...ctx, margin }, lines);
  if (after > before) await fire("effectLanded", target, id, after - before, ctx);

  // Fogo de Bruxa: a negative effect jumps, one stack weaker, to an ally of the target next to it
  if ((data.kind === "neg") && (id !== "fogodebruxa") && has(target, "fogodebruxa") && !ctx.viaWitch) {
    const mine = tokenFor(target, ctx.token);
    const near = mine ? (canvas.scene?.tokens.contents ?? []).filter(t => t.actor && allies(mine, t) && adjacent(mine, t) && (t.actor !== target)) : [];
    const other = near.length ? random(near) : null;
    if (other) {
      lines.push(F("GM.Auto.witchfire", { name: who(target), other: who(other.actor), effect: data.name, n: Math.max(1, n - 1) }));
      await applyEffect(other.actor, id, Math.max(1, n - 1), { ...ctx, viaWitch: true, token: other, resist: null });
    }
  }
  await report(lines);
  return true;
}

/** What happens the moment an effect lands. */
async function onLand(target, id, gained, ctx, lines) {
  const token = tokenFor(target, ctx.token);
  switch (id) {
    case "molhado": {
      const washed = ["queimadura", "ignicao", "fedorento"].filter(e => has(target, e) && !frozenLock(target, e));
      for (const e of washed) await setStacks(target, e, 0);
      if (washed.length) lines.push(F("GM.Auto.washed", { name: who(target), effects: washed.map(e => EFFECTS[e].name).join(", ") }));
      break;
    }
    case "medo": {
      const from = ctx.sourceToken ?? tokenFor(ctx.source) ?? nearestFoe(token);
      if (token && from) {
        const c = from.object?.center ?? from.center;
        const moved = await push(token, { x: c.x, y: c.y }, 2);
        lines.push(F("GM.Auto.fear", { name: who(target), n: moved }));
      }
      if (has(target, "montado") && (ctx.margin !== null) && (ctx.margin > 3)) lines.push(F(ctx.margin > 6 ? "GM.Auto.mountFlee" : "GM.Auto.mountPanic", { name: who(target) }));
      break;
    }
    case "fedorento": {
      if (!token) break;
      const near = (canvas.scene?.tokens.contents ?? []).filter(t => t.actor && allies(token, t) && (squares(token, t) === 1));
      for (const ally of near) {
        const c = token.object.center;
        await (ally.isOwner ? stepAwayFrom(ally, token) : relay("push", ally.uuid, { x: c.x, y: c.y }, 1));
        lines.push(F("GM.Auto.stink", { name: who(ally.actor), other: who(target) }));
      }
      break;
    }
    case "pesadelo": {
      const mana = target.system.mana.value;
      if (mana > 0) await applyDamage(target, mana, { type: "magico", source: "dot", quiet: true });
      await write(target, { "system.mana.value": 0 });
      lines.push(F("GM.Auto.nightmare", { name: who(target), n: Math.max(0, mana) }));
      break;
    }
    case "silencio": {
      const gone = target.effects.contents.filter(e => {
        const s = [...(e.statuses ?? [])][0];
        return s && EFFECTS[s] && ((EFFECTS[s].kind === "pos") || GOOD_STATES.includes(s));
      });
      for (const e of gone) await remove(e);
      if (gone.length) lines.push(F("GM.Auto.silenced", { name: who(target), n: gone.length }));
      break;
    }
    case "bencao":
    case "maldicao": {
      const other = (id === "bencao") ? "maldicao" : "bencao";
      if (has(target, other)) {
        await setStacks(target, other, 0);
        lines.push(F("GM.Auto.cancels", { name: who(target), effect: EFFECTS[id].name, other: EFFECTS[other].name }));
      }
      break;
    }
    case "petrificacao":
      if (ctx.stone) await setStacks(target, "petrificacao", 1, { flags: { contador: 0, pedra: true }, suffix: ` (${L("GM.Auto.stone")})` });
      break;
  }
}

/** The closest token of the other side (for a Medo with no one named as the cause). */
function nearestFoe(token) {
  if (!token) return null;
  const foes = (canvas.scene?.tokens.contents ?? []).filter(t => t.actor && hostiles(t, token));
  return foes.sort((a, b) => squares(token, a) - squares(token, b))[0] ?? null;
}

/* -------------------------------------------- */
/*  Damage, healing, barrier                    */
/* -------------------------------------------- */

/**
 * Damage to an actor. ctx: { type (DAMAGE_TYPES), source ("weapon" | "spell" | "dot" | "other"), attacker (Actor),
 * spellLevel, opportunity, bonus (flat, per target), penetracao, quiet, chained }.
 * Continuous damage (source "dot") ignores the Redução de Dano and does not wake Sono.
 */
export async function applyDamage(actor, amount, ctx = {}) {
  if (!actor) return { damage: 0, fromBarrier: 0 };
  if (!actor.isOwner) {
    await viaGM("applyDamage", actor, { amount, ctx });
    return { damage: null, fromBarrier: 0, relayed: true };
  }
  const attacker = ctx.attacker ?? ctx.source ?? null;
  const type = ctx.type ?? "fisico";
  const direct = ctx.source !== "dot";
  const isAttack = ["weapon", "spell", "ability"].includes(ctx.source);
  const lines = [];

  // Reflexão
  if ((ctx.source === "spell") && ctx.spellLevel && REFLECTED_LEVELS.test(ctx.spellLevel) && has(actor, "reflexao") && attacker && (attacker !== actor) && !ctx.reflected && !ctx.crit) {
    await report([F("GM.Auto.reflected", { name: who(actor), caster: who(attacker) })]);
    return applyDamage(attacker, amount, { ...ctx, reflected: true, attacker: actor });
  }

  // Choque draws electric spells: the closest shocked token within 4 squares takes it instead of the target
  if ((type === "eletrico") && (ctx.source === "spell") && !ctx.chained && !ctx.crit && !ctx.area && !has(actor, "choque")) {
    const mine = tokenFor(actor, ctx.token);
    const drawn = mine ? (canvas.scene?.tokens.contents ?? []).filter(o => o.actor && (o.actor !== actor) && (o.actor !== attacker)
      && (has(o.actor, "choque") || o.actor.getFlag(SYSTEM_ID, "magia")?.armadura) && (squares(mine, o) <= 4)).sort((a, b) => squares(mine, a) - squares(mine, b))[0] : null;
    if (drawn) {
      await report([F("GM.Auto.shockChain", { name: who(drawn.actor), other: who(actor) })]);
      return applyDamage(drawn.actor, amount, { ...ctx, chained: true, token: drawn });
    }
  }

  const s = effectStacks(actor);
  let dmg = Math.round(amount) + (ctx.bonus ?? 0);
  if (type === "eletrico" && s.molhado) dmg += 2 * s.molhado;
  if (type === "calor" && s.molhado) dmg -= 2 * s.molhado;
  // Veneno and Frágil tell the chat the extra damage they caused (user's request, 2026-12-08)
  if (direct && type === "fisico" && s.veneno && (dmg > 0)) {
    dmg += 2 * s.veneno;
    lines.push(F("GM.Auto.venomExtra", { name: who(actor), n: 2 * s.veneno, s: s.veneno }));
  }
  if (ctx.opportunity && s.desorientar) dmg += s.desorientar;
  if ((ctx.source === "spell") && s.bolhamagica) dmg -= 2 * s.bolhamagica;
  dmg = Math.max(0, dmg);

  // The heritages (Armadura de Escamas, Escamas Inflexíveis…)
  dmg = Math.max(0, await filter("damageIn", dmg, actor, { ...ctx, type, direct }));

  // Redução de Dano (Fortificar, Frágil, the stone), lowered by the attacker's Penetração
  if (direct && !ctx.ignoreRD && !(await filter("ignoreRD", false, actor, ctx))) {
    let rd = actor.system.reducao ?? 0;
    const pen = ctx.penetracao ?? (attacker && (ctx.source === "weapon") ? has(attacker, "penetracao") : 0);
    if ((rd > 0) && pen) rd = Math.max(0, rd - pen);
    const before = dmg;
    dmg = Math.max(0, dmg - rd);
    if (s.fragil && before) {
      // What the same blow would have done without Frágil (1 RD per stack)
      let whole = rd + s.fragil;
      if ((whole > 0) && pen) whole = Math.max(0, (actor.system.reducao ?? 0) + s.fragil - pen);
      const extra = dmg - Math.max(0, before - whole);
      if (extra > 0) lines.push(F("GM.Auto.fragileExtra", { name: who(actor), n: extra, s: s.fragil }));
    }
  }

  // The final damage is what doubles: Congelado (physical, once) and Peçonha (the next attack); never continuous damage
  if (direct && (type === "fisico") && s.congelado && dmg) {
    dmg *= 2;
    lines.push(F("GM.Auto.frozenHit", { name: who(actor) }));
    if (!frozenLock(actor, "congelado")) await setStacks(actor, "congelado", 0);
  }
  if (isAttack && s.peconha && dmg) {
    dmg *= 2;
    lines.push(F("GM.Auto.venomHit", { name: who(actor) }));
    await setStacks(actor, "peconha", 0);
  }

  // Barreira first, then the Energia Vital; Gaia keeps the character standing, Graça brings it back
  const sys = actor.system;
  const had = sys.energia.value;
  const fromBarrier = ctx.ignoreBarrier ? 0 : Math.min(sys.barreira.value, dmg);
  let energia = sys.energia.value - (dmg - fromBarrier);
  if ((energia <= 0) && (sys.energia.value > 0 || dmg > 0)) {
    if (s.gaia) {
      energia = s.gaia;
      await setStacks(actor, "gaia", s.gaia - 1);
      lines.push(F("GM.Auto.gaia", { name: who(actor), n: energia }));
    } else if (s.graca) {
      energia = 3 * s.graca;
      await setStacks(actor, "graca", 0);
      lines.push(F("GM.Auto.grace", { name: who(actor), n: energia }));
    }
  }
  // What keeps someone standing at the last moment (the Fases of a Boss, Milagre, Último Suspiro): may set flags along
  const last = { flags: {}, dmg, type };
  if ((energia <= 0) && (sys.energia.value > 0) && (dmg > 0)) energia = await filter("lastBreath", energia, actor, last, lines);
  await actor.update({ "system.barreira.value": sys.barreira.value - fromBarrier + (last.barrier ?? 0), "system.energia.value": energia, ...last.flags });
  await fire("damaged", actor, dmg, { ...ctx, type, energia, before: had, raw: Math.round(amount) + (ctx.bonus ?? 0) });

  // What damage ends or sets off
  if (dmg > 0) {
    if (s.invisivel) {
      await setStacks(actor, "invisivel", 0);
      lines.push(F("GM.Auto.seen", { name: who(actor) }));
    }
    if (s.pacificado && isAttack) {
      await setStacks(actor, "pacificado", 0);
      lines.push(F("GM.Auto.pacifyEnds", { name: who(actor) }));
    }
    if (direct && (s.sono || s.sonolento)) {
      if (s.sono) await setStacks(actor, "sono", 0);
      if (s.sonolento) await setStacks(actor, "sonolento", 0);
      lines.push(F("GM.Auto.woke", { name: who(actor) }));
    }
    if (isAttack && s.choque) await shockTest(actor, lines);
    if ((type === "frio") && s.molhado) {
      lines.push(F("GM.Auto.wetCold", { name: who(actor) }));
      await applyEffect(actor, "geladura", 1, { quiet: true });
    }
    if (attacker && (attacker !== actor)) {
      await logDeed(attacker, "harmed");
      if (has(attacker, "coral") && isAttack) {
        const back = Math.floor(dmg / 2);
        await applyHealing(attacker, back, { instant: false, quiet: true });
        lines.push(F("GM.Auto.coralHeal", { name: who(attacker), n: back }));
        await coralSettle(attacker, lines);
      }
    }
  }

  await report(lines);
  // Water carries electricity (user's rule, 2026-12-15): an electric spell, technique or maneuver also strikes every
  // Molhado creature touching the one it hit (and the ones touching those), and its user when the user is Molhado
  if ((type === "eletrico") && direct && isAttack && !ctx.conducted) await conductShock(actor, amount, ctx, attacker);
  return { damage: dmg, fromBarrier };
}

/** The Molhado creatures an electric blow reaches through the water, beyond the one it hit: each takes it too. */
async function conductShock(actor, amount, ctx, attacker) {
  const start = tokenFor(actor, ctx.token);
  const all = (canvas.scene?.tokens.contents ?? []).filter(t => t.actor);
  const reached = [];
  const seen = new Set(start ? [start] : []);
  const queue = start ? [start] : [];
  while (queue.length) {
    const cur = queue.shift();
    for (const o of all) {
      if (seen.has(o) || !has(o.actor, "molhado") || (squares(cur, o) > 1)) continue;
      seen.add(o);
      reached.push(o);
      queue.push(o);
    }
  }
  // The user, soaked, is shocked by its own electricity
  if (attacker && (attacker !== actor) && has(attacker, "molhado")) {
    const own = tokenFor(attacker, null);
    if (!reached.some(t => t.actor === attacker)) reached.push(own ?? { actor: attacker });
  }
  for (const t of reached) {
    if (t.actor === actor) continue;
    await report([F("GM.Auto.wetConduct", { name: who(t.actor), other: who(actor) })]);
    await applyDamage(t.actor, amount, { ...ctx, conducted: true, area: true, token: t.id ? t : null });
    await applyEffect(t.actor, "choque", 1, { source: attacker, token: t.id ? t : null, quiet: true });
  }
}

/** Choque: hit again by an attack, a Mente test (difficulty 12) or the held object falls. */
async function shockTest(actor, lines) {
  const { attributeValue } = await import("./rolls.mjs");
  const roll = await new Roll(`3d6 + ${attributeValue(actor, "mente")}`).evaluate();
  const passed = roll.total >= 12;
  if (passed) await gainMana(actor);
  lines.push(F(passed ? "GM.Auto.shockHold" : "GM.Auto.shockDrop", { name: who(actor), total: roll.total }));
}

/** Coral after it acted: half the time the spores stay dormant, half the time they go. */
async function coralSettle(actor, lines) {
  if (Math.random() < 0.5) lines.push(F("GM.Auto.coralStays", { name: who(actor) }));
  else {
    await setStacks(actor, "coral", 0);
    lines.push(F("GM.Auto.coralGone", { name: who(actor) }));
  }
}

/** Karma keeps what the character did since the last maintenance (harm, help). */
async function logDeed(actor, deed) {
  if (!has(actor, "karma") || actor.getFlag(SYSTEM_ID, `deeds.${deed}`)) return;
  await write(actor, { [`flags.${SYSTEM_ID}.deeds.${deed}`]: true });
}

/**
 * Healing (never past the maximum). ctx: { healer (Actor), source ("spell" | …), spellLevel, instant (Esmero adds
 * to instant healing; Regeneração is not), soul (the soul token of a Desalmado was the one healed), quiet }.
 */
export async function applyHealing(actor, amount, ctx = {}) {
  if (!actor) return 0;
  if (!actor.isOwner) return viaGM("applyHealing", actor, { amount, ctx });
  const healer = ctx.healer ?? ctx.attacker ?? ctx.source ?? null;
  if ((ctx.source === "spell") && ctx.spellLevel && REFLECTED_LEVELS.test(ctx.spellLevel) && has(actor, "reflexao") && healer && (healer !== actor) && !ctx.reflected) {
    await report([F("GM.Auto.reflected", { name: who(actor), caster: who(healer) })]);
    return applyHealing(healer, amount, { ...ctx, reflected: true, healer: actor });
  }
  const s = effectStacks(actor);
  let heal = Math.round(amount);
  if ((ctx.instant !== false) && s.esmero) heal += 2 * s.esmero;
  if ((ctx.source === "spell") && s.bolhamagica) heal -= 2 * s.bolhamagica;
  if (s.anticura) heal -= 5 * s.anticura;
  heal = Math.max(0, heal);
  if (s.anticura && !heal) await report([F("GM.Auto.antiHeal", { name: who(actor) })]);

  heal = Math.max(0, await filter("healIn", heal, actor, ctx));
  if (!heal && !s.desalmado) return 0;

  // Desalmado: body and soul must both be healed, and only the smaller healing counts for both
  if (s.desalmado && (ctx.instant !== false)) {
    const part = ctx.soul ? "soul" : "body";
    const other = ctx.soul ? "body" : "soul";
    const waiting = actor.getFlag(SYSTEM_ID, `souls.${other}`);
    if (waiting === undefined || waiting === null) {
      await actor.update({ [`flags.${SYSTEM_ID}.souls.${part}`]: heal });
      await report([F("GM.Auto.soulWait", { name: who(actor), n: heal, part: L(`GM.Auto.${part}`), other: L(`GM.Auto.${other}`) })]);
      return 0;
    }
    heal = Math.min(heal, waiting);
    await actor.update({ [`flags.${SYSTEM_ID}.-=souls`]: null });
    await report([F("GM.Auto.soulHealed", { name: who(actor), n: heal })]);
  }
  await actor.update({ "system.energia.value": Math.min(actor.system.energia.max, actor.system.energia.value + heal) });
  if (healer && (healer !== actor) && heal > 0) await logDeed(healer, "helped");
  if (heal > 0) await fire("healed", actor, heal, ctx);
  return heal;
}

/** Barreira (at most half the maximum Energia Vital); Bolha Mágica lowers the spells' barrier. */
export async function applyBarrier(actor, amount, ctx = {}) {
  if (!actor) return 0;
  if (!actor.isOwner) return viaGM("applyBarrier", actor, { amount, ctx });
  const giver = ctx.healer ?? ctx.attacker ?? ctx.source ?? null;
  if ((ctx.source === "spell") && ctx.spellLevel && REFLECTED_LEVELS.test(ctx.spellLevel) && has(actor, "reflexao") && giver && (giver !== actor) && !ctx.reflected) {
    await report([F("GM.Auto.reflected", { name: who(actor), caster: who(giver) })]);
    return applyBarrier(giver, amount, { ...ctx, reflected: true, healer: actor });
  }
  let value = Math.round(amount);
  value = await filter("barrierIn", value, actor, ctx);
  if ((ctx.source === "spell") && has(actor, "bolhamagica")) value -= 2 * has(actor, "bolhamagica");
  value = Math.max(0, value);
  await actor.update({ "system.barreira.value": Math.min(actor.system.barreira.max, actor.system.barreira.value + value) });
  if (giver && (giver !== actor) && value > 0) await logDeed(giver, "helped");
  if (value > 0) await fire("barrierGiven", actor, value, ctx);
  return value;
}

/* -------------------------------------------- */
/*  Mana                                        */
/* -------------------------------------------- */

/** Can this actor gain Mana now (Maldição and Desalmado forbid it)? */
export const canGainMana = actor => !(actor.system.efeitos?.semMana) && !CONFIG.GM?.noManaGain?.(actor);

/** One more point of Mana (up to the maximum), unless something forbids it. */
export async function gainMana(actor, n = 1) {
  if (!canGainMana(actor)) return false;
  const sys = actor.system;
  if (sys.mana.value >= sys.mana.max) return false;
  await write(actor, { "system.mana.value": Math.min(sys.mana.max, sys.mana.value + n) });
  return true;
}

/**
 * Spend Mana (a maneuver, a spell paid in Mana, an ability). Shanti lets the partner's Mana pay what is missing.
 * Returns false when there is not enough.
 */
export async function spendMana(actor, n) {
  if (!n) return true;
  const partner = await filter("manaPartner", null, actor);
  const own = Math.max(0, actor.system.mana.value);
  const other = partner ? Math.max(0, partner.system.mana.value) : 0;
  if (own + other < n) return false;
  let fromOwn = Math.min(own, n);
  // Shanti: with Mana on both sides, the one who spends says whose pays (user's request, 2026-12-08)
  if (other > 0) {
    const L = k => game.i18n.localize(k), F = (k, d) => game.i18n.format(k, d);
    const options = [];
    if (own >= n) options.push({ action: "own", label: F("GM.Ability.shanti.payOwn", { n }), default: true });
    if (other >= n) options.push({ action: "partner", label: F("GM.Ability.shanti.payPartner", { n, name: partner.name }) });
    if ((own > 0) && ((own < n) || (other < n))) options.push({ action: "split", label: F("GM.Ability.shanti.paySplit", { a: Math.min(own, n), b: n - Math.min(own, n), name: partner.name }) });
    let pick = options[0]?.action;
    if (options.length > 1) {
      pick = await foundry.applications.api.DialogV2.wait({
        window: { title: L("GM.Ability.shanti.name") }, classes: ["guerreirosmagicos", "gm-dialog"],
        content: `<p>${F("GM.Ability.shanti.payAsk", { n })}</p>`, buttons: options, rejectClose: false
      }).catch(() => null);
      if (!pick) return false;
    }
    fromOwn = (pick === "partner") ? 0 : ((pick === "own") ? n : Math.min(own, n));
  }
  if (fromOwn) await write(actor, { "system.mana.value": actor.system.mana.value - fromOwn });
  if (n > fromOwn) await write(partner, { "system.mana.value": partner.system.mana.value - (n - fromOwn) });
  return true;
}

/* -------------------------------------------- */
/*  Actions                                     */
/* -------------------------------------------- */

/** Is it this actor's turn in the running combat (outside a combat, it always is)? */
export function ownTurn(actor) {
  const combat = game.combat;
  if (!combat?.started || !combat.combatants.some(c => c.actor === actor)) return true;
  return combat.combatant?.actor === actor;
}

/**
 * Before an action (kind "attack" for a weapon's basic attack, "spell", "maneuver"): returns false when an effect
 * forbids it. info: { damaging, verbal, reach, item }.
 */
export async function beginAction(actor, kind, info = {}) {
  if (!actor) return true;
  const s = effectStacks(actor);
  const name = actor.name;
  const no = key => { ui.notifications.warn(F(key, { name })); return false; };
  // The Manutenção: nobody acts (reactions included)
  const combat = game.combat;
  if (combat?.started && (combat.round >= 1) && (combat.turn === null) && combat.turns.length && combat.combatants.some(c => c.actor === actor)) return no("GM.Maintenance.noAct");
  if (s.morto) return no("GM.Auto.noActDead");
  if (s.inconsciente) return no("GM.Auto.noActDown");
  if (s.sono) return no("GM.Auto.noActAsleep");
  if (s.perdido) return no("GM.Auto.noActLost");
  if (s.exaurido && ((kind === "spell") || (kind === "maneuver"))) return no("GM.Auto.noActExhausted");
  if (s.congelado) return no("GM.Auto.noActFrozen");
  if (s.desabilitado) return no("GM.Auto.noActDisabled");
  if (s.transformado && ["attack", "spell", "maneuver"].includes(kind)) return no("GM.Auto.noActTransformed");
  if (s.pacificado && ((kind === "attack") || info.damaging)) return no("GM.Auto.noActPacified");
  if (actor.system.efeitos?.pedra) return no("GM.Auto.noActStone");
  const outOfTurn = !ownTurn(actor);
  if (s.sonolento && outOfTurn) return no("GM.Auto.noActSleep");
  if ((kind === "attack") && s.plasma) return no("GM.Auto.noActPlasma");
  if ((kind === "spell") && s.silencio) return no("GM.Auto.noActSilence");
  if ((kind === "attack") && outOfTurn && s.desorientar) return no("GM.Auto.noActDisoriented");
  // Fliers fight fliers without landing, and a rider of a flying mount flies with it (user's rule, 2026-12-14)
  const airFight = () => { const ts = [...(game.user?.targets ?? [])].map(t => t.actor).filter(Boolean); return ts.length && ts.every(t => has(t, "voador")); };
  if ((kind === "attack") && s.voador && (((info.reach ?? 1) <= 1) || outOfTurn) && !airFight() && !actor.getFlag(SYSTEM_ID, "montadoEm")) {
    const leave = await foundry.applications.api.DialogV2.confirm({ classes: ["guerreirosmagicos", "gm-dialog"],
      window: { title: EFFECTS.voador.name }, content: `<p>${F("GM.Auto.leaveFlight", { name: escape(name) })}</p>`, rejectClose: false
    });
    if (!leave) return false;
    await setStacks(actor, "voador", 0);
  }

  // The actions of the turn
  if (!(await filter("spendAction", true, actor, kind, info))) return false;

  // What an action sets off
  const lines = [];
  if (actor.getFlag(SYSTEM_ID, "postura")) await write(actor, { [`flags.${SYSTEM_ID}.-=postura`]: null });
  if (s.invisivel && !(await filter("keepInvisible", false, actor, kind, info))) {
    await setStacks(actor, "invisivel", 0);
    lines.push(F("GM.Auto.seenActing", { name: who(actor) }));
  }
  if (s.sangramento) await write(actor, { [`flags.${SYSTEM_ID}.esforcos`]: (actor.getFlag(SYSTEM_ID, "esforcos") ?? 0) + 1 });
  if (s.petrificacao && !actor.system.efeitos?.pedra) {
    const left = (effectOf(actor, "petrificacao")?.getFlag(SYSTEM_ID, "contador") ?? s.petrificacao) - 1;
    if (left <= 0) {
      await onLand(actor, "petrificacao", 1, { stone: true }, lines);
      lines.push(F("GM.Auto.petrified", { name: who(actor) }));
    } else {
      await setStacks(actor, "petrificacao", left, { flags: { contador: left } });
      lines.push(F("GM.Auto.petrifyCount", { name: who(actor), n: left }));
    }
  }
  if (s.coral && !info.damaging) {
    lines.push(F("GM.Auto.coralStone", { name: who(actor) }));
    await setStacks(actor, "petrificacao", 1, { flags: { contador: 0, pedra: true }, suffix: ` (${L("GM.Auto.stone")})` });
    await coralSettle(actor, lines);
  }
  if ((kind === "spell") && info.item) {
    const used = new Set(actor.getFlag(SYSTEM_ID, "magiasUsadas") ?? []);
    if (!used.has(info.item.id)) await write(actor, { [`flags.${SYSTEM_ID}.magiasUsadas`]: [...used, info.item.id] });
  }
  if ((kind === "attack") && s.ignicao) lines.push(F("GM.Auto.ignitionAttack", { name: who(actor) }));
  await report(lines);
  await fire("action", actor, kind, info);
  return true;
}

/* -------------------------------------------- */
/*  Maintenance                                 */
/* -------------------------------------------- */

/**
 * The maintenance at the start of a round, done by the active GM for every character in the combat: Queimadura burns,
 * Ignição costs 10 Energia Vital, Sangramento bleeds for every effort, Regeneração heals, Álgido raises the Barreira,
 * Karma judges, Escravo receives its order; then every effect that lasts loses a stack (Gelo Negro holds Geladura and
 * Congelado). On even rounds every combatant gains 1 Mana.
 */
export async function maintenance(combat) {
  const actors = [...new Set(combat.combatants.map(c => c.actor).filter(a => a?.type === "character"))];
  const lines = [];
  const even = (combat.round % 2) === 0;
  for (const actor of actors) {
    const stacks = effectStacks(actor);
    const parts = [];
    const burn = (stacks.queimadura ?? 0) + (actor.system.efeitos?.ignicao ? 10 : 0);
    if (burn) {
      const { damage } = await applyDamage(actor, burn, { source: "dot", type: "calor", quiet: true });
      parts.push(F("GM.Maintenance.burn", { n: damage }));
    }
    const efforts = actor.getFlag(SYSTEM_ID, "esforcos") ?? 0;
    if (stacks.sangramento && efforts) {
      const { damage } = await applyDamage(actor, efforts * stacks.sangramento, { source: "dot", type: "fisico", quiet: true });
      parts.push(F("GM.Maintenance.bleed", { n: damage, e: efforts }));
    }
    if (efforts) await actor.unsetFlag(SYSTEM_ID, "esforcos");
    if (stacks.fogoselvagem) {
      const { damage } = await applyDamage(actor, 3 * stacks.fogoselvagem, { source: "dot", type: "calor", quiet: true });
      parts.push(F("GM.Maintenance.wildfire", { n: damage }));
      await wildfireSpread(actor);
    }
    if (stacks.regeneracao) {
      await applyHealing(actor, stacks.regeneracao, { instant: false });
      parts.push(F("GM.Maintenance.regen", { n: stacks.regeneracao }));
    }
    if (stacks.algido) {
      await applyBarrier(actor, stacks.algido);
      parts.push(F("GM.Maintenance.barrier", { n: stacks.algido }));
    }
    if (stacks.karma) parts.push(await judgeKarma(actor));
    else if (actor.getFlag(SYSTEM_ID, "deeds")) await actor.unsetFlag(SYSTEM_ID, "deeds");
    if (stacks.escravo) await slaveOrder(actor);
    await fire("maintenance", actor, parts, combat);
    // Effects that last lose a stack (states stay until removed)
    for (const effect of actor.effects.contents) {
      const id = [...(effect.statuses ?? [])][0];
      if (!id || !EFFECTS[id] || ((EFFECTS[id].kind === "state") && !EFFECTS[id].decays) || frozenLock(actor, id)) continue;
      if (await filter("keepStack", false, actor, id)) continue;
      await setStacks(actor, id, stacksOf(effect) - 1);
    }
    if (even && await gainMana(actor)) parts.push(L("GM.Maintenance.mana"));
    if (parts.length) lines.push(`<li><strong>${escape(actor.name)}</strong>: ${parts.join(", ")}</li>`);
  }
  await fire("roundStart", combat);
  const title = F(even ? "GM.Maintenance.titleEven" : "GM.Maintenance.title", { round: combat.round });
  // Everyone sees it: it is the phase of the round where nobody acts
  return ChatMessage.create({
    content: `<div class="gm-card gm-card--maintenance"><header><div><small>${L("GM.Maintenance.label")}</small><h3>${title}</h3></div></header><p class="gm-maint-note">${L("GM.Maintenance.phase")}</p>${lines.length ? `<ul>${lines.join("")}</ul>` : `<p>${L("GM.Maintenance.nothing")}</p>`}</div>`
  });
}

/** Fogo Selvagem: the flames jump, 1 Queimadura to every creature next to the burning one. */
export async function wildfireSpread(actor) {
  const mine = tokenFor(actor);
  if (!mine) return;
  for (const other of canvas.scene?.tokens.contents ?? []) {
    if (!other.actor || (other.actor === actor) || !adjacent(mine, other) || other.actor.getFlag(SYSTEM_ID, "summon")?.object) continue;
    await applyEffect(other.actor, "queimadura", 1, { token: other, quiet: true });
  }
}

/**
 * Karma: harm done burns (2d8 + Potência × 2 of the caster), help given heals (2d8 + Potência); both, it burns;
 * neither, nothing happens and the caster gets the resources back. Then Karma ends.
 */
async function judgeKarma(actor) {
  const deeds = actor.getFlag(SYSTEM_ID, "deeds") ?? {};
  const origin = effectOf(actor, "karma")?.getFlag(SYSTEM_ID, "origin");
  const caster = (origin && fromUuidSync(origin)) || actor;
  const pot = caster.system?.atributos?.potencia?.total ?? 0;
  let text;
  if (deeds.harmed) {
    const roll = await new Roll(`2d8 + ${pot * 2}`).evaluate();
    await applyDamage(actor, roll.total, { source: "dot", type: "magico", quiet: true });
    text = F("GM.Maintenance.karmaHarm", { n: roll.total });
  } else if (deeds.helped) {
    const roll = await new Roll(`2d8 + ${pot}`).evaluate();
    await applyHealing(actor, roll.total, { instant: false });
    text = F("GM.Maintenance.karmaHelp", { n: roll.total });
  } else {
    text = F("GM.Maintenance.karmaNeutral", { caster: escape(caster.name) });
    const refund = effectOf(actor, "karma")?.getFlag(SYSTEM_ID, "custo") ?? 0;
    if (refund && caster.system?.mana) await write(caster, { "system.mana.value": Math.min(caster.system.mana.max, caster.system.mana.value + refund) });
  }
  await actor.unsetFlag(SYSTEM_ID, "deeds");
  await setStacks(actor, "karma", 0);
  return text;
}

/**
 * Escravo: at the maintenance the one who controls picks one of the slave's spells already seen in a combat and the
 * slave casts it (or resists, paying the cost and losing the action). One order, then the effect ends.
 */
async function slaveOrder(actor) {
  const origin = effectOf(actor, "escravo")?.getFlag(SYSTEM_ID, "origin");
  const master = origin ? fromUuidSync(origin) : null;
  const used = new Set(actor.getFlag(SYSTEM_ID, "magiasUsadas") ?? []);
  const spells = actor.items.filter(i => (i.type === "magia") && used.has(i.id));
  const buttons = spells.map(i => `<button type="button" data-gm-action="slaveOrder" data-item-id="${i.id}"><i class="fa-solid fa-hand-sparkles"></i> ${escape(i.name)}</button>`).join("");
  const owners = master ? game.users.filter(u => master.testUserPermission(u, "OWNER")).map(u => u.id) : [];
  return ChatMessage.create({
    content: `<div class="gm-card gm-card--auto"><header><div><small>${EFFECTS.escravo.name}</small><h3>${F("GM.Auto.slaveTitle", { name: escape(actor.name) })}</h3></div></header>
      <p>${spells.length ? F("GM.Auto.slavePick", { master: escape(master?.name ?? "—") }) : L("GM.Auto.slaveNone")}</p>
      ${buttons ? `<div class="gm-card__buttons">${buttons}</div>` : ""}
      <div class="gm-card__buttons"><button type="button" data-gm-action="slaveResist"><i class="fa-solid fa-hand-fist"></i> ${L("GM.Auto.slaveResist")}</button></div></div>`,
    whisper: [...new Set([...game.users.filter(u => u.isGM).map(u => u.id), ...owners, ...game.users.filter(u => actor.testUserPermission(u, "OWNER")).map(u => u.id)])],
    flags: { [SYSTEM_ID]: { kind: "slave", actorUuid: actor.uuid, masterUuid: master?.uuid ?? null } }
  });
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

/**
 * A status turned on from the token HUD goes through applyEffect (1 stack, with every rule). Effects coming and going
 * switch Tocha's light, Ímpeto's second turn and Desalmado's soul on and off (done by the active GM).
 */
export function registerEffectHooks() {
  Hooks.on("preCreateActiveEffect", (effect, data, options) => {
    const id = [...(effect.statuses ?? [])][0];
    if (!id || !EFFECTS[id] || options.gmPiped || effect.getFlag(SYSTEM_ID, "stacks") || !(effect.parent instanceof Actor)) return;
    const actor = effect.parent;
    applyEffect(actor, id, 1, { token: canvas.tokens?.controlled.find(t => t.actor === actor)?.document ?? null });
    return false;
  });
  const toggle = (effect, on) => {
    if ((game.users.activeGM?.isSelf !== true) || !(effect.parent instanceof Actor)) return;
    const actor = effect.parent;
    const statuses = effect.statuses ?? new Set();
    if (statuses.has("tocha")) setTorch(actor, on && !!has(actor, "tocha"));
    if (statuses.has("impeto")) setImpeto(actor, on && !!has(actor, "impeto"));
    if (statuses.has("desalmado")) setSoul(actor, on && !!has(actor, "desalmado"));
  };
  Hooks.on("createActiveEffect", effect => toggle(effect, true));
  Hooks.on("deleteActiveEffect", effect => toggle(effect, false));
}

/**
 * Desalmado: the soul becomes a token of its own next to the body (half transparent). Damaging either hurts both
 * (it is the same character); healing must reach both, and only the smaller healing counts.
 */
async function setSoul(actor, on) {
  const scene = canvas?.scene;
  if (!scene) return;
  const souls = scene.tokens.filter(t => t.getFlag(SYSTEM_ID, "soulOf") === actor.uuid);
  if (!on) {
    if (souls.length) await scene.deleteEmbeddedDocuments("Token", souls.map(t => t.id));
    await actor.unsetFlag(SYSTEM_ID, "souls");
    return;
  }
  const body = tokensOf(actor)[0];
  if (!body || souls.length) return;
  const data = body.toObject();
  delete data._id;
  Object.assign(data, {
    name: F("GM.Auto.soulName", { name: body.name }), x: body.x + canvas.grid.size, alpha: 0.5,
    actorLink: true, actorId: actor.id, flags: { ...(data.flags ?? {}), [SYSTEM_ID]: { soulOf: actor.uuid } }
  });
  await scene.createEmbeddedDocuments("Token", [data]);
}

/** Combat: Mana starts empty, and every new round begins with the maintenance. */
export function registerCombatHooks() {
  Hooks.on("combatStart", async combat => {
    if (game.users.activeGM?.isSelf !== true) return;
    const actors = new Set(combat.combatants.map(c => c.actor).filter(a => (a?.type === "character") && a.system.mana.value));
    for (const actor of actors) await actor.update({ "system.mana.value": 0 });
    if (actors.size) ui.notifications.info(F("GM.Pool.manaReset", { n: actors.size }));
    await fire("combatStart", combat);
  });
  Hooks.on("deleteCombat", combat => {
    if (game.users.activeGM?.isSelf === true) fire("combatEnd", combat);
  });
  // Once per round reached (going back a round and forward again does not repeat it)
  const done = new Map();
  Hooks.on("updateCombat", (combat, changed) => {
    if (game.users.activeGM?.isSelf !== true) return;
    if (!("round" in changed) || (combat.round < 2) || ((done.get(combat.id) ?? 0) >= combat.round)) return;
    done.set(combat.id, combat.round);
    maintenance(combat);
  });
  // A combatant added while having Ímpeto gets its second turn
  Hooks.on("createCombatant", combatant => {
    if ((game.users.activeGM?.isSelf !== true) || combatant.getFlag(SYSTEM_ID, "impeto")) return;
    if (combatant.actor && has(combatant.actor, "impeto")) setImpeto(combatant.actor, true);
  });
}
