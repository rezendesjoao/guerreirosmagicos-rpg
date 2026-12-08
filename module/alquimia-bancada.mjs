/**
 * The alchemy bench (user's request, 2026-12-07): one window with the books Kombuchas, Perfumes, Bombas, Tóxicos (and
 * Revestimentos), each recipe with its effect, the materials it takes (what the character has, in green or red) and
 * what is in stock. A player makes a recipe only with the materials in the inventory (Ação Padrão in combat); the GM
 * always can, from an endless stock (no materials, no actions). What is made goes to the inventory, used from there,
 * from the bench or from the action bar ("Usar item": Ação de Movimento). The recipes and their rules live in
 * module/alchemy.mjs.
 */
import { SYSTEM_ID } from "./config.mjs";
import { RECIPE_EFFECT as EFFECT, benchView, craftAtBench, productInfo, recipeColor, useProduct } from "./alchemy.mjs";

const { ApplicationV2 } = foundry.applications.api;
const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** The books, their technique (how they are made and used) and look. */
const BOOKS = [
  { cat: "kombucha", icon: "fa-bottle-droplet", color: "#c2410c", how: "GM.Bench.how.kombucha" },
  { cat: "perfume", icon: "fa-spray-can-sparkles", color: "#c0458f", how: "GM.Bench.how.perfume" },
  { cat: "bomba", icon: "fa-bomb", color: "#b45309", how: "GM.Bench.how.bomba" },
  { cat: "toxico", icon: "fa-skull-crossbones", color: "#3f7d20", how: "GM.Bench.how.toxico" },
  { cat: "revestimento", icon: "fa-droplet", color: "#2563a8", how: "GM.Bench.how.revestimento" }
];

export class AlchemyBench extends ApplicationV2 {
  /** Open (or bring forward) the bench of an actor. */
  static open(actor) {
    if (!actor) return null;
    const id = `gm-alquimia-${actor.id}`;
    const open = foundry.applications.instances.get(id);
    return open ? open.render({ force: true }) : new AlchemyBench(actor, { id }).render({ force: true });
  }

  constructor(actor, options) {
    super(options);
    this.actor = actor;
    this.book = "kombucha";
    this.hook = Hooks.on("updateItem", item => this.#touch(item));
    this.hook2 = Hooks.on("createItem", item => this.#touch(item));
    this.hook3 = Hooks.on("deleteItem", item => this.#touch(item));
  }

  #touch(item) { if (item?.parent === this.actor) this.render(); }

  static DEFAULT_OPTIONS = {
    classes: ["guerreirosmagicos", "gm-bench"],
    tag: "section",
    window: { title: "GM.Bench.title", icon: "fa-solid fa-flask-vial", resizable: true },
    position: { width: 720, height: 640 },
    actions: { book: AlchemyBench.#onBook, craft: AlchemyBench.#onCraft, use: AlchemyBench.#onUse }
  };

  get title() { return `${L("GM.Bench.title")} — ${this.actor.name}`; }

  /** The GM always makes (an endless stock of materials). */
  get free() { return game.user.isGM; }

  async _prepareContext() {
    const book = BOOKS.find(b => b.cat === this.book) ?? BOOKS[0];
    const stock = this.actor.items.filter(i => (i.type === "objeto") && (i.getFlag(SYSTEM_ID, "alquimia")?.cat === book.cat));
    return {
      books: BOOKS.map(b => ({ ...b, label: L(`GM.Bench.books.${b.cat}`), on: b.cat === book.cat })),
      book, how: L(book.how), free: this.free, editable: this.actor.isOwner,
      recipes: benchView(this.actor, book.cat, { free: this.free }).map(r => ({ ...r, effect: EFFECT[book.cat]?.[r.key] ?? "", color: recipeColor(book.cat, r.key) })),
      stock: stock.map(i => ({ id: i.id, name: i.name, img: i.img, n: i.system.quantidade ?? 1, info: productInfo(i) }))
    };
  }

  async _renderHTML(context) {
    const c = context;
    const tabs = c.books.map(b => `<button type="button" class="gm-bench__tab ${b.on ? "on" : ""}" style="--book:${b.color}" data-action="book" data-book="${b.cat}"><i class="fa-solid ${b.icon}"></i> ${esc(b.label)}</button>`).join("");
    const recipes = c.recipes.map(r => `
      <article class="gm-bench__recipe ${r.can ? "" : "is-short"}" style="--prod:${r.color}">
        <header><span class="gm-prod-dot"></span><h3>${esc(r.label)}</h3>${r.stock ? `<span class="gm-bench__stock" data-tooltip="${esc(L("GM.Bench.inStock"))}"><i class="fa-solid fa-box"></i> ${r.stock}</span>` : ""}</header>
        <p class="gm-bench__fx">${esc(r.effect)}</p>
        <div class="gm-bench__mats">${r.sets.map((s, i) => `${i ? `<span class="gm-bench__or">${L("GM.Bench.or")}</span>` : ""}<span class="gm-bench__set ${s.on ? "on" : ""}">${s.mats.map(m => `<span class="gm-bench__mat ${m.ok || c.free ? "ok" : "no"}" data-tooltip="${esc(F("GM.Bench.have", { n: m.have }))}">${m.n}× ${esc(m.name)} <small>(${m.have})</small></span>`).join(" + ")}</span>`).join("")}</div>
        ${c.editable ? `<button type="button" class="gm-bench__make" data-action="craft" data-key="${r.key}" ${r.can ? "" : "disabled"}><i class="fa-solid fa-mortar-pestle"></i> ${L("GM.Bench.make")}</button>` : ""}
      </article>`).join("");
    const stock = c.stock.length ? c.stock.map(i => `<li style="--prod:${i.info?.color ?? "transparent"}" data-tooltip="${esc(i.info?.text ?? "")}"><img class="gm-prod-img" src="${esc(i.img)}" alt=""><span>${esc(i.name)} <small>×${i.n}</small></span>${c.editable ? `<button type="button" data-action="use" data-id="${i.id}"><i class="fa-solid fa-hand-sparkles"></i> ${L("GM.Bench.use")}</button>` : ""}</li>`).join("") : `<li class="vazio">${L("GM.Bench.noStock")}</li>`;
    return `<nav class="gm-bench__tabs">${tabs}</nav>
      <p class="gm-bench__how" style="--book:${c.book.color}"><i class="fa-solid fa-circle-info"></i> ${esc(c.how)}${c.free ? ` <strong>${L("GM.Bench.gmFree")}</strong>` : ""}</p>
      <div class="gm-bench__body"><div class="gm-bench__list">${recipes}</div>
      <aside class="gm-bench__aside"><h4>${L("GM.Bench.stock")}</h4><ul>${stock}</ul></aside></div>`;
  }

  _replaceHTML(result, content) {
    const top = content.querySelector(".gm-bench__list")?.scrollTop ?? 0;
    content.innerHTML = result;
    const list = content.querySelector(".gm-bench__list");
    if (list) list.scrollTop = top;
  }

  async close(options) {
    Hooks.off("updateItem", this.hook);
    Hooks.off("createItem", this.hook2);
    Hooks.off("deleteItem", this.hook3);
    return super.close(options);
  }

  static #onBook(event, target) {
    this.book = target.dataset.book;
    return this.render();
  }

  static async #onCraft(event, target) {
    target.disabled = true;
    await craftAtBench(this.actor, this.book, target.dataset.key, { free: this.free });
    return this.render();
  }

  static async #onUse(event, target) {
    const item = this.actor.items.get(target.dataset.id);
    if (item) await useProduct(item);
    return this.render();
  }
}
