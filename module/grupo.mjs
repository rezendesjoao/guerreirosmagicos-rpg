/**
 * The party and the mounts (user's request, 2026-12-14).
 * - Grupo: a button in the Actors directory (GM) gathers the players' characters in a group. Their tokens are
 *   allies (FRIENDLY) for every effect and spell; creatures of the Bestiário are foes (HOSTILE). A button in the token
 *   HUD turns a token from ally to neutral to foe and back to ally. Sides are the tokens' dispositions (grid.mjs reads
 *   them: `allies`/`foes`).
 * - Montaria: a token of a creature of the type Montaria shows "Montar" in its HUD. The rider gets Montado, stands on
 *   the mount and is held by it: it moves (and turns) only inside the mount's space, and goes along when the mount
 *   walks. A flying mount makes its rider Voador too. "Desmontar" (rider's or mount's HUD) lets go.
 */
import { SYSTEM_ID } from "./config.mjs";
import { applyEffect, gmOp, has, registerGMOp, report, setStacks } from "./effects.mjs";
import { hasType, isBeast } from "./monstros-data.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const D = () => CONST.TOKEN_DISPOSITIONS;
const isGM = () => game.users.activeGM?.isSelf === true;

/* -------------------------------------------- */
/*  The group                                   */
/* -------------------------------------------- */

const partyIds = () => game.settings.get(SYSTEM_ID, "grupo") ?? [];
/** Is this actor (or the world actor of a token) in the group? */
export const inParty = actor => !!actor && partyIds().includes(actor.isToken ? actor.token?.actorId ?? actor.id : actor.id);
const isCreature = actor => !!actor?.getFlag?.(SYSTEM_ID, "criatura") && !actor?.getFlag?.(SYSTEM_ID, "summon");

/** Who may join: the characters that are not creatures nor summons. */
const candidates = () => game.actors.filter(a => (a.type === "character") && !isCreature(a) && !a.getFlag(SYSTEM_ID, "summon") && !a.getFlag(SYSTEM_ID, "npc"));

/** "Grupo": choose the characters of the group; they become allies, the Bestiário's creatures foes. */
export async function editParty() {
  if (!game.user.isGM) return null;
  const now = new Set(partyIds());
  const list = candidates().sort((a, b) => (Number(b.hasPlayerOwner) - Number(a.hasPlayerOwner)) || a.name.localeCompare(b.name));
  const content = `<p>${L("GM.Party.text")}</p><div class="gm-picks">${list.map(a => `<label class="gm-pick"><input type="checkbox" name="a" value="${a.id}" ${(now.has(a.id) || (!now.size && a.hasPlayerOwner)) ? "checked" : ""}> ${esc(a.name)}</label>`).join("")}</div>`;
  const picked = await foundry.applications.api.DialogV2.prompt({
    window: { title: L("GM.Party.title"), icon: "fa-solid fa-people-group" }, classes: ["guerreirosmagicos", "gm-dialog"], content,
    ok: { label: L("GM.Party.ok"), callback: (ev, button) => [...button.form.querySelectorAll("input[name=a]:checked")].map(i => i.value) }, rejectClose: false
  }).catch(() => null);
  if (!picked) return null;
  await game.settings.set(SYSTEM_ID, "grupo", picked);
  await applySides();
  ui.notifications.info(F("GM.Party.done", { n: picked.length }));
  return picked;
}

/** Group → FRIENDLY, creatures of the Bestiário → HOSTILE: on the actors' prototypes and on every scene's tokens. */
async function applySides() {
  const side = actor => (inParty(actor) ? D().FRIENDLY : (isCreature(actor) ? D().HOSTILE : null));
  const actors = game.actors.filter(a => { const s = side(a); return (s !== null) && (a.prototypeToken.disposition !== s); });
  if (actors.length) await Actor.updateDocuments(actors.map(a => ({ _id: a.id, "prototypeToken.disposition": side(a) })));
  for (const scene of game.scenes) {
    const ups = scene.tokens.filter(t => t.actor && (side(t.actor) !== null) && (t.disposition !== side(t.actor))).map(t => ({ _id: t.id, disposition: side(t.actor) }));
    if (ups.length) await scene.updateEmbeddedDocuments("Token", ups);
  }
}

/** Ally → neutral → foe → ally, on the token (and the other ones selected with it). */
async function cycleSide(token) {
  const order = [D().FRIENDLY, D().NEUTRAL, D().HOSTILE];
  const i = order.indexOf(token.document.disposition);
  const next = order[(i + 1) % order.length];
  const docs = [...new Set([token, ...canvas.tokens.controlled])].map(t => t.document).filter(d => d.isOwner);
  for (const d of docs) await d.update({ disposition: next });
  ui.notifications.info(F("GM.Party.side", { name: token.document.name, side: L(`GM.Party.sides.${next}`) }));
}

/* -------------------------------------------- */
/*  Mounts                                      */
/* -------------------------------------------- */

const isMount = actor => isBeast(actor) && hasType(actor, "montaria");
/** The token a rider is on (a TokenDocument), or null. */
const mountOf = doc => (doc?.getFlag(SYSTEM_ID, "montaria") ? doc.parent?.tokens.get(doc.getFlag(SYSTEM_ID, "montaria")) ?? null : null);
/** The riders on a mount token. */
const ridersOf = doc => doc?.parent?.tokens.filter(t => t.getFlag(SYSTEM_ID, "montaria") === doc.id) ?? [];
const gridSize = () => canvas.scene?.grid?.size ?? 100;
/** Is a rider rectangle at (x, y) inside its mount's space? */
function insideMount(rider, mount, x, y) {
  const s = gridSize();
  const w = rider.width * s;
  const h = rider.height * s;
  return (x >= mount.x - 1) && (y >= mount.y - 1) && ((x + w) <= (mount.x + (mount.width * s) + 1)) && ((y + h) <= (mount.y + (mount.height * s) + 1));
}

/** "Montar": who rides (a controlled token of this user, else one of the user's tokens in the scene). */
async function mountUp(mountToken) {
  const mount = mountToken.document;
  const mine = canvas.tokens.controlled.map(t => t.document).filter(d => (d !== mount) && d.isOwner && d.actor && !mountOf(d));
  let rider = (mine.length === 1) ? mine[0] : null;
  if (!rider) {
    const pool = (mine.length ? mine : canvas.scene.tokens.filter(d => (d !== mount) && d.isOwner && d.actor && !isMount(d.actor) && !mountOf(d)));
    if (!pool.length) return ui.notifications.warn(L("GM.Mount.noRider"));
    const id = (pool.length === 1) ? pool[0].id : await foundry.applications.api.DialogV2.prompt({
      window: { title: L("GM.Mount.mount") }, classes: ["guerreirosmagicos", "gm-dialog"],
      content: `<p>${L("GM.Mount.who")}</p><div class="gm-picks">${pool.map((d, i) => `<label class="gm-pick"><input type="radio" name="r" value="${d.id}" ${i ? "" : "checked"}> ${esc(d.name)}</label>`).join("")}</div>`,
      ok: { label: L("GM.Mount.mount"), callback: (ev, button) => button.form.querySelector("input[name=r]:checked")?.value }, rejectClose: false
    }).catch(() => null);
    rider = pool.find(d => d.id === id);
  }
  if (!rider) return null;
  if (ridersOf(mount).length >= Math.max(1, mount.width * mount.height - 1)) return ui.notifications.warn(L("GM.Mount.full"));
  return gmOp("mountUp", rider.uuid, mount.uuid);
}
async function dismount(riderDoc) { return gmOp("dismount", riderDoc.uuid); }

/** The mount's flight passes to its riders. */
async function syncFlight(mountDoc) {
  const flying = !!has(mountDoc.actor, "voador");
  for (const r of ridersOf(mountDoc)) {
    const a = r.actor;
    if (!a) continue;
    if (flying && !has(a, "voador")) {
      await applyEffect(a, "voador", 1, { source: mountDoc.actor, quiet: true });
      await r.setFlag(SYSTEM_ID, "voadorMontaria", true);
    } else if (!flying && r.getFlag(SYSTEM_ID, "voadorMontaria")) {
      await setStacks(a, "voador", 0);
      await r.unsetFlag(SYSTEM_ID, "voadorMontaria");
    }
  }
}

function registerMountOps() {
  registerGMOp("mountUp", async (riderUuid, mountUuid) => {
    const rider = await fromUuid(riderUuid);
    const mount = await fromUuid(mountUuid);
    if (!rider || !mount || (rider.parent !== mount.parent)) return;
    const s = mount.parent.grid.size;
    // The first free cell of the mount's space (top-left first)
    const taken = ridersOf(mount).map(r => `${r.x},${r.y}`);
    let spot = { x: mount.x, y: mount.y };
    for (let r = 0; r < mount.height; r++) for (let c = 0; c < mount.width; c++) {
      const p = { x: mount.x + (c * s), y: mount.y + (r * s) };
      if (!taken.includes(`${p.x},${p.y}`)) { spot = p; r = mount.height; break; }
    }
    await rider.update({ ...spot, sort: (mount.sort ?? 0) + 1, elevation: mount.elevation, [`flags.${SYSTEM_ID}.montaria`]: mount.id }, { gmForced: true, animate: true });
    if (rider.actor) {
      await rider.actor.update({ [`flags.${SYSTEM_ID}.montadoEm`]: mount.uuid });
      if (!has(rider.actor, "montado")) await applyEffect(rider.actor, "montado", 1, { source: mount.actor, quiet: true });
    }
    await syncFlight(mount);
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ token: rider }), content: `<div class="gm-card gm-card--auto"><p>${F("GM.Mount.mounted", { name: `<strong>${esc(rider.name)}</strong>`, mount: `<strong>${esc(mount.name)}</strong>` })}</p></div>` });
  });
  registerGMOp("dismount", async riderUuid => {
    const rider = await fromUuid(riderUuid);
    if (!rider) return;
    const mount = mountOf(rider);
    const s = rider.parent.grid.size;
    if (rider.actor) {
      if (rider.getFlag(SYSTEM_ID, "voadorMontaria")) await setStacks(rider.actor, "voador", 0);
      await setStacks(rider.actor, "montado", 0);
      await rider.actor.update({ [`flags.${SYSTEM_ID}.-=montadoEm`]: null });
    }
    const changes = { [`flags.${SYSTEM_ID}.-=montaria`]: null, [`flags.${SYSTEM_ID}.-=voadorMontaria`]: null };
    if (mount) {
      // Down beside the mount, on a free cell
      const busy = (x, y) => rider.parent.tokens.some(t => (t !== rider) && (x < t.x + (t.width * s)) && (x + (rider.width * s) > t.x) && (y < t.y + (t.height * s)) && (y + (rider.height * s) > t.y));
      const around = [];
      for (let r = -1; r <= mount.height; r++) for (let c = -1; c <= mount.width; c++) {
        if ((r >= 0) && (r < mount.height) && (c >= 0) && (c < mount.width)) continue;
        around.push({ x: mount.x + (c * s), y: mount.y + (r * s) });
      }
      const spot = around.find(p => !busy(p.x, p.y));
      if (spot) Object.assign(changes, spot, { elevation: 0 });
    }
    await rider.update(changes, { gmForced: true, animate: true });
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ token: rider }), content: `<div class="gm-card gm-card--auto"><p>${F("GM.Mount.dismounted", { name: `<strong>${esc(rider.name)}</strong>` })}</p></div>` });
  });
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

/** Call during the `init` hook. */
export function registerParty() {
  game.settings.register(SYSTEM_ID, "grupo", { scope: "world", config: false, type: Array, default: [] });
  registerMountOps();

  // A token placed: the group's are allies, the Bestiário's creatures foes
  Hooks.on("preCreateToken", (token, data, options) => {
    const actor = token.actor;
    if (!actor || options?.keepSide) return;
    if (inParty(actor)) token.updateSource({ disposition: D().FRIENDLY });
    else if (isCreature(actor)) token.updateSource({ disposition: D().HOSTILE });
  });

  // The Actors directory: "Grupo"
  Hooks.on("renderActorDirectory", (app, html) => {
    if (!game.user.isGM) return;
    const root = (html instanceof HTMLElement) ? html : html[0];
    const bar = root?.querySelector(".gm-table-actions");
    if (!bar || bar.querySelector("[data-gm-party]")) return;
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.gmParty = "1";
    b.dataset.tooltip = L("GM.Party.tip");
    b.innerHTML = `<i class="fa-solid fa-people-group"></i> ${L("GM.Party.button")}`;
    b.addEventListener("click", () => editParty());
    bar.append(b);
  });

  // Token HUD: the side, and Montar / Desmontar
  Hooks.on("renderTokenHUD", (hud, html) => {
    const root = (html instanceof HTMLElement) ? html : html[0];
    const token = hud.object;
    const doc = token?.document;
    if (!root || !doc) return;
    if (doc.isOwner) {
      const d = doc.disposition;
      const icon = (d === D().FRIENDLY) ? "fa-solid fa-handshake" : ((d === D().HOSTILE) ? "fa-solid fa-skull-crossbones" : "fa-solid fa-scale-balanced");
      hudButton(root, "gm-side", icon, F("GM.Party.sideTip", { side: L(`GM.Party.sides.${d}`) }), () => cycleSide(token), ".col.left");
    }
    if (mountOf(doc) && doc.isOwner) hudButton(root, "gm-dismount", "fa-solid fa-person-walking-arrow-right", L("GM.Mount.dismount"), () => dismount(doc));
    else if (isMount(doc.actor)) {
      const mine = ridersOf(doc).filter(r => r.isOwner);
      if (mine.length) hudButton(root, "gm-dismount", "fa-solid fa-person-walking-arrow-right", L("GM.Mount.dismount"), () => Promise.all(mine.map(dismount)));
      else hudButton(root, "gm-mount", "fa-solid fa-horse", L("GM.Mount.mount"), () => mountUp(token));
    }
  });

  // A rider may drive its mount (user's request, 2026-12-15): moving the rider out of the mount's space moves the
  // mount along by the same steps (the rider's own walk, with the +2 of Montado, is what counts); inside the space it
  // only shifts in the saddle. The other riders go along with the mount.
  Hooks.on("moveToken", async (doc, movement, operation) => {
    if (!isGM() || operation?.gmForced) return;
    const mount = mountOf(doc);
    if (!mount) return;
    const from = movement.origin ?? {};
    const to = movement.destination ?? {};
    const dx = (to.x ?? doc.x) - (from.x ?? doc.x);
    const dy = (to.y ?? doc.y) - (from.y ?? doc.y);
    if ((!dx && !dy) || insideMount(doc, mount, to.x ?? doc.x, to.y ?? doc.y)) return;
    await mount.update({ x: mount.x + dx, y: mount.y + dy }, { gmForced: true, animate: true, riderDrive: doc.id });
    await report([F("GM.Mount.driven", { name: `<strong>${esc(doc.name)}</strong>`, mount: `<strong>${esc(mount.name)}</strong>` })], L("GM.Mount.mount"));
  });

  // The mount walks: its riders go along, by as much as it moved (by the active GM); the one driving is already there
  Hooks.on("moveToken", async (doc, movement, operation) => {
    if (!isGM()) return;
    const riders = ridersOf(doc).filter(r => r.id !== operation?.riderDrive);
    if (!riders.length) return;
    const from = movement.origin ?? {};
    const to = movement.destination ?? {};
    const dx = (to.x ?? doc.x) - (from.x ?? doc.x);
    const dy = (to.y ?? doc.y) - (from.y ?? doc.y);
    if (!dx && !dy && ((to.elevation ?? doc.elevation) === (from.elevation ?? doc.elevation))) return;
    const ups = riders.map(r => ({ _id: r.id, x: r.x + dx, y: r.y + dy, elevation: to.elevation ?? doc.elevation }));
    await doc.parent.updateEmbeddedDocuments("Token", ups, { gmForced: true, animate: true });
  });

  // A mount that takes off or lands takes its riders along; a mount that goes away drops them
  const flight = effect => {
    if (!isGM() || !effect.statuses?.has("voador") || !(effect.parent instanceof Actor)) return;
    for (const t of effect.parent.getActiveTokens(false, true)) if (ridersOf(t).length) syncFlight(t);
  };
  Hooks.on("createActiveEffect", flight);
  Hooks.on("deleteActiveEffect", flight);
  Hooks.on("deleteToken", async doc => {
    if (!isGM()) return;
    for (const r of ridersOf(doc)) await GM_DISMOUNT(r);
  });
}
const GM_DISMOUNT = rider => gmOp("dismount", rider.uuid);
