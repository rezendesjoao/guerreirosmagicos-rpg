/** Rules data of Guerreiros Mágicos RPG. Labels are localization keys (lang/pt-BR.json). */

export const SYSTEM_ID = "guerreirosmagicos";

/** Physical attributes (their sum is the physical total). */
export const PHYSICAL = {
  forca: "GM.Attr.forca",
  reacao: "GM.Attr.reacao",
  precisao: "GM.Attr.precisao",
  resiliencia: "GM.Attr.resiliencia",
  percepcao: "GM.Attr.percepcao"
};

/** Magical attributes (their sum is the magical total). */
export const MAGICAL = {
  sabedoria: "GM.Attr.sabedoria",
  disciplina: "GM.Attr.disciplina",
  potencia: "GM.Attr.potencia"
};

/** Derived values: the average of two attributes. */
export const DERIVED = {
  corpo: { label: "GM.Derived.corpo", from: ["resiliencia", "forca"], formula: "(Res + Fo) / 2" },
  mente: { label: "GM.Derived.mente", from: ["sabedoria", "disciplina"], formula: "(Sab + Di) / 2" },
  defesa: { label: "GM.Derived.defesa", from: ["reacao", "percepcao"], formula: "(Rea + Per) / 2" }
};

/** Grades of the report card, from the lowest to the highest. */
export const GRADES = ["F", "E", "D", "C", "B", "A", "S"];

/** The disciplines of the report card, in its four rows of five. */
export const DISCIPLINES = [
  { laminas: "Lâminas", hastes: "Hastes", impacto: "Impacto", vetorial: "Vetorial", performatica: "Performática" },
  { escudos: "Escudos", energia: "Energia", criacao: "Criação", cosmica: "Cósmica", proibida: "Proibida" },
  { busca: "Busca", subterfugio: "Subterfúgio", conhecimento: "Conhecimento", alquimia: "Alquimia", influencia: "Influência" },
  { movimentacao: "Movimentação", animais: "Animais", fe: "Fé", invocacoes: "Invocações", autoridade: "Autoridade" }
];

/** Every discipline, key → name. */
export const DISCIPLINE_NAMES = Object.assign({}, ...DISCIPLINES);

/** Inventory spaces: 5 + 1 per point of Força. */
export const BASE_SLOTS = 5;
