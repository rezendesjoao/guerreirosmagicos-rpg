/**
 * Trading between players (user's request, 2026-12-08): a window to hand items (and Zodia) to another player's
 * character, open only while the two tokens are adjacent (distance 1: the diagonal does not count). The giver picks
 * what goes and how many; the active GM moves the items (the receiver's sheet is not the giver's), checks the
 * adjacency again and tells the chat.
 */
import { SYSTEM_ID } from "./config.mjs";
import { gmOp, registerGMOp } from "./effects.mjs";
import { adjacent, tokensOf } from "./grid.mjs";
import { logItem } from "./criacao/lock.mjs";

const { DialogV2 } = foundry.applications.api;
const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** A character played by someone (not the GM). */
const isPlayerCharacter = actor => (actor?.type === "character") && game.users.some(u => !u.isGM && actor.testUserPermission(u, "OWNER"));
/** What can be handed over: objects and held weapons (not the unarmed attack, not a natural weapon). */
const givable = item => (item.type === "objeto") || ((item.type === "arma") && !item.getFlag(SYSTEM_ID, "desarmado") && !item.getFlag(SYSTEM_ID, "natural"));

/** The players' characters whose token stands next to one of this actor's tokens. */
export function tradePartners(actor) {
  const mine = tokensOf(actor);
  if (!mine.length) return [];
  const out = new Map();
  for (const t of canvas.scene?.tokens ?? []) {
    const other = t.actor;
    if (!other || (other === actor) || !isPlayerCharacter(other)) continue;
    if (mine.some(m => adjacent(m, t))) out.set(other.uuid, other);
  }
  return [...out.values()];
}
const stillAdjacent = (a, b) => tokensOf(a).some(m => tokensOf(b).some(t => adjacent(m, t)));

/** Open the trade window of an actor (its owner). */
export async function openTrade(actor) {
  if (!actor?.isOwner) return null;
  const partners = tradePartners(actor);
  if (!partners.length) return ui.notifications.warn(L("GM.Trade.noneAdjacent"));
  const items = actor.items.filter(givable).sort((a, b) => a.name.localeCompare(b.name));
  if (!items.length && !(actor.system.zodia > 0)) return ui.notifications.warn(L("GM.Trade.nothing"));
  const rows = items.map(i => {
    const q = (i.type === "objeto") ? (i.system.quantidade ?? 1) : 1;
    return `<label class="gm-trade__row"><img src="${esc(i.img)}" alt=""><span>${esc(i.name)} <small>(${q})</small></span>
      <input type="number" name="i.${i.id}" value="0" min="0" max="${q}" step="1"></label>`;
  }).join("");
  const content = `<div class="gm-trade">
    <div class="form-group"><label>${L("GM.Trade.to")}</label><select name="to">${partners.map(p => `<option value="${p.uuid}">${esc(p.name)}</option>`).join("")}</select></div>
    <p class="hint">${L("GM.Trade.hint")}</p>
    <div class="gm-trade__list">${rows || `<p class="gm-empty">${L("GM.Trade.noItems")}</p>`}</div>
    <div class="form-group"><label>${L("GM.Zodia.label")} <small>(${actor.system.zodia ?? 0})</small></label><input type="number" name="zodia" value="0" min="0" max="${Math.max(0, actor.system.zodia ?? 0)}" step="1"></div>
  </div>`;
  const answer = await DialogV2.prompt({
    window: { title: F("GM.Trade.title", { name: actor.name }), icon: "fa-solid fa-right-left" }, classes: ["guerreirosmagicos", "gm-dialog"],
    position: { width: 460 }, content, rejectClose: false,
    ok: {
      label: L("GM.Trade.give"), icon: "fa-solid fa-hand-holding-heart",
      callback: (ev, button) => {
        const f = button.form.elements;
        const list = items.map(i => ({ id: i.id, n: Math.max(0, Math.floor(Number(f[`i.${i.id}`]?.value) || 0)) })).filter(x => x.n > 0);
        return { to: f.to.value, list, zodia: Math.max(0, Math.floor(Number(f.zodia.value) || 0)) };
      }
    }
  }).catch(() => null);
  if (!answer || (!answer.list.length && !answer.zodia)) return null;
  return gmOp("tradeGive", actor.uuid, answer.to, answer.list, answer.zodia);
}

/** The GM moves what was given: the items (merged with an object of the same name), the Zodia, and tells it. */
async function tradeGive(fromUuid, toUuid, list, zodia) {
  const from = await fromUuid(fromUuid);
  const to = await fromUuid(toUuid);
  if (!from || !to) return false;
  // (checked here only when this GM looks at the scene where they stand; the giver's side checked it already)
  if (tokensOf(from).length && tokensOf(to).length && !stillAdjacent(from, to)) {
    ui.notifications.warn(L("GM.Trade.noneAdjacent"));
    return false;
  }
  const given = [];
  for (const { id, n } of list) {
    const item = from.items.get(id);
    if (!item || !givable(item)) continue;
    const have = (item.type === "objeto") ? (item.system.quantidade ?? 1) : 1;
    const k = Math.min(n, have);
    if (k < 1) continue;
    const same = (item.type === "objeto") && to.items.find(i => (i.type === "objeto") && (i.name === item.name) && !i.getFlag(SYSTEM_ID, "pergaminho"));
    if (same && !item.getFlag(SYSTEM_ID, "pergaminho")) await same.update({ "system.quantidade": (same.system.quantidade ?? 1) + k }, { gmRule: true });
    else {
      const data = item.toObject();
      delete data._id;
      if (item.type === "objeto") data.system.quantidade = k;
      await to.createEmbeddedDocuments("Item", [data], { gmRule: true });
    }
    if ((item.type === "objeto") && (have > k)) await item.update({ "system.quantidade": have - k }, { gmRule: true });
    else await item.delete({ gmRule: true });
    given.push(`${k > 1 ? `${k}× ` : ""}${esc(item.name)}`);
  }
  const coins = Math.min(zodia, Math.max(0, from.system.zodia ?? 0));
  if (coins) {
    await from.update({ "system.zodia": from.system.zodia - coins }, { gmRule: true });
    await to.update({ "system.zodia": (to.system.zodia ?? 0) + coins }, { gmRule: true });
    given.push(F("GM.Trade.coins", { n: coins }));
  }
  if (!given.length) return false;
  const what = given.join(", ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  await logItem(from, F("GM.Log.itemGave", { what, to: to.name }));
  await logItem(to, F("GM.Log.itemGot", { what, from: from.name }));
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: from }),
    content: `<div class="gm-card gm-card--auto"><header><div><small>${L("GM.Trade.label")}</small><h3>${esc(from.name)} → ${esc(to.name)}</h3></div></header><p>${F("GM.Trade.done", { from: esc(from.name), to: esc(to.name), what: given.join(", ") })}</p></div>`
  });
  return true;
}

/** Call during the `init` hook. */
export function registerTrade() {
  registerGMOp("tradeGive", tradeGive);
}
