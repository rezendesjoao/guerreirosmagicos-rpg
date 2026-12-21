/**
 * The Mana maneuvers, every one working by itself (a maneuver never gives Mana back):
 * - "armed" ones wait on the character until the roll they change, and stack when the rule says "Sim": Golpe
 *   Poderoso (+2 damage), Golpe Acurado (+2 to hit), Golpe Fatal (+5d), Canalizar Mana (+1 on the Disciplina test),
 *   Explosão de Mana (+5 spell damage), Cascavel (past barriers), Barreira Aprimorada (+2 on the next barrier given),
 *   Película Protetora (−2 on the next damage taken), Vontade Inabalável / Corpo Fechado (+2 on the next test);
 * - Tomar a Iniciativa: +10 of initiative for the next round, one per side;
 * - Postura Defensiva: +2 Defesa until the next action; Provocar: Provocar ×3 on whoever fails Mente;
 * - reactions on the chat cards: Contra-Ataque and Interpor on an attack, Ignorar Alvo on an area spell; Golpe
 *   Relâmpago attacks again at once.
 * The sheet shows them as a compact strip of chips on the Ficha tab (maneuversView).
 */
import { SYSTEM_ID } from "./config.mjs";
import { CHAT_ACTIONS, EFFECTS, MANEUVER_RUN, applyEffect, filter, fire, onTrigger, spendMana, write } from "./effects.mjs";
import { adjacent, allies, squares } from "./grid.mjs";
import { askOwner } from "./combat.mjs";
import { actorOfToken, attributeValue, maneuverKey, reachOf, rollAttack, tokenOfActor, useManeuver } from "./rolls.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));
const { DialogV2 } = foundry.applications.api;

/** Names of the compendium's maneuvers → their key here. */
const KEYS = {
  "golpe poderoso": "poderoso", "golpe acurado": "acurado", "tomar a iniciativa": "iniciativa", "contra-ataque": "contra",
  "golpe relampago": "relampago", "golpe fatal": "fatal", "canalizar mana": "canalizar", "ignorar alvo": "ignorar",
  "explosao de mana": "explosao", "cascavel": "cascavel", "interpor": "interpor", "postura defensiva": "postura",
  "provocar": "provocar", "barreira aprimorada": "barreira", "pelicula protetora": "pelicula", "vontade inabalavel": "vontade",
  "corpo fechado": "corpo"
};
export const keyOf = item => KEYS[maneuverKey(item)] ?? null;

/** Armed maneuvers: what they wait for. */
const ARMED = ["poderoso", "acurado", "fatal", "canalizar", "explosao", "cascavel", "barreira", "pelicula", "vontade", "corpo"];
/** Maneuvers used only as a reaction on a chat card. */
const CARD_ONLY = ["interpor", "ignorar"];

/**
 * How a maneuver works, for its card and tooltip (2026-12-10): `kind` is "armed" (waits for the next strike, spell or
 * test), "reaction" (answers someone else's action), "card" (a button on another card) or "now" (happens at once).
 */
export function maneuverInfo(item) {
  const key = keyOf(item);
  const kind = ARMED.includes(key) ? "armed" : (CARD_ONLY.includes(key) ? "card" : (["contra", "relampago"].includes(key) ? "reaction" : "now"));
  const short = key ? game.i18n.localize(`GM.Maneuver.tip.${key}`).replace(/^[^(]*\(|\)$/g, "") : "";
  return { key, kind, short, stacks: ["poderoso", "acurado", "fatal", "canalizar", "explosao"].includes(key) };
}

/* -------------------------------------------- */
/*  Armed maneuvers                             */
/* -------------------------------------------- */

const armedOf = actor => actor?.getFlag(SYSTEM_ID, "armadas") ?? {};
async function arm(actor, key) {
  const n = (armedOf(actor)[key] ?? 0) + 1;
  await write(actor, { [`flags.${SYSTEM_ID}.armadas.${key}`]: n });
  return n;
}
/** Take (and spend) every armed use of a maneuver. */
async function take(actor, key) {
  const n = armedOf(actor)[key] ?? 0;
  if (n) await write(actor, { [`flags.${SYSTEM_ID}.armadas.-=${key}`]: null });
  return n;
}
const name = key => L(`GM.Maneuver.auto.${key}`);

/** Can it be armed again (the ones that do not stack stay at one)? */
const stacks = item => !/^n[aã]o/i.test(String(item.system.acumulavel ?? "").trim());

for (const key of ARMED) {
  MANEUVER_RUN[key] = {
    check: async (actor, ctx) => {
      const item = ctx.item;
      if (item && !stacks(item) && armedOf(actor)[key]) {
        ui.notifications.warn(F("GM.Maneuver.alreadyArmed", { name: item.name }));
        return false;
      }
      return true;
    },
    run: async (actor, item) => {
      const n = await arm(actor, key);
      ui.notifications.info(F("GM.Maneuver.armed", { name: item.name, n }));
    }
  };
}

/* -------------------------------------------- */
/*  The others                                  */
/* -------------------------------------------- */

/** Tomar a Iniciativa: +10 of initiative for the next round; only one per side in a round. */
MANEUVER_RUN.iniciativa = {
  check: async actor => {
    const combat = game.combat;
    if (!combat?.started) {
      ui.notifications.warn(L("GM.Maneuver.noCombat"));
      return false;
    }
    const mine = tokenOfActor(actor);
    const taken = combat.combatants.some(c => c.actor && (c.actor !== actor) && c.token && mine && (c.token.disposition === mine.disposition)
      && (c.actor.getFlag(SYSTEM_ID, "iniciativa")?.pendente));
    if (taken) {
      ui.notifications.warn(L("GM.Maneuver.initiativeTaken"));
      return false;
    }
    return true;
  },
  run: actor => write(actor, { [`flags.${SYSTEM_ID}.iniciativa`]: { pendente: true } })
};

/** Postura Defensiva: +2 Defesa until the next action (giving up the main action). */
MANEUVER_RUN.postura = { run: actor => write(actor, { [`flags.${SYSTEM_ID}.postura`]: true }) };

/** Provocar: a foe within 6 squares tests Mente against 10 + Precisão; failing, it is Provoked for 2 rounds. */
MANEUVER_RUN.provocar = {
  check: async actor => {
    const target = [...game.user.targets][0]?.document;
    if (!target) {
      ui.notifications.warn(L("GM.Ability.needTarget"));
      return false;
    }
    const mine = tokenOfActor(actor);
    if (mine && (squares(mine, target) > 6)) {
      ui.notifications.warn(L("GM.Maneuver.tooFar"));
      return false;
    }
    return true;
  },
  run: async actor => {
    const target = [...game.user.targets][0]?.document;
    await applyEffect(actorOfToken(target), "provocar", 3, {
      source: actor, sourceToken: tokenOfActor(actor), token: target, resist: "mente", dc: 10 + attributeValue(actor, "precisao"), via: "maneuver"
    });
  }
};

/** Pick a weapon (the only one, or ask). */
async function pickWeapon(actor) {
  const weapons = actor.items.filter(i => i.type === "arma");
  if (!weapons.length) {
    ui.notifications.warn(L("GM.Ability.carga.noWeapon"));
    return null;
  }
  if (weapons.length === 1) return weapons[0];
  const id = await DialogV2.prompt({
    window: { title: L("GM.Weapon.plural") }, classes: ["guerreirosmagicos", "gm-dialog"],
    content: `<div class="gm-choices"><select name="w">${weapons.map(w => `<option value="${w.id}">${escape(w.name)}</option>`).join("")}</select></div>`,
    ok: { callback: (event, button) => button.form.elements.w.value }, rejectClose: false
  });
  return id ? actor.items.get(id) : null;
}

/** Golpe Relâmpago: a basic attack more, right now. */
MANEUVER_RUN.relampago = {
  reaction: true,
  check: async (actor, ctx) => {
    ctx.weapon = await pickWeapon(actor);
    return !!ctx.weapon;
  },
  run: (actor, item, ctx) => rollAttack(ctx.weapon, { free: true, kind: "padrao" })
};

/** Contra-Ataque: strike back, with the weapon in hand, the one who attacked (it must be within reach). */
MANEUVER_RUN.contra = {
  reaction: true,
  check: async (actor, ctx) => {
    const attackerToken = ctx.attacker ? tokenOfActor(ctx.attacker) : [...game.user.targets][0]?.document;
    if (!attackerToken) {
      ui.notifications.warn(L("GM.Maneuver.counterWho"));
      return false;
    }
    ctx.weapon = await pickWeapon(actor);
    if (!ctx.weapon) return false;
    const mine = tokenOfActor(actor);
    if (mine && (squares(mine, attackerToken) > reachOf(ctx.weapon))) {
      ui.notifications.warn(L("GM.Maneuver.outOfReach"));
      return false;
    }
    ctx.attackerToken = attackerToken;
    return true;
  },
  run: async (actor, item, ctx) => {
    ctx.attackerToken.object?.setTarget(true, { releaseOthers: true });
    return rollAttack(ctx.weapon, { free: true, kind: "contra" });
  }
};

/** Interpor and Ignorar Alvo only work from the chat card they answer. */
for (const key of CARD_ONLY) {
  MANEUVER_RUN[key] = {
    reaction: true,
    check: async (actor, ctx) => {
      if (ctx.fromCard) return true;
      ui.notifications.info(L(`GM.Maneuver.cardOnly.${key}`));
      return false;
    }
  };
}

/* -------------------------------------------- */
/*  Chat reactions                              */
/* -------------------------------------------- */

const maneuverOf = (actor, key) => actor?.items.find(i => (i.type === "manobra") && (keyOf(i) === key));

/** Contra-Ataque: the one attacked answers. */
CHAT_ACTIONS.counter = {
  allowed: (message, actor, button) => !!fromUuidSync(button.dataset.actor)?.isOwner,
  run: async (message, button, attacker) => {
    const me = fromUuidSync(button.dataset.actor);
    const item = maneuverOf(me, "contra");
    if (!item) return null;
    return useManeuver(item, { attacker, fromCard: true });
  }
};

/** Interpor: an adjacent ally takes the damage meant for the target (not against a critical). */
CHAT_ACTIONS.interpose = {
  allowed: (message, actor, button) => !!fromUuidSync(button.dataset.actor)?.isOwner,
  run: async (message, button) => {
    const data = message.flags[SYSTEM_ID];
    if (data.crit === "hit" || data.crit === "supreme") return ui.notifications.warn(L("GM.Maneuver.critIgnores"));
    const me = fromUuidSync(button.dataset.actor);
    const item = maneuverOf(me, "interpor");
    if (!item) return null;
    // Only for an ally (checked again: the tokens may have moved since the card)
    const other = button.dataset.target ? fromUuidSync(button.dataset.target) : null;
    const mine = tokenOfActor(me), theirs = other && tokenOfActor(other);
    if (other && (!mine || !theirs || !allies(mine, theirs) || !adjacent(mine, theirs))) return ui.notifications.warn(L("GM.Maneuver.interposeAlly"));
    // A Cimélio floats along the squad but cannot step in front of a blow (esquadrao.mjs)
    if (CONFIG.GM?.cantInterpose?.(me)) return ui.notifications.warn(game.i18n.format("GM.Squad.noInterpose", { name: me.name }));
    const ok = await useManeuver(item, { fromCard: true });
    if (!ok) return null;
    const key = button.dataset.key;
    await message.update({ [`flags.${SYSTEM_ID}.interpose.${key}`]: me.uuid });
    if (other) await fire("interposed", me, other.actor ?? other);
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: me }),
      content: `<div class="gm-card gm-card--auto"><p>${F("GM.Maneuver.interposed", { name: escape(me.name), other: escape(button.dataset.name) })}</p></div>`
    });
  }
};

/** Ignorar Alvo: the caster leaves the aimed tokens out of the area (2 Mana each). */
CHAT_ACTIONS.ignoreTarget = {
  allowed: (message, actor) => !!actor?.isOwner,
  run: async (message, button, actor) => {
    const item = maneuverOf(actor, "ignorar");
    const targets = [...game.user.targets].map(t => actorOfToken(t.document)).filter(Boolean);
    if (!item || !targets.length) return ui.notifications.warn(L("GM.Maneuver.ignoreWho"));
    const cost = (item.system.custo ?? 0) * targets.length;
    if (!(await spendMana(actor, cost))) return ui.notifications.warn(F("GM.Magic.noMana", { n: actor.system.mana.value }));
    const ignored = [...new Set([...(message.flags[SYSTEM_ID].ignored ?? []), ...targets.map(t => t.uuid)])];
    await message.update({ [`flags.${SYSTEM_ID}.ignored`]: ignored });
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="gm-card gm-card--auto"><p>${F("GM.Maneuver.ignored", { names: escape(targets.map(t => t.name).join(", ")), n: cost })}</p></div>`
    });
  }
};

/* -------------------------------------------- */
/*  The sheet                                   */
/* -------------------------------------------- */

/** The maneuvers of a character for the strip on the Ficha tab. */
export async function maneuversView(actor) {
  const partner = await filter("manaPartner", null, actor);
  const mana = Math.max(0, actor.system.mana.value) + (partner ? Math.max(0, partner.system.mana.value) : 0);
  const armed = armedOf(actor);
  const groups = { fisica: [], magica: [], defensiva: [], "": [] };
  for (const item of actor.items.filter(i => i.type === "manobra").sort((a, b) => (a.system.custo - b.system.custo) || a.name.localeCompare(b.name))) {
    const key = keyOf(item);
    const pending = (key === "iniciativa" && actor.getFlag(SYSTEM_ID, "iniciativa")) ? 1 : ((key === "postura" && actor.getFlag(SYSTEM_ID, "postura")) ? 1 : (armed[key] ?? 0));
    const short = key ? L(`GM.Maneuver.tip.${key}`) : (item.system.descricao ?? "");
    (groups[item.system.grupo] ?? groups[""]).push({
      id: item.id, name: item.name, cost: item.system.custo, armed: pending, short,
      reaction: CARD_ONLY.includes(key) || key === "contra" || key === "relampago", poor: item.system.custo > mana,
      tip: maneuverTip(item, { mana, armed: pending })
    });
  }
  return Object.entries(groups).filter(([, list]) => list.length).map(([g, list]) => ({ group: g, label: g ? CONFIG.GM.MANEUVER_GROUPS[g] : "—", list }));
}

/* -------------------------------------------- */
/*  Triggers                                    */
/* -------------------------------------------- */

/**
 * The hover window of a maneuver, in the shape of the attack preview (user's request, 2026-12-10): cost, group and how
 * it works, the Mana you have and what is left after it, whether it is armed, and what it does.
 */
export function maneuverTip(item, { mana = 0, armed = 0 } = {}) {
  const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
  const info = maneuverInfo(item);
  const cost = item.system.custo ?? 0;
  const group = item.system.grupo ? (CONFIG.GM.MANEUVER_GROUPS[item.system.grupo] ?? "") : "";
  const poor = cost > mana;
  const head = [
    `<strong>${esc(item.name)}</strong>`,
    `${L("GM.Magic.custo")}: ${cost} ${L("GM.Pool.manaShort")}${group ? ` · ${esc(group)}` : ""}`,
    `${L("GM.Maneuver.uso")}: ${L(`GM.Maneuver.kind.${info.kind}`)}${(item.system.acumulavel || info.stacks) ? ` · ${L("GM.Maneuver.acumulavel")}` : ""}`
  ];
  const rows = [
    `<li class="${poor ? "is-off" : "is-good"}">${poor ? game.i18n.format("GM.Maneuver.manaShort", { n: cost - mana }) : `${game.i18n.format("GM.Maneuver.manaHave", { n: mana })} → <b>${mana - cost}</b>`}</li>`,
    armed ? `<li class="is-hard"><b>${game.i18n.format("GM.Maneuver.armedNow", { n: armed })}</b></li>` : ""
  ].join("");
  const what = info.short || String(item.system.descricao ?? "").replace(/<[^>]+>/g, " ").trim();
  return `<div class="gm-preview">${head.join("<br>")}<ul>${rows}</ul>${what ? `<p class="gm-preview__what">${esc(what)}</p>` : ""}<p><small>${L("GM.Maneuver.clickUse")}</small></p></div>`;
}

/** Every sheet has the Mana maneuvers (user's request, 2026-12-08): the missing ones come from the compendium. */
export async function ensureManeuvers(actor) {
  if ((actor?.type !== "character") || actor.getFlag(SYSTEM_ID, "summon")) return;
  const pack = game.packs.get(`${SYSTEM_ID}.manobras`);
  if (!pack) return;
  const have = new Set(actor.items.filter(i => i.type === "manobra").map(i => maneuverKey(i)));
  const missing = (await pack.getDocuments()).filter(d => (d.type === "manobra") && !have.has(maneuverKey(d)));
  if (!missing.length) return;
  await actor.createEmbeddedDocuments("Item", missing.map(d => {
    const data = d.toObject();
    delete data._id;
    return data;
  }), { gmRule: true });
}

export function registerManeuvers() {
  // Every character gets the maneuvers: new sheets when made (the active GM does it), the old ones once per world
  game.settings.register(SYSTEM_ID, "manobrasTodas", { scope: "world", config: false, type: Number, default: 0 });
  Hooks.on("createActor", actor => {
    if (game.users.activeGM?.isSelf) setTimeout(() => ensureManeuvers(actor), 500);
  });
  Hooks.once("ready", async () => {
    if (!game.users.activeGM?.isSelf || (game.settings.get(SYSTEM_ID, "manobrasTodas") >= 1)) return;
    for (const actor of game.actors) await ensureManeuvers(actor);
    for (const scene of game.scenes) for (const t of scene.tokens) if (!t.actorLink && t.actor) await ensureManeuvers(t.actor);
    await game.settings.set(SYSTEM_ID, "manobrasTodas", 1);
  });
  // The cards look a maneuver up by its name
  for (const [label, key] of Object.entries(KEYS)) if (MANEUVER_RUN[key]) MANEUVER_RUN[label] = MANEUVER_RUN[key];

  // The next attack: Golpe Acurado (+2 to hit), Golpe Poderoso (+2 damage), Golpe Fatal (+5d)
  onTrigger("attackMods", async (mods, actor, item, opts = {}) => {
    if (opts.kind === "rapido") return mods;
    const acurado = await take(actor, "acurado");
    const poderoso = await take(actor, "poderoso");
    const fatal = await take(actor, "fatal");
    if (acurado) { mods.hit += 2 * acurado; mods.notes.push(`${name("acurado")}: +${2 * acurado}`); }
    if (poderoso) { mods.dmg += 2 * poderoso; mods.notes.push(`${name("poderoso")}: +${2 * poderoso}`); }
    if (fatal) { mods.dice += 5 * fatal; mods.notes.push(`${name("fatal")}: +${5 * fatal}d`); }
    return mods;
  });
  // The next spell: Canalizar Mana (+1 on the test), Explosão de Mana (+5 damage), Cascavel (past barriers)
  onTrigger("castMods", async (mods, actor) => {
    const canalizar = await take(actor, "canalizar");
    const explosao = await take(actor, "explosao");
    const cascavel = await take(actor, "cascavel");
    if (canalizar) { mods.bonus += canalizar; mods.notes.push(`${name("canalizar")}: +${canalizar}`); }
    if (explosao) { mods.dmgBonus += 5 * explosao; mods.notes.push(`${name("explosao")}: +${5 * explosao}`); }
    if (cascavel) { mods.ignoreBarrier = true; mods.notes.push(name("cascavel")); }
    return mods;
  });
  // Ignorar Alvo on an area spell
  onTrigger("castButtons", (html, actor, item, info) => {
    if (info.accident || !maneuverOf(actor, "ignorar")) return html;
    if (!/área|area|cone|linha|raio|explos|todos/i.test(`${item.system.alcance} ${item.system.descricao}`)) return html;
    return `${html}<button type="button" data-gm-action="ignoreTarget"><i class="fa-solid fa-user-slash"></i> ${L("GM.Maneuver.ignoreButton")}</button>`;
  });
  // Barreira Aprimorada: the next barrier the character gives (+2 each)
  onTrigger("barrierIn", async (value, actor, ctx) => {
    const giver = ctx.healer ?? actor;
    const n = giver && !ctx.shared ? await take(giver, "barreira") : 0;
    return n ? value + (2 * n) : value;
  });
  // Película Protetora: the next damage taken (−2 each)
  onTrigger("damageIn", async (dmg, actor, ctx) => {
    const n = (dmg && !ctx?.crit) ? await take(actor, "pelicula") : 0;
    return n ? Math.max(0, dmg - (2 * n)) : dmg;
  });
  // Vontade Inabalável / Corpo Fechado: the next Mente / Corpo test against an effect
  onTrigger("resistBonus", async (bonus, actor, kind, id, ctx = {}) => {
    const key = (kind === "mente") ? "vontade" : "corpo";
    const item = maneuverOf(actor, key);
    // Asked when the test comes, if there is Mana for it
    if (item && !armedOf(actor)[key] && (actor.system.mana.value >= item.system.custo)) {
      const max = Math.floor(actor.system.mana.value / Math.max(1, item.system.custo));
      const uses = await askOwner(actor, { title: `${item.name} — ${actor.name}`, text: F("GM.Maneuver.askResist", { name: escape(actor.name), effect: EFFECTS[id]?.name ?? ctx.label ?? "—", dc: ctx.dc ?? "—", n: item.system.custo }), max: stacks(item) ? max : 1 });
      if (uses && await spendMana(actor, item.system.custo * uses)) bonus += 2 * uses;
    }
    const n = await take(actor, key);
    return bonus + (2 * n);
  });
  // Contra-Ataque and Interpor answer an attack
  onTrigger("attackReactions", (html, attacker, results, info) => {
    let out = html;
    const crit = (info.crit === "hit") || (info.crit === "supreme");
    for (const r of results) {
      if (r.blocked || !r.actor) continue;
      if (maneuverOf(r.actor, "contra") && (!info.opts?.kind || (info.opts.kind === "padrao"))) out += `<button type="button" data-gm-action="counter" data-actor="${r.actor.uuid}"><i class="fa-solid fa-reply"></i> ${F("GM.Maneuver.counterButton", { name: escape(r.name) })}</button>`;
      // Quebra Guarda: nobody interposes
      if (!r.hit || crit || info.man?.flags?.noInterpose) continue;
      const tTok = tokenOfActor(r.actor);
      if (!tTok) continue;
      for (const t of canvas.scene?.tokens.contents ?? []) {
        // Only an ally of the one hit (same side, never neutral, never the attacker) (user's rule, 2026-12-08)
        if (!t.actor || (t.actor === r.actor) || (t.actor === attacker) || !allies(tTok, t) || !adjacent(tTok, t) || !maneuverOf(t.actor, "interpor")) continue;
        out += `<button type="button" data-gm-action="interpose" data-target="${r.actor.uuid}" data-actor="${t.actor.uuid}" data-key="${String(r.uuid).replaceAll(".", "_")}" data-name="${escape(r.name)}"><i class="fa-solid fa-shield"></i> ${F("GM.Maneuver.interposeButton", { name: escape(t.actor.name), other: escape(r.name) })}</button>`;
      }
    }
    return out;
  });
  // Tomar a Iniciativa: +10 at the next maintenance, back at the one after
  onTrigger("maintenance", async (actor, parts, combat) => {
    const flag = actor.getFlag(SYSTEM_ID, "iniciativa");
    if (!flag) return;
    const c = combat.combatants.find(x => (x.actor === actor) && !x.getFlag(SYSTEM_ID, "impeto"));
    if (!c || (c.initiative === null)) return;
    if (flag.pendente) {
      await c.update({ initiative: c.initiative + 10 });
      await actor.update({ [`flags.${SYSTEM_ID}.iniciativa`]: { ativa: combat.round, "-=pendente": null } });
      parts.push(L("GM.Maneuver.initiativeOn"));
    } else if (flag.ativa && (combat.round > flag.ativa)) {
      await c.update({ initiative: c.initiative - 10 });
      await actor.unsetFlag(SYSTEM_ID, "iniciativa");
    }
  });
  onTrigger("combatEnd", async combat => {
    for (const actor of new Set(combat.combatants.map(c => c.actor).filter(Boolean))) {
      if (actor.getFlag(SYSTEM_ID, "iniciativa")) await actor.unsetFlag(SYSTEM_ID, "iniciativa");
      if (actor.getFlag(SYSTEM_ID, "postura")) await actor.unsetFlag(SYSTEM_ID, "postura");
    }
  });
}
