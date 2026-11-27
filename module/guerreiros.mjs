/**
 * Guerreiros Mágicos RPG — Foundry VTT system.
 * Entry point: data models, the item's chat card and the sheets.
 */
import * as CONFIG_GM from "./config.mjs";
import { CharacterData, ITEM_MODELS } from "./data.mjs";
import { CharacterSheet, ItemSheet } from "./sheets.mjs";

const { SYSTEM_ID, DISCIPLINE_NAMES } = CONFIG_GM;

const escape = s => foundry.utils.escapeHTML(String(s ?? ""));

/** Items post a card with their name, their numbers and their description. */
class GuerreirosItem extends Item {
  async toChat() {
    const sys = this.system;
    const L = k => game.i18n.localize(k);
    const facts = {
      arma: [["GM.Weapon.atributo", sys.atributo], ["GM.Weapon.dano", sys.dano], ["GM.Weapon.alcance", sys.alcance]],
      magia: [["GM.Magic.custo", sys.custo ? `${sys.custo} ${L("GM.Pool.manaShort")}` : ""], ["GM.Magic.efeito", sys.efeito], ["GM.Magic.alcance", sys.alcance]],
      objeto: [["GM.Object.quantidade", sys.quantidade]],
      tecnica: [["GM.Technique.disciplina", DISCIPLINE_NAMES[sys.disciplina]]]
    }[this.type] ?? [];
    const rows = facts.filter(([, v]) => (v !== "") && (v !== undefined) && (v !== null))
      .map(([k, v]) => `<dt>${L(k)}</dt><dd>${escape(v)}</dd>`).join("");
    const content = `<div class="gm-card">
      <header><img src="${escape(this.img)}" alt=""><div><small>${L(`TYPES.Item.${this.type}`)}</small><h3>${escape(this.name)}</h3></div></header>
      ${rows ? `<dl>${rows}</dl>` : ""}
      ${sys.descricao ? `<p>${escape(sys.descricao).replace(/\n/g, "<br>")}</p>` : ""}
    </div>`;
    return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), content });
  }
}

Hooks.once("init", () => {
  console.log(`${SYSTEM_ID} | Guerreiros Mágicos RPG — inicializando`);
  CONFIG.GM = CONFIG_GM;

  CONFIG.Item.documentClass = GuerreirosItem;
  CONFIG.Actor.dataModels.character = CharacterData;
  Object.assign(CONFIG.Item.dataModels, ITEM_MODELS);

  const { Actors, Items } = foundry.documents.collections;
  Actors.unregisterSheet("core", foundry.appv1.sheets.ActorSheet);
  Actors.registerSheet(SYSTEM_ID, CharacterSheet, { types: ["character"], makeDefault: true, label: "GM.Sheet.character" });
  Items.unregisterSheet("core", foundry.appv1.sheets.ItemSheet);
  Items.registerSheet(SYSTEM_ID, ItemSheet, { makeDefault: true, label: "GM.Sheet.item" });

  Handlebars.registerHelper("gm-eq", (a, b) => a === b);

  game[SYSTEM_ID] = { config: CONFIG_GM };
});

/** New items get an icon of their kind. */
Hooks.on("preCreateItem", (item, data) => {
  if (data.img && (data.img !== Item.DEFAULT_ICON)) return;
  const icon = {
    arma: "icons/weapons/swords/sword-guard-blue.webp",
    magia: "icons/magic/symbols/runes-star-blue.webp",
    objeto: "icons/containers/bags/pack-leather-white-tan.webp",
    tecnica: "icons/magic/light/explosion-star-glow-blue.webp"
  }[item.type];
  if (icon) item.updateSource({ img: icon });
});
