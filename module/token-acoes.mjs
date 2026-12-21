/**
 * The action bar of the selected token (user's request, 2026-12-07), in the manner of the "Token Action HUD": with one
 * token of a character under control, a bar near the bottom of the screen holds its options — the weapons, the
 * unarmed attack and Agarrar, the spells, the usable techniques and the Mana maneuvers. A click does what the button
 * of the sheet does (`item.use()`, `unarmed`, `grapple`). Only the actor's owners (and the GM) see it. It takes the
 * place of Foundry's macro hotbar, which styles/token-acoes.css hides (user's request, 2026-12-07).
 */
import { SYSTEM_ID, bySpellOrder } from "./config.mjs";
import { grapple, unarmed } from "./combat.mjs";
import { maneuversView } from "./maneuvers.mjs";
import { techniquesView } from "./masteries.mjs";
import { abilitiesView, useAbility } from "./abilities.mjs";
import { isProduct, productInfo } from "./alchemy.mjs";
import { openTrade, tradePartners } from "./troca.mjs";
import { AlchemyBench } from "./alquimia-bancada.mjs";
import { spendSand, sandPool } from "./divindades.mjs";
import { previewTooltip } from "./previa.mjs";
import { spellTip } from "./rolls.mjs";
import { handsOf } from "./weapons.mjs";
import { canUndo, undoLast, undoLabel } from "./desfazer.mjs";

const L = key => game.i18n.localize(key);
const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
/** A tooltip from a description that may be HTML. */
const plain = html => String(html ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 400);

/** The bar's element, made once. */
let bar = null;
/** The actor it shows, and the group the user pinned open. */
let shown = null;
let pinned = null;

/** The one controlled token whose actor this user may act for, or null. */
function currentActor() {
  const controlled = canvas?.ready ? canvas.tokens.controlled : [];
  if (controlled.length !== 1) return null;
  const actor = controlled[0].actor;
  return (actor?.type === "character") && actor.isOwner ? actor : null;
}

/** The groups of the bar: [{ id, label, icon, actions: [{ action, id, name, img, tip, cls }] }]. */
async function groupsOf(actor) {
  const items = type => actor.items.filter(i => i.type === type).sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
  const weapons = items("arma").filter(i => !i.getFlag(SYSTEM_ID, "desarmado")).map(w => {
    const s = w.system;
    const broken = w.getFlag(SYSTEM_ID, "quebrada") || w.getFlag(SYSTEM_ID, "descarregada") || w.getFlag(SYSTEM_ID, "arremessada");
    const held = handsOf(actor).includes(w.id);
    return { action: "item", id: w.id, name: w.name, img: w.img, tip: previewTooltip(w), html: true, cls: [broken && "is-poor", held && "is-armed"].filter(Boolean).join(" ") };
  });
  const attacks = [
    ...weapons,
    { action: "unarmed", name: L("GM.Grab.unarmed"), img: "icons/skills/melee/unarmed-punch-fist-blue.webp", tip: "1d4 + Força" },
    { action: "grapple", name: L("GM.Grab.title"), img: "icons/skills/melee/hand-grip-staff-blue.webp", tip: L("GM.TokenActions.grappleTip") }
  ];
  const spells = items("magia").sort(bySpellOrder).map(m => ({
    action: "item", id: m.id, name: m.name, img: m.img, cls: `gm-arc gm-arc--${m.system.arcano}`, html: true, tipClass: "gm-spell-tip",
    tip: `${spellTip(m)}<hr><small>${L("GM.TokenActions.rightChat")}</small>`
  }));
  const techniques = techniquesView(actor).filter(t => t.active).map(t => ({
    action: "item", id: t.id, name: t.name, img: actor.items.get(t.id)?.img, cls: [t.armed && "is-armed", !t.ready && "is-poor"].filter(Boolean).join(" "),
    tip: t.art ? [t.why, plain(t.tip)].filter(Boolean).join(" · ") : [t.kindLabel, t.costLabel, plain(t.tip)].filter(Boolean).join(" · ")
  }));
  // The abilities of the heritage that are used by a click (user's request, 2026-12-08: the players did not see them)
  const abilities = abilitiesView(actor).filter(a => a.usable).map(a => ({
    action: "ability", id: a.id, name: a.name, img: "icons/magic/symbols/runes-star-pentagon-blue.webp", cls: a.ready ? "" : "is-poor",
    tip: [a.kindLabel, a.state, a.text].filter(Boolean).join(" · ")
  }));
  const maneuvers = (await maneuversView(actor)).flatMap(g => g.list).map(m => ({
    action: "item", id: m.id, name: m.name, img: actor.items.get(m.id)?.img, cls: [m.armed && "is-armed", m.poor && "is-poor"].filter(Boolean).join(" "),
    tip: m.tip, html: true
  }));
  // Usar item: the consumables (alchemy products, scrolls, improvised items), the alchemy bench and the Areia Divina
  const usable = items("objeto").filter(o => isProduct(o) || o.getFlag(SYSTEM_ID, "pergaminho") || o.getFlag(SYSTEM_ID, "improvisado")).map(o => ({
    action: "item", id: o.id, name: `${o.name}${(o.system.quantidade ?? 1) > 1 ? ` ×${o.system.quantidade}` : ""}`, img: o.img,
    tip: productInfo(o)?.text || plain(o.system.descricao) || L("GM.TokenActions.useItem"), color: productInfo(o)?.color
  }));
  const sand = sandPool();
  const things = [
    ...usable,
    ...(tradePartners(actor).length ? [{ action: "trade", name: L("GM.Trade.open"), img: "icons/skills/social/trading-justice-scale-yellow.webp", tip: L("GM.Trade.tip") }] : []),
    { action: "bench", name: L("GM.Bench.title"), img: "icons/tools/laboratory/mortar-powder-green.webp", tip: L("GM.Bench.tip") },
    { action: "sand", name: `${L("GM.Areia.label")} (${sand.value}/${sand.max})`, img: "icons/commodities/materials/bowl-powder-gold.webp", tip: L("GM.Areia.spendTip"), cls: sand.value ? "" : "is-poor" }
  ];
  return [
    { id: "attacks", label: L("GM.TokenActions.attacks"), icon: "fa-solid fa-hand-fist", actions: attacks },
    { id: "spells", label: L("GM.TokenActions.spells"), icon: "fa-solid fa-wand-sparkles", actions: spells },
    { id: "abilities", label: L("GM.TokenActions.abilities"), icon: "fa-solid fa-dna", actions: abilities },
    { id: "techniques", label: L("GM.TokenActions.techniques"), icon: "fa-solid fa-star", actions: techniques },
    { id: "maneuvers", label: L("GM.TokenActions.maneuvers"), icon: "fa-solid fa-bolt", actions: maneuvers },
    { id: "items", label: L("GM.TokenActions.items"), icon: "fa-solid fa-flask", actions: things }
  ].filter(g => g.actions.length);
}

/** Draws the bar for the actor of the selected token, or hides it. */
async function render() {
  const actor = currentActor();
  if (!actor) {
    shown = null;
    if (bar) bar.hidden = true;
    return;
  }
  if (actor !== shown) pinned = null;
  shown = actor;
  const groups = await groupsOf(actor);
  if (shown !== actor) return;
  bar ??= makeBar();
  const undo = game.user.isGM ? `<button type="button" class="gm-tah__undo" data-tah="undo" ${canUndo() ? "" : "disabled"} data-tooltip="${esc(undoLabel())}"><i class="fa-solid fa-rotate-left"></i></button>` : "";
  bar.innerHTML = `<div class="gm-tah__name">${esc(actor.name)}</div>${undo}${groups.map(g => `
    <div class="gm-tah__group ${pinned === g.id ? "is-open" : ""}" data-group="${g.id}">
      <button type="button" class="gm-tah__cat" data-tah="group"><i class="${g.icon}"></i> ${esc(g.label)}</button>
      <div class="gm-tah__panel">${g.actions.map(a => `
        <button type="button" class="gm-tah__act ${a.cls ?? ""}" ${a.color ? `style="--prod:${a.color}"` : ""} data-tah="${a.action}" ${a.id ? `data-item-id="${esc(a.id)}"` : ""} data-tooltip="${esc(a.tip)}" ${a.html ? `data-tooltip-class="${a.tipClass ?? "gm-preview-tip"}"` : ""}>
          <img src="${esc(a.img || "icons/svg/item-bag.svg")}" alt=""><span>${esc(a.name)}</span>
        </button>`).join("")}
      </div>
    </div>`).join("")}`;
  bar.hidden = false;
}

const refresh = foundry.utils.debounce(render, 50);

function makeBar() {
  const el = document.createElement("section");
  el.id = "gm-token-actions";
  el.className = "gm-tah";
  el.hidden = true;
  el.addEventListener("click", onClick);
  // Right click: the item's card in the chat, to read it, without using it
  el.addEventListener("contextmenu", event => {
    const button = event.target.closest("[data-tah=item]");
    if (!button || !shown) return;
    event.preventDefault();
    shown.items.get(button.dataset.itemId)?.toChat();
  });
  // Where the hotbar was (between the players list and the chat), or fixed on the page without that column
  const column = document.getElementById("ui-bottom");
  el.classList.toggle("gm-tah--fixed", !column);
  (column ?? document.body).append(el);
  return el;
}

async function onClick(event) {
  const button = event.target.closest("[data-tah]");
  if (!button || !shown) return;
  const actor = shown;
  const kind = button.dataset.tah;
  if (kind === "group") {
    const group = button.closest("[data-group]").dataset.group;
    pinned = (pinned === group) ? null : group;
    for (const g of bar.querySelectorAll(".gm-tah__group")) g.classList.toggle("is-open", g.dataset.group === pinned);
    return;
  }
  if (kind === "unarmed") return (await unarmed(actor))?.use();
  if (kind === "grapple") return grapple(actor);
  if (kind === "bench") return AlchemyBench.open(actor);
  if (kind === "trade") return openTrade(actor);
  if (kind === "sand") return spendSand(actor);
  if (kind === "undo") return undoLast();
  if (kind === "ability") return useAbility(actor, button.dataset.itemId);
  return actor.items.get(button.dataset.itemId)?.use();
}

/** Is this document part of the actor the bar shows? */
const mine = doc => shown && ((doc === shown) || (doc?.parent === shown) || (doc?.actor === shown));

/** Call during the `init` hook. */
export function registerTokenActions() {
  Hooks.on("controlToken", () => refresh());
  Hooks.on("canvasReady", () => refresh());
  Hooks.on("canvasTearDown", () => {
    shown = null;
    if (bar) bar.hidden = true;
  });
  for (const hook of ["updateActor", "createItem", "updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
    Hooks.on(hook, doc => { if (mine(doc)) refresh(); });
  }
  // Ownership given or taken away, or a token moved (the preview of the attacks counts the distance)
  Hooks.on("updateToken", () => { if (shown) refresh(); });
  Hooks.on("targetToken", user => { if (user.isSelf && shown) refresh(); });
  Hooks.on("updateSetting", setting => { if (shown && setting.key?.endsWith("areiaGrupo")) refresh(); });
  Hooks.on("gmUndoChanged", () => { if (shown) refresh(); });
  Hooks.on("deleteToken", () => refresh());
}
