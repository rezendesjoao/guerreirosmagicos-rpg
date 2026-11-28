/**
 * Effects with stacks (acúmulos): Queimadura, Lentidão, Bravura… Each one is a status effect of Foundry (its icon on the
 * token, toggled from the token HUD) whose stacks live in flags.guerreirosmagicos.stacks. A stack is both strength and
 * duration: at every maintenance (the start of a new round) the effects act and lose one stack.
 */
import { SYSTEM_ID } from "./config.mjs";
import EFFECT_DATA from "./efeitos-data.mjs";
import { effectStacks } from "./data.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);

/** id → { name, kind, img, mods, html }. */
export const EFFECTS = Object.fromEntries(EFFECT_DATA.efeitos.map(e => [e.id, e]));
export const STACKS_RULE = EFFECT_DATA.acumulos;

/** The status effects of the system replace Foundry's (the defeated one stays). */
export function registerEffects() {
  const dead = CONFIG.statusEffects.find(s => s.id === CONFIG.specialStatusEffects?.DEFEATED) ?? { id: "dead", img: "icons/svg/skull.svg" };
  CONFIG.statusEffects = [
    { ...dead, name: "GM.Effect.defeated" },
    ...EFFECT_DATA.efeitos.map(e => ({ id: e.id, name: e.name, img: e.icon, description: e.html }))
  ];
}

const stacksOf = effect => Math.max(1, effect.getFlag(SYSTEM_ID, "stacks") ?? 1);
const label = (id, n) => (n > 1 ? `${EFFECTS[id]?.name ?? id} ×${n}` : (EFFECTS[id]?.name ?? id));

/** The effect document of a status on an actor. */
export const effectOf = (actor, id) => actor.effects.find(e => e.statuses?.has(id));

/** Set the stacks of an effect on an actor (0 removes it). */
export async function setStacks(actor, id, n) {
  const effect = effectOf(actor, id);
  n = Math.max(0, Math.round(n));
  if (!n) return effect?.delete();
  if (effect) return effect.update({ name: label(id, n), [`flags.${SYSTEM_ID}.stacks`]: n });
  const data = EFFECTS[id];
  return actor.createEmbeddedDocuments("ActiveEffect", [{
    name: label(id, n), img: data?.icon ?? "icons/svg/aura.svg", statuses: [id], description: data?.html ?? "",
    flags: { [SYSTEM_ID]: { stacks: n } }
  }]);
}

/** Add (or take away) stacks. */
export const addStacks = (actor, id, n) => setStacks(actor, id, (effectOf(actor, id) ? stacksOf(effectOf(actor, id)) : 0) + n);

/** A status turned on from the token HUD starts with 1 stack and its name. */
export function registerEffectHooks() {
  Hooks.on("preCreateActiveEffect", (effect, data) => {
    const id = [...(effect.statuses ?? [])][0];
    if (!id || !EFFECTS[id] || effect.getFlag(SYSTEM_ID, "stacks")) return;
    effect.updateSource({ name: EFFECTS[id].name, [`flags.${SYSTEM_ID}.stacks`]: 1 });
  });
}

/** Damage to an actor: reduced by Fortificar (and raised by Frágil), taken from the Barreira first. */
export async function applyDamage(actor, amount) {
  const sys = actor.system;
  const damage = Math.max(0, Math.round(amount) - (sys.reducao ?? 0));
  const fromBarrier = Math.min(sys.barreira.value, damage);
  await actor.update({ "system.barreira.value": sys.barreira.value - fromBarrier, "system.energia.value": sys.energia.value - (damage - fromBarrier) });
  return { damage, fromBarrier };
}

/** Healing (never past the maximum). */
export const applyHealing = (actor, amount) => actor.update({ "system.energia.value": Math.min(actor.system.energia.max, actor.system.energia.value + Math.round(amount)) });

/** Barreira (at most half the maximum Energia Vital). */
export const applyBarrier = (actor, amount) => actor.update({ "system.barreira.value": Math.min(actor.system.barreira.max, actor.system.barreira.value + Math.round(amount)) });

/** Can this actor gain Mana now (Maldição and Desalmado forbid it)? */
export const canGainMana = actor => !(actor.system.efeitos?.semMana);

/** One more point of Mana (up to the maximum), unless something forbids it. */
export async function gainMana(actor, n = 1) {
  if (!canGainMana(actor)) return false;
  const sys = actor.system;
  if (sys.mana.value >= sys.mana.max) return false;
  await actor.update({ "system.mana.value": Math.min(sys.mana.max, sys.mana.value + n) });
  return true;
}

/**
 * The maintenance at the start of a round, done by the active GM for every character in the combat: Queimadura burns,
 * Regeneração heals, Álgido raises the Barreira, Ignição costs 10 Energia Vital; then every effect that lasts loses a
 * stack. On even rounds every combatant gains 1 Mana.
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
      const { damage } = await applyDamage(actor, burn + (actor.system.reducao ?? 0));
      parts.push(F("GM.Maintenance.burn", { n: damage }));
    }
    if (stacks.regeneracao) {
      await applyHealing(actor, stacks.regeneracao);
      parts.push(F("GM.Maintenance.regen", { n: stacks.regeneracao }));
    }
    if (stacks.algido) {
      await applyBarrier(actor, stacks.algido);
      parts.push(F("GM.Maintenance.barrier", { n: stacks.algido }));
    }
    // Effects that last lose a stack (states stay until removed)
    for (const effect of actor.effects.contents) {
      const id = [...(effect.statuses ?? [])][0];
      if (!id || !EFFECTS[id] || (EFFECTS[id].kind === "state")) continue;
      await setStacks(actor, id, stacksOf(effect) - 1);
    }
    if (even && await gainMana(actor)) parts.push(L("GM.Maintenance.mana"));
    if (parts.length) lines.push(`<li><strong>${foundry.utils.escapeHTML(actor.name)}</strong>: ${parts.join(", ")}</li>`);
  }
  const title = F(even ? "GM.Maintenance.titleEven" : "GM.Maintenance.title", { round: combat.round });
  return ChatMessage.create({
    content: `<div class="gm-card"><header><div><small>${L("GM.Maintenance.label")}</small><h3>${title}</h3></div></header>${lines.length ? `<ul>${lines.join("")}</ul>` : `<p>${L("GM.Maintenance.nothing")}</p>`}</div>`,
    whisper: game.users.filter(u => u.isGM).map(u => u.id)
  });
}

/** Combat: Mana starts empty, and every new round begins with the maintenance. */
export function registerCombatHooks() {
  Hooks.on("combatStart", async combat => {
    if (game.users.activeGM?.isSelf !== true) return;
    const actors = new Set(combat.combatants.map(c => c.actor).filter(a => (a?.type === "character") && a.system.mana.value));
    for (const actor of actors) await actor.update({ "system.mana.value": 0 });
    if (actors.size) ui.notifications.info(F("GM.Pool.manaReset", { n: actors.size }));
  });
  // Once per round reached (going back a round and forward again does not repeat it)
  const done = new Map();
  Hooks.on("updateCombat", (combat, changed) => {
    if (game.users.activeGM?.isSelf !== true) return;
    if (!("round" in changed) || (combat.round < 2) || ((done.get(combat.id) ?? 0) >= combat.round)) return;
    done.set(combat.id, combat.round);
    maintenance(combat);
  });
}
