/**
 * Every spell of the compendium, automated (request of 2026-11-28: all of them, 100%). A spell is found by its name
 * (`spellKey`); casting it runs the Disciplina test (rolls.mjs) and, when it comes out, resolves it here at once: who
 * it hits (the user's targets, an area around a target or the caster, a cone, a line, a clicked cell), the rolls, the
 * damage, healing, barrier and effects through the pipelines, and what stays behind (zones on the scene, summoned
 * tokens, marks on characters that act later: at the start of a round, at a turn, at an action, when damaged…).
 * When targets are missing it warns and the casting card keeps a "Resolver" button.
 */
import { SYSTEM_ID } from "./config.mjs";
import { CHAT_ACTIONS, EFFECTS, ATTACK_TARGET_MODS, SPELL_RUN, applyDamage, applyEffect, applyHealing, beginAction, effectOf, filter, gainMana, onTrigger, push, report, resist, setStacks, spendMana, wildfireSpread, write } from "./effects.mjs";
import { actorOfToken, attributeValue, critOf, isCritHit, moreDice, rollAttack, spellKey, tokenOfActor, asSpellItem } from "./rolls.mjs";
import { adjacent, allies, squares, tokensOf } from "./grid.mjs";
import {
  Cast, F, L, ZONES, askDirection, askNumber, askText, boxAround, boxAt, cellCenter, cellFree, cellOf, chebyshev, choose, clearMark, coneCells,
  covers, createZone, deleteZone, despawn, dirTo, escape, freeCellsAround, has, isNight, isRaining, kind, lineCells, markOf, payResources,
  pathCells, pickCell, pickFrom, plain, pullToward, random, rectCells, registerEngineOps, round, sameHeritage, sceneActors, sceneTokens,
  setLight, setMark, squaresToCell, summon, summons, tokensOn, updateZone, who, zoneCells, zones, applyPendingDamage, pickArea, arcanoColor, coneFrom, crossCells
} from "./spell-engine.mjs";
import { handsOf } from "./weapons.mjs";
import { durabilityOf, wear, wears } from "./forja.mjs";
import { difficultAt } from "./grid.mjs";
import { effectStacks } from "./data.mjs";
import { boundsOf as boundsOfCells } from "./spell-engine.mjs";
import { catOf } from "./masteries.mjs";
import { easeExtra, hasType } from "./monstros-data.mjs";
import { gmOp, registerGMOp } from "./effects.mjs";

/** key → { run(C), acts: { act: fn(C, message) }, publicActs, canCast(actor, item), castMods(mods, actor, item) }. */
const SPELLS = {};
const def = (name, spec) => { SPELLS[plain(name)] = spec; };

/** The effects that are not magic (Apagar and Desvelar leave them alone). */
const MUNDANE = ["voador", "montado", "desavisado", "flanqueado", "subterraneo", "submergido", "elite", "boss"];
const isMagic = id => EFFECTS[id] && !MUNDANE.includes(id);
const statusOf = e => [...(e.statuses ?? [])][0];
const simple = e => { const d = EFFECTS[statusOf(e)]; return (d?.kind === "neg") && !d.complex; };
const negatives = actor => actor.effects.contents.filter(e => EFFECTS[statusOf(e)]?.kind === "neg").sort((a, b) => (b._stats?.createdTime ?? 0) - (a._stats?.createdTime ?? 0));
const positives = actor => actor.effects.contents.filter(e => { const s = statusOf(e); return EFFECTS[s] && ((EFFECTS[s].kind === "pos") || ["gaia", "graca", "veu", "invisivel", "reflexao"].includes(s)); });
const actorOf = tok => actorOfToken(tok);
const gridDistance = () => canvas?.scene?.grid?.distance ?? 1.5;
/** Round at which something that lasts n rounds ends (0 = never, outside combat). */
const untilIn = n => (round() ? round() + n : null);
/** A foe of the caster's side within some squares of the caster. */
const foesNear = (C, n) => sceneTokens().filter(t => C.foe(t) && C.token && (squares(C.token, t) <= n));
const victimsNear = (C, n) => sceneTokens().filter(t => (t !== C.token) && C.victim(t) && C.token && (squares(C.token, t) <= n));
const friendsNear = (C, n) => sceneTokens().filter(t => C.friend(t) && C.token && (squares(C.token, t) <= n));
/** One target (warns when there is none). */
const one = (C, opts = {}) => C.aim({ ...opts, max: 1 })?.[0] ?? null;
/**
 * Where an area goes, placed by hand: its shape follows the mouse (in the arcano's color) and a click sets it, within
 * reach of the caster (user's request, 2026-12-14). `rectOf(cell)` gives the area around the cell under the mouse.
 */
async function areaFor(C, range, rectOf, hint = L("GM.Spell.placeArea")) {
  const r = await pickArea({ rectOf, hint, color: arcanoColor(C.arcano), from: C.token, range: C.token ? C.far(range) : null });
  return r?.rect ?? null;
}
/**
 * An N×N area placed by hand around the cell under the mouse (every spell that names an area, user's request of
 * 2026-12-15): the caster sees it and picks where it lands before it is cast. Returns the centre cell, or null.
 */
async function boxFor(C, range, n, hint = L("GM.Spell.placeArea")) {
  const r = await pickArea({ rectOf: cell => boxAt(cell, n), hint, color: arcanoColor(C.arcano), from: C.token, range: C.token ? C.far(range) : null });
  return r?.cell ?? null;
}
/** An area that is not a rectangle (a cross, a cone), placed by hand: { cell, cells, rect } or null. */
const shapeFor = (C, range, cells, hint = L("GM.Spell.placeArea")) =>
  pickArea({ cellsOf: cells, hint, color: arcanoColor(C.arcano), from: C.token, range: (range && C.token) ? C.far(range) : null });
/**
 * Peste Ígnea and Vazio Congelante (user's rule, 2026-12-21): a cross placed by hand — the main target and everyone beside
 * it. One casting, one difficulty: each of them tests Corpo against the casting's total (no hit against each Defesa) and
 * the ones that fail are returned. A critical casting or a Pedra dos Arcanos lets nobody test.
 */
async function crossVictims(C, range) {
  const area = await shapeFor(C, range, crossCells, L("GM.Spell.placeCross"));
  if (!area) return null;
  C.lastArea = area;
  const list = await C.spare(tokensOn(area.cells, x => (x !== C.token) && !kind.object(actorOf(x)) && C.victim(x)));
  if (!list.length) {
    C.note(L("GM.Spell.noneInArea"));
    return [];
  }
  const dc = await C.accuracy();
  if (C.crit || C.gem) return list;
  const out = [];
  for (const t of list) {
    const { passed } = await resist(actorOf(t), "corpo", dc, null, { source: C.caster, sourceToken: C.token, label: C.name, via: "spell", arcano: C.arcano });
    C.note(F(passed ? "GM.Spell.crossResisted" : "GM.Spell.crossFailed", { name: escape(t.name), dc }));
    if (!passed) out.push(t);
  }
  return out;
}
/** The main target and the ones beside it (adjacent, or within n squares) that pass a test: allies or foes of the caster. */
function around(C, t, n, side) {
  const ok = side === "friend" ? (x => C.friend(x)) : (x => C.foe(x) && C.victim(x));
  return sceneTokens().filter(x => (x !== t) && ((side === "friend") || (x !== C.token)) && ok(x) && !kind.object(actorOf(x)) && ((n === 1) ? adjacent(t, x) : (squares(t, x) <= n)));
}
/** The main target and its allies in the N×N block around it (Liturgia, Surto Mental, Antares). */
const blockFriends = (C, t, n) => [t, ...tokensOn(rectCells(boxAround(t, n)), x => (x !== t) && C.friend(x) && !kind.object(actorOf(x)))];
/** A straight line of n squares from the caster toward the mouse, placed by hand. */
const lineFor = (C, n) => shapeFor(C, null, cell => lineCells(cellOf(C.token), dirTo(cellOf(C.token), cell), n), L("GM.Spell.placeLine"));
/** The cell of the aimed target, or one clicked within reach. */
async function cellFor(C, range, hint = L("GM.Spell.pickCell")) {
  const t = C.targets()[0];
  if (t && C.within(t, range)) return cellOf(t);
  const cell = await pickCell(hint);
  if (!cell) return null;
  if (C.token && (squaresToCell(C.token, cell) > C.far(range))) {
    ui.notifications.warn(F("GM.Spell.cellTooFar", { n: C.far(range) }));
    return null;
  }
  return cell;
}
/** The direction toward the first target, or asked. */
const aimDir = async C => {
  const t = C.targets()[0];
  return (t && C.token && t !== C.token) ? dirTo(C.token, t) : askDirection(C.name);
};
/** The cells of a short wall across the line from the caster to a cell: the cell and `side` cells to each side. */
function acrossCells(C, cell, side, horizontal = null) {
  const dir = C.token ? dirTo(cellOf(C.token), cell) : { dx: 0, dy: 1 };
  const across = (horizontal === null) ? (dir.dy !== 0) : horizontal;
  return across ? { c0: cell.c - side, r0: cell.r, w: (2 * side) + 1, h: 1 } : { c0: cell.c, r0: cell.r - side, w: 1, h: (2 * side) + 1 };
}
/** A stash of what the caster chose while casting (castMods) for the resolution. */
const stash = (actor, item, value) => write(actor, { [`flags.${SYSTEM_ID}.castChoice`]: { item: item.id, value } });
const unstash = async (actor, item) => {
  const c = actor.getFlag(SYSTEM_ID, "castChoice");
  if (c) await actor.unsetFlag(SYSTEM_ID, "castChoice");
  return (c?.item === item.id) ? c.value : null;
};
/** A whisper to the caster's owners and the GM. */
const whisperCaster = (C, html) => ChatMessage.create({
  speaker: ChatMessage.getSpeaker({ actor: C.caster }),
  content: `<div class="gm-card gm-card--auto"><header><div><small>${escape(C.name)}</small><h3>${escape(C.caster.name)}</h3></div></header>${html}</div>`,
  whisper: game.users.filter(u => u.isGM || C.caster.testUserPermission(u, "OWNER")).map(u => u.id)
});

/* ==================================================================================================== Ranque E */

/** Creatures the flame eats more of (Pequena Chama on a weapon): Entomoflora, undead, Erankos, Ta-Urs, fur and feathers. */
const flameFood = a => !!a && (hasType(a, "entomoflora") || hasType(a, "mortovivo") || kind.undead(a) || kind.furred(a) || kind.eranko(a) || kind.beast(a) || /\bave\b|aves|plum|pen[ao]s?/.test(plain(a.system?.details?.tipo ?? "")));
/** The picture of the thrown flame: Cinder's (the Bestiário), small. */
const CINDER = "systems/guerreirosmagicos/assets/tokens/recortes/495294776.webp";

def("Pequena Chama", {
  async run(C) {
    // User's rule (2026-12-14): the flame may go on the hand (Tocha) or on the weapon in hand (lit, +3 fire damage)
    const held = handsOf(C.caster).map(id => C.caster.items.get(id)).filter(i => i?.type === "arma");
    const where = held.length ? await choose(C.name, [{ value: "mao", label: L("GM.Spell.flameHand") }, ...held.map(w => ({ value: w.id, label: F("GM.Spell.flameOn", { weapon: w.name }) }))], L("GM.Spell.flameWhere")) : "mao";
    if (!where) return false;
    await C.fx(null, "tocha", 3, null, { noCrit: true });
    if (where !== "mao") {
      const w = C.caster.items.get(where);
      await setMark(C.caster, "chamaArma", { weapon: w.id, name: w.name });
      C.note(F("GM.Spell.flameWeapon", { name: who(C.caster), weapon: escape(w.name) }));
    } else C.note(F("GM.Spell.torchOn", { name: who(C.caster) }));
    C.button("arremessar", L("GM.Spell.act.throwFlame"), "fa-fire");
  },
  acts: {
    async arremessar(C) {
      // User's rules (2026-12-08, 2026-12-14): range 3, 1d10 + Potência (fur and feathers: more, and 5 Queimadura with
      // no test); the throw spends the whole Tocha. Nothing stays burning on the ground (removed 2026-12-15)
      const t = one(C, { range: 3 });
      if (!t) return false;
      const a = actorOf(t);
      if (kind.furred(a)) {
        await C.hit(t, await C.typed(t, { formula: "2d10+Pot*2", label: L("GM.Spell.dmgFur") }, { formula: "1d10+Pot", label: L("GM.Spell.dmg") }), { type: "calor" });
        await C.fx(t, "queimadura", easeExtra(a, 0, 5), null);
      } else await C.hit(t, await C.roll("1d10+Pot", L("GM.Spell.dmg")), { type: "calor" });
      if (effectOf(C.caster, "tocha")) await setStacks(C.caster, "tocha", 0);
      if (markOf(C.caster, "chamaArma")) await clearMark(C.caster, "chamaArma");
    }
  }
});

def("Brilho Focado", {
  async run(C) {
    const charged = (await choose(C.name, [{ value: "yes", label: L("GM.Spell.charge") }, { value: "no", label: L("GM.Spell.noCharge") }], L("GM.Spell.chargeAsk"))) === "yes";
    const range = charged ? 8 : 4;
    const aimed = one(C, { range });
    if (!aimed) return false;
    const t = C.firstOnPath(aimed, range);
    if (!t) return void C.note(L("GM.Spell.nothingOnPath"));
    await C.hit(t, await C.roll("1d6+Pot", L("GM.Spell.dmg")), { ignoreBarrier: true });
    C.note(L("GM.Spell.pastBarrier"));
    if (!charged) return;
    await C.fx(t, "ofuscado", 3, "mente");
    // Concentrated for a round (user's rule, 2026-12-21): the orb bursts on everyone beside the first one it hits
    const near = sceneTokens().filter(x => (x !== t) && (x !== C.token) && adjacent(t, x) && C.victim(x));
    if (near.length) {
      const dmg = await C.roll("1d6+Pot", L("GM.Spell.dmgSecondary"));
      for (const x of await C.spare(near)) await C.hit(x, dmg, { area: true, ignoreBarrier: true });
    }
  }
});

def("Lufada de Ar", {
  async run(C) {
    const mists = C.token ? zones().filter(z => ["misteriosa", "fetida"].includes(z.kind) && zoneCells(z).some(c => squaresToCell(C.token, c) <= 4)) : [];
    const list = mists.length ? (C.aim({ range: 4, min: 0 }) ?? []) : C.aim({ range: 4 });
    if (!list) return false;
    const dir = await askDirection(L("GM.Spell.windDir"));
    if (!dir) return false;
    const n = await askNumber(C.name, L("GM.Spell.windHow"), { min: 1, max: 3, value: 2 });
    if (!n) return false;
    // The wind carries a Névoa Misteriosa within reach n squares in its direction (it keeps drifting its own way after)
    for (const z of mists) {
      const rect = { ...z.rect, c0: z.rect.c0 + (dir.dx * n), r0: z.rect.r0 + (dir.dy * n) };
      await updateZone(z.id, { rect });
      if (z.kind === "misteriosa") await mistHide({ ...z, rect });
      C.note(F("GM.Spell.mistBlown", { zone: escape(z.label ?? z.spell), n }));
    }
    for (const t of list) {
      const target = actorOf(t);
      await C.cleanse(t, ["fedorento"]);
      dispelGases(C, t, 1, ["misteriosa", "fetida"]);
      if ((t.width > 1) || (t.height > 1)) { C.note(F("GM.Spell.tooBig", { name: escape(t.name) })); continue; }
      const passed = !C.crit && (await resist(target, "corpo", C.dc, C.name)).passed;
      if (!passed) {
        const c = t.object?.center;
        if (c) {
          const moved = await push(t, { x: c.x - (dir.dx * canvas.grid.size), y: c.y - (dir.dy * canvas.grid.size) }, n);
          C.note(F("GM.Spell.pushed", { name: escape(t.name), n: moved ?? n }));
        }
      }
      const m = markOf(target, "lufada");
      if (m && round() && (m.round === round())) {
        await C.fx(t, "furor", 3, null, { noCrit: true });
        await clearMark(target, "lufada");
      } else await setMark(target, "lufada", { round: round() });
    }
  }
});

def("Centelha Elétrica", {
  async run(C) {
    const t = one(C, { range: 1 });
    if (!t) return false;
    await shockTouch(C, t);
    C.button("toque", L("GM.Spell.act.shockTouch"), "fa-bolt", { target: t.uuid });
  },
  acts: {
    async toque(C) {
      const t = fromUuidSync(C.data.store?.target) ?? one(C, { range: 1 });
      if (!t) return false;
      await C.hit(t, await C.roll("1d4+Pot", L("GM.Spell.dmg")), { type: "eletrico" });
    }
  }
});
async function shockTouch(C, t) {
  const target = actorOf(t);
  if (kind.elite(target)) return void C.note(F("GM.Spell.eliteImmune", { name: escape(t.name) }));
  await C.fx(t, "choque", 1, kind.construct(target) ? null : "corpo");
}

def("Moldar Terra", {
  async run(C) {
    // User's rule (2026-12-15): 1d8 + Potência, and the stone may coat the weapon in hand: heavy, +1d8 damage and an
    // Impacto weapon (every Impacto effect works with it) until the end of the combat or until it leaves the hand
    const held = handsOf(C.caster).map(id => C.caster.items.get(id)).filter(i => i?.type === "arma");
    const where = held.length ? await choose(C.name, [{ value: "objeto", label: L("GM.Spell.rockObject") }, ...held.map(w => ({ value: w.id, label: F("GM.Spell.rockOnWeapon", { weapon: w.name }) }))], L("GM.Spell.rockWhere")) : "objeto";
    if (!where) return false;
    if (where !== "objeto") {
      const w = C.caster.items.get(where);
      await write(w, { [`flags.${SYSTEM_ID}.rocha`]: { by: C.caster.uuid, categoria: w.system.categoria ?? "" }, "system.categoria": "pesada" });
      return void C.note(F("GM.Spell.rockCoated", { name: who(C.caster), weapon: escape(w.name) }));
    }
    C.note(F("GM.Spell.shaped", { n: C.pot + 8 }));
    C.button("arremessar", L("GM.Spell.act.throwObject"), "fa-hand-back-fist");
  },
  acts: {
    async arremessar(C) {
      const t = one(C, { range: 4 });
      if (!t) return false;
      await C.hit(t, await C.roll("1d8+Pot", L("GM.Spell.dmg")), { type: "fisico" });
    }
  }
});
/** Take the stone off a weapon coated by Moldar Terra. */
async function unrock(w) {
  const m = w?.getFlag(SYSTEM_ID, "rocha");
  if (!m) return;
  await write(w, { [`flags.${SYSTEM_ID}.-=rocha`]: null, "system.categoria": m.categoria ?? "" });
}

def("Toque Sísmico", {
  async run(C) {
    const t = C.targets()[0];
    const grounded = sceneTokens().filter(x => (x !== C.token) && !has(actorOf(x), "voador"));
    const hidden = grounded.filter(x => x.hidden || ["oculto", "invisivel", "subterraneo"].some(id => has(actorOf(x), id)));
    const where = x => F("GM.Spell.at", { name: escape(x.name), n: C.token ? squares(C.token, x) : "?" });
    const lines = [];
    if (t) lines.push(`${L("GM.Spell.tracked")}: ${where(t)}${has(actorOf(t), "voador") ? ` (${L("GM.Spell.offGround")})` : ""}`);
    lines.push(`${L("GM.Spell.bodies")}: ${grounded.length}`);
    if (hidden.length) lines.push(`${L("GM.Spell.hiddenFound")}: ${hidden.map(where).join(", ")}`);
    await whisperCaster(C, `<ul class="gm-auto">${lines.map(l => `<li>${l}</li>`).join("")}</ul>`);
    C.note(L("GM.Spell.whispered"));
  }
});

def("Criar Água", {
  async run(C) {
    const list = C.aim({ range: 4, defaultSelf: false });
    if (!list) return false;
    for (const t of list) {
      if (["enorme", "gigante", "colossal"].includes(actorOf(t).system.details?.tamanho)) { C.note(F("GM.Spell.tooBig", { name: escape(t.name) })); continue; }
      await C.fx(t, "molhado", 3, null, { noCrit: true });
    }
    C.note(F("GM.Spell.water", { n: C.sab }));
  }
});

def("Rajada de Bolhas", { async run(C) { const t = one(C, { range: 4 }); if (!t) return false; await C.fx(t, "lentidao", 2, "corpo"); } });

def("Comunhão Espiritual", {
  async run(C) {
    await C.fx(null, "visao", 3, null, { noCrit: true });
    const spirits = sceneTokens().filter(t => kind.spirit(actorOf(t)) || has(actorOf(t), "desalmado"));
    await whisperCaster(C, `<p>${spirits.length ? `${L("GM.Spell.spirits")}: ${spirits.map(t => escape(t.name)).join(", ")}` : L("GM.Spell.noSpirits")}</p>`);
    C.note(L("GM.Spell.communion"));
  }
});

def("Dama da Noite", { async run(C) { const t = one(C, { range: 1 }); if (!t) return false; await C.fx(t, "lentidao", 3, "mente"); C.note(L("GM.Spell.aroma")); } });

/** Sutura Espiã: the caster picks a place it knows (a scene); with the GM's yes, the image of it opens (no sound). */
async function peek(C) {
  const list = game.scenes.filter(s => s.background?.src || s.thumb);
  const id = await pickFrom(C.name, L("GM.Spell.riftWhere"), list.map(s => ({ value: s.id, label: s.navName || s.name })));
  const scene = id && game.scenes.get(id);
  if (!scene) return;
  const gm = game.users.activeGM;
  if (gm && !gm.isSelf) {
    const ok = Number(await gm.query(`${SYSTEM_ID}.ask`, { title: C.name, text: F("GM.Spell.riftAsk", { name: escape(C.caster.name), scene: escape(scene.name) }) }, { timeout: 60000 }).catch(() => 0));
    if (!ok) return void C.note(L("GM.Spell.riftDenied"));
  }
  new foundry.applications.apps.ImagePopout({ src: scene.background?.src || scene.thumb, window: { title: scene.navName || scene.name } }).render(true);
}
def("Sutura Espiã", {
  async run(C) { C.note(L("GM.Spell.rift")); await peek(C); C.button("estender", L("GM.Spell.act.extend"), "fa-eye"); },
  acts: { async estender(C) { if (!(await payResources(C.caster, C.item.system.custo, C.name))) return false; C.note(L("GM.Spell.riftMore")); await peek(C); } }
});

def("Embolsar", {
  async run(C) {
    const objs = C.caster.items.filter(i => i.type === "objeto");
    if (!objs.length) return void C.note(L("GM.Spell.nothingToPocket"));
    const id = await pickFrom(C.name, L("GM.Spell.pocketWhich"), objs.map(i => ({ value: i.id, label: i.name })));
    const item = C.caster.items.get(id);
    if (!item) return false;
    const stored = C.caster.getFlag(SYSTEM_ID, "embolso") ?? [];
    await C.caster.update({ [`flags.${SYSTEM_ID}.embolso`]: [...stored, item.toObject()] });
    await item.delete();
    C.note(F("GM.Spell.pocketed", { item: escape(item.name) }));
    C.button("trazer", L("GM.Spell.act.unpocket"), "fa-hand-holding");
  },
  acts: {
    async trazer(C) {
      const stored = C.caster.getFlag(SYSTEM_ID, "embolso") ?? [];
      if (!stored.length) return void C.note(L("GM.Spell.pocketEmpty"));
      const data = stored.at(-1);
      await C.caster.createEmbeddedDocuments("Item", [data]);
      await C.caster.update({ [`flags.${SYSTEM_ID}.embolso`]: stored.slice(0, -1) });
      C.note(F("GM.Spell.unpocketed", { item: escape(data.name) }));
    }
  }
});

def("Apagar", {
  async run(C) {
    const t = one(C, { range: 4, defaultSelf: true });
    if (!t) return false;
    const target = actorOf(t);
    const gone = target.effects.contents.filter(e => isMagic(statusOf(e)));
    for (const e of gone) await (e.isOwner ? e.delete() : gmOp("delete", e.uuid));
    C.note(F("GM.Spell.erased", { name: escape(t.name), n: gone.length }));
  }
});

def("Fio Herege", {
  async run(C) {
    // User's rule (2026-12-21): instead of the touch, the black flame may go on the weapon for its next blow
    const held = handsOf(C.caster).map(id => C.caster.items.get(id)).filter(i => i?.type === "arma");
    const how = held.length ? await choose(C.name, [{ value: "toque", label: L("GM.Spell.hereticTouch") }, ...held.map(w => ({ value: w.id, label: F("GM.Spell.flameOn", { weapon: w.name }) }))]) : "toque";
    if (!how) return false;
    if (how !== "toque") {
      const w = C.caster.items.get(how);
      await setMark(C.caster, "fioArma", { weapon: w.id, formula: C.fixed("1d4+Pot*2"), holy: C.fixed("2d4+Pot*3"), dc: C.dc, level: C.level, arcano: C.arcano });
      return void C.note(F("GM.Spell.hereticWeapon", { weapon: escape(w.name) }));
    }
    const t = one(C, { range: 1 });
    if (!t) return false;
    const holy = kind.holy(actorOf(t));
    const plainRoll = { formula: "1d4+Pot*2", label: L("GM.Spell.dmg") };
    await C.hit(t, holy ? await C.typed(t, { formula: "2d4+Pot*3", label: L("GM.Spell.dmgHoly") }, plainRoll) : await C.roll(plainRoll.formula, plainRoll.label));
    await C.fx(t, "queimadura", holy ? easeExtra(actorOf(t), 1, 2) : 1, "corpo");
  }
});

def("Primeiros Socorros", { async run(C) { const t = one(C, { range: 1, noSelf: true }); if (!t) return false; await C.heal(t, await C.roll("1d4+Sab", L("GM.Spell.heal"), "heal")); } });

def("Remédio", {
  async run(C) {
    const t = one(C, { range: 4, defaultSelf: true });
    if (!t) return false;
    const last = negatives(actorOf(t)).filter(simple)[0];
    if (!last) return void C.note(F("GM.Spell.noNegative", { name: escape(t.name) }));
    await setStacks(actorOf(t), statusOf(last), 0);
    C.note(F("GM.Spell.cleansed", { name: escape(t.name), effects: EFFECTS[statusOf(last)].name }));
  }
});

def("Barreira Mágica", {
  async run(C) {
    const t = one(C, { range: 1, defaultSelf: true });
    if (!t) return false;
    await C.barrier(t, await C.roll("1d4+Sab", L("GM.Spell.barrierRoll"), "barrier"));
    C.note(F("GM.Spell.preserve", { n: C.pot * 10 }));
  }
});

def("Dardo Arcano", {
  async run(C) {
    const aimed = one(C, { range: 4 });
    if (!aimed) return false;
    const t = C.firstOnPath(aimed, 4);
    if (!t) return void C.note(L("GM.Spell.nothingOnPath"));
    const n = new Set(actorOf(t).effects.contents.map(statusOf).filter(isMagic)).size;
    const amount = await C.roll("1d4+Pot", L("GM.Spell.dmg"));
    if (kind.undead(actorOf(t))) return void await C.heal(t, amount + n, { instant: false });
    if (n) C.note(F("GM.Spell.perEffect", { n }));
    await C.hit(t, amount, { bonus: n });
  }
});

def("Ar Estagnado", {
  async run(C) {
    const rect = await areaFor(C, 4, cell => boxAt(cell, 3));
    if (!rect) return false;
    await createZone(C, { kind: "estagnado", label: C.name, rect, until: untilIn(3) });
    C.note(L("GM.Spell.stagnant"));
  }
});

def("Desvelar", {
  async run(C) {
    await setMark(C.caster, "desvelar", { item: C.item.id });
    await unveil(C.caster);
    C.note(L("GM.Spell.unveilOn"));
    C.button("encerrar", L("GM.Spell.act.stop"), "fa-eye-slash");
  },
  acts: { async encerrar(C) { await clearMark(C.caster, "desvelar"); C.note(L("GM.Spell.unveilOff")); } }
});
/** Desvelar: every magic within 10 squares, its quality, level and nature, whispered to the caster. */
async function unveil(actor) {
  const me = tokenOfActor(actor);
  if (!me) return;
  const lines = [];
  for (const t of sceneTokens()) {
    if (squares(me, t) > 10) continue;
    const a = actorOf(t);
    const parts = a.effects.contents.filter(e => isMagic(statusOf(e))).map(e => {
      const id = statusOf(e);
      const f = e.flags?.[SYSTEM_ID] ?? {};
      const nature = (EFFECTS[id].kind === "neg") ? L("GM.Spell.corrupting") : L("GM.Spell.benign");
      const cat = f.categoria ? L(`GM.Spell.cat.${f.categoria}`) : L("GM.Spell.cat.manipulacao");
      return `${escape(e.name)} <small>(${[nature, cat, f.nivel, f.magia].filter(Boolean).map(escape).join(" · ")})</small>`;
    });
    const s = a.getFlag(SYSTEM_ID, "summon");
    if (s) parts.push(`<small>${F("GM.Spell.summonedBy", { spell: escape(s.spell) })}</small>`);
    if (parts.length) lines.push(`<strong>${escape(t.name)}</strong>: ${parts.join(", ")}`);
  }
  for (const z of zones()) {
    if (!zoneCells(z).some(c => squaresToCell(me, c) <= 10)) continue;
    lines.push(`<strong>${escape(z.label ?? z.spell)}</strong> <small>(${[z.categoria ? L(`GM.Spell.cat.${z.categoria}`) : "", z.nivel, L("GM.Spell.zone")].filter(Boolean).map(escape).join(" · ")})</small>`);
  }
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="gm-card gm-card--auto"><header><div><small>Desvelar</small><h3>${L("GM.Spell.unveilTitle")}</h3></div></header>${lines.length ? `<ul class="gm-auto">${lines.map(l => `<li>${l}</li>`).join("")}</ul>` : `<p>${L("GM.Spell.unveilNone")}</p>`}</div>`,
    whisper: game.users.filter(u => u.isGM || actor.testUserPermission(u, "OWNER")).map(u => u.id)
  });
}

/* ==================================================================================================== Ranque D */

/** Luz Resplandecente / Descarga Elétrica: the foes next to the caster and the foes next to those. */
function burstTargets(C) {
  if (!C.token) return [];
  const primary = sceneTokens().filter(t => (t !== C.token) && C.victim(t) && adjacent(C.token, t));
  const second = sceneTokens().filter(t => (t !== C.token) && C.victim(t) && !primary.includes(t) && primary.some(p => adjacent(p, t)));
  return [...primary, ...second];
}
async function radiantBurst(C, formula, label) {
  const list = await C.spare(burstTargets(C));
  if (!list.length) return void C.note(L("GM.Spell.noFoesNear"));
  const dmg = await C.roll(formula, label);
  for (const t of list) {
    await C.hit(t, dmg, { area: true });
    const a = actorOf(t);
    if (kind.undead(a) && !kind.elite(a) && C.token) {
      const c = C.token.object?.center;
      if (c) await push(t, { x: c.x, y: c.y }, 3);
      C.note(F("GM.Spell.pushed", { name: escape(t.name), n: 3 }));
      await C.fx(t, "derrubado", 1, "mente");
    }
  }
}
def("Luz Resplandecente", {
  async run(C) { await radiantBurst(C, "2d6+Força", L("GM.Spell.dmg")); C.button("rapida", L("GM.Spell.act.quickBurst"), "fa-sun"); },
  acts: {
    async rapida(C) {
      if (!(await payResources(C.caster, 6, L("GM.Spell.act.quickBurst")))) return false;
      await radiantBurst(C, "1d6+Força", L("GM.Spell.dmgQuick"));
    }
  }
});

def("Fogo Caçador", {
  async run(C) {
    // User's rules (2026-12-14, 2026-12-21): a line 1-2-3-4 from the caster, 2d8 + Potência to everyone on it; fur, wool
    // or feathers take 3d8 + Potência × 2 and 5 Queimadura with no test
    if (!C.token) return false;
    const area = await lineFor(C, C.far(4));
    if (!area) return false;
    const list = await C.spare(tokensOn(area.cells, x => (x !== C.token) && C.victim(x) && !kind.object(actorOf(x))));
    if (!list.length) return void C.note(L("GM.Spell.noneInArea"));
    let base = null;
    const fur = {};
    for (const t of list) {
      if (kind.furred(actorOf(t))) {
        await C.hit(t, await C.typed(t, { formula: "3d8+Pot*2", label: L("GM.Spell.dmgFur") }, { formula: "2d8+Pot", label: L("GM.Spell.dmg") }, fur), { type: "calor", area: true });
        await C.fx(t, "queimadura", easeExtra(actorOf(t), 0, 5), null);
      } else {
        base ??= await C.roll("2d8+Pot", L("GM.Spell.dmg"));
        await C.hit(t, base, { type: "calor", area: true });
      }
    }
  }
});

def("Animus Clemente", { async run(C) { const t = one(C, { range: 4, defaultSelf: true }); if (!t) return false; await C.fx(t, "ardor", 3); } });
def("Liturgia da Primeira Luz", { async run(C) { const t = one(C, { range: 4, defaultSelf: true }); if (!t) return false; for (const x of blockFriends(C, t, 2)) await C.fx(x, "esmero", 3); } });

def("Gume de Borus", {
  async run(C) {
    const aimed = one(C, { range: 4 });
    if (!aimed) return false;
    const t = C.firstOnPath(aimed, 4);
    if (!t) return void C.note(L("GM.Spell.nothingOnPath"));
    const n = kind.flying(actorOf(t)) ? 4 : 2;
    for (let i = 1; i <= n; i++) await C.hit(t, await C.roll("1d6+Pot", F("GM.Spell.edge", { n: i })), { unblockable: true });
    await C.fx(t, "desorientar", 3, "mente");
  }
});

def("Infusão Primavera", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    await setMark(actorOf(t), "primavera", { by: C.caster.uuid });
    C.note(F("GM.Spell.petals", { name: escape(t.name) }));
    C.button("ativar", L("GM.Spell.act.spring"), "fa-spa", { target: t.uuid });
  },
  acts: {
    async ativar(C) {
      const t = fromUuidSync(C.data.store?.target);
      const target = t && actorOf(t);
      if (!target) return false;
      const n = has(target, "primavera");
      if (!n) return void C.note(F("GM.Spell.noPetals", { name: escape(t.name) }));
      if (!(await beginAction(C.caster, "spell", { damaging: true, verbal: false, item: C.item }))) return false;
      const winter = has(target, "geladura") > 0;
      let dmg = await C.roll(`${C.pot}*${n}`, F("GM.Spell.springDmg", { n }));
      if (winter) {
        dmg += await C.roll("2d6", L("GM.Spell.winterDmg"));
        await C.fx(t, "geladura", n, null, { noCrit: true });
        C.note(L("GM.Spell.winter"));
      }
      for (const x of await C.spare(tokensOn(rectCells(boxAround(t, 2)), x => (x === t) || C.victim(x)))) await C.hit(x, dmg, { area: true });
      await setStacks(target, "primavera", 0);
      await clearMark(target, "primavera");
    }
  }
});

def("Sopro Gelado", {
  async run(C) {
    const dir = await aimDir(C);
    if (!dir || !C.token) return false;
    const list = await C.spare(tokensOn(coneCells(cellOf(C.token), dir, [1, 3]), t => C.victim(t)));
    if (!list.length) return void C.note(L("GM.Spell.noneInArea"));
    const dmg = await C.roll("2d6+Res*2", L("GM.Spell.dmg"));
    for (const t of list) {
      const had = has(actorOf(t), "geladura");
      await C.hit(t, dmg, { area: true });
      await C.fx(t, "geladura", 1, "mente");
      if (had) await C.fx(t, "geladura", 2, null, { noCrit: true });
    }
  }
});

def("Pequeno Mensageiro", {
  async run(C) {
    const list = game.actors.filter(a => (a !== C.caster) && (a.type === "character") && !a.getFlag(SYSTEM_ID, "summon"));
    const id = await pickFrom(C.name, L("GM.Spell.recipient"), list.map(a => ({ value: a.uuid, label: a.name })));
    if (!id) return false;
    const text = await askText(C.name, L("GM.Spell.messageText"), 30);
    if (!text) return false;
    const to = fromUuidSync(id);
    await gmOp("whisperTo", id, `<div class="gm-card gm-card--auto"><header><div><small>${L("GM.Spell.messenger")}</small><h3>${F("GM.Spell.messageFrom", { name: escape(C.caster.name) })}</h3></div></header><p class="gm-frase">“${escape(text)}”</p><div class="gm-card__buttons"><button type="button" data-gm-action="spellReply"><i class="fa-solid fa-reply"></i> ${L("GM.Spell.reply")}</button></div></div>`,
      { kind: "spellMessage", actorUuid: id, replyTo: C.caster.uuid });
    C.note(F("GM.Spell.messageSent", { name: escape(to?.name ?? "—") }));
  }
});

def("Fusão Gnômica", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const origin = cellOf(t);
    for (let i = 1; i <= 2; i++) await C.hit(t, await C.roll("2d6+Pot/2", F("GM.Spell.spike", { n: i })));
    const dir = random([{ dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 0, dy: -1 }]);
    const c = t.object?.center;
    if (c) {
      const moved = await push(t, { x: c.x - (dir.dx * canvas.grid.size), y: c.y - (dir.dy * canvas.grid.size) }, 1);
      if (moved !== 0) C.note(F("GM.Spell.pushed", { name: escape(t.name), n: 1 }));
    }
    await C.fx(t, "derrubado", 1, "corpo");
    const cell = cellFree(origin) ? origin : freeCellsAround(origin, 1)[0];
    if (cell) {
      await summon(C, { name: L("GM.Spell.stalagmite"), img: "icons/svg/mountain.svg", cell, energia: 10 + (C.sab * 2), object: true, kind: "estalagmite", data: { magicBarrier: false } });
      C.note(F("GM.Spell.stalagmiteUp", { n: 10 + (C.sab * 2) }));
    }
  }
});

def("Harmonia com a Natureza", {
  async run(C) {
    const keys = ["lost", "alert", "stealth", "forage", "track"];
    const v = await pickFrom(C.name, L("GM.Spell.pickGift"), keys.map(k => ({ value: k, label: L(`GM.Spell.harmony.${k}`) })));
    if (!v) return false;
    await setMark(C.caster, "harmonia", { opcao: v });
    C.note(`${L("GM.Spell.harmonyChosen")}: <strong>${L(`GM.Spell.harmony.${v}`)}</strong>`);
  }
});

def("Floraturgia", { async run(C) { C.note(L("GM.Spell.flora")); await whisperCaster(C, `<p>${L("GM.Spell.floraGM")}</p>`); } });

def("Dedos de Héracles", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    for (let i = 1; i <= 3; i++) {
      const d = await C.roll("1d6+Pot/3", F("GM.Spell.boulder", { n: i }));
      const a = actorOf(t);
      const barrier = a.system.barreira.value;
      const shield = a.getFlag(SYSTEM_ID, "summon")?.data?.magicBarrier;
      if (shield) { await C.hit(t, d * 2); C.note(L("GM.Spell.barrierDouble")); continue; }
      if (barrier > 0) {
        const need = Math.ceil(barrier / 2);
        await C.hit(t, (d <= need) ? d * 2 : barrier + (d - need));
        C.note(L("GM.Spell.barrierDouble"));
      } else await C.hit(t, d);
    }
  }
});

def("Míssil Aquático", {
  async run(C) {
    const aimed = one(C, { range: 5 });
    if (!aimed) return false;
    const water = isRaining() || has(C.caster, "submergido") || zones().some(z => ["misteriosa", "aguaviva", "poca"].includes(z.kind) && C.token && covers(C.token, zoneCells(z)));
    const range = water ? 10 : 5;
    const t = C.firstOnPath(aimed, range);
    if (!t) return void C.note(L("GM.Spell.nothingOnPath"));
    await C.hit(t, await C.roll(water ? "3d6+Pot*2" : "2d6+Pot*2", L(water ? "GM.Spell.dmgWater" : "GM.Spell.dmg")));
    await C.fx(t, "molhado", 3, null, { noCrit: true });
  }
});

def("Faxina das Ondinas", {
  async run(C) {
    const list = C.aim({ range: 1, defaultSelf: true });
    if (!list) return false;
    for (const t of list) await C.cleanse(t, ["queimadura", "geladura", "sonolento", "sono", "fedorento"]);
    C.note(F("GM.Spell.bubbles", { n: C.pot * 3 }));
  }
});

def("Beijo da Sereia", {
  async run(C) {
    const t = one(C, { range: 1, defaultSelf: true });
    if (!t) return false;
    await C.fx(t, "guarda", 1);
    await setMark(actorOf(t), "respiracao", { by: C.name });
    C.note(F("GM.Spell.waterBreath", { name: escape(t.name) }));
  }
});

def("Voz do Mar", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    await C.fx(t, "sonolento", 2, "mente");
    if (game.combat?.started) {
      await setMark(C.caster, "vozdomar", { target: t.uuid, dc: C.dc, round: round(), item: C.item.id });
      C.note(L("GM.Spell.seaEcho"));
    }
  }
});

def("Ilusão", {
  async run(C) {
    const mode = await choose(C.name, [{ value: "scene", label: L("GM.Spell.illusionScene") }, { value: "self", label: L("GM.Spell.illusionSelf") }]);
    if (!mode) return false;
    const dc = (C.castTotal ?? C.dc) + (isNight() ? 5 : 0);
    if (mode === "scene") {
      const cell = await cellFor(C, 4, L("GM.Spell.pickIllusion"));
      if (!cell) return false;
      const side = Math.max(1, Math.round(Math.sqrt(C.pot * 3) / gridDistance()));
      await createZone(C, { kind: "ilusao", label: C.name, rect: { c0: cell.c, r0: cell.r, w: side, h: side }, hidden: true, until: untilIn(C.pot), data: { dc } });
    } else await setMark(C.caster, "disfarce", { dc, until: untilIn(C.pot) });
    C.note(F("GM.Spell.illusion", { n: C.pot, m: C.pot * 3, dc }));
    C.button("perceber", L("GM.Spell.act.perceive"), "fa-eye", { dc });
    C.button("tocar", L("GM.Spell.act.touch"), "fa-hand", { dc });
  },
  publicActs: ["perceber", "tocar"],
  acts: {
    perceber: (C, message) => illusionTest(C, "percepcao"),
    tocar: (C, message) => illusionTest(C, "mente")
  }
});
async function illusionTest(C, key) {
  const tok = canvas.tokens?.controlled[0]?.document ?? game.user.character?.getActiveTokens?.()[0]?.document;
  const a = tok ? actorOf(tok) : game.user.character;
  if (!a) return void ui.notifications.warn(L("GM.Spell.selectToken"));
  const dc = C.data.store?.dc ?? 14;
  const roll = await new Roll(`3d6 + ${attributeValue(a, key)}`).evaluate();
  const ok = roll.total >= dc;
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: a }), flavor: `<span class="gm-flavor">${F("GM.Spell.illusionTest", { attr: L(key === "mente" ? "GM.Derived.mente" : "GM.Attr.percepcao"), dc })} — <strong>${L(ok ? "GM.Spell.seesThrough" : "GM.Spell.fooled")}</strong></span>` });
  return null;
}

def("Lacre Espiritual", { async run(C) { const t = one(C, { range: 4 }); if (!t) return false; for (const x of [t, ...await C.spare(around(C, t, 1, "foe"))]) await C.fx(x, "selo", 3, "mente"); } });

def("Exorcismo Tao", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const a = actorOf(t);
    if (!(kind.undead(a) || kind.demon(a) || kind.marebito(a))) return void C.note(F("GM.Spell.exorcismNone", { name: escape(t.name) }));
    await C.hit(t, await C.roll("3d4+Sab*2", L("GM.Spell.dmg")));
  }
});

def("Surto Mental", {
  async run(C) {
    const t = one(C, { range: 4, defaultSelf: true });
    if (!t) return false;
    for (const x of blockFriends(C, t, 2)) {
      const a = actorOf(x);
      await C.fx(x, "genialidade", 3);
      if (a.system.energia.value <= (a.system.energia.max / 2) && await gainMana(a)) C.note(F("GM.Spell.manaGain", { name: escape(x.name) }));
    }
  }
});

def("Estrelas Cadentes", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    for (let i = 1; i <= 3; i++) await C.hit(t, await C.roll("1d6", F("GM.Spell.star", { n: i })), { unblockable: true });
    const a = actorOf(t);
    if (kind.construct(a) && !kind.elite(a)) await C.fx(t, "desabilitado", 1, null, { noCrit: true });
  }
});

def("Antares", { async run(C) { const t = one(C, { range: 4, defaultSelf: true }); if (!t) return false; for (const x of blockFriends(C, t, 2)) await C.fx(x, "acuracia", 3); } });

def("Petardo de Fada", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const a = actorOf(t);
    const reptile = kind.reptile(a);
    const plainRoll = { formula: "2d4+Pot*2", label: L("GM.Spell.dmg") };
    await C.hit(t, reptile ? await C.typed(t, { formula: "4d4+Pot*2", label: L("GM.Spell.dmgDracun") }, plainRoll) : await C.roll(plainRoll.formula, plainRoll.label));
    const good = positives(a);
    const gone = reptile ? good : (good.length ? [random(good)] : []);
    for (const e of gone) await setStacks(a, statusOf(e), 0);
    if (gone.length) C.note(F("GM.Spell.stripped", { name: escape(t.name), effects: gone.map(e => EFFECTS[statusOf(e)].name).join(", ") }));
  }
});

def("Troca", {
  async run(C) {
    const t = one(C, { range: 6 });
    if (!t || !C.token) return false;
    const a = { x: C.token.x, y: C.token.y };
    await write(C.token, { x: t.x, y: t.y }, { gmForced: true, animate: false });
    await write(t, a, { gmForced: true, animate: false });
    C.note(F("GM.Spell.swapped", { name: escape(t.name) }));
  }
});

def("Força Umbra", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const cell = cellOf(t);
    const r = await C.hit(t, await C.roll("2d12+Pot*2", L("GM.Spell.dmg")), { now: true });
    if (r.killed) await bloodOrb(C, cell, r.damage ?? 0);
  }
});
/** An orb of blood where a creature fell (Força Umbra, Tentáculos Nefastos). */
async function bloodOrb(C, cell, blood) {
  await summon(C, { name: L("GM.Spell.bloodOrb"), img: "icons/svg/blood.svg", cell, energia: 1, kind: "orb", disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL,
    data: { blood, heal: C.fixed("1d4+Sab/3") }, tint: "#b0102a" });
  C.note(F("GM.Spell.orbUp", { n: blood }));
}

def("Lamento de Asta", {
  async run(C) {
    // User's rules (2026-12-21): a cone 1-3-5-7 from the caster, placed by hand, everyone in it a target
    if (!C.token) return false;
    const area = await shapeFor(C, null, cell => coneFrom(C.token, cell, [1, 3, 5, 7]), L("GM.Spell.placeCone7"));
    if (!area) return false;
    const list = await C.spare(tokensOn(area.cells, x => (x !== C.token) && C.victim(x)));
    const normal = { formula: "2d8+Pot*2", label: L("GM.Spell.dmg") };
    const cache = {};
    for (const x of list) {
      const dmg = kind.morleniano(actorOf(x)) ? await C.typed(x, { formula: "3d8+Pot*2", label: L("GM.Spell.dmgMorleniano") }, normal, cache)
        : (cache.normal ??= await C.roll(normal.formula, normal.label));
      await C.hit(x, dmg, { area: true });
      await C.fx(x, "quebrado", 2, "mente");
    }
    await createZone(C, { kind: "acido", label: C.name, rect: area.rect, cells: area.cells, until: untilIn(3), data: { dmg: `${Math.max(1, C.pot)}` } });
    C.note(L("GM.Spell.acidPool"));
  }
});

def("Beijo Ardente do Mal", {
  async run(C) {
    const t = one(C, { range: 1 });
    if (!t) return false;
    if (C.friend(t)) return void await C.fx(t, "ardor", 3);
    await C.hit(t, await C.roll("1d6+Pot", L("GM.Spell.dmg")), { type: "calor" });
    await C.fx(t, "maldicao", 3, "mente");
  }
});

def("Sarar Feridas", { async run(C) { const t = one(C, { range: 4, noSelf: true }); if (!t) return false; await C.heal(t, await C.roll("3d4+Sab*2", L("GM.Spell.heal"), "heal")); } });
def("Graça Divina", { async run(C) { const t = one(C, { range: 4, defaultSelf: true }); if (!t) return false; await C.fx(t, "graca", 3); } });

def("Patientia", {
  async run(C) {
    const list = C.aim({ range: 4 });
    if (!list) return false;
    for (const t of list) {
      await C.cleanse(t, ["covardia", "tolice", "desorientar", "medo", "furia"]);
      if (C.foe(t)) await C.fx(t, "pacificado", 3, "mente");
      if (kind.dracun(actorOf(t))) await C.fx(t, "selo", easeExtra(actorOf(t), 0, 2), "mente");
    }
  }
});

def("Doce Mel", {
  async run(C) {
    const t = one(C, { range: 4, defaultSelf: true });
    if (!t) return false;
    const reg = has(actorOf(t), "regeneracao");
    if (reg) await C.heal(t, reg);
    await C.fx(t, "regeneracao", 2);
  }
});

def("Barreira Fortificada", { async run(C) { if (!C.token) return false; await C.barrier(C.token, await C.roll("3d4+Sab*2", L("GM.Spell.barrierRoll"), "barrier")); } });

def("Runa Chave", {
  async run(C) {
    const d = await C.dice("1d100", L("GM.Spell.chance"));
    C.note(L(d <= 50 ? "GM.Spell.unlocked" : "GM.Spell.stillLocked"));
  }
});

def("Escudo Besouro", {
  async run(C) {
    if (!C.token) return false;
    await C.barrier(C.token, await C.roll("2d4+Pot*2", L("GM.Spell.barrierRoll"), "barrier"));
    await setMark(C.caster, "besouro", true);
  }
});

def("Soldados Ancestrais", {
  async run(C) {
    if (!C.token) return false;
    const n = 1 + summons("estalagmite", C.caster.uuid).length;
    const cells = freeCellsAround(C.token, n);
    for (const cell of cells) {
      await summon(C, { name: L("GM.Spell.soldier"), img: "icons/svg/statue.svg", cell, energia: 5 + C.pot, kind: "soldado", until: untilIn(3), tint: "#c47a4a",
        attrs: { potencia: C.pot, precisao: C.attr("precisao"), forca: C.forca }, deslocamento: 5, 
        weapon: { name: L("GM.Spell.mace"), dano: "1d6+Pot", acerto: "3d6 + Precisão", alcance: "1" } });
    }
    C.note(F("GM.Spell.soldiers", { n: cells.length, d: 5 + C.pot }));
  }
});

def("Lança Arcana", {
  async run(C) {
    const aimed = one(C, { range: 4 });
    if (!aimed) return false;
    // One target only: the first on the path (user's rules, 2026-12-14 and 2026-12-21)
    const t = C.firstOnPath(aimed, 4);
    if (!t) return void C.note(L("GM.Spell.nothingOnPath"));
    const a = actorOf(t);
    const n = new Set(a.effects.contents.map(statusOf).filter(isMagic)).size;
    const amount = await C.roll("5d4+Pot", L("GM.Spell.dmg"));
    if (kind.undead(a)) return void await C.heal(t, amount + n, { instant: false });
    if (n) C.note(F("GM.Spell.perEffect", { n }));
    await C.hit(t, amount, { bonus: n });
    await C.fx(t, "anticura", 2, "corpo");
  }
});

def("Fogo Fantasma", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const a = actorOf(t);
    if (!C.crit && (await resist(a, "mente", C.dc, C.name)).passed) return void C.note(F("GM.Spell.resisted", { name: escape(t.name) }));
    const drain = await C.roll("1d4+Sab", L("GM.Spell.manaDrain"));
    const extra = has(a, "queimadura") + has(a, "desorientar");
    await write(a, { "system.mana.value": a.system.mana.value - drain - extra });
    C.note(F("GM.Spell.drained", { name: escape(t.name), n: drain + extra }));
  }
});

def("Sibilo Ignóbil", { async run(C) { const t = one(C, { range: 4 }); if (!t) return false; await C.fx(t, "azarado", 3); } });

/* ==================================================================================================== Ranque C */

def("Plumas de Fênix", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const burning = has(actorOf(t), "queimadura");
    // Three spheres, three hits (user's rule, 2026-12-08): the first one uses the casting test, the other two roll
    // their own aim against the Defesa; each one that lands rolls its own damage
    const keep = { mine: C.castTotal, data: C.data.castTotal };
    const id = t.uuid ?? t.id;
    for (let i = 1; i <= 3; i++) {
      if (i > 1) {
        C.checked.delete(id);
        C.castTotal = null;
        C.data.castTotal = null;
      }
      if (!(await C.beats(t))) continue;
      await C.hit(t, await C.roll("1d6+Pot/2", F("GM.Spell.orb", { n: i })), { type: "calor" });
    }
    C.castTotal = keep.mine;
    C.data.castTotal = keep.data;
    if (burning) {
      const n = has(actorOf(t), "queimadura") || burning;
      await applyDamage(actorOf(t), n, { source: "dot", type: "calor", quiet: true });
      C.note(F("GM.Spell.burnAgain", { name: escape(t.name), n }));
    }
  }
});

def("Incêndio", {
  async run(C) {
    // User's rule (2026-12-21): a 3×3 of difficult ground up to 6 away; who stands in it at the maintenance tests Corpo or burns ×5
    const rect = await areaFor(C, 6, cell => boxAt(cell, 3));
    if (!rect) return false;
    const dc = C.castTotal ?? C.dc;
    await createZone(C, { kind: "incendio", label: C.name, rect, until: untilIn(3), difficult: true, data: { dc, n: 5 } });
    C.note(L("GM.Spell.fireField"));
  }
});

def("Bendição", { async run(C) { const t = one(C, { range: 4, defaultSelf: true }); if (!t) return false; await C.fx(t, "bencao", 3); } });

def("Tocha Guia", {
  async run(C) {
    const extra = (C.caster.system.mana.value > 0) ? (await askNumber(C.name, L("GM.Spell.lightMana"), { min: 0, max: C.caster.system.mana.value, value: 0 })) ?? 0 : 0;
    if (extra && !(await spendMana(C.caster, extra))) return false;
    const r = 3 + (3 * extra);
    await setLight(C.caster, { bright: r * gridDistance(), dim: (r + 1) * gridDistance(), color: "#ffa040", alpha: 0.4 });
    await setMark(C.caster, "luz", { spell: C.name });
    C.note(F("GM.Spell.light", { n: r }));
    C.button("apagar", L("GM.Spell.act.lightOff"), "fa-lightbulb");
  },
  acts: { apagar: lightOff }
});
async function lightOff(C) { await setLight(C.caster, null); await clearMark(C.caster, "luz"); C.note(L("GM.Spell.lightGone")); }

def("Raio da Fenda", {
  async run(C) {
    const aimed = one(C, { range: 4 });
    if (!aimed) return false;
    const t = C.firstOnPath(aimed, 4);
    if (!t) return void C.note(L("GM.Spell.nothingOnPath"));
    await C.hit(t, await C.roll("2d8+Pot*2", L("GM.Spell.dmg")), { type: "eletrico" });
    await C.fx(t, "choque", 1, "corpo");
  }
});

/** The tokens on a line of n cells to both sides of a token, along an axis. */
function axisLine(t, axis, n) {
  const c = cellOf(t);
  const cells = [];
  for (let k = 1; k <= n; k++) {
    if (axis === "x") cells.push({ c: c.c - k, r: c.r }, { c: c.c + k, r: c.r });
    else cells.push({ c: c.c, r: c.r - k }, { c: c.c, r: c.r + k });
  }
  return cells;
}
const askAxis = name => choose(name, [{ value: "x", label: L("GM.Spell.axisX") }, { value: "y", label: L("GM.Spell.axisY") }]);

def("Frente Fria", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const axis = await askAxis(C.name);
    if (!axis) return false;
    await C.hit(t, await C.roll("2d6+Pot*2", L("GM.Spell.dmgPrimary")), { type: "frio", bonus: has(actorOf(t), "geladura") ? 2 : 0 });
    const others = await C.spare(tokensOn(axisLine(t, axis, 3), x => (x !== t) && C.victim(x)));
    if (others.length) {
      const dmg = await C.roll("2d6+Pot", L("GM.Spell.dmgSecondary"));
      for (const x of others) await C.hit(x, dmg, { type: "frio", area: true, bonus: has(actorOf(x), "geladura") ? 2 : 0 });
    }
  }
});

def("Compasso do Falcão", { async run(C) { const t = one(C, { range: 4, defaultSelf: true }); if (!t) return false; await C.fx(t, "celeridade", 3); } });
def("Compasso do Dodô", { async run(C) { const t = one(C, { range: 4 }); if (!t) return false; await C.fx(t, "lentidao", 3); } });

def("Alabarda Arenosa", {
  async run(C) {
    const aimed = one(C, { range: 4 });
    if (!aimed) return false;
    const t = C.firstOnPath(aimed, 4);
    if (!t) return void C.note(L("GM.Spell.nothingOnPath"));
    const glass = has(actorOf(t), "queimadura") > 0;
    await C.hit(t, await C.roll("1d4+Pot", L("GM.Spell.dmgPiercing")), { ignoreRD: true });
    if (glass) {
      C.note(L("GM.Spell.glass"));
      const list = await C.spare(tokensOn(rectCells(boxAround(t, 2)), x => (x !== t) && C.victim(x)));
      if (list.length) {
        const dmg = await C.roll("1d4+Pot", L("GM.Spell.dmgGlass"));
        for (const x of list) await C.hit(x, dmg, { ignoreRD: true, area: true });
      }
    }
  }
});

def("Gavinhas", {
  async run(C) {
    // User's rule (2026-12-21): or a 2×2 of thorns that makes the ground difficult
    const how = await choose(C.name, [{ value: "alvo", label: L("GM.Spell.vinesTarget") }, { value: "area", label: L("GM.Spell.vinesArea") }]);
    if (!how) return false;
    if (how === "area") {
      const rect = await areaFor(C, 4, cell => ({ c0: cell.c, r0: cell.r, w: 2, h: 2 }));
      if (!rect) return false;
      return void await createZone(C, { kind: "espinhos", label: C.name, rect, until: untilIn(3), difficult: true });
    }
    const t = one(C, { range: 4 });
    if (!t) return false;
    if (await C.fx(t, "enraizado", 2, "corpo")) await setMark(actorOf(t), "gavinhas", { by: C.caster.uuid, durabilidade: 10 + C.sab });
    C.note(F("GM.Spell.rope", { n: C.sab * 2 }));
  }
});

def("Proteção da Sorte Travessa", { async run(C) { const t = one(C, { range: 4, defaultSelf: true }); if (!t) return false; for (const x of [t, ...around(C, t, 1, "friend")]) await C.fx(x, "trevo", 2); } });

def("Coração de Grifo", {
  async run(C) {
    const t = one(C, { range: 4, defaultSelf: true });
    if (!t) return false;
    const id = await choose(C.name, [{ value: "bravura", label: EFFECTS.bravura.name }, { value: "pujanca", label: EFFECTS.pujanca.name }]);
    if (!id) return false;
    await C.fx(t, id, 3);
  }
});
def("Coração de Podorna", { async run(C) { const t = one(C, { range: 4 }); if (!t) return false; for (const x of [t, ...await C.spare(around(C, t, 2, "foe"))]) await C.fx(x, "covardia", 3, "mente"); } });

def("Garoa Quente", {
  async run(C) {
    if (!C.token) return false;
    const rect = boxAround(C.token, 2);
    for (const t of tokensOn(rectCells(rect))) await C.cleanse(t, ["fedorento"]);
    await createZone(C, { kind: "garoa", label: C.name, rect, until: null });
    await setMark(C.caster, "garoa", { item: C.item.id });
    C.note(L("GM.Spell.drizzle"));
    C.button("parar", L("GM.Spell.act.stopChant"), "fa-cloud-rain");
  },
  acts: { async parar(C) { await endDrizzle(C.caster); C.note(L("GM.Spell.drizzleEnd")); } }
});
async function endDrizzle(actor) {
  for (const z of zones().filter(z => (z.kind === "garoa") && (z.owner === actor.uuid))) await deleteZone(z.id);
  await clearMark(actor, "garoa");
}

def("Garra do Inverno", {
  async run(C) {
    // User's rule (2026-12-21): every foe within 2 of the target, 2d4 + Potência and 2 Geladura, both on a failed Mente
    const t = one(C, { range: 4 });
    if (!t) return false;
    const list = [t, ...await C.spare(around(C, t, 2, "foe"))];
    const dmg = await C.roll("2d4+Pot", L("GM.Spell.dmg"));
    const dc = await C.accuracy();
    for (const x of list) {
      if (!C.crit && !C.gem && (await resist(actorOf(x), "mente", dc, null, { source: C.caster, label: C.name })).passed) { C.note(F("GM.Spell.crossResisted", { name: escape(x.name), dc })); continue; }
      await C.hit(x, dmg, { type: "frio", area: x !== t, sure: true });
      await C.fx(x, "geladura", 2, null);
    }
  }
});
def("Bolha Mágica", { async run(C) { const t = one(C, { range: 4 }); if (!t) return false; await C.fx(t, "bolhamagica", 3, "mente"); } });
def("Canção da Maré", { async run(C) { const t = one(C, { range: 4, defaultSelf: true }); if (!t) return false; for (const x of [t, ...around(C, t, 1, "friend")]) await C.fx(x, "fortificar", 3); } });
def("Canção do Abismo", { async run(C) { const t = one(C, { range: 4 }); if (!t) return false; for (const x of [t, ...await C.spare(around(C, t, 1, "foe"))]) await C.fx(x, "fragil", 3, "mente"); } });

def("Eclipse de Moroi", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const a = actorOf(t);
    const formula = C.crit ? `(${C.fixed("2d10+Pot*2")}) * 2` : C.fixed("2d10+Pot*2");
    await setMark(a, "eclipse", { by: C.caster.uuid, formula, round: round(), level: C.level, arcano: C.arcano });
    if (kind.beast(a) && !kind.elite(a)) await C.fx(t, "furia", 3, null, { noCrit: true });
    C.note(F("GM.Spell.glyph", { name: escape(t.name) }));
    C.button("detonar", L("GM.Spell.act.detonate"), "fa-moon", { target: t.uuid });
  },
  acts: {
    async detonar(C) {
      const t = fromUuidSync(C.data.store?.target);
      if (!t || !markOf(actorOf(t), "eclipse")) return void C.note(L("GM.Spell.glyphGone"));
      await eclipseBurst(actorOf(t));
    }
  }
});
async function eclipseBurst(actor) {
  const m = markOf(actor, "eclipse");
  if (!m) return;
  await clearMark(actor, "eclipse");
  const roll = await new Roll(m.formula).evaluate();
  const caster = fromUuidSync(m.by);
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: caster }), flavor: `<span class="gm-flavor">${F("GM.Spell.glyphBurst", { name: escape(actor.name) })}</span>` });
  await applyDamage(actor, roll.total, { type: "magico", source: "spell", attacker: caster, spellLevel: m.level, arcano: m.arcano });
  // User's rule (2026-12-21): the foes beside it are caught too
  const tok = tokenOfActor(actor);
  for (const x of tok ? sceneTokens().filter(o => (o !== tok) && adjacent(tok, o) && (o.disposition === tok.disposition) && !kind.object(actorOf(o))) : []) {
    await applyDamage(actorOf(x), roll.total, { type: "magico", source: "spell", attacker: caster, spellLevel: m.level, arcano: m.arcano, area: true, token: x });
  }
}

def("Eco Silencioso", {
  async run(C) {
    const cell = await cellFor(C, 4, L("GM.Spell.pickFree"));
    if (!cell) return false;
    const spot = cellFree(cell) ? cell : freeCellsAround(cell, 1)[0];
    if (!spot) return void C.note(L("GM.Spell.noRoom"));
    await summon(C, { name: F("GM.Spell.echoName", { name: C.caster.name }), img: C.token?.texture?.src ?? C.caster.img, cell: spot, energia: 1, kind: "eco", alpha: 0.75, deslocamento: 5 });
    C.note(L("GM.Spell.echo"));
  }
});

def("Seu Medo", {
  async run(C) {
    const t = one(C, { range: 6 });
    if (!t) return false;
    const a = actorOf(t);
    if (kind.fearless(a)) return void C.note(F("GM.Spell.fearless", { name: escape(t.name) }));
    if (markOf(a, "seumedo") === canvas.scene?.id) return void C.note(F("GM.Spell.immuneScene", { name: escape(t.name) }));
    if (!C.crit && (await resist(a, "mente", C.dc, C.name)).passed) {
      await setMark(a, "seumedo", canvas.scene?.id ?? true);
      return void C.note(F("GM.Spell.fearSeen", { name: escape(t.name) }));
    }
    await C.fx(t, "medo", 3, null);
  }
});

// Anyone may cast it (user's request, 2026-12-10: "exclusivo para Erankos caninos" removed)
def("Selvageria Lupina", {
  async run(C) {
    const t = one(C, { range: 4, defaultSelf: true });
    if (!t) return false;
    // User's rule (2026-12-21): everyone within 2 of the target
    const list = [t, ...await C.spare(sceneTokens().filter(x => (x !== t) && (x !== C.token) && (squares(t, x) <= 2) && C.victim(x) && !kind.object(actorOf(x))))];
    if (isNight()) C.note(L("GM.Spell.night"));
    for (const x of list) await (isNight() ? C.fx(x, "furia", 5, null) : C.fx(x, "furia", 3, "mente"));
  }
});

def("Orbe Sinistro", {
  async run(C) {
    await setMark(C.caster, "luz", { spell: C.name, orbe: true });
    await sinisterGlow(C.caster);
    C.button("apagar", L("GM.Spell.act.lightOff"), "fa-lightbulb");
  },
  acts: { apagar: lightOff }
});
/** Orbe Sinistro: the stronger the foes within 10, the more purple and bright. */
async function sinisterGlow(actor) {
  const me = tokenOfActor(actor);
  if (!me) return;
  const foes = sceneTokens().filter(t => (t.disposition !== me.disposition) && (squares(me, t) <= 10));
  const threat = foes.reduce((n, t) => n + (kind.boss(actorOf(t)) ? 3 : (kind.elite(actorOf(t)) ? 2 : 1)), 0);
  const colors = ["#8d7bb8", "#8a4fd0", "#7a22e0", "#6a00ff"];
  await setLight(actor, { bright: 3 * gridDistance(), dim: 4 * gridDistance(), color: colors[Math.min(3, Math.floor(threat / 2))], alpha: Math.min(0.8, 0.3 + (threat * 0.08)) });
}

def("Lapso Temporal", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const r = await C.hit(t, await C.roll("2d12+Pot", L("GM.Spell.dmg")), { now: true });
    if (r.damage) await setMark(actorOf(t), "lapso", { amount: r.damage, by: C.caster.uuid, level: C.level, arcano: C.arcano });
    const me = game.combat?.combatants.find(c => c.actor === C.caster);
    if (me && (me.initiative !== null)) await write(me, { initiative: me.initiative + 1 });
    C.note(L("GM.Spell.lapse"));
  }
});

def("Roda Gravitacional", {
  async run(C) {
    const cell = await boxFor(C, 5, 3);
    if (!cell) return false;
    for (const x of await C.spare(tokensOn(rectCells(boxAt(cell, 3)), x => C.victim(x)))) await C.fx(x, "derrubado", 1, "corpo");
  }
});

def("Barganha Efêmera", {
  async run(C) {
    const list = C.aim({ range: 4, min: 2, max: 2 });
    if (!list) return false;
    const combat = game.combat;
    const [a, b] = list.map(t => combat?.combatants.find(c => c.tokenId === t.id));
    if (!a || !b) return void C.note(L("GM.Spell.notInCombat"));
    if (list.some(t => kind.boss(actorOf(t)))) return void C.note(L("GM.Spell.bossResists"));
    // User's rule (2026-12-21): or every effect of the two, each one taking the other's
    if ((await choose(C.name, [{ value: "ini", label: L("GM.Spell.swapInit") }, { value: "fx", label: L("GM.Spell.swapFx") }])) === "fx") {
      const [x, y] = list.map(actorOf);
      const of = act => Object.entries(effectStacks(act)).filter(([id]) => EFFECTS[id] && !["elite", "boss", "morto", "inconsciente", "limiar", "quasemorto", "atordoado", "exaurido", "esquadrao"].includes(id));
      const fx = [of(x), of(y)];
      for (const [act, mine] of [[x, fx[0]], [y, fx[1]]]) for (const [id] of mine) await setStacks(act, id, 0);
      for (const [act, theirs] of [[x, fx[1]], [y, fx[0]]]) for (const [id, n] of theirs) await setStacks(act, id, n);
      return void C.note(F("GM.Spell.fxSwapped", { a: escape(list[0].name), b: escape(list[1].name) }));
    }
    const ia = a.initiative;
    await write(a, { initiative: b.initiative });
    await write(b, { initiative: ia });
    C.note(F("GM.Spell.initSwap", { a: escape(a.name), b: escape(b.name) }));
  }
});

def("Pó de Oricalco", {
  async run(C) {
    const t = one(C, { range: 1, defaultSelf: false });
    if (!t) return false;
    const a = actorOf(t);
    if (kind.construct(a) || kind.object(a)) await C.heal(t, await C.roll("1d4+Sab", L("GM.Spell.repair"), "heal"), { instant: false });
    else C.note(L("GM.Spell.mended"));
  }
});

def("Lâmpada Astuta", {
  async run(C) {
    await setLight(C.caster, { bright: 3 * gridDistance(), dim: 4 * gridDistance(), color: "#ffe14d", alpha: 0.45 });
    await setMark(C.caster, "luz", { spell: C.name });
    C.note(F("GM.Spell.light", { n: 3 }));
    C.button("apagar", L("GM.Spell.act.lightOff"), "fa-lightbulb");
  },
  acts: { apagar: lightOff }
});

def("Tentáculos Nefastos", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const list = [t, ...await C.spare(sceneTokens().filter(x => (x !== t) && C.victim(x) && (squares(t, x) === 1)))];
    const dmg = await C.roll("2d10+Pot", L("GM.Spell.dmg"));
    for (const x of list) {
      await C.fx(x, "agarrado", 2, null, { noCrit: true });
      if (has(actorOf(x), "agarrado")) await C.hit(x, dmg, { area: x !== t, sure: true });
      await setMark(actorOf(x), "tentaculos", { by: C.caster.uuid, until: untilIn(2), heal: C.fixed("1d4+Sab/3") });
    }
    C.note(F("GM.Spell.grabbed", { n: list.length, f: C.pot * 10 }));
  }
});

def("Peste Ígnea", {
  async run(C) {
    const list = await crossVictims(C, 4);
    if (!list) return false;
    // User's rule (2026-12-21): the cross stays as ground of flames: 5 Queimadura at the maintenance to whoever stands on it
    if (C.lastArea) await createZone(C, { kind: "peste", label: C.name, rect: C.lastArea.rect, cells: C.lastArea.cells, until: untilIn(3), difficult: true, data: { n: 5 } });
    if (!list.length) return;
    const dmg = await C.roll("1d8+Pot*2", L("GM.Spell.dmg"));
    for (const t of list) {
      const a = actorOf(t);
      await C.hit(t, dmg, { type: "calor", area: true, sure: true });
      if (!has(a, "queimadura")) continue;
      const n = has(a, "queimadura") * 2;
      await applyDamage(a, n, { source: "dot", type: "calor", quiet: true });
      await setStacks(a, "queimadura", 0);
      await setStacks(a, "fogoselvagem", Math.min(10, has(a, "fogoselvagem") + n), { flags: { magia: C.name, nivel: C.level, categoria: "dano" } });
      await applyDamage(a, 3 * has(a, "fogoselvagem"), { source: "dot", type: "calor", quiet: true });
      await wildfireSpread(a);
      C.note(F("GM.Spell.wildfire", { name: escape(t.name), n }));
    }
  }
});

def("Vazio Congelante", {
  async run(C) {
    const list = await crossVictims(C, 4);
    if (!list) return false;
    if (!list.length) return;
    const dmg = await C.roll("1d8+Pot*2", L("GM.Spell.dmg"));
    for (const t of list) {
      await C.hit(t, dmg, { type: "frio", area: true, sure: true });
      await C.fx(t, "gelonegro", 1, null, { noCrit: true });
    }
  }
});

def("Sacrifício", {
  castMods(mods) { mods.cost = 0; mods.notes.push(L("GM.Spell.sacrificeCost")); return mods; },
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const candidates = [C.token, ...sceneTokens().filter(x => C.friend(x) && (x !== C.token) && !kind.object(actorOf(x)))].filter(Boolean);
    const uuid = (candidates.length > 1) ? await pickFrom(C.name, L("GM.Spell.whoPays"), candidates.map(x => ({ value: x.uuid, label: x.name }))) : candidates[0]?.uuid;
    const payerTok = uuid && fromUuidSync(uuid);
    const payer = payerTok ? actorOf(payerTok) : C.caster;
    const sac = Math.floor(payer.system.energia.max / 2);
    await write(payer, { "system.energia.value": payer.system.energia.value - sac });
    await setMark(payer, "sacrificio", { cap: payer.system.energia.max - sac, until: untilIn(2) });
    C.note(F("GM.Spell.sacrificed", { name: escape(payer.name), n: sac }));
    const target = actorOf(t);
    if (C.friend(t) && (target.system.energia.value <= 0)) {
      const back = Math.floor(sac / 2);
      await write(target, { "system.energia.value": back });
      for (const e of negatives(target)) await setStacks(target, statusOf(e), 0);
      return void C.note(F("GM.Spell.revived", { name: escape(t.name), n: back }));
    }
    await C.hit(t, sac * 2, { ignoreRD: true, ignoreBarrier: true, unblockable: true });
  }
});

def("Contrato da Agonia", {
  async run(C) {
    const t = one(C, { range: 3 });
    if (!t) return false;
    await setMark(C.caster, "contrato", { partner: actorOf(t).uuid, until: untilIn(3) });
    await setMark(actorOf(t), "contrato", { partner: C.caster.uuid, until: untilIn(3) });
    C.note(F("GM.Spell.pact", { name: escape(t.name) }));
  }
});

def("Mortalha de Benu", {
  async run(C) {
    const t = one(C, { range: 4, defaultSelf: true });
    if (!t) return false;
    const a = actorOf(t);
    const q = has(a, "queimadura");
    const stacks = q + has(a, "regeneracao");
    if (stacks) await C.heal(t, 2 * stacks, { instant: true });
    if (q) { await setStacks(a, "queimadura", 0); C.note(F("GM.Spell.burnToRegen", { name: escape(t.name), n: q })); }
    const n = (C.crit ? 6 : 3) + q;
    await C.heal(t, n, { instant: false });
    await setStacks(a, "regeneracao", has(a, "regeneracao") + n, { flags: { magia: C.name, nivel: C.level, categoria: "cura" } });
    C.note(F("GM.Spell.regen", { name: escape(t.name), n }));
  }
});

def("Brisa Fresca", {
  async run(C) {
    const t = one(C, { range: 4, noSelf: true });
    if (!t) return false;
    await C.heal(t, await C.roll("2d4+Sab", L("GM.Spell.heal"), "heal"));
    await C.fx(t, "algido", 5);
  }
});

async function purge(C, ids, formula = "1d4+Pot", mana = null) {
  const t = one(C, { range: 4, defaultSelf: true });
  if (!t) return false;
  await C.cleanse(t, ids);
  if (actorOf(t) === C.caster) C.note(L("GM.Spell.selfNoHeal"));
  else await C.heal(t, await C.roll(formula, L("GM.Spell.heal"), "heal"));
  // Remanso (user's rule, 2026-12-21): 1d2 + 1 of Mana too
  if (mana) {
    const n = await C.dice(mana, L("GM.Spell.manaBack"));
    const a = actorOf(t);
    await write(a, { "system.mana.value": Math.min(a.system.mana.max, a.system.mana.value + n) });
  }
}
def("Petricor", { run: C => purge(C, ["veneno", "peconha", "sangramento", "choque"], "3d4+Sab") });
def("Remanso", { run: C => purge(C, ["sangramento", "desorientar", "enraizado", "ofuscado"], "1d4+Pot", "1d2+1") });

def("Véu Protetor", { async run(C) { const t = one(C, { range: 4, defaultSelf: true }); if (!t) return false; await C.fx(t, "veu", 3); } });

async function wardBarrier(C, formula, mark) {
  const t = one(C, { range: 4, defaultSelf: true });
  if (!t) return false;
  await C.barrier(t, await C.roll(formula, L("GM.Spell.barrierRoll"), "barrier"));
  await setMark(actorOf(t), mark, true);
  C.note(L(`GM.Spell.${mark}`));
}
def("Bafagem Protetora", { run: C => wardBarrier(C, "2d4+Sab", "bafagem") });
def("Tapume de Kelpie", { run: C => wardBarrier(C, "1d8+Sab", "tapume") });

async function kyrie(C, kindOf) {
  const t = one(C, { range: 4, defaultSelf: true });
  if (!t) return false;
  await setMark(actorOf(t), "kyrie", { kind: kindOf });
  C.note(L(`GM.Spell.kyrie.${kindOf}`));
}
def("Kyrie Eleison", { run: C => kyrie(C, "eleison") });
def("Kyrie Profanum", { run: C => kyrie(C, "profanum") });

def("Mordida do Wendigo", {
  async run(C) {
    const t = one(C, { range: 1 });
    if (!t) return false;
    if (kind.undead(actorOf(t))) return void C.note(F("GM.Spell.undeadFeeds", { name: escape(t.name) }));
    // User's rule (2026-12-14): 2d6 + Força × 2, a festering wound hard to heal (Anti-Cura)
    await C.hit(t, await C.roll("2d6+Força*2", L("GM.Spell.dmg")));
    await C.fx(t, "anticura", 2);
  }
});
/** Cobra and Anátema (user's rule, 2026-12-14): the target and the ones adjacent to it, each with its own test. */
async function spreadCurse(C, id, test) {
  const t = one(C, { range: 4 });
  if (!t) return false;
  const near = sceneTokens().filter(x => (x !== t) && (x !== C.token) && adjacent(t, x) && C.victim(x) && !kind.object(actorOf(x)));
  for (const x of [t, ...(await C.spare(near))]) await C.fx(x, id, 3, test);
}
def("Cobra", {
  async run(C) {
    // User's rule (2026-12-21): the target takes the venom; the ones beside it, 3d4 + Potência and the venom
    const t = one(C, { range: 4 });
    if (!t) return false;
    await C.fx(t, "veneno", 3, "corpo");
    const near = await C.spare(sceneTokens().filter(x => (x !== t) && (x !== C.token) && adjacent(t, x) && C.victim(x) && !kind.object(actorOf(x))));
    const dmg = near.length ? await C.roll("3d4+Pot", L("GM.Spell.dmgSecondary")) : 0;
    for (const x of near) { await C.hit(x, dmg, { area: true }); await C.fx(x, "veneno", 3, "corpo"); }
  }
});
def("Anátema", {
  async run(C) {
    // User's rule (2026-12-21): everyone within 3 of the target that fails Mente
    const t = one(C, { range: 4 });
    if (!t) return false;
    const near = await C.spare(sceneTokens().filter(x => (x !== t) && (x !== C.token) && (squares(t, x) <= 3) && C.victim(x) && !kind.object(actorOf(x))));
    for (const x of [t, ...near]) await C.fx(x, "maldicao", 3, "mente");
  }
});

def("Névoa Fétida", {
  async run(C) {
    // User's rule (2026-12-14): a sickly mist that lingers until a wind blows it away, and makes the ground difficult
    const rect = await areaFor(C, 4, cell => boxAt(cell, 3));
    if (!rect) return false;
    for (const x of tokensOn(rectCells(rect))) await C.fx(x, "fedorento", 3, null, { noCrit: true });
    await createZone(C, { kind: "fetida", label: C.name, rect, until: null, difficult: true });
  }
});

def("Glifo da Paralisia", {
  async run(C) {
    const rect = await areaFor(C, 2, cell => ({ c0: cell.c, r0: cell.r, w: 2, h: 2 }), L("GM.Spell.pickGlyph"));
    if (!rect) return false;
    await createZone(C, { kind: "glifo", label: C.name, rect, hidden: true, until: untilIn(3), data: { dc: C.castTotal ?? C.dc } });
    C.note(F("GM.Spell.glyphHidden", { dc: C.castTotal ?? C.dc }));
  }
});

/* ==================================================================================================== Ranque B */

def("Espadas Prismáticas", {
  async castMods(mods, actor, item) {
    const n = await askNumber(item.name, L("GM.Spell.howManySwords"), { min: 1, max: 7, value: 3 });
    const swords = n ?? 1;
    mods.cost += swords;
    mods.dificuldade += swords;
    mods.notes.push(F("GM.Spell.swords", { n: swords }));
    await stash(actor, item, swords);
    return mods;
  },
  async run(C) {
    const n = (await unstash(C.caster, C.item)) ?? 1;
    const list = C.aim({ range: 4 });
    if (!list) return false;
    const share = await splitSwords(C, list, n);
    for (const [i, t] of list.entries()) {
      const k = share[i];
      if (!k) continue;
      let total = 0;
      for (let j = 0; j < k; j++) total += await C.roll("1d2+Pot/2", F("GM.Spell.blade", { n: j + 1, name: t.name }));
      await C.hit(t, total, { ignoreBarrier: true });
      if (k >= 3) await C.fx(t, "ofuscado", 3, "mente", { dc: C.dc + n });
      if (k >= 5) await C.fx(t, "fragil", 3, "corpo");
      if (k >= 7) await C.fx(t, "silencio", 3, null);
    }
  }
});
async function splitSwords(C, list, n) {
  if (list.length === 1) return [n];
  const rows = list.map((t, i) => `<div class="form-group"><label>${escape(t.name)}</label><input type="number" name="t${i}" value="${i === 0 ? n : 0}" min="0" max="${n}"></div>`).join("");
  const out = await foundry.applications.api.DialogV2.prompt({ classes: ["guerreirosmagicos", "gm-dialog"],
    window: { title: C.name }, content: `<p>${F("GM.Spell.splitSwords", { n })}</p>${rows}`,
    ok: { label: L("GM.Spell.ok"), callback: (ev, b) => list.map((t, i) => Math.max(0, Number(b.form.elements[`t${i}`].value) || 0)) }, rejectClose: false
  }).catch(() => null);
  if (!out) return [n];
  let left = n;
  return out.map(k => { const v = Math.min(k, left); left -= v; return v; });
}

def("Big Bang", {
  async run(C) {
    // User's rules (2026-12-21): a 3×3 up to 6 away, everyone in it; the ground burns 1 round (4d6 at the maintenance)
    const rect = await areaFor(C, 6, cell => boxAt(cell, 3));
    if (!rect) return false;
    const list = await C.spare(tokensOn(rectCells(rect), x => C.victim(x)));
    const dmg = list.length ? await C.roll("2d8+Pot*2", L("GM.Spell.dmg")) : 0;
    for (const x of list) { await C.hit(x, dmg, { type: "calor", area: true }); await C.fx(x, "queimadura", 3, "corpo"); }
    await createZone(C, { kind: "chamas", label: C.name, rect, until: untilIn(1), data: { dmg: C.crit ? "(4d6) * 2" : "4d6" } });
  }
});

def("Muro de Fogo", {
  async run(C) {
    const cell = await pickCell(L("GM.Spell.pickWall"));
    if (!cell) return false;
    if (C.token && (squaresToCell(C.token, cell) > 4)) { ui.notifications.warn(F("GM.Spell.cellTooFar", { n: 4 })); return false; }
    const across = await choose(C.name, [{ value: "h", label: L("GM.Spell.horizontal") }, { value: "v", label: L("GM.Spell.vertical") }]);
    if (!across) return false;
    const rect = acrossCells(C, cell, 2, across === "h");
    if (rectCells(rect).some(c => !cellFree(c))) { ui.notifications.warn(L("GM.Spell.wallOccupied")); return false; }
    const extra = (C.caster.system.mana.value > 0) ? (await askNumber(C.name, L("GM.Spell.wallPush"), { min: 0, max: C.caster.system.mana.value, value: 0 })) ?? 0 : 0;
    if (extra) await spendMana(C.caster, extra);
    const dmg = C.crit ? `(${C.fixed("2d8+Pot*2")}) * 2` : C.fixed("2d8+Pot*2");
    await createZone(C, { kind: "muro", label: C.name, rect, until: untilIn(3), data: { dmg, dc: C.dc, push: 1 + extra, burn: 3 } });
    C.note(F("GM.Spell.fireWall", { n: 1 + extra }));
  }
});

def("Lauda Odara", { async run(C) { const t = one(C, { range: 4, defaultSelf: true }); if (!t) return false; await C.fx(t, "bencao", 3); await C.fx(t, "ardor", 3); } });

def("Moção Fotométrica", {
  async castMods(mods, actor, item) {
    const point = actor.getFlag(SYSTEM_ID, "motion");
    const mode = point ? await choose(item.name, [{ value: "go", label: L("GM.Spell.motionGo") }, { value: "mark", label: L("GM.Spell.motionMark") }]) : "mark";
    let n = 0;
    if (mode === "go") n = (await askNumber(item.name, L("GM.Spell.motionWho"), { min: 0, max: Math.max(0, attributeValue(actor, "sabedoria")), value: 0 })) ?? 0;
    mods.cost += 2 * n;
    await stash(actor, item, { mode: mode ?? "mark", n });
    if (n) mods.notes.push(F("GM.Spell.motionCost", { n }));
    return mods;
  },
  async run(C) {
    const choice = (await unstash(C.caster, C.item)) ?? { mode: "mark", n: 0 };
    if (!C.token) return false;
    if (choice.mode === "mark") {
      await C.caster.setFlag(SYSTEM_ID, "motion", { sceneId: canvas.scene.id, x: C.token.x, y: C.token.y, scene: canvas.scene.name });
      return void C.note(F("GM.Spell.motionMarked", { scene: escape(canvas.scene.name) }));
    }
    if (isNight()) return void C.note(L("GM.Spell.noSun"));
    const point = C.caster.getFlag(SYSTEM_ID, "motion");
    const allies = C.targets().filter(t => C.friend(t) && (t !== C.token) && (squares(C.token, t) <= 2)).slice(0, choice.n);
    await gmOp("teleport", [C.token.uuid, ...allies.map(t => t.uuid)], point.sceneId, { x: point.x, y: point.y });
    C.note(F("GM.Spell.motionGone", { n: allies.length + 1, scene: escape(point.scene ?? "") }));
  }
});

def("Lança Silenciosa de Zéfiro", {
  async run(C) {
    const t = one(C, { range: 5 });
    if (!t) return false;
    await C.hit(t, await C.roll("2d6+Pot*3", L("GM.Spell.dmg")));
    await C.fx(t, "silencio", 3, "corpo");
  }
});

def("Descarga Elétrica", {
  async run(C) {
    // User's rule (2026-12-21): everyone within 2 of the caster
    const list = await C.spare(victimsNear(C, 2));
    if (!list.length) return void C.note(L("GM.Spell.noFoesNear"));
    const dmg = await C.roll("1d6+Força*2", L("GM.Spell.dmg"));
    const shocked = has(C.caster, "choque") > 0;
    for (const t of list) {
      await C.hit(t, dmg, { type: "eletrico", area: true });
      if (shocked) await C.fx(t, "choque", 1, "mente");
    }
    if (shocked) { await setStacks(C.caster, "choque", 0); C.note(L("GM.Spell.shockSpread")); }
  }
});

def("Leque de Adagas", {
  async run(C) {
    await setMark(C.caster, "leque", { formula: C.fixed("1d4+Pot"), crit: C.crit, level: C.level, arcano: C.arcano, left: 3 });
    C.note(L("GM.Spell.daggersReady"));
  }
});

def("Desejo de Urano", {
  async run(C) {
    const effects = Object.entries(CONFIG.weatherEffects ?? {}).map(([k, v]) => ({ value: k, label: game.i18n.localize(v.label ?? k) }));
    const weather = await pickFrom(C.name, L("GM.Spell.weatherPick"), [{ value: "", label: L("GM.Spell.clearSky") }, ...effects]);
    if (weather === null) return false;
    const prev = canvas.scene.weather ?? "";
    const delay = await C.dice("1d4", L("GM.Spell.weatherDelay"));
    if (game.combat?.started) {
      await setMark(C.caster, "urano", { scene: canvas.scene.uuid, weather, at: round() + delay, prev, applied: false });
      C.note(F("GM.Spell.weatherSoon", { n: delay }));
    } else {
      await gmOp("weather", canvas.scene.uuid, weather);
      await setMark(C.caster, "urano", { scene: canvas.scene.uuid, weather, prev, applied: true });
      C.note(L("GM.Spell.weatherNow"));
    }
    C.button("encerrar", L("GM.Spell.act.endWeather"), "fa-cloud-sun");
  },
  acts: {
    async encerrar(C) {
      const m = markOf(C.caster, "urano");
      if (m) await gmOp("weather", m.scene, m.prev ?? "");
      await clearMark(C.caster, "urano");
      C.note(L("GM.Spell.weatherBack"));
    }
  }
});

/** Wind takes away gases and smells (Lufada de Ar, Emissário de Notus): the gas zones within n squares of a token. */
function dispelGases(C, tok, n, keep = []) {
  for (const z of zones().filter(z => ["fetida", "misteriosa", "borrasca"].includes(z.kind) && !keep.includes(z.kind))) {
    if (zoneCells(z).some(c => squaresToCell(tok, c) <= n)) { deleteZone(z.id); C.note(F("GM.Spell.gasGone", { zone: escape(z.label ?? z.spell) })); }
  }
}
def("Emissário de Notus", {
  async run(C) {
    if (!C.token) return false;
    // User's rule (2026-12-21): only the allies around, 5 Furor; mists, clouds, gases, smells and the weather go, no test
    for (const t of [C.token, ...friendsNear(C, 3).filter(t => t !== C.token)]) await C.fx(t, "furor", 5);
    for (const t of sceneTokens()) if (has(actorOf(t), "fedorento")) await C.cleanse(t, ["fedorento"]);
    dispelGases(C, C.token, 999);
    if (canvas.scene?.weather) { await gmOp("weather", canvas.scene.uuid, ""); C.note(L("GM.Spell.weatherGone")); }
  }
});

def("Armadura Elétrica", {
  async run(C) {
    await setMark(C.caster, "armadura", { until: untilIn(3), formula: C.fixed("2d8+Pot*2"), dc: C.dc, level: C.level, arcano: C.arcano });
    if (C.token) await C.barrier(C.token, await C.roll("2d8+Sab*2", L("GM.Spell.barrierRoll"), "barrier"));
    C.note(L("GM.Spell.armorOn"));
    C.button("relampago", L("GM.Spell.act.bolt"), "fa-bolt-lightning");
  },
  acts: {
    async relampago(C) {
      if (!markOf(C.caster, "armadura")) return void C.note(L("GM.Spell.armorGone"));
      if (!(await payResources(C.caster, 10, L("GM.Spell.act.bolt")))) return false;
      const cell = await pickCell(F("GM.Spell.pickBolt", { n: C.pot }));
      if (!cell || !C.token) return false;
      if ((squaresToCell(C.token, cell) > C.pot) || !cellFree(cell)) { ui.notifications.warn(F("GM.Spell.cellTooFar", { n: C.pot })); return false; }
      await write(C.token, { x: cell.c * canvas.grid.size, y: cell.r * canvas.grid.size }, { gmForced: true, animate: false });
      C.note(L("GM.Spell.bolted"));
    }
  }
});

def("Lágrimas de Pedra", {
  async run(C) {
    // User's rules (2026-12-21): a 3×3 up to 6 away; three rocks of 2d6 + Potência on three different targets (one alone takes all)
    const rect = await areaFor(C, 6, cell => boxAt(cell, 3));
    if (!rect) return false;
    const list = await C.spare(tokensOn(rectCells(rect), t => C.victim(t)));
    if (!list.length) return void C.note(L("GM.Spell.noneInArea"));
    const order = [...list].sort(() => Math.random() - 0.5);
    for (let i = 1; i <= 3; i++) {
      const t = order[(i - 1) % order.length];
      await C.hit(t, await C.roll("2d6+Pot", F("GM.Spell.rockOn", { n: i, name: t.name })));
    }
  }
});

def("Farpas Mandrágora", {
  async run(C) {
    // User's rule (2026-12-21): a line 1-…-7, every leaf rolled apart for each target
    if (!C.token) return false;
    const area = await lineFor(C, 7);
    if (!area) return false;
    const list = await C.spare(tokensOn(area.cells, t => (t !== C.token) && C.victim(t)));
    if (!list.length) return void C.note(L("GM.Spell.noneInArea"));
    for (let i = 1; i <= 3; i++) {
      for (const t of list) {
        const dmg = await C.roll("1d4+Pot/2", F("GM.Spell.leafOn", { n: i, name: t.name }));
        const rooted = has(actorOf(t), "enraizado") > 0;
        await C.hit(t, dmg, { area: true });
        await C.fx(t, "sangramento", 1, rooted ? null : "corpo");
      }
    }
  }
});

def("Super Derretimento", {
  async run(C) {
    const cell = await boxFor(C, 4, 3);
    if (!cell) return false;
    const dmg = C.crit ? `(${C.fixed("2d12+Pot*2")}) * 2` : C.fixed("2d12+Pot*2");
    await createZone(C, { kind: "derretimento", label: C.name, rect: boxAt(cell, 3), until: untilIn(3), difficult: true, data: { dmg } });
    C.note(L("GM.Spell.melt"));
  }
});

def("Borrasca de Areia", {
  async run(C) {
    const cell = await boxFor(C, 4, 5);
    if (!cell) return false;
    const zone = { kind: "borrasca", label: C.name, rect: boxAt(cell, 5), until: untilIn(3), difficult: true, data: { dmg: C.fixed("2d4+Pot") }, owner: C.caster.uuid, disposition: C.token?.disposition ?? 0 };
    await createZone(C, zone);
    await ZONES.borrasca.tick(zone);
  }
});

def("Totem do Dao", {
  async run(C) {
    const cell = await cellFor(C, 4, L("GM.Spell.pickFree"));
    if (!cell) return false;
    const spot = cellFree(cell) ? cell : freeCellsAround(cell, 1)[0];
    if (!spot) return void C.note(L("GM.Spell.noRoom"));
    await summon(C, { name: L("GM.Spell.totem"), img: "icons/svg/obelisk.svg", cell: spot, energia: 10 + (C.sab * 2), object: true, kind: "totem", tint: "#7fd6a0", data: { heal: C.fixed("2d8+Sab") } });
    for (const t of sceneTokens().filter(t => C.friend(t) && !kind.object(actorOf(t)) && (squaresToCell(t, spot) <= 2) && !has(actorOf(t), "gaia"))) await C.fx(t, "gaia", 3, null, { noCrit: true });
    C.note(L("GM.Spell.totemUp"));
  }
});

def("Esfinge Vítrea", {
  async run(C) {
    // User's rule (2026-12-21): an area; the damage of whoever is in it comes out of the Sphinx first
    const rect = await areaFor(C, 4, cell => boxAt(cell, 3));
    if (!rect) return false;
    const n = 10 + (C.sab * 5);
    await createZone(C, { kind: "esfinge", label: C.name, rect, until: untilIn(3), data: { left: n, max: n }, owner: C.caster.uuid, disposition: C.token?.disposition ?? 0 });
    C.note(F("GM.Spell.sphinxArea", { n }));
  }
});

def("Névoa Misteriosa", {
  async run(C) {
    if (!C.token) return false;
    // A 2×2 mist placed by hand next to the caster; it drifts away from the caster (user's request, 2026-12-15)
    const rect = await areaFor(C, 3, cell => boxAt(cell, 3));
    if (!rect) return false;
    const dir = dirTo(cellOf(C.token), { c: rect.c0 + 1, r: rect.r0 + 1 });
    const zone = { kind: "misteriosa", label: C.name, rect, until: untilIn(3), data: { dir, dmg: C.fixed("1d6+Pot") }, owner: C.caster.uuid, disposition: C.token.disposition };
    await createZone(C, zone);
    await mistHide(zone);
    C.note(L("GM.Spell.mist"));
  }
});

def("Cólera do Mar", {
  async run(C) {
    if (!C.token) return false;
    const list = await C.spare(tokensOn(rectCells(boxAround(C.token, 2)), t => (t !== C.token) && C.victim(t)));
    if (!list.length) return void C.note(L("GM.Spell.noneInArea"));
    const dmg = await C.roll("2d8+Força*2", L("GM.Spell.dmg"));
    for (const t of list) {
      const a = actorOf(t);
      const low = a.system.energia.value <= (a.system.energia.max / 2);
      const extra = low ? await C.roll(C.crit ? "1d8*2" : "1d8", F("GM.Spell.extraDie", { name: t.name }), "other") : 0;
      await C.hit(t, dmg + extra, { area: true });
      await C.fx(t, "molhado", 3, null, { noCrit: true });
    }
  }
});

def("Pó de Diamante", {
  async run(C) {
    if (!C.token) return false;
    const pick = await shapeFor(C, null, cell => coneFrom(C.token, cell, [1, 3, 5, 7]), L("GM.Spell.placeCone"));
    if (!pick) return false;
    const dir = dirTo(cellOf(C.token), pick.cell);
    // User's rule (2026-12-21): a cone 1-3-5-7; the nearer the row, the more dice (+3d8, +2d8, +1d8, none)
    const rows = [1, 3, 5, 7].map((w, i) => coneFrom(C.token, pick.cell, [1, 3, 5, 7].slice(0, i + 1)).slice(i ? [1, 3, 5].slice(0, i).reduce((s, x) => s + x, 0) : 0));
    const rowOf = t => rows.findIndex(cells => covers(t, cells));
    const list = await C.spare(tokensOn(rows.flat(), t => C.victim(t)));
    if (!list.length) return void C.note(L("GM.Spell.noneInArea"));
    const dmg = await C.roll("2d8+Pot*2", L("GM.Spell.dmg"));
    const more = {};
    for (const t of list) {
      const frost = has(actorOf(t), "geladura");
      const n = 3 - rowOf(t);
      if ((n > 0) && !more[n]) more[n] = await C.roll(C.crit ? `${n}d8*2` : `${n}d8`, F("GM.Spell.extraRow", { n }), "other");
      await C.hit(t, dmg + ((n > 0) ? more[n] : 0), { type: "frio", area: true });
      if (frost >= 3) await C.fx(t, "congelado", 1, "corpo", { noCrit: true });
    }
  }
});

def("Aço Hecatonquíro", {
  async run(C) {
    if (!C.token) return false;
    await C.barrier(C.token, await C.roll("10+Sab*3", L("GM.Spell.steel"), "barrier"));
    await setMark(C.caster, "aco", { cost: Math.ceil((C.item.system.custo ?? 5) / 2) });
    C.note(L("GM.Spell.steelOn"));
  }
});

def("Arauto da Chuva", {
  async run(C) {
    const formula = C.fixed("3d4+Sab*2");
    await rainHeal(C.caster, formula, C);
    for (const t of sceneTokens().filter(t => !kind.object(actorOf(t)))) await C.fx(t, "molhado", 1, null, { noCrit: true, quiet: true });
    C.note(L("GM.Spell.rainWet"));
    if (game.combat?.started) await setMark(C.caster, "arauto", { until: untilIn(3), formula, level: C.level, arcano: C.arcano });
    C.note(L("GM.Spell.rain"));
  }
});
/** Arauto da Chuva: every ally on the scene heals (the caster half). */
async function rainHeal(caster, formula, C = null) {
  const me = tokenOfActor(caster);
  const roll = await new Roll(formula).evaluate();
  if (C) { C.rolls.push(roll); C.note(`${L("GM.Spell.heal")}: <strong>${roll.total}</strong>`); }
  else await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: caster }), flavor: `<span class="gm-flavor">Arauto da Chuva — ${L("GM.Spell.heal")}</span>` });
  for (const t of sceneTokens().filter(t => me && (t.disposition === me.disposition) && !kind.object(actorOf(t)))) {
    const self = actorOf(t) === caster;
    await applyHealing(actorOf(t), self ? Math.floor(roll.total / 2) : roll.total, { healer: caster, source: "spell", instant: true });
  }
}

def("Transfusão Sanguínea", {
  async castMods(mods, actor, item) {
    const n = await askNumber(item.name, L("GM.Spell.howMuchBlood"), { min: 1, max: Math.max(1, actor.system.energia.value), value: 5 });
    await stash(actor, item, n ?? 1);
    mods.notes.push(F("GM.Spell.bloodGiven", { n: n ?? 1 }));
    return mods;
  },
  async run(C) {
    const n = (await unstash(C.caster, C.item)) ?? 1;
    const t = one(C, { range: 1, noSelf: true });
    if (!t) return false;
    const a = actorOf(t);
    await write(C.caster, { "system.energia.value": C.caster.system.energia.value - n });
    const mult = ((a.system.energia.value < 0) && sameHeritage(a, C.caster)) ? 3 : 2;
    await C.heal(t, n * mult);
    C.note(F("GM.Spell.transfused", { n, m: mult }));
  }
});

def("Lume do Julgamento", {
  async run(C) {
    // User's rule (2026-12-21): everyone in a 3×3
    const rect = await areaFor(C, 4, cell => boxAt(cell, 3));
    if (!rect) return false;
    for (const t of tokensOn(rectCells(rect), x => (x !== C.token) && !kind.object(actorOf(x)))) await C.fx(t, "karma", 3, null, { noCrit: true, origin: { custo: C.data.cost ?? C.item.system.custo } });
  }
});

def("Vivência Histórica", { async run(C) { C.note(L("GM.Spell.history")); await whisperCaster(C, `<p>${L("GM.Spell.historyGM")}</p>`); } });

def("Miragem Estática", {
  async run(C) {
    if (!C.token) return false;
    const n = await askNumber(C.name, L("GM.Spell.howManyCopies"), { min: 1, max: Math.max(1, C.pot), value: Math.max(1, Math.min(2, C.pot)) });
    if (!n) return false;
    // User's rule (2026-12-21): copies of the chosen target (or of the caster), with its attributes and 1 PEV
    const model = C.targets().find(t => C.within(t, 4)) ?? C.token;
    const a = actorOf(model);
    const attrs = Object.fromEntries(Object.keys(a.system.atributos ?? {}).map(k => [k, a.system.atributos[k].total]));
    const cells = freeCellsAround(model, n);
    for (const cell of cells) await summon(C, { name: F("GM.Spell.mirageName", { name: model.name }), img: model.texture?.src ?? a.img, cell, energia: 1, attrs, kind: "miragem", alpha: 0.8, deslocamento: 0 });
    C.note(F("GM.Spell.mirage", { n: cells.length }));
  }
});

def("Explosão Mental", {
  async run(C) {
    const list = await C.spare(victimsNear(C, 3));
    if (!list.length) return void C.note(L("GM.Spell.noFoesNear"));
    const dmg = await C.roll("1d10+Pot*2", L("GM.Spell.dmg"));
    for (const t of list) {
      const asleep = (has(actorOf(t), "sono") + has(actorOf(t), "sonolento")) > 0;
      await C.hit(t, dmg, { area: true });
      if (asleep) await C.fx(t, "pesadelo", 1, null, { noCrit: true });
      await C.fx(t, "desorientar", 3, "mente");
    }
  }
});

def("Fragmentação da Alma-Eco", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const spirit = kind.spirit(actorOf(t));
    const dmg = await C.roll("3d8+Pot", L("GM.Spell.dmg"));
    await C.hit(t, spirit ? dmg * 2 : dmg);
    if (spirit) C.note(L("GM.Spell.spiritDouble"));
    await C.fx(t, "desalmado", 1, null, { noCrit: true });
  }
});

def("Gume Espartano", {
  async run(C) {
    const dir = await aimDir(C);
    if (!dir || !C.token) return false;
    const list = await C.spare(tokensOn(coneCells(cellOf(C.token), dir, [1, 3, 5]), t => C.victim(t)));
    if (list.length) {
      const dmg = await C.roll("2d8+Força*2", L("GM.Spell.dmg"));
      let kills = 0;
      for (const t of list) if ((await C.hit(t, dmg, { area: true, now: true })).killed) kills++;
      for (let i = 0; i < kills; i++) await C.fx(null, "furia", 3, null, { noCrit: true });
      if (kills) C.note(F("GM.Spell.kills", { n: kills }));
    } else C.note(L("GM.Spell.noneInArea"));
    C.button("bravura", L("GM.Spell.act.spartan"), "fa-fire-flame-curved");
  },
  acts: {
    async bravura(C) {
      if (!(await payResources(C.caster, C.item.system.custo, L("GM.Spell.act.spartan")))) return false;
      await C.fx(null, "bravura", 5, null, { noCrit: true });
    }
  }
});

def("Arco Celeste de Atalanta", {
  async run(C) {
    const charged = (await choose(C.name, [{ value: "yes", label: L("GM.Spell.chargeBow") }, { value: "no", label: L("GM.Spell.noCharge") }])) === "yes";
    const range = charged ? 6 : 4;
    const aimed = one(C, { range });
    if (!aimed) return false;
    const t = C.firstOnPath(aimed, range);
    if (!t) return void C.note(L("GM.Spell.nothingOnPath"));
    await C.hit(t, await C.roll("1d10+Pot*2", L("GM.Spell.dmg")));
    if (charged) await C.fx(t, "derrubado", 1, "corpo");
  }
});

def("Colisão Planetária", {
  async run(C) {
    // User's rule (2026-12-21): every use in the same fight drops one more planet, one die less than the one before
    const used = markOf(C.caster, "colisao")?.n ?? 0;
    const list = await C.spare(victimsNear(C, 2));
    if (list.length) {
      for (let k = 0; k <= used; k++) {
        const dmg = await C.roll(`${Math.max(1, 2 - k)}d12+Pot*2`, F("GM.Spell.planet", { n: k + 1 }));
        for (const t of list) await C.hit(t, dmg, { area: true });
      }
    } else C.note(L("GM.Spell.noFoesNear"));
    await setMark(C.caster, "colisao", { n: used + 1 });
  }
});

def("Diadema Áurico", {
  async run(C) {
    const t = one(C, { range: 4, defaultSelf: true });
    if (!t) return false;
    await setMark(actorOf(t), "diadema", { by: C.caster.uuid });
    C.note(F("GM.Spell.diadem", { name: escape(t.name) }));
  }
});

def("Portal", {
  async run(C) {
    const mode = await choose(C.name, [{ value: "pair", label: L("GM.Spell.portalPair") }, { value: "safe", label: L("GM.Spell.portalSafe") }]);
    if (!mode) return false;
    const a = await pickCell(L("GM.Spell.pickPortalA"));
    if (!a) return false;
    if (C.token && (squaresToCell(C.token, a) > 6)) { ui.notifications.warn(F("GM.Spell.cellTooFar", { n: 6 })); return false; }
    const link = foundry.utils.randomID();
    if (mode === "safe") {
      const scene = await pickFrom(C.name, L("GM.Spell.pickScene"), game.scenes.contents.map(s => ({ value: s.id, label: s.name })));
      if (!scene) return false;
      await createZone(C, { kind: "portal", label: C.name, rect: { c0: a.c, r0: a.r, w: 1, h: 1 }, until: untilIn(1), data: { link, scene } });
    } else {
      const b = await pickCell(L("GM.Spell.pickPortalB"));
      if (!b) return false;
      if ((Math.abs(b.c - a.c) + Math.abs(b.r - a.r)) > 10) { ui.notifications.warn(L("GM.Spell.portalFar")); return false; }
      await createZone(C, { kind: "portal", label: C.name, rect: { c0: a.c, r0: a.r, w: 1, h: 1 }, until: untilIn(1), data: { link, to: b } });
      await createZone(C, { kind: "portal", label: C.name, rect: { c0: b.c, r0: b.r, w: 1, h: 1 }, until: untilIn(1), data: { link, to: a } });
    }
    C.note(L("GM.Spell.portalOpen"));
  }
});

def("Companhia", {
  async run(C) {
    if (!C.token) return false;
    const mode = await pickFrom(C.name, L("GM.Spell.companyMode"), ["familiar", "falso", "seguro", "berco"].map(k => ({ value: k, label: L(`GM.Spell.company.${k}`) })));
    if (!mode) return false;
    let sceneId;
    if (mode === "falso") sceneId = random(game.scenes.contents.filter(s => s !== canvas.scene) .concat(game.scenes.contents.length === 1 ? [canvas.scene] : []))?.id;
    else sceneId = await pickFrom(C.name, L("GM.Spell.pickScene"), game.scenes.contents.map(s => ({ value: s.id, label: s.name })));
    const scene = game.scenes.get(sceneId);
    if (!scene) return false;
    const max = C.sab * 2;
    const others = C.targets().filter(t => (t !== C.token) && (squares(C.token, t) <= 10)).slice(0, max);
    const d = scene.dimensions ?? {};
    const point = { x: scene.initial?.x ?? ((d.sceneX ?? 0) + ((d.sceneWidth ?? 1000) / 2)), y: scene.initial?.y ?? ((d.sceneY ?? 0) + ((d.sceneHeight ?? 1000) / 2)) };
    await gmOp("teleport", [C.token.uuid, ...others.map(t => t.uuid)], scene.id, point);
    C.note(F("GM.Spell.companyGone", { n: others.length + 1, scene: escape(scene.name), mode: L(`GM.Spell.company.${mode}`) }));
  }
});

def("Fogo Frio", {
  async run(C) {
    const list = C.aim({ range: 5, max: 2 });
    if (!list) return false;
    // Two beams, each one rolled apart (user's rule, 2026-12-21: damage twice per casting)
    const beams = (list.length === 1) ? [list[0], list[0]] : list;
    for (const [i, t] of beams.entries()) {
      await C.hit(t, await C.roll("4d4+Pot", F("GM.Spell.beam", { n: i + 1 })));
      await C.fx(t, "queimadura", 2, "mente");
      await C.fx(t, "geladura", 1, "mente");
    }
  }
});

def("Flama Infernal", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const axis = await askAxis(C.name);
    if (!axis) return false;
    const list = [t, ...await C.spare(tokensOn(axisLine(t, axis, 3), x => (x !== t) && C.victim(x)))];
    const dmg = await C.roll("2d8+Pot", L("GM.Spell.dmg"));
    for (const x of list) {
      await C.hit(x, dmg, { type: "calor", area: x !== t });
      if (kind.holy(actorOf(x))) await C.fx(x, "queimadura", easeExtra(actorOf(x), 0, 6), "corpo");
    }
  }
});

def("Rebobinar", {
  castMods(mods) {
    const r = round();
    if (r > 1) { mods.cost += 2 * (r - 1); mods.notes.push(F("GM.Spell.rewindCost", { n: 2 * (r - 1) })); }
    return mods;
  },
  async run(C) {
    const t = one(C, { range: 3, defaultSelf: true });
    if (!t) return false;
    const a = actorOf(t);
    if ((a === C.caster) && ((await C.dice("1d100", L("GM.Spell.chance"))) > 50)) return void C.note(L("GM.Spell.rewindFail"));
    const snap = a.getFlag(SYSTEM_ID, "snapshot");
    if (!snap) return void C.note(F("GM.Spell.noSnapshot", { name: escape(t.name) }));
    await gmOp("rewind", a.uuid);
    C.note(F("GM.Spell.rewound", { name: escape(t.name), n: snap.energia }));
  }
});

def("Toque Fantasmagórico", {
  async run(C) {
    const t = one(C, { range: 1 });
    if (!t) return false;
    await ghostTouch(C, t);
    C.button("manter", L("GM.Spell.act.keepTouch"), "fa-snowflake", { target: t.uuid });
  },
  acts: {
    async manter(C) {
      const t = fromUuidSync(C.data.store?.target);
      if (!t) return false;
      if (C.token && (squares(C.token, t) > 1)) return void ui.notifications.warn(F("GM.Spell.outOfRange", { name: t.name, n: 1 }));
      if (!(await payResources(C.caster, C.item.system.custo, L("GM.Spell.act.keepTouch")))) return false;
      await ghostTouch(C, t);
    }
  }
});
async function ghostTouch(C, t) {
  const a = actorOf(t);
  if (has(a, "sono") || has(a, "sonolento")) await C.fx(t, "pesadelo", 1, null, { noCrit: true });
  const living = !kind.construct(a) && !kind.object(a);
  await C.fx(t, "geladura", 1, living ? "mente" : null);
  if (has(a, "geladura") >= 5) {
    await setStacks(a, "geladura", 0);
    await C.fx(t, "congelado", 1, null, { noCrit: true });
  }
}

def("Buraco Negro", {
  async run(C) {
    const self = (await choose(C.name, [{ value: "cell", label: L("GM.Spell.holeCell") }, { value: "self", label: L("GM.Spell.holeSelf") }])) === "self";
    const cell = self ? (C.token ? cellOf(C.token) : null) : await pickCell(L("GM.Spell.pickCell"));
    if (!cell) return false;
    if (!self && C.token && (squaresToCell(C.token, cell) > 6)) { ui.notifications.warn(F("GM.Spell.cellTooFar", { n: 6 })); return false; }
    const dmg = C.crit ? `(${C.fixed("3d10+Pot*2")}) * 2` : C.fixed("3d10+Pot*2");
    const zone = { kind: "buraco", label: C.name, rect: { c0: cell.c, r0: cell.r, w: 1, h: 1 }, until: untilIn(3), data: { dmg, self }, owner: C.caster.uuid, disposition: C.token?.disposition ?? 0 };
    await createZone(C, zone);
    if (self) await setMark(C.caster, "buraco", { until: untilIn(3) });
    await ZONES.buraco.tick(zone);
  }
});

def("Necromancia", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const a = actorOf(t);
    if (a.system.energia.value <= 0) {
      if (markOf(a, "zumbi") && !C.crit && (await resist(a, "mente", C.castTotal ?? C.dc, C.name)).passed) return void C.note(F("GM.Spell.resisted", { name: escape(t.name) }));
      await write(a, { "system.energia.value": Math.floor(a.system.energia.max / 2) });
      await setMark(a, "zumbi", { by: C.caster.uuid });
      return void C.note(F("GM.Spell.raised", { name: escape(t.name), n: Math.floor(a.system.energia.max / 2) }));
    }
    if (!kind.undead(a)) return void C.note(F("GM.Spell.notFallen", { name: escape(t.name) }));
    if (!C.crit && (await resist(a, "mente", C.castTotal ?? C.dc, C.name)).passed) return void C.note(F("GM.Spell.resisted", { name: escape(t.name) }));
    await setMark(a, "necro", { token: t.uuid, disposition: t.disposition, until: untilIn(3) });
    await write(t, { disposition: C.token?.disposition ?? CONST.TOKEN_DISPOSITIONS.FRIENDLY });
    C.note(F("GM.Spell.controlled", { name: escape(t.name) }));
  }
});

def("Feitiçaria", {
  async run(C) {
    const t = one(C, { range: 4 });
    if (!t) return false;
    const a = actorOf(t);
    const dc = C.castTotal ?? C.dc;
    let result = "fail";
    if (!C.crit) {
      const roll = await new Roll(`3d6 + ${attributeValue(a, "mente")}${a.system.manaBonus ? ` + ${a.system.manaBonus}` : ""}`).evaluate();
      const crit = critOf(roll, 3).crit;
      result = (crit === "fumble") ? "fumble" : ((isCritHit(crit) || roll.total >= dc) ? "pass" : "fail");
      await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: a }), flavor: `<span class="gm-flavor">${F("GM.Spell.sorceryTest", { dc })} — <strong>${L(`GM.Spell.sorcery.${result}`)}</strong></span>` });
      if (result === "pass") await gainMana(a);
    }
    if (result === "pass") return void await C.fx(t, "desorientar", 1, null, { noCrit: true });
    // User's rule (2026-12-21): it becomes a Podorna of the Bestiário (its token too), played by the same hands until hurt
    if (!(await gmOp("beastForm", t.uuid, "Podorna", C.name))) return void C.note(L("GM.Spell.noBeast"));
    C.note(F(result === "fumble" ? "GM.Spell.transformedForever" : "GM.Spell.beastForm", { name: escape(t.name), beast: "Podorna" }));
  }
});

def("Bruxaria", { async run(C) { const t = one(C, { range: 4 }); if (!t) return false; await C.fx(t, "fogodebruxa", 3); } });

def("Energias Proliferantes", {
  async run(C) {
    // User's rule (2026-12-21): up to 3 allies within 4 get a copy of every positive effect of the caster, with its stacks
    const mine = positives(C.caster).filter(e => EFFECTS[statusOf(e)].kind === "pos");
    if (!mine.length) return void C.note(L("GM.Spell.nothingToGive"));
    const chosen = (C.aim({ range: 4, max: 3, noSelf: true }) ?? []).filter(t => C.friend(t));
    if (!chosen.length) return false;
    for (const t of chosen) for (const e of mine) {
      const id = statusOf(e);
      await applyEffect(actorOf(t), id, has(C.caster, id), { source: C.caster, token: t, quiet: true });
      C.note(F("GM.Spell.given", { name: escape(t.name), effect: EFFECTS[id].name, n: has(C.caster, id) }));
    }
    return;
    // eslint-disable-next-line no-unreachable
    const t = null;
    const rows = mine.map((e, i) => `<div class="form-group"><label>${escape(e.name)}</label><input type="number" name="e${i}" value="0" min="0" max="${Math.max(1, e.getFlag(SYSTEM_ID, "stacks") ?? 1)}"></div>`).join("");
    const out = await foundry.applications.api.DialogV2.prompt({ classes: ["guerreirosmagicos", "gm-dialog"],
      window: { title: C.name }, content: `<p>${F("GM.Spell.give", { name: escape(t.name) })}</p>${rows}`,
      ok: { label: L("GM.Spell.ok"), callback: (ev, b) => mine.map((e, i) => Math.max(0, Number(b.form.elements[`e${i}`].value) || 0)) }, rejectClose: false
    }).catch(() => null);
    if (!out) return false;
    for (const [i, e] of mine.entries()) {
      const id = statusOf(e);
      const n = Math.min(out[i], has(C.caster, id));
      if (!n) continue;
      await setStacks(C.caster, id, has(C.caster, id) - n);
      await applyEffect(actorOf(t), id, n, { source: C.caster, token: t, quiet: true });
      C.note(F("GM.Spell.given", { name: escape(t.name), effect: EFFECTS[id].name, n }));
    }
  }
});

def("Vapores Rejuvenescedores", {
  async run(C) {
    // User's rule (2026-12-21): a 2×2 of vapours; whoever steps in loses up to 3 negative effects and heals 1d8 + Sab each
    const rect = await areaFor(C, 4, cell => ({ c0: cell.c, r0: cell.r, w: 2, h: 2 }));
    if (!rect) return false;
    const zone = { kind: "vapores", label: C.name, rect, until: untilIn(3), data: { heal: C.fixed("1d8+Sab") }, owner: C.caster.uuid, disposition: C.token?.disposition ?? 0 };
    await createZone(C, zone);
    for (const x of tokensOn(rectCells(rect))) await ZONES.vapores.enter(zone, x);
  }
});

def("Operação Água-Viva", {
  async run(C) {
    const cell = await boxFor(C, 4, 3);
    if (!cell) return false;
    const zone = { kind: "aguaviva", label: C.name, rect: boxAt(cell, 3), until: untilIn(3), data: { heal: C.fixed("1d4+Sab*2") }, owner: C.caster.uuid, disposition: C.token?.disposition ?? 0 };
    await createZone(C, zone);
    await ZONES.aguaviva.tick(zone);
  }
});

def("Muralha de Gelo", {
  async run(C) {
    const cell = await pickCell(L("GM.Spell.pickWall"));
    if (!cell) return false;
    if (C.token && (squaresToCell(C.token, cell) > 4)) { ui.notifications.warn(F("GM.Spell.cellTooFar", { n: 4 })); return false; }
    const across = await choose(C.name, [{ value: "h", label: L("GM.Spell.horizontal") }, { value: "v", label: L("GM.Spell.vertical") }]);
    if (!across) return false;
    const cells = rectCells(acrossCells(C, cell, 2, across === "h")).filter(cellFree);
    for (const c of cells) await summon(C, { name: L("GM.Spell.iceWall"), img: "icons/svg/ice-shield.svg", cell: c, energia: 10 + C.sab, object: true, kind: "gelo", until: untilIn(3), tint: "#bfe8ff", data: { magicBarrier: true } });
    // The ice shows on the ground under the wall while it stands (user's request, 2026-12-21)
    if (cells.length) await createZone(C, { kind: "gelochao", label: C.name, rect: boundsOfCells(cells), cells, until: untilIn(3) });
    C.note(F("GM.Spell.iceWallUp", { n: cells.length, d: 10 + C.sab }));
  }
});

def("Xale Sedoso de Éos", {
  async run(C) {
    const t = one(C, { range: 4, defaultSelf: true });
    if (!t) return false;
    for (const x of tokensOn(rectCells(boxAround(t, 2)), x => C.friend(x))) {
      await C.fx(x, "invisivel", 3, null, { noCrit: true });
      await C.fx(x, "veu", 3);
    }
  }
});

def("Veneno Escarlate", {
  async run(C) {
    // User's rule (2026-12-14): a pool of scarlet blood, difficult ground; who ends its turn in it bleeds (3 Sangramento,
    // no test)
    const rect = await areaFor(C, 4, cell => boxAt(cell, 3));
    if (!rect) return false;
    await createZone(C, { kind: "sangue", label: C.name, rect, until: untilIn(3), difficult: true });
    C.note(L("GM.Spell.bloodPool"));
  }
});

def("Anel Devorador", {
  async run(C) {
    // User's rule (2026-12-21): a 4×4 of difficult ground; 10 damage to whoever is in it at the maintenance
    const rect = await areaFor(C, 4, cell => ({ c0: cell.c - 1, r0: cell.r - 1, w: 4, h: 4 }));
    if (!rect) return false;
    await createZone(C, { kind: "anel", label: C.name, rect, until: untilIn(3), difficult: true, owner: C.caster.uuid, disposition: C.token?.disposition ?? 0 });
  }
});

/** The picture of the boar of Circe. */
const BOAR = "systems/guerreirosmagicos/assets/tokens/javali.svg";
const pause = ms => new Promise(r => setTimeout(r, ms));
const say = (C, text) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: C.caster }), content: `<div class="gm-card gm-card--auto"><header><div><small>${escape(C.name)}</small></div></header><p>${text}</p></div>` });

def("Feitiço de Circe", {
  async run(C) {
    // User's rule (2026-12-14): an aura circles the target and turns it into a boar, which at once charges its own
    // allies, ramming and pushing them, grunting; each step told in the chat, a moment apart
    const t = one(C, { range: 4, noSelf: true });
    if (!t) return false;
    const a = actorOf(t);
    if (!C.crit && (await resist(a, "corpo", C.dc, C.name)).passed) return void C.note(F("GM.Spell.resisted", { name: escape(t.name) }));
    await say(C, F("GM.Spell.circe1", { name: `<strong>${escape(t.name)}</strong>` }));
    await pause(900);
    // User's rule (2026-12-21): the Javaporco of the Bestiário, played by the same hands until it takes damage
    // (the old charge against its own allies is only for a world without that sheet)
    if (await gmOp("beastForm", t.uuid, "Javaporco", C.name)) return void C.note(F("GM.Spell.beastForm", { name: escape(t.name), beast: "Javaporco" }));
    await gmOp("circeBoar", t.uuid, true, untilIn(1));
    await say(C, F("GM.Spell.circe2", { name: `<strong>${escape(t.name)}</strong>` }));
    await pause(900);
    await say(C, F("GM.Spell.circe3", { name: `<strong>${escape(t.name)}</strong>` }));
    await pause(700);
    // The charge: toward the nearest of its allies within 6, ramming each ally it ends next to
    const friends = sceneTokens().filter(x => (x !== t) && allies(x, t) && !kind.object(actorOf(x)) && (squares(t, x) <= 6)).sort((p, q) => squares(t, p) - squares(t, q));
    const goal = friends[0];
    if (!goal) return void C.note(F("GM.Spell.circeAlone", { name: escape(t.name) }));
    const c = goal.object?.center ?? cellCenter(cellOf(goal));
    await pullToward(t, c, Math.max(0, squares(t, goal) - 1));
    const rammed = sceneTokens().filter(x => (x !== t) && allies(x, t) && adjacent(t, x) && !kind.object(actorOf(x)));
    for (const x of rammed) {
      const from = t.object?.center ?? cellCenter(cellOf(t));
      if (!C.crit && (await resist(actorOf(x), "corpo", C.dc, C.name)).passed) { C.note(F("GM.Spell.resisted", { name: escape(x.name) })); continue; }
      await push(x, from, 1);
      C.note(F("GM.Spell.circeRam", { boar: escape(t.name), name: escape(x.name) }));
    }
    C.button("desfazer", L("GM.Spell.act.circeUndo"), "fa-person");
  },
  acts: {
    async desfazer(C) {
      for (const t of sceneTokens().filter(x => markOf(actorOf(x), "circe"))) await gmOp("circeBoar", t.uuid, false);
      C.note(L("GM.Spell.circeBack"));
    }
  }
});

/* ==================================================================================================== Mana Blades */

/**
 * The Mana techniques (user's rules of 2026-12-21): Mana Blade needs a Lâmina in hand, Mana Reach a Haste, Mana Crush an
 * Impacto and Mana Shot a Vetorial weapon, and every one of them is paid with that weapon's durability (its "custo"), not
 * with Mana. Lâmina Lasciva / Infernal and Pomo Corrupto enchant the weapon for 3 rounds (+1d6, and what each does on a
 * hit); all the others are a blow struck at once (`ARTS`: hit, final damage, the spell's damage added, what a hit does).
 */
const ART_CAT = { blade: "laminas", reach: "hastes", crush: "impacto", shot: "vetorial" };
const artCat = name => ART_CAT[String(name).match(/^Mana (Blade|Reach|Crush|Shot)/i)?.[1]?.toLowerCase()] ?? null;
const BLADES = { lasciva: "laminas", infernal: "laminas", pomo: "impacto" };
/** The weapon of the right kind in hand (user's rule, 2026-12-21: only with the weapon equipped). Creatures with natural
 * weapons (no hands to fill) use theirs. */
const artWeapon = (actor, cat) => handsOf(actor).map(id => actor.items.get(id)).find(w => (w?.type === "arma") && (catOf(w) === cat) && !w.getFlag(SYSTEM_ID, "quebrada"))
  ?? actor.items.find(w => (w.type === "arma") && (catOf(w) === cat) && w.getFlag(SYSTEM_ID, "natural"));
/** Can it be used now? { ok, why } — for the sheet and the bar, with no warning. */
function artReady(actor, item) {
  const cat = artCat(item.name);
  if (!cat) return { ok: true };
  const w = artWeapon(actor, cat);
  if (!w) return { ok: false, why: L(needKey(cat)) };
  const cost = item.system.custo ?? 0;
  if (cost && wears(w) && (durabilityOf(w).value < cost)) return { ok: false, why: F("GM.Spell.artWorn", { weapon: w.name, n: cost, d: durabilityOf(w).value }) };
  if (w.getFlag(SYSTEM_ID, "descarregada")) return { ok: false, why: F("GM.Spell.artUnloaded", { weapon: w.name }) };
  return { ok: true, why: F("GM.Spell.artCost", { n: cost }) };
}
const bladeWeapon = (actor, key) => artWeapon(actor, BLADES[key]);
const needKey = cat => `GM.Spell.need.${cat}`;
/** Can the weapon pay the durability? (Natural weapons and summons do not wear.) */
function artPayable(actor, item) {
  const w = artWeapon(actor, artCat(item.name));
  if (!w) { ui.notifications.warn(L(needKey(artCat(item.name)))); return null; }
  const cost = item.system.custo ?? 0;
  if (cost && wears(w) && (durabilityOf(w).value < cost)) { ui.notifications.warn(F("GM.Spell.artWorn", { weapon: w.name, n: cost, d: durabilityOf(w).value })); return null; }
  return w;
}
const payArt = async (C, w) => { const n = C.item.system.custo ?? 0; if (n && wears(w)) { await wear(w, n); C.note(F("GM.Spell.artPaid", { weapon: escape(w.name), n })); } };

/** The blows. extra: the spell's damage added to the weapon's; onHit: effects on whoever is hit. */
const ARTS = {
  "mana blade: cruz redentora": { dmg: 5, self: { id: "acuracia", n: 3 } },
  "mana blade: destreza": { dmg: 3, low: { dmg: 5, hit: 2 } },
  "mana blade: rasga lua": { dmg: 10, hit: 5 },
  "mana blade: aterrador": { flying: true, dmg: 0, vsFlying: { dmg: 5, hit: 5, ground: true } },
  "mana blade: bruma escaldante": { flying: true, dmg: 3, mist: true },
  "mana blade: ventos gemeos": { twice: 0.8 },
  "mana reach: lanca sagrada": { dmg: 4, drain: 0.1 },
  "mana reach: tempestade furiosa": { dmg: 6, drain: 0.1 },
  "mana reach: arremesso estelar": { dmg: 3, hit: 5 },
  "mana crush: espicula": { dmg: 2, hit: 5 },
  "mana crush: ira": { self: { id: "bravura", n: 2 } },
  "mana crush: explosao de poder": { dmg: 6, hit: 5 },
  "mana crush: predacao do rocca": { dmg: 2, hit: 7, throwTo: 3 },
  "mana shot: valvula de escape": { dmg: -5, escape: 1 },
  "mana shot: sepulcro gelado": { onHit: { id: "geladura", n: 2 } },
  "mana shot: cometa de chumbo": { dmg: 6, hit: 5 },
  "mana shot: cacada ardilosa": { dmg: 2, ground: { dmg: 5, hit: 5 } },
  "mana blade: gume espartano": { extra: "2d8+Força*2" },
  "mana shot: disparo celeste de atalanta": { extra: "1d10+Pot*2", charge: true },
  "mana blade: flama do pecado infernal": { extra: "2d8+Pot", holyBurn: 6 },
  "mana crush: toque fantasmagorico": { onHit: { id: "congelado", n: 2, test: "corpo" } }
};
/** Mud, water, a region or a zone that is difficult ground under a token (Caçada Ardilosa). */
const onRoughGround = tok => !!tok && !!difficultAt({ x: tok.x + ((tok.width * canvas.grid.size) / 2), y: tok.y + ((tok.height * canvas.grid.size) / 2) }, tok.parent);
function manaStrike(spec) {
  return {
    canCast: (actor, item) => !!artPayable(actor, item),
    async run(C) {
      const w = artPayable(C.caster, C.item);
      if (!w) return false;
      // An empty Recarregável weapon would only be reloaded: nothing is paid until it is loaded
      if (w.getFlag(SYSTEM_ID, "descarregada")) return void ui.notifications.warn(F("GM.Spell.artUnloaded", { weapon: w.name })) ?? false;
      const targets = C.targets().filter(t => t !== C.token);
      if (!targets.length) return void ui.notifications.warn(L("GM.Ability.needTarget")) ?? false;
      const t = targets[0];
      const a = actorOf(t);
      let hit = spec.hit ?? 0, dmg = spec.dmg ?? 0;
      if (spec.low && (a.system.energia.value * 2 < a.system.energia.max)) { hit += spec.low.hit; dmg += spec.low.dmg; C.note(L("GM.Spell.art.low")); }
      if (spec.vsFlying && has(a, "voador")) { hit += spec.vsFlying.hit; dmg += spec.vsFlying.dmg; }
      if (spec.ground && onRoughGround(C.token)) { hit += spec.ground.hit; dmg += spec.ground.dmg; C.note(L("GM.Spell.art.ground")); }
      if (spec.throwTo && C.token && (squares(C.token, t) > spec.throwTo)) return void ui.notifications.warn(F("GM.Spell.outOfRange", { name: t.name, n: spec.throwTo })) ?? false;
      const charged = spec.charge ? ((await choose(C.name, [{ value: "no", label: L("GM.Spell.noCharge") }, { value: "yes", label: L("GM.Spell.charge") }], L("GM.Spell.chargeAsk"))) === "yes") : false;
      await payArt(C, w);
      const onHit = [spec.onHit, charged && { id: "derrubado", n: 1, test: "corpo" }].filter(Boolean);
      const opts = { free: true, kind: "padrao", opportunity: false, targets: [t], hitMod: hit, dmgMod: dmg, hitsFlying: !!spec.flying, anyReach: !!spec.throwTo,
        extraDano: spec.extra ? C.fixed(spec.extra) : null, label: C.name, onHit, manaArt: spellKey(C.item), single: true };
      for (let i = 0; i < (spec.twice ? 2 : 1); i++) await rollAttack(w, { ...opts, scale: spec.twice ?? null, label: spec.twice ? `${C.name} ${i + 1}/2` : C.name });
      if (spec.mist) { await write(C.caster, { [`flags.${SYSTEM_ID}.bruma`]: game.combat?.started ? `${game.combat.id}.${game.combat.round}` : "free" }); C.note(L("GM.Spell.art.mist")); }
      if (spec.escape) C.button("escapar", L("GM.Spell.act.escape"), "fa-shoe-prints");
    },
    acts: {
      async escapar(C) {
        const cell = C.token && await pickCell(F("GM.Spell.pickBolt", { n: 1 }));
        if (!cell || (squaresToCell(C.token, cell) > 1) || !cellFree(cell)) return false;
        await write(C.token, { x: cell.c * canvas.grid.size, y: cell.r * canvas.grid.size }, { gmForced: true });
        C.note(L("GM.Spell.art.escaped"));
      }
    }
  };
}
for (const [key, spec] of Object.entries(ARTS)) SPELLS[key] = manaStrike(spec);
const bladeOf = (actor, item) => {
  const m = markOf(actor, "manaBlade");
  if (!m || (m.weapon !== item?.id)) return null;
  if (m.until && round() && (round() > m.until)) return null;
  return m;
};
function manaBlade(key) {
  return {
    canCast: (actor, item) => !!artPayable(actor, item),
    async run(C) {
      const w = artPayable(C.caster, C.item);
      if (!w) return false;
      await payArt(C, w);
      await setMark(C.caster, "manaBlade", { kind: key, weapon: w.id, name: w.name, until: untilIn(3), spell: C.name });
      C.note(F(`GM.Spell.blade.${key}`, { weapon: escape(w.name) }));
    }
  };
}
def("Mana Blade: Lâmina Lasciva", manaBlade("lasciva"));
def("Mana Crush: Pomo Corrupto", manaBlade("pomo"));
def("Mana Blade: Lâmina Infernal", manaBlade("infernal"));

/* ==================================================================================================== Bestiário */

/**
 * Labareda (the Bestiário's casters): three spheres of fire, each one with its own hit against the Defesa and its own
 * damage (the item's formula), spread over up to three targets; "Ativa o efeito de Queimadura" burns again per sphere.
 */
def("Labareda", {
  async run(C) {
    const list = C.aim({ range: 4, max: 3 });
    if (!list) return false;
    const formula = C.sys.rolagens?.[0]?.formula || "1d4 + Pot/2";
    const reburn = /ativa o efeito de queimadura/i.test(C.sys.descricao ?? "");
    const keep = { mine: C.castTotal, data: C.data.castTotal };
    for (let i = 1; i <= 3; i++) {
      const t = list[(i - 1) % list.length];
      if (i > 1) {
        C.checked.delete(t.uuid ?? t.id);
        C.castTotal = null;
        C.data.castTotal = null;
      }
      if (!(await C.beats(t))) continue;
      await C.hit(t, await C.roll(formula, F("GM.Spell.orb", { n: i })), { type: "calor" });
      const burn = has(actorOf(t), "queimadura");
      if (reburn && burn) {
        await applyDamage(actorOf(t), burn, { source: "dot", type: "calor", quiet: true });
        C.note(F("GM.Spell.burnAgain", { name: escape(t.name), n: burn }));
      }
    }
    C.castTotal = keep.mine;
    C.data.castTotal = keep.data;
  }
});

/* ==================================================================================================== Zones */

const zoneOwner = z => (z.owner ? fromUuidSync(z.owner) : null);
const zoneFoe = (z, t) => (t.disposition !== z.disposition) && t.disposition && z.disposition;
const inZone = z => tokensOn(zoneCells(z));
const rollZone = async (formula, z, label) => {
  const roll = await new Roll(formula).evaluate();
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: zoneOwner(z) }), flavor: `<span class="gm-flavor">${escape(z.label ?? z.spell)} — ${label}</span>` });
  return roll.total;
};
const zoneHit = (z, t, n, extra = {}) => applyDamage(actorOf(t), n, { type: "magico", source: "spell", attacker: zoneOwner(z), spellLevel: z.nivel, arcano: z.arcano, token: t, area: true, ...extra });
const zoneFx = (z, t, id, n, resistKind = null, dc = null) => applyEffect(actorOf(t), id, n, { source: zoneOwner(z), token: t, resist: resistKind, dc, spellLevel: z.nivel, arcano: z.arcano, via: "spell", origin: { magia: z.spell, nivel: z.nivel, categoria: z.categoria } });

Object.assign(ZONES, {
  // A sickly, half-transparent air (user's request, 2026-12-14)
  estagnado: { color: "#8a9a4a", ownColor: "#9aa35a", alpha: 0.35 },
  // A pool of scarlet blood: who ends its turn in it takes 3 Sangramento, no test (the turn hook below)
  sangue: { color: "#b0001e", ownColor: "#b0001e", alpha: 0.45 },
  ilusao: { color: "#c7b7ff" },
  acido: {
    color: "#5aa02c",
    async tick(z) { for (const t of inZone(z)) await zoneHit(z, t, await rollZone(z.data.dmg, z, L("GM.Spell.acid"))); },
    async enter(z, t) { await zoneHit(z, t, await rollZone(z.data.dmg, z, L("GM.Spell.acid"))); }
  },
  fogo: {
    color: "#ff7a1a",
    async enter(z, t) { await zoneFx(z, t, "queimadura", z.data.n ?? 3, "corpo", z.data.dc); }
  },
  garoa: {
    color: "#7fc8ff",
    async tick(z) { for (const t of inZone(z)) if (has(actorOf(t), "fedorento")) await setStacks(actorOf(t), "fedorento", 0); }
  },
  fetida: {
    color: "#6b5e2a", ownColor: "#6b5e2a", alpha: 0.45,
    async tick(z) { for (const t of inZone(z)) if (!has(actorOf(t), "fedorento")) await zoneFx(z, t, "fedorento", 3); },
    async enter(z, t) { await zoneFx(z, t, "fedorento", 3); }
  },
  glifo: {
    color: "#3fa7ff",
    // Set off by the first one to touch it (user's rule, 2026-12-14): everyone in its area tests, then it is spent
    async enter(z, t) {
      if (has(actorOf(t), "voador")) return;
      await deleteZone(z.id);
      const caught = [t, ...inZone(z).filter(x => (x !== t) && !has(actorOf(x), "voador") && !kind.object(actorOf(x)))];
      for (const x of caught) await zoneFx(z, x, "enraizado", 2, "corpo", z.data.dc);
      await report([F("GM.Spell.glyphFired", { names: caught.map(x => `<strong>${escape(x.name)}</strong>`).join(", ") })], z.spell);
    }
  },
  muro: {
    color: "#ff4d00",
    async enter(z, t, move) {
      const r = await zoneHit(z, t, await rollZone(z.data.dmg, z, L("GM.Spell.dmg")), { type: "calor" });
      if (z.data.burn) await zoneFx(z, t, "queimadura", z.data.burn);
      if (!(await resist(actorOf(t), "corpo", z.data.dc, z.spell)).passed) {
        // Pushed back the way it came
        const back = move ? { dx: Math.sign(move.from.c - move.to.c), dy: Math.sign(move.from.r - move.to.r) } : { dx: 0, dy: 0 };
        const here = cellCenter(move?.to ?? cellOf(t));
        const from = (back.dx || back.dy) ? { x: here.x - (back.dx * canvas.grid.size), y: here.y - (back.dy * canvas.grid.size) }
          : cellCenter({ c: z.rect.c0 + ((z.rect.w - 1) / 2), r: z.rect.r0 + ((z.rect.h - 1) / 2) });
        await push(t, from, z.data.push ?? 1);
      }
      return r;
    }
  },
  derretimento: {
    color: "#ff2a00",
    async tick(z) {
      const n = await rollZone(z.data.dmg, z, L("GM.Spell.dmg"));
      for (const t of inZone(z)) {
        await zoneHit(z, t, kind.object(actorOf(t)) ? n * 3 : n, { type: "calor" });
      }
    }
  },
  borrasca: {
    color: "#d8b46a",
    async tick(z) {
      const list = inZone(z).filter(t => actorOf(t)?.uuid !== z.owner);
      if (!list.length) return;
      // Old storms carried a plain number (the Potência); new ones a formula (2d4 + Potência)
      const n = /d/.test(String(z.data.dmg)) ? await rollZone(z.data.dmg, z, L("GM.Spell.dmg")) : Number(z.data.dmg) || 0;
      for (const t of list) {
        await zoneFx(z, t, "ofuscado", 1);
        if (n) await zoneHit(z, t, n, { ignoreRD: true });
      }
    }
  },
  misteriosa: {
    color: "#9fb7c9",
    async tick(z) {
      const d = z.data.dir;
      const rect = { ...z.rect, c0: z.rect.c0 + (d.dx * 2), r0: z.rect.r0 + (d.dy * 2) };
      await updateZone(z.id, { rect });
      const moved = { ...z, rect };
      const inside = inZone(moved);
      const foes = inside.filter(t => zoneFoe(z, t));
      if (foes.length) {
        const n = await rollZone(z.data.dmg, z, L("GM.Spell.dmg"));
        for (const t of foes) await zoneHit(z, t, n);
      }
      await mistHide(moved);
    },
    async end(z) { for (const a of sceneActors()) if (markOf(a, "nevoa") === z.id) { await setStacks(a, "oculto", 0); await clearMark(a, "nevoa"); } }
  },
  aguaviva: {
    color: "#4fd1ff",
    async tick(z) {
      const inside = inZone(z).filter(t => !zoneFoe(z, t) && !kind.object(actorOf(t)));
      if (!inside.length) return;
      const n = await rollZone(z.data.heal, z, L("GM.Spell.heal"));
      for (const t of inside) await applyHealing(actorOf(t), n, { healer: zoneOwner(z), source: "spell", spellLevel: z.nivel, instant: true });
    }
  },
  portal: {
    color: "#ffd84d",
    async enter(z, t) {
      if (z.data.scene) return gmOp("teleport", [t.uuid], z.data.scene, (() => { const s = game.scenes.get(z.data.scene); return { x: s?.initial?.x ?? 0, y: s?.initial?.y ?? 0 }; })());
      const spot = cellFree(z.data.to) ? z.data.to : freeCellsAround(z.data.to, 1)[0];
      if (spot) await t.update({ x: spot.c * canvas.grid.size, y: spot.r * canvas.grid.size }, { gmForced: true, animate: false });
    }
  },
  buraco: {
    color: "#2a0a4a",
    async tick(z) {
      const center = cellCenter({ c: z.rect.c0, r: z.rect.r0 });
      const here = { c: z.rect.c0, r: z.rect.r0 };
      const list = sceneTokens().filter(t => (actorOf(t)?.uuid !== z.owner) && !kind.object(actorOf(t)) && (squaresToCell(t, here) <= 5)).sort((a, b) => squaresToCell(a, here) - squaresToCell(b, here));
      if (!list.length) return;
      for (const t of list) await pullToward(t, center, 2);
      const n = await rollZone(z.data.dmg, z, L("GM.Spell.dmg"));
      for (const t of list) await zoneHit(z, t, n);
    },
    async end(z) { const a = zoneOwner(z); if (a && markOf(a, "buraco")) await clearMark(a, "buraco"); }
  },
  incendio: {
    color: "#ff6a00",
    async tick(z) { for (const t of inZone(z)) if (!has(actorOf(t), "voador")) await zoneFx(z, t, "queimadura", z.data.n ?? 5, "corpo", z.data.dc); }
  },
  peste: {
    color: "#c1121f", ownColor: "#9a2a10", alpha: 0.4,
    async tick(z) { for (const t of inZone(z)) if (!has(actorOf(t), "voador")) await zoneFx(z, t, "queimadura", z.data.n ?? 5); }
  },
  espinhos: { color: "#4f7a2a", ownColor: "#4f7a2a", alpha: 0.4 },
  gelochao: { color: "#bfe8ff", ownColor: "#bfe8ff", alpha: 0.45 },
  chamas: {
    color: "#ff3d00",
    async tick(z) {
      const list = inZone(z);
      if (!list.length) return;
      const n = await rollZone(z.data.dmg, z, L("GM.Spell.dmg"));
      for (const t of list) await zoneHit(z, t, n, { type: "calor" });
    }
  },
  anel: {
    color: "#c41a00",
    async tick(z) { for (const t of inZone(z)) await zoneHit(z, t, 10, { type: "calor" }); }
  },
  vapores: {
    color: "#d9f2ff", ownColor: "#d9f2ff", alpha: 0.4,
    async enter(z, t) {
      const a = actorOf(t);
      if (!a || zoneFoe(z, t) || kind.object(a)) return;
      const gone = negatives(a).slice(0, 3);
      for (const e of gone) await setStacks(a, statusOf(e), 0);
      if (!gone.length) return;
      let heal = 0;
      for (let i = 0; i < gone.length; i++) heal += await rollZone(z.data.heal, z, L("GM.Spell.heal"));
      await applyHealing(a, heal, { healer: zoneOwner(z), source: "spell", spellLevel: z.nivel });
      await report([F("GM.Spell.cleansed", { name: who(a), effects: gone.map(e => EFFECTS[statusOf(e)].name).join(", ") })], z.spell);
    }
  },
  esfinge: { color: "#f5d76e", ownColor: "#f5d76e", alpha: 0.3 },
  inferno: {
    color: "#c41a00",
    async tick(z) { for (const t of inZone(z)) await zoneFx(z, t, "queimadura", 2); },
    async enter(z, t) { await zoneFx(z, t, "queimadura", 2); }
  }
});
/** Névoa Misteriosa: the caster's side inside is Oculto (until it acts or leaves). */
async function mistHide(z) {
  const inside = inZone(z);
  for (const t of sceneTokens()) {
    const a = actorOf(t);
    const mine = markOf(a, "nevoa") === z.id;
    const hide = inside.includes(t) && !zoneFoe(z, t) && !kind.object(a);
    if (hide && !has(a, "oculto")) { await setStacks(a, "oculto", 1); await setMark(a, "nevoa", z.id); }
    else if (!hide && mine) { await setStacks(a, "oculto", 0); await clearMark(a, "nevoa"); }
  }
}

/* ==================================================================================================== Resolution */

/** Resolve a spell from its casting card (once). */
async function resolveSpell(item, message) {
  const spec = SPELLS[spellKey(item)];
  if (!spec) return null;
  const data = message?.flags?.[SYSTEM_ID] ?? {};
  if (data.resolved) return ui.notifications.warn(L("GM.Spell.alreadyResolved"));
  const C = new Cast(item, message);
  let done;
  try { done = await spec.run(C); } catch(err) {
    console.error(`${SYSTEM_ID} | spell ${item.name}`, err);
    ui.notifications.error(F("GM.Spell.error", { spell: item.name }));
    return null;
  }
  if (done === false) return null;
  if (message?.canUserModify(game.user, "update")) await message.update({ [`flags.${SYSTEM_ID}.resolved`]: true, [`flags.${SYSTEM_ID}.used`]: [...(data.used ?? []), "spellResolve"] });
  return C.finish();
}

/** A follow-up button of a result card. */
async function runAct(message, button, actor) {
  const data = message.flags[SYSTEM_ID];
  const item = asSpellItem(actor?.items.get(data.itemId));
  const spec = item && SPELLS[spellKey(item)];
  const fn = spec?.acts?.[button.dataset.act];
  if (!fn) return;
  const C = new Cast(item, message);
  C.data.store = data.store ?? {};
  C.castTotal = null;
  try {
    const r = await fn(C, message);
    if (r === false) return;
  } catch(err) {
    console.error(`${SYSTEM_ID} | spell act ${item.name}`, err);
    return;
  }
  await C.finish(`${item.name} — ${button.textContent.trim()}`);
}

/* ==================================================================================================== Hooks */

/** Everything that happens at the start of a round (by the active GM, after the effects' maintenance). */
async function roundStart(combat) {
  const r = combat.round;
  // Feitiço de Circe: the boar turns back
  for (const t of sceneTokens()) {
    const m = markOf(actorOf(t), "circe");
    if (m && (!m.until || (r >= m.until))) await gmOp("circeBoar", t.uuid, false);
  }
  // Zones act, then the ones that are over go
  for (const z of zones()) {
    try {
      if ((z.until === null) || (z.until === undefined) || (r <= z.until)) await ZONES[z.kind]?.tick?.(z, combat);
      if (z.until && (r >= z.until)) await deleteZone(z.id);
    } catch(err) { console.error(`${SYSTEM_ID} | zone ${z.kind}`, err); }
  }
  // Summons: expiry, the soldiers' leash, the totem's Gaia
  for (const t of summons()) {
    const s = t.actor.getFlag(SYSTEM_ID, "summon");
    if (s.until && (r >= s.until)) { await despawn(t); continue; }
    const owner = s.by ? fromUuidSync(s.by) : null;
    const ot = owner ? tokensOf(owner)[0] : null;
    if ((s.kind === "soldado") && (!ot || (squares(ot, t) > 20))) { await despawn(t); continue; }
    if (s.kind === "totem") {
      for (const x of sceneTokens().filter(x => (x !== t) && adjacent(t, x) && (x.disposition === t.disposition) && !kind.object(actorOf(x)) && !has(actorOf(x), "gaia"))) await applyEffect(actorOf(x), "gaia", 1, { quiet: true });
      // User's rule (2026-12-21): it heals the allies within 3 at every maintenance
      const near = s.data?.heal ? sceneTokens().filter(x => (x !== t) && (squares(t, x) <= 3) && (x.disposition === t.disposition) && !kind.object(actorOf(x))) : [];
      if (near.length) {
        const n = (await new Roll(s.data.heal).evaluate()).total;
        for (const x of near) await applyHealing(actorOf(x), n, { healer: owner, source: "spell", instant: true });
        await report([F("GM.Spell.healed", { name: near.map(x => escape(x.name)).join(", "), n })], L("GM.Spell.totem"));
      }
    }
  }
  // Marks on characters
  for (const a of sceneActors()) {
    const marks = a.getFlag(SYSTEM_ID, "magia") ?? {};
    const over = m => m?.until && (r >= m.until);
    try {
      if (marks.eclipse && (marks.eclipse.round < r)) await eclipseBurst(a);
      // Diadema Áurico: 1 Mana every maintenance while it lasts; Bolha Mágica: 1 Mana in the odd ones (2026-12-21)
      if (marks.diadema && await gainMana(a)) await report([F("GM.Spell.manaGain", { name: escape(a.name) })], "Diadema Áurico");
      if (has(a, "bolhamagica") && (r % 2) && await gainMana(a)) await report([F("GM.Spell.manaGain", { name: escape(a.name) })], "Bolha Mágica");
      if (marks.desvelar) {
        if (await spendMana(a, 1)) await unveil(a);
        else { await clearMark(a, "desvelar"); await report([F("GM.Spell.unveilEnds", { name: who(a) })], "Desvelar"); }
      }
      if (marks.luz?.orbe) await sinisterGlow(a);
      if (marks.aco) {
        if (!(await spendMana(a, marks.aco.cost))) { await clearMark(a, "aco"); await report([F("GM.Spell.steelEnds", { name: who(a) })], "Aço Hecatonquíro"); }
      }
      if (marks.arauto) {
        await rainHeal(a, marks.arauto.formula);
        if (over(marks.arauto)) await clearMark(a, "arauto");
      }
      if (marks.urano && !marks.urano.applied && (r >= marks.urano.at)) {
        await gmOp("weather", marks.urano.scene, marks.urano.weather);
        await setMark(a, "urano", { ...marks.urano, applied: true });
        await report([F("GM.Spell.weatherChanged", { name: who(a) })], "Desejo de Urano");
      }
      for (const key of ["armadura", "sacrificio", "contrato", "tentaculos", "buraco"]) if (over(marks[key])) await clearMark(a, key);
      if (over(marks.esfinge)) await freePrisoner(a);
      if (over(marks.necro)) await endControl(a);
      if (over(marks.feiticaria)) await endSorcery(a);
      if (over(marks.disfarce)) await clearMark(a, "disfarce");
    } catch(err) { console.error(`${SYSTEM_ID} | marks of ${a.name}`, err); }
  }
}

async function freePrisoner(actor) {
  await clearMark(actor, "esfinge");
  await setStacks(actor, "agarrado", 0);
  for (const t of summons("piramide")) if (t.actor.getFlag(SYSTEM_ID, "summon")?.data?.prisoner === actor.uuid) await despawn(t);
}
async function endControl(actor) {
  const m = markOf(actor, "necro");
  const t = m?.token && fromUuidSync(m.token);
  if (t) await write(t, { disposition: m.disposition });
  await clearMark(actor, "necro");
}
async function endSorcery(actor) {
  const m = markOf(actor, "feiticaria");
  const t = m?.token && fromUuidSync(m.token);
  if (t) await write(t, { "texture.tint": m.tint ?? "#ffffff", "texture.scaleX": m.scale ?? 1, "texture.scaleY": m.scale ?? 1 });
  await setStacks(actor, "transformado", 0);
  await clearMark(actor, "feiticaria");
  await report([F("GM.Spell.untransformed", { name: who(actor) })], "Feitiçaria");
}

/** A creature's turn begins (Voz do Mar's echo). */
async function turnStart(combat) {
  const a = combat.combatant?.actor;
  const m = a && markOf(a, "vozdomar");
  if (!m || (m.round === combat.round)) return;
  await clearMark(a, "vozdomar");
  const center = fromUuidSync(m.target);
  if (!center) return;
  const me = tokenOfActor(a);
  for (const t of sceneTokens().filter(t => (t !== center) && me && (t.disposition !== me.disposition) && (squares(center, t) <= 2))) {
    await applyEffect(actorOf(t), "sonolento", 2, { source: a, token: t, resist: "mente", dc: m.dc, via: "spell" });
  }
}

/** A token walked: zones it entered, Derrubado stands up, Leque de Adagas fires. */
async function tokenMoved(doc, from, to) {
  const a = actorOf(doc);
  if (!a) return;
  if (has(a, "derrubado")) await setStacks(a, "derrubado", 0);
  const path = pathCells(from, to).slice(1);
  for (const z of zones()) {
    if (!ZONES[z.kind]?.enter) continue;
    const cells = zoneCells(z);
    const wasIn = cells.some(c => (c.c === from.c) && (c.r === from.r));
    if (wasIn) continue;
    const at = path.find(p => covers(doc, cells, { x: p.c * canvas.grid.size, y: p.r * canvas.grid.size }));
    if (!at) continue;
    if (["muro", "inferno", "fogo", "acido", "glifo"].includes(z.kind) && has(a, "voador")) continue;
    try { await ZONES[z.kind].enter(z, doc, { from, to }); } catch(err) { console.error(`${SYSTEM_ID} | zone enter`, err); }
    if (z.kind === "portal") break;
  }
  // Leque de Adagas: a foe comes within 4 of the one who holds the daggers
  for (const owner of sceneActors()) {
    const m = markOf(owner, "leque");
    const ot = m && tokenOfActor(owner);
    if (!ot || (ot.disposition === doc.disposition) || (actorOf(doc) === owner)) continue;
    const now = squares(ot, doc);
    const before = squares(ot, doc, null, { x: from.c * canvas.grid.size, y: from.r * canvas.grid.size });
    if ((now > 4) || (before <= 4)) continue;
    // User's rule (2026-12-21): three daggers of 1d4 + Potência that may go to different foes: the one who holds them says
    // how many fly at this one
    const left = m.left ?? 3;
    const { askOwner } = await import("./combat.mjs");
    const shots = (left > 1) ? await askOwner(owner, { title: `Leque de Adagas — ${owner.name}`, text: F("GM.Spell.daggersAsk", { name: escape(doc.name), n: left }), max: left }) : 1;
    if (!shots) continue;
    if (left - shots > 0) await setMark(owner, "leque", { ...m, left: left - shots });
    else await clearMark(owner, "leque");
    let total = 0;
    for (let i = 1; i <= shots; i++) {
      const roll = await new Roll(m.crit ? `(${m.formula}) * 2` : m.formula).evaluate();
      await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: owner }), flavor: `<span class="gm-flavor">Leque de Adagas — ${F("GM.Spell.dagger", { n: i })}</span>` });
      await applyDamage(a, roll.total, { type: "frio", source: "spell", attacker: owner, spellLevel: m.level, arcano: m.arcano, token: doc });
      total += roll.total;
    }
    await report([F("GM.Spell.daggersFly", { name: who(owner), other: who(a) })], "Leque de Adagas");
  }
}

export function registerSpells() {
  CONFIG.GM.artReady = artReady;
  registerEngineOps();

  // Feitiçaria / Feitiço de Circe (user's rule, 2026-12-21): the target becomes a creature of the Bestiário — its token
  // shows it and takes its sheet (same owners), until it takes damage: then the old token and sheet come back
  registerGMOp("beastForm", async (tokenUuid, name, spell) => {
    const tok = await fromUuid(tokenUuid);
    const pack = game.packs.get(`${SYSTEM_ID}.bestiario`);
    const entry = pack && (await pack.getIndex()).find(e => e.name === name);
    if (!tok?.actor || !entry) return false;
    const beast = await pack.getDocument(entry._id);
    const data = beast.toObject();
    delete data._id;
    let folder = game.folders.find(f => (f.type === "Actor") && f.getFlag(SYSTEM_ID, "summons"));
    folder ??= await Folder.create({ name: L("GM.Spell.summonFolder"), type: "Actor", color: "#5a3fb0", flags: { [SYSTEM_ID]: { summons: true } } });
    const owners = Object.fromEntries(Object.entries(tok.actor.ownership ?? {}).filter(([k]) => k !== "default"));
    const form = await Actor.create(foundry.utils.mergeObject(data, { name: `${name} (${tok.name})`, folder: folder.id, ownership: { default: 0, ...owners },
      flags: { [SYSTEM_ID]: { forma: { token: tok.uuid, spell } } } }));
    await tok.update({ [`flags.${SYSTEM_ID}.forma`]: { actorId: tok.actorId, actorLink: tok.actorLink, src: tok.texture.src, w: tok.width, h: tok.height, beast: form.id, delta: tok.actorLink ? null : tok.delta?.toObject?.() ?? null },
      actorId: form.id, actorLink: true, "texture.src": beast.prototypeToken.texture.src, width: beast.prototypeToken.width, height: beast.prototypeToken.height }, { gmForced: true });
    return true;
  });
  registerGMOp("beastBack", async tokenUuid => {
    const tok = await fromUuid(tokenUuid);
    const f = tok?.getFlag(SYSTEM_ID, "forma");
    if (!f) return;
    await tok.update({ actorId: f.actorId, actorLink: f.actorLink, "texture.src": f.src, width: f.w, height: f.h, [`flags.${SYSTEM_ID}.-=forma`]: null }, { gmForced: true });
    if (!f.actorLink && f.delta) await tok.delta?.update?.(f.delta);
    const beast = game.actors.get(f.beast);
    if (beast) await beast.delete();
    await report([F("GM.Spell.beastBack", { name: `<strong>${escape(tok.name)}</strong>` })], f.spell ?? "");
  });
  onTrigger("damaged", async (actor, dmg) => {
    const f = actor.getFlag(SYSTEM_ID, "forma");
    if (!dmg || !f?.token || (game.users.activeGM?.isSelf !== true)) return;
    await gmOp("beastBack", f.token);
  });

  // Feitiço de Circe: the token becomes a boar (its picture kept to give back) and is Transformado
  registerGMOp("circeBoar", async (tokenUuid, on, until = null) => {
    const tok = await fromUuid(tokenUuid);
    const a = tok?.actor;
    if (!tok || !a) return;
    const m = markOf(a, "circe");
    if (on) {
      await a.update({ [`flags.${SYSTEM_ID}.magia.circe`]: { src: m?.src ?? tok.texture.src, until } });
      await tok.update({ "texture.src": BOAR });
      if (!has(a, "transformado")) await setStacks(a, "transformado", 1);
    } else if (m) {
      await tok.update({ "texture.src": m.src });
      await a.update({ [`flags.${SYSTEM_ID}.magia.-=circe`]: null });
      await setStacks(a, "transformado", 0);
      await report([F("GM.Spell.circeEnd", { name: who(a) })], "Feitiço de Circe");
    }
  });

  // Veneno Escarlate: who ends its turn in the pool of blood bleeds, 3 Sangramento with no test
  Hooks.on("updateCombat", async (combat, changes) => {
    if ((game.users.activeGM?.isSelf !== true) || !("turn" in changes)) return;
    const prev = combat.previous?.combatantId ? combat.combatants.get(combat.previous.combatantId) : null;
    const tok = prev?.token;
    if (!tok?.actor) return;
    const pool = zones().find(z => (z.kind === "sangue") && covers(tok, zoneCells(z)));
    if (!pool) return;
    await applyEffect(tok.actor, "sangramento", 3, { source: pool.owner ? fromUuidSync(pool.owner) : null, token: tok, resist: null, via: "spell", spellLevel: pool.nivel, arcano: pool.arcano, origin: { magia: pool.spell, nivel: pool.nivel } });
    await report([F("GM.Spell.bloodBleeds", { name: who(tok.actor) })], pool.spell);
  });

  // Fio Herege on a weapon (user's rule, 2026-12-21): the next blow adds the spell's damage (more on the holy) and burns
  onTrigger("damageFormula", async (w, actor, item, attack) => {
    const m = markOf(actor, "fioArma");
    if (!m || (m.weapon !== item?.id)) return w;
    const holy = (attack?.hitUuids ?? []).map(u => fromUuidSync(u)).some(a => a && kind.holy(a));
    w.dano = `${w.dano} + ${holy ? m.holy : m.formula}`;
    (w.tags ??= []).push("Fio Herege");
    await clearMark(actor, "fioArma");
    return w;
  });
  onTrigger("attackResolved", async (actor, item, results, info, auto) => {
    const m = markOf(actor, "fioArma");
    if (!m || (m.weapon !== item?.id)) return;
    for (const r of results.filter(x => x.hit && x.actor)) {
      const n = kind.holy(r.actor) ? 2 : 1;
      const ok = await applyEffect(r.actor, "queimadura", n, { source: actor, resist: "corpo", dc: m.dc, via: "spell", spellLevel: m.level, arcano: m.arcano });
      auto.push(F(ok === false ? "GM.Spell.fxMissed" : "GM.Spell.fxLanded", { name: escape(r.name), effect: `${EFFECTS.queimadura.name}${n > 1 ? ` ×${n}` : ""}` }));
    }
  });

  // Pequena Chama on a weapon: +3 fire damage (doubled on the ones the flame feeds on); it goes out when the weapon
  // leaves the hand
  ATTACK_TARGET_MODS.push((attacker, target, aTok, tTok, item, out) => {
    const m = markOf(attacker, "chamaArma");
    if (!m || (m.weapon !== item?.id) || !has(attacker, "tocha")) return;
    const n = flameFood(target) ? 6 : 3;
    out.dmg += n;
    out.notes.push(`${L("GM.Spell.flameBonus")} +${n}`);
  });
  Hooks.on("updateActor", async (actor, changes) => {
    if (game.users.activeGM?.isSelf !== true) return;
    const m = markOf(actor, "chamaArma");
    const swapped = foundry.utils.hasProperty(changes, `flags.${SYSTEM_ID}.emMaos`);
    if (m && ((swapped && !handsOf(actor).includes(m.weapon)) || !actor.items.get(m.weapon))) {
      await clearMark(actor, "chamaArma");
      if (has(actor, "tocha")) await setStacks(actor, "tocha", 0);
      await report([F("GM.Spell.flameOut", { name: who(actor), weapon: escape(m.name) })], "Pequena Chama");
    }
  });
  // The Tocha gone: the flame leaves the weapon too
  Hooks.on("deleteActiveEffect", async effect => {
    if ((game.users.activeGM?.isSelf !== true) || !effect.statuses?.has("tocha") || !(effect.parent instanceof Actor)) return;
    if (markOf(effect.parent, "chamaArma")) await clearMark(effect.parent, "chamaArma");
  });

  // Moldar Terra on a weapon: +1d8 damage; the stone falls when the weapon leaves the hand or the combat ends
  onTrigger("damageFormula", async (w, actor, item) => {
    if (!item?.getFlag?.(SYSTEM_ID, "rocha")) return w;
    w.dano = `${w.dano} + 1d8`;
    (w.tags ??= []).push("Moldar Terra");
    return w;
  });
  Hooks.on("updateActor", async (actor, changes) => {
    if ((game.users.activeGM?.isSelf !== true) || !foundry.utils.hasProperty(changes, `flags.${SYSTEM_ID}.emMaos`)) return;
    for (const w of actor.items.filter(i => i.getFlag(SYSTEM_ID, "rocha") && !handsOf(actor).includes(i.id))) await unrock(w);
  });
  Hooks.on("deleteCombat", async combat => {
    if (game.users.activeGM?.isSelf !== true) return;
    for (const c of combat.combatants) for (const w of (c.actor?.items ?? []).filter(i => i.getFlag(SYSTEM_ID, "rocha"))) await unrock(w);
  });

  // Esfinge Vítrea (user's rule, 2026-12-21): the damage of whoever stands in the area comes out of the Sphinx first
  onTrigger("damageIn", async (dmg, actor, ctx) => {
    const tok = (dmg > 0) && (ctx.source !== "dot") ? tokenOfActor(actor) : null;
    const z = tok && zones().find(x => (x.kind === "esfinge") && (x.data.left > 0) && covers(tok, zoneCells(x)));
    if (!z) return dmg;
    const took = Math.min(dmg, z.data.left);
    const left = z.data.left - took;
    if (left > 0) await updateZone(z.id, { data: { ...z.data, left } });
    else await deleteZone(z.id);
    await report([F("GM.Spell.sphinxTook", { name: escape(actor.name), n: took, left })], z.spell);
    return dmg - took;
  });

  // The Mana techniques' blows: what a hit does beyond the effects
  onTrigger("attackResolved", async (actor, item, results, info, auto) => {
    const spec = ARTS[info.opts?.manaArt];
    if (!spec) return;
    const hits = results.filter(x => x.hit && x.actor);
    if (!hits.length) return;
    if (spec.self) { await applyEffect(actor, spec.self.id, spec.self.n, { source: actor, quiet: true }); auto.push(F("GM.Spell.fxLanded", { name: escape(actor.name), effect: `${EFFECTS[spec.self.id].name} ×${spec.self.n}` })); }
    if (spec.drain) {
      const n = Math.max(1, Math.floor(actor.system.energia.max * spec.drain));
      const got = await applyHealing(actor, n, { healer: actor, source: "other" });
      auto.push(F("GM.Spell.healed", { name: escape(actor.name), n: got ?? n }));
    }
    for (const r of hits) {
      if (spec.vsFlying?.ground && has(r.actor, "voador")) { await setStacks(r.actor, "voador", 0); auto.push(F("GM.Spell.art.grounded", { name: escape(r.name) })); }
      if (spec.holyBurn && (kind.holy(r.actor) || /folkas|deva/.test(plain(r.actor.items.find(i => i.type === "heranca")?.name ?? "")))) {
        const ok = await applyEffect(r.actor, "queimadura", spec.holyBurn, { source: actor, resist: "corpo", dc: info.total, via: "spell" });
        auto.push(F(ok === false ? "GM.Spell.fxMissed" : "GM.Spell.fxLanded", { name: escape(r.name), effect: `${EFFECTS.queimadura.name} ×${spec.holyBurn}` }));
      }
    }
  });

  // The Mana techniques cost the weapon's durability, never Mana: the casting asks for no payment
  onTrigger("castMods", (mods, actor, item) => {
    if (!artCat(item.name) || (actor.items.get(item.id)?.type !== "tecnica")) return mods;
    if (mods.cost) mods.notes.push(F("GM.Spell.artCost", { n: mods.cost }));
    mods.cost = 0;
    return mods;
  });

  // Mana Blade / Mana Crush: +1d6 on the enchanted weapon, and what each one does on a hit
  onTrigger("damageFormula", async (w, actor, item) => {
    const m = bladeOf(actor, item);
    if (!m) return w;
    w.dano = `${w.dano} + 1d6`;
    (w.tags ??= []).push(m.spell ?? "Mana Blade");
    return w;
  });
  onTrigger("attackResolved", async (actor, item, results, info, auto) => {
    const m = bladeOf(actor, item);
    if (!m) return;
    for (const r of results.filter(x => x.hit && x.actor)) {
      if (m.kind === "lasciva") {
        // Every negative effect doubled, set straight (a simple one does not turn complex)
        const neg = r.actor.effects.contents.map(statusOf).filter(id => EFFECTS[id]?.kind === "neg");
        for (const id of [...new Set(neg)]) await setStacks(r.actor, id, has(r.actor, id) * 2);
        if (neg.length) auto.push(F("GM.Spell.blade.lascivaHit", { name: escape(r.name) }));
      } else if (m.kind === "pomo") {
        const n = (await new Roll("1d6").evaluate()).total;
        await write(r.actor, { "system.mana.value": r.actor.system.mana.value - n });
        auto.push(F("GM.Spell.blade.pomoHit", { name: escape(r.name), n }));
      } else if (m.kind === "infernal") {
        await applyEffect(r.actor, "queimadura", 2, { source: actor, resist: null, via: "spell", quiet: true });
        auto.push(F("GM.Spell.blade.infernalHit", { name: escape(r.name) }));
      }
    }
  });

  // Rebobinar: back to the start of the combat
  registerGMOp("rewind", async actorUuid => {
    const actor = await fromUuid(actorUuid);
    const snap = actor?.getFlag(SYSTEM_ID, "snapshot");
    if (!snap) return;
    const now = actor.effects.contents.filter(e => EFFECTS[statusOf(e)]);
    if (now.length) await actor.deleteEmbeddedDocuments("ActiveEffect", now.map(e => e.id));
    if (snap.effects?.length) await actor.createEmbeddedDocuments("ActiveEffect", snap.effects.map(e => { const d = { ...e }; delete d._id; return d; }), { gmPiped: true });
    await actor.update({ "system.energia.value": snap.energia, "system.barreira.value": snap.barreira ?? 0 });
  });

  for (const key of Object.keys(SPELLS)) {
    SPELL_RUN[key] = { resolve: resolveSpell, canCast: SPELLS[key].canCast ?? null };
  }

  CHAT_ACTIONS.spellResolve = {
    allowed: (message, actor) => !!actor?.isOwner && !message.flags?.[SYSTEM_ID]?.resolved,
    run: async (message, button, actor) => {
      const item = actor?.items.get(message.flags[SYSTEM_ID].itemId);
      if (item) await resolveSpell(item, message);
    }
  };
  CHAT_ACTIONS.spellApplyDamage = {
    allowed: (message, actor) => !!actor?.isOwner || game.user.isGM,
    run: message => applyPendingDamage(message)
  };
  CHAT_ACTIONS.spellAct = {
    allowed: (message, actor, button) => {
      const item = actor?.items.get(message.flags?.[SYSTEM_ID]?.itemId);
      const spec = item && SPELLS[spellKey(item)];
      return !!actor?.isOwner || !!spec?.publicActs?.includes(button?.dataset.act);
    },
    run: (message, button, actor) => runAct(message, button, actor)
  };
  CHAT_ACTIONS.spellReply = {
    allowed: (message, actor) => !!actor?.isOwner,
    run: async (message, button, actor) => {
      const to = message.flags[SYSTEM_ID].replyTo;
      const text = await askText(L("GM.Spell.messenger"), L("GM.Spell.replyText"), 15);
      if (!text || !to) return;
      await gmOp("whisperTo", to, `<div class="gm-card gm-card--auto"><header><div><small>${L("GM.Spell.messenger")}</small><h3>${F("GM.Spell.replyFrom", { name: escape(actor.name) })}</h3></div></header><p class="gm-frase">“${escape(text)}”</p></div>`, {});
      if (message.canUserModify(game.user, "update")) await message.update({ [`flags.${SYSTEM_ID}.used`]: ["spellReply"] });
    }
  };

  // What the caster chooses while casting (cost, difficulty), and Diadema Áurico's +10
  onTrigger("castMods", async (mods, actor, item) => {
    const spec = SPELLS[spellKey(item)];
    if (spec?.castMods) mods = (await spec.castMods(mods, actor, item)) ?? mods;
    if (markOf(actor, "diadema")) {
      mods.bonus += 10;
      mods.notes.push(L("GM.Spell.diademUsed"));
      await clearMark(actor, "diadema");
    }
    return mods;
  });

  // Eclipse de Moroi goes off when its target casts; Garoa Quente stops when the caster does something else
  onTrigger("cast", async (actor, item) => {
    if (markOf(actor, "eclipse")) await eclipseBurst(actor);
    if (markOf(actor, "luz")?.orbe) await sinisterGlow(actor);
  });
  onTrigger("action", async (actor, kindOf, info) => {
    const lapse = markOf(actor, "lapso");
    if (lapse) {
      await clearMark(actor, "lapso");
      await applyDamage(actor, lapse.amount, { type: "magico", source: "spell", attacker: fromUuidSync(lapse.by), spellLevel: lapse.level, arcano: lapse.arcano });
      await report([F("GM.Spell.lapseHits", { name: who(actor), n: lapse.amount })], "Lapso Temporal");
    }
    if (markOf(actor, "nevoa")) { await setStacks(actor, "oculto", 0); await clearMark(actor, "nevoa"); }
    if (markOf(actor, "garoa") && (info?.item?.id !== markOf(actor, "garoa").item)) await endDrizzle(actor);
  });

  // Damage taken: Kyrie, the pyramid halves spells, the steel shrugs off criticals
  onTrigger("damageIn", async (dmg, actor, ctx) => {
    const k = markOf(actor, "kyrie");
    if (k && dmg > 0 && (ctx.source !== "dot") && !ctx.crit) {
      await clearMark(actor, "kyrie");
      const roll = await new Roll("1d4").evaluate();
      const cut = Math.min(dmg, roll.total);
      const lines = [F("GM.Spell.kyrieCut", { name: who(actor), n: cut })];
      if ((k.kind === "profanum") && ctx.attacker && (ctx.attacker !== actor)) {
        await applyDamage(ctx.attacker, roll.total, { source: "other", reflected: true, ignoreRD: true, quiet: true });
        lines.push(F("GM.Spell.kyrieBack", { name: who(ctx.attacker), n: roll.total }));
      }
      await report(lines, "Kyrie");
      dmg -= cut;
    }
    if (markOf(actor, "esfinge") && (ctx.source === "spell") && !ctx.crit) dmg = Math.floor(dmg / 2);
    if (markOf(actor, "aco") && ctx.crit) dmg = Math.ceil(dmg / 2);
    return dmg;
  });
  onTrigger("healIn", async (heal, actor, ctx) => {
    const s = markOf(actor, "sacrificio");
    if (s) heal = Math.max(0, Math.min(heal, s.cap - actor.system.energia.value));
    if (markOf(actor, "esfinge") && (ctx.source === "spell")) heal = Math.floor(heal / 2);
    return heal;
  });
  onTrigger("barrierIn", async (value, actor, ctx) => ((markOf(actor, "esfinge") && (ctx?.source === "spell")) ? Math.floor(value / 2) : value));
  onTrigger("effectIn", async (n, target, id, ctx) => ((markOf(target, "esfinge") && (ctx.via === "spell") && (ctx.source !== target)) ? Math.max(1, Math.floor(n / 2)) : n));
  onTrigger("resistBonus", async (bonus, target, kindOf) => ((kindOf === "corpo") && markOf(target, "aco") ? bonus + Math.max(3, attributeValue(target, "sabedoria")) : bonus));

  // Ar Estagnado: negative effects of those inside do not go down
  onTrigger("keepStack", async (keep, actor, id) => {
    if (keep || (EFFECTS[id]?.kind !== "neg")) return keep;
    const t = tokenOfActor(actor);
    return !!t && zones().some(z => (z.kind === "estagnado") && covers(t, zoneCells(z)));
  });

  // Gavinhas burn with fire
  const burnVines = async actor => {
    const m = markOf(actor, "gavinhas");
    if (!m) return;
    await clearMark(actor, "gavinhas");
    const roll = await new Roll("2d6").evaluate();
    await setStacks(actor, "enraizado", 0);
    await applyDamage(actor, roll.total, { type: "calor", source: "other", attacker: fromUuidSync(m.by), quiet: true });
    await report([F("GM.Spell.vinesBurn", { name: who(actor), n: roll.total })], "Gavinhas");
  };
  onTrigger("effectLanded", async (target, id) => { if (id === "queimadura") await burnVines(target); });

  // Damage dealt: summons falling, the orb of blood, Primavera, Contrato, the armour, the shields
  onTrigger("damaged", async (actor, dmg, ctx) => {
    const s = actor.getFlag(SYSTEM_ID, "summon");
    const tok = tokenOfActor(actor);
    if (s && tok) {
      if (s.kind === "orb" && dmg > 0) {
        const attacker = ctx.attacker;
        if (attacker && (attacker.uuid === s.by)) {
          const roll = await new Roll(s.data.heal || "1d4").evaluate();
          await applyHealing(attacker, roll.total, { instant: false });
          await report([F("GM.Spell.orbHeal", { name: who(attacker), n: roll.total })], L("GM.Spell.bloodOrb"));
        } else {
          const near = sceneTokens().filter(t => (t !== tok) && (squares(tok, t) <= 1));
          const each = near.length ? Math.floor((s.data.blood ?? 0) / near.length) : 0;
          for (const t of near) await applyDamage(actorOf(t), each, { type: "magico", source: "other", token: t });
          await report([F("GM.Spell.orbBurst", { n: s.data.blood ?? 0, k: near.length })], L("GM.Spell.bloodOrb"));
        }
        return despawn(tok);
      }
      if (ctx.energia <= 0) {
        if (s.kind === "piramide" && s.data?.prisoner) { const p = fromUuidSync(s.data.prisoner); if (p) await freePrisoner(p); }
        return despawn(tok);
      }
    }
    if (!dmg) return;
    const marks = actor.getFlag(SYSTEM_ID, "magia") ?? {};
    if (marks.primavera) await setStacks(actor, "primavera", Math.min(5, has(actor, "primavera") + 1));
    if ((ctx.type === "calor") && marks.gavinhas) await burnVines(actor);
    if (marks.contrato && !ctx.contract && !ctx.reflected) {
      const other = fromUuidSync(marks.contrato.partner);
      if (other) await applyDamage(other, Math.max(1, Math.floor(dmg / 2)), { source: "other", contract: true, quiet: true });
      const down = (ctx.energia <= 0) || (other && other.system.energia.value <= 0);
      if (down) { await clearMark(actor, "contrato"); if (other) await clearMark(other, "contrato"); }
    }
    if (marks.armadura && ctx.attacker && (ctx.attacker !== actor) && !ctx.armour) {
      const at = tokenOfActor(ctx.attacker);
      if (tok && at && (squares(tok, at) <= 1)) {
        const roll = await new Roll(marks.armadura.formula).evaluate();
        await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `<span class="gm-flavor">Armadura Elétrica — ${L("GM.Spell.discharge")}</span>` });
        for (const t of sceneTokens().filter(t => (t !== tok) && (squares(tok, t) <= 1) && (t.disposition !== tok.disposition))) {
          await applyDamage(actorOf(t), roll.total, { type: "eletrico", source: "spell", attacker: actor, armour: true, chained: true, token: t });
          await applyEffect(actorOf(t), "choque", 1, { source: actor, token: t, resist: "corpo", dc: marks.armadura.dc, via: "spell" });
        }
      }
    }
    const broken = actor.system.barreira.value <= 0;
    if (broken && marks.besouro) { await clearMark(actor, "besouro"); if (await gainMana(actor)) await report([F("GM.Spell.beetleBroken", { name: who(actor) })], "Escudo Besouro"); }
    if (broken && marks.bafagem) await clearMark(actor, "bafagem");
    if (broken && marks.tapume) await clearMark(actor, "tapume");
    if (broken && marks.aco) { await clearMark(actor, "aco"); await report([F("GM.Spell.steelEnds", { name: who(actor) })], "Aço Hecatonquíro"); }
    if (ctx.energia <= 0) {
      if (marks.zumbi) await clearMark(actor, "zumbi");
      if (marks.tentaculos && has(actor, "agarrado") && tok) {
        const by = fromUuidSync(marks.tentaculos.by);
        await clearMark(actor, "tentaculos");
        if (by) {
          await summon({ caster: by, token: tokenOfActor(by), name: "Tentáculos Nefastos" }, { name: L("GM.Spell.bloodOrb"), img: "icons/svg/blood.svg", cell: cellOf(tok), energia: 1, kind: "orb", disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL, data: { blood: dmg, heal: marks.tentaculos.heal }, tint: "#b0102a" });
        }
      }
    }
  });

  // Attacks against: Bafagem (Vetorial −1d), Tapume (Haste −1d), the steel (−3 Defesa), through a wall of fire
  ATTACK_TARGET_MODS.push((attacker, target, aTok, tTok, item, out) => {
    const tipo = plain(item?.system?.tipo ?? "");
    const d6 = () => 1 + Math.floor(Math.random() * 6);
    if (markOf(target, "bafagem") && /vetorial/.test(tipo)) { const n = d6(); out.hit -= n; out.notes.push(`Bafagem Protetora −${n}`); }
    if (markOf(target, "tapume") && /haste/.test(tipo)) { const n = d6(); out.hit -= n; out.notes.push(`Tapume de Kelpie −${n}`); }
    if (markOf(target, "aco")) { out.hit += 3; out.notes.push("Aço Hecatonquíro +3"); }
    if (aTok && tTok && (squares(aTok, tTok) > 1)) {
      const path = pathCells(cellOf(aTok), cellOf(tTok)).slice(1, -1);
      const wall = zones().find(z => (z.kind === "muro") && path.some(p => zoneCells(z).some(c => (c.c === p.c) && (c.r === p.r))));
      if (wall) { (out.onHit ??= []).push({ id: "queimadura", n: 2 }); out.notes.push(`${wall.label ?? wall.spell}: ${EFFECTS.queimadura.name} ×2`); }
    }
  });

  // Movement: obstacles and the black hole's centre stop it; walking sets off zones, Derrubado and the daggers
  Hooks.on("preMoveToken", (doc, movement, operation) => {
    if (operation?.gmForced || !doc.actor) return;
    if (markOf(actorOf(doc), "buraco")) {
      ui.notifications.warn(F("GM.Spell.holeStill", { name: doc.name }));
      return false;
    }
    const dest = movement.destination ?? {};
    const x = dest.x ?? doc.x;
    const y = dest.y ?? doc.y;
    if (has(actorOf(doc), "voador")) return;
    const blocker = sceneTokens().find(t => (t !== doc) && t.actor?.getFlag(SYSTEM_ID, "summon")?.object && covers(t, rectCells({ c0: Math.round(x / canvas.grid.size), r0: Math.round(y / canvas.grid.size), w: Math.max(1, Math.round(doc.width)), h: Math.max(1, Math.round(doc.height)) })));
    const acrobat = (blocker?.actor.getFlag(SYSTEM_ID, "summon")?.kind === "estalagmite") && actorOf(doc)?.items.some(i => (i.type === "tecnica") && /acrobacia/i.test(i.name));
    if (blocker && !acrobat && !(blocker.actor.getFlag(SYSTEM_ID, "summon")?.data?.prisoner === actorOf(doc)?.uuid)) {
      ui.notifications.warn(F("GM.Spell.blocked", { name: doc.name, other: blocker.name }));
      return false;
    }
  });
  Hooks.on("moveToken", (doc, movement, operation) => {
    if ((game.users.activeGM?.isSelf !== true) || operation?.gmForced) return;
    const o = movement.origin ?? {};
    const d = movement.destination ?? {};
    const s = canvas.grid.size;
    tokenMoved(doc, { c: Math.round((o.x ?? doc.x) / s), r: Math.round((o.y ?? doc.y) / s) }, { c: Math.round((d.x ?? doc.x) / s), r: Math.round((d.y ?? doc.y) / s) });
  });

  // Rounds and turns
  onTrigger("roundStart", combat => roundStart(combat));
  Hooks.on("updateCombat", (combat, changed) => {
    if ((game.users.activeGM?.isSelf !== true) || !combat.started || !(("turn" in changed) || ("round" in changed))) return;
    turnStart(combat);
  });
  // A summon with followInit joins the combat right after its master
  Hooks.on("createToken", async doc => {
    if (game.users.activeGM?.isSelf !== true) return;
    const s = doc.actor?.getFlag(SYSTEM_ID, "summon");
    const combat = game.combat;
    if (!s || (s.kind !== "soldado") || !combat?.started) return;
    const master = combat.combatants.find(c => c.actor?.uuid === s.by);
    if (!master) return;
    await combat.createEmbeddedDocuments("Combatant", [{ tokenId: doc.id, sceneId: doc.parent.id, actorId: doc.actorId, initiative: (master.initiative ?? 0) - 0.01 }]);
  });
  // A zone's drawing deleted by hand removes the zone
  Hooks.on("deleteDrawing", (drawing, options) => {
    if ((game.users.activeGM?.isSelf !== true) || options?.zoneGone) return;
    const id = drawing.getFlag(SYSTEM_ID, "zone");
    if (id) deleteZone(id);
  });
  // Combat: Rebobinar's snapshot, Colisão Planetária starts again
  onTrigger("combatStart", async combat => {
    for (const c of combat.combatants) {
      const a = c.actor;
      if (!a || (a.type !== "character")) continue;
      await a.setFlag(SYSTEM_ID, "snapshot", {
        energia: a.system.energia.value, barreira: a.system.barreira.value,
        effects: a.effects.contents.filter(e => EFFECTS[statusOf(e)]).map(e => e.toObject())
      });
      if (markOf(a, "colisao")) await clearMark(a, "colisao");
    }
  });
  onTrigger("combatEnd", async combat => {
    for (const c of combat.combatants) {
      const a = c.actor;
      if (!a) continue;
      if (markOf(a, "colisao")) await clearMark(a, "colisao");
      if (a.getFlag(SYSTEM_ID, "snapshot")) await a.unsetFlag(SYSTEM_ID, "snapshot");
    }
    for (const t of summons()) if (t.actor.getFlag(SYSTEM_ID, "summon")?.until) await despawn(t);
  });
}

/** For the console and macros. */
export const spellList = () => Object.keys(SPELLS);
