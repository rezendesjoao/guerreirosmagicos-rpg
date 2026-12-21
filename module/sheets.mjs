import { ARCANOS, ATTRIBUTES, bySpellOrder, CREATION, DERIVED, DISCIPLINES, DISCIPLINE_NAMES, FRUITS, GODS, GRADES, MAGICAL, MANA_STEP, MANEUVER_GROUPS, MATERIALS, PHYSICAL, POOLS, SIZES, SYSTEM_ID, WEAPON_CATEGORIES } from "./config.mjs";
import { deityKeys, deityTip, runeSVG, sandPool, setSandPool, spendSand } from "./divindades.mjs";
import { AlchemyBench } from "./alquimia-bancada.mjs";
import { ForgeBench, durabilityOf, forgeChips, forgeOpen, reservoir, wears } from "./forja.mjs";
import { SHEET_RANK_ORDER, UNIT_KINDS } from "./config.mjs";
import { armTranscendental, setPhases, setSuperior, superiorView } from "./superiores.mjs";
import { isFamiliar } from "./monstros-data.mjs";
import { hasProp } from "./weapons.mjs";
import { ingredientColor, isConsumable, productInfo } from "./alchemy.mjs";
import { openTrade } from "./troca.mjs";
import { HistoryWindow } from "./historico.mjs";
import { legacyItemText } from "./legados-itens.mjs";
import { creatureTypesView, editCreatureTypes, toggleTraining, trainingsView } from "./monstros.mjs";
import { EFFECTS, addStacks } from "./effects.mjs";
import { abilitiesView, renewAbilities, useAbility } from "./abilities.mjs";
import { maneuversView } from "./maneuvers.mjs";
import { techniquesView } from "./masteries.mjs";
import { drawWeapon, handsOf, propertyChips } from "./weapons.mjs";
import { spellTip } from "./rolls.mjs";
import { effectStacks } from "./data.mjs";
import { actionsView, grapple, learnGrimoire, releaseGrimoire, toggleAction, unarmed } from "./combat.mjs";
import { CreationWizard, maybeOpenWizard } from "./criacao/wizard.mjs";
import { TechniquePicker, eatFruit, fruitLabel, pendingPicks, raiseRank } from "./criacao/growth.mjs";
import { log, refundPoint, spendPoint } from "./criacao/lock.mjs";
import { isBlank, isRuled, nextRank, xpLedger } from "./criacao/rules.mjs";

import { CASTINGS, MagicData, WEAPON_DISCIPLINES, effectLinesText, parseEffectLines } from "./data.mjs";

const { HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const { ActorSheetV2, ItemSheetV2 } = foundry.applications.sheets;
const { TextEditor } = foundry.applications.ux;

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const DIR = `systems/${SYSTEM_ID}/templates`;
/** The categories of the character's story (user's request, 2026-12-10), in order: field and icon. */
const BIO_CATEGORIES = [
  ["historia", "fa-scroll"], ["aparencia", "fa-user"], ["personalidade", "fa-masks-theater"],
  ["objetivos", "fa-flag"], ["lacos", "fa-people-group"], ["anotacoes", "fa-feather"]
];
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
      spendSand: CharacterSheet.#onSpendSand,
      alchemy: CharacterSheet.#onAlchemy,
      forge: CharacterSheet.#onForge,
      reservoir: CharacterSheet.#onReservoir,
      creatureTypes: CharacterSheet.#onCreatureTypes,
      superior: CharacterSheet.#onSuperior,
      transcendental: CharacterSheet.#onTranscendental,
      training: CharacterSheet.#onTraining,
      itemEdit: CharacterSheet.#onItemEdit,
      itemDelete: CharacterSheet.#onItemDelete,
      itemUse: CharacterSheet.#onItemUse,
      weaponGrip: CharacterSheet.#onWeaponGrip,
      weaponDraw: CharacterSheet.#onWeaponDraw,
      itemChat: CharacterSheet.#onItemChat,
      toggleConsumable: CharacterSheet.#onToggleConsumable,
      trade: CharacterSheet.#onTrade,
      quantity: CharacterSheet.#onQuantity,
      grade: CharacterSheet.#onGrade,
      roll: CharacterSheet.#onRoll,
      openHeritages: CharacterSheet.#onOpenHeritages,
      effectStep: CharacterSheet.#onEffectStep,
      effectAdd: CharacterSheet.#onEffectAdd,
      rollHeritage: CharacterSheet.#onRollHeritage,
      abilityUse: CharacterSheet.#onAbilityUse,
      abilityRenew: CharacterSheet.#onAbilityRenew,
      actionToggle: CharacterSheet.#onActionToggle,
      unarmed: CharacterSheet.#onUnarmed,
      grapple: CharacterSheet.#onGrapple,
      raise: CharacterSheet.#onRaise,
      adjustXp: CharacterSheet.#onAdjustXp,
      pickTechnique: CharacterSheet.#onPickTechnique,
      spendPoint: CharacterSheet.#onSpendPoint,
      lowerPoint: CharacterSheet.#onLowerPoint,
      eatFruit: CharacterSheet.#onEatFruit,
      createCharacter: CharacterSheet.#onCreateCharacter,
      unlock: CharacterSheet.#onUnlock,
      learn: CharacterSheet.#onLearn,
      release: CharacterSheet.#onRelease,
      drawTarot: CharacterSheet.#onDrawTarot,
      bioCat: CharacterSheet.#onBioCat,
      openHistory: CharacterSheet.#onOpenHistory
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

  /** The sheet's history, a click away in the header (the GM reads it without opening the História tab). */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    controls.unshift({ icon: "fa-solid fa-scroll", label: "GM.Log.title", action: "openHistory" });
    return controls;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.actor;
    const sys = actor.system;
    const itemsOf = type => actor.items.filter(i => i.type === type).sort((a, b) => a.sort - b.sort);
    const pct = p => (p.max > 0 ? Math.clamp(Math.round((p.value / p.max) * 100), 0, 100) : 0);
    const techniques = itemsOf("tecnica");
    const techView = Object.fromEntries(techniquesView(actor).map(t => [t.id, t]));
    const learned = actor.items.filter(i => (i.type === "magia") || ((i.type === "tecnica") && i.getFlag(SYSTEM_ID, "magia")))
      .map(i => ({ item: i, sys: (i.type === "magia") ? i.system : { ...i.getFlag(SYSTEM_ID, "magia"), ranque: i.system.ranque || i.getFlag(SYSTEM_ID, "magia").ranque } }));
    const spellGroups = key => {
      const mine = learned.filter(x => ARCANOS[x.sys.arcano]?.disciplina === key)
        .sort((a, b) => bySpellOrder({ name: a.item.name, system: a.sys }, { name: b.item.name, system: b.sys }));
      const groups = [];
      for (const x of mine) {
        let g = groups.at(-1);
        if (g?.arcano !== x.sys.arcano) groups.push(g = { arcano: x.sys.arcano, label: ARCANOS[x.sys.arcano].label, list: [] });
        const v = techView[x.item.id];
        g.list.push({ id: x.item.id, name: x.item.name, rank: x.sys.ranque || "", art: x.item.type === "tecnica", ready: v ? v.ready : true,
          tip: (x.item.type === "magia") ? spellTip(x.item) : [v?.why, String(x.item.system.descricao ?? "").replace(/<[^>]+>/g, " ")].filter(Boolean).join(" — ") });
      }
      return groups;
    };
    const enrich = html => TextEditor.implementation.enrichHTML(html ?? "", { secrets: actor.isOwner, relativeTo: actor });
    const ruled = isRuled(actor);
    const blank = isBlank(actor);
    // The numbers of creation are typed only by the GM with the sheet unlocked (a creature's, always)
    const locked = ruled && !(game.user.isGM && actor.getFlag(SYSTEM_ID, "livre"));
    const pend = (ruled && !blank) ? await pendingPicks(actor) : { tecnicas: [], magias: [], linguas: 0 };
    const ledger = xpLedger(sys);
    const attr = (key, label) => {
      const a = sys.atributos[key];
      return {
        key, label: L(label),
        tip: `<strong>${L(label)}</strong><br>${L(`GM.Attr.what.${key}`)}<br><em>${F("GM.Attr.rollHint", { label: L(label) })}</em>`,
        base: a.base, bonus: a.bonus, total: a.total, bonusText: signed(a.bonus),
        bonusTip: [a.heranca && `${L("GM.Attr.heritageBonus")}: ${signed(a.heranca)}`, a.efeito && `${L("GM.Attr.effectBonus")}: ${signed(a.efeito)}`].filter(Boolean).join(" · "),
        group: (key in PHYSICAL) ? "fisicos" : "magicos", over: a.base > CREATION.max,
        locked, step: this.isEditable && !blank,
        // A free sheet (a creature, or one the GM unlocked) steps by one; a ruled one spends or gives back a point
        plus: !locked || (ruled && !blank && ((key in PHYSICAL) ? sys.pontos.podeFisico : sys.pontos.podeMental) && (a.base < sys.pontos.max)),
        minus: locked ? (a.base > 0) : (a.base > -5)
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
      gods: GODS,
      // Up to two deities, each with its rune (user's rule, 2026-12-21)
      deities: deityKeys(actor).map(k => ({ key: k, rune: runeSVG(k, { size: 22, frame: false }), tip: deityTip(k) })),
      superior: superiorView(actor),
      familiar: isFamiliar(actor),
      tipoHeranca: sys.tipoHeranca, tipoAtual: sys.tipoAtual,
      sand: sandPool(),
      ctypes: creatureTypesView(actor),
      trainings: trainingsView(actor),
      canTrain: game.user.isGM || (actor.isOwner && !ruled),
      ruled, blank, locked, unlocked: ruled && !locked, canCreate: CreationWizard.canCreate(actor), ledger,
      // The rank of the sheet (user's table, 2026-12-15): the GM sets it; it rises by itself with the points
      rank: {
        ...sys.ranqueInfo, auto: sys.ranqueAuto, set: sys.ranque, pontosAtuais: sys.pontosAtributos,
        byRank: !!actor.getFlag(SYSTEM_ID, "criatura")?.porRanque, unit: actor.getFlag(SYSTEM_ID, "unidade") ?? "",
        unitLabel: UNIT_KINDS[actor.getFlag(SYSTEM_ID, "unidade")] ?? "", options: SHEET_RANK_ORDER
      },
      pendLinguas: pend.linguas,
      ...(() => {
        const h = actor.getFlag(SYSTEM_ID, "historico") ?? [];
        const last = h.at(-1);
        return { historyCount: h.length, historyLast: last ? `${new Date(last.t).toLocaleDateString("pt-BR")} · ${last.text}` : "" };
      })(),
      fruits: itemsOf("fruto").map(f => ({ id: f.id, name: f.name, img: f.img, label: fruitLabel(f) })),
      xpAdjust: game.user.isGM && ruled && !blank,
      freeXp: !locked || (ruled && game.settings.get(SYSTEM_ID, "jogadoresExp")),
      creature: !!actor.getFlag(SYSTEM_ID, "criatura"),
      turnActions: actionsView(actor),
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
      derived: Object.entries(DERIVED).map(([key, d]) => ({
        key, label: L(d.label), formula: d.formula, value: sys.derivados[key], rolls: key !== "defesa",
        tip: `<strong>${L(d.label)}</strong> (${d.formula})<br>${L(`GM.Attr.what.${key}`)}${(key !== "defesa") ? `<br><em>${F("GM.Attr.rollHint", { label: L(d.label) })}</em>` : ""}`
      })),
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
        const nr = nextRank(grade, sys.exp[key]);
        const open = pend.tecnicas.filter(s => s.disciplina === key);
        return { key, name, grade, next: nr && { ...nr, can: !blank && (sys.exp.livre >= nr.missing) }, pend: open.map(s => ({ ranque: s.ranque, n: s.abertas })), pendMagias: pend.magias.filter(s => s.disciplina === key).map(s => ({ ranque: s.ranque, n: s.abertas })), exp: sys.exp[key], level: GRADES.indexOf(grade), techniques: techniques.filter(t => (t.system.disciplina === key) && !t.getFlag(SYSTEM_ID, "magia")).map(t => ({ id: t.id, name: t.name, system: t.system, view: techView[t.id] })),
          // The spells learned (and the Mana techniques), under the discipline of their arcano, one heading per arcano
          // (user's request, 2026-12-21)
          spells: spellGroups(key) };
      })),
      looseTechniques: techniques.filter(t => !DISCIPLINE_NAMES[t.system.disciplina] && !t.getFlag(SYSTEM_ID, "magia")),
      // The rank in a column of its own, the durability and the forge's tags (user's request, 2026-12-15)
      weapons: itemsOf("arma").map(w => ({ id: w.id, name: w.name, img: w.img, system: w.system, props: [...propertyChips(w), ...forgeChips(w).map(c => ({ ...c, forge: true }))], inHand: handsOf(this.actor).includes(w.id), holdable: !w.getFlag(SYSTEM_ID, "desarmado") && !w.getFlag(SYSTEM_ID, "natural"), tip: String(w.system.descricao ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
        rank: w.system.ranque || "—", dur: wears(w) ? durabilityOf(w) : null, reservoir: hasProp(w, "reservatorio") ? (w.getFlag(SYSTEM_ID, "reserva") ?? 0) : null })),
      forgeOpen: game.user.isGM || forgeOpen(),
      // The Mana maneuvers in the shape of the attacks (user's request, 2026-12-15): the hover window with the Mana
      // you have and what is left, armed or not, reaction or not
      maneuvers: await (async () => {
        const view = new Map((await maneuversView(actor)).flatMap(g => g.list).map(v => [v.id, v]));
        return itemsOf("manobra").map(m => ({ id: m.id, name: m.name, img: m.img, system: m.system, grupo: MANEUVER_GROUPS[m.system.grupo] ?? "", group: m.system.grupo || "none",
          tip: view.get(m.id)?.tip ?? "", armed: view.get(m.id)?.armed ?? 0, poor: !!view.get(m.id)?.poor, reaction: !!view.get(m.id)?.reaction, short: view.get(m.id)?.short ?? "" }));
      })(),
      effects: Object.entries(effectStacks(actor)).filter(([id]) => EFFECTS[id]).map(([id, n]) => ({
        id, n, name: EFFECTS[id].name, img: EFFECTS[id].icon, kind: EFFECTS[id].kind, steps: !["elite", "boss"].includes(id), tip: EFFECTS[id].html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      })).sort((x, y) => x.name.localeCompare(y.name)),
      abilities: abilitiesView(actor),
      maneuverStrip: await maneuversView(actor),
      techStrip: Object.values(techView).filter(t => t.active),
      manaNow: sys.mana.value,
      isGM: game.user.isGM,
      effectChoices: Object.fromEntries(Object.values(EFFECTS).filter(e => game.user.isGM || !["elite", "boss"].includes(e.id)).map(e => [e.id, e.name]).sort((x, y) => x[1].localeCompare(y[1]))),
      arcanos: Object.fromEntries(Object.entries(ARCANOS).map(([k, v]) => [k, v.label])),
      // By arcano, in the table's order, each arcano under its own heading (user's request, 2026-12-10)
      magics: itemsOf("magia").sort(bySpellOrder).map((m, i, all) => ({
        id: m.id, name: m.name, img: m.img, system: m.system, tip: spellTip(m), rank: m.system.ranque || "—",
        head: (all[i - 1]?.system.arcano !== m.system.arcano) ? (ARCANOS[m.system.arcano]?.label ?? L("GM.Magic.noArcano")) : null
      })),
      ...(() => {
        // The inventory in two: consumables and key items (user's request, 2026-12-08)
        const rows = itemsOf("objeto").map(o => {
          const info = productInfo(o);
          return {
            id: o.id, name: o.name, img: o.img, system: o.system, grimoire: !!o.system.grimorio, released: !!o.getFlag(SYSTEM_ID, "liberado"), scroll: !!o.getFlag(SYSTEM_ID, "pergaminho"),
            consumable: isConsumable(o), info, color: info?.color ?? ingredientColor(o.name) ?? "",
            tip: info ? `<strong>${foundry.utils.escapeHTML(o.name)}</strong><br>${foundry.utils.escapeHTML(info.effect)}<br><em>${foundry.utils.escapeHTML(info.use)}</em>` : String(o.system.descricao ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
          };
        });
        return { objects: rows, consumables: rows.filter(r => r.consumable), keyItems: rows.filter(r => !r.consumable), trade: this.actor.type === "character" };
      })(),
      bioCats: await Promise.all(BIO_CATEGORIES.map(async ([key, icon]) => {
        const source = actor._source.system.biografia?.[key] ?? "";
        return {
          key, icon, source, html: await enrich(sys.biografia[key]), label: L(`GM.Bio.${key}`), hint: L(`GM.Bio.hint.${key}`),
          filled: !!String(source).replace(/<[^>]+>/g, "").trim(), on: key === (this._bioCat ?? "historia")
        };
      }))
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
    maybeOpenWizard(this.actor);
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
      // The party's Areia Divina (only the GM types it)
      const sand = ev.target.closest("[data-sand]");
      if (sand) {
        ev.stopPropagation();
        return setSandPool({ [sand.dataset.sand]: Math.max(0, Number.parseInt(sand.value, 10) || 0) });
      }
      const phases = ev.target.closest("[data-phases]");
      if (phases) {
        ev.stopPropagation();
        return setPhases(this.actor, Number.parseInt(phases.value, 10) || 1);
      }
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
    // A creature type (Morto-Vivo, Entomoflora…) from the compendium marks the type; it is not a heritage
    const ctype = item?.getFlag?.(SYSTEM_ID, "tipoCriatura");
    if (ctype) {
      if (!game.user.isGM) return ui.notifications.warn(L("GM.Creature.gmOnly"));
      const now = new Set(creatureTypesView(this.actor).map(t => t.key));
      now.add(ctype);
      await this.actor.setFlag(SYSTEM_ID, "tipos", [...now]);
      ui.notifications.info(F("GM.Creature.marked", { name: this.actor.name, type: item.name }));
      return null;
    }
    // A player's character is made in the wizard; afterwards only the GM gives blood, legacy, techniques and fruits
    if (isRuled(this.actor) && !game.user.isGM && ["heranca", "linhagem", "legado", "tecnica", "fruto", "magia"].includes(item?.type)) {
      if (CreationWizard.canCreate(this.actor)) CreationWizard.open(this.actor);
      else ui.notifications.warn(F("GM.Lock.item", { type: L(`TYPES.Item.${item.type}`) }));
      return null;
    }
    if (this.actor.isOwner && (item?.type === "legado")) return this.#takeLegacy(item);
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

  /** A legacy dropped on the sheet: its name, the starting inventory and the Zodia. */
  async #takeLegacy(item) {
    const sys = item.system;
    await this.actor.update({ "system.details.legado": item.name, "system.zodia": this.actor.system.zodia + (sys.zodia || 0) });
    const data = item.toObject();
    delete data._id;
    const old = this.actor.items.filter(i => i.type === "legado").map(i => i.id);
    if (old.length) await this.actor.deleteEmbeddedDocuments("Item", old);
    return this.actor.createEmbeddedDocuments("Item", [data, ...sys.itens.map(name => ({ name, type: "objeto", system: { quantidade: 1, descricao: [legacyItemText(name), F("GM.Legacy.from", { name: item.name })].filter(Boolean).join(" ") } }))]);
  }

  static #onActionToggle(event, target) {
    return toggleAction(this.actor, target.dataset.key);
  }

  static async #onUnarmed() {
    return (await unarmed(this.actor))?.use();
  }

  static #onGrapple() {
    return grapple(this.actor);
  }

  static #onRaise(event, target) {
    return raiseRank(this.actor, target.dataset.key);
  }

  /** The GM sets the free experience straight from the Maestria tab; it goes to the history like every other growth. */
  static async #onAdjustXp() {
    const actor = this.actor;
    if (!game.user.isGM || !isRuled(actor) || isBlank(actor)) return null;
    const from = actor._source.system.exp.livre;
    const to = await DialogV2.prompt({
      window: { title: L("GM.XP.adjust") }, classes: ["guerreirosmagicos", "gm-dialog"], rejectClose: false,
      content: `<p>${F("GM.XP.adjustText", { name: foundry.utils.escapeHTML(actor.name), free: from, spent: xpLedger(actor.system).gasto })}</p>`
        + `<div class="form-group"><label>${L("GM.XP.free")}</label><input type="number" name="n" value="${from}" min="0" step="1" autofocus></div>`,
      ok: { label: L("GM.Spell.ok"), callback: (ev, button) => button.form.elements.n.value }
    }).catch(() => null);
    if ((to === null) || (to === undefined) || (to === "")) return null;
    const value = Math.max(0, Math.round(Number(to)) || 0);
    if (value === actor._source.system.exp.livre) return null;
    return log(actor, F("GM.Log.xpSet", { from, to: value }), { "system.exp.livre": value }, { gmRule: true, gmXp: true }, "xp");
  }

  static #onPickTechnique(event, target) {
    return TechniquePicker.open(this.actor, { disciplina: target.dataset.key, ranque: target.dataset.ranque, magia: !!target.dataset.magia });
  }

  static #onSpendPoint(event, target) {
    if (this.#freeAttrs) return this.#stepAttr(target.dataset.key, 1);
    return spendPoint(this.actor, target.dataset.key);
  }

  /** One point back from an attribute (to the pool it came from). */
  static #onLowerPoint(event, target) {
    if (this.#freeAttrs) return this.#stepAttr(target.dataset.key, -1);
    return refundPoint(this.actor, target.dataset.key);
  }

  /** Attributes typed freely: a creature's sheet, or one the GM unlocked. */
  get #freeAttrs() {
    return !isRuled(this.actor) || (game.user.isGM && !!this.actor.getFlag(SYSTEM_ID, "livre"));
  }

  /** ±1 on an attribute of a free sheet (−5 to 30, as the data allows). */
  #stepAttr(key, by) {
    const group = (key in PHYSICAL) ? "fisicos" : "magicos";
    // A creature made by rank: the points of its rank, and at most the rank's maximum in one attribute
    const r = this.actor.system.ranqueInfo;
    if ((by > 0) && r && this.actor.getFlag(SYSTEM_ID, "criatura")?.porRanque) {
      if (r.livres <= 0) return ui.notifications.warn(game.i18n.format("GM.Rank.noPoints", { rank: r.letra, n: r.pontos }));
      if (((this.actor._source.system[group][key] ?? 0) + by) > r.max) return ui.notifications.warn(game.i18n.format("GM.Rank.maxAttr", { rank: r.letra, n: r.max }));
    }
    const value = Math.max(-5, Math.min(30, (this.actor._source.system[group][key] ?? 0) + by));
    return this.actor.update({ [`system.${group}.${key}`]: value });
  }

  static #onEatFruit(event, target) {
    return eatFruit(this.actor, this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId));
  }

  static #onCreateCharacter() {
    return CreationWizard.open(this.actor);
  }

  /** The GM's switch: the numbers of creation may be typed. */
  static #onUnlock() {
    if (!game.user.isGM) return null;
    return this.actor.setFlag(SYSTEM_ID, "livre", !this.actor.getFlag(SYSTEM_ID, "livre"));
  }

  static #onLearn(event, target) {
    return learnGrimoire(this.actor, this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId));
  }

  /** Spend the party's Areia Divina: the rune of this character's deity on the ground. */
  static #onSpendSand() { return spendSand(this.actor); }

  /** The alchemy bench (Kombuchas, Perfumes, Bombas, Tóxicos). */
  static #onAlchemy() { return AlchemyBench.open(this.actor); }
  /** The forge (the GM's; a player's while the GM keeps it open). */
  static #onForge() { return ForgeBench.open(this.actor); }
  /** Reservatório: Mana kept in the weapon. */
  static #onReservoir(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    return item && reservoir(this.actor, item);
  }

  /** The GM's switches Elite and Boss (the only place they come off). */
  static #onSuperior(event, target) { return setSuperior(this.actor, target.dataset.id); }
  /** The Ação Transcendental of a Boss: the next Ação Principal is it. */
  static #onTranscendental() { return armTranscendental(this.actor); }

  /** The GM marks the creature types (Morto-Vivo, Entomoflora…). */
  static #onCreatureTypes() { return editCreatureTypes(this.actor); }

  /** A training of the animal (Prospector, Guarda, Montaria…), on or off. */
  static #onTraining(event, target) { return toggleTraining(this.actor, target.dataset.training); }

  static #onRelease(event, target) {
    return releaseGrimoire(this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId));
  }

  /** A card of the Tarôs do Destino fills the first empty destiny. */
  /** The story's categories: one page at a time, without a render (an open editor stays as it is). */
  static #onBioCat(event, target) {
    this._bioCat = target.dataset.cat;
    const root = target.closest(".gm-bio");
    root?.querySelectorAll(".gm-bio__cat").forEach(b => b.classList.toggle("on", b === target));
    root?.querySelectorAll(".gm-bio__page").forEach(p => p.classList.toggle("on", p.dataset.cat === this._bioCat));
  }

  static #onOpenHistory() {
    return HistoryWindow.open(this.actor);
  }

  static async #onDrawTarot() {
    const pack = game.packs.get(`${SYSTEM_ID}.tabelas`);
    const entry = pack && (await pack.getIndex()).find(e => e.name === L("GM.Destiny.tarotTable"));
    const table = entry && await pack.getDocument(entry._id);
    if (!table) return null;
    const { results } = await table.draw();
    const card = results?.[0];
    const free = ["a", "b"].find(k => !this.actor.system.destinos[k].nome);
    if (!card || !free) return free ? null : ui.notifications.info(L("GM.Destiny.full"));
    const text = String(card.description ?? "").replace(/<br>|<\/p>/g, "\n").replace(/<[^>]+>/g, "").trim();
    return this.actor.update({ [`system.destinos.${free}`]: { nome: card.name, descricao: text } });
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
    if (isRuled(this.actor) && !(game.user.isGM && this.actor.getFlag(SYSTEM_ID, "livre"))) return ui.notifications.warn(L("GM.Lock.grade"));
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
    if ((type === "tecnica") && isRuled(this.actor) && !this.actor.getFlag(SYSTEM_ID, "livre")) return ui.notifications.warn(L("GM.Lock.technique"));
    if ((type === "magia") && isRuled(this.actor) && !game.user.isGM) return ui.notifications.warn(L("GM.Lock.spell"));
    const data = { type, name: L(`GM.New.${type}`) };
    if (disciplina) data.system = { disciplina };
    if (target.dataset.consumable) data.flags = { [SYSTEM_ID]: { consumivel: true } };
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
      const ok = await DialogV2.confirm({ classes: ["guerreirosmagicos", "gm-dialog"],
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
  /** Take the weapon in hand: a swap, told in the chat (Ação de Movimento in one's turn). */
  static #onWeaponDraw(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    return item ? drawWeapon(this.actor, item) : null;
  }

  /** Hand items to an adjacent player's character. */
  static #onTrade() {
    return openTrade(this.actor);
  }

  /** Move an object between the consumables and the key items. */
  static #onToggleConsumable(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    return item?.setFlag(SYSTEM_ID, "consumivel", !isConsumable(item));
  }

  /** Post an item's card to the chat without using it (to read it). */
  static #onItemChat(event, target) {
    return this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId)?.toChat();
  }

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
