/**
 * Elite and Boss (user's rules, 2026-12-21): two effects any sheet may carry, put on only by the GM (the sheet's buttons,
 * its list of effects or the token HUD) and taken off only on the sheet — nothing else removes them (a rest, a spell that
 * strips effects, the HUD).
 * - Elite: +50% Energia Vital, +5 Mana, +1 in every attribute; rolls the initiative twice; each of its turns has 1 Ação
 *   Principal (Padrão) and 1 Movimento.
 * - Boss: +100% Energia Vital, +10 Mana, +2 in every attribute; rolls twice; 1 Principal, 1 Movimento and 1 Rápida in each
 *   turn; the Ação Transcendental (one Ação Principal taken between the actions of the others, back at the start of each
 *   of its own turns) and Fases (the GM says how many: brought to 0 PEVs in one, it rises full in the next).
 * The numbers are the `mods` of the two effects (src/data/efeitos.json, read in module/data.mjs). A creature of the
 * Bestiário that already came as Elite or Boss has them in its own numbers: its effect carries `prontos` and changes
 * only the turns and actions.
 */
import { SYSTEM_ID } from "./config.mjs";
import { EFFECTS, effectOf, onTrigger, report, setStacks, write } from "./effects.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const isActiveGM = () => game.users.activeGM?.isSelf === true;
export const SUPERIOR = ["elite", "boss"];
const statusOf = effect => SUPERIOR.find(id => effect?.statuses?.has(id)) ?? null;

/** "elite", "boss" or null. */
export const superiorOf = actor => (effectOf(actor, "boss") ? "boss" : (effectOf(actor, "elite") ? "elite" : null));

/** The GM's switch on the sheet: Elite, Boss (one takes the place of the other) or neither. */
export async function setSuperior(actor, id) {
  if (!game.user.isGM) return ui.notifications.warn(L("GM.Superior.gmOnly"));
  const now = superiorOf(actor);
  for (const old of SUPERIOR) {
    const effect = effectOf(actor, old);
    if (effect) await effect.delete({ gmSuperior: true });
  }
  if (!id || (id === now)) return null;
  return setStacks(actor, id, 1);
}

/* -------------------------------------------- */
/*  Fases and the Ação Transcendental           */
/* -------------------------------------------- */

/** The phases of a Boss: { n (how many), atual }. */
export const phasesOf = actor => {
  const f = actor?.getFlag(SYSTEM_ID, "fases") ?? {};
  const n = Math.max(1, Number(f.n) || 1);
  return { n, atual: Math.min(n, Math.max(1, Number(f.atual) || 1)) };
};
export const setPhases = (actor, n) => (game.user.isGM ? actor.setFlag(SYSTEM_ID, "fases", { n: Math.max(1, Math.min(9, Math.round(n) || 1)), atual: 1 }) : null);

/** The Ação Transcendental: null (not a Boss in a fight), "pronta", "armada" (the next Principal is it) or "usada". */
export function transcendentalOf(actor) {
  if ((superiorOf(actor) !== "boss") || !game.combat?.started || !game.combat.combatants.some(c => c.actor === actor)) return null;
  const f = actor.getFlag(SYSTEM_ID, "transcendental");
  return (f?.combat === game.combat.id) ? f.estado : "pronta";
}
const setTranscendental = (actor, estado) => write(actor, { [`flags.${SYSTEM_ID}.transcendental`]: { combat: game.combat?.id ?? "", estado } });

/** The button of the sheet: the next Ação Principal, in anyone's turn, is the Transcendental (again: give it up). */
export async function armTranscendental(actor) {
  const now = transcendentalOf(actor);
  if (!now) return ui.notifications.warn(L("GM.Superior.noCombat"));
  if (now === "usada") return ui.notifications.warn(L("GM.Superior.spent"));
  await setTranscendental(actor, (now === "armada") ? "pronta" : "armada");
  if (now !== "armada") await report([F("GM.Superior.armed", { name: `<strong>${esc(actor.name)}</strong>` })], L("GM.Superior.transcendental"));
  return true;
}
export async function spendTranscendental(actor) {
  await setTranscendental(actor, "usada");
  await report([F("GM.Superior.used", { name: `<strong>${esc(actor.name)}</strong>` })], L("GM.Superior.transcendental"));
  return true;
}

/* -------------------------------------------- */
/*  The second initiative                       */
/* -------------------------------------------- */

/** One more combatant for an Elite or a Boss in each combat (its own initiative), or none when it is neither. */
async function syncTurns(actor) {
  if (!isActiveGM()) return;
  const want = !!superiorOf(actor);
  for (const combat of game.combats.contents) {
    const mine = combat.combatants.filter(c => c.actor === actor);
    // Per token: two linked tokens of the same sheet have a second turn each
    for (const tokenId of new Set(mine.map(c => c.tokenId))) {
      const list = mine.filter(c => c.tokenId === tokenId);
      const extra = list.filter(c => c.getFlag(SYSTEM_ID, "superior"));
      const main = list.find(c => !c.getFlag(SYSTEM_ID, "superior") && !c.getFlag(SYSTEM_ID, "impeto"));
      if (want && main && !extra.length) {
        const [c] = await combat.createEmbeddedDocuments("Combatant", [{
          actorId: main.actorId, tokenId: main.tokenId, sceneId: main.sceneId, name: `${main.name} (${L("GM.Superior.second")})`, hidden: main.hidden, [`flags.${SYSTEM_ID}.superior`]: true
        }]);
        if (c && (main.initiative !== null)) await combat.rollInitiative([c.id]);
      } else if (extra.length && (!want || !main)) await combat.deleteEmbeddedDocuments("Combatant", extra.map(c => c.id));
    }
  }
}

/** What the sheet shows: the two switches (GM), the badge, the phases and the Transcendental. */
export function superiorView(actor) {
  const now = superiorOf(actor);
  return {
    now, name: now ? EFFECTS[now].name : "", tip: now ? EFFECTS[now].html : "", fases: phasesOf(actor), boss: now === "boss",
    prontos: !!(now && effectOf(actor, now)?.getFlag(SYSTEM_ID, "prontos")),
    options: SUPERIOR.map(id => ({ id, name: EFFECTS[id].name, icon: EFFECTS[id].icon, tip: EFFECTS[id].html, on: id === now })),
    transcendental: transcendentalOf(actor)
  };
}

/** Call during the `init` hook. */
export function registerSuperiors() {
  // The Energia Vital a sheet had before the effect, to raise its PEVs by as much as the maximum grows
  const before = new Map();
  Hooks.on("preCreateActiveEffect", (effect, data, options) => {
    if (!statusOf(effect) || !(effect.parent instanceof Actor)) return;
    if (!game.user.isGM) {
      ui.notifications.warn(L("GM.Superior.gmOnly"));
      return false;
    }
    if (options.gmPiped || effect.getFlag(SYSTEM_ID, "stacks")) before.set(effect.parent.uuid, effect.parent.system.energia?.max ?? 0);
  });
  Hooks.on("preDeleteActiveEffect", (effect, options) => {
    if (!statusOf(effect) || !(effect.parent instanceof Actor) || options.gmSuperior || options.gmUndo) return;
    // Quiet for the things that clear every effect; the HUD tells the GM where to do it
    if (!options.gmPiped) ui.notifications.warn(L("GM.Superior.sheetOnly"));
    return false;
  });
  Hooks.on("preUpdateActiveEffect", (effect, changes) => {
    if (!statusOf(effect) || !(effect.parent instanceof Actor) || game.user.isGM) return;
    ui.notifications.warn(L("GM.Superior.gmOnly"));
    return false;
  });
  Hooks.on("createActiveEffect", async (effect, options, userId) => {
    const id = statusOf(effect);
    const actor = effect.parent;
    if (!id || !(actor instanceof Actor)) return;
    if (userId === game.user.id) {
      const old = before.get(actor.uuid);
      before.delete(actor.uuid);
      const grown = (actor.system.energia?.max ?? 0) - (old ?? actor.system.energia?.max ?? 0);
      if ((grown > 0) && !options.gmUndo) await actor.update({ "system.energia.value": actor.system.energia.value + grown }, { gmRule: true });
      // One takes the place of the other
      const other = effectOf(actor, SUPERIOR.find(x => x !== id));
      if (other && !options.gmUndo) await other.delete({ gmSuperior: true });
    }
    await syncTurns(actor);
  });
  Hooks.on("deleteActiveEffect", async (effect, options, userId) => {
    const actor = effect.parent;
    if (!statusOf(effect) || !(actor instanceof Actor)) return;
    if ((userId === game.user.id) && !options.gmUndo && (actor.system.energia.value > actor.system.energia.max)) await actor.update({ "system.energia.value": actor.system.energia.max }, { gmRule: true });
    await syncTurns(actor);
  });

  // Entering a combat: the second initiative; leaving it, both go
  Hooks.on("createCombatant", combatant => {
    if (isActiveGM() && combatant.actor && superiorOf(combatant.actor) && !combatant.getFlag(SYSTEM_ID, "superior") && !combatant.getFlag(SYSTEM_ID, "impeto")) syncTurns(combatant.actor);
  });
  Hooks.on("deleteCombatant", combatant => {
    if (isActiveGM() && combatant.actor && superiorOf(combatant.actor) && !combatant.getFlag(SYSTEM_ID, "superior")) syncTurns(combatant.actor);
  });
  // The Transcendental comes back at the start of each turn of the Boss; the phases, with a new fight
  Hooks.on("updateCombat", async (combat, changed) => {
    if (!isActiveGM() || (!("turn" in changed) && !("round" in changed))) return;
    const actor = combat.combatant?.actor;
    if (actor?.getFlag(SYSTEM_ID, "transcendental") && (combat.turn !== null)) await actor.unsetFlag(SYSTEM_ID, "transcendental");
  });
  onTrigger("combatEnd", async combat => {
    for (const actor of new Set(combat.combatants.map(c => c.actor).filter(Boolean))) if (actor.getFlag(SYSTEM_ID, "transcendental")) await actor.unsetFlag(SYSTEM_ID, "transcendental");
  });

  // Fases: at 0 PEVs with a phase still to come, the Boss rises again at full
  onTrigger("lastBreath", (energia, actor, ctx, lines) => {
    if ((energia > 0) || (superiorOf(actor) !== "boss")) return energia;
    const f = phasesOf(actor);
    if (f.atual >= f.n) return energia;
    ctx.flags[`flags.${SYSTEM_ID}.fases`] = { n: f.n, atual: f.atual + 1 };
    lines.push(F("GM.Superior.phase", { name: `<strong>${esc(actor.name)}</strong>`, n: f.atual + 1, max: f.n }));
    return actor.system.energia.max;
  });
}
