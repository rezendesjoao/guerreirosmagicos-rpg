/**
 * The table's rules around the fight (the GM's answers of 2026-12-02):
 * - Initiative: 3d6 + Agilidade, once per combat; ties go to the higher Agilidade, then to who rolled first.
 * - States kept in step with the pools: Limiar da Morte (below half the Energia Vital), Atordoado (0, or below 0 for a
 *   Vingador until −10: one action only), Quase Morto (10 or less), Abatido (id inconsciente: −1; −10 for a Vingador), Morto (negative equal to the maximum) and
 *   Exaurido (negative Mana). Who comes back from Inconsciente rolls the initiative again.
 * - Actions of a turn (Padrão, Rápida, Movimento): counted and switched off as they are used; an attack in one's turn
 *   asks whether it is Rápido (one weapon, no Mana) or Padrão (two weapons, Mana allowed).
 * - Attack of opportunity: a button whispered to whoever a foe walks away from.
 * - Agarrar, the unarmed attack, falls, rest, end of the scene, milestones, experience and grimoires.
 */
import { ACTIONS, FRUITS, GRADES, GRADE_XP, SIZE_RULES, SYSTEM_ID, DISCIPLINE_NAMES } from "./config.mjs";
import { effectStacks } from "./data.mjs";
import { CHAT_ACTIONS, EFFECTS, applyDamage, applyEffect, effectOf, filter, fire, onTrigger, ownTurn, registerGMOp, gmOp, report, resist, setStacks, write } from "./effects.mjs";
import { foes, squares, tokensOf } from "./grid.mjs";
import { refillSand } from "./divindades.mjs";
import { spendTranscendental, superiorOf, transcendentalOf } from "./superiores.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));
const who = actor => `<strong>${escape(actor?.name ?? "—")}</strong>`;
const isGM = () => game.users.activeGM?.isSelf === true;
const { DialogV2 } = foundry.applications.api;
const sceneTokens = () => canvas?.scene?.tokens?.contents ?? [];
const isSummon = actor => !!actor?.getFlag?.(SYSTEM_ID, "summon");
const owners = actor => game.users.filter(u => u.isGM || actor?.testUserPermission?.(u, "OWNER")).map(u => u.id);

/* -------------------------------------------- */
/*  Asking the one who plays a character        */
/* -------------------------------------------- */

/** How many times to use something (0 = no), asked here. */
async function askHere({ title, text, max = 1 }) {
  const options = max > 1 ? `<div class="form-group"><label>${L("GM.Action.howMany")}</label><input type="number" name="n" value="1" min="1" max="${max}" step="1"></div>` : "";
  const r = await DialogV2.wait({
    window: { title }, classes: ["guerreirosmagicos", "gm-dialog"], content: `<p>${text}</p>${options}`, rejectClose: false,
    buttons: [
      { action: "yes", label: L("Yes"), default: true, callback: (ev, button) => Math.clamp(Number(button.form.elements.n?.value ?? 1) || 1, 1, max) },
      { action: "no", label: L("No"), callback: () => 0 }
    ]
  }).catch(() => 0);
  return Number(r) || 0;
}

/** The same, on the screen of the player who owns the character (the GM answers for everyone else). */
export async function askOwner(actor, data) {
  const player = game.users.find(u => u.active && !u.isGM && actor?.testUserPermission?.(u, "OWNER") && (u.character === actor))
    ?? game.users.find(u => u.active && !u.isGM && actor?.testUserPermission?.(u, "OWNER"));
  const target = player ?? game.users.activeGM;
  if (!target || target.isSelf) return askHere(data);
  try { return Number(await target.query(`${SYSTEM_ID}.ask`, data, { timeout: 25000 })) || 0; } catch(err) { return 0; }
}

/* -------------------------------------------- */
/*  States of the pools                         */
/* -------------------------------------------- */

const POOL_STATES = ["limiar", "atordoado", "quasemorto", "inconsciente", "morto", "exaurido"];
const syncing = new Map();

/** The states a character's Energia Vital and Mana put it in. */
export function poolStates(actor) {
  const { energia, mana } = actor.system;
  const out = new Set();
  if (mana.value < 0) out.add("exaurido");
  // Table rule (2026-12-08): Limiar below 50%, Quase Morto at 10 or less, Abatido at -1 or less, Atordoado at exactly 0
  if ((energia.value * 2) < energia.max) out.add("limiar");
  if (energia.value <= -Math.max(1, energia.max)) return out.add("morto");
  const down = CONFIG.GM?.hardToDown?.(actor) ? -10 : -1;
  if (energia.value <= 10) out.add("quasemorto");
  if (energia.value <= down) out.add("inconsciente");
  else if (energia.value <= 0) out.add("atordoado");
  return out;
}

/** Put on and take off the states (the active GM does it). */
export async function syncStates(actor) {
  if (!isGM() || (actor?.type !== "character") || isSummon(actor)) return;
  // One pass at a time per character; what changes meanwhile is read by one more pass
  if (syncing.has(actor.uuid)) {
    syncing.set(actor.uuid, true);
    return;
  }
  syncing.set(actor.uuid, false);
  try {
    const want = poolStates(actor);
    const stacks = effectStacks(actor);
    // Atordoado may also come from elsewhere (a technique): the state only removes the one it put
    for (const id of POOL_STATES) {
      const effect = effectOf(actor, id);
      const mine = effect?.getFlag(SYSTEM_ID, "pool");
      if (want.has(id) && !stacks[id]) await setStacks(actor, id, 1, { flags: { pool: true } });
      else if (!want.has(id) && effect && mine) await setStacks(actor, id, 0);
    }
    const out = want.has("inconsciente") || want.has("morto");
    for (const combat of game.combats.contents) {
      for (const c of combat.combatants.filter(x => x.actor === actor)) {
        if (out && !c.defeated) await c.update({ defeated: true });
        else if (!out && c.defeated && (actor.system.energia.value > 0)) {
          await c.update({ defeated: false });
          if (combat.started) {
            await combat.rollInitiative([c.id]);
            await report([F("GM.Auto.backInFight", { name: who(actor) })]);
          }
        }
      }
    }
  } catch(err) {
    console.warn(`${SYSTEM_ID} | states`, err);
  } finally {
    const again = syncing.get(actor.uuid);
    syncing.delete(actor.uuid);
    if (again) syncStates(actor);
  }
}

/* -------------------------------------------- */
/*  Actions                                     */
/* -------------------------------------------- */

const turnKey = actor => {
  const c = game.combat;
  return (c?.started && c.combatants.some(x => x.actor === actor)) ? `${c.id}.${c.round}.${c.combatant?.id ?? ""}` : null;
};
const usedOf = actor => {
  const f = actor?.getFlag(SYSTEM_ID, "acoes");
  const key = turnKey(actor);
  if (f && key && (f.key === key)) return f;
  // An Elite has a Principal and a Movimento in each of its two turns, no Rápida
  return { key, padrao: 0, rapida: (key && (superiorOf(actor) === "elite")) ? 1 : 0, movimento: 0 };
};
const setUsed = (actor, changes) => {
  const f = { ...usedOf(actor), ...changes };
  return write(actor, { [`flags.${SYSTEM_ID}.acoes`]: f });
};
/** Is the character counting actions now (its own turn of a running combat)? */
const counting = actor => !!turnKey(actor) && ownTurn(actor);

/** The actions for the sheet. */
export function actionsView(actor) {
  const used = usedOf(actor);
  const on = !!turnKey(actor);
  const own = counting(actor);
  return Object.entries(ACTIONS).map(([key, label]) => ({ key, label, used: on && (!own || !!used[key]), on, own }));
}

/** Did it run this turn (a second movement in place of the Padrão)? Out of a combat nobody counts. */
export const ran = actor => !turnKey(actor) || !!usedOf(actor).corrida;

/** Switch an action of the turn by hand. */
export const toggleAction = (actor, key) => (counting(actor) ? setUsed(actor, { [key]: usedOf(actor)[key] ? 0 : 1 }) : null);

/** Spend an action of the turn; a Padrão may pay for a Rápida or a Movimento. Returns false when it was given up. */
export async function spendTurnAction(actor, kind, label = "") {
  // The Ação Transcendental of a Boss, announced on the sheet: one Ação Principal, in anyone's turn
  if ((kind === "padrao") && (transcendentalOf(actor) === "armada")) return spendTranscendental(actor);
  if (!counting(actor) || !kind) return true;
  const used = usedOf(actor);
  const total = used.padrao + used.movimento + ((superiorOf(actor) === "elite") ? 0 : used.rapida);
  const dazed = !!effectStacks(actor).atordoado;
  const need = (kind === "total") ? ["padrao", "rapida", "movimento"] : ((kind === "conjunta") ? ["padrao", "rapida"] : [kind]);
  let pay = need;
  let short = need.some(k => used[k]);
  if (short && (need.length === 1) && (kind !== "padrao") && !used.padrao) {
    pay = ["padrao"];
    short = false;
  }
  if (dazed && (total >= 1)) {
    ui.notifications.warn(F("GM.Action.dazed", { name: actor.name }));
    return false;
  }
  if (dazed && (need.length > 1)) {
    ui.notifications.warn(F("GM.Action.dazed", { name: actor.name }));
    return false;
  }
  if (short && (kind === "padrao") && (transcendentalOf(actor) === "pronta")) {
    const yes = await DialogV2.confirm({ classes: ["guerreirosmagicos", "gm-dialog"], window: { title: L("GM.Superior.transcendental") }, content: `<p>${F("GM.Superior.ask", { name: escape(actor.name), what: escape(label) })}</p>`, rejectClose: false });
    if (yes) return spendTranscendental(actor);
  }
  if (short) {
    const go = await DialogV2.confirm({ classes: ["guerreirosmagicos", "gm-dialog"],
      window: { title: L("GM.Action.title") }, content: `<p>${F("GM.Action.none", { name: escape(actor.name), action: need.map(k => ACTIONS[k]).join(" + "), what: escape(label) })}</p>`, rejectClose: false
    });
    if (!go) return false;
  }
  await setUsed(actor, Object.fromEntries(pay.map(k => [k, 1])));
  return true;
}

/** Which action something costs. */
function actionOf(kind, info = {}) {
  const item = info.item;
  if (kind === "attack") return { rapido: "rapida", padrao: "padrao" }[info.kind] ?? null;
  if (kind === "perform") return "padrao";
  if (kind === "spell") {
    if (item?.system?.reacao || (item?.system?.conjuracao === "Reação")) return null;
    return { "Rápida": "rapida", "Normal": "padrao", "Total": "total", "Conjunta": "conjunta" }[item?.system?.conjuracao] ?? "padrao";
  }
  if (kind === "maneuver") {
    const name = String(item?.name ?? "").toLowerCase();
    if (/provocar/.test(name)) return "rapida";
    if (/postura defensiva/.test(name)) return "padrao";
    return null;
  }
  if (kind === "technique") return textAction(item?.system?.descricao);
  return info.acao ?? null;
}

/** The action a text names in its first lines. */
export function textAction(text) {
  const head = String(text ?? "").split("\n").slice(0, 5).join(" ");
  if (/reação|reacao|passiva/i.test(head)) return null;
  const m = head.match(/a[çc][ãa]o\s+(r[áa]pida|padr[ãa]o|principal|total|conjunta|combinada|de movimento)/i);
  if (!m) return null;
  const k = m[1].normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return { rapida: "rapida", padrao: "padrao", principal: "padrao", total: "total", conjunta: "conjunta", combinada: "conjunta", "de movimento": "movimento" }[k] ?? null;
}

/** In one's turn, is this attack Rápido or Padrão? */
async function attackKind(kind, actor, item, opts) {
  if (!opts.opportunity && (transcendentalOf(actor) === "armada")) {
    opts.opportunity = false;
    return "padrao";
  }
  if (opts.opportunity || !counting(actor)) return (opts.opportunity || turnKey(actor)) ? "oportunidade" : "padrao";
  const used = usedOf(actor);
  const kindOf = await DialogV2.wait({
    window: { title: item.name }, classes: ["guerreirosmagicos", "gm-dialog"], content: `<p>${L("GM.Action.attackAsk")}</p>`, rejectClose: false,
    buttons: [
      { action: "padrao", label: `${L("GM.Action.attack.padrao")}${used.padrao ? ` (${L("GM.Action.spent")})` : ""}`, default: !used.padrao },
      { action: "rapido", label: `${L("GM.Action.attack.rapido")}${(used.rapida && used.padrao) ? ` (${L("GM.Action.spent")})` : ""}`, default: !!used.padrao }
    ]
  }).catch(() => null);
  // The Ataque Padrão strikes with two weapons when there is another one for the other hand
  if (kindOf === "padrao") {
    const { oneHanded } = await import("./weapons.mjs");
    const others = oneHanded(item) ? actor.items.filter(i => (i !== item) && (i.type === "arma") && i.system.dano && oneHanded(i) && !i.getFlag(SYSTEM_ID, "desarmado") && !i.getFlag(SYSTEM_ID, "natural") && !i.getFlag(SYSTEM_ID, "arremessada") && !i.getFlag(SYSTEM_ID, "quebrada")) : [];
    if (others.length && !actor.getFlag(SYSTEM_ID, "criatura")) {
      const v = await DialogV2.wait({
        window: { title: L("GM.Action.secondWeapon") }, classes: ["guerreirosmagicos", "gm-dialog"], content: `<p>${L("GM.Action.secondAsk")}</p>`, rejectClose: false,
        buttons: [...others.slice(0, 5).map(w => ({ action: w.id, label: w.name })), { action: "none", label: L("GM.Action.oneWeapon"), default: true }]
      }).catch(() => null);
      if (v && (v !== "none")) {
        opts.second = v;
        opts.pair = v;
      }
    }
  }
  return kindOf;
}

/* -------------------------------------------- */
/*  Attacks of opportunity                      */
/* -------------------------------------------- */

/** The close weapons someone threatens with (reach 1 or 2, not Vetorial). */
async function meleeWeapons(actor) {
  const { reachSet } = await import("./rolls.mjs");
  return actor.items.filter(i => (i.type === "arma") && i.system.dano && (i.system.disciplina !== "vetorial") && !i.getFlag(SYSTEM_ID, "quebrada") && !i.getFlag(SYSTEM_ID, "arremessada") && (Math.max(...reachSet(i)) <= 3));
}

async function offerOpportunity(doc, from) {
  const combat = game.combat;
  if (!combat?.started || !doc.actor || !combat.combatants.some(c => c.actor === doc.actor)) return;
  const { reachSet, tokenOfActor } = await import("./rolls.mjs");
  if (effectStacks(doc.actor).invisivel) return;
  for (const t of sceneTokens()) {
    const a = t.actor;
    if (!a || !foes(t, doc) || isSummon(a) || !combat.combatants.some(c => c.actor === a)) continue;
    const s = effectStacks(a);
    if (s.inconsciente || s.morto || s.sono || s.sonolento || s.congelado || s.desorientar || s.voador || s.plasma || s.desabilitado) continue;
    const before = squares(t, doc, null, from);
    const after = squares(t, doc);
    const threat = w => { const set = new Set(reachSet(w)); CONFIG.GM?.threatReach?.(a, w, set); return set; };
    const arms = (await meleeWeapons(a)).filter(w => threat(w).has(before) && !threat(w).has(after) && (after > before));
    if (!arms.length || (tokenOfActor(a) === doc)) continue;
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: a }), whisper: owners(a),
      content: `<div class="gm-card gm-card--auto"><header><div><small>${L("GM.Auto.opportunity")}</small><h3>${escape(a.name)}</h3></div></header><p>${F("GM.Action.leftThreat", { foe: escape(doc.name) })}</p>
        <div class="gm-card__buttons">${arms.map(w => `<button type="button" data-gm-action="opportunity" data-actor="${a.uuid}" data-item="${w.id}" data-target="${doc.uuid}"><i class="fa-solid fa-bolt"></i> ${escape(w.name)}</button>`).join("")}</div></div>`,
      flags: { [SYSTEM_ID]: { kind: "weapon", actorUuid: a.uuid } }
    });
  }
}

CHAT_ACTIONS.opportunity = {
  allowed: (message, actor, button) => !!fromUuidSync(button.dataset.actor)?.isOwner,
  run: async (message, button) => {
    const data = message.flags[SYSTEM_ID] ?? {};
    if (data.used?.includes("opportunity")) return null;
    const me = fromUuidSync(button.dataset.actor);
    const item = me?.items.get(button.dataset.item);
    const target = fromUuidSync(button.dataset.target);
    if (!item || !target) return null;
    if (message.canUserModify(game.user, "update")) await message.update({ [`flags.${SYSTEM_ID}.used`]: ["opportunity"] });
    const { rollAttack } = await import("./rolls.mjs");
    return rollAttack(item, { opportunity: true, kind: "oportunidade", targets: [target], anyReach: true });
  }
};

/* -------------------------------------------- */
/*  Agarrar                                     */
/* -------------------------------------------- */

const tokenOf = actor => tokensOf(actor)[0] ?? null;

/** Agarrar (ação padrão): an unarmed hit against the Defesa; the target is held until it breaks free or is let go. */
export async function grapple(actor, { free = false, target = null } = {}) {
  const tok = target ?? [...game.user.targets][0]?.document;
  const mine = tokenOf(actor);
  if (!tok?.actor || (tok.actor === actor)) return ui.notifications.warn(L("GM.Ability.needTarget"));
  if (mine && (squares(mine, tok) > 1)) return ui.notifications.warn(L("GM.Maneuver.outOfReach"));
  if (actor.getFlag(SYSTEM_ID, "agarrando")) return ui.notifications.warn(L("GM.Grab.already"));
  const { attributeValue, critOf, isCritHit } = await import("./rolls.mjs");
  const { beginAction } = await import("./effects.mjs");
  if (!(await beginAction(actor, "ability", { damaging: true, acao: free ? null : "padrao" }))) return null;
  const bonus = actor.system.manaBonus ?? 0;
  const roll = await new Roll(`3d6 + ${attributeValue(actor, "precisao")}${bonus ? ` + ${bonus}` : ""}${actor.system.acerto ? ` + ${actor.system.acerto}` : ""}`).evaluate();
  const crit = critOf(roll, 3).crit;
  const defesa = tok.actor.system.derivados?.defesa ?? 10;
  const hit = isCritHit(crit) || ((crit !== "fumble") && (roll.total >= defesa));
  if (hit) {
    await applyEffect(tok.actor, "agarrado", 1, { source: actor, token: tok, quiet: true, origin: { agarrador: actor.uuid } });
    await write(actor, { [`flags.${SYSTEM_ID}.agarrando`]: tok.actor.uuid });
  }
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }), rolls: [roll],
    content: `<div class="gm-card gm-card--auto"><header><div><small>${L("GM.Grab.title")}</small><h3>${escape(actor.name)} → ${escape(tok.name)}</h3></div></header>
      <p>3d6 + ${L("GM.Attr.precisao")}: <strong>${roll.total}</strong> vs ${L("GM.Derived.defesa")} ${defesa} — <strong>${L(hit ? "GM.Grab.held" : "GM.Roll.miss")}</strong></p>
      ${hit ? `<div class="gm-card__buttons"><button type="button" data-gm-action="grabFree" data-actor="${tok.actor.uuid}"><i class="fa-solid fa-hand-fist"></i> ${F("GM.Grab.break", { name: escape(tok.name) })}</button><button type="button" data-gm-action="grabDrop" data-actor="${actor.uuid}"><i class="fa-solid fa-hand"></i> ${L("GM.Grab.drop")}</button></div>` : ""}</div>`,
    flags: { [SYSTEM_ID]: { kind: "ability", actorUuid: actor.uuid } }
  });
}

/** Let go of whoever is held. */
export async function letGo(actor) {
  const uuid = actor.getFlag(SYSTEM_ID, "agarrando");
  const held = uuid ? fromUuidSync(uuid) : null;
  await write(actor, { [`flags.${SYSTEM_ID}.-=agarrando`]: null });
  if (held) await setStacks(held, "agarrado", 0);
}

CHAT_ACTIONS.grabDrop = {
  allowed: (message, actor, button) => !!fromUuidSync(button.dataset.actor)?.isOwner,
  run: async (message, button) => letGo(fromUuidSync(button.dataset.actor))
};
CHAT_ACTIONS.grabFree = {
  allowed: (message, actor, button) => !!fromUuidSync(button.dataset.actor)?.isOwner,
  run: async (message, button, grabber) => {
    const held = fromUuidSync(button.dataset.actor);
    if (!effectStacks(held).agarrado) return null;
    if (!(await spendTurnAction(held, "padrao", L("GM.Grab.title")))) return null;
    const { attributeValue } = await import("./rolls.mjs");
    const against = await new Roll(`3d6 + ${attributeValue(grabber, "corpo")}`).evaluate();
    await against.toMessage({ speaker: ChatMessage.getSpeaker({ actor: grabber }), flavor: `<span class="gm-flavor">${L("GM.Derived.corpo")} — ${L("GM.Grab.title")}</span>` });
    const { passed } = await resist(held, "corpo", against.total, null, { source: grabber, label: L("GM.Grab.title") });
    if (passed) await letGo(grabber);
    return report([F(passed ? "GM.Grab.freed" : "GM.Grab.stays", { name: who(held), other: who(grabber) })]);
  }
};

/** The unarmed attack: a weapon every character has (3d6 + Precisão, three equal dice, 1d4 + Força). */
export async function unarmed(actor) {
  let item = actor.items.find(i => (i.type === "arma") && i.getFlag(SYSTEM_ID, "desarmado"));
  if (!item) {
    [item] = await actor.createEmbeddedDocuments("Item", [{
      name: L("GM.Grab.unarmed"), type: "arma", img: "icons/skills/melee/unarmed-punch-fist-blue.webp",
      system: { acerto: "3d6 + Precisão", critico: 3, dano: "1d4 + Força", alcance: "1", disciplina: "impacto", tipo: "Impacto", categoria: "leve" },
      flags: { [SYSTEM_ID]: { desarmado: true } }
    }]);
  }
  return item;
}

/* -------------------------------------------- */
/*  The GM's table: rest, scene, milestones, XP */
/* -------------------------------------------- */

/** The characters of the players. */
const party = () => game.actors.filter(a => (a.type === "character") && !isSummon(a) && game.users.some(u => !u.isGM && a.testUserPermission(u, "OWNER")));

const pickActors = list => `<div class="gm-picks">${list.map(a => `<label class="gm-pick"><input type="checkbox" name="a" value="${a.uuid}" checked> ${escape(a.name)}</label>`).join("")}</div>`;
async function askParty(title, extra = "", text = "") {
  const list = party();
  if (!list.length) {
    ui.notifications.warn(L("GM.Table.noParty"));
    return null;
  }
  return DialogV2.prompt({
    window: { title }, classes: ["guerreirosmagicos", "gm-dialog"], content: `${text ? `<p>${text}</p>` : ""}${extra}${pickActors(list)}`, rejectClose: false,
    ok: { label: L("GM.Spell.ok"), callback: (ev, button) => ({
      actors: [...button.form.querySelectorAll("input[name=a]:checked")].map(i => fromUuidSync(i.value)).filter(Boolean),
      n: Number(button.form.elements.n?.value ?? 0) || 0, kind: button.form.elements.kind?.value ?? ""
    }) }
  }).catch(() => null);
}
const tell = (title, lines) => ChatMessage.create({ content: `<div class="gm-card gm-card--auto"><header><div><small>${L("GM.Table.label")}</small><h3>${escape(title)}</h3></div></header><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul></div>` });

/** The sheet and every unlinked token of it on the scenes: the fight may have happened on a token's own copy. */
const copiesOf = actor => {
  const out = [actor];
  if (actor.isToken) return out;
  for (const scene of game.scenes) {
    for (const t of scene.tokens) if ((t.actorId === actor.id) && !t.actorLink && t.actor) out.push(t.actor);
  }
  return out;
};
/** Descanso: every PEV back, Mana and Barreira to zero, and every effect gone (user's rule, 2026-12-14). */
export async function rest(actors) {
  for (const a of actors) {
    for (const c of copiesOf(a)) {
      const fx = c.effects.contents.filter(e => [...(e.statuses ?? [])].some(s => EFFECTS[s]) || e.getFlag(SYSTEM_ID, "stacks")).map(e => e.id);
      if (fx.length) await c.deleteEmbeddedDocuments("ActiveEffect", fx, { gmPiped: true });
      await c.update({ "system.energia.value": c.system.energia.max, "system.mana.value": 0, "system.barreira.value": 0 });
      await syncStates(c);
    }
  }
  if (actors.length) await tell(L("GM.Table.rest"), [F("GM.Table.restDone", { names: actors.map(who).join(", ") })]);
}
/** What a scroll left on the sheet goes at the end of the scene. */
const dropSpent = async actor => {
  const ids = actor.items.filter(i => i.getFlag(SYSTEM_ID, "usoUnico")).map(i => i.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
};
/** Fim de cena (cena, capítulo, fase): PEVs and Areia Divina back, 1 Capital, the abilities and techniques renewed. */
export async function endScene(actors) {
  for (const a of actors.flatMap(copiesOf)) {
    const sys = a.system;
    await dropSpent(a);
    await a.update({
      "system.energia.value": Math.max(sys.energia.value, sys.energia.max),
      "system.capital.value": Math.min(Math.max(sys.capital.max, 1), sys.capital.value + 1),
      [`flags.${SYSTEM_ID}.-=hab`]: null, [`flags.${SYSTEM_ID}.-=tec`]: null
    });
  }
  // The Areia Divina is the party's: back to its maximum
  await refillSand();
  if (actors.length) await tell(L("GM.Table.scene"), [F("GM.Table.sceneDone", { names: actors.map(who).join(", ") })]);
}
async function milestone() {
  const r = await askParty(L("GM.Table.milestone"), `<div class="form-group"><label>${L("GM.Table.fruit")}</label><select name="kind">${Object.entries(FRUITS).map(([k, v]) => `<option value="${k}">${L(v)}</option>`).join("")}</select></div>`, L("GM.Table.milestoneText"));
  if (!r?.actors.length) return;
  // The fruit goes to the inventory; the player eats it there
  const pack = game.packs.get(`${SYSTEM_ID}.frutos`);
  const fruit = (await pack?.getDocuments())?.find(d => d.system.ponto === r.kind);
  if (!fruit) return;
  const data = fruit.toObject();
  delete data._id;
  for (const a of r.actors) await a.createEmbeddedDocuments("Item", [foundry.utils.deepClone(data)]);
  await tell(L("GM.Table.milestone"), [F("GM.Table.milestoneDone", { names: r.actors.map(who).join(", "), point: L(FRUITS[r.kind]) })]);
}
async function giveXP() {
  const r = await askParty(L("GM.Table.xp"), `<div class="form-group"><label>${L("GM.Table.xpAmount")}</label><input type="number" name="n" value="5" step="1"></div>`);
  if (!r?.actors.length || !r.n) return;
  const { log } = await import("./criacao/lock.mjs");
  for (const a of r.actors) await log(a, F("GM.Log.xp", { n: r.n > 0 ? `+${r.n}` : r.n }), { "system.exp.livre": Math.max(0, a.system.exp.livre + r.n) }, {}, "xp");
  await tell(L("GM.Table.xp"), [F("GM.Table.xpDone", { names: r.actors.map(who).join(", "), n: r.n })]);
}
/** A fall: 1d6 for every 3 squares, on the selected tokens. */
async function fall() {
  const tokens = (canvas?.tokens?.controlled ?? []).map(t => t.document).filter(t => t.actor);
  if (!tokens.length) return ui.notifications.warn(L("GM.Table.selectTokens"));
  const n = await DialogV2.prompt({ classes: ["guerreirosmagicos", "gm-dialog"],
    window: { title: L("GM.Table.fall") }, content: `<div class="form-group"><label>${L("GM.Table.fallHow")}</label><input type="number" name="n" value="3" min="1" step="1"></div>`, rejectClose: false,
    ok: { label: L("GM.Spell.ok"), callback: (ev, button) => Number(button.form.elements.n.value) || 0 }
  }).catch(() => 0);
  const dice = Math.floor((n || 0) / 3);
  if (dice < 1) return;
  const lines = [];
  for (const t of tokens) {
    if (CONFIG.GM?.neverFalls?.(t.actor) || effectStacks(t.actor).voador) {
      lines.push(F("GM.Table.fallNone", { name: escape(t.name) }));
      continue;
    }
    const roll = await new Roll(`${dice}d6`).evaluate();
    // Ler o Vento: half of a fall, nothing when it is 3 or less
    const amount = CONFIG.GM?.softFall?.(t.actor) ? ((roll.total <= 3) ? 0 : Math.floor(roll.total / 2)) : roll.total;
    const r = await applyDamage(t.actor, amount, { type: "fisico", source: "other", token: t, quiet: true });
    lines.push(F("GM.Table.fallDone", { name: escape(t.name), n: r.damage ?? roll.total, d: dice }));
  }
  await tell(L("GM.Table.fall"), lines);
}

/** What the GM can do from the top of the Actors directory. */
const TABLE = {
  rest: { icon: "fa-campground", run: async () => { const r = await askParty(L("GM.Table.rest"), "", L("GM.Table.restText")); if (r) await rest(r.actors); } },
  scene: { icon: "fa-flag-checkered", run: async () => { const r = await askParty(L("GM.Table.scene"), "", L("GM.Table.sceneText")); if (r) await endScene(r.actors); } },
  milestone: { icon: "fa-apple-whole", run: milestone },
  xp: { icon: "fa-star", run: giveXP },
  fall: { icon: "fa-person-falling", run: fall }
};

/* -------------------------------------------- */
/*  Experience of the Maestria                  */
/* -------------------------------------------- */

/** Experience that reaches the cost of the next rank turns into it (several ranks at once if it is enough). */
function promote(actor, changes) {
  const exp = changes.system?.exp;
  if (!exp) return [];
  const ups = [];
  for (const key of Object.keys(DISCIPLINE_NAMES)) {
    if (!(key in exp)) continue;
    let value = Number(exp[key]) || 0;
    let grade = foundry.utils.getProperty(changes, `system.maestria.${key}`) ?? actor.system.maestria[key];
    const from = grade;
    for (;;) {
      const next = GRADES[GRADES.indexOf(grade) + 1];
      if (!next || (value < GRADE_XP[next])) break;
      value -= GRADE_XP[next];
      grade = next;
    }
    if (grade !== from) {
      foundry.utils.setProperty(changes, `system.maestria.${key}`, grade);
      exp[key] = value;
      ups.push({ key, from, grade });
    }
  }
  return ups;
}

/* -------------------------------------------- */
/*  Grimoires                                   */
/* -------------------------------------------- */

/** Learn the spell of a grimoire the GM has released. */
export async function learnGrimoire(actor, item) {
  const name = item.system.grimorio;
  if (!name) return null;
  if (!item.getFlag(SYSTEM_ID, "liberado") && !game.user.isGM) return ui.notifications.warn(L("GM.Grimoire.locked"));
  if (actor.items.some(i => (i.type === "magia") && (i.name === name))) return ui.notifications.info(F("GM.Grimoire.known", { name }));
  const pack = game.packs.get(`${SYSTEM_ID}.magias`);
  const entry = pack && (await pack.getIndex()).find(e => e.name === name);
  const spell = entry && await pack.getDocument(entry._id);
  if (!spell) return ui.notifications.warn(F("GM.Grimoire.missing", { name }));
  const data = spell.toObject();
  delete data._id;
  await actor.createEmbeddedDocuments("Item", [data], { gmRule: true });
  return tell(item.name, [F("GM.Grimoire.learned", { name: who(actor), spell: escape(name) })]);
}
export const releaseGrimoire = item => item.setFlag(SYSTEM_ID, "liberado", !item.getFlag(SYSTEM_ID, "liberado"));

/* -------------------------------------------- */
/*  The combat document                         */
/* -------------------------------------------- */

/**
 * The Manutenção (user's rule, 2026-12-08): a phase between two rounds where nobody acts. The last turn of a round
 * ends in it: the round number goes up with nobody's turn (turn null), and the new round's maintenance runs then (the
 * effects act and lose a stack, the zones tick). The round's first turn begins when the GM leaves it.
 */
export const inMaintenance = (combat = game.combat) => !!combat?.started && (combat.round >= 1) && (combat.turn === null) && (combat.turns.length > 0);

class GuerreirosCombat extends Combat {
  /** @override: the end of the last turn goes into the Manutenção; in the Manutenção, "next round" leaves it */
  async nextRound() {
    if (inMaintenance(this)) return this.nextTurn();
    if (!this.started || (this.turn === null)) return super.nextRound();
    const updateData = { round: this.round + 1, turn: null };
    const updateOptions = { direction: 1, worldTime: { delta: this.getTimeDelta(this.round, this.turn, this.round + 1, null) } };
    Hooks.callAll("combatRound", this, updateData, updateOptions);
    await this.update(updateData, updateOptions);
    return this;
  }

  /** Initiative, then Agilidade, then who rolled first. */
  _sortCombatants(a, b) {
    const ia = Number.isNumeric(a.initiative) ? a.initiative : -Infinity;
    const ib = Number.isNumeric(b.initiative) ? b.initiative : -Infinity;
    if (ib !== ia) return ib - ia;
    const agi = c => c.actor?.system?.atributos?.agilidade?.total ?? 0;
    if (agi(b) !== agi(a)) return agi(b) - agi(a);
    const when = c => c.getFlag?.(SYSTEM_ID, "ordem") ?? Infinity;
    if (when(a) !== when(b)) return when(a) - when(b);
    return (a.id > b.id) ? 1 : -1;
  }
}

/* -------------------------------------------- */
/*  Registering                                 */
/* -------------------------------------------- */

export function registerCombat() {
  CONFIG.Combat.documentClass = GuerreirosCombat;
  CONFIG.Combat.initiative = { formula: "3d6 + @atributos.agilidade.total", decimals: 0 };
  CONFIG.queries[`${SYSTEM_ID}.ask`] = data => askHere(data);
  game.settings.register(SYSTEM_ID, "jogadoresExp", {
    name: "GM.XP.setting", hint: "GM.XP.settingHint", scope: "world", config: true, type: Boolean, default: false
  });

  onTrigger("spendAction", async (ok, actor, kind, info) => (ok ? spendTurnAction(actor, actionOf(kind, info), info?.item?.name ?? "") : false));
  onTrigger("attackKind", attackKind);

  // Movement: the action of the turn, the petrifying counter, the one being dragged, the attacks of opportunity
  Hooks.on("preMoveToken", (doc, movement, operation) => {
    if (operation?.gmForced || !doc.actor || !counting(doc.actor)) return;
    const used = usedOf(doc.actor);
    if (effectStacks(doc.actor).atordoado && !used.movimento && ((used.padrao + used.rapida) >= 1)) {
      ui.notifications.warn(F("GM.Action.dazed", { name: doc.actor.name }));
      return false;
    }
  });
  Hooks.on("moveToken", async (doc, movement, operation, user) => {
    const actor = doc.actor;
    if (!actor || operation?.gmForced) return;
    const from = { x: movement?.origin?.x ?? doc.x, y: movement?.origin?.y ?? doc.y };
    // The walk tracker (masteries.mjs) hears the same hook: let it count this step first
    await null;
    if ((user?.isSelf ?? (user === game.user.id)) && counting(actor) && !operation?.gmFree) {
      const used = usedOf(actor);
      const walked = CONFIG.GM?.walked?.(doc) ?? 0;
      const pace = CONFIG.GM?.paceOf?.(doc, actor.system.deslocamento?.value ?? 4, used) ?? (actor.system.deslocamento?.value ?? 4);
      if (!used.movimento) {
        await setUsed(actor, { movimento: 1 });
        await fire("moveAction", actor);
      }
      const most = (pace * 2) + (CONFIG.GM?.runBonus?.(actor) ?? 0);
      if (walked > most) ui.notifications.warn(F("GM.Class.tooFar", { name: doc.name, n: walked, max: most }));
      if (!used.padrao && !usedOf(actor).padrao && (walked > pace)) {
        // Past the deslocamento it is a Corrida: the Padrão became a second movement
        await setUsed(actor, { padrao: 1, corrida: 1 });
        await fire("moveAction", actor);
      }
    }
    if (!isGM()) return;
    await offerOpportunity(doc, from);
    const heldUuid = actor.getFlag(SYSTEM_ID, "agarrando");
    const held = heldUuid ? tokenOf(fromUuidSync(heldUuid)) : null;
    if (held) await held.update({ x: held.x + (doc.x - from.x), y: held.y + (doc.y - from.y) }, { gmForced: true });
  });
  onTrigger("moveAction", async actor => {
    const s = effectStacks(actor);
    if (!s.petrificacao || actor.system.efeitos?.pedra) return;
    const left = (effectOf(actor, "petrificacao")?.getFlag(SYSTEM_ID, "contador") ?? s.petrificacao) - 1;
    if (left <= 0) await setStacks(actor, "petrificacao", 1, { flags: { contador: 0, pedra: true }, suffix: ` (${L("GM.Auto.stone")})` });
    else await setStacks(actor, "petrificacao", left, { flags: { contador: left } });
    await report([F(left <= 0 ? "GM.Auto.petrified" : "GM.Auto.petrifyCount", { name: who(actor), n: left })]);
  });

  // The order the initiatives were rolled in
  let order = 0;
  Hooks.on("preUpdateCombatant", (combatant, changes) => {
    if (Number.isNumeric(changes.initiative) && (combatant.initiative === null)) foundry.utils.setProperty(changes, `flags.${SYSTEM_ID}.ordem`, Date.now() + (order++ / 1000));
  });
  // A new turn gives the actions back: the sheets show it
  Hooks.on("updateCombat", (combat, changed) => {
    if (!("turn" in changed) && !("round" in changed)) return;
    for (const actor of new Set(combat.combatants.map(c => c.actor).filter(Boolean))) if (actor.sheet?.rendered) actor.sheet.render(false);
  });

  // The states of the pools, and the space a size takes
  Hooks.on("updateActor", async (actor, changes) => {
    const sys = changes.system ?? {};
    if (sys.details?.tamanho && isGM() && SIZE_RULES[sys.details.tamanho]) {
      const n = SIZE_RULES[sys.details.tamanho].space;
      if (!actor.isToken) await actor.update({ "prototypeToken.width": n, "prototypeToken.height": n });
      for (const t of tokensOf(actor)) await t.update({ width: n, height: n }, { gmForced: true });
    }
    if (sys.energia || sys.mana || sys.fisicos || sys.magicos) syncStates(actor);
  });
  onTrigger("damaged", actor => syncStates(actor));
  onTrigger("healed", actor => syncStates(actor));
  onTrigger("combatEnd", async combat => {
    for (const actor of new Set(combat.combatants.map(c => c.actor).filter(a => a?.type === "character"))) {
      const changes = { [`flags.${SYSTEM_ID}.-=acoes`]: null };
      if (actor.system.barreira.value) changes["system.barreira.value"] = 0;
      await actor.update(changes);
    }
  });

  // Agarrar ends with the effect or with the one who holds
  Hooks.on("deleteActiveEffect", effect => {
    if (!isGM() || !effect.statuses?.has("agarrado")) return;
    const grabber = effect.getFlag(SYSTEM_ID, "agarrador");
    const actor = grabber ? fromUuidSync(grabber) : null;
    if (actor?.getFlag(SYSTEM_ID, "agarrando")) actor.unsetFlag(SYSTEM_ID, "agarrando");
  });
  onTrigger("keepStack", (keep, actor, id) => {
    if ((id === "agarrado") && effectOf(actor, "agarrado")?.getFlag(SYSTEM_ID, "agarrador")) return true;
    return keep;
  });
  // Who is held only attacks with light weapons; Agarrar Melhorado answers a hit with a free hand or a whip
  onTrigger("weaponGate", (ok, actor, item) => {
    if (!ok || !effectStacks(actor).agarrado || (item.system.categoria === "leve") || item.getFlag(SYSTEM_ID, "desarmado")) return ok;
    ui.notifications.warn(F("GM.Grab.lightOnly", { name: actor.name }));
    return false;
  });
  onTrigger("attackReactions", (html, attacker, results, info) => {
    const item = info.item;
    if ((item?.type !== "arma") || attacker.getFlag(SYSTEM_ID, "agarrando") || !["padrao", "rapido"].includes(info.opts?.kind)) return html;
    if (/desarmado/.test(item.name) ? false : (item.system.duasMaos || /duas[ -]m[aã]os/i.test(item.system.propriedades ?? "")) && !/chicote|flagrum/i.test(item.name)) return html;
    const r = results.find(x => x.hit && x.actor);
    const mine = tokenOf(attacker);
    const tTok = r && tokenOf(r.actor);
    if (!tTok || !mine || ((squares(mine, tTok) > 1) && !/chicote|flagrum/i.test(item.name))) return html;
    return `${html}<button type="button" data-gm-action="grabNow" data-target="${tTok.uuid}"><i class="fa-solid fa-hand-back-fist"></i> ${L("GM.Grab.title")}</button>`;
  });
  CHAT_ACTIONS.grabNow = {
    allowed: (message, actor) => !!actor?.isOwner,
    run: (message, button, actor) => grapple(actor, { free: true, target: fromUuidSync(button.dataset.target) })
  };

  // Experience typed on a sheet: the GM, or the players when the setting lets them; the chat tells it
  Hooks.on("preUpdateActor", (actor, changes, options, userId) => {
    const exp = changes.system?.exp;
    if (!exp || options.gmRule) return;
    if (!game.user.isGM && !options.gmXp && !game.settings.get(SYSTEM_ID, "jogadoresExp")) {
      delete changes.system.exp;
      ui.notifications.warn(L("GM.XP.notAllowed"));
      return;
    }
    const before = foundry.utils.deepClone(actor._source.system.exp ?? {});
    const ups = promote(actor, changes);
    const lines = [];
    for (const [key, value] of Object.entries(exp)) {
      const gain = (Number(value) || 0) - (before[key] ?? 0);
      const up = ups.find(u => u.key === key);
      if (up) lines.push(F("GM.XP.up", { name: who(actor), disc: DISCIPLINE_NAMES[key], from: up.from, to: up.grade }));
      else if (gain && !((key === "livre") && options.gmXp)) lines.push(F("GM.XP.note", { name: who(actor), disc: key === "livre" ? L("GM.XP.free") : DISCIPLINE_NAMES[key], n: gain > 0 ? `+${gain}` : `${gain}` }));
    }
    if (lines.length) tell(L("GM.Table.xp"), lines);
  });

  // The Manutenção shows on the tracker, with the GM's button to leave it
  Hooks.on("renderCombatTracker", (app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!root) return;
    root.querySelector(".gm-maint-banner")?.remove();
    const combat = app.viewed ?? game.combat;
    if (!inMaintenance(combat)) return;
    const banner = document.createElement("div");
    banner.className = "gm-maint-banner";
    banner.innerHTML = `<i class="fa-solid fa-hourglass-half"></i> <strong>${L("GM.Maintenance.banner")}</strong>${game.user.isGM ? `<button type="button"><i class="fa-solid fa-forward-step"></i> ${L("GM.Maintenance.leave")}</button>` : ""}`;
    banner.querySelector("button")?.addEventListener("click", () => combat.nextTurn());
    const list = root.querySelector("ol.combat-tracker, .combat-tracker");
    if (list) list.before(banner);
    else root.prepend(banner);
  });

  // The GM's buttons on the Actors directory
  Hooks.on("renderActorDirectory", (app, html) => {
    if (!game.user.isGM) return;
    const root = html instanceof HTMLElement ? html : html[0];
    const header = root?.querySelector(".directory-header") ?? root;
    if (!header || root.querySelector(".gm-table-actions")) return;
    const bar = document.createElement("div");
    bar.className = "gm-table-actions header-actions action-buttons flexrow";
    for (const [key, t] of Object.entries(TABLE)) {
      const b = document.createElement("button");
      b.type = "button";
      b.innerHTML = `<i class="fa-solid ${t.icon}"></i> ${L(`GM.Table.${key}`)}`;
      b.addEventListener("click", () => t.run());
      bar.append(b);
    }
    header.append(bar);
  });
}
