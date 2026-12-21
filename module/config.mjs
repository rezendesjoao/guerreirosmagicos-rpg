/** Rules data of Guerreiros Mágicos RPG. Labels are localization keys (lang/pt-BR.json). */

export const SYSTEM_ID = "guerreirosmagicos";

/** Physical attributes (their sum is the physical total). */
export const PHYSICAL = {
  forca: "GM.Attr.forca",
  agilidade: "GM.Attr.agilidade",
  precisao: "GM.Attr.precisao",
  resiliencia: "GM.Attr.resiliencia"
};

/** Mental attributes (their sum is the mental total). Percepção comes first (the GM's answer P3). */
export const MAGICAL = {
  percepcao: "GM.Attr.percepcao",
  sabedoria: "GM.Attr.sabedoria",
  disciplina: "GM.Attr.disciplina",
  potencia: "GM.Attr.potencia"
};

export const ATTRIBUTES = { ...PHYSICAL, ...MAGICAL };

/** Derived values ("somatic" attributes): base + the sum of two attributes, divided and rounded down. */
export const DERIVED = {
  corpo: { label: "GM.Derived.corpo", from: ["resiliencia", "forca"], base: 0, div: 2, formula: "(Res + Fo) / 2" },
  mente: { label: "GM.Derived.mente", from: ["sabedoria", "disciplina"], base: 0, div: 2, formula: "(Sab + Di) / 2" },
  defesa: { label: "GM.Derived.defesa", from: ["agilidade", "percepcao"], base: 10, div: 2, formula: "10 + (Agi + Per) / 2" }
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

/**
 * Creation: 5 points in physical attributes, 5 in mental ones, 5 free; at most 7 in each (before the heritage). User's
 * rule of 2026-12-14 (it was 7/7/7): a sheet made before keeps its own in `flags.criacaoBase` (migracao.mjs).
 */
export const CREATION = { physical: 5, mental: 5, free: 5, max: 7 };
/** The points of creation before 2026-12-14. */
export const OLD_CREATION = { physical: 7, mental: 7, free: 7, max: 7 };

/** Movement: 4 spaces (5 quadruped, 6 mounted, 5 flying). */
export const MOVEMENT = 4;

/** Every 5 points of Mana give +1 to every test (attack, casting, resistance, attribute); never to damage or healing. */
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
// In the order spells are always listed (user's request, 2026-12-10; Arcana is Ruína since 2026-12-21): Ruína, Cura, Proteção,
// Sol, Céu, Terra, Água, Lua, Estrela, Proibida.
export const ARCANOS = {
  ruina: { label: "Ruína", disciplina: "energia" },
  cura: { label: "Cura", disciplina: "energia" },
  protecao: { label: "Proteção", disciplina: "energia" },
  sol: { label: "Sol", disciplina: "cosmica" },
  ceu: { label: "Céu", disciplina: "criacao" },
  terra: { label: "Terra", disciplina: "criacao" },
  agua: { label: "Água", disciplina: "criacao" },
  lua: { label: "Lua", disciplina: "cosmica" },
  estrela: { label: "Estrela", disciplina: "cosmica" },
  proibida: { label: "Proibida", disciplina: "proibida" }
};
/** The color of each arcano (the same as styles/criacao.css `.gm-arc--*`): the areas a spell leaves wear it. */
export const ARCANO_COLORS = {
  ruina: "#8b3fd9", cura: "#2fae5c", protecao: "#c9ced6", ceu: "#6ec6ff", terra: "#f08a24", agua: "#1f4fb8", sol: "#f5c518",
  lua: "#7d8fa8", estrela: "#c8a2f0", proibida: "#c1121f"
};
const ARCANO_ORDER = Object.keys(ARCANOS);
const RANK_ORDER = ["F", "E", "D", "C", "B", "A", "S"];
/** Where an arcano goes in the lists (one without arcano, last). */
export const arcanoRank = key => { const i = ARCANO_ORDER.indexOf(key); return (i < 0) ? ARCANO_ORDER.length : i; };
/** Sort spells (items, or plain { arcano, ranque, name }): by arcano in that order, then rank, then name. */
export function bySpellOrder(a, b) {
  const arc = x => x?.system?.arcano ?? x?.arcano ?? "";
  const rank = x => RANK_ORDER.indexOf(x?.system?.ranque ?? x?.ranque ?? "");
  return (arcanoRank(arc(a)) - arcanoRank(arc(b))) || (rank(a) - rank(b)) || String(a?.name ?? "").localeCompare(String(b?.name ?? ""));
}

/** Weapons: categories, the materials that make them. */
export const WEAPON_CATEGORIES = { "": "—", leve: "Leve", media: "Média", pesada: "Pesada" };
export const MATERIALS = { aurefer: "Aurefer", virideum: "Virídeum", copravel: "Copravel", mitralis: "Mitralis" };

/** Milestone fruits: what each gives (a point to distribute, or experience of the Maestria). */
export const FRUITS = { fisico: "GM.Fruit.fisico", mental: "GM.Fruit.mental", livre: "GM.Fruit.livre", maestria: "GM.Fruit.maestria" };

/** Mana maneuvers' groups. */
export const MANEUVER_GROUPS = { fisica: "Física", magica: "Mágica", defensiva: "Defensiva" };

/** Pools: Energia Vital = 25 + Resiliência × 3; Mana Máxima = Sabedoria × 2 (both plus the heritage's bonus). */
export const POOLS = { energiaBase: 25, energiaPorResiliencia: 3, manaPorSabedoria: 2 };

/** Every test (attribute, Corpo, Mente, the Disciplina of a spell) rolls 3d6 + the value; three equal dice are a critical. */
export const TEST_DICE = 3;

/** Test difficulties. */
export const DIFFICULTIES = [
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
  minusculo: "Minúsculo",
  pequeno: "Pequeno",
  medio: "Médio",
  grande: "Grande",
  enorme: "Enorme",
  gigante: "Gigante"
};

/** What a size changes: the space the token takes, the reach of its weapons and the Corpo test against a push. */
export const SIZE_RULES = {
  diminuto: { space: 0.25, reach: -1, push: -2 },
  minusculo: { space: 0.5, reach: -1, push: -1 },
  pequeno: { space: 1, reach: 0, push: 0 },
  medio: { space: 1, reach: 0, push: 0 },
  grande: { space: 2, reach: 1, push: 1 },
  enorme: { space: 3, reach: 2, push: 2 },
  gigante: { space: 4, reach: 3, push: 3 }
};

/** The gods of Granblue a character may follow. */
export const GODS = ["Rhomir Odar", "Benelavera", "Mordecai", "Gloandi", "Okagi", "Leharim", "Aaas", "Belialluin"];

/** Experience (pontos de maestria) each rank of a discipline asks for. */
export const GRADE_XP = { E: 10, D: 20, C: 30, B: 50, A: 75, S: 100 };

/** Stacks an activator, ability or spell applies when the text does not say how many, and the cap of every effect. */
export const DEFAULT_STACKS = 3;
export const MAX_STACKS = 10;

/** Each rank a weapon is above the Maestria of who uses it: −2 to hit and damage. */
export const RANK_PENALTY = 2;

/** The actions of a turn. */
export const ACTIONS = { padrao: "Padrão", rapida: "Rápida", movimento: "Movimento" };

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

/**
 * Ranks of a sheet (user's table, 2026-12-15): the attribute points it has in all, the most in one attribute and the
 * Energia Vital a creature of that rank gets on top. Every sheet has a rank: it rises by itself as the points grow
 * (`rankForPoints`), and the GM may set any one by hand.
 */
export const SHEET_RANKS = {
  G: { pontos: 5, max: 3, pev: 0 },
  F: { pontos: 10, max: 4, pev: 0 },
  E: { pontos: 15, max: 5, pev: 0 },
  D: { pontos: 20, max: 6, pev: 10 },
  C: { pontos: 25, max: 7, pev: 15 },
  B: { pontos: 30, max: 8, pev: 20 },
  A: { pontos: 40, max: 10, pev: 25 },
  S: { pontos: 50, max: 15, pev: 30 }
};
export const SHEET_RANK_ORDER = Object.keys(SHEET_RANKS);
/** The rank a sum of attribute points reaches (below 5, still G). */
export function rankForPoints(sum) {
  let out = "G";
  for (const [k, r] of Object.entries(SHEET_RANKS)) if (sum >= r.pontos) out = k;
  return out;
}

/** What a creature sheet may be (user's request, 2026-12-15): the units of a Squad and the plain monster. */
export const UNIT_KINDS = { monstro: "Monstro", mercenario: "Mercenário", familiar: "Familiar", cimelio: "Cimélio", mimico: "Mímico", inocente: "Inocente" };
/** Units that have Durabilidade (an object's points, shown in gray) instead of Energia Vital. */
export const OBJECT_UNITS = ["cimelio", "mimico"];
