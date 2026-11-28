import { ARCANOS, ATTRIBUTES, CREATION, DERIVED, DISCIPLINES, DISCIPLINE_NAMES, FRUITS, GRADES, MAGICAL, MANA_STEP, MANEUVER_GROUPS, MATERIALS, PHYSICAL, POOLS, SIZES, SYSTEM_ID, WEAPON_CATEGORIES } from "./config.mjs";
import { EFFECTS, addStacks } from "./effects.mjs";
import { abilitiesView, renewAbilities, useAbility } from "./abilities.mjs";
import { maneuversView } from "./maneuvers.mjs";
import { techniquesView } from "./masteries.mjs";
import { effectStacks } from "./data.mjs";

import { CASTINGS, MagicData, WEAPON_DISCIPLINES, effectLinesText, parseEffectLines } from "./data.mjs";

const { HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const { ActorSheetV2, ItemSheetV2 } = foundry.applications.sheets;
const { TextEditor } = foundry.applications.ux;

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const DIR = `systems/${SYSTEM_ID}/templates`;
const signed = n => (n > 0 ? `+${n}` : (n < 0 ? `−${Math.abs(n)}` : "0"));

/** Fields of an item that can be typed straight on the character sheet (data-item-field). */
const NUMBER_ITEM_FIELDS = new Set(["system.quantidade", "system.custo", "system.critico"]);

/** Ask the player for the choices a heritage needs: free attribute points and its own option (element, house). */
async function askHeritageChoices(item) {
  const sys = item.system;
  const free = sys.livres ?? 0;
  const options = sys.escolha?.options ?? [];
  if (!free && !options.length) return {};
  const attrBoxes = Object.entries(ATTRIBUTES).map(([key, label]) =>
    `<label class="gm-pick"><input type="checkbox" name="attr" value="${key}"> ${L(label)}</label>`).join("");
  const content = `<div class="gm-choices">
    ${free ? `<p>${F("GM.Heritage.pickAttrs", { n: free })}</p><div class="gm-picks">${attrBoxes}</div>` : ""}
    ${options.length ? `<p>${foundry.utils.escapeHTML(sys.escolha.label)}</p><select name="option">${options.map(o => `<option>${foundry.utils.escapeHTML(o)}</option>`).join("")}</select>` : ""}
  </div>`;
  let result = null;
  while (result === null) {
    const data = await DialogV2.prompt({
      window: { title: item.name },
      classes: ["guerreirosmagicos", "gm-dialog"],
      content,
      ok: {
        label: L("GM.Heritage.confirm"),
        callback: (event, button) => {
          const form = button.form;
          return { attrs: [...form.querySelectorAll("input[name=attr]:checked")].map(i => i.value), option: form.elements.option?.value ?? "" };
        }
      },
      rejectClose: false
    });
    if (!data) return null;
    if (free && (data.attrs.length !== free)) {
      ui.notifications.warn(F("GM.Heritage.pickExactly", { n: free }));
      continue;
    }
    result = data;
  }
  return result;
}

/**
 * The Magical Warrior's sheet: a crystal page under a sky header. The header (portrait, name, the pools and Defesa)
 * stays on every tab; the five tabs are on the rail at the left. Items are edited right in their rows.
 */
export class CharacterSheet extends HandlebarsApplicationMixin(ActorSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["guerreirosmagicos", "gm-sheet", "gm-character"],
    position: { width: 1000, height: 840 },
    window: { resizable: true },
    form: { submitOnChange: true },
    actions: {
      itemCreate: CharacterSheet.#onItemCreate,
      itemEdit: CharacterSheet.#onItemEdit,
      itemDelete: CharacterSheet.#onItemDelete,
      itemUse: CharacterSheet.#onItemUse,
      weaponGrip: CharacterSheet.#onWeaponGrip,
      quantity: CharacterSheet.#onQuantity,
      grade: CharacterSheet.#onGrade,
      roll: CharacterSheet.#onRoll,
      openHeritages: CharacterSheet.#onOpenHeritages,
      effectStep: CharacterSheet.#onEffectStep,
      effectAdd: CharacterSheet.#onEffectAdd,
      rollHeritage: CharacterSheet.#onRollHeritage,
      abilityUse: CharacterSheet.#onAbilityUse,
      abilityRenew: CharacterSheet.#onAbilityRenew
    }
  };

  static PARTS = {
    nav: { template: `${DIR}/parts/nav.hbs` },
    hero: { template: `${DIR}/parts/hero.hbs` },
    ficha: { template: `${DIR}/parts/ficha.hbs`, scrollable: [""] },
    maestria: { template: `${DIR}/parts/maestria.hbs`, scrollable: [""] },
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
        { id: "maestria", icon: "fa-solid fa-star" },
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
    const techView = Object.fromEntries(techniquesView(actor).map(t => [t.id, t]));
    const enrich = html => TextEditor.implementation.enrichHTML(html ?? "", { secrets: actor.isOwner, relativeTo: actor });
    const attr = (key, label) => {
      const a = sys.atributos[key];
      return {
        key, label: L(label), base: a.base, bonus: a.bonus, total: a.total, bonusText: signed(a.bonus),
        bonusTip: [a.heranca && `${L("GM.Attr.heritageBonus")}: ${signed(a.heranca)}`, a.efeito && `${L("GM.Attr.effectBonus")}: ${signed(a.efeito)}`].filter(Boolean).join(" · "),
        group: (key in PHYSICAL) ? "fisicos" : "magicos", over: a.base > CREATION.max
      };
    };
    const heritage = itemsOf("heranca")[0] ?? null;
    const lineage = itemsOf("linhagem")[0] ?? null;

    Object.assign(context, {
      actor,
      system: sys,
      source: actor._source.system,
      editable: this.isEditable,
      sizes: SIZES,
      pools: [
        { key: "barreira", label: L("GM.Pool.barreira"), short: L("GM.Pool.barreiraShort"), value: sys.barreira.value, max: sys.barreira.max, pct: pct(sys.barreira),
          tip: L("GM.Pool.barreiraTip") },
        { key: "energia", label: L("GM.Pool.energia"), short: L("GM.Pool.energiaShort"), value: sys.energia.value, max: sys.energia.max, pct: pct(sys.energia),
          tip: F("GM.Pool.energiaTip", { base: POOLS.energiaBase, mult: POOLS.energiaPorResiliencia }) },
        { key: "mana", label: L("GM.Pool.mana"), short: L("GM.Pool.manaShort"), value: sys.mana.value, max: sys.mana.max, pct: pct(sys.mana),
          tip: F("GM.Pool.manaTip", { mult: POOLS.manaPorSabedoria, step: MANA_STEP }), bonus: sys.manaBonus }
      ],
      deslocamento: sys.deslocamento,
      physical: Object.entries(PHYSICAL).map(([key, label]) => attr(key, label)),
      magical: Object.entries(MAGICAL).map(([key, label]) => attr(key, label)),
      totals: sys.totais,
      points: sys.pontos,
      creation: CREATION,
      derived: Object.entries(DERIVED).map(([key, d]) => ({ key, label: L(d.label), formula: d.formula, value: sys.derivados[key], rolls: key !== "defesa" })),
      defesa: sys.derivados.defesa,
      destinies: [{ key: "a", num: "I", ...sys.destinos.a }, { key: "b", num: "II", ...sys.destinos.b }],
      heritage: heritage && { id: heritage.id, name: heritage.name, img: heritage.img, chave: heritage.system.chave, chosen: heritage.system.escolha.chosen, choiceLabel: heritage.system.escolha.label },
      lineage: lineage && {
        id: lineage.id, name: lineage.name, img: lineage.img, bonus: lineage.system.bonusText,
        picked: lineage.system.escolhidos.map(k => L(ATTRIBUTES[k])).join(", "),
        chosen: lineage.system.escolha.chosen, choiceLabel: lineage.system.escolha.label, capital: lineage.system.capital
      },
      grades: GRADES,
      maestria: DISCIPLINES.map(row => Object.entries(row).map(([key, name]) => {
        const grade = sys.maestria[key];
        return { key, name, grade, level: GRADES.indexOf(grade), techniques: techniques.filter(t => t.system.disciplina === key).map(t => ({ id: t.id, name: t.name, system: t.system, view: techView[t.id] })) };
      })),
      looseTechniques: techniques.filter(t => !DISCIPLINE_NAMES[t.system.disciplina]),
      weapons: itemsOf("arma"),
      maneuvers: itemsOf("manobra").map(m => ({ id: m.id, name: m.name, img: m.img, system: m.system, grupo: MANEUVER_GROUPS[m.system.grupo] ?? "" })),
      effects: Object.entries(effectStacks(actor)).filter(([id]) => EFFECTS[id]).map(([id, n]) => ({
        id, n, name: EFFECTS[id].name, img: EFFECTS[id].icon, kind: EFFECTS[id].kind, tip: EFFECTS[id].html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      })).sort((x, y) => x.name.localeCompare(y.name)),
      abilities: abilitiesView(actor),
      maneuverStrip: await maneuversView(actor),
      techStrip: Object.values(techView).filter(t => t.active),
      manaNow: sys.mana.value,
      isGM: game.user.isGM,
      effectChoices: Object.fromEntries(Object.values(EFFECTS).map(e => [e.id, e.name]).sort((x, y) => x[1].localeCompare(y[1]))),
      arcanos: Object.fromEntries(Object.entries(ARCANOS).map(([k, v]) => [k, v.label])),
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

  /** Base attributes stay at most 7 (the heritage may take them further). */
  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    for (const group of ["fisicos", "magicos"]) {
      for (const [key, value] of Object.entries(data.system?.[group] ?? {})) {
        if ((value > CREATION.max) && this.actor.system.capped) {
          ui.notifications.warn(F("GM.Attr.overMax", { label: L(ATTRIBUTES[key]), max: CREATION.max }));
          data.system[group][key] = CREATION.max;
        }
      }
    }
    return data;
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

  /** A heritage dropped on the sheet: the choices it asks for, and it replaces the one the character had. */
  async _onDropItem(event, item) {
    if (this.actor.isOwner && (item?.type === "fruto")) return this.#eatFruit(item);
    if (!this.actor.isOwner || !["heranca", "linhagem"].includes(item?.type)) return super._onDropItem(event, item);
    const actor = this.actor;
    const data = [];
    const update = {};
    let heritage = (item.type === "heranca") ? item : null;
    let lineage = (item.type === "linhagem") ? item : null;

    // The Blood Heritage of a type comes along with it (from the same compendium, or the world's items)
    if (lineage) {
      const name = lineage.system.heranca;
      if (lineage.pack) {
        const pack = game.packs.get(lineage.pack);
        const entry = (await pack.getIndex({ fields: ["type"] })).find(e => (e.type === "heranca") && (e.name === name));
        if (entry) heritage = await pack.getDocument(entry._id);
      }
      heritage ??= game.items.find(i => (i.type === "heranca") && (i.name === name)) ?? null;
      const choice = await askHeritageChoices(lineage);
      if (choice === null) return null;
      const lineageData = lineage.toObject();
      lineageData.system.escolhidos = choice.attrs ?? [];
      if (choice.option) lineageData.system.escolha.chosen = choice.option;
      data.push(lineageData);
      if (lineage.system.tamanho) update["system.details.tamanho"] = lineage.system.tamanho;
      if (lineage.system.capital && choice.option) update["system.details.casa"] = choice.option;
    }
    const keepHeritage = heritage && actor.items.find(i => (i.type === "heranca") && (i.name === heritage.name));
    if (heritage && !keepHeritage) {
      const choice = await askHeritageChoices(heritage);
      if (choice === null) return null;
      const heritageData = heritage.toObject();
      if (choice.option) heritageData.system.escolha.chosen = choice.option;
      data.push(heritageData);
    }

    // Out with the old heritage (a type of another heritage goes too)
    const gone = actor.items.filter(i => (lineage && (i.type === "linhagem")) || ((i.type === "heranca") && heritage && !keepHeritage)
      || ((i.type === "linhagem") && heritage && !lineage && (i.system.heranca !== heritage.name))).map(i => i.id);
    if (gone.length) await actor.deleteEmbeddedDocuments("Item", gone);
    for (const d of data) delete d._id;
    const created = await actor.createEmbeddedDocuments("Item", data);
    if (!foundry.utils.isEmpty(update)) await actor.update(update);
    return created;
  }

  /** A milestone fruit: one more point to distribute (physical, mental or free); the fruit is eaten, not kept. */
  async #eatFruit(item) {
    const key = { fisico: "fisicos", mental: "mentais", livre: "livres" }[item.system.ponto] ?? "livres";
    await this.actor.update({ [`system.pontosExtra.${key}`]: this.actor.system.pontosExtra[key] + 1 });
    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      content: `<div class="gm-card"><header><img src="${item.img}" alt=""><div><small>${L("TYPES.Item.fruto")}</small><h3>${foundry.utils.escapeHTML(item.name)}</h3></div></header><p>${F("GM.Fruit.eaten", { name: foundry.utils.escapeHTML(this.actor.name), point: L(FRUITS[item.system.ponto]) })}</p></div>`
    });
    // A fruit from the world's items (not a compendium) is used up
    if (item.isEmbedded) await item.delete();
    else if (!item.pack && game.items.has(item.id) && item.isOwner) await item.delete();
    return null;
  }

  static #onEffectStep(event, target) {
    return addStacks(this.actor, target.closest("[data-effect]").dataset.effect, Number(target.dataset.step) || 0);
  }

  static #onAbilityUse(event, target) {
    return useAbility(this.actor, target.closest("[data-ability]").dataset.ability);
  }

  static async #onAbilityRenew() {
    if (this.actor.getFlag(SYSTEM_ID, "tec")) await this.actor.unsetFlag(SYSTEM_ID, "tec");
    return renewAbilities(this.actor);
  }

  static #onEffectAdd(event, target) {
    const id = target.closest(".gm-effects__add").querySelector("select")?.value;
    if (id) return addStacks(this.actor, id, 1);
  }

  /** A grade one step up (+1) or down (−1). */
  #stepGrade(key, step) {
    if (!this.isEditable || !(key in this.actor.system.maestria)) return;
    const index = Math.clamp(GRADES.indexOf(this.actor.system.maestria[key]) + step, 0, GRADES.length - 1);
    return this.actor.update({ [`system.maestria.${key}`]: GRADES[index] });
  }

  static #onGrade(event, target) {
    return this.#stepGrade(target.dataset.key, 1);
  }

  static #onRoll(event, target) {
    return this.actor.rollTest(target.dataset.key);
  }

  static #onOpenHeritages() {
    game.packs.get(`${SYSTEM_ID}.herancas`)?.render(true);
  }

  static async #onRollHeritage() {
    const pack = game.packs.get(`${SYSTEM_ID}.tabelas`);
    const entry = pack && (await pack.getIndex()).find(e => e.name === L("GM.Heritage.tableName"));
    const table = entry && await pack.getDocument(entry._id);
    return table?.draw();
  }

  static async #onItemCreate(event, target) {
    const { type, disciplina } = target.dataset;
    const data = { type, name: L(`GM.New.${type}`) };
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
      const ok = await DialogV2.confirm({
        window: { title: L("GM.Item.delete") },
        content: `<p>${F("GM.Item.deleteConfirm", { name: foundry.utils.escapeHTML(item.name) })}</p>`
      });
      if (!ok) return;
    }
    return item.delete();
  }

  static #onItemUse(event, target) {
    return this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId)?.use();
  }

  /** Versátil: one hand or two. */
  static #onWeaponGrip(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    return item?.update({ "system.duasMaos": !item.system.duasMaos });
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
    position: { width: 520, height: "auto" },
    window: { resizable: true },
    form: { submitOnChange: true }
  };

  static PARTS = { body: { template: `${DIR}/item-sheet.hbs`, scrollable: [".gm-itemsheet__scroll"] } };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const item = this.item;
    const rich = ["heranca", "linhagem"].includes(item.type);
    return Object.assign(context, {
      item,
      system: item.system,
      editable: this.isEditable,
      typeLabel: L(`TYPES.Item.${item.type}`),
      is: { [item.type]: true },
      rich,
      enriched: rich ? await TextEditor.implementation.enrichHTML(item.system.descricao ?? "", { relativeTo: item }) : "",
      disciplines: { "": "—", ...DISCIPLINE_NAMES },
      sizes: { "": "—", ...SIZES },
      bonuses: item.type === "linhagem" ? [
        ...Object.entries(ATTRIBUTES).map(([key, label]) => ({ key, label: L(label), value: item.system.bonus[key] })),
        { key: "energia", label: L("GM.Pool.energia"), value: item.system.bonus.energia },
        { key: "mana", label: L("GM.Pool.manaMax"), value: item.system.bonus.mana }
      ] : [],
      choiceOptions: (item.system.escolha?.options ?? []).join(", "),
      castings: CASTINGS,
      arcanos: { "": "—", ...Object.fromEntries(Object.entries(ARCANOS).map(([k, v]) => [k, v.label])) },
      weaponCategories: WEAPON_CATEGORIES,
      weaponDisciplines: WEAPON_DISCIPLINES,
      materials: Object.entries(MATERIALS).map(([key, label]) => ({ key, label, value: item.system.materiais?.[key] ?? 0 })),
      maneuverGroups: { "": "—", ...MANEUVER_GROUPS },
      techniqueKinds: CONFIG.GM.TECHNIQUE_KINDS,
      techniqueCosts: { "": "—", pev: "PEV", recurso: L("GM.Technique.recursos") },
      fruits: Object.fromEntries(Object.entries(FRUITS).map(([k, v]) => [k, L(v)])),
      damageTypes: Object.fromEntries(Object.entries(CONFIG.GM.DAMAGE_TYPES).map(([k, v]) => [k, L(v)])),
      efeitosText: effectLinesText(item.system.efeitos)
    });
  }

  /** The options of a choice are typed as one list, separated by commas. */
  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    if (data.system?.rolagensText !== undefined) {
      data.system.rolagens = MagicData.parseRolagens(data.system.rolagensText);
      delete data.system.rolagensText;
    }
    if (data.system?.efeitosText !== undefined) {
      data.system.efeitos = parseEffectLines(data.system.efeitosText);
      delete data.system.efeitosText;
    }
    const typed = data.system?.escolha?.optionsText;
    if (typed !== undefined) {
      data.system.escolha.options = typed.split(",").map(s => s.trim()).filter(Boolean);
      delete data.system.escolha.optionsText;
    }
    return data;
  }
}
