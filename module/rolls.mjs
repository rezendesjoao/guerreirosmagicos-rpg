import { ACCIDENTS, DIFFICULTIES, FORMULA_NAMES, SIZE_RULES, SYSTEM_ID, TEST_DICE } from "./config.mjs";
import { effectStacks } from "./data.mjs";
import { ATTACK_TARGET_MODS, CHAT_ACTIONS, REACH_MODS, TARGET_RULES, MANEUVER_RUN, SPELL_RUN, EFFECTS, applyBarrier, applyDamage, applyEffect, applyHealing, beginAction, canGainMana, effectOf, filter, fire, gainMana, ownTurn, report, setStacks, spendMana, write } from "./effects.mjs";
import { adjacent, allies, squares, tokensOf } from "./grid.mjs";
import { tidyFormula } from "./formula.mjs";
import { easeExtra } from "./monstros-data.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));

/** A spell card's numbers as a row of small blocks, and its effect as a band under them. */
export function spellBlocks(pairs, effect) {
  const blocks = pairs.filter(([, v]) => (v !== "") && (v !== null) && (v !== undefined))
    .map(([k, v]) => `<div class="gm-block"><span>${escape(k)}</span><b>${escape(v)}</b></div>`).join("");
  return (blocks ? `<div class="gm-blocks">${blocks}</div>` : "") + (effect ? `<div class="gm-effect">${escape(effect)}</div>` : "");
}

/** Word typed in a formula → the attribute key it names. */
const NAME_TO_KEY = Object.fromEntries(Object.entries(FORMULA_NAMES).flatMap(([key, names]) => names.map(n => [n, key])));

/** Tests and casting always roll 3d6; a critical is the same number on all three. */
export const testDice = () => TEST_DICE;

/** The value of an attribute (with the heritage and the effects) or of Corpo / Mente / Defesa. */
export function attributeValue(actor, key) {
  const sys = actor?.system;
  if (!sys) return 0;
  if (sys.atributos?.[key]) return sys.atributos[key].total;
  return sys.derivados?.[key] ?? 0;
}

/**
 * "5d4 + Precisão + 2" → "5d4 + (4) + 2": attribute names become the actor's values; a value divided by a number is
 * rounded down ("Força/2" → "floor((3)/2)").
 */
export function resolveFormula(actor, formula) {
  const out = String(formula ?? "").replace(/[\p{L}]+/gu, word => {
    const key = NAME_TO_KEY[word.toLocaleLowerCase("pt-BR")];
    return key ? `(${attributeValue(actor, key)})` : word;
  });
  return tidyFormula(out.replace(/(\(-?\d+\))\s*\/\s*(\d+)/g, "floor($1/$2)"));
}

/** The +1 per 5 Mana every test gets, as a formula term (never damage nor healing). */
export const manaTerm = actor => (actor?.system.manaBonus ? ` + ${actor.system.manaBonus}` : "");

/** Trevo raises the lowest die, Azarado lowers the highest one (one per stack). */
export async function applyLuck(actor, roll) {
  const stacks = effectStacks(actor);
  const luck = stacks.trevo ?? 0;
  const bad = stacks.azarado ?? 0;
  if (!luck && !bad) return roll;
  const results = roll.dice.flatMap(d => d.results.filter(r => r.active !== false).map(r => ({ r, faces: d.faces })));
  if (!results.length) return roll;
  if (luck) {
    const low = results.reduce((a, b) => (b.r.result < a.r.result ? b : a));
    low.r.result = Math.min(low.faces, low.r.result + luck);
  }
  if (bad) {
    const high = results.reduce((a, b) => (b.r.result > a.r.result ? b : a));
    high.r.result = Math.max(1, high.r.result - bad);
  }
  roll._total = roll._evaluateTotal();
  return roll;
}

/**
 * Was it a critical? `needed` dice must show the same face (every die of a test; the "Crítico" line of a weapon).
 * The critical failure and the supreme critical need EVERY die of the roll: all on 1 (1,1 on 2d6; 1,1,1 on 3d6) or all
 * on the highest face (6,6 / 6,6,6), whatever is rolled (test, weapon, spell).
 */
export function critOf(roll, needed) {
  const dice = roll.dice.flatMap(d => d.results.filter(r => r.active !== false).map(r => ({ result: r.result, faces: d.faces })));
  const faces = dice.map(d => d.result);
  if (!faces.length) return { crit: null, faces };
  if ((faces.length > 1) && dice.every(d => d.result === 1)) return { crit: "fumble", face: 1, faces };
  if ((faces.length > 1) && dice.every(d => d.result === d.faces)) return { crit: "supreme", face: faces[0], faces };
  if (needed === 1) {
    const top = dice.find(d => d.result === d.faces);
    return top ? { crit: "hit", face: top.result, faces } : { crit: null, faces };
  }
  if (!needed || (faces.length < needed)) return { crit: null, faces };
  const counts = new Map();
  for (const f of faces) counts.set(f, (counts.get(f) ?? 0) + 1);
  const hits = [...counts.entries()].filter(([, n]) => n >= needed).map(([f]) => f);
  if (!hits.length) return { crit: null, faces };
  return { crit: "hit", face: Math.max(...hits), faces };
}
export const isCritHit = crit => (crit === "hit") || (crit === "supreme");

/** The highest difficulty the total reaches. */
export function difficultyReached(total) {
  return DIFFICULTIES.filter(d => total >= d.value).at(-1) ?? null;
}

/** The card of a roll: what was rolled, the dice, the total, the critical and what it beats. */
export function cardHTML({ title, subtitle, roll, crit, buttons = "", extra = "", reach = true }) {
  const faces = crit.faces.map(f => `<span class="gm-die ${(crit.crit && f === crit.face) ? "is-match" : ""}">${f}</span>`).join("");
  const reached = difficultyReached(roll.total);
  const critLabel = crit.crit ? `<div class="gm-crit gm-crit--${crit.crit}">${L(`GM.Crit.${crit.crit}`)}</div>` : "";
  const reachLine = !reach ? "" : (reached ? `<p class="gm-reach">${F("GM.Roll.reaches", { label: reached.label, value: reached.value })}</p>` : `<p class="gm-reach">${L("GM.Roll.below")}</p>`);
  return `<div class="gm-card gm-card--roll">
    <header><div><small>${escape(subtitle)}</small><h3>${escape(title)}</h3></div></header>
    <div class="gm-roll-line"><span class="gm-dice">${faces}</span><span class="gm-formula">${escape(roll.formula)}</span><strong class="gm-total">${roll.total}</strong></div>
    ${critLabel}
    ${reachLine}
    ${extra}
    ${buttons ? `<div class="gm-card__buttons">${buttons}</div>` : ""}
  </div>`;
}

const manaButton = () => `<button type="button" data-gm-action="gainMana"><i class="fa-solid fa-droplet"></i> ${L("GM.Roll.passed")}</button>`;
const applyButtons = kind => ({
  damage: `<button type="button" data-gm-action="applyDamage"><i class="fa-solid fa-heart-crack"></i> ${L("GM.Apply.damage")}</button>`,
  heal: `<button type="button" data-gm-action="applyHeal"><i class="fa-solid fa-heart"></i> ${L("GM.Apply.heal")}</button>`,
  barrier: `<button type="button" data-gm-action="applyBarrier"><i class="fa-solid fa-shield-halved"></i> ${L("GM.Apply.barrier")}</button>`
}[kind] ?? "");

/** A test: Nd6 + the attribute (+1 per 5 Mana). */
export async function rollTest(actor, key, label, opts = {}) {
  const dice = testDice();
  const mods = await filter("testMods", { bonus: opts.bonus ?? 0, notes: [...(opts.notes ?? [])] }, actor, key, opts);
  const roll = await applyLuck(actor, await new Roll(`${mods.advantage ? `${dice + 1}d6kh${dice}` : `${dice}d6`} + @valor${manaTerm(actor)}${mods.bonus ? ` + ${mods.bonus}` : ""}`, { valor: attributeValue(actor, key) }).evaluate());
  const crit = critOf(roll, dice);
  const extra = await filter("rollButtons", "", actor, "test");
  const notes = mods.notes.length ? `<ul class="gm-auto">${mods.notes.map(n => `<li>${n}</li>`).join("")}</ul>` : "";
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    rolls: [roll],
    content: cardHTML({ title: F("GM.Roll.flavor", { label }), subtitle: opts.subtitle ?? L("GM.Roll.test"), roll, crit, buttons: (canGainMana(actor) ? manaButton() : "") + extra, extra: notes + (opts.extra ?? "") }),
    flags: { [SYSTEM_ID]: { kind: "test", actorUuid: actor.uuid, crit: crit.crit, label, total: roll.total, ...(opts.flags ?? {}) } }
  });
}

/** A uuid as a key of a flag (a dot would split it into nested objects). */
export const flagKey = uuid => String(uuid).replaceAll(".", "_");

/**
 * The distances a weapon reaches: only the ones written ("3-4-5-6" → 3, 4, 5 and 6; "2" → 2). A bigger wielder adds
 * squares past the longest one, a smaller one takes one (never under 1); techniques add theirs (REACH_MODS).
 */
export function reachSet(item) {
  const text = String(item?.system?.alcance ?? "");
  const set = new Set((text.match(/\d+/g) ?? ["1"]).map(Number).filter(n => n > 0));
  if (!set.size) set.add(1);
  // A cone or an area reaches every square up to its longest one
  if (/cone|área|area|linha|redor|raio|até|\ba\b/i.test(text)) for (let n = 1; n < Math.max(...set); n++) set.add(n);
  if (item?.type === "arma") {
    if (/\blonga\b/i.test(item.system?.propriedades ?? "")) set.add(Math.max(...set) + 1);
    const extra = SIZE_RULES[item.actor?.system?.details?.tamanho]?.reach ?? 0;
    for (let i = 0; i < extra; i++) set.add(Math.max(...set) + 1);
    if ((extra < 0) && (Math.max(...set) > 1)) set.delete(Math.max(...set));
    if (!set.size) set.add(1);
    for (const fn of REACH_MODS) {
      try { fn(item, set); } catch(err) { console.error(`${SYSTEM_ID} | reach`, err); }
    }
  }
  return set;
}

/** The longest reach of a weapon or spell ("1-2-3" → 3; nothing → 1). */
export const reachOf = item => Math.max(1, ...reachSet(item));

/** Does a spell reach an area (it then hits the invisible and needs no aim)? */
const isArea = item => /área|area|cone|linha|raio|explos|todos/i.test(`${item?.system?.alcance ?? ""} ${item?.system?.descricao ?? ""}`);

/** The token of an actor on the canvas (the controlled one first). */
export const tokenOfActor = actor => (actor ? (canvas?.tokens?.controlled.find(t => t.actor === actor)?.document ?? tokensOf(actor)[0] ?? null) : null);

/** The actor a token stands for (the soul of a Desalmado stands for its body). */
export const actorOfToken = token => {
  const soul = token?.getFlag?.(SYSTEM_ID, "soulOf");
  return soul ? fromUuidSync(soul) : token?.actor;
};

/**
 * Can this target be aimed at? Invisível (unless the attacker has Visão, or it is an area), Subterrâneo and
 * Submergido (unless the attacker is in the same state), Voador (only reaches longer than 1).
 */
export function targetBlock(attacker, target, { reach = 1, area = false, weapon = false, flying = false } = {}) {
  const a = effectStacks(attacker);
  const t = effectStacks(target);
  const senses = attacker.getFlag?.(SYSTEM_ID, "sentidos") ?? [];
  const sees = TARGET_RULES.sees.some(fn => { try { return fn(attacker, target); } catch(err) { return false; } });
  if (t.invisivel && !a.visao && !senses.includes("faro") && !area && !sees) return "invisivel";
  if (t.subterraneo && !a.subterraneo) return "subterraneo";
  if (t.submergido && !a.submergido) return "submergido";
  // A Voador reaches another Voador (user's rule, 2026-12-14)
  if (weapon && t.voador && (reach <= 1) && !a.voador && !flying) return "voador";
  for (const fn of TARGET_RULES.blocks) {
    try {
      const why = fn(attacker, target, { reach, area, weapon });
      if (why) return why;
    } catch(err) { console.error(`${SYSTEM_ID} | target rules`, err); }
  }
  return null;
}

/** Two allies of the attacker on opposite sides of the target (the flank). */
function flanked(aTok, tTok) {
  if (!aTok || !tTok || !adjacent(aTok, tTok)) return false;
  const t = tTok.object?.center;
  const a = aTok.object?.center;
  if (!t || !a) return false;
  return (canvas.scene?.tokens.contents ?? []).some(b => {
    if ((b === aTok) || (b === tTok) || !allies(aTok, b) || !adjacent(b, tTok) || !b.actor) return false;
    const c = b.object?.center;
    if (!c) return false;
    const v1 = { x: a.x - t.x, y: a.y - t.y };
    const v2 = { x: c.x - t.x, y: c.y - t.y };
    const cos = ((v1.x * v2.x) + (v1.y * v2.y)) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
    return cos <= -0.7;
  });
}

/**
 * What the effects change in one attack against one target: Provocar (−3 against anyone but the one who provoked),
 * Oculto on the target (−1 per stack, unless Visão), Desavisado / Flanqueado (+2 to hit and damage; +5 when the
 * attacker is Invisível), Invisível attacker (+2), Benção against the undead (+3 per stack), and the +2d of an attack
 * from under the ground or the water.
 */
export function attackMods(attacker, target, aTok, tTok, item) {
  const a = effectStacks(attacker);
  const t = effectStacks(target);
  const out = { hit: 0, dmg: 0, dice: 0, notes: [], reveal: null };
  if (a.provocar) {
    const origin = effectOf(attacker, "provocar")?.getFlag(SYSTEM_ID, "origin");
    if (origin && (origin !== target.uuid)) {
      out.hit -= 3;
      out.notes.push(`${EFFECTS.provocar.name} −3`);
    }
  }
  // Perdido (a magical accident): in a trance, defenseless
  if (t.perdido) {
    out.hit += 2;
    out.notes.push(`${EFFECTS.perdido?.name ?? "Perdido"} +2`);
  }
  const foresee = target.getFlag?.(SYSTEM_ID, "prever");
  if (foresee && (foresee === attacker.uuid)) {
    out.hit -= 1;
    out.notes.push(`${game.i18n.localize("GM.Ability.foresee")} −1`);
  }
  if (t.oculto && !a.visao && !TARGET_RULES.sees.some(fn => { try { return fn(attacker, target); } catch(err) { return false; } })) {
    out.hit -= t.oculto;
    out.notes.push(`${EFFECTS.oculto.name} −${t.oculto}`);
  }
  const ambush = !!(t.desavisado || t.flanqueado || flanked(aTok, tTok));
  const bonus = ambush ? (a.invisivel ? 5 : 2) : (a.invisivel ? 2 : 0);
  if (bonus) {
    out.hit += bonus;
    out.dmg += bonus;
    out.notes.push(`${ambush ? (t.desavisado ? EFFECTS.desavisado.name : EFFECTS.flanqueado.name) : EFFECTS.invisivel.name} +${bonus}`);
  }
  if (a.bencao && /morto/i.test(target.system.details?.tipo ?? "")) {
    const n = easeExtra(target, 0, 3 * a.bencao);
    out.dmg += n;
    out.notes.push(`${EFFECTS.bencao.name} +${n}`);
  }
  const under = a.subterraneo ? "subterraneo" : (a.submergido ? "submergido" : null);
  if (under && (reachOf(item) <= 2) && !t[under]) {
    out.dice += 2;
    out.reveal = under;
    out.notes.push(`${EFFECTS[under].name} +2d`);
  }
  for (const fn of ATTACK_TARGET_MODS) {
    try { fn(attacker, target, aTok, tTok, item, out); } catch(err) { console.error(`${SYSTEM_ID} | attack mods`, err); }
  }
  return out;
}

/**
 * A weapon's attack: its hit formula (+ acerto from effects, +1 per 5 Mana), with its own rule for the critical,
 * against the Defesa of each target, with what the effects change for that target. A hit gives 1 Mana; Ardor burns
 * 1 Mana of the target, Retaliar strikes back.
 */
export async function rollAttack(item, opts = {}) {
  const actor = item.actor;
  const sys = item.system;
  // Several blows in one action (Ágil, "Número de Golpes"): each one rolls its hit and its damage
  if ((item.type === "arma") && !opts.free && !opts.collect && !opts.single && strikesOf(item)) return strikeSeries(item, opts);
  if (actor && (item.type === "arma") && !(await filter("weaponGate", true, actor, item, opts))) return null;
  const reach = reachOf(item);
  const distances = reachSet(item);
  if (actor && !opts.kind) opts.kind = opts.free ? "extra" : await filter("attackKind", "padrao", actor, item, opts);
  if (!opts.kind) return null;
  if (actor && !opts.free && !(await beginAction(actor, "attack", { reach, damaging: !!sys.dano, item, kind: opts.kind }))) return null;
  const opportunity = opts.opportunity ?? (actor ? !ownTurn(actor) : false);
  // Techniques that take one more target in (Perfurar, Flechas Gêmeas)
  const aimed = opts.targets ?? [...game.user.targets].map(t => t.document);
  const targets = actor ? await filter("attackTargets", [...aimed], actor, item, opts) : aimed;
  const blankMods = { hit: opts.hitMod ?? 0, hitDice: 0, dmg: opts.dmgMod ?? 0, dice: 0, pen: 0, notes: [...(opts.notes ?? [])], autoHit: !!opts.autoHit, forceCrit: false, maximize: false, half: !!opts.half };
  const man = actor ? await filter("attackMods", blankMods, actor, item, opts) : blankMods;
  const acerto = ((actor?.system.acerto ?? 0) + man.hit) ? ` + ${(actor?.system.acerto ?? 0) + man.hit}` : "";
  const formula = resolveFormula(actor, moreDice(sys.acerto || `${testDice()}d6 + Precisão`, man.hitDice)) + acerto + manaTerm(actor);
  let roll;
  try {
    roll = await applyLuck(actor, await new Roll(formula).evaluate());
  } catch(err) {
    ui.notifications.error(F("GM.Roll.badFormula", { formula: sys.acerto }));
    return null;
  }
  let crit = critOf(roll, sys.critico);
  if (man.forceCrit && !isCritHit(crit.crit)) crit = { ...crit, crit: "hit", face: crit.faces[0] };
  // Concentrar, Surto Afiado: two more dice that only say whether it is a critical
  if (man.critDice && !isCritHit(crit.crit)) {
    const more = await new Roll(`${man.critDice}d6`).evaluate();
    const faces = [...crit.faces, ...more.dice[0].results.map(r => r.result)];
    const face = faces.find(f => faces.filter(x => x === f).length >= Math.max(2, sys.critico));
    man.notes.push(`+${man.critDice}d (${L("GM.Weapon.critico")}): ${more.dice[0].results.map(r => r.result).join(", ")}`);
    if (face) crit = { ...crit, crit: "hit", face };
  }
  const aTok = tokenOfActor(actor);
  const sees = actor ? !!effectStacks(actor).visao : false;
  const results = [];
  for (const tTok of targets) {
    const t = actorOfToken(tTok);
    if (!t) continue;
    let block = actor ? targetBlock(actor, t, { reach, weapon: true, flying: !!opts.hitsFlying }) : null;
    const gap = aTok ? squares(aTok, tTok) : 0;
    const thrown = /arremess[aá]vel/i.test(sys.propriedades ?? "") && (gap <= Math.max(reach, 4));
    if (!block && aTok && (item.type === "arma") && sys.dano && (gap > 0) && !distances.has(gap) && !opts.anyReach && !opts.through?.includes(tTok.uuid) && !thrown) block = "alcance";
    if (block) {
      results.push({ name: tTok.name, uuid: t.uuid, blocked: block });
      continue;
    }
    const mods = actor ? attackMods(actor, t, aTok, tTok, item) : { hit: 0, dmg: 0, dice: 0, notes: [] };
    // A ranged attack on someone in a grapple: half the time it goes for the other one
    if ((gap > 2) && !opts.grabSwap) {
      const other = t.getFlag(SYSTEM_ID, "agarrando") ? fromUuidSync(t.getFlag(SYSTEM_ID, "agarrando")) : (effectOf(t, "agarrado")?.getFlag(SYSTEM_ID, "agarrador") ? fromUuidSync(effectOf(t, "agarrado").getFlag(SYSTEM_ID, "agarrador")) : null);
      const oTok = other && tokensOf(other)[0];
      if (oTok && (Math.random() < 0.5)) {
        const omods = attackMods(actor, other, aTok, oTok, item);
        const def = other.system.derivados?.defesa ?? 10;
        const ohit = isCritHit(crit.crit) || ((crit.crit !== "fumble") && ((roll.total + omods.hit) >= def));
        results.push({ name: oTok.name, uuid: other.uuid, actor: other, defesa: def, total: roll.total + omods.hit, hit: ohit, mods: { ...omods, notes: [...omods.notes, L("GM.Grab.wrongTarget")] }, hp: null });
        continue;
      }
    }
    const defesa = t.system.derivados?.defesa ?? 10;
    const total = roll.total + mods.hit;
    const hit = isCritHit(crit.crit) || ((crit.crit !== "fumble") && ((total >= defesa) || man.autoHit || !!mods.autoHit));
    results.push({ name: tTok.name, uuid: t.uuid, actor: t, defesa, total, hit, mods, hp: sees ? `${t.system.energia.value}/${t.system.energia.max}` : null });
  }
  const hits = results.filter(r => r.hit);
  let gained = false;
  if (hits.length && actor?.isOwner) gained = await gainMana(actor);

  // On a hit: Ardor burns 1 Mana (once per attack), Retaliar strikes back; an attack from below reveals the attacker
  const auto = [];
  if (actor) {
    const a = effectStacks(actor);
    for (const r of hits) {
      if (a.ardor && (r.actor.system.mana.value > 0)) {
        await write(r.actor, { "system.mana.value": r.actor.system.mana.value - 1 });
        auto.push(F("GM.Auto.ardor", { name: escape(r.name) }));
      }
      for (const on of r.mods.onHit ?? []) await applyEffect(r.actor, on.id, on.n, { source: actor, quiet: true });
      const back = effectStacks(r.actor).retaliar;
      if (back) {
        await applyDamage(actor, back, { source: "other", attacker: r.actor, quiet: true });
        auto.push(F("GM.Auto.retaliate", { name: escape(r.name), n: back, attacker: escape(actor.name) }));
      }
    }
    const reveal = hits.find(r => r.mods.reveal)?.mods.reveal;
    if (reveal) {
      await setStacks(actor, reveal, 0);
      auto.push(F("GM.Auto.revealed", { name: escape(actor.name) }));
    }
  }

  // The Maestria techniques read the outcome (Lâmina Guardiã, Quebrante, Recuperar Postura…)
  if (actor) await fire("attackResolved", actor, item, results, { crit: crit.crit, opportunity, total: roll.total, opts, man }, auto);

  const facts = [opts.label && escape(opts.label), man.half && L("GM.Ability.half"), sys.dano && `${L("GM.Weapon.dano")}: <span data-tooltip="${escape(sys.dano)}">${escape(resolveFormula(actor, sys.dano))}</span>`, sys.alcance && `${L("GM.Weapon.alcance")}: ${escape(sys.alcance)}`,
    `${L("GM.Weapon.critico")}: ${F("GM.Weapon.criticoShort", { n: sys.critico })}`, opportunity ? L("GM.Auto.opportunity") : (actor && ["rapido", "padrao"].includes(opts.kind) && game.combat?.started && L(`GM.Action.attack.${opts.kind}`))].filter(Boolean).join(" · ");
  const targetLines = results.length ? `<ul class="gm-targets">${results.map(r => r.blocked
    ? `<li class="is-miss">${escape(r.name)}: <strong>${(r.blocked === "alcance") ? L("GM.Auto.outOfReach") : F("GM.Auto.untargetable", { effect: EFFECTS[r.blocked]?.name ?? r.blocked })}</strong></li>`
    : `<li class="${r.hit ? "is-hit" : "is-miss"}">${escape(r.name)} <small>(${L("GM.Derived.defesa")} ${r.defesa}${r.mods.hit ? ` · ${r.total}` : ""}${r.hp ? ` · PEV ${r.hp}` : ""})</small>: <strong>${L(r.hit ? "GM.Roll.hit" : "GM.Roll.miss")}</strong>${r.mods.notes.length ? ` <small class="gm-mods">${escape(r.mods.notes.join(", "))}</small>` : ""}</li>`).join("")}</ul>` : "";
  const perTarget = Object.fromEntries(hits.map(r => [flagKey(r.uuid), { bonus: r.mods.dmg * (isCritHit(crit.crit) ? 2 : 1), dice: r.mods.dice * (isCritHit(crit.crit) ? 2 : 1), typedDice: (r.mods.typedDice ?? 0) * (isCritHit(crit.crit) ? 2 : 1), mult: r.mods.mult ?? 1 }]));
  const showEffects = !results.length || hits.length;
  let buttons = (sys.dano ? `<button type="button" data-gm-action="damage"><i class="fa-solid fa-burst"></i> ${L(isCritHit(crit.crit) ? "GM.Roll.damageCrit" : "GM.Roll.damage")}</button>` : "")
    + ((!results.length && canGainMana(actor)) ? manaButton() : "")
    + (showEffects ? effectButtons(sys.efeitos) : "")
    + (actor ? await filter("rollButtons", "", actor, "attack", { hits: hits.length }) : "");
  const reactions = actor ? await filter("attackReactions", "", actor, results, { crit: crit.crit, opportunity, item, opts, total: roll.total, man }) : "";
  if (reactions) buttons += reactions;
  if (man.notes.length) auto.unshift(...man.notes);
  const extra = `<p class="gm-facts">${facts}</p>${targetLines}${gained ? `<p class="gm-gain">${L("GM.Roll.manaAuto")}</p>` : ""}${auto.length ? `<ul class="gm-auto">${auto.map(l => `<li>${l}</li>`).join("")}</ul>` : ""}`;
  const flags = { kind: "attack", actorUuid: actor?.uuid, itemId: item.id, crit: crit.crit, perTarget, opportunity, hitUuids: hits.map(r => r.uuid), manDmg: man.dmg, manDice: man.dice,
    manPen: man.pen, maximize: man.maximize, half: man.half, ...(man.flags ?? {}), extraDano: opts.extraDano ?? null, scale: opts.scale ?? null, extra: !!opts.extra, technique: opts.technique ?? null, total: roll.total, attackKind: opts.kind,
    checks: results.filter(r => !r.blocked).map(r => ({ uuid: r.uuid, name: r.name, defesa: r.defesa, hitMod: r.mods.hit, dmg: r.mods.dmg, dice: r.mods.dice })) };
  // One blow of a series: what happened goes back to strikeSeries, which writes one card for all of them
  if (opts.collect) {
    opts.collect.push({ roll, crit, results, hits, flags, auto, gained, reactions });
    return { collected: true };
  }
  const message = await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    rolls: [roll],
    content: cardHTML({ title: item.name, subtitle: L("GM.Roll.attack"), roll, crit, buttons, extra, reach: !results.length }),
    flags: { [SYSTEM_ID]: flags }
  });
  // Ataque Padrão with two weapons: the other one strikes too
  const second = opts.second ? actor?.items.get(opts.second) : null;
  if (second) await rollAttack(second, { targets: aimed, free: true, kind: "padrao", pair: item.id, label: L("GM.Action.secondWeapon") });
  return message;
}

/** The buttons that apply a weapon's, spell's or maneuver's effects. */
export function effectButtons(lines) {
  return (lines ?? []).map((l, i) => EFFECTS[l.id] ? `<button type="button" data-gm-action="applyEffect" data-index="${i}"><i class="fa-solid fa-hand-sparkles"></i> ${escape(EFFECTS[l.id].name)}${l.n > 1 ? ` ×${l.n}` : ""}${l.resist ? ` <small>(${escape(L(l.resist === "corpo" ? "GM.Derived.corpo" : "GM.Derived.mente"))})</small>` : ""}${l.self ? ` <small>(${L("GM.Auto.self")})</small>` : ""}</button>` : "").join("");
}

/**
 * The difficulty of resisting an effect line: the number it names, else the total of the roll that brought it (the hit
 * of the weapon, the Disciplina test of the spell), else 10 + an attribute of the user.
 */
export function effectDC(actor, line, total = null) {
  if (/^\d+$/.test(line.dc ?? "")) return Number(line.dc);
  if (Number.isFinite(total)) return total;
  const key = line.dc ? NAME_TO_KEY[String(line.dc).toLocaleLowerCase("pt-BR")] : "disciplina";
  return 10 + attributeValue(actor, key ?? "disciplina");
}

/** A formula rolled to a card with the buttons that apply it to the targets (damage, healing or barrier). */
export async function rollApplied(actor, formula, flavor, kind, extraFlags = {}) {
  let roll;
  try {
    roll = await new Roll(formula).evaluate({ maximize: !!extraFlags.maximize, minimize: !extraFlags.maximize && !!extraFlags.minimize });
  } catch(err) {
    ui.notifications.error(F("GM.Roll.badFormula", { formula }));
    return null;
  }
  if (extraFlags.collect) return { roll, flavor, ...extraFlags, collect: undefined };
  const type = extraFlags.ctx?.type;
  const typeLabel = ((kind === "damage") && type) ? ` <small class="gm-dtype gm-dtype--${type}">${L(`GM.Damage.${type}`)}</small>` : "";
  return roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: `<span class="gm-flavor">${flavor}${typeLabel}</span>${(kind || extraFlags.buttons) ? `<div class="gm-card__buttons">${kind ? applyButtons(kind) : ""}${extraFlags.buttons ?? ""}</div>` : ""}`,
    flags: { [SYSTEM_ID]: { kind: "applied", apply: kind, actorUuid: actor?.uuid, ...extraFlags, buttons: null } }
  });
}

/** Benção: one more die of the weapon's damage ("1d8 + Força" → "2d8 + Força"). */
const blessed = formula => moreDice(formula);

/** Damage of a weapon (doubled, bonuses included, on a critical), with what each target adds kept for applying. */
export async function rollDamage(item, crit, attack = {}) {
  const actor = item.actor;
  const wmods = actor ? await filter("damageFormula", { dano: item.system.dano, pen: 0, tags: [], ignoreRD: false, cancel: false }, actor, item, attack) : { dano: item.system.dano, pen: 0, tags: [] };
  if (wmods.cancel) return null;
  let dano = wmods.dano;
  if (actor && effectStacks(actor).bencao) dano = blessed(dano);
  if (attack.manDice) dano = moreDice(dano, attack.manDice);
  // The spell a Mana technique adds to the blow (Gume Espartano, Disparo Celeste…), already in numbers
  if (attack.extraDano) dano = `${dano} + ${attack.extraDano}`;
  const base = resolveFormula(actor, dano) + (attack.manDmg ? ` + ${attack.manDmg}` : "");
  const doubled = isCritHit(crit);
  const faces = Number(String(dano).match(/d(\d+)/i)?.[1] ?? 6);
  let formula = doubled ? `(${base}) * 2` : base;
  // A broken weapon (forja.mjs) strikes for half
  if (attack.half || wmods.half) formula = `floor((${formula}) / 2)`;
  // Ventos Gêmeos: each blow at a share of the damage
  if (attack.scale) formula = `floor((${formula}) * ${attack.scale})`;
  const pen = (actor ? (effectStacks(actor).penetracao ?? 0) : 0) + (attack.manPen ?? 0) + (wmods.pen ?? 0);
  const tags = [...(wmods.tags ?? []), attack.maximize && L("GM.Mastery.maximized"), attack.half && L("GM.Ability.half"), attack.manPen && `${EFFECTS.penetracao.name} +${attack.manPen}`].filter(Boolean);
  return rollApplied(actor, formula, `${F(doubled ? "GM.Roll.damageOfCrit" : "GM.Roll.damageOf", { name: escape(item.name) })}${tags.length ? ` (${tags.join(", ")})` : ""}`, "damage", {
    ctx: { type: item.system.elemento || "fisico", source: "weapon", opportunity: !!attack.opportunity, faces, ignoreRD: !!attack.ignoreRD || !!wmods.ignoreRD, ignoreBarrier: !!attack.ignoreBarrier, crit: doubled, reach: reachOf(item), total: attack.total,
      penetracao: pen || undefined, itemUuid: item.uuid, weaponTipo: item.system.tipo ?? "", ...(wmods.ctx ?? {}) },
    perTarget: attack.perTarget ?? {}, interpose: attack.interpose ?? {}, onlyUuids: attack.onlyUuids ?? null, maximize: !!attack.maximize, minimize: !!wmods.minimize, collect: !!attack.collect
  });
}

/* -------------------------------------------- */
/*  Several blows in one action                 */
/* -------------------------------------------- */

/**
 * How many blows a weapon strikes in one action, or null for one: "Número de Golpes: 1d8" (a formula), "ataca N
 * vezes", several hits listed ("Acerto: a; b; c"), or the property Ágil (2: user's rule, 2026-12-14).
 */
export function strikesOf(item) {
  const sys = item?.system ?? {};
  if (sys.golpes) return String(sys.golpes);
  const text = String(sys.descricao ?? "").replace(/<[^>]+>/g, " ");
  const count = text.match(/N[úu]mero de Golpes:\s*([0-9d+\- ]+)/i)?.[1]?.trim();
  if (count && (count !== "1")) return count;
  const times = Number(text.match(/ataca\s+(\d+)\s+vezes/i)?.[1] ?? 0);
  if (times > 1) return String(times);
  const listed = text.match(/Acerto(?: dos Golpes)?:\s*([^\n]+)/i)?.[1]?.split(";").filter(s => s.trim()).length ?? 0;
  if (listed > 1) return String(listed);
  if (/(^|[\s,;])[áa]gil([\s,;.]|$)/i.test(String(sys.propriedades ?? ""))) return "2";
  return null;
}

/**
 * A series of blows: the action once, then each blow rolls its own hit against each target and, landing, its own
 * damage. One card tells them apart; "Aplicar dano" puts each blow's damage on whoever it hit (the RD counts per blow).
 */
async function strikeSeries(item, opts = {}) {
  const actor = item.actor;
  const sys = item.system;
  const formula = strikesOf(item);
  const countRoll = /d/i.test(formula) ? await new Roll(formula).evaluate() : null;
  const n = Math.max(1, Math.min(20, countRoll ? countRoll.total : (Number(formula) || 1)));
  const aimed = opts.targets ?? [...game.user.targets].map(t => t.document);
  const collect = [];
  const first = await rollAttack(item, { ...opts, targets: aimed, collect });
  if (!first) return null;
  for (let i = 2; i <= n; i++) await rollAttack(item, { ...opts, targets: aimed, collect, free: true, agil: true, kind: opts.kind ?? collect[0]?.flags.attackKind, single: true });
  const rolls = [...(countRoll ? [countRoll] : []), ...collect.map(c => c.roll)];
  const pending = [];
  const blocks = [];
  let i = 0;
  for (const c of collect) {
    i++;
    const crit = c.crit.crit;
    const critTag = crit ? ` <span class="gm-crit gm-crit--${crit}">${L(`GM.Crit.${crit}`)}</span>` : "";
    let dmgLine = "";
    if (sys.dano && (c.hits.length || !c.results.length)) {
      const d = await rollDamage(item, crit, { ...c.flags, collect: true });
      if (d?.roll) {
        rolls.push(d.roll);
        dmgLine = `${L("GM.Series.damage")}: <strong>${d.roll.total}</strong> <small>${escape(d.roll.formula)}</small>`;
        const targetsHit = c.results.length ? c.hits : [null];
        for (const r of targetsHit) {
          const extra = r ? (d.perTarget?.[flagKey(r.uuid)] ?? {}) : {};
          let amount = d.roll.total;
          amount = await withExtraDice(amount, extra, d.ctx?.faces);
          if (extra.mult && (extra.mult !== 1)) amount = Math.floor(amount * extra.mult);
          pending.push({ uuid: r?.uuid ?? null, name: r?.name ?? "", amount, bonus: extra.bonus ?? 0, ctx: d.ctx ?? {}, strike: i });
        }
      }
    }
    const lines = c.results.map(r => r.blocked
      ? `<li class="is-miss">${escape(r.name)}: <strong>${(r.blocked === "alcance") ? L("GM.Auto.outOfReach") : F("GM.Auto.untargetable", { effect: EFFECTS[r.blocked]?.name ?? r.blocked })}</strong></li>`
      : `<li class="${r.hit ? "is-hit" : "is-miss"}">${escape(r.name)} <small>(${L("GM.Derived.defesa")} ${r.defesa}${r.mods.hit ? ` · ${r.total}` : ""})</small>: <strong>${L(r.hit ? "GM.Roll.hit" : "GM.Roll.miss")}</strong></li>`).join("");
    blocks.push(`<div class="gm-strike"><p class="gm-facts"><strong>${F("GM.Series.blow", { i, n })}</strong> · ${L("GM.Series.hit")}: <strong>${c.roll.total}</strong> <small>${escape(c.roll.formula)} · [${c.crit.faces.join(", ")}]</small>${critTag}</p>
      ${lines ? `<ul class="gm-targets">${lines}</ul>` : ""}${dmgLine ? `<p class="gm-strike__dmg">${dmgLine}</p>` : ""}${c.auto.length ? `<ul class="gm-auto">${c.auto.map(l => `<li>${l}</li>`).join("")}</ul>` : ""}</div>`);
  }
  const totals = {};
  for (const p of pending) if (p.uuid) totals[p.name] = (totals[p.name] ?? 0) + p.amount;
  const summary = Object.keys(totals).length ? `<p class="gm-strike__sum">${L("GM.Series.total")}: ${Object.entries(totals).map(([k, v]) => `${escape(k)} <strong>${v}</strong>`).join(" · ")} <small>(${L("GM.Series.perBlow")})</small></p>` : "";
  const anyHit = collect.some(c => c.hits.length || !c.results.length);
  const buttons = (pending.length ? `<button type="button" data-gm-action="applySeries"><i class="fa-solid fa-heart-crack"></i> ${L("GM.Apply.damage")}</button>` : "")
    + (anyHit ? effectButtons(sys.efeitos) : "") + [...new Set(collect.map(c => c.reactions ?? "").filter(Boolean))].join("");
  const head = `<p class="gm-facts">${F(countRoll ? "GM.Series.rolled" : "GM.Series.fixed", { n, formula: escape(formula) })}${sys.alcance ? ` · ${L("GM.Weapon.alcance")}: ${escape(sys.alcance)}` : ""} · ${L("GM.Weapon.critico")}: ${F("GM.Weapon.criticoShort", { n: sys.critico })}</p>`;
  const gained = collect.some(c => c.gained);
  const last = collect.at(-1);
  const message = await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    rolls,
    content: `<div class="gm-card gm-card--roll gm-card--series"><header><img src="${escape(item.img)}" alt=""><div><small>${L("GM.Series.title")}</small><h3>${escape(item.name)}</h3></div></header>
      ${head}${blocks.join("")}${summary}${gained ? `<p class="gm-gain">${L("GM.Roll.manaAuto")}</p>` : ""}${buttons ? `<div class="gm-card__buttons">${buttons}</div>` : ""}</div>`,
    flags: { [SYSTEM_ID]: { ...(last?.flags ?? {}), kind: "attack", series: true, pending, crit: collect.find(c => c.crit.crit)?.crit.crit ?? null, hitUuids: [...new Set(collect.flatMap(c => c.hits.map(r => r.uuid)))] } }
  });
  const second = opts.second ? actor?.items.get(opts.second) : null;
  if (second) await rollAttack(second, { targets: aimed, free: true, kind: "padrao", pair: item.id, label: L("GM.Action.secondWeapon") });
  return message;
}

/** "Aplicar dano" of a series: each blow on whoever it hit (blows without a target go to the chosen receivers). */
async function applySeries(message) {
  const data = message.flags[SYSTEM_ID];
  const source = data.actorUuid ? fromUuidSync(data.actorUuid) : null;
  const loose = receivers();
  for (const p of data.pending ?? []) {
    const list = p.uuid ? [fromUuidSync(p.uuid)].filter(Boolean).map(a => ({ actor: a, token: tokenOfActor(a) })) : loose.map(t => ({ actor: actorOfToken(t), token: t }));
    for (const { actor, token } of list) {
      if (!actor) continue;
      const r = await applyDamage(actor, p.amount, { ...(p.ctx ?? {}), attacker: source, bonus: p.bonus ?? 0, token });
      if (!r?.relayed) ui.notifications.info(F("GM.Apply.damaged", { name: token?.name ?? actor.name, n: r?.damage ?? 0, b: r?.fromBarrier ?? 0 }));
    }
  }
  if (message.canUserModify(game.user, "update")) await message.update({ [`flags.${SYSTEM_ID}.used`]: [...(data.used ?? []), "applySeries"] });
}

/** What a spell's roll does to its target, from its label. */
const applyKind = rotulo => (/cura|restaura/i.test(rotulo) ? "heal" : (/barreira|durabilidade/i.test(rotulo) ? "barrier" : (/dano/i.test(rotulo) ? "damage" : null)));

/** The cost of a spell for this caster (Selo adds 2 per stack). */
export const spellCost = item => (item.system.custo ?? 0) + (item.actor?.system.efeitos?.custoMagia ?? 0);

/** What a failed Disciplina test costs: the accident by how much it missed (1-1-1 is always Tormento). */
export function accidentOf(missBy, crit) {
  if (crit === "fumble") return ACCIDENTS.at(-1).key;
  return ACCIDENTS.find(a => missBy <= a.upTo).key;
}

/** The stone of each arcano (Pedras dos Arcanos, the Materiais compendium). */
export const ARCANO_STONES = {
  lua: "Opala da Lua", ceu: "Safira do Céu", sol: "Rubi do Fogo", terra: "Esmeralda da Terra", agua: "Água-Marinha", estrela: "Diamante Quasar",
  ruina: "Ônix Abissal", cura: "Jade Vital", protecao: "Ametista Guardiã", proibida: "Obsidiana Fúnebre"
};
const stoneKey = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");
/** The stone of a spell's arcano in the caster's inventory, if any. */
export const stoneFor = (actor, item) => {
  const name = ARCANO_STONES[item?.system?.arcano];
  return name ? (actor?.items.find(i => (i.type === "objeto") && (stoneKey(i.name) === stoneKey(name)) && ((i.system.quantidade ?? 1) > 0)) ?? null) : null;
};
/**
 * Pedras dos Arcanos (user's request, 2026-12-15): casting with the stone of the spell's arcano in the inventory asks
 * whether to spend it. Spent: the casting is a sure success (no accident, no critical), its damage and healing dice
 * fall on their highest faces, its stacks from dice are the most they can be, and its effects land with no test.
 */
async function askStone(actor, item) {
  const stone = stoneFor(actor, item);
  if (!stone) return false;
  const yes = await foundry.applications.api.DialogV2.confirm({
    classes: ["guerreirosmagicos", "gm-dialog"], window: { title: item.name, icon: "fa-solid fa-gem" },
    content: `<p>${F("GM.Stone.ask", { stone: escape(stone.name), spell: escape(item.name) })}</p>`,
    yes: { label: L("GM.Stone.yes") }, no: { label: L("GM.Stone.no") }, rejectClose: false
  }).catch(() => false);
  if (!yes) return false;
  if ((stone.system.quantidade ?? 1) > 1) await stone.update({ "system.quantidade": stone.system.quantidade - 1 });
  else await stone.delete();
  return stone.name;
}

/**
 * A spell: its words, the Disciplina test against its difficulty (a success gives 1 Mana, a failure a magical
 * accident), its cost (paid in Mana or in Energia Vital) and a button per roll it makes.
 */
export async function castMagic(item, { forced = false, scroll = false } = {}) {
  const actor = item.actor;
  const sys = item.system;
  if (actor && !scroll && (actor.system.mana.value < 0)) return ui.notifications.warn(L("GM.Magic.negativeMana"));
  const damaging = (sys.rolagens ?? []).some(r => applyKind(r.rotulo) === "damage");
  const auto = SPELL_RUN[spellKey(item)] ?? null;
  if (actor && !forced && auto?.canCast && !(await auto.canCast(actor, item))) return null;
  if (actor && !forced && !(await beginAction(actor, "spell", { damaging, verbal: !!sys.frase, item }))) return null;
  if (actor && forced) {
    const used = new Set(actor.getFlag(SYSTEM_ID, "magiasUsadas") ?? []);
    if (!used.has(item.id)) await write(actor, { [`flags.${SYSTEM_ID}.magiasUsadas`]: [...used, item.id] });
  }
  // What the heritages change in this casting (the threads of the Folkas…)
  const blank = { cost: spellCost(item), dificuldade: sys.dificuldade, notes: [], fio: null, bonus: 0, dmgBonus: 0, ignoreBarrier: false };
  const mods = actor ? await filter("castMods", blank, actor, item) : blank;
  const cost = scroll ? 0 : Math.max(0, mods.cost);
  const dificuldade = scroll ? 0 : Math.max(0, mods.dificuldade);
  const stone = (actor && !scroll) ? await askStone(actor, item) : false;
  if (stone) mods.notes.push(F("GM.Stone.used", { stone: escape(stone) }));
  const arcano = CONFIG.GM.ARCANOS[sys.arcano]?.label ?? "";

  // The Disciplina test
  let test = "";
  let roll = null;
  let accident = null;
  let gained = false;
  let castCrit = null;
  if (dificuldade > 0) {
    const dice = testDice();
    roll = await applyLuck(actor, await new Roll(`${dice}d6 + @valor${manaTerm(actor)}${mods.bonus ? ` + ${mods.bonus}` : ""}`, { valor: attributeValue(actor, "disciplina") }).evaluate());
    const crit = stone ? { crit: null, faces: critOf(roll, dice).faces } : critOf(roll, dice);
    castCrit = crit.crit;
    const success = !!stone || isCritHit(crit.crit) || ((crit.crit !== "fumble") && (roll.total >= dificuldade));
    if (success && actor?.isOwner) gained = await gainMana(actor);
    if (!success) accident = accidentOf(dificuldade - roll.total, crit.crit);
    if (accident && actor) {
      const softened = await filter("accident", accident, actor, item);
      if (softened !== accident) mods.notes.push(F("GM.Ability.accidentSoftened", { from: L(`GM.Accident.${accident}`).replace(/:$/, ""), to: softened ? L(`GM.Accident.${softened}`).replace(/:$/, "") : L("GM.Ability.noAccident") }));
      accident = softened;
    }
    const faces = crit.faces.map(f => `<span class="gm-die ${(crit.crit && f === crit.face) ? "is-match" : ""}">${f}</span>`).join("");
    test = `<div class="gm-cast-test ${success ? "is-ok" : "is-fail"}">
      <div class="gm-roll-line"><span class="gm-dice">${faces}</span><span class="gm-formula">${L("GM.Attr.disciplina")} · ${escape(roll.formula)} vs ${dificuldade}</span><strong class="gm-total">${roll.total}</strong></div>
      ${crit.crit ? `<div class="gm-crit gm-crit--${crit.crit}">${L(`GM.Crit.${crit.crit}`)}</div>` : ""}
      <p class="gm-reach"><strong>${L(success ? "GM.Magic.success" : "GM.Magic.failure")}</strong>${gained ? ` · ${L("GM.Roll.manaAuto")}` : ""}</p>
      ${accident ? `<div class="gm-accident"><strong>${L(`GM.Accident.${accident}`)}</strong> ${F(`GM.Accident.${accident}Text`, { n: cost * 2 })}</div>` : ""}
    </div>`;
  }

  const facts = [
    [L("GM.Magic.custo"), cost || ""], [L("GM.Magic.arcano"), arcano],
    [L("GM.Magic.conjuracao"), [sys.conjuracao, sys.reacao ? L("GM.Magic.reacaoShort") : ""].filter(Boolean).join(" · ")],
    [L("GM.Magic.alcance"), sys.alcance], [L("GM.Magic.dificuldadeShort"), dificuldade || L("GM.Magic.noTest")]
  ];
  // A spell of Novato or Aprendiz still comes out when the test fails; from Experiente on it does not
  const lost = !!accident && !/novato|aprendiz/i.test(sys.nivel ?? "");
  const info = { accident: lost ? accident : null, cost, fio: mods.fio, arcano: sys.arcano, crit: castCrit, roll };
  const extraButtons = actor ? (await filter("castButtons", "", actor, item, info)) + (roll ? await filter("rollButtons", "", actor, "magic") : "") : "";
  const rolls = (auto && actor) ? (lost ? "" : `<button type="button" data-gm-action="spellResolve"><i class="fa-solid fa-wand-magic-sparkles"></i> ${L("GM.Spell.resolve")}</button>`)
    : (sys.rolagens ?? []).map((r, i) => `<button type="button" data-gm-action="spellRoll" data-index="${i}"><i class="fa-solid fa-wand-sparkles"></i> ${escape(r.rotulo)}</button>`).join("")
      + (lost ? "" : effectButtons(sys.efeitos));
  const pay = cost ? `<button type="button" data-gm-action="payMana"><i class="fa-solid fa-droplet"></i> ${F("GM.Magic.payMana", { n: cost })}</button>`
    + `<button type="button" data-gm-action="payEnergy"><i class="fa-solid fa-heart"></i> ${F("GM.Magic.payEnergy", { n: cost })}</button>` : "";
  const accidentButton = ["dreno", "queima"].includes(accident) ? `<button type="button" data-gm-action="accident"><i class="fa-solid fa-skull"></i> ${F(`GM.Accident.${accident}Apply`, { n: cost * 2 })}</button>` : "";
  const content = `<div class="gm-card gm-card--magic">
    <header><img src="${escape(item.img)}" alt=""><div><small>${L("TYPES.Item.magia")}${sys.ranque ? ` · ${L("GM.Magic.ranque")} ${escape(sys.ranque)}` : ""}</small><h3>${escape(item.name)}</h3></div></header>
    ${sys.frase ? `<p class="gm-frase">“${escape(sys.frase)}”</p>` : ""}
    ${test}
    ${spellBlocks(facts, sys.efeito)}
    ${mods.notes.length ? `<ul class="gm-auto">${mods.notes.map(n => `<li>${n}</li>`).join("")}</ul>` : ""}
    ${sys.descricao ? `<p>${escape(sys.descricao).replace(/\n/g, "<br>")}</p>` : ""}
    ${accidentButton ? `<div class="gm-card__buttons">${accidentButton}</div>` : ""}
    ${pay ? `<div class="gm-card__buttons gm-card__buttons--pay">${pay}</div>` : ""}
    ${rolls ? `<div class="gm-card__buttons">${rolls}</div>` : ""}
    ${extraButtons ? `<div class="gm-card__buttons gm-card__buttons--ability">${extraButtons}</div>` : ""}
  </div>`;
  const message = await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }), content, rolls: roll ? [roll] : [],
    flags: { [SYSTEM_ID]: { kind: "magic", actorUuid: actor?.uuid, itemId: item.id, accident, castTotal: roll?.total ?? null, cost, gem: !!stone, crit: castCrit, fio: mods.fio, arcano: sys.arcano, dificuldade, amp: 0, dmgBonus: mods.dmgBonus, ignoreBarrier: mods.ignoreBarrier, ignored: [] } }
  });
  if (actor) await fire("cast", actor, item, message, info);
  // Perdido and Tormento put the caster in a trance: the effect Perdido, 2d6 rounds (user's request, 2026-12-15)
  if (actor && ["perdido", "tormento"].includes(accident)) {
    const trance = await new Roll("2d6").evaluate();
    await applyEffect(actor, "perdido", trance.total, { source: actor, quiet: true });
    await report([F("GM.Accident.lostApplied", { name: escape(actor.name), n: Math.min(CONFIG.GM.MAX_STACKS ?? 10, trance.total) })], item.name);
  }
  // An automated spell resolves itself at once (the button stays for when it still waits on targets)
  if (mods.load && actor && !lost) {
    // Munição Mágica: the spell waits in the weapon for the next shot
    const weapon = actor.items.get(mods.load);
    if (weapon) {
      await weapon.setFlag(SYSTEM_ID, "municao", { nome: item.name, nivel: sys.nivel ?? "", total: roll?.total ?? (10 + attributeValue(actor, "disciplina")), efeitos: (sys.efeitos ?? []).filter(e => EFFECTS[e.id]).map(e => ({ id: e.id, n: isCritHit(castCrit) ? e.n * 2 : e.n, resist: e.resist })) });
      ui.notifications.info(F("GM.Arms.loaded", { spell: item.name, weapon: weapon.name }));
    }
    return message;
  }
  if (auto && actor && !lost) await auto.resolve(item, message);
  return message;
}

/** A Mana technique (Mana Blade…) read as the spell it casts; any other item as it is. */
export const asSpellItem = item => (((item?.type === "tecnica") && item.getFlag?.(SYSTEM_ID, "magia") && item.asSpell) ? item.asSpell() : item);

/** A spell's key from its name ("Luz Resplandecente" → "luz resplandecente"). */
export const spellKey = item => String(item?.name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Benção and the Fio Carmesim: one more die of a formula ("1d8 + Força" → "2d8 + Força"). */
export const moreDice = (formula, n = 1) => (n ? String(formula).replace(/(\d*)d(\d+)/i, (m, k, f) => `${Math.max(1, (Number(k) || 1) + n)}d${f}`) : String(formula));

/**
 * One of a spell's rolls (damage, healing, durability…), with the caster's attributes; damage doubles on a critical.
 * `cast` is the casting card's data: the thread spent on it, the amplification of a Vathal, half (Fio Sépia).
 */
export function rollSpell(item, index, crit = null, cast = {}) {
  const r = item.system.rolagens?.[index];
  if (!r) return null;
  const actor = item.actor;
  let kind = applyKind(r.rotulo);
  if ((cast.fio === "iris") && ((kind === "damage") || (kind === "heal"))) kind = (kind === "damage") ? "heal" : "damage";
  let base = r.formula;
  if ((cast.fio === "carmesim") && ((kind === "damage") || (kind === "heal"))) base = moreDice(base);
  let formula = resolveFormula(actor, base) + ((kind && cast.amp) ? ` + ${cast.amp}` : "") + (((kind === "damage") && cast.dmgBonus) ? ` + ${cast.dmgBonus}` : "");
  const doubled = (kind === "damage") && isCritHit(crit) && !cast.gem;
  if (doubled) formula = `(${formula}) * 2`;
  if (cast.half) formula = `floor((${formula}) / 2)`;
  const tags = [doubled && L("GM.Roll.doubled"), ((kind === "damage") && cast.dmgBonus) && `+${cast.dmgBonus}`, ((kind === "damage") && cast.ignoreBarrier) && L("GM.Maneuver.pastBarrier"), cast.amp && F("GM.Ability.amplified", { n: cast.amp }), cast.half && L("GM.Ability.half"),
    cast.fio && (["iris", "carmesim"].includes(cast.fio)) && L(`GM.Ability.fio.${cast.fio}`)].filter(Boolean);
  return rollApplied(actor, formula, `${escape(item.name)} — ${escape(r.rotulo)}${r.unidade ? ` (${escape(r.unidade)})` : ""}${tags.length ? ` (${tags.join(", ")})` : ""}`, kind, {
    ctx: { type: item.system.elemento || "magico", source: "spell", spellLevel: item.system.nivel || "", area: isArea(item), reach: reachOf(item), arcano: item.system.arcano, fio: cast.fio ?? null, ignoreBarrier: !!cast.ignoreBarrier, crit: doubled, castTotal: cast.castTotal ?? null },
    ignored: cast.ignored ?? [], maximize: !!cast.gem && ["damage", "heal", "barrier"].includes(kind)
  });
}

/** The whole text of a spell for a tooltip (HTML): name, phrase, numbers and description. */
export function spellTip(item) {
  const s = item.system ?? {};
  const esc = v => foundry.utils.escapeHTML(String(v ?? ""));
  const L = k => game.i18n.localize(k);
  const facts = [
    s.ranque && `${L("GM.TokenActions.rank")} ${s.ranque}`, `${s.custo ?? 0} Mana`, s.conjuracao, s.alcance && `${L("GM.Magic.alcance")} ${s.alcance}`,
    s.dificuldade ? `${L("GM.TokenActions.difficulty")} ${s.dificuldade}` : null, s.reacao ? L("GM.Magic.reacao") : null
  ].filter(Boolean).map(esc).join(" · ");
  const raw = String(s.descricao ?? "");
  const body = /<[a-z][^>]*>/i.test(raw) ? raw : esc(raw).replace(/\n/g, "<br>");
  return `<strong>${esc(item.name)}</strong>${s.frase ? ` <em>“${esc(s.frase)}”</em>` : ""}<br><small>${facts}</small>${s.efeito ? `<br><strong>${esc(s.efeito)}</strong>` : ""}${body ? `<hr>${body}` : ""}`;
}

/** A Mana maneuver: pays its cost in Mana (it never gives Mana back), tells the table and offers its effects. */
/** A maneuver's key from its name ("Golpe Poderoso" → "golpe poderoso"). */
export const maneuverKey = item => String(item?.name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

export async function useManeuver(item, ctx = {}) {
  const actor = item.actor;
  let cost = item.system.custo ?? 0;
  const def = MANEUVER_RUN[maneuverKey(item)];
  const before = actor?.system.mana.value ?? null;
  if (actor) {
    if (def?.check && !(await def.check(actor, Object.assign(ctx, { item })))) return null;
    cost = Math.max(0, await filter("maneuverCost", cost, actor, item, ctx));
    if (!def?.reaction && !(await beginAction(actor, "maneuver", { damaging: false, item }))) return null;
    if (!(await spendMana(actor, cost))) {
      ui.notifications.warn(F("GM.Magic.noMana", { n: actor.system.mana.value }));
      return null;
    }
  }
  const effects = effectButtons(item.system.efeitos);
  // The card in the shape of the attack and test cards (user's request, 2026-12-10): the Mana line with what was paid
  // as the big number, a band saying how it works, the numbers in blocks, what it does and the rules text
  const { maneuverInfo } = await import("./maneuvers.mjs");
  const info = maneuverInfo(item);
  const after = actor?.system.mana.value ?? null;
  const group = item.system.grupo ? (CONFIG.GM.MANEUVER_GROUPS[item.system.grupo] ?? "") : "";
  const manaLine = `<div class="gm-roll-line gm-mana-line"><span class="gm-mana-drop"><i class="fa-solid fa-droplet"></i></span>
    <span class="gm-formula">${(before !== null) ? F("GM.Maneuver.manaFlow", { from: before, to: after }) : L("GM.Maneuver.manaFree")}</span>
    <strong class="gm-total">${cost ? `−${cost}` : "0"}</strong></div>`;
  const facts = [
    [L("GM.Magic.custo"), `${cost} ${L("GM.Pool.manaShort")}`], [L("GM.Maneuver.grupo"), group],
    [L("GM.Maneuver.uso"), L(`GM.Maneuver.kind.${info.kind}`)], [L("GM.Maneuver.acumulavel"), item.system.acumulavel || (info.stacks ? L("GM.Maneuver.yes") : "")]
  ];
  const content = `<div class="gm-card gm-card--maneuver">
    <header><img src="${escape(item.img)}" alt=""><div><small>${L("TYPES.Item.manobra")}${group ? ` · ${escape(group)}` : ""}</small><h3>${escape(item.name)}</h3></div></header>
    ${manaLine}
    <div class="gm-crit gm-crit--maneuver gm-crit--${info.kind}">${L(`GM.Maneuver.band.${info.kind}`)}</div>
    ${spellBlocks(facts, info.short)}
    ${item.system.descricao ? `<p class="gm-maneuver-text">${escape(item.system.descricao).replace(/\n/g, "<br>")}</p>` : ""}
    ${effects ? `<div class="gm-card__buttons">${effects}</div>` : ""}
  </div>`;
  const message = await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content, flags: { [SYSTEM_ID]: { kind: "maneuver", actorUuid: actor?.uuid, itemId: item.id } } });
  if (actor && def?.run) await def.run(actor, item, ctx);
  return message;
}

/** The tokens a card applies to: the user's targets, or else the controlled tokens. */
export function receivers() {
  const targets = [...game.user.targets].map(t => t.document);
  const tokens = targets.length ? targets : (canvas?.tokens?.controlled ?? []).map(t => t.document);
  return tokens.filter(t => actorOfToken(t)?.type === "character");
}

/** The dice a target adds to a blow or takes from it; the ones there for its Type or Heritage count half with Instinto de Perigo. */
async function withExtraDice(amount, extra, faces = 6) {
  const sum = async n => (await new Roll(`${n}d${faces}`).evaluate()).total;
  const n = extra.dice ?? 0;
  if (n < 0) return Math.max(0, amount - await sum(-n));
  const typed = Math.min(extra.typedDice ?? 0, n);
  if (typed) amount += Math.floor((await sum(typed)) / 2);
  return (n > typed) ? amount + await sum(n - typed) : amount;
}

/** Apply a damage / healing / barrier card to the receivers, with what each one adds or resists. */
async function applyCard(message, action) {
  const data = message.flags[SYSTEM_ID];
  const total = message.rolls[0]?.total ?? 0;
  const source = data.actorUuid ? fromUuidSync(data.actorUuid) : null;
  const ctx = { ...(data.ctx ?? {}), attacker: source, healer: source };
  const list = receivers();
  if (!list.length) return ui.notifications.warn(L("GM.Apply.none"));
  for (let token of list) {
    let target = actorOfToken(token);
    if ((data.ignored ?? []).includes(target.uuid)) continue;
    if (data.onlyUuids && !data.onlyUuids.includes(target.uuid)) continue;
    const interposer = (action === "applyDamage") ? data.interpose?.[flagKey(target.uuid)] : null;
    const extraOf = data.perTarget?.[flagKey(target.uuid)];
    if (interposer && fromUuidSync(interposer)) {
      target = fromUuidSync(interposer);
      token = tokenOfActor(target) ?? token;
    }
    const soul = !!token.getFlag(SYSTEM_ID, "soulOf");
    if ((action === "applyDamage") && source && (ctx.source === "spell")) {
      const block = targetBlock(source, target, { reach: ctx.reach, area: ctx.area });
      if (block) {
        ui.notifications.warn(F("GM.Auto.untargetableName", { name: token.name, effect: EFFECTS[block]?.name ?? block }));
        continue;
      }
    }
    if ((action === "applyDamage") && (ctx.source === "spell") && Number.isFinite(ctx.castTotal) && !ctx.crit && (target !== source)) {
      const defesa = target.system.derivados?.defesa ?? 10;
      if (ctx.castTotal < defesa) {
        ui.notifications.info(F("GM.Apply.spellMissed", { name: token.name, total: ctx.castTotal, defesa }));
        continue;
      }
    }
    if (action === "applyDamage") {
      const extra = extraOf ?? {};
      let amount = total;
      amount = await withExtraDice(amount, extra, ctx.faces);
      if (extra.mult && (extra.mult !== 1)) amount = Math.floor(amount * extra.mult);
      const r = await applyDamage(target, amount, { ...ctx, bonus: extra.bonus ?? 0, token });
      if (!r.relayed) ui.notifications.info(F("GM.Apply.damaged", { name: token.name, n: r.damage, b: r.fromBarrier }));
    } else if (action === "applyHeal") await applyHealing(target, total, { ...ctx, soul, token });
    else await applyBarrier(target, total, { ...ctx, token });
  }
}

/** Apply one effect line of a weapon, spell or maneuver to the receivers (or to the user, for a line "Si"). */
async function applyEffectLine(message, index, half = false) {
  const data = message.flags[SYSTEM_ID];
  const actor = fromUuidSync(data.actorUuid);
  const item = asSpellItem(actor?.items.get(data.itemId));
  const line = item?.system.efeitos?.[index];
  if (!line) return;
  const crit = isCritHit(data.crit);
  let n = crit ? line.n * 2 : line.n;
  if (half) n = Math.max(1, Math.floor(n / 2));
  const sourceToken = tokenOfActor(actor);
  const tokens = line.self ? [sourceToken].filter(Boolean) : receivers();
  const targets = tokens.length ? tokens.map(t => ({ token: t, actor: actorOfToken(t) })) : (line.self ? [{ token: null, actor }] : []);
  if (!targets.length) return ui.notifications.warn(L("GM.Apply.none"));
  const hitOnly = (data.kind === "attack") && data.hitUuids?.length;
  for (const { token, actor: target } of targets) {
    if (hitOnly && !line.self && !data.hitUuids.includes(target.uuid)) continue;
    if (!line.self && (data.ignored ?? []).includes(target.uuid)) continue;
    await applyEffect(target, line.id, n, {
      source: actor, sourceToken, token,
      resist: (crit || line.self) ? null : (line.resist || null), dc: effectDC(actor, line, data.total ?? data.castTotal ?? null),
      spellLevel: (item.type === "magia") ? item.system.nivel : "",
      arcano: (item.type === "magia") ? item.system.arcano : "", fio: data.fio ?? null, half: !!half,
      via: (item.type === "magia") ? "spell" : ((item.type === "arma") ? "weapon" : "maneuver")
    });
  }
}

/** The buttons of the cards. */
export function registerChatButtons() {
  // The messages of the system wear the sheet's sky and crystal (styles/chat.css)
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const ours = message.flags?.[SYSTEM_ID] || /gm-card|gm-flavor/.test(`${message.content}${message.flavor}`);
    if (!ours) return;
    html.classList.add("gm-message");
    const kind = message.flags?.[SYSTEM_ID]?.kind;
    if (kind) html.dataset.gmKind = kind;
    const crit = message.flags?.[SYSTEM_ID]?.crit;
    if (crit) html.dataset.gmCrit = crit;
  });

  Hooks.on("renderChatMessageHTML", (message, html) => {
    const data = message.flags?.[SYSTEM_ID];
    if (!data) return;
    const actor = data.actorUuid ? fromUuidSync(data.actorUuid) : null;
    const master = data.masterUuid ? fromUuidSync(data.masterUuid) : null;
    for (const button of html.querySelectorAll("[data-gm-action]")) {
      const action = button.dataset.gmAction;
      const applies = ["applyDamage", "applyHeal", "applyBarrier"].includes(action);
      const allowed = CHAT_ACTIONS[action] ? CHAT_ACTIONS[action].allowed(message, actor, button) : (applies || actor?.isOwner || ((action === "slaveOrder") && (game.user.isGM || master?.isOwner)));
      if (!allowed) {
        button.disabled = true;
        continue;
      }
      if (data.used?.includes(action)) button.disabled = true;
      button.addEventListener("click", async ev => {
        ev.preventDefault();
        const item = data.itemId ? asSpellItem(actor?.items.get(data.itemId)) : null;
        const sys = actor?.system;
        if (applies) return applyCard(message, action);
        if (action === "applySeries") return applySeries(message);
        if (action === "applyEffect") return applyEffectLine(message, Number(button.dataset.index), button.dataset.half === "1");
        if (CHAT_ACTIONS[action]) return CHAT_ACTIONS[action].run(message, button, actor);
        if (action === "gainMana") {
          if (await gainMana(actor)) ui.notifications.info(F("GM.Roll.manaGained", { name: actor.name, value: actor.system.mana.value }));
          else ui.notifications.warn(L("GM.Roll.manaFull"));
        }
        else if (action === "damage" && item) await rollDamage(item, data.crit, data);
        else if (action === "spellRoll" && item) await rollSpell(item, Number(button.dataset.index), data.crit, { fio: data.fio, amp: data.amp, castTotal: data.castTotal, half: button.dataset.half === "1", dmgBonus: data.dmgBonus, ignoreBarrier: data.ignoreBarrier, ignored: data.ignored, gem: data.gem });
        else if (action === "accident") {
          const n = (data.cost ?? 0) * 2;
          if (data.accident === "dreno") await actor.update({ "system.mana.value": sys.mana.value - n });
          else if (data.accident === "queima") await actor.update({ "system.energia.value": sys.energia.value - n });
        }
        else if ((action === "payMana" || action === "payEnergy") && item) {
          const cost = data.cost ?? spellCost(item);
          if (action === "payMana") {
            if (!(await spendMana(actor, cost))) return ui.notifications.warn(F("GM.Magic.noMana", { n: sys.mana.value }));
          } else await actor.update({ "system.energia.value": sys.energia.value - cost });
        }
        // Escravo: the master picks the spell; the slave obeys (casts it) or resists (pays the cost, loses the action)
        else if (action === "slaveOrder") {
          const spell = actor?.items.get(button.dataset.itemId);
          if (!spell) return;
          await ChatMessage.create({
            content: `<div class="gm-card gm-card--auto"><header><div><small>${EFFECTS.escravo.name}</small><h3>${F("GM.Auto.slaveCommand", { name: escape(actor.name), spell: escape(spell.name) })}</h3></div></header>
              <div class="gm-card__buttons"><button type="button" data-gm-action="slaveObey"><i class="fa-solid fa-hand-sparkles"></i> ${L("GM.Auto.slaveObey")}</button><button type="button" data-gm-action="slaveResist"><i class="fa-solid fa-hand-fist"></i> ${L("GM.Auto.slaveResist")}</button></div></div>`,
            flags: { [SYSTEM_ID]: { kind: "slave", actorUuid: actor.uuid, itemId: spell.id } }
          });
          if (message.canUserModify(game.user, "update")) await message.update({ [`flags.${SYSTEM_ID}.used`]: ["slaveOrder", "slaveResist"] });
        }
        else if (action === "slaveObey" && item) {
          await castMagic(item, { forced: true });
          await setStacks(actor, "escravo", 0);
        }
        else if (action === "slaveResist") {
          const cost = item ? spellCost(item) : 0;
          if (cost) await actor.update({ "system.mana.value": sys.mana.value - cost });
          await setStacks(actor, "escravo", 0);
          await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="gm-card gm-card--auto"><p>${F("GM.Auto.slaveResisted", { name: escape(actor.name), n: cost })}</p></div>` });
        }
        // A button that spends or gains is used once per card
        if (["gainMana", "payMana", "payEnergy", "accident", "slaveObey", "slaveResist"].includes(action)) {
          const used = [...(data.used ?? []), action, ...(action.startsWith("pay") ? ["payMana", "payEnergy"] : []), ...(action.startsWith("slave") ? ["slaveObey", "slaveResist", "slaveOrder"] : [])];
          if (message.canUserModify(game.user, "update")) await message.update({ [`flags.${SYSTEM_ID}.used`]: used });
          else button.disabled = true;
        }
      });
    }
  });
}
