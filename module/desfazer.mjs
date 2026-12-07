/**
 * Undo, for the GM only (user's request, 2026-12-07: "caso alguém dê alvo errado"). The GM's client keeps a picture of
 * every character (its data, items and effects) and, whenever one changes — whoever changed it, the GM or a player —
 * stores the picture from before. Changes that come close together (less than 1.5 s apart: an attack's damage, its
 * effects, the Mana it gave) make one action. "Desfazer" puts every character the last action touched back as it was
 * before it: Energia Vital, Mana, Barreira, effects and their stacks, items spent or made, flags. Token positions,
 * zones, summons and chat cards are not undone. Up to 30 actions are kept; the button is in the token action bar, in
 * the Actors directory and on Ctrl+Shift+Z.
 */
import { SYSTEM_ID } from "./config.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);

const GAP = 1500;
const KEEP = 30;
/** uuid → the actor's data as it is now. */
const pictures = new Map();
/** [{ start, last, before: Map(uuid → picture), names: Set }] */
const actions = [];
let restoring = false;

const picture = actor => {
  const data = actor.toObject();
  delete data._stats;
  return data;
};
const remember = actor => { if (actor?.uuid) pictures.set(actor.uuid, picture(actor)); };
const changed = () => Hooks.callAll("gmUndoChanged");

/** Everything on the canvas and in the world, as it stands. */
function rememberAll() {
  for (const a of game.actors ?? []) remember(a);
  for (const t of canvas?.scene?.tokens ?? []) if (t.actor && !t.actorLink) remember(t.actor);
}

/** An actor changed: what it was goes to the current action (or a new one). */
function record(actor) {
  if (!game.user.isGM || restoring || !actor?.uuid || (actor.type !== "character")) return;
  const before = pictures.get(actor.uuid);
  remember(actor);
  if (!before) return;
  const now = Date.now();
  let action = actions.at(-1);
  if (!action || ((now - action.last) > GAP)) {
    action = { start: now, last: now, before: new Map(), names: new Set() };
    actions.push(action);
    if (actions.length > KEEP) actions.shift();
  }
  action.last = now;
  if (!action.before.has(actor.uuid)) action.before.set(actor.uuid, before);
  action.names.add(actor.name);
  changed();
}

export const canUndo = () => game.user.isGM && actions.length > 0;

/** What the button would undo. */
export function undoLabel() {
  const a = actions.at(-1);
  if (!a) return L("GM.Undo.nothing");
  const when = new Date(a.start).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return F("GM.Undo.tip", { names: [...a.names].join(", "), when });
}

/** Strip what never matters when comparing two embedded documents. */
const bare = d => {
  const c = foundry.utils.deepClone(d);
  delete c._stats;
  return JSON.stringify(c);
};

/** Keys that exist now but not in the picture become deletions in `out` ("-=key": null), at every depth. */
function dropNew(is, was, out) {
  for (const [k, v] of Object.entries(is ?? {})) {
    if (!(k in (was ?? {}))) out[`-=${k}`] = null;
    else if (v && (typeof v === "object") && !Array.isArray(v) && was[k] && (typeof was[k] === "object") && !Array.isArray(was[k])) {
      const inner = out[k] ?? {};
      dropNew(v, was[k], inner);
      if (!foundry.utils.isEmpty(inner)) out[k] = inner;
    }
  }
}

/** Put one actor back as the picture shows it. */
async function restore(uuid, data) {
  const actor = fromUuidSync(uuid);
  if (!actor) return false;
  const opts = { gmUndo: true, gmPiped: true, gmRule: true, gmForced: true };
  // What differs, plus the keys that did not exist before ("-=key"); a non-recursive update breaks on token actors
  const now = actor.toObject();
  const changes = {};
  for (const part of ["system", "flags"]) {
    const was = data[part] ?? {};
    const is = now[part] ?? {};
    const diff = foundry.utils.diffObject(is, was);
    dropNew(is, was, diff);
    if (!foundry.utils.isEmpty(diff)) changes[part] = diff;
  }
  if (!foundry.utils.isEmpty(changes)) await actor.update(changes, opts);
  for (const [kind, list] of [["ActiveEffect", data.effects ?? []], ["Item", data.items ?? []]]) {
    const coll = (kind === "Item") ? actor.items : actor.effects;
    const want = new Map(list.map(d => [d._id, d]));
    const gone = coll.filter(d => !want.has(d.id) || (bare(d.toObject()) !== bare(want.get(d.id)))).map(d => d.id);
    if (gone.length) await actor.deleteEmbeddedDocuments(kind, gone, { ...opts });
    const back = list.filter(d => !coll.has(d._id));
    if (back.length) await actor.createEmbeddedDocuments(kind, back, { ...opts, keepId: true });
  }
  return true;
}

/** Undo the last action. */
export async function undoLast() {
  if (!game.user.isGM) return ui.notifications.warn(L("GM.Undo.gmOnly"));
  const action = actions.pop();
  if (!action) return ui.notifications.info(L("GM.Undo.nothing"));
  restoring = true;
  const names = [];
  try {
    for (const [uuid, data] of action.before) if (await restore(uuid, data)) names.push(data.name);
  } catch(err) {
    console.error(`${SYSTEM_ID} | undo`, err);
    ui.notifications.error(L("GM.Undo.failed"));
  } finally {
    // The writes of the undo itself are not an action; the pictures follow what is now there
    await new Promise(r => setTimeout(r, 300));
    for (const uuid of action.before.keys()) {
      const a = fromUuidSync(uuid);
      if (a) remember(a);
    }
    restoring = false;
    changed();
  }
  if (names.length) {
    await ChatMessage.create({
      content: `<div class="gm-card gm-card--auto"><header><div><small>${L("GM.Undo.label")}</small><h3>${L("GM.Undo.title")}</h3></div></header><p>${F("GM.Undo.done", { names: names.map(n => `<strong>${foundry.utils.escapeHTML(n)}</strong>`).join(", ") })}</p></div>`,
      whisper: game.users.filter(u => u.isGM).map(u => u.id)
    });
  }
  return names;
}

/** Call during the `init` hook. */
export function registerUndo() {
  Hooks.once("ready", () => { if (game.user.isGM) rememberAll(); });
  Hooks.on("canvasReady", () => { if (game.user.isGM) rememberAll(); });
  Hooks.on("createActor", actor => { if (game.user.isGM) remember(actor); });
  Hooks.on("createToken", token => { if (game.user.isGM && token.actor) remember(token.actor); });
  Hooks.on("updateActor", (actor, changes, options) => { if (!options?.gmUndo) record(actor); });
  for (const hook of ["createItem", "updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
    Hooks.on(hook, (doc, ...rest) => {
      const options = (hook.startsWith("update") ? rest[1] : rest[0]) ?? {};
      if (!options.gmUndo && (doc.parent instanceof Actor)) record(doc.parent);
    });
  }
  game.keybindings.register(SYSTEM_ID, "undo", {
    name: "GM.Undo.key", hint: "GM.Undo.keyHint", restricted: true,
    editable: [{ key: "KeyZ", modifiers: ["Control", "Shift"] }],
    onDown: () => { undoLast(); return true; }
  });
}
