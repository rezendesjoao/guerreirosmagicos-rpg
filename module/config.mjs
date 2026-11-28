/** Rules data of Guerreiros Mágicos RPG. Labels are localization keys (lang/pt-BR.json). */

export const SYSTEM_ID = "guerreirosmagicos";

/** Physical attributes (their sum is the physical total). */
export const PHYSICAL = {
  forca: "GM.Attr.forca",
  agilidade: "GM.Attr.agilidade",
  precisao: "GM.Attr.precisao",
  resiliencia: "GM.Attr.resiliencia",
  percepcao: "GM.Attr.percepcao"
};

/** Magical (mental) attributes (their sum is the magical total). */
export const MAGICAL = {
  sabedoria: "GM.Attr.sabedoria",
  disciplina: "GM.Attr.disciplina",
  potencia: "GM.Attr.potencia"
};

export const ATTRIBUTES = { ...PHYSICAL, ...MAGICAL };

/** Derived values ("somatic" attributes): the average of two attributes, rounded down. */
export const DERIVED = {
  corpo: { label: "GM.Derived.corpo", from: ["resiliencia", "forca"], formula: "(Res + Fo) / 2" },
  mente: { label: "GM.Derived.mente", from: ["sabedoria", "disciplina"], formula: "(Sab + Di) / 2" },
  defesa: { label: "GM.Derived.defesa", from: ["agilidade", "percepcao"], formula: "(Agi + Per) / 2" }
};

/** Names an attribute may take inside a formula typed by a player ("5d4 + Precisão", "1d6 + Fo + 2"). */
export const FORMULA_NAMES = {
  forca: ["força", "forca", "for", "fo"],
  agilidade: ["agilidade", "agi", "reação", "reacao", "rea"],
  precisao: ["precisão", "precisao", "pre"],
  resiliencia: ["resiliência", "resiliencia", "res"],
  percepcao: ["percepção", "percepcao", "per"],
  sabedoria: ["sabedoria", "sab"],
  disciplina: ["disciplina", "dis", "di"],
  potencia: ["potência", "potencia", "pot"],
  corpo: ["corpo"],
  mente: ["mente"],
  defesa: ["defesa"]
};

/** Creation: 10 points in physical attributes, 5 in mental ones, 5 free; at most 7 in each (before the heritage). */
export const CREATION = { physical: 10, mental: 5, free: 5, max: 7 };

/** Pools: Energia Vital = 25 + Resiliência × 3; Mana Máxima = Sabedoria × 2 (both plus the heritage's bonus). */
export const POOLS = { energiaBase: 25, energiaPorResiliencia: 3, manaPorSabedoria: 2 };

/** Test difficulties. */
export const DIFFICULTIES = [
  { value: 8, label: "Muito Fácil" },
  { value: 10, label: "Fácil" },
  { value: 12, label: "Normal" },
  { value: 14, label: "Complicado" },
  { value: 16, label: "Difícil" },
  { value: 18, label: "Muito Difícil" },
  { value: 20, label: "Lendário" }
];

/** Sizes. */
export const SIZES = {
  diminuto: "Diminuto",
  pequeno: "Pequeno",
  medio: "Médio",
  grande: "Grande",
  enorme: "Enorme"
};

/** Grades of the mastery (Maestria), from the lowest to the highest. */
export const GRADES = ["F", "E", "D", "C", "B", "A", "S"];

/** The disciplines of the mastery (Maestria), in its four rows of five. */
export const DISCIPLINES = [
  { laminas: "Lâminas", hastes: "Hastes", impacto: "Impacto", vetorial: "Vetorial", escudos: "Escudos" },
  { performatica: "Performática", energia: "Energia", criacao: "Criação", cosmica: "Cósmica", proibida: "Proibida" },
  { busca: "Busca", subterfugio: "Subterfúgio", conhecimento: "Conhecimento", alquimia: "Alquimia", influencia: "Influência" },
  { movimentacao: "Movimentação", animais: "Animais", fe: "Fé", invocacoes: "Invocações", autoridade: "Autoridade" }
];

/** Every discipline, key → name. */
export const DISCIPLINE_NAMES = Object.assign({}, ...DISCIPLINES);

/** Inventory spaces: 5 + 1 per point of Força. */
export const BASE_SLOTS = 5;
