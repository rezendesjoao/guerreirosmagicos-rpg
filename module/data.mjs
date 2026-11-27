import { BASE_SLOTS, DERIVED, DISCIPLINE_NAMES, GRADES, MAGICAL, PHYSICAL } from "./config.mjs";

const { fields } = foundry.data;
const { NumberField, StringField, HTMLField, SchemaField } = fields;

const int = (initial = 0, options = {}) => new NumberField({ required: true, nullable: false, integer: true, initial, ...options });
const text = (initial = "") => new StringField({ required: true, blank: true, initial });
const pool = initial => new SchemaField({ value: int(initial), max: int(initial, { min: 0 }) });

/**
 * The Magical Warrior. Attributes are typed; totals, Corpo, Mente, Defesa and the inventory spaces are derived
 * (prepareDerivedData, never stored).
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
        legado: text()
      }),
      vida: pool(10),
      energia: pool(10),
      mana: pool(5),
      fisicos: new SchemaField(Object.fromEntries(Object.keys(PHYSICAL).map(k => [k, int(0)]))),
      magicos: new SchemaField(Object.fromEntries(Object.keys(MAGICAL).map(k => [k, int(0)]))),
      destinos: new SchemaField({
        a: new SchemaField({ nome: text(), descricao: text() }),
        b: new SchemaField({ nome: text(), descricao: text() })
      }),
      heranca: new SchemaField({ tipo: text(), passiva: text() }),
      boletim: new SchemaField(Object.fromEntries(Object.keys(DISCIPLINE_NAMES).map(k => [k,
        new StringField({ required: true, blank: false, initial: "F", choices: GRADES })]))),
      zodia: int(0),
      espacosExtra: int(0),
      biografia: new SchemaField({ historia: new HTMLField(), anotacoes: new HTMLField() })
    };
  }

  prepareDerivedData() {
    const all = { ...this.fisicos, ...this.magicos };
    const sum = obj => Object.values(obj).reduce((a, b) => a + b, 0);
    this.totais = { fisico: sum(this.fisicos), magico: sum(this.magicos) };
    this.totais.geral = this.totais.fisico + this.totais.magico;
    this.derivados = {};
    for (const [key, d] of Object.entries(DERIVED)) this.derivados[key] = (all[d.from[0]] + all[d.from[1]]) / 2;
    this.espacos = { max: BASE_SLOTS + this.fisicos.forca + this.espacosExtra, usados: 0 };
    if (this.parent) this.espacos.usados = this.parent.items.filter(i => i.type === "objeto").length;
  }
}

const description = () => ({ descricao: text() });

export class WeaponData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { atributo: text(), dano: text(), alcance: text(), ...description() };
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

export const ITEM_MODELS = { arma: WeaponData, magia: MagicData, objeto: ObjectData, tecnica: TechniqueData };
