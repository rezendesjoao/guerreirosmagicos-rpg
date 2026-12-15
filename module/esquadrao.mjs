/**
 * Squads and their units (user's rules, 2026-12-15).
 *
 * Units (flag `unidade` on a creature sheet, chosen in "Monstro"): Mercenário (fights like a Guerreiro Mágico),
 * Familiar (an animal that hides when a fight starts: Oculto ×3), Cimélio and Mímico (objects: Durabilidade in gray
 * instead of Energia Vital; a Cimélio cannot Interpor), Inocente (each source of damage takes exactly 1 point, however
 * big; 0 = unconscious, below 0 = dead).
 *
 * The Squad: a Guerreiro Mágico (a player's character) or whoever has Comandante (a technique or passive of that name,
 * or the Anel do Comandante in the inventory) gathers the allied NPCs next to it, a free action ("Reunir Esquadrão" on
 * the token HUD). While a member stays next to its leader:
 * - it acts in its own initiative; it moves freely around the leader (the walk does not count);
 * - leader and members use Interpor with no Mana cost;
 * - a member may delay its action to just after its leader ("Atrasar ação" on the token HUD).
 * A member that ends away from the leader breaks off (Quebra de Esquadrão); back next to the leader, it is gathered
 * again at the start of the leader's turn. The leader down: the squad goes, unless a member has Comandante (it leads).
 * Kept on the tokens: leader `esquadrao` { membros: [token ids], antigos: [...] }, member `lider` (token id), and the
 * state effect Esquadrão on all of them.
 */
import { SYSTEM_ID, OBJECT_UNITS, UNIT_KINDS } from "./config.mjs";
import { effectStacks } from "./data.mjs";
import { applyEffect, gmOp, onTrigger, registerGMOp, report, setStacks } from "./effects.mjs";
import { adjacent, allies, isNeutral, squares } from "./grid.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const has = (actor, id) => effectStacks(actor)[id] ?? 0;

/** The unit kind of a sheet ("" for none). */
export const unitOf = actor => actor?.getFlag?.(SYSTEM_ID, "unidade") ?? "";
export const isObjectUnit = actor => OBJECT_UNITS.includes(unitOf(actor));

/** A player's Guerreiro Mágico (not a creature, not a unit, not a summon). */
const isWarrior = actor => !!actor && actor.hasPlayerOwner && !actor.getFlag(SYSTEM_ID, "criatura") && !unitOf(actor) && !actor.getFlag(SYSTEM_ID, "summon");
/** Comandante: a technique / passive of that name, or the Anel do Comandante carried. */
export const isCommander = actor => !!actor?.items?.some(i => (plain(i.name) === "comandante") || i.getFlag(SYSTEM_ID, "comandante"));
export const canLead = actor => isWarrior(actor) || isCommander(actor);
/** Down: no longer able to lead. */
const isDown = actor => !actor || (actor.system.energia.value <= 0) || has(actor, "inconsciente") || has(actor, "morto");

const sceneTokens = () => canvas?.scene?.tokens?.contents ?? [];
const tokenById = id => canvas?.scene?.tokens?.get(id) ?? null;
/** The squad a token leads: { membros, antigos }. */
const squadOf = tok => tok?.getFlag(SYSTEM_ID, "esquadrao") ?? null;
/** The leader's token of a member token. */
export const leaderOf = tok => tokenById(tok?.getFlag(SYSTEM_ID, "lider"));
/** Are two tokens in the same squad (one leading the other, or both members of the same leader)? */
export function sameSquad(a, b) {
  if (!a || !b || (a === b)) return false;
  const la = a.getFlag(SYSTEM_ID, "lider"), lb = b.getFlag(SYSTEM_ID, "lider");
  return (la && (la === b.id)) || (lb && (lb === a.id)) || (la && (la === lb));
}
/** Is this token in a squad (as leader with members, or as a member)? */
export const inSquad = tok => !!tok && (!!tok.getFlag(SYSTEM_ID, "lider") || !!squadOf(tok)?.membros?.length);

/* -------------------------------------------- */
/*  The GM's writes                             */
/* -------------------------------------------- */

async function setSquadState(tok, on) {
  if (!tok?.actor) return;
  if (on && !has(tok.actor, "esquadrao")) await applyEffect(tok.actor, "esquadrao", 1, { source: tok.actor, quiet: true });
  if (!on && has(tok.actor, "esquadrao")) await setStacks(tok.actor, "esquadrao", 0);
}

/** Join tokens to a leader's squad. */
async function opJoin(leaderId, ids) {
  const leader = tokenById(leaderId);
  if (!leader) return;
  const s = squadOf(leader) ?? { membros: [], antigos: [] };
  const membros = [...new Set([...s.membros, ...ids])];
  await leader.setFlag(SYSTEM_ID, "esquadrao", { membros, antigos: [...new Set([...(s.antigos ?? []), ...ids])] });
  await setSquadState(leader, true);
  for (const id of ids) {
    const t = tokenById(id);
    if (!t) continue;
    await t.setFlag(SYSTEM_ID, "lider", leaderId);
    await setSquadState(t, true);
  }
}
/** Take a member off (it may come back: it stays among the former ones). */
async function opLeave(memberId, { forget = false } = {}) {
  const t = tokenById(memberId);
  const leader = leaderOf(t);
  if (t) { await t.unsetFlag(SYSTEM_ID, "lider"); await setSquadState(t, false); }
  if (!leader) return;
  const s = squadOf(leader) ?? { membros: [], antigos: [] };
  const membros = s.membros.filter(id => id !== memberId);
  const antigos = forget ? (s.antigos ?? []).filter(id => id !== memberId) : (s.antigos ?? []);
  await leader.setFlag(SYSTEM_ID, "esquadrao", { membros, antigos });
  if (!membros.length) await setSquadState(leader, false);
}
/** Undo a whole squad (the leader decided, or fell with no one to lead). */
async function opDisband(leaderId) {
  const leader = tokenById(leaderId);
  if (!leader) return;
  for (const id of squadOf(leader)?.membros ?? []) {
    const t = tokenById(id);
    if (t) { await t.unsetFlag(SYSTEM_ID, "lider"); await setSquadState(t, false); }
  }
  await leader.unsetFlag(SYSTEM_ID, "esquadrao");
  await setSquadState(leader, false);
}
/** Another leads: the squad passes to a member with Comandante. */
async function opHandOver(leaderId, newId) {
  const leader = tokenById(leaderId);
  const next = tokenById(newId);
  if (!leader || !next) return;
  const ids = (squadOf(leader)?.membros ?? []).filter(id => id !== newId);
  await opDisband(leaderId);
  await next.unsetFlag(SYSTEM_ID, "lider");
  await opJoin(newId, ids.filter(id => adjacent(next, tokenById(id))));
}

/* -------------------------------------------- */
/*  What a player does                          */
/* -------------------------------------------- */

/** The NPCs next to a leader that may join (allies or neutrals, not other players' characters, not foes). */
function candidates(leader) {
  return sceneTokens().filter(t => (t !== leader) && t.actor && !isWarrior(t.actor) && !t.getFlag(SYSTEM_ID, "lider") && !squadOf(t)?.membros?.length
    && (allies(leader, t) || isNeutral(t)) && adjacent(leader, t) && !isDown(t.actor));
}

/** Reunir Esquadrão (free action): pick the adjacent NPCs that join. */
export async function gatherSquad(leader) {
  if (!leader?.actor) return;
  if (!canLead(leader.actor)) return ui.notifications.warn(F("GM.Squad.cantLead", { name: leader.name }));
  if (leader.getFlag(SYSTEM_ID, "lider")) return ui.notifications.warn(F("GM.Squad.isMember", { name: leader.name }));
  const list = candidates(leader);
  if (!list.length) return ui.notifications.warn(L("GM.Squad.noneNear"));
  const picked = await foundry.applications.api.DialogV2.prompt({
    classes: ["guerreirosmagicos", "gm-dialog"], window: { title: L("GM.Squad.gather"), icon: "fa-solid fa-people-group" },
    content: `<p>${L("GM.Squad.gatherText")}</p><div class="gm-picks">${list.map(t => `<label class="gm-pick"><input type="checkbox" name="t" value="${t.id}" checked> ${esc(t.name)}${unitOf(t.actor) ? ` <small>(${esc(UNIT_KINDS[unitOf(t.actor)])})</small>` : ""}</label>`).join("")}</div>`,
    ok: { label: L("GM.Squad.gatherOk"), callback: (ev, button) => [...button.form.querySelectorAll("input[name=t]:checked")].map(i => i.value) }, rejectClose: false
  }).catch(() => null);
  if (!picked?.length) return;
  await gmOp("squadJoin", leader.id, picked);
  const names = picked.map(id => tokenById(id)?.name).filter(Boolean).join(", ");
  return report([F("GM.Squad.gathered", { name: esc(leader.name), names: esc(names) })], L("GM.Squad.title"));
}

/** Desfazer / sair. */
export async function leaveSquad(tok) {
  if (squadOf(tok)?.membros?.length) {
    await gmOp("squadDisband", tok.id);
    return report([F("GM.Squad.released", { name: esc(tok.name) })], L("GM.Squad.title"));
  }
  if (tok.getFlag(SYSTEM_ID, "lider")) {
    await gmOp("squadLeave", tok.id, true);
    return report([F("GM.Squad.left", { name: esc(tok.name) })], L("GM.Squad.title"));
  }
}

/** Atrasar Ação: a member acts right after its leader. */
export async function delayAfterLeader(tok) {
  const leader = leaderOf(tok);
  const combat = game.combat;
  const mine = combat?.combatants.find(c => c.tokenId === tok.id);
  const theirs = combat?.combatants.find(c => c.tokenId === leader?.id);
  if (!leader || !mine || !theirs || (theirs.initiative === null)) return ui.notifications.warn(L("GM.Squad.noDelay"));
  await gmOp("squadDelay", combat.id, mine.id, theirs.initiative - 0.01);
  return report([F("GM.Squad.delayed", { name: esc(tok.name), leader: esc(leader.name) })], L("GM.Squad.title"));
}

/* -------------------------------------------- */
/*  The GM keeps it right                       */
/* -------------------------------------------- */

const isGM = () => game.users.activeGM?.isSelf === true;

/** Who left the side of their leader breaks off; a leader down hands over or ends the squad. */
async function checkSquads() {
  if (!isGM() || !canvas?.scene) return;
  for (const leader of sceneTokens().filter(t => squadOf(t)?.membros?.length)) {
    if (isDown(leader.actor)) {
      const heir = squadOf(leader).membros.map(tokenById).find(t => t?.actor && isCommander(t.actor) && !isDown(t.actor));
      if (heir) {
        await opHandOver(leader.id, heir.id);
        await report([F("GM.Squad.handOver", { name: esc(leader.name), heir: esc(heir.name) })], L("GM.Squad.title"));
      } else {
        await opDisband(leader.id);
        await report([F("GM.Squad.fallen", { name: esc(leader.name) })], L("GM.Squad.title"));
      }
      continue;
    }
    for (const id of [...squadOf(leader).membros]) {
      const t = tokenById(id);
      if (!t) { await opLeave(id, { forget: true }); continue; }
      if (!adjacent(leader, t) || isDown(t.actor)) {
        await opLeave(id);
        await report([F("GM.Squad.broken", { name: esc(t.name), leader: esc(leader.name) })], L("GM.Squad.title"));
      }
    }
  }
}
const checkSoon = foundry.utils.debounce(checkSquads, 250);

/** At the start of a leader's turn, the former members back at its side are gathered again. */
async function regather(combat) {
  if (!isGM()) return;
  const tok = combat.combatant?.token;
  if (!tok || !canLead(tok.actor) || isDown(tok.actor)) return;
  const s = squadOf(tok);
  const back = (s?.antigos ?? []).filter(id => !(s.membros ?? []).includes(id)).map(tokenById)
    .filter(t => t?.actor && !t.getFlag(SYSTEM_ID, "lider") && adjacent(tok, t) && !isDown(t.actor));
  if (!back.length) return;
  await opJoin(tok.id, back.map(t => t.id));
  await report([F("GM.Squad.regathered", { name: esc(tok.name), names: esc(back.map(t => t.name).join(", ")) })], L("GM.Squad.title"));
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

function hudButton(root, cls, icon, label, fn, col = ".col.right") {
  if (root.querySelector(`.${cls}`)) return;
  const b = document.createElement("button");
  b.type = "button";
  b.className = `control-icon ${cls}`;
  b.dataset.tooltip = label;
  b.setAttribute("aria-label", label);
  b.innerHTML = `<i class="${icon}" inert></i>`;
  b.addEventListener("click", ev => { ev.preventDefault(); fn(); });
  root.querySelector(col)?.append(b);
}

export function registerSquads() {
  registerGMOp("squadJoin", opJoin);
  registerGMOp("squadLeave", (id, forget) => opLeave(id, { forget }));
  registerGMOp("squadDisband", opDisband);
  registerGMOp("squadDelay", async (combatId, combatantId, initiative) => {
    await game.combats.get(combatId)?.combatants.get(combatantId)?.update({ initiative });
  });
  CONFIG.GM.sameSquad = sameSquad;
  CONFIG.GM.cantInterpose = actor => unitOf(actor) === "cimelio";

  // Token HUD: gather / undo for whoever may lead; leave and delay for a member
  Hooks.on("renderTokenHUD", (hud, html) => {
    const root = (html instanceof HTMLElement) ? html : html[0];
    const doc = hud.object?.document;
    if (!root || !doc?.actor || !doc.isOwner) return;
    if (canLead(doc.actor) && !doc.getFlag(SYSTEM_ID, "lider")) hudButton(root, "gm-squad", "fa-solid fa-people-group", L("GM.Squad.gather"), () => gatherSquad(doc));
    if (inSquad(doc)) hudButton(root, "gm-squad-off", "fa-solid fa-people-arrows", L(squadOf(doc)?.membros?.length ? "GM.Squad.disband" : "GM.Squad.leave"), () => leaveSquad(doc));
    if (doc.getFlag(SYSTEM_ID, "lider") && game.combat?.started) hudButton(root, "gm-squad-delay", "fa-solid fa-hourglass-half", L("GM.Squad.delay"), () => delayAfterLeader(doc));
  });

  // Moving around the leader is free (the walk does not count while the member ends next to it)
  Hooks.on("preMoveToken", (doc, movement, operation) => {
    const leader = leaderOf(doc);
    if (!leader || !movement?.destination) return;
    const dest = { x: movement.destination.x ?? doc.x, y: movement.destination.y ?? doc.y };
    if (squares(doc, leader, dest) <= 1) operation.gmFree = true;
  });
  Hooks.on("moveToken", () => checkSoon());
  Hooks.on("updateToken", (doc, changes) => { if (("x" in changes) || ("y" in changes)) checkSoon(); });
  Hooks.on("updateActor", (actor, changes) => { if (foundry.utils.hasProperty(changes, "system.energia")) checkSoon(); });
  Hooks.on("createActiveEffect", e => { if (e.statuses?.has("inconsciente") || e.statuses?.has("morto")) checkSoon(); });
  Hooks.on("deleteToken", () => checkSoon());
  Hooks.on("updateCombat", (combat, changes) => { if (("turn" in changes) || ("round" in changes)) regather(combat); });

  // Interpor costs no Mana in a squad; a Cimélio cannot Interpor
  onTrigger("maneuverCost", async (cost, actor, item) => {
    if (plain(item?.name) !== "interpor") return cost;
    const tok = actor?.getActiveTokens?.(false, true)?.[0];
    return (tok && inSquad(tok)) ? 0 : cost;
  });

  // Inocente: each source of damage is 1 point, whatever it was; no reduction makes it 0
  onTrigger("damageIn", async (dmg, actor) => ((unitOf(actor) === "inocente") && (dmg > 0) ? 1 : dmg));
  onTrigger("ignoreRD", async (skip, actor) => skip || (unitOf(actor) === "inocente"));
  onTrigger("damaged", async (actor, dmg, ctx = {}) => {
    if ((unitOf(actor) !== "inocente") || !(dmg > 0)) return;
    const e = ctx.energia ?? actor.system.energia.value;
    if ((e < 0) && !has(actor, "morto")) await applyEffect(actor, "morto", 1, { source: actor, quiet: true });
    else if ((e === 0) && !has(actor, "inconsciente")) await applyEffect(actor, "inconsciente", 1, { source: actor, quiet: true });
  });

  // Familiar: when a fight starts, it shows its true form and hides nearby
  onTrigger("combatStart", async combat => {
    for (const c of combat?.combatants ?? []) {
      const actor = c.actor;
      if (unitOf(actor) !== "familiar") continue;
      await applyEffect(actor, "oculto", 3, { source: actor, token: c.token, quiet: true });
      await report([F("GM.Squad.familiarHides", { name: esc(actor.name) })], UNIT_KINDS.familiar);
    }
  });
}
