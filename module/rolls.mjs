import { ACCIDENTS, DIFFICULTIES, FORMULA_NAMES, SYSTEM_ID, TEST_DICE } from "./config.mjs";
import { effectStacks } from "./data.mjs";
import { applyBarrier, applyDamage, applyHealing, canGainMana, gainMana } from "./effects.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));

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
  return out.replace(/(\(-?\d+\))\s*\/\s*(\d+)/g, "floor($1/$2)");
}

/** The +1 per 5 Mana every roll gets, as a formula term. */
const manaTerm = actor => (actor?.system.manaBonus ? ` + ${actor.system.manaBonus}` : "");

/** Trevo raises the lowest die, Azarado lowers the highest one (one per stack). */
async function applyLuck(actor, roll) {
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
  if (!needed || (faces.length < needed)) return { crit: null, faces };
  const counts = new Map();
  for (const f of faces) counts.set(f, (counts.get(f) ?? 0) + 1);
  const hits = [...counts.entries()].filter(([, n]) => n >= needed).map(([f]) => f);
  if (!hits.length) return { crit: null, faces };
  return { crit: "hit", face: Math.max(...hits), faces };
}
const isCritHit = crit => (crit === "hit") || (crit === "supreme");

/** The highest difficulty the total reaches. */
export function difficultyReached(total) {
  return DIFFICULTIES.filter(d => total >= d.value).at(-1) ?? null;
}

/** The card of a roll: what was rolled, the dice, the total, the critical and what it beats. */
function cardHTML({ title, subtitle, roll, crit, buttons = "", extra = "", reach = true }) {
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
export async function rollTest(actor, key, label) {
  const dice = testDice();
  const roll = await applyLuck(actor, await new Roll(`${dice}d6 + @valor${manaTerm(actor)}`, { valor: attributeValue(actor, key) }).evaluate());
  const crit = critOf(roll, dice);
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    rolls: [roll],
    content: cardHTML({ title: F("GM.Roll.flavor", { label }), subtitle: L("GM.Roll.test"), roll, crit, buttons: canGainMana(actor) ? manaButton() : "" }),
    flags: { [SYSTEM_ID]: { kind: "test", actorUuid: actor.uuid, crit: crit.crit } }
  });
}

/**
 * A weapon's attack: its hit formula (+ acerto from effects, +1 per 5 Mana), with its own rule for the critical,
 * against the Defesa of the targets. A hit gives 1 Mana.
 */
export async function rollAttack(item) {
  const actor = item.actor;
  const sys = item.system;
  const acerto = actor?.system.acerto ? ` + ${actor.system.acerto}` : "";
  const formula = resolveFormula(actor, sys.acerto || `${testDice()}d6 + Precisão`) + acerto + manaTerm(actor);
  let roll;
  try {
    roll = await applyLuck(actor, await new Roll(formula).evaluate());
  } catch(err) {
    ui.notifications.error(F("GM.Roll.badFormula", { formula: sys.acerto }));
    return null;
  }
  const crit = critOf(roll, sys.critico);
  const targets = [...game.user.targets].map(t => t.actor).filter(Boolean);
  const results = targets.map(t => {
    const defesa = t.system.derivados?.defesa ?? 10;
    const hit = isCritHit(crit.crit) || ((crit.crit !== "fumble") && (roll.total >= defesa));
    return { name: t.name, defesa, hit };
  });
  const hitAny = results.some(r => r.hit);
  let gained = false;
  if (hitAny && actor?.isOwner) gained = await gainMana(actor);
  const facts = [sys.dano && `${L("GM.Weapon.dano")}: ${escape(sys.dano)}`, sys.alcance && `${L("GM.Weapon.alcance")}: ${escape(sys.alcance)}`,
    `${L("GM.Weapon.critico")}: ${F("GM.Weapon.criticoShort", { n: sys.critico })}`].filter(Boolean).join(" · ");
  const targetLines = results.length ? `<ul class="gm-targets">${results.map(r => `<li class="${r.hit ? "is-hit" : "is-miss"}">${escape(r.name)} <small>(${L("GM.Derived.defesa")} ${r.defesa})</small>: <strong>${L(r.hit ? "GM.Roll.hit" : "GM.Roll.miss")}</strong></li>`).join("")}</ul>` : "";
  const buttons = (sys.dano ? `<button type="button" data-gm-action="damage"><i class="fa-solid fa-burst"></i> ${L(isCritHit(crit.crit) ? "GM.Roll.damageCrit" : "GM.Roll.damage")}</button>` : "")
    + ((!results.length && canGainMana(actor)) ? manaButton() : "");
  const extra = `<p class="gm-facts">${facts}</p>${targetLines}${gained ? `<p class="gm-gain">${L("GM.Roll.manaAuto")}</p>` : ""}`;
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    rolls: [roll],
    content: cardHTML({ title: item.name, subtitle: L("GM.Roll.attack"), roll, crit, buttons, extra, reach: !results.length }),
    flags: { [SYSTEM_ID]: { kind: "attack", actorUuid: actor?.uuid, itemId: item.id, crit: crit.crit } }
  });
}

/** A formula rolled to a card with the buttons that apply it to the targets (damage, healing or barrier). */
async function rollApplied(actor, formula, flavor, kind) {
  let roll;
  try {
    roll = await new Roll(formula).evaluate();
  } catch(err) {
    ui.notifications.error(F("GM.Roll.badFormula", { formula }));
    return null;
  }
  return roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: `<span class="gm-flavor">${flavor}</span>${kind ? `<div class="gm-card__buttons">${applyButtons(kind)}</div>` : ""}`,
    flags: { [SYSTEM_ID]: { kind: "applied", apply: kind, actorUuid: actor?.uuid } }
  });
}

/** Damage of a weapon (doubled, bonuses included, on a critical). */
export function rollDamage(item, crit) {
  const actor = item.actor;
  const base = resolveFormula(actor, item.system.dano) + manaTerm(actor);
  const doubled = isCritHit(crit);
  return rollApplied(actor, doubled ? `(${base}) * 2` : base, F(doubled ? "GM.Roll.damageOfCrit" : "GM.Roll.damageOf", { name: escape(item.name) }), "damage");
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

/**
 * A spell: its words, the Disciplina test against its difficulty (a success gives 1 Mana, a failure a magical
 * accident), its cost (paid in Mana or in Energia Vital) and a button per roll it makes.
 */
export async function castMagic(item) {
  const actor = item.actor;
  const sys = item.system;
  if (actor && (actor.system.mana.value < 0)) return ui.notifications.warn(L("GM.Magic.negativeMana"));
  const cost = spellCost(item);
  const arcano = CONFIG.GM.ARCANOS[sys.arcano]?.label ?? "";

  // The Disciplina test
  let test = "";
  let roll = null;
  let accident = null;
  let gained = false;
  let castCrit = null;
  if (sys.dificuldade > 0) {
    const dice = testDice();
    roll = await applyLuck(actor, await new Roll(`${dice}d6 + @valor${manaTerm(actor)}`, { valor: attributeValue(actor, "disciplina") }).evaluate());
    const crit = critOf(roll, dice);
    castCrit = crit.crit;
    const success = isCritHit(crit.crit) || ((crit.crit !== "fumble") && (roll.total >= sys.dificuldade));
    if (success && actor?.isOwner) gained = await gainMana(actor);
    if (!success) accident = accidentOf(sys.dificuldade - roll.total, crit.crit);
    const faces = crit.faces.map(f => `<span class="gm-die ${(crit.crit && f === crit.face) ? "is-match" : ""}">${f}</span>`).join("");
    test = `<div class="gm-cast-test ${success ? "is-ok" : "is-fail"}">
      <div class="gm-roll-line"><span class="gm-dice">${faces}</span><span class="gm-formula">${L("GM.Attr.disciplina")} · ${escape(roll.formula)} vs ${sys.dificuldade}</span><strong class="gm-total">${roll.total}</strong></div>
      ${crit.crit ? `<div class="gm-crit gm-crit--${crit.crit}">${L(`GM.Crit.${crit.crit}`)}</div>` : ""}
      <p class="gm-reach"><strong>${L(success ? "GM.Magic.success" : "GM.Magic.failure")}</strong>${gained ? ` · ${L("GM.Roll.manaAuto")}` : ""}</p>
      ${accident ? `<div class="gm-accident"><strong>${L(`GM.Accident.${accident}`)}</strong> ${F(`GM.Accident.${accident}Text`, { n: cost * 2 })}</div>` : ""}
    </div>`;
  }

  const facts = [
    [L("GM.Magic.custo"), cost], [L("GM.Magic.arcano"), arcano],
    [L("GM.Magic.conjuracao"), [sys.conjuracao, sys.reacao ? L("GM.Magic.reacaoShort") : ""].filter(Boolean).join(" · ")],
    [L("GM.Magic.alcance"), sys.alcance], [L("GM.Magic.dificuldade"), sys.dificuldade || L("GM.Magic.noTest")]
  ].filter(([, v]) => (v !== "") && (v !== null) && (v !== undefined)).map(([k, v]) => `<dt>${k}</dt><dd>${escape(v)}</dd>`).join("");
  const rolls = (sys.rolagens ?? []).map((r, i) => `<button type="button" data-gm-action="spellRoll" data-index="${i}"><i class="fa-solid fa-wand-sparkles"></i> ${escape(r.rotulo)}</button>`).join("");
  const pay = cost ? `<button type="button" data-gm-action="payMana"><i class="fa-solid fa-droplet"></i> ${F("GM.Magic.payMana", { n: cost })}</button>`
    + `<button type="button" data-gm-action="payEnergy"><i class="fa-solid fa-heart"></i> ${F("GM.Magic.payEnergy", { n: cost })}</button>` : "";
  const accidentButton = ["dreno", "queima"].includes(accident) ? `<button type="button" data-gm-action="accident"><i class="fa-solid fa-skull"></i> ${F(`GM.Accident.${accident}Apply`, { n: cost * 2 })}</button>` : "";
  const content = `<div class="gm-card gm-card--magic">
    <header><img src="${escape(item.img)}" alt=""><div><small>${L("TYPES.Item.magia")}${sys.ranque ? ` · ${L("GM.Magic.ranque")} ${escape(sys.ranque)}` : ""}</small><h3>${escape(item.name)}</h3></div></header>
    ${sys.frase ? `<p class="gm-frase">“${escape(sys.frase)}”</p>` : ""}
    ${test}
    ${facts ? `<dl>${facts}</dl>` : ""}
    ${sys.descricao ? `<p>${escape(sys.descricao).replace(/\n/g, "<br>")}</p>` : ""}
    ${accidentButton ? `<div class="gm-card__buttons">${accidentButton}</div>` : ""}
    ${pay ? `<div class="gm-card__buttons gm-card__buttons--pay">${pay}</div>` : ""}
    ${rolls ? `<div class="gm-card__buttons">${rolls}</div>` : ""}
  </div>`;
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }), content, rolls: roll ? [roll] : [],
    flags: { [SYSTEM_ID]: { kind: "magic", actorUuid: actor?.uuid, itemId: item.id, accident, cost, crit: castCrit } }
  });
}

/** One of a spell's rolls (damage, healing, durability…), with the caster's attributes; damage doubles on a critical. */
export function rollSpell(item, index, crit = null) {
  const r = item.system.rolagens?.[index];
  if (!r) return null;
  const actor = item.actor;
  const kind = applyKind(r.rotulo);
  let formula = resolveFormula(actor, r.formula) + (kind ? manaTerm(actor) : "");
  const doubled = (kind === "damage") && isCritHit(crit);
  if (doubled) formula = `(${formula}) * 2`;
  return rollApplied(actor, formula, `${escape(item.name)} — ${escape(r.rotulo)}${r.unidade ? ` (${escape(r.unidade)})` : ""}${doubled ? ` (${L("GM.Roll.doubled")})` : ""}`, kind);
}

/** A Mana maneuver: pays its cost in Mana (it never gives Mana back) and tells the table. */
export async function useManeuver(item) {
  const actor = item.actor;
  const cost = item.system.custo ?? 0;
  if (actor) {
    if (actor.system.mana.value < cost) return ui.notifications.warn(F("GM.Magic.noMana", { n: actor.system.mana.value }));
    if (cost) await actor.update({ "system.mana.value": actor.system.mana.value - cost });
  }
  const content = `<div class="gm-card gm-card--maneuver">
    <header><img src="${escape(item.img)}" alt=""><div><small>${L("TYPES.Item.manobra")}${item.system.grupo ? ` · ${escape(CONFIG.GM.MANEUVER_GROUPS[item.system.grupo] ?? "")}` : ""}</small><h3>${escape(item.name)}</h3></div></header>
    <dl><dt>${L("GM.Magic.custo")}</dt><dd>${cost} ${L("GM.Pool.manaShort")}</dd>${item.system.acumulavel ? `<dt>${L("GM.Maneuver.acumulavel")}</dt><dd>${escape(item.system.acumulavel)}</dd>` : ""}</dl>
    ${item.system.descricao ? `<p>${escape(item.system.descricao).replace(/\n/g, "<br>")}</p>` : ""}
  </div>`;
  return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content });
}

/** The tokens a card applies to: the user's targets, or else the controlled tokens. */
function receivers() {
  const targets = [...game.user.targets];
  const tokens = targets.length ? targets : (canvas?.tokens?.controlled ?? []);
  return tokens.map(t => t.actor).filter(a => a?.type === "character");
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
    for (const button of html.querySelectorAll("[data-gm-action]")) {
      const action = button.dataset.gmAction;
      const applies = action.startsWith("apply");
      if (!applies && !actor?.isOwner) {
        button.disabled = true;
        continue;
      }
      if (data.used?.includes(action)) button.disabled = true;
      button.addEventListener("click", async ev => {
        ev.preventDefault();
        const item = data.itemId ? actor?.items.get(data.itemId) : null;
        const sys = actor?.system;
        const total = message.rolls[0]?.total ?? 0;
        if (applies) {
          const list = receivers();
          if (!list.length) return ui.notifications.warn(L("GM.Apply.none"));
          for (const target of list) {
            if (!target.isOwner) {
              ui.notifications.warn(F("GM.Apply.notOwner", { name: target.name }));
              continue;
            }
            if (action === "applyDamage") {
              const r = await applyDamage(target, total);
              ui.notifications.info(F("GM.Apply.damaged", { name: target.name, n: r.damage, b: r.fromBarrier }));
            } else if (action === "applyHeal") await applyHealing(target, total);
            else await applyBarrier(target, total);
          }
          return;
        }
        if (action === "gainMana") {
          if (await gainMana(actor)) ui.notifications.info(F("GM.Roll.manaGained", { name: actor.name, value: actor.system.mana.value }));
          else ui.notifications.warn(L("GM.Roll.manaFull"));
        }
        else if (action === "damage" && item) await rollDamage(item, data.crit);
        else if (action === "spellRoll" && item) await rollSpell(item, Number(button.dataset.index), data.crit);
        else if (action === "accident") {
          const n = (data.cost ?? 0) * 2;
          if (data.accident === "dreno") await actor.update({ "system.mana.value": sys.mana.value - n });
          else if (data.accident === "queima") await actor.update({ "system.energia.value": sys.energia.value - n });
        }
        else if ((action === "payMana" || action === "payEnergy") && item) {
          const cost = data.cost ?? spellCost(item);
          if (action === "payMana") {
            if (sys.mana.value < cost) return ui.notifications.warn(F("GM.Magic.noMana", { n: sys.mana.value }));
            await actor.update({ "system.mana.value": sys.mana.value - cost });
          } else await actor.update({ "system.energia.value": sys.energia.value - cost });
        }
        // A button that spends or gains is used once per card
        if (["gainMana", "payMana", "payEnergy", "accident"].includes(action)) {
          const used = [...(data.used ?? []), action, ...(action.startsWith("pay") ? ["payMana", "payEnergy"] : [])];
          if (message.canUserModify(game.user, "update")) await message.update({ [`flags.${SYSTEM_ID}.used`]: used });
          else button.disabled = true;
        }
      });
    }
  });
}
