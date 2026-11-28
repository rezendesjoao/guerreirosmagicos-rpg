import { DIFFICULTIES, FORMULA_NAMES, SYSTEM_ID } from "./config.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));

/** Word typed in a formula → the attribute key it names. */
const NAME_TO_KEY = Object.fromEntries(Object.entries(FORMULA_NAMES).flatMap(([key, names]) => names.map(n => [n, key])));

/** How many dice an attribute test rolls (2d6 by default; a world setting allows 3d6). */
export const testDice = () => game.settings.get(SYSTEM_ID, "testDice") ?? 2;

/** The value of an attribute (with the heritage) or of Corpo / Mente / Defesa. */
export function attributeValue(actor, key) {
  const sys = actor?.system;
  if (!sys) return 0;
  if (sys.atributos?.[key]) return sys.atributos[key].total;
  return sys.derivados?.[key] ?? 0;
}

/** "5d4 + Precisão + 2" → "5d4 + 4 + 2": attribute names become the actor's values. */
export function resolveFormula(actor, formula) {
  return String(formula ?? "").replace(/[\p{L}]+/gu, word => {
    const key = NAME_TO_KEY[word.toLocaleLowerCase("pt-BR")];
    return key ? `(${attributeValue(actor, key)})` : word;
  });
}

/**
 * Was it a critical? `needed` dice must show the same face (every die of a test; the "Crítico" line of a weapon).
 * 1,1,1 is the critical failure; 6,6,6 the supreme critical.
 */
export function critOf(roll, needed) {
  const faces = roll.dice.flatMap(d => d.results.filter(r => r.active !== false).map(r => r.result));
  if (!faces.length || !needed || (faces.length < needed)) return { crit: null, faces };
  const counts = new Map();
  for (const f of faces) counts.set(f, (counts.get(f) ?? 0) + 1);
  const hits = [...counts.entries()].filter(([, n]) => n >= needed).map(([f]) => f);
  if (!hits.length) return { crit: null, faces };
  // A failure only when the ones are the only match
  const face = Math.max(...hits);
  if (face === 1) return { crit: "fumble", face, faces };
  if (face === 6) return { crit: "supreme", face, faces };
  return { crit: "hit", face, faces };
}

/** The highest difficulty the total reaches. */
export function difficultyReached(total) {
  return DIFFICULTIES.filter(d => total >= d.value).at(-1) ?? null;
}

/** The card of a roll: what was rolled, the dice, the total, the critical and what it beats. */
function cardHTML({ title, subtitle, roll, crit, buttons = "", extra = "" }) {
  const faces = crit.faces.map(f => `<span class="gm-die ${(crit.crit && f === crit.face) ? "is-match" : ""}">${f}</span>`).join("");
  const reached = difficultyReached(roll.total);
  const critLabel = crit.crit ? `<div class="gm-crit gm-crit--${crit.crit}">${L(`GM.Crit.${crit.crit}`)}</div>` : "";
  return `<div class="gm-card gm-card--roll">
    <header><div><small>${escape(subtitle)}</small><h3>${escape(title)}</h3></div></header>
    <div class="gm-roll-line"><span class="gm-dice">${faces}</span><span class="gm-formula">${escape(roll.formula)}</span><strong class="gm-total">${roll.total}</strong></div>
    ${critLabel}
    ${reached ? `<p class="gm-reach">${F("GM.Roll.reaches", { label: reached.label, value: reached.value })}</p>` : `<p class="gm-reach">${L("GM.Roll.below")}</p>`}
    ${extra}
    ${buttons ? `<div class="gm-card__buttons">${buttons}</div>` : ""}
  </div>`;
}

const manaButton = () => `<button type="button" data-gm-action="gainMana"><i class="fa-solid fa-droplet"></i> ${L("GM.Roll.passed")}</button>`;

/** A test: Nd6 + the attribute. */
export async function rollTest(actor, key, label) {
  const dice = testDice();
  const value = attributeValue(actor, key);
  const roll = await new Roll(`${dice}d6 + @valor`, { valor: value }).evaluate();
  const crit = critOf(roll, dice);
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    rolls: [roll],
    content: cardHTML({ title: F("GM.Roll.flavor", { label }), subtitle: L("GM.Roll.test"), roll, crit, buttons: manaButton() }),
    flags: { [SYSTEM_ID]: { kind: "test", actorUuid: actor.uuid, crit: crit.crit } }
  });
}

/** A weapon's attack: its hit formula, with its own rule for the critical. */
export async function rollAttack(item) {
  const actor = item.actor;
  const sys = item.system;
  const formula = resolveFormula(actor, sys.acerto || `${testDice()}d6 + Precisão`);
  let roll;
  try {
    roll = await new Roll(formula).evaluate();
  } catch(err) {
    ui.notifications.error(F("GM.Roll.badFormula", { formula: sys.acerto }));
    return null;
  }
  const crit = critOf(roll, sys.critico);
  const facts = [sys.dano && `${L("GM.Weapon.dano")}: ${escape(sys.dano)}`, sys.alcance && `${L("GM.Weapon.alcance")}: ${escape(sys.alcance)}`,
    `${L("GM.Weapon.critico")}: ${F("GM.Weapon.criticoShort", { n: sys.critico })}`].filter(Boolean).join(" · ");
  const buttons = (sys.dano ? `<button type="button" data-gm-action="damage"><i class="fa-solid fa-burst"></i> ${L(crit.crit === "hit" || crit.crit === "supreme" ? "GM.Roll.damageCrit" : "GM.Roll.damage")}</button>` : "") + manaButton();
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    rolls: [roll],
    content: cardHTML({ title: item.name, subtitle: L("GM.Roll.attack"), roll, crit, buttons, extra: `<p class="gm-facts">${facts}</p>` }),
    flags: { [SYSTEM_ID]: { kind: "attack", actorUuid: actor?.uuid, itemId: item.id, crit: crit.crit } }
  });
}

/** Damage of a weapon (doubled, bonuses included, on a critical). */
export async function rollDamage(item, crit) {
  const actor = item.actor;
  const base = resolveFormula(actor, item.system.dano);
  const doubled = (crit === "hit") || (crit === "supreme");
  let roll;
  try {
    roll = await new Roll(doubled ? `(${base}) * 2` : base).evaluate();
  } catch(err) {
    ui.notifications.error(F("GM.Roll.badFormula", { formula: item.system.dano }));
    return null;
  }
  return roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: `<span class="gm-flavor">${F(doubled ? "GM.Roll.damageOfCrit" : "GM.Roll.damageOf", { name: escape(item.name) })}</span>`
  });
}

/** A spell: its card, with what it costs paid in Mana or in Energia Vital. */
export async function castMagic(item) {
  const sys = item.system;
  const cost = sys.custo ?? 0;
  const facts = [cost && `${L("GM.Magic.custo")}: ${cost}`, sys.efeito && `${L("GM.Magic.efeito")}: ${escape(sys.efeito)}`,
    sys.alcance && `${L("GM.Magic.alcance")}: ${escape(sys.alcance)}`].filter(Boolean).join(" · ");
  const buttons = [
    cost ? `<button type="button" data-gm-action="payMana"><i class="fa-solid fa-droplet"></i> ${F("GM.Magic.payMana", { n: cost })}</button>` : "",
    cost ? `<button type="button" data-gm-action="payEnergy"><i class="fa-solid fa-heart"></i> ${F("GM.Magic.payEnergy", { n: cost })}</button>` : "",
    /\d+d\d+/i.test(sys.efeito ?? "") ? `<button type="button" data-gm-action="effect"><i class="fa-solid fa-wand-sparkles"></i> ${L("GM.Magic.rollEffect")}</button>` : ""
  ].join("");
  const content = `<div class="gm-card">
    <header><img src="${escape(item.img)}" alt=""><div><small>${L("TYPES.Item.magia")}</small><h3>${escape(item.name)}</h3></div></header>
    ${facts ? `<p class="gm-facts">${facts}</p>` : ""}
    ${sys.descricao ? `<p>${escape(sys.descricao).replace(/\n/g, "<br>")}</p>` : ""}
    ${buttons ? `<div class="gm-card__buttons">${buttons}</div>` : ""}
  </div>`;
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: item.actor }), content,
    flags: { [SYSTEM_ID]: { kind: "magic", actorUuid: item.actor?.uuid, itemId: item.id } }
  });
}

/** The buttons of the cards. */
export function registerChatButtons() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const data = message.flags?.[SYSTEM_ID];
    if (!data) return;
    const actor = data.actorUuid ? fromUuidSync(data.actorUuid) : null;
    for (const button of html.querySelectorAll("[data-gm-action]")) {
      if (!actor?.isOwner) {
        button.disabled = true;
        continue;
      }
      if (data.used?.includes(button.dataset.gmAction)) button.disabled = true;
      button.addEventListener("click", async ev => {
        ev.preventDefault();
        const action = button.dataset.gmAction;
        const item = data.itemId ? actor.items.get(data.itemId) : null;
        const sys = actor.system;
        if (action === "gainMana") {
          await actor.update({ "system.mana.value": Math.min(sys.mana.max, sys.mana.value + 1) });
          ui.notifications.info(F("GM.Roll.manaGained", { name: actor.name, value: Math.min(sys.mana.max, sys.mana.value) }));
        }
        else if (action === "damage" && item) await rollDamage(item, data.crit);
        else if (action === "effect" && item) {
          const roll = await new Roll(resolveFormula(actor, item.system.efeito.match(/\d+d\d+(?:\s*[+\-]\s*(?:\d+|[\p{L}]+))*/u)?.[0] ?? item.system.efeito)).evaluate().catch(() => null);
          if (roll) await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `<span class="gm-flavor">${escape(item.name)}</span>` });
        }
        else if ((action === "payMana" || action === "payEnergy") && item) {
          const cost = item.system.custo;
          if (action === "payMana") {
            if (sys.mana.value < cost) return ui.notifications.warn(F("GM.Magic.noMana", { n: sys.mana.value }));
            await actor.update({ "system.mana.value": sys.mana.value - cost });
          } else await actor.update({ "system.energia.value": sys.energia.value - cost });
        }
        // A button that spends or gains is used once per card
        if (["gainMana", "payMana", "payEnergy"].includes(action)) {
          const used = [...(data.used ?? []), action, ...(action.startsWith("pay") ? ["payMana", "payEnergy"] : [])];
          if (message.canUserModify(game.user, "update")) await message.update({ [`flags.${SYSTEM_ID}.used`]: used });
          else button.disabled = true;
        }
      });
    }
  });
}
