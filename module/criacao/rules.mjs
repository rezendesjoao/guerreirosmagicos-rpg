/**
 * The rules of making a character and of growing: what may be spent, where, and why not. Pure functions, used by the
 * data model, the wizard, the sheet and the lock (module/criacao/lock.mjs).
 */
import { CREATION, GRADES, GRADE_XP, MAGICAL, PHYSICAL, SYSTEM_ID } from "../config.mjs";

/** Ranks that have techniques to learn, in order. */
export const TECH_RANKS = ["E", "D", "C", "B"];
/** Techniques that cannot be picked: information and the ones still without a text. */
const NOT_PICKABLE = ["informacao", "vazio"];
/** The languages of the compendium Maestrias. */
export const LANGUAGES = ["hermes", "ladon", "pan", "metis", "quiron", "inari"].map(k => `conhecimento.${k}`);

const sum = (keys, values) => Object.keys(keys).reduce((t, k) => t + (Number(values?.[k]) || 0), 0);

/** The points of creation (5 physical, 5 mental and 5 free); a point beyond a group's own comes out of the free ones. */
function creationState(P, M, extra = { fisicos: 0, mentais: 0, livres: 0 }, base = CREATION) {
  const phys = base.physical + extra.fisicos;
  const ment = base.mental + extra.mentais;
  const free = base.free + extra.livres;
  const usedFree = Math.max(0, P - phys) + Math.max(0, M - ment);
  return { phys, ment, free, usedFree, over: Math.max(0, usedFree - free), fisicos: Math.max(0, phys - P), mentais: Math.max(0, ment - M), livres: Math.max(0, free - usedFree) };
}

/**
 * The points of the attributes: the ones of creation and the ones of the fruits, each kept apart (a physical fruit is
 * spent on a physical attribute, whatever creation's free points went to).
 * @param {object} fisicos  Base values of the physical attributes
 * @param {object} magicos  Base values of the mental ones
 * @param {object} extra    { fisicos, mentais, livres } given by fruits
 * @param {object} gastos   { fisicos, mentais, livresFisicos, livresMentais } of the fruits already spent
 */
export function pointState(fisicos, magicos, extra = {}, gastos = {}, base = CREATION) {
  base = base ?? CREATION;
  const P = sum(PHYSICAL, fisicos);
  const M = sum(MAGICAL, magicos);
  const e = { fisicos: extra.fisicos ?? 0, mentais: extra.mentais ?? 0, livres: extra.livres ?? 0 };
  const g = { f: gastos.fisicos ?? 0, m: gastos.mentais ?? 0, lf: gastos.livresFisicos ?? 0, lm: gastos.livresMentais ?? 0 };
  let c = creationState(P - g.f - g.lf, M - g.m - g.lm, undefined, base);
  let fruit = { fisicos: Math.max(0, e.fisicos - g.f), mentais: Math.max(0, e.mentais - g.m), livres: Math.max(0, e.livres - g.lf - g.lm) };
  // A sheet from before the points of the fruits were told apart: the fruits cover what passes creation
  if (c.over && !(g.f || g.m || g.lf || g.lm)) {
    c = creationState(P, M, e, base);
    fruit = { fisicos: 0, mentais: 0, livres: 0 };
  }
  const left = { fisicos: c.fisicos + fruit.fisicos, mentais: c.mentais + fruit.mentais, livres: c.livres + fruit.livres };
  const restam = left.fisicos + left.mentais + left.livres;
  return {
    fisicos: P, mentais: M, usados: P + M, total: (base.physical + base.mental + base.free) + e.fisicos + e.mentais + e.livres,
    minFisicos: c.phys, minMentais: c.ment, livres: c.free, criacao: c, fruto: fruit,
    left, over: c.over, restam, ok: !c.over && !restam, max: (e.fisicos || e.mentais || e.livres) ? 30 : CREATION.max,
    podeFisico: !c.over && ((left.fisicos > 0) || (left.livres > 0)), podeMental: !c.over && ((left.mentais > 0) || (left.livres > 0))
  };
}

/**
 * Which pool the next point of a group comes from: creation's own, creation's free, the group's fruit, the free fruit
 * (null: none). `gasto` is the fruit counter it adds to.
 */
export function poolFor(state, group) {
  const own = (group === "fisicos") ? "fisicos" : "mentais";
  if (state.over) return null;
  if (state.criacao[own]) return { pool: own, gasto: null };
  if (state.criacao.livres) return { pool: "livres", gasto: null };
  if (state.fruto[own]) return { pool: own, gasto: own };
  if (state.fruto.livres) return { pool: "livres", gasto: (group === "fisicos") ? "livresFisicos" : "livresMentais" };
  return null;
}

/** Why an attribute cannot go to a value (null: it can). `values` = { fisicos, magicos }. */
export function denyValue(values, extra, key, value, gastos = {}, base = CREATION) {
  const group = (key in PHYSICAL) ? "fisicos" : "magicos";
  const now = values[group][key] ?? 0;
  const state = pointState(values.fisicos, values.magicos, extra, gastos, base);
  if (value < 0) return "low";
  if ((value > state.max) && (value > now)) return "max";
  if (value <= now) return null;
  const room = (group === "fisicos") ? state.left.fisicos + state.left.livres : state.left.mentais + state.left.livres;
  return (state.over || ((value - now) > room)) ? ((group === "fisicos") ? "fisicos" : "mentais") : null;
}

/* -------------------------------------------- */
/*  Maestria                                    */
/* -------------------------------------------- */

/** The next rank of a discipline: { grade, cost, have (points already in it), missing }; null at S. */
export function nextRank(grade, partial = 0) {
  const next = GRADES[GRADES.indexOf(grade) + 1];
  if (!next) return null;
  const cost = GRADE_XP[next];
  return { grade: next, cost, have: partial, missing: Math.max(0, cost - partial) };
}

/** Experience a rank took to reach, from F. */
export const gradeCost = grade => GRADES.slice(1, GRADES.indexOf(grade) + 1).reduce((t, g) => t + GRADE_XP[g], 0);

/** The ledger of the experience: gained, spent and free. */
export function xpLedger(system) {
  const spent = Object.entries(system.maestria).reduce((t, [k, g]) => t + gradeCost(g) + (system.exp[k] ?? 0), 0);
  return { livre: system.exp.livre, gasto: spent, ganho: system.exp.livre + spent };
}

/** The pickable techniques of a discipline's rank. */
export const optionsOf = (techniques, disc, rank) => techniques.filter(t => (t.disciplina === disc) && (t.ranque === rank) && !NOT_PICKABLE.includes(t.tipo));

/** The techniques a character may still pick: [{ disciplina, ranque, abertas, opcoes }], from its ranks and what it knows. */
export function openSlots(techniques, maestria, known, perRank = 1) {
  const out = [];
  for (const [disc, grade] of Object.entries(maestria)) {
    for (const rank of TECH_RANKS) {
      if (GRADES.indexOf(grade) < GRADES.indexOf(rank)) break;
      const all = optionsOf(techniques, disc, rank);
      const have = all.filter(t => known.has(t.chave)).length;
      const abertas = Math.min(perRank, all.length) - have;
      if (abertas > 0) out.push({ disciplina: disc, ranque: rank, abertas, opcoes: all.filter(t => !known.has(t.chave)) });
    }
  }
  return out;
}

/** Ranks of spells, in order. */
export const SPELL_RANKS = ["E", "D", "C", "B", "A", "S"];

/**
 * Spells of a rank a grade of Energia (Arcana), Criação, Cósmica or Proibida gives (user's table, 2026-12-15): each rank
 * reached opens 1 spell of the old rank and 1 of the new one (F→E: 1 of E; E→D: 1 of E and 1 of D; … A→S: 1 of A and 1
 * of S). So a rank gives 1 spell when it is reached and 1 more on the next rank, 2 in all.
 */
export const spellCount = (grade, rank) => {
  const g = GRADES.indexOf(grade), r = GRADES.indexOf(rank);
  return (g < r) ? 0 : ((g === r) ? 1 : 2);
};

/**
 * The spells a character may still pick: [{ disciplina, ranque, abertas }].
 * @param {object[]} spells   The compendium's spells ({ name, disciplina, ranque })
 * @param {object} maestria   Discipline → grade
 * @param {object} taken      "discipline.rank" → how many were already picked (the ones of grimoires do not count)
 * @param {Set<string>} known Names of every spell known
 */
export function spellSlots(spells, maestria, taken, known) {
  const out = [];
  for (const disc of new Set(spells.map(s => s.disciplina).filter(Boolean))) {
    for (const rank of SPELL_RANKS) {
      const left = spellCount(maestria[disc] ?? "F", rank) - (taken[`${disc}.${rank}`] ?? 0);
      const free = spells.filter(s => (s.disciplina === disc) && (s.ranque === rank) && !known.has(s.name)).length;
      const abertas = Math.min(left, free);
      if (abertas > 0) out.push({ disciplina: disc, ranque: rank, abertas });
    }
  }
  return out;
}

/** How many languages: 1, and 1 more every 2 ranks of Conhecimento. */
export const languageCount = maestria => 1 + Math.floor(GRADES.indexOf(maestria?.conhecimento ?? "F") / 2);

/** A character with nothing made yet: no heritage type, no attribute, not a creature, not a summon. */
export function isBlank(actor) {
  return (actor?.type === "character") && !actor.getFlag(SYSTEM_ID, "criatura") && !actor.getFlag(SYSTEM_ID, "summon") && !actor.getFlag(SYSTEM_ID, "npc")
    && !actor.getFlag(SYSTEM_ID, "criacao") && !actor.items.some(i => i.type === "linhagem")
    && !sum(PHYSICAL, actor._source.system.fisicos) && !sum(MAGICAL, actor._source.system.magicos);
}

/** A player's character, whose numbers follow the rules (not a creature, a summon nor an NPC of the Instituto). */
export const isRuled = actor => (actor?.type === "character") && !actor.getFlag(SYSTEM_ID, "criatura") && !actor.getFlag(SYSTEM_ID, "summon")
  && !actor.getFlag(SYSTEM_ID, "npc");
