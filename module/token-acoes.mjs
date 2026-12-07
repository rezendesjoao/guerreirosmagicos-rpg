/**
 * The action bar of the selected token (user's request, 2026-12-07), in the manner of the "Token Action HUD": with one
 * token of a character under control, a bar near the bottom of the screen holds its options — the weapons, the
 * unarmed attack and Agarrar, the spells, the usable techniques and the Mana maneuvers. A click does what the button
 * of the sheet does (`item.use()`, `unarmed`, `grapple`). Only the actor's owners (and the GM) see it. It takes the
 * place of Foundry's macro hotbar, which styles/token-acoes.css hides (user's request, 2026-12-07).
 */
import { SYSTEM_ID } from "./config.mjs";
import { grapple, unarmed } from "./combat.mjs";
import { maneuversView } from "./maneuvers.mjs";
import { techniquesView } from "./masteries.mjs";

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
    return { action: "item", id: w.id, name: w.name, img: w.img, tip: [s.acerto, s.dano, s.alcance && `${L("GM.Weapon.alcance")} ${s.alcance}`].filter(Boolean).join(" · "), cls: broken ? "is-poor" : "" };
  });
  const attacks = [
    ...weapons,
    { action: "unarmed", name: L("GM.Grab.unarmed"), img: "icons/skills/melee/unarmed-punch-fist-blue.webp", tip: "1d4 + Força" },
    { action: "grapple", name: L("GM.Grab.title"), img: "icons/skills/melee/hand-grip-staff-blue.webp", tip: L("GM.TokenActions.grappleTip") }
  ];
  const spells = items("magia").map(m => ({
    action: "item", id: m.id, name: m.name, img: m.img,
    tip: [m.system.ranque && `${L("GM.TokenActions.rank")} ${m.system.ranque}`, m.system.custo && `${m.system.custo} Mana`, m.system.dificuldade && `${L("GM.TokenActions.difficulty")} ${m.system.dificuldade}`, plain(m.system.efeito)].filter(Boolean).join(" · ")
  }));
  const techniques = techniquesView(actor).filter(t => t.active).map(t => ({
    action: "item", id: t.id, name: t.name, img: actor.items.get(t.id)?.img, cls: t.armed ? "is-armed" : "",
    tip: [t.kindLabel, t.costLabel, plain(t.tip)].filter(Boolean).join(" · ")
  }));
  const maneuvers = (await maneuversView(actor)).flatMap(g => g.list).map(m => ({
    action: "item", id: m.id, name: m.name, img: actor.items.get(m.id)?.img, cls: [m.armed && "is-armed", m.poor && "is-poor"].filter(Boolean).join(" "),
    tip: [`${m.cost} Mana`, plain(m.short)].filter(Boolean).join(" · ")
  }));
  return [
    { id: "attacks", label: L("GM.TokenActions.attacks"), icon: "fa-solid fa-hand-fist", actions: attacks },
    { id: "spells", label: L("GM.TokenActions.spells"), icon: "fa-solid fa-wand-sparkles", actions: spells },
    { id: "techniques", label: L("GM.TokenActions.techniques"), icon: "fa-solid fa-star", actions: techniques },
    { id: "maneuvers", label: L("GM.TokenActions.maneuvers"), icon: "fa-solid fa-bolt", actions: maneuvers }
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
  bar.innerHTML = `<div class="gm-tah__name">${esc(actor.name)}</div>${groups.map(g => `
    <div class="gm-tah__group ${pinned === g.id ? "is-open" : ""}" data-group="${g.id}">
      <button type="button" class="gm-tah__cat" data-tah="group"><i class="${g.icon}"></i> ${esc(g.label)}</button>
      <div class="gm-tah__panel">${g.actions.map(a => `
        <button type="button" class="gm-tah__act ${a.cls ?? ""}" data-tah="${a.action}" ${a.id ? `data-item-id="${a.id}"` : ""} data-tooltip="${esc(a.tip)}">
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
  // Ownership given or taken away while the token is selected
  Hooks.on("updateToken", doc => { if (doc.object?.controlled) refresh(); });
  Hooks.on("deleteToken", () => refresh());
}
