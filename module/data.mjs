import { ATTRIBUTES, BASE_SLOTS, CREATION, DERIVED, DISCIPLINE_NAMES, GRADES, MAGICAL, PHYSICAL, POOLS, SIZES } from "./config.mjs";

const { fields } = foundry.data;
const { NumberField, StringField, HTMLField, SchemaField, ArrayField, BooleanField } = fields;

const int = (initial = 0, options = {}) => new NumberField({ required: true, nullable: false, integer: true, initial, ...options });
const text = (initial = "") => new StringField({ required: true, blank: true, initial });

/** Bonuses a heritage type gives: one per attribute, plus Energia Vital and Mana Máxima. */
const bonusSchema = () => new SchemaField({
  ...Object.fromEntries(Object.keys(ATTRIBUTES).map(k => [k, int(0)])),
  energia: int(0),
  mana: int(0)
});

/** A choice a heritage asks for (the element of the scales, the noble house). */
const choiceSchema = () => new SchemaField({
  label: text(),
  options: new ArrayField(new StringField({ required: true, blank: false })),
  chosen: text()
});

/**
 * The Magical Warrior. Base attributes are typed (at most 7 each); the heritage type adds its bonuses. Totals,
 * Corpo, Mente, Defesa, Energia Vital and Mana Máxima and the inventory spaces are derived (never stored).
 */
export class CharacterData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      details: new SchemaField({
        alcunha: text(),
        genero: text(),
        idade: text(),
        altura: text(),
        peso: text(),
        legado: text(),
        divindade: text(),
        tamanho: new StringField({ required: true, blank: false, initial: "medio", choices: SIZES }),
        casa: text()
      }),
      energia: new SchemaField({ value: int(25), bonus: int(0) }),
      mana: new SchemaField({ value: int(0, { min: 0 }), bonus: int(0) }),
      capital: new SchemaField({ value: int(0, { min: 0 }), max: int(0, { min: 0 }) }),
      fisicos: new SchemaField(Object.fromEntries(Object.keys(PHYSICAL).map(k => [k, int(0, { min: -5, max: CREATION.max })]))),
      magicos: new SchemaField(Object.fromEntries(Object.keys(MAGICAL).map(k => [k, int(0, { min: -5, max: CREATION.max })]))),
      destinos: new SchemaField({
        a: new SchemaField({ nome: text(), descricao: text() }),
        b: new SchemaField({ nome: text(), descricao: text() })
      }),
      maestria: new SchemaField(Object.fromEntries(Object.keys(DISCIPLINE_NAMES).map(k => [k,
        new StringField({ required: true, blank: false, initial: "F", choices: GRADES })]))),
      zodia: int(0),
      espacosExtra: int(0),
      biografia: new SchemaField({ historia: new HTMLField(), anotacoes: new HTMLField() })
    };
  }

  /** v0.1: Reação became Agilidade, Vida was the same pool as Energia Vital, and the Boletim is now the Maestria. */
  static migrateData(source) {
    if (source.boletim && !source.maestria) source.maestria = source.boletim;
    const f = source.fisicos;
    if (f && ("reacao" in f) && !("agilidade" in f)) f.agilidade = f.reacao;
    if (source.vida && !source.energia?.bonus && (source.energia?.value === undefined)) source.energia = { value: source.vida.value };
    return super.migrateData(source);
  }

  prepareDerivedData() {
    const actor = this.parent;
    const tipo = actor?.items.find(i => i.type === "linhagem") ?? null;
    const bonus = tipo?.system.totalBonus ?? {};

    // Attributes: what was distributed plus the heritage
    this.atributos = {};
    for (const key of Object.keys(ATTRIBUTES)) {
      const base = (key in PHYSICAL) ? this.fisicos[key] : this.magicos[key];
      const extra = bonus[key] ?? 0;
      this.atributos[key] = { base, bonus: extra, total: base + extra };
    }
    const value = key => this.atributos[key].total;
    const sum = keys => keys.reduce((a, k) => a + value(k), 0);
    this.totais = { fisico: sum(Object.keys(PHYSICAL)), magico: sum(Object.keys(MAGICAL)) };
    this.totais.geral = this.totais.fisico + this.totais.magico;
    this.derivados = {};
    for (const [key, d] of Object.entries(DERIVED)) this.derivados[key] = Math.floor((value(d.from[0]) + value(d.from[1])) / 2);

    // The distribution of the creation: 10 physical, 5 mental, 5 free
    const physBase = Object.keys(PHYSICAL).reduce((a, k) => a + this.fisicos[k], 0);
    const mentBase = Object.keys(MAGICAL).reduce((a, k) => a + this.magicos[k], 0);
    const total = CREATION.physical + CREATION.mental + CREATION.free;
    this.pontos = {
      fisicos: physBase, mentais: mentBase, usados: physBase + mentBase, total,
      ok: (physBase + mentBase === total) && (physBase >= CREATION.physical) && (mentBase >= CREATION.mental)
    };

    // Pools
    this.energia.max = POOLS.energiaBase + (value("resiliencia") * POOLS.energiaPorResiliencia) + (bonus.energia ?? 0) + this.energia.bonus;
    this.mana.max = Math.max(0, value("sabedoria") * POOLS.manaPorSabedoria + (bonus.mana ?? 0) + this.mana.bonus);

    this.espacos = { max: BASE_SLOTS + value("forca") + this.espacosExtra, usados: 0 };
    if (actor) this.espacos.usados = actor.items.filter(i => i.type === "objeto").length;
  }
}

const description = () => ({ descricao: text() });

export class WeaponData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ranque: text(),
      acerto: text("2d6 + Precisão"),
      critico: int(2, { min: 1 }),
      dano: text(),
      alcance: text(),
      peso: text(),
      valor: text(),
      ...description()
    };
  }

  /** v0.1 kept the attribute apart: it becomes the hit formula. */
  static migrateData(source) {
    if (source.atributo && !source.acerto) source.acerto = `2d6 + ${source.atributo}`;
    return super.migrateData(source);
  }
}

export class MagicData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { custo: int(0, { min: 0 }), efeito: text(), alcance: text(), ...description() };
  }
}

export class ObjectData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { quantidade: int(1, { min: 0 }), ...description() };
  }
}

export class TechniqueData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      disciplina: new StringField({ required: true, blank: true, initial: "", choices: { "": "—", ...DISCIPLINE_NAMES } }),
      ...description()
    };
  }
}

/** A Blood Heritage (Morleniano, Dracun Squama…): its story, its key attributes and its shared abilities. */
export class HeritageData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { chave: text(), escolha: choiceSchema(), descricao: new HTMLField() };
  }
}

/** A type of a Blood Heritage (Plebeu, Draco…): bonuses, the attributes picked freely, the size and its own ability. */
export class LineageData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      heranca: text(),
      bonus: bonusSchema(),
      livres: int(0, { min: 0 }),
      escolhidos: new ArrayField(new StringField({ required: true, blank: false, choices: ATTRIBUTES })),
      tamanho: new StringField({ required: true, blank: true, initial: "", choices: { "": "—", ...SIZES } }),
      capital: new BooleanField({ initial: false }),
      escolha: choiceSchema(),
      descricao: new HTMLField()
    };
  }

  /** The fixed bonuses plus +1 in each attribute picked freely. */
  get totalBonus() {
    const total = { ...this.bonus };
    for (const key of new Set(this.escolhidos)) total[key] = (total[key] ?? 0) + 1;
    return total;
  }

  /** "+1 Força · +5 Mana Máxima · −2 Agilidade" */
  get bonusText() {
    const names = { ...Object.fromEntries(Object.entries(ATTRIBUTES).map(([k, v]) => [k, game.i18n.localize(v)])), energia: game.i18n.localize("GM.Pool.energia"), mana: game.i18n.localize("GM.Pool.manaMax") };
    const parts = Object.entries(this.bonus).filter(([, v]) => v).map(([k, v]) => `${v > 0 ? "+" : "−"}${Math.abs(v)} ${names[k]}`);
    if (this.livres) parts.push(game.i18n.format("GM.Heritage.free", { n: this.livres }));
    return parts.join(" · ");
  }
}

export const ITEM_MODELS = {
  arma: WeaponData, magia: MagicData, objeto: ObjectData, tecnica: TechniqueData, heranca: HeritageData, linhagem: LineageData
};
