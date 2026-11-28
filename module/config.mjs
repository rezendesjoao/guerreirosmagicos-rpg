/** Rules data of Guerreiros Mágicos RPG. Labels are localization keys (lang/pt-BR.json). */

export const SYSTEM_ID = "guerreirosmagicos";

/** Physical attributes (their sum is the physical total). */
export const PHYSICAL = {
  forca: "GM.Attr.forca",
  agilidade: "GM.Attr.agilidade",
  precisao: "GM.Attr.precisao",
  resiliencia: "GM.Attr.resiliencia"
};

/** Mental attributes (their sum is the mental total). Percepção moved here in v0.3. */
export const MAGICAL = {
  sabedoria: "GM.Attr.sabedoria",
  disciplina: "GM.Attr.disciplina",
  potencia: "GM.Attr.potencia",
  percepcao: "GM.Attr.percepcao"
};

export const ATTRIBUTES = { ...PHYSICAL, ...MAGICAL };

/** Derived values ("somatic" attributes): base + the sum of two attributes, divided and rounded down. */
export const DERIVED = {
  corpo: { label: "GM.Derived.corpo", from: ["resiliencia", "forca"], base: 0, div: 2, formula: "(Res + Fo) / 2" },
  mente: { label: "GM.Derived.mente", from: ["sabedoria", "disciplina"], base: 0, div: 2, formula: "(Sab + Di) / 2" },
  defesa: { label: "GM.Derived.defesa", from: ["agilidade", "percepcao"], base: 10, div: 1, formula: "10 + Agi + Per" }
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

/** Creation: 5 points in physical attributes, 5 in mental ones, 5 free; at most 7 in each (before the heritage). */
export const CREATION = { physical: 5, mental: 5, free: 5, max: 7 };

/** Movement: 4 spaces (5 quadruped, 6 mounted, 5 flying). */
export const MOVEMENT = 4;

/** Every 5 points of Mana give +1 to every roll. */
export const MANA_STEP = 5;

/** Magical accidents: how much the Disciplina test missed by → what happens (the last one also on 1-1-1). */
export const ACCIDENTS = [
  { upTo: 1, key: "dreno" },
  { upTo: 3, key: "queima" },
  { upTo: 5, key: "alvo" },
  { upTo: 7, key: "perdido" },
  { upTo: Infinity, key: "tormento" }
];

/** Arcanos of magic, and the Maestria discipline each belongs to. */
export const ARCANOS = {
  sol: { label: "Sol", disciplina: "cosmica" },
  lua: { label: "Lua", disciplina: "cosmica" },
  estrela: { label: "Estrela", disciplina: "cosmica" },
  ceu: { label: "Céu", disciplina: "criacao" },
  agua: { label: "Água", disciplina: "criacao" },
  terra: { label: "Terra", disciplina: "criacao" },
  ruina: { label: "Ruína", disciplina: "energia" },
  cura: { label: "Cura", disciplina: "energia" },
  protecao: { label: "Proteção", disciplina: "energia" },
  proibida: { label: "Proibida", disciplina: "proibida" }
};

/** Weapons: categories, the materials that make them. */
export const WEAPON_CATEGORIES = { "": "—", leve: "Leve", media: "Média", pesada: "Pesada" };
export const MATERIALS = { aurefer: "Aurefer", virideum: "Virídeum", copravel: "Copravel", mitralis: "Mitralis" };

/** Milestone fruits: what point each gives. */
export const FRUITS = { fisico: "GM.Fruit.fisico", mental: "GM.Fruit.mental", livre: "GM.Fruit.livre" };

/** Mana maneuvers' groups. */
export const MANEUVER_GROUPS = { fisica: "Física", magica: "Mágica", defensiva: "Defensiva" };

/** Pools: Energia Vital = 25 + Resiliência × 3; Mana Máxima = Sabedoria × 2 (both plus the heritage's bonus). */
export const POOLS = { energiaBase: 25, energiaPorResiliencia: 3, manaPorSabedoria: 2 };

/** Every test (attribute, Corpo, Mente, the Disciplina of a spell) rolls 3d6 + the value; three equal dice are a critical. */
export const TEST_DICE = 3;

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
