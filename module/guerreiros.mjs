/**
 * Guerreiros Mágicos RPG — Foundry VTT system.
 * Entry point: data models, rolls, the items' chat cards and the sheets.
 */
import * as CONFIG_GM from "./config.mjs";
import { CharacterData, ITEM_MODELS } from "./data.mjs";
import { CharacterSheet, ItemSheet } from "./sheets.mjs";
import { castMagic, registerChatButtons, rollAttack, rollTest, spellBlocks, useManeuver } from "./rolls.mjs";
import { EFFECTS, DAMAGE_TYPES, addStacks, applyBarrier, applyDamage, applyEffect, applyHealing, beginAction, registerCombatHooks, registerEffectHooks, registerEffects, registerSocket, setStacks } from "./effects.mjs";
import { registerGridHooks } from "./grid.mjs";
import { ABILITIES, registerAbilities, useAbility } from "./abilities.mjs";
import { registerManeuvers } from "./maneuvers.mjs";
import { registerSpells, spellList } from "./spells.mjs";
import { masteryList, registerMasteries, useTechnique } from "./masteries.mjs";
import { registerWeapons } from "./weapons.mjs";
import { registerClasses } from "./classes.mjs";
import { registerCombat } from "./combat.mjs";
import { registerWizard, CreationWizard } from "./criacao/wizard.mjs";
import { logItem, registerLock } from "./criacao/lock.mjs";
import { registerTokenBorder } from "./token-borda.mjs";
import { registerTokenBars } from "./token-barras.mjs";
import { registerTokenActions } from "./token-acoes.mjs";
import { TECHNIQUE_KINDS } from "./data.mjs";
import { isProduct, useProduct } from "./alchemy.mjs";
import { registerDeities } from "./divindades.mjs";
import { registerSuperiors } from "./superiores.mjs";
import { registerHabs } from "./habilidades.mjs";
import { registerUndo } from "./desfazer.mjs";
import { registerMonsters } from "./monstros.mjs";
import { registerParty } from "./grupo.mjs";
import { registerTrade } from "./troca.mjs";
import { registerMigrations } from "./migracao.mjs";
import { AlchemyBench } from "./alquimia-bancada.mjs";
import { registerAreas } from "./areas.mjs";
import { ForgeBench, registerForge } from "./forja.mjs";
import { registerSquads } from "./esquadrao.mjs";

const { SYSTEM_ID, DISCIPLINE_NAMES, ATTRIBUTES, DERIVED } = CONFIG_GM;

const escape = s => foundry.utils.escapeHTML(String(s ?? ""));

/** The Magical Warrior: every test is Nd6 + an attribute (or Corpo / Mente). */
class GuerreirosActor extends Actor {
  /** Roll a test of an attribute (with the heritage) or of Corpo / Mente and post it to the chat. */
  async rollTest(key) {
    const label = ATTRIBUTES[key] ? game.i18n.localize(ATTRIBUTES[key]) : (DERIVED[key] ? game.i18n.localize(DERIVED[key].label) : null);
    if (!label) return null;
    return rollTest(this, key, label);
  }
}

/** Weapons attack, spells are cast, everything else posts a card with its name, numbers and description. */
class GuerreirosItem extends Item {
  async use() {
    // Scrolls, improvised items and alchemy products go to the sheet's history when used (the GM reads it there)
    const actor = this.actor, name = this.name;
    const used = result => {
      if ((result !== null) && (result !== false)) logItem(actor, game.i18n.format("GM.Log.itemUsed", { name }));
      return result;
    };
    if ((this.type === "objeto") && this.actor && this.getFlag(SYSTEM_ID, "pergaminho")) return used(await this.#useScroll());
    if ((this.type === "objeto") && this.actor && this.getFlag(SYSTEM_ID, "improvisado")) return used(await this.#useImprovised());
    // Kombuchas, perfumes, bombs, toxins and coatings: used (Ação de Movimento)
    if (this.actor && isProduct(this)) return used(await useProduct(this));
    if (this.type === "arma") return rollAttack(this);
    if (this.type === "magia") return castMagic(this);
    if (this.type === "manobra") return useManeuver(this);
    // Mana Blade, Mana Crush…: techniques that cast the spell they carry (user's request, 2026-12-15)
    if ((this.type === "tecnica") && this.getFlag(SYSTEM_ID, "magia")) return castMagic(this.asSpell());
    if (this.type === "tecnica") return useTechnique(this);
    return this.toChat();
  }

  /** A Mana technique as the spell it casts (not saved: it lives on its technique, same id). */
  asSpell() {
    const sys = foundry.utils.deepClone(this.getFlag(SYSTEM_ID, "magia") ?? {});
    return new CONFIG.Item.documentClass({ _id: this.id, name: this.name, img: this.img, type: "magia", system: sys }, { parent: this.actor });
  }

  /** A scroll of the Escriba: the spell or technique written on it, once, with no test and no cost. */
  async #useScroll() {
    const data = this.getFlag(SYSTEM_ID, "pergaminho");
    const actor = this.actor;
    const [item] = await actor.createEmbeddedDocuments("Item", [foundry.utils.mergeObject(data, {
      system: { custo: 0, ...(data.type === "magia" ? { dificuldade: 0 } : {}) }, flags: { [SYSTEM_ID]: { usoUnico: true } }
    }, { inplace: false })]);
    if (this.system.quantidade > 1) await this.update({ "system.quantidade": this.system.quantidade - 1 });
    else await this.delete();
    return (item.type === "magia") ? castMagic(item, { scroll: true }) : useTechnique(item);
  }

  /** An Item Improvisado breaks after its use (the torch burns half as long). */
  async #useImprovised() {
    const message = await this.toChat();
    if (/^tocha/i.test(this.name)) await applyEffect(this.actor, "tocha", 1, { source: this.actor, quiet: true });
    if (this.system.quantidade > 1) await this.update({ "system.quantidade": this.system.quantidade - 1 });
    else await this.delete();
    return message;
  }

  async toChat() {
    const sys = this.system;
    const L = k => game.i18n.localize(k);
    const facts = {
      arma: [["GM.Weapon.acerto", sys.acerto], ["GM.Weapon.dano", sys.dano], ["GM.Weapon.alcance", sys.alcance]],
      objeto: [["GM.Object.quantidade", sys.quantidade]],
      tecnica: [["GM.Technique.disciplina", DISCIPLINE_NAMES[sys.disciplina]], ["GM.Technique.ranque", sys.ranque], ["GM.Technique.tipo", TECHNIQUE_KINDS[sys.tipo]], ["GM.Technique.custo", sys.custo ? `${sys.custo} ${sys.recurso === "recurso" ? game.i18n.localize("GM.Technique.recursos") : "PEV"}` : ""]],
      heranca: [["GM.Heritage.chave", sys.chave]],
      linhagem: [["GM.Heritage.label", sys.heranca], ["GM.Heritage.bonus", sys.bonusText]],
      fruto: [["GM.Fruit.ponto", game.i18n.localize(CONFIG_GM.FRUITS[sys.ponto] ?? "")]]
    }[this.type] ?? [];
    const rows = facts.filter(([, v]) => (v !== "") && (v !== undefined) && (v !== null))
      .map(([k, v]) => `<dt>${L(k)}</dt><dd>${escape(v)}</dd>`).join("");
    const html = ["heranca", "linhagem"].includes(this.type);
    const body = html ? (sys.descricao ? `<div class="gm-card__text">${sys.descricao}</div>` : "")
      : (sys.descricao ? `<p>${escape(sys.descricao).replace(/\n/g, "<br>")}</p>` : "");
    if (this.type === "magia") {
      const content = `<div class="gm-card gm-card--magic">
        <header><img src="${escape(this.img)}" alt=""><div><small>${L("TYPES.Item.magia")}${sys.ranque ? ` · ${L("GM.Magic.ranque")} ${escape(sys.ranque)}` : ""}</small><h3>${escape(this.name)}</h3></div></header>
        ${sys.frase ? `<p class="gm-frase">“${escape(sys.frase)}”</p>` : ""}
        ${spellBlocks([[L("GM.Magic.custo"), sys.custo || ""], [L("GM.Magic.conjuracao"), sys.conjuracao], [L("GM.Magic.alcance"), sys.alcance], [L("GM.Magic.dificuldadeShort"), sys.dificuldade || ""]], sys.efeito)}
        ${body}
      </div>`;
      return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), content });
    }
    const content = `<div class="gm-card">
      <header><img src="${escape(this.img)}" alt=""><div><small>${L(`TYPES.Item.${this.type}`)}</small><h3>${escape(this.name)}</h3></div></header>
      ${rows ? `<dl>${rows}</dl>` : ""}
      ${body}
    </div>`;
    return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), content });
  }
}

Hooks.once("init", () => {
  console.log(`${SYSTEM_ID} | Guerreiros Mágicos RPG — inicializando`);
  CONFIG.GM = { ...CONFIG_GM, EFFECTS, DAMAGE_TYPES, TECHNIQUE_KINDS };
  registerEffects();
  registerEffectHooks();
  registerCombatHooks();
  registerCombat();
  registerWizard();
  registerLock();
  registerTokenBorder();
  registerTokenBars();
  registerTokenActions();
  registerDeities();
  registerUndo();
  registerMonsters();
  registerSuperiors();
  registerParty();
  registerTrade();
  registerMigrations();
  registerAreas();
  registerForge();
  registerSquads();
  registerGridHooks();
  registerAbilities();
  registerManeuvers();
  registerSpells();
  registerMasteries();
  registerClasses();
  registerHabs();
  registerWeapons();

  CONFIG.Actor.documentClass = GuerreirosActor;
  CONFIG.Item.documentClass = GuerreirosItem;
  CONFIG.Actor.dataModels.character = CharacterData;
  Object.assign(CONFIG.Item.dataModels, ITEM_MODELS);

  const { Actors, Items } = foundry.documents.collections;
  Actors.unregisterSheet("core", foundry.appv1.sheets.ActorSheet);
  Actors.registerSheet(SYSTEM_ID, CharacterSheet, { types: ["character"], makeDefault: true, label: "GM.Sheet.character" });
  Items.unregisterSheet("core", foundry.appv1.sheets.ItemSheet);
  Items.registerSheet(SYSTEM_ID, ItemSheet, { makeDefault: true, label: "GM.Sheet.item" });

  Handlebars.registerHelper("gm-eq", (a, b) => a === b);
  Handlebars.registerHelper("gm-num", v => (v !== null) && (v !== undefined));
  Handlebars.registerHelper("gm-versatile", w => /vers[aá]til/i.test(w?.system?.propriedades ?? ""));
  foundry.applications.handlebars.loadTemplates({ "gm-attr": `systems/${SYSTEM_ID}/templates/parts/attr.hbs` });
  registerChatButtons();

  game[SYSTEM_ID] = { config: CONFIG.GM, effects: { addStacks, setStacks, applyEffect, applyDamage, applyHealing, applyBarrier, beginAction }, abilities: { ABILITIES, useAbility }, spells: spellList, masteries: masteryList, criar: actor => CreationWizard.open(actor), alquimia: actor => AlchemyBench.open(actor), forja: actor => ForgeBench.open(actor) };
});

Hooks.once("ready", () => {
  registerSocket();
});

/** New items get an icon of their kind. */
Hooks.on("preCreateItem", (item, data) => {
  if (data.img && (data.img !== Item.DEFAULT_ICON)) return;
  const icon = {
    arma: "icons/weapons/swords/sword-guard-blue.webp",
    magia: "icons/magic/symbols/runes-star-blue.webp",
    objeto: "icons/containers/bags/pack-leather-white-tan.webp",
    tecnica: "icons/magic/light/explosion-star-glow-blue.webp",
    heranca: "icons/magic/life/heart-cross-strong-flame-blue.webp",
    linhagem: "icons/magic/life/heart-cross-blue.webp",
    manobra: "icons/magic/control/buff-flight-wings-runes-blue.webp",
    fruto: "icons/consumables/fruit/pomegranate-red.webp",
    legado: "icons/sundries/documents/document-sealed-brown-red.webp"
  }[item.type];
  if (icon) item.updateSource({ img: icon });
});
