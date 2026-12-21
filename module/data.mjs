import { pointState } from "./criacao/rules.mjs";
import { ARCANOS, ATTRIBUTES, DERIVED, DISCIPLINE_NAMES, FRUITS, GRADES, MAGICAL, MANA_STEP, MANEUVER_GROUPS, MATERIALS, MOVEMENT, PHYSICAL, POOLS, SHEET_RANKS, SHEET_RANK_ORDER, SIZES, SYSTEM_ID, WEAPON_CATEGORIES, rankForPoints } from "./config.mjs";
import { CREATURE_TYPES, markedTypes, typeBonus } from "./monstros-data.mjs";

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

/** The stacks of the effects an actor carries: { [effect id]: stacks } (a status effect with flags.guerreirosmagicos.stacks). */
export function effectStacks(actor) {
  const stacks = {};
  for (const effect of actor?.effects ?? []) {
    if (effect.disabled) continue;
    const n = Math.max(1, effect.getFlag?.("guerreirosmagicos", "stacks") ?? 1);
    for (const status of effect.statuses ?? []) stacks[status] = (stacks[status] ?? 0) + n;
  }
  return stacks;
}

/** What the effects change, summed over their stacks (per stack, or per 2 stacks for Geladura). */
export function effectMods(actor) {
  const mods = {};
  const add = (k, v) => { if (v) mods[k] = (mods[k] ?? 0) + v; };
  const table = CONFIG.GM?.EFFECTS ?? {};
  // An Elite or Boss of the Bestiário has the bonuses in its own numbers already (superiores.mjs `prontos`)
  const ready = new Set((actor?.effects ?? []).filter(e => !e.disabled && e.flags?.guerreirosmagicos?.prontos).flatMap(e => [...(e.statuses ?? [])]));
  for (const [id, n] of Object.entries(effectStacks(actor))) {
    if (ready.has(id)) continue;
    const capped = Math.min(n, table[id]?.cap ?? 10);
    for (const [key, per] of Object.entries(table[id]?.mods ?? {})) {
      if (key.endsWith("Por2")) add(key.slice(0, -4), per * Math.floor(capped / 2));
      else if (key.endsWith("Fixa")) add(key.slice(0, -4), per);
      else add(key, per * capped);
    }
  }
  // Postura Defensiva: +2 Defesa until the next action
  if (actor?.getFlag?.("guerreirosmagicos", "postura")) add("defesa", 2);
  // Mana Blade: Bruma Escaldante: +2 Defesa until the end of the round
  const mist = actor?.getFlag?.("guerreirosmagicos", "bruma");
  if (mist && (mist === (game.combat?.started ? `${game.combat.id}.${game.combat.round}` : "free"))) add("defesa", 2);
  // Emanação Titânica: +10 Energia Vital while it lasts
  if (actor?.getFlag?.("guerreirosmagicos", "emanacao")) add("energia", 10);
  // The stone of Petrificação: no action and +20 Redução de Dano
  const stone = (actor?.effects ?? []).some(e => !e.disabled && e.statuses?.has("petrificacao") && e.getFlag?.("guerreirosmagicos", "pedra"));
  if (stone) {
    add("pedra", 1);
    add("rd", 20);
  }
  // The Maestria techniques that change a number for good (Trabalho de Pernas, Coração Firme)
  for (const [key, v] of Object.entries(CONFIG.GM?.masteryMods?.(actor) ?? {})) add(key, v);
  // The weapons carried (Defesa +1 of the shields)
  for (const [key, v] of Object.entries(CONFIG.GM?.weaponMods?.(actor) ?? {})) add(key, v);
  return mods;
}

/** The effects a weapon, spell or maneuver applies: one per line, "Queimadura 3 Corpo 14" (name, stacks, test, difficulty). */
const effectLineSchema = () => new ArrayField(new SchemaField({
  id: text(), n: int(1, { min: 1 }), resist: text(), dc: text(), self: new BooleanField({ initial: false })
}));

/** Accent-insensitive key of a name. */
const plain = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** "Queimadura 3 Corpo 14", "Bravura 2 Si" (on oneself), "Provocar Mente Precisão" → effect lines. */
export function parseEffectLines(text) {
  const table = Object.values(CONFIG.GM?.EFFECTS ?? {}).sort((a, b) => b.name.length - a.name.length);
  return String(text ?? "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
    const key = plain(line);
    const effect = table.find(e => key.startsWith(plain(e.name)) || key.startsWith(e.id));
    if (!effect) return null;
    const rest = key.slice(key.startsWith(plain(effect.name)) ? plain(effect.name).length : effect.id.length).split(/[\s,;×]+/).filter(Boolean);
    const out = { id: effect.id, n: 1, resist: "", dc: "", self: false };
    for (const word of rest) {
      if (/^\d+$/.test(word) && !out.resist) out.n = Math.max(1, Number(word));
      else if (/^\d+$/.test(word)) out.dc = word;
      else if (word === "corpo" || word === "mente") out.resist = word;
      else if (/^(si|self|eu|proprio|usuario)$/.test(word)) out.self = true;
      else if (out.resist) out.dc = word;
    }
    return out;
  }).filter(Boolean);
}

/** Effect lines back to text. */
export function effectLinesText(lines) {
  const table = CONFIG.GM?.EFFECTS ?? {};
  const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : "");
  return (lines ?? []).map(l => [table[l.id]?.name ?? l.id, l.n, cap(l.resist), l.dc, l.self ? "Si" : ""].filter(v => (v !== "") && (v !== null)).join(" ")).join("\n");
}

/**
 * The Magical Warrior. Base attributes are typed (at most 7 each at creation); the heritage type and the effects add
 * to them. Totals, Corpo, Mente, Defesa, Energia Vital, Mana Máxima, Barreira Máxima, movement and the inventory
 * spaces are derived (never stored).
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
        divindade2: text(),
        tamanho: new StringField({ required: true, blank: false, initial: "medio", choices: SIZES }),
        casa: text(),
        tipo: text()
      }),
      energia: new SchemaField({ value: int(25), bonus: int(0) }),
      mana: new SchemaField({ value: int(0), bonus: int(0) }),
      barreira: new SchemaField({ value: int(0, { min: 0 }) }),
      deslocamento: new SchemaField({ base: int(MOVEMENT, { min: 0 }) }),
      capital: new SchemaField({ value: int(1, { min: 0 }), max: int(1, { min: 0 }) }),
      fisicos: new SchemaField(Object.fromEntries(Object.keys(PHYSICAL).map(k => [k, int(0, { min: -5, max: 30 })]))),
      magicos: new SchemaField(Object.fromEntries(Object.keys(MAGICAL).map(k => [k, int(0, { min: -5, max: 30 })]))),
      pontosExtra: new SchemaField({ fisicos: int(0, { min: 0 }), mentais: int(0, { min: 0 }), livres: int(0, { min: 0 }) }),
      pontosGastos: new SchemaField({ fisicos: int(0, { min: 0 }), mentais: int(0, { min: 0 }), livresFisicos: int(0, { min: 0 }), livresMentais: int(0, { min: 0 }) }),
      destinos: new SchemaField({
        a: new SchemaField({ nome: text(), descricao: text() }),
        b: new SchemaField({ nome: text(), descricao: text() })
      }),
      maestria: new SchemaField(Object.fromEntries(Object.keys(DISCIPLINE_NAMES).map(k => [k,
        new StringField({ required: true, blank: false, initial: "F", choices: GRADES })]))),
      exp: new SchemaField({ livre: int(0, { min: 0 }), ...Object.fromEntries(Object.keys(DISCIPLINE_NAMES).map(k => [k, int(0, { min: 0 })])) }),
      areia: new SchemaField({ value: int(0, { min: 0 }), max: int(0, { min: 0 }) }),
      zodia: int(0),
      /** The rank of the sheet (G … S): blank = what its points reach; it rises by itself, the GM sets it by hand. */
      ranque: new StringField({ required: true, blank: true, initial: "", choices: { "": "—", ...Object.fromEntries(SHEET_RANK_ORDER.map(k => [k, k])) } }),
      biografia: new SchemaField({ aparencia: new HTMLField(), personalidade: new HTMLField(), historia: new HTMLField(), objetivos: new HTMLField(), lacos: new HTMLField(), anotacoes: new HTMLField() })
    };
  }

  /**
   * v0.1: Reação became Agilidade, Vida was the same pool as Energia Vital, the Boletim is now the Maestria.
   * v0.3: Percepção is a mental attribute.
   */
  static migrateData(source) {
    if (source.boletim && !source.maestria) source.maestria = source.boletim;
    const f = source.fisicos;
    if (f && ("reacao" in f) && !("agilidade" in f)) f.agilidade = f.reacao;
    if (f && ("percepcao" in f)) {
      source.magicos ??= {};
      if (!("percepcao" in source.magicos)) source.magicos.percepcao = f.percepcao;
      delete f.percepcao;
    }
    if (source.vida && !source.energia?.bonus && (source.energia?.value === undefined)) source.energia = { value: source.vida.value };
    return super.migrateData(source);
  }

  /** Base attributes stop at 7 until the first milestone fruit. */
  get capped() {
    const e = this.pontosExtra;
    return !(e.fisicos || e.mentais || e.livres);
  }

  prepareDerivedData() {
    const actor = this.parent;
    const tipo = actor?.items.find(i => i.type === "linhagem") ?? null;
    const bonus = { ...(tipo?.system.totalBonus ?? {}) };
    // The creature types the GM marked (Goblinóides, Daemon) add theirs
    for (const [k, n] of Object.entries(typeBonus(actor))) bonus[k] = (bonus[k] ?? 0) + n;
    const mods = effectMods(actor);
    this.efeitos = mods;
    // The Tipo mirrors the Blood Heritage while the sheet has no other one written or marked (user's rule, 2026-12-21)
    const marked = markedTypes(actor) ?? [];
    this.tipoHeranca = marked.length ? marked.map(k => CREATURE_TYPES[k].name).join(" · ") : (actor?.items.find(i => i.type === "heranca")?.name ?? tipo?.system.heranca ?? "");
    this.tipoAtual = this.details.tipo.trim() || this.tipoHeranca;

    // Attributes: what was distributed, plus the heritage and the effects
    this.atributos = {};
    for (const key of Object.keys(ATTRIBUTES)) {
      const base = (key in PHYSICAL) ? this.fisicos[key] : this.magicos[key];
      const extra = (bonus[key] ?? 0) + (mods[key] ?? 0);
      this.atributos[key] = { base, bonus: extra, heranca: bonus[key] ?? 0, efeito: mods[key] ?? 0, total: base + extra };
    }
    const value = key => this.atributos[key].total;
    const sum = keys => keys.reduce((acc, k) => acc + value(k), 0);
    this.totais = { fisico: sum(Object.keys(PHYSICAL)), magico: sum(Object.keys(MAGICAL)) };
    this.totais.geral = this.totais.fisico + this.totais.magico;
    this.derivados = {};
    for (const [key, d] of Object.entries(DERIVED)) {
      this.derivados[key] = d.base + Math.floor((value(d.from[0]) + value(d.from[1])) / d.div) + (mods[key] ?? 0);
    }

    // The distribution: 7 physical, 7 mental, 7 free (plus what the milestone fruits gave)
    this.pontos = pointState(this.fisicos, this.magicos, this.pontosExtra, this.pontosGastos, this.parent?.flags?.[SYSTEM_ID]?.criacaoBase);

    // The rank: by the attribute points distributed (the GM's choice when set); a creature made by rank gets its Energia
    this.pontosAtributos = Object.keys(PHYSICAL).reduce((n, k) => n + this.fisicos[k], 0) + Object.keys(MAGICAL).reduce((n, k) => n + this.magicos[k], 0);
    this.ranqueAuto = rankForPoints(this.pontosAtributos);
    this.ranqueAtual = this.ranque || this.ranqueAuto;
    const rankInfo = SHEET_RANKS[this.ranqueAtual] ?? SHEET_RANKS.G;
    this.ranqueInfo = { ...rankInfo, letra: this.ranqueAtual, livres: rankInfo.pontos - this.pontosAtributos };
    const byRank = !!actor?.flags?.[SYSTEM_ID]?.criatura?.porRanque;

    // Pools: Energia Vital, Mana (it may go negative after a magical accident), Barreira (at most half the Energia)
    this.energia.max = POOLS.energiaBase + (value("resiliencia") * POOLS.energiaPorResiliencia) + (bonus.energia ?? 0) + (mods.energia ?? 0) + this.energia.bonus + (byRank ? rankInfo.pev : 0);
    // Elite +50%, Boss +100%
    if (mods.energiaPct) this.energia.max = Math.floor(this.energia.max * (1 + (mods.energiaPct / 100)));
    this.mana.max = Math.max(0, value("sabedoria") * POOLS.manaPorSabedoria + (bonus.mana ?? 0) + (mods.mana ?? 0) + this.mana.bonus);
    this.barreira.max = Math.floor(this.energia.max / 2);
    this.manaBonus = Math.max(0, Math.floor(this.mana.value / MANA_STEP));
    this.deslocamento.value = Math.max(0, (tipo?.system.deslocamento || this.deslocamento.base) + (mods.deslocamento ?? 0));
    if (actor?.getFlag?.("guerreirosmagicos", "agarrando")) this.deslocamento.value = Math.floor(this.deslocamento.value / 2);
    this.acerto = mods.acerto ?? 0;
    this.reducao = mods.rd ?? 0;
  }
}

const description = () => ({ descricao: text() });

/** Damage types a weapon or spell may deal. */
const DAMAGE_TYPE_KEYS = { fisico: "Físico", magico: "Mágico", calor: "Calor", frio: "Frio", eletrico: "Elétrico" };

/** The Maestria disciplines a weapon belongs to. */
export const WEAPON_DISCIPLINES = { "": "—", laminas: "Lâminas", hastes: "Hastes", impacto: "Impacto", vetorial: "Vetorial", escudos: "Escudos", performatica: "Performática" };

export class WeaponData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ranque: text(),
      disciplina: new StringField({ required: true, blank: true, initial: "", choices: WEAPON_DISCIPLINES }),
      tipo: text(),
      categoria: new StringField({ required: true, blank: true, initial: "", choices: WEAPON_CATEGORIES }),
      duasMaos: new BooleanField({ initial: false }),
      propriedades: text(),
      evolucao: text(),
      materiais: new SchemaField(Object.fromEntries(Object.keys(MATERIALS).map(k => [k, int(0, { min: 0 })]))),
      acerto: text("3d6 + Precisão"),
      critico: int(3, { min: 1 }),
      dano: text(),
      /** Blows in one action ("2", "1d8"); blank = read from the description and the property Ágil (rolls.mjs strikesOf). */
      golpes: text(),
      alcance: text(),
      elemento: new StringField({ required: true, blank: false, initial: "fisico", choices: DAMAGE_TYPE_KEYS }),
      efeitos: effectLineSchema(),
      peso: text(),
      valor: text(),
      /** Pontos de Durabilidade left (null = full; the most comes from the rank: forja.mjs `durabilityMax`). */
      durabilidade: new NumberField({ required: false, nullable: true, integer: true, initial: null, min: 0 }),
      /** What the forge did: times forged, Afiar / Balancear (0–3), Enferrujado, traits (duravel | fragil), effects put on. */
      forja: new SchemaField({
        vezes: int(0, { min: 0 }), afiar: int(0, { min: 0, max: 3 }), balancear: int(0, { min: 0, max: 3 }),
        enferrujada: new BooleanField({ initial: false }),
        tracos: new ArrayField(new StringField({ required: true, blank: false })),
        efeitos: new ArrayField(new StringField({ required: true, blank: false }))
      }),
      ...description()
    };
  }

  /** v0.1 kept the attribute apart: it becomes the hit formula. */
  static migrateData(source) {
    if (source.atributo && !source.acerto) source.acerto = `2d6 + ${source.atributo}`;
    return super.migrateData(source);
  }
}

/** How a spell is cast. */
export const CASTINGS = { "": "—", "Rápida": "Rápida", "Normal": "Normal", "Total": "Total", "Conjunta": "Conjunta", "Reação": "Reação" };

/**
 * A spell: its words, cost (paid in Mana or Energia Vital, the caster's choice), range, casting, difficulty, level
 * and rank, a summary for the table and the rolls it makes (damage, healing, durability…: label = formula).
 */
export class MagicData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      frase: text(),
      custo: int(0, { min: 0 }),
      alcance: text(),
      conjuracao: new StringField({ required: true, blank: true, initial: "", choices: CASTINGS }),
      reacao: new BooleanField({ initial: false }),
      dificuldade: int(0, { min: 0 }),
      nivel: text(),
      ranque: text(),
      arcano: new StringField({ required: true, blank: true, initial: "", choices: { "": "—", ...Object.fromEntries(Object.entries(ARCANOS).map(([k, v]) => [k, v.label])) } }),
      efeito: text(),
      elemento: new StringField({ required: true, blank: false, initial: "magico", choices: DAMAGE_TYPE_KEYS }),
      efeitos: effectLineSchema(),
      rolagens: new ArrayField(new SchemaField({ rotulo: text(), formula: text(), unidade: text() })),
      ...description()
    };
  }

  /** The rolls typed as lines: "Dano = 1d6 + Pot", "Duração = Pot*10 horas". */
  get rolagensText() {
    return this.rolagens.map(r => `${r.rotulo} = ${r.formula}${r.unidade ? ` ${r.unidade}` : ""}`).join("\n");
  }

  static parseRolagens(text) {
    return String(text ?? "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
      const [rotulo, ...rest] = line.split("=");
      let formula = rest.join("=").trim();
      if (!formula) return { rotulo: "Efeito", formula: rotulo.trim(), unidade: "" };
      const unit = formula.match(/^(.*?)\s+([\p{L}]{3,})$/u);
      const known = unit && !/^(for|forca|força|agi|agilidade|pre|precisao|precisão|res|resiliencia|resiliência|per|percepcao|percepção|sab|sabedoria|dis|disciplina|pot|potencia|potência|corpo|mente|defesa)$/i.test(unit[2]);
      if (known) formula = unit[1];
      return { rotulo: rotulo.trim(), formula, unidade: known ? unit[2] : "" };
    });
  }
}

export class ObjectData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { quantidade: int(1, { min: 0 }), valor: text(), grimorio: text(), ...description() };
  }
}

/** Kinds of a Maestria technique. */
export const TECHNIQUE_KINDS = {
  "": "—", passiva: "Passiva", tecnica: "Técnica", reacao: "Reação", acao: "Ação", musical: "Técnica Musical",
  especializacao: "Especialização", narrativa: "Narrativa", informacao: "Informação", vazio: "A definir"
};

/**
 * A Maestria technique: its discipline and rank (E, D, C, B), its kind, its cost (in PEVs or in resources, Mana or
 * PEVs at the user's choice) and the key module/masteries.mjs automates it by (`chave`, "laminas.corte-duplo").
 */
export class TechniqueData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      disciplina: new StringField({ required: true, blank: true, initial: "", choices: { "": "—", ...DISCIPLINE_NAMES } }),
      chave: text(),
      ranque: text(),
      tipo: new StringField({ required: true, blank: true, initial: "", choices: TECHNIQUE_KINDS }),
      custo: int(0, { min: 0 }),
      recurso: new StringField({ required: true, blank: true, initial: "", choices: { "": "—", pev: "PEV", recurso: "Recurso" } }),
      notas: text(),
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
      deslocamento: int(0, { min: 0 }),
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

/** A Mana maneuver: what it costs in Mana, whether it stacks, what it does. Using it never gives Mana back. */
export class ManeuverData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      grupo: new StringField({ required: true, blank: true, initial: "", choices: { "": "—", ...MANEUVER_GROUPS } }),
      custo: int(0, { min: 0 }),
      acumulavel: text(),
      efeitos: effectLineSchema(),
      ...description()
    };
  }
}

/** A milestone fruit the GM hands out: one more physical, mental or free point, or experience of the Maestria (`quantia`). It is eaten from the inventory. */
export class FruitData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ponto: new StringField({ required: true, blank: false, initial: "livre", choices: FRUITS }),
      quantia: int(10, { min: 1 }),
      ...description()
    };
  }
}

/** A legacy: what the character did before becoming a Magical Warrior, its starting inventory and what it allows. */
export class LegacyData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { grupo: text(), itens: new ArrayField(new StringField({ required: true, blank: false })), zodia: int(0), ...description() };
  }
}

export const ITEM_MODELS = {
  legado: LegacyData,
  manobra: ManeuverData, fruto: FruitData,
  arma: WeaponData, magia: MagicData, objeto: ObjectData, tecnica: TechniqueData, heranca: HeritageData, linhagem: LineageData
};
