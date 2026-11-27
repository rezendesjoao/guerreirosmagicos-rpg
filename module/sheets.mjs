import { DERIVED, DISCIPLINES, DISCIPLINE_NAMES, GRADES, MAGICAL, PHYSICAL, SYSTEM_ID } from "./config.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2, ItemSheetV2 } = foundry.applications.sheets;
const { TextEditor } = foundry.applications.ux;

const L = key => game.i18n.localize(key);
const DIR = `systems/${SYSTEM_ID}/templates`;

/** "3.5" → "3,5"; whole numbers stay whole. */
const num = n => (Number.isInteger(n) ? String(n) : n.toLocaleString("pt-BR", { maximumFractionDigits: 1 }));

/** Fields of an item that can be typed straight on the character sheet (data-item-field). */
const NUMBER_ITEM_FIELDS = new Set(["system.quantidade", "system.custo"]);

/**
 * The Magical Warrior's sheet: a crystal page under a sky header. The header (portrait, name, the three pools and
 * Defesa) stays on every tab; the five tabs are on the rail at the left. Items are edited right in their rows.
 */
export class CharacterSheet extends HandlebarsApplicationMixin(ActorSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["guerreirosmagicos", "gm-sheet", "gm-character"],
    position: { width: 980, height: 820 },
    window: { resizable: true },
    form: { submitOnChange: true },
    actions: {
      itemCreate: CharacterSheet.#onItemCreate,
      itemEdit: CharacterSheet.#onItemEdit,
      itemDelete: CharacterSheet.#onItemDelete,
      itemChat: CharacterSheet.#onItemChat,
      quantity: CharacterSheet.#onQuantity,
      grade: CharacterSheet.#onGrade
    }
  };

  static PARTS = {
    nav: { template: `${DIR}/parts/nav.hbs` },
    hero: { template: `${DIR}/parts/hero.hbs` },
    ficha: { template: `${DIR}/parts/ficha.hbs`, scrollable: [""] },
    boletim: { template: `${DIR}/parts/boletim.hbs`, scrollable: [""] },
    arsenal: { template: `${DIR}/parts/arsenal.hbs`, scrollable: [""] },
    inventario: { template: `${DIR}/parts/inventario.hbs`, scrollable: [""] },
    historia: { template: `${DIR}/parts/historia.hbs`, scrollable: [""] }
  };

  static TABS = {
    primary: {
      initial: "ficha",
      labelPrefix: "GM.Tab",
      tabs: [
        { id: "ficha", icon: "fa-solid fa-user-shield" },
        { id: "boletim", icon: "fa-solid fa-star" },
        { id: "arsenal", icon: "fa-solid fa-wand-sparkles" },
        { id: "inventario", icon: "fa-solid fa-sack" },
        { id: "historia", icon: "fa-solid fa-feather" }
      ]
    }
  };

  get title() {
    return this.actor.name;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.actor;
    const sys = actor.system;
    const itemsOf = type => actor.items.filter(i => i.type === type).sort((a, b) => a.sort - b.sort);
    const pct = p => (p.max > 0 ? Math.clamp(Math.round((p.value / p.max) * 100), 0, 100) : 0);

    const techniques = itemsOf("tecnica");
    const enrich = html => TextEditor.implementation.enrichHTML(html ?? "", { secrets: actor.isOwner, relativeTo: actor });

    Object.assign(context, {
      actor,
      system: sys,
      source: actor._source.system,
      editable: this.isEditable,
      pools: [
        { key: "vida", label: L("GM.Pool.vida"), short: L("GM.Pool.vidaShort"), ...sys.vida, pct: pct(sys.vida) },
        { key: "energia", label: L("GM.Pool.energia"), short: L("GM.Pool.energiaShort"), ...sys.energia, pct: pct(sys.energia) },
        { key: "mana", label: L("GM.Pool.mana"), short: L("GM.Pool.manaShort"), ...sys.mana, pct: pct(sys.mana) }
      ],
      physical: Object.entries(PHYSICAL).map(([key, label]) => ({ key, label: L(label), value: sys.fisicos[key] })),
      magical: Object.entries(MAGICAL).map(([key, label]) => ({ key, label: L(label), value: sys.magicos[key] })),
      totals: { fisico: sys.totais.fisico, magico: sys.totais.magico, geral: sys.totais.geral },
      derived: Object.entries(DERIVED).map(([key, d]) => ({ key, label: L(d.label), formula: d.formula, value: num(sys.derivados[key]) })),
      defesa: num(sys.derivados.defesa),
      destinies: [{ key: "a", num: "I", ...sys.destinos.a }, { key: "b", num: "II", ...sys.destinos.b }],
      grades: GRADES,
      boletim: DISCIPLINES.map(row => Object.entries(row).map(([key, name]) => {
        const grade = sys.boletim[key];
        return {
          key, name, grade,
          level: GRADES.indexOf(grade),
          techniques: techniques.filter(t => t.system.disciplina === key)
        };
      })),
      looseTechniques: techniques.filter(t => !DISCIPLINE_NAMES[t.system.disciplina]),
      weapons: itemsOf("arma"),
      magics: itemsOf("magia"),
      objects: itemsOf("objeto"),
      slots: { ...sys.espacos, full: sys.espacos.usados > sys.espacos.max },
      bio: { historia: await enrich(sys.biografia.historia), anotacoes: await enrich(sys.biografia.anotacoes) }
    });
    return context;
  }

  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if (context.tabs?.[partId]) context.tab = context.tabs[partId];
    return context;
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const el = this.element;
    // Right click: an item row opens the item's sheet; a grade goes one step down
    el.addEventListener("contextmenu", ev => {
      if (ev.target.closest("input, textarea, select, prose-mirror")) return;
      const grade = ev.target.closest("[data-action=grade]");
      if (grade) {
        ev.preventDefault();
        return this.#stepGrade(grade.dataset.key, -1);
      }
      const row = ev.target.closest(".gm-item[data-item-id]");
      if (!row) return;
      ev.preventDefault();
      this.actor.items.get(row.dataset.itemId)?.sheet.render(true);
    });
    // Fields of an item typed right in its row
    el.addEventListener("change", ev => {
      const input = ev.target.closest("[data-item-field]");
      if (!input) return;
      ev.stopPropagation();
      const item = this.actor.items.get(input.closest("[data-item-id]")?.dataset.itemId);
      if (!item) return;
      const field = input.dataset.itemField;
      let value = input.value;
      if (NUMBER_ITEM_FIELDS.has(field)) value = Math.max(0, Number.parseInt(value, 10) || 0);
      item.update({ [field]: value });
    }, true);
    el.addEventListener("focusin", ev => {
      if (ev.target.matches?.("input.gm-select")) ev.target.select();
    });
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.element.dataset.tab = this.tabGroups.primary ?? "ficha";
  }

  changeTab(tab, group, options = {}) {
    super.changeTab(tab, group, options);
    if ((group === "primary") && this.element) this.element.dataset.tab = tab;
  }

  /** A grade one step up (+1) or down (−1). */
  #stepGrade(key, step) {
    if (!this.isEditable || !(key in this.actor.system.boletim)) return;
    const index = Math.clamp(GRADES.indexOf(this.actor.system.boletim[key]) + step, 0, GRADES.length - 1);
    return this.actor.update({ [`system.boletim.${key}`]: GRADES[index] });
  }

  static #onGrade(event, target) {
    return this.#stepGrade(target.dataset.key, 1);
  }

  static async #onItemCreate(event, target) {
    const { type, disciplina } = target.dataset;
    const data = { type, name: game.i18n.localize(`GM.New.${type}`) };
    if (disciplina) data.system = { disciplina };
    const [item] = await this.actor.createEmbeddedDocuments("Item", [data]);
    // Focus the name of the new row so it can be typed right away
    requestAnimationFrame(() => this.element.querySelector(`[data-item-id="${item?.id}"] [data-item-field=name]`)?.select());
  }

  static #onItemEdit(event, target) {
    this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId)?.sheet.render(true);
  }

  static async #onItemDelete(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (!item) return;
    if (!event.shiftKey) {
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: L("GM.Item.delete") },
        content: `<p>${game.i18n.format("GM.Item.deleteConfirm", { name: item.name })}</p>`
      });
      if (!ok) return;
    }
    return item.delete();
  }

  static #onItemChat(event, target) {
    return this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId)?.toChat();
  }

  static #onQuantity(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (!item) return;
    const step = Number(target.dataset.step) || 0;
    return item.update({ "system.quantidade": Math.max(0, item.system.quantidade + step) });
  }
}

/** The sheet of an item: its name and portrait, the fields of its type and the description. */
export class ItemSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["guerreirosmagicos", "gm-sheet", "gm-item-sheet"],
    position: { width: 460, height: "auto" },
    window: { resizable: true },
    form: { submitOnChange: true }
  };

  static PARTS = { body: { template: `${DIR}/item-sheet.hbs` } };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    return Object.assign(context, {
      item: this.item,
      system: this.item.system,
      editable: this.isEditable,
      typeLabel: L(`TYPES.Item.${this.item.type}`),
      is: { [this.item.type]: true },
      disciplines: { "": "—", ...DISCIPLINE_NAMES }
    });
  }
}
