/**
 * The grid side of the effects: distances in squares (a diagonal counts as 2, the rule of the table), adjacency, the
 * pushes of Medo / Fedorento (doubled by Leveza), the movement that Fedorento, Enraizado, Congelado and the stone of
 * Petrificação forbid, the light of Tocha and the second turn of Ímpeto.
 */
import { SIZE_RULES, SYSTEM_ID } from "./config.mjs";
import { effectStacks } from "./data.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);

/** The cells a token covers at a position (x, y in pixels; defaults to where it is). */
export function cellsOf(doc, x = doc.x, y = doc.y) {
  const size = canvas.grid.size;
  const c0 = Math.round(x / size);
  const r0 = Math.round(y / size);
  return { c0, r0, c1: c0 + Math.max(1, Math.round(doc.width)) - 1, r1: r0 + Math.max(1, Math.round(doc.height)) - 1 };
}

/** The gap between two ranges of cells (0 = touching or overlapping). */
const gap = (a0, a1, b0, b1) => Math.max(0, b0 - a1 - 1, a0 - b1 - 1);

/**
 * Distance in squares between two tokens, counting a diagonal as 2 (orthogonal steps): next to each other on a side
 * is 1, on a corner is 2.
 */
export function squares(a, b, posA = null, posB = null) {
  const A = cellsOf(a, posA?.x ?? a.x, posA?.y ?? a.y);
  const B = cellsOf(b, posB?.x ?? b.x, posB?.y ?? b.y);
  const overlapC = !(A.c1 < B.c0 || B.c1 < A.c0);
  const overlapR = !(A.r1 < B.r0 || B.r1 < A.r0);
  const dc = overlapC ? 0 : gap(A.c0, A.c1, B.c0, B.c1) + 1;
  const dr = overlapR ? 0 : gap(A.r0, A.r1, B.r0, B.r1) + 1;
  return dc + dr;
}

/** Adjacent: side by side. A diagonal counts as 2 squares, so a corner is NOT adjacent (the GM's answer G1). */
export function adjacent(a, b) {
  return (a !== b) && (squares(a, b) <= 1);
}

/** The tokens of the scene (documents) of an actor. */
export const tokensOf = actor => ((canvas?.scene && actor?.getActiveTokens) ? actor.getActiveTokens(false, true) : []);

/** A neutral token is on nobody's side: neither an ally nor a foe (the GM's answer C18). */
export const isNeutral = t => t?.disposition === CONST.TOKEN_DISPOSITIONS.NEUTRAL;
/** Two tokens on the same side (both friendly, both hostile…). */
export const allies = (a, b) => !!a && !!b && (a !== b) && (a.disposition === b.disposition) && !isNeutral(a);
/** Two tokens on opposite sides. */
export const foes = (a, b) => !!a && !!b && (a !== b) && (a.disposition !== b.disposition) && !isNeutral(a) && !isNeutral(b);

/** Every token of the scene. */
const sceneTokens = () => canvas?.scene?.tokens?.contents ?? [];

/**
 * Would a token standing at (x, y) be orthogonally next to a Fedorento ally (or, being Fedorento itself, next to an
 * ally)? Diagonals count as 2 squares, so they are allowed.
 */
export function stinkBlock(doc, x, y) {
  const meStinks = !!effectStacks(doc.actor).fedorento;
  for (const other of sceneTokens()) {
    if ((other === doc) || !allies(doc, other) || !other.actor) continue;
    if (!meStinks && !effectStacks(other.actor).fedorento) continue;
    if (squares(doc, other, { x, y }) === 1) return other;
  }
  return null;
}

/** What stops this actor's token from moving on its own (Enraizado, Congelado, the stone of Petrificação). */
export function moveBlock(actor) {
  const stacks = effectStacks(actor);
  if (stacks.enraizado) return "enraizado";
  if (stacks.congelado) return "congelado";
  if (stacks.agarrado) return "agarrado";
  if (stacks.morto) return "morto";
  if (stacks.inconsciente) return "inconsciente";
  if (stacks.sono) return "sono";
  if (stacks.perdido) return "perdido";
  if (stacks.desabilitado) return "desabilitado";
  if (actor.system?.efeitos?.pedra) return "petrificacao";
  return null;
}

/** The Foundry regions that make a point of the scene difficult to cross ("modifyMovementCost", or named so). */
export function difficultAt(point, scene = canvas?.scene) {
  // Areas of spells that make the ground difficult (Névoa Fétida, Veneno Escarlate: zones with `difficult`)
  const gs = scene?.grid?.size ?? 100;
  const pc = Math.floor(point.x / gs);
  const pr = Math.floor(point.y / gs);
  for (const z of scene?.getFlag?.(SYSTEM_ID, "zones") ?? []) {
    if (!z.difficult) continue;
    if (z.cells ? z.cells.some(c => (c.c === pc) && (c.r === pr)) : ((pc >= z.rect.c0) && (pc < z.rect.c0 + z.rect.w) && (pr >= z.rect.r0) && (pr < z.rect.r0 + z.rect.h))) return "terra";
  }
  for (const region of scene?.regions ?? []) {
    const cost = region.behaviors?.find(b => (b.type === "modifyMovementCost") && !b.disabled);
    const named = /terreno dif[ií]cil|[aá]gua|\brio\b|\blago\b|\bmar\b/i.test(region.name ?? "");
    const hard = cost ? (Number(cost.system?.difficulties?.walk ?? 1) > 1) : named;
    if (!hard) continue;
    try {
      if (region.testPoint({ ...point, elevation: region.elevation?.bottom ?? 0 })) return /[aá]gua|\brio\b|\blago\b|\bmar\b/i.test(region.name ?? "") ? "agua" : "terra";
    } catch(err) { continue; }
  }
  return null;
}
/** Does this actor ignore the cost of that terrain? */
export function ignoresTerrain(actor, terrain) {
  const s = effectStacks(actor);
  if (s.voador || s.subterraneo) return true;
  return !!CONFIG.GM?.surefoot?.some(fn => { try { return fn(actor, terrain); } catch(err) { return false; } });
}

/** A cell is free when no other token stands on it. */
function cellFree(doc, x, y) {
  const me = cellsOf(doc, x, y);
  return !sceneTokens().some(o => (o !== doc) && (() => {
    const B = cellsOf(o);
    return !(me.c1 < B.c0 || B.c1 < me.c0 || me.r1 < B.r0 || B.r1 < me.r0);
  })());
}

/**
 * Push a token `n` squares away from a point (Medo: 2 from the one who scared; Fedorento: 1 from the smelly one).
 * Leveza doubles it. It goes square by square and stops at walls and at other tokens.
 */
export async function pushAway(doc, from, n) {
  if (!doc?.object || !n) return 0;
  if (effectStacks(doc.actor).leveza) n *= 2;
  n -= SIZE_RULES[doc.actor?.system?.details?.tamanho]?.push ?? 0;
  if (n <= 0) return 0;
  const size = canvas.grid.size;
  const me = doc.object.center;
  const dx = Math.sign(Math.round((me.x - from.x) / size));
  const dy = Math.sign(Math.round((me.y - from.y) / size));
  if (!dx && !dy) return 0;
  let { x, y } = doc;
  let moved = 0;
  for (let i = 0; i < n; i++) {
    const nx = x + (dx * size);
    const ny = y + (dy * size);
    const origin = doc.object.getCenterPoint({ x, y });
    const dest = doc.object.getCenterPoint({ x: nx, y: ny });
    let hit = false;
    try { hit = doc.object.checkCollision(dest, { origin, type: "move", mode: "any" }); } catch(err) { hit = false; }
    if (hit || !cellFree(doc, nx, ny)) break;
    x = nx;
    y = ny;
    moved++;
  }
  if (moved) {
    await doc.update({ x, y }, { gmForced: true, animate: true });
    // Foundry 14 commits the position as the movement plays: wait for it, so the next push sees where it stands
    for (let i = 0; (i < 40) && ((doc.x !== x) || (doc.y !== y)); i++) await new Promise(r => setTimeout(r, 50));
  }
  return moved;
}

/** Push a token away so that it is not orthogonally next to `from` (Fedorento: allies step 1 away). */
export async function stepAwayFrom(doc, fromDoc) {
  return pushAway(doc, fromDoc.object.center, 1);
}

/** Tocha: dim light of 3 squares (half the old 6, and weak: user's rule, 2026-12-14) on the actor's tokens, the old light kept. */
export async function setTorch(actor, on) {
  const distance = canvas?.scene?.grid?.distance ?? 1.5;
  for (const doc of tokensOf(actor)) {
    const saved = doc.getFlag(SYSTEM_ID, "torchSaved");
    if (on && !saved) {
      await doc.update({
        [`flags.${SYSTEM_ID}.torchSaved`]: { bright: doc.light.bright, dim: doc.light.dim, color: doc.light.color, alpha: doc.light.alpha },
        "light.bright": 0, "light.dim": 3 * distance, "light.color": "#ffb45a", "light.alpha": 0.25
      });
    } else if (!on && saved) {
      await doc.update({
        "light.bright": saved.bright, "light.dim": saved.dim, "light.color": saved.color, "light.alpha": saved.alpha,
        [`flags.${SYSTEM_ID}.-=torchSaved`]: null
      });
    }
  }
}

/** Ímpeto: the actor acts twice in the round, the second time at half its initiative. */
export async function setImpeto(actor, on) {
  for (const combat of game.combats.contents) {
    const mine = combat.combatants.filter(c => c.actor === actor);
    const extra = mine.filter(c => c.getFlag(SYSTEM_ID, "impeto"));
    const main = mine.find(c => !c.getFlag(SYSTEM_ID, "impeto"));
    if (on && main && !extra.length) {
      await combat.createEmbeddedDocuments("Combatant", [{
        actorId: main.actorId, tokenId: main.tokenId, sceneId: main.sceneId, name: `${main.name} (${L("GM.Auto.impetoTurn")})`,
        initiative: (main.initiative === null) ? null : Math.floor(main.initiative / 2), [`flags.${SYSTEM_ID}.impeto`]: true
      }]);
    } else if (!on && extra.length) await combat.deleteEmbeddedDocuments("Combatant", extra.map(c => c.id));
  }
}

/** Movement rules: on the client that moves, before the move happens. */
export function registerGridHooks() {
  // Every map counts a diagonal as two squares (table rule; user's request, 2026-12-08): Foundry's rulers and the
  // movement measure the same way the system does
  Hooks.once("ready", () => {
    const want = CONST.GRID_DIAGONALS.RECTILINEAR;
    if (game.user.isGM && (game.settings.get("core", "gridDiagonals") !== want)) game.settings.set("core", "gridDiagonals", want);
  });
  Hooks.on("preMoveToken", (doc, movement, operation) => {
    if (operation?.gmForced || !doc.actor) return;
    const block = moveBlock(doc.actor);
    if (block) {
      ui.notifications.warn(F("GM.Auto.cantMove", { name: doc.name, effect: CONFIG.GM.EFFECTS[block]?.name ?? block }));
      return false;
    }
    const dest = movement.destination ?? {};
    const x = dest.x ?? doc.x;
    const y = dest.y ?? doc.y;
    const stink = stinkBlock(doc, x, y);
    if (stink) {
      ui.notifications.warn(F("GM.Auto.stinkBlock", { name: doc.name, other: stink.name }));
      return false;
    }
  });

  // Ímpeto's second turn follows the initiative of the first
  Hooks.on("updateCombatant", (combatant, changed) => {
    if ((game.users.activeGM?.isSelf !== true) || !("initiative" in changed) || combatant.getFlag(SYSTEM_ID, "impeto")) return;
    const extra = combatant.combat?.combatants.find(c => c.getFlag(SYSTEM_ID, "impeto") && (c.actor === combatant.actor));
    if (extra && (combatant.initiative !== null)) extra.update({ initiative: Math.floor(combatant.initiative / 2) });
  });
}
