/**
 * Alchemy and searching, for the Maestria techniques (module/masteries.mjs hands its helpers over in registerAlchemy):
 * - materials are the character's `objeto` items, by name (2× Flynx = an object "Flynx" with quantity 2);
 * - creating (Perfume, Bomba, Tóxicos, Revestimento Alquímico, Kombuchas) uses the materials of the recipe and makes
 *   a product (an `objeto` "Bomba: Bomba Incendiária" with flags.guerreirosmagicos.alquimia), used now or kept;
 * - using a product applies it: a perfume cloud around the user (3×3, Perfurmista 5×5 and only on the right side), a
 *   bomb thrown up to 3 squares (2×2, Granadeiro 3×3, Dupla Reagência), a toxin or a coating on a weapon (spent by
 *   the hits: module/masteries.mjs calls onWeaponHits), a kombucha drunk or thrown to an ally up to 3 squares;
 * - Transmutar swaps a material for another of its group, Neutralização cleans Veneno, Sangramento and Espirro,
 *   Suspensão Volátil lets out a cloud of a coating's effect, and the Busca techniques make one search roll.
 */
import { SYSTEM_ID } from "./config.mjs";
import { effectStacks } from "./data.mjs";
import { EFFECTS, applyDamage, applyEffect, applyHealing, gainMana, onTrigger, report, setStacks, write } from "./effects.mjs";
import { adjacent, allies, squares } from "./grid.mjs";
import { actorOfToken, attributeValue, resolveFormula, rollTest, tokenOfActor } from "./rolls.mjs";
import { spendTurnAction } from "./combat.mjs";
import { logItem } from "./criacao/lock.mjs";
import { ZONES, boxAround, boxAt, choose, covers, createZone, pickFrom, rectCells, sceneTokens } from "./spell-engine.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));
const who = actor => `<strong>${escape(actor?.name ?? "—")}</strong>`;
const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const round = () => (game.combat?.started ? game.combat.round : 0);

/** What module/masteries.mjs lends: knows, techOf, nameOf, pay, payPEV, card, catOf, grantTemp, T, dcOf, weaponsOf, pickWeapon, pickCellNear. */
let H = null;
const T = (key, data) => H.T(key, data);

/* -------------------------------------------- */
/*  Recipes                                     */
/* -------------------------------------------- */

/** Perfumes: 2 flowers; a cloud 3×3 around the user. `good` ones help, the others need a Mente test. */
const PERFUMES = {
  revigorante: { label: "Fragrância Revigorante", mats: [["Flynx", 2]], good: true, heal: "3d8 + Precisão*2", rounds: 3 },
  furia: { label: "Perfume da Fúria", mats: [["Burnessa", 2]], effect: "furia", n: 3, resist: "mente", rounds: 3 },
  surto: { label: "Essência do Surto Mental", mats: [["Zenoa", 2]], good: true, mana: 3 },
  entorpecente: { label: "Névoa Entorpecente", mats: [["Zenoa", 2]], effect: "sonolento", n: 3, resist: "mente", rounds: 2 },
  estimulante: { label: "Aroma Estimulante", mats: [["Sarabí", 2]], good: true, effect: "celeridade", n: 3 }
};
/** Bombs: 2 reagent fruits; 2×2 thrown up to 3 squares, everyone in the area. */
const BOMBS = {
  incendiaria: { label: "Bomba Incendiária", mats: [["Sangaurora", 2]], effect: "queimadura", n: 2, resist: "corpo", dmg: "2d8 + Precisão", type: "calor" },
  criogenica: { label: "Bomba Criogênica", mats: [["Nevrana", 2]], effect: "geladura", n: 2, resist: "corpo", dmg: "2d8 + Precisão", type: "frio" },
  caustica: { label: "Bomba Cáustica", mats: [["Aretana", 2]], effect: "fragil", n: 2, resist: "corpo", dmg: "2d8 + Precisão", type: "fisico" },
  hidraulica: { label: "Bomba Hidráulica", mats: [["Hidroperla", 2]], effect: "molhado", n: 3, water: true },
  adesiva: { label: "Bomba Adesiva", mats: [["Garraselva", 2]], effect: "enraizado", n: 1, resist: "corpo", dmg: "1d12 + Precisão", type: "fisico" }
};
/** Toxins: 2 herbs; on a weapon, the next hit tests Mente (no damage needed). */
const TOXINS = {
  miotico: { label: "Miótico", mats: [["Lírio Escarlate", 2]], effect: "covardia", n: 2 },
  encefalotoxico: { label: "Encefalotóxico", mats: [["Névria", 2]], effect: "tolice", n: 2 },
  necrosante: { label: "Necrosante", mats: [["Nóxium", 2]], effect: "veneno", n: 4 },
  alucinogeno: { label: "Alucinógeno", mats: [["Delirium", 2]], effect: "azarado", n: 2 },
  manafagico: { label: "Manafágico", mats: [["Sifória", 2]], steal: "1d4" },
  catalizador: { label: "Catalizador", mats: [["Baba de Cadáver", 2]], boost: 2 }
};
/** Coatings: on a weapon, the next 3 basic attacks that hit apply the effect (no test). */
const COATINGS = {
  neurotoxico: { label: "Neurotóxico", mats: [["Verônica", 1]], effect: "lentidao", n: 2 },
  hemolitico: { label: "Hemolítico", mats: [["Mussurana", 1]], effect: "anticura", n: 2 },
  irritante: { label: "Irritante", mats: [["Quellcrista", 1]], effect: "espirro", n: 2 },
  acido: { label: "Ácido", mats: [["Burnessa", 1]], effect: "fragil", n: 2 },
  corrosivo: { label: "Corrosivo", mats: [["Burnessa", 2]], barrier: 5 }
};
const COAT_HITS = 3;
/** Kombuchas: base herbs plus one of the alternative sets. */
const KOMBUCHAS = {
  vermelha: { label: "Kombucha Vermelha", base: [["Erva de Sangue", 1]], alt: [[["Maçã", 1]], [["Pêzura", 1]]], heal: 10 },
  rosada: { label: "Kombucha Rosada", base: [["Erva de Sangue", 2]], alt: [[["Romavinha", 1]]], heal: 20 },
  rubra: { label: "Kombucha Rubra", base: [["Erva de Sangue", 3]], alt: [[["Pêzura", 2]], [["Sangaurora", 1]]], heal: 40 },
  escarlate: { label: "Kombucha Escarlate", base: [["Erva de Sangue", 5]], alt: [[["Romavinha", 3]], [["Sangaurora", 2]]], heal: 80 },
  verde: { label: "Kombucha Verde", base: [["Erva Vital", 1]], alt: [[["Flynx", 1]], [["Aretana", 1]]], cleanse: "simple" },
  oliva: { label: "Kombucha Oliva", base: [["Erva Vital", 3]], alt: [[["Mussurana", 2]], [["Aretana", 1]]], cleanse: "complex" },
  amarela: { label: "Kombucha Amarela", base: [["Erva Vital", 1]], alt: [[["Gramosela", 1]], [["Laranília", 1]]], action: "movimento" },
  ocre: { label: "Kombucha Ocre", base: [["Erva Vital", 2]], alt: [[["Laranília", 2]], [["Solpluma", 1]]], action: "rapida" },
  azul: { label: "Kombucha Azul", base: [["Erva Tenebra", 1]], alt: [[["Nevrana", 1]], [["Hidroperla", 1]]], mana: 2 },
  cobalto: { label: "Kombucha Cobalto", base: [["Erva Tenebra", 2]], alt: [[["Nevrana", 1]], [["Hidroperla", 1]]], mana: 4 },
  prussia: { label: "Kombucha Prússia", base: [["Erva Tenebra", 3]], alt: [[["Nevrana", 1]], [["Hidroperla", 1]]], mana: 10 },
  lilas: { label: "Kombucha Lilás", base: [["Erva de Sangue", 1], ["Erva Tenebra", 1]], alt: [[["Melonana", 1]]], heal: 8, mana: 1 },
  roxa: { label: "Kombucha Roxa", base: [["Erva de Sangue", 2], ["Erva Tenebra", 3]], alt: [[["Garraselva", 2]]], heal: 30, mana: 4 },
  violeta: { label: "Kombucha Violeta", base: [["Erva de Sangue", 3], ["Erva Tenebra", 2]], alt: [[["Melonana", 2]]], heal: 20, mana: 6 },
  fucsia: { label: "Kombucha Fúcsia", base: [["Erva de Sangue", 3], ["Erva Tenebra", 3]], alt: [[["Melonana", 2], ["Garraselva", 2]]], heal: 50, mana: 10 }
};
const BOOKS = { perfume: PERFUMES, bomba: BOMBS, toxico: TOXINS, revestimento: COATINGS, kombucha: KOMBUCHAS };
const CAT_LABEL = { perfume: "Perfume", bomba: "Bomba", toxico: "Tóxico", revestimento: "Revestimento", kombucha: "Kombucha" };
const CAT_ICON = {
  perfume: "icons/consumables/potions/bottle-round-corked-pink.webp", bomba: "icons/weapons/thrown/bomb-fuse-black.webp",
  toxico: "icons/consumables/potions/vial-cork-green.webp", revestimento: "icons/consumables/potions/vial-cork-empty.webp",
  kombucha: "icons/consumables/potions/potion-tube-corked-red.webp"
};

/** The groups Transmutar works within. */
const GROUPS = {
  flores: ["Flynx", "Burnessa", "Zenoa", "Sarabí"],
  frutasReagentes: ["Sangaurora", "Nevrana", "Aretana", "Hidroperla", "Garraselva"],
  ervasToxicas: ["Lírio Escarlate", "Névria", "Nóxium", "Delirium", "Sifória", "Baba de Cadáver"],
  revestimentos: ["Verônica", "Mussurana", "Quellcrista", "Burnessa"],
  ervas: ["Erva de Sangue", "Erva Vital", "Erva Tenebra"],
  frutas: ["Maçã", "Pêzura", "Romavinha", "Melonana", "Gramosela", "Laranília", "Solpluma"]
};

/** Negative effects that are "complex" (the Kombucha Oliva removes one of them); the other negatives are simple. */
const COMPLEX = ["congelado", "petrificacao", "peconha", "silencio", "maldicao", "fogodebruxa", "gelonegro", "pesadelo", "agarrado", "desabilitado", "fogoselvagem", "transformado", "coral", "escravo", "desalmado"];

/* -------------------------------------------- */
/*  Materials and products                      */
/* -------------------------------------------- */

const materialItems = (actor, name) => actor.items.filter(i => (i.type === "objeto") && (plain(i.name) === plain(name)));
const countOf = (actor, name) => materialItems(actor, name).reduce((n, i) => n + (i.system.quantidade ?? 1), 0);
const enough = (actor, mats) => mats.every(([name, n]) => countOf(actor, name) >= n);
async function consume(actor, mats) {
  for (const [name, n] of mats) {
    let left = n;
    for (const item of materialItems(actor, name)) {
      if (!left) break;
      const q = item.system.quantidade ?? 1;
      const take = Math.min(q, left);
      left -= take;
      if (q - take > 0) await item.update({ "system.quantidade": q - take });
      else await item.delete();
    }
  }
}
async function addMaterial(actor, name, n = 1) {
  const item = materialItems(actor, name)[0];
  if (item) return item.update({ "system.quantidade": (item.system.quantidade ?? 1) + n });
  return actor.createEmbeddedDocuments("Item", [{ name, type: "objeto", system: { quantidade: n, descricao: "" } }]);
}
const matsText = mats => mats.map(([name, n]) => `${n}× ${name}`).join(" + ");
/** The materials of a kombucha: the base plus the first alternative set the character has. */
const kombuchaMats = (actor, k) => {
  const set = k.alt.find(alt => enough(actor, [...k.base, ...alt])) ?? k.alt[0];
  return [...k.base, ...set];
};
const recipeMats = (actor, cat, r) => (cat === "kombucha" ? kombuchaMats(actor, r) : r.mats);

const productsOf = (actor, cat) => actor.items.filter(i => (i.type === "objeto") && (i.getFlag(SYSTEM_ID, "alquimia")?.cat === cat));
async function addProduct(actor, cat, recipe, extra = {}) {
  const r = BOOKS[cat][recipe];
  const same = productsOf(actor, cat).find(i => (i.getFlag(SYSTEM_ID, "alquimia")?.recipe === recipe) && (i.getFlag(SYSTEM_ID, "alquimia")?.second === (extra.second ?? null)));
  if (same) return same.update({ "system.quantidade": (same.system.quantidade ?? 1) + 1 });
  return actor.createEmbeddedDocuments("Item", [{
    name: productName(cat, recipe, extra.second ?? null), type: "objeto", img: CAT_ICON[cat],
    system: { quantidade: 1, descricao: `${[RECIPE_EFFECT[cat]?.[recipe], extra.second ? RECIPE_EFFECT[cat]?.[extra.second] : null].filter(Boolean).join(" ")} ${USE_TEXT[cat] ?? T(`alc.desc.${cat}`)}`.trim() },
    flags: { [SYSTEM_ID]: { alquimia: { cat, recipe, second: extra.second ?? null }, cor: recipeColor(cat, recipe) } }
  }]);
}
/**
 * The name of a product. "Kombucha Vermelha" already says what it is; perfumes and bombs don't carry their kind in the
 * name, their icon tells them apart (user's request, 2026-12-10: "Incendiária", "Fragrância Revigorante"); toxins and
 * coatings keep their book ("Tóxico: Miótico").
 */
export function productName(cat, recipe, second = null) {
  const short = key => {
    const label = BOOKS[cat]?.[key]?.label ?? "";
    if ((cat !== "perfume") && (cat !== "bomba")) return label;
    const bare = label.replace(/^(Bomba|Perfume)(\s+d[aeo]s?)?\s+/i, "");
    return bare.charAt(0).toUpperCase() + bare.slice(1);
  };
  const head = ((cat === "kombucha") || (cat === "perfume") || (cat === "bomba")) ? "" : `${CAT_LABEL[cat]}: `;
  return `${head}${short(recipe)}${second ? ` + ${short(second)}` : ""}`;
}

/** Products made before the names changed (2026-12-10) get the new names; once per world, by the GM. */
export async function renameOldProducts() {
  const fix = async items => {
    for (const i of items) {
      const f = i.getFlag(SYSTEM_ID, "alquimia");
      if ((i.type !== "objeto") || !["perfume", "bomba"].includes(f?.cat) || !BOOKS[f.cat]?.[f.recipe]) continue;
      const name = productName(f.cat, f.recipe, f.second ?? null);
      if (i.name !== name) await i.update({ name }, { gmRule: true });
    }
  };
  for (const a of game.actors) await fix(a.items);
  for (const s of game.scenes) for (const t of s.tokens) if (!t.actorLink && t.actor) await fix(t.actor.items);
}

async function spendProduct(item) {
  const q = item.system.quantidade ?? 1;
  return (q > 1) ? item.update({ "system.quantidade": q - 1 }) : item.delete();
}

/** Pick a recipe of a book (the ones the materials allow marked). */
async function pickRecipe(actor, cat, title) {
  const book = BOOKS[cat];
  const entries = Object.entries(book).map(([k, r]) => {
    const mats = recipeMats(actor, cat, r);
    return { value: k, label: `${r.label} — ${matsText(mats)}${enough(actor, mats) ? "" : ` (${T("alc.missing")})`}` };
  });
  const k = await pickFrom(title, T("alc.recipe"), entries);
  if (!k) return null;
  if (!enough(actor, recipeMats(actor, cat, book[k]))) {
    ui.notifications.warn(T("alc.noMaterials", { mats: matsText(recipeMats(actor, cat, book[k])) }));
    return null;
  }
  return k;
}

/* -------------------------------------------- */
/*  Using what was made                         */
/* -------------------------------------------- */

const myTok = actor => tokenOfActor(actor);
const tokActor = tok => actorOfToken(tok);
const hostile = (a, b) => !!a && !!b && (a !== b) && (a.disposition !== b.disposition);
const friendly = (a, b) => !!a && !!b && ((a === b) || (a.disposition === b.disposition));
const cellsOfRect = r => rectCells(r);

/** A perfume: a cloud around the user, now and on whoever walks in while it lasts. */
async function usePerfume(actor, recipe) {
  const p = PERFUMES[recipe];
  const tok = myTok(actor);
  if (!tok) return ui.notifications.warn(T("noToken"));
  const wide = H.knows(actor, "alquimia.perfurmista");
  const rect = boxAround(tok, wide ? 5 : 3);
  const lines = await perfumeOn(actor, tok, p, sceneTokens().filter(t => covers(t, cellsOfRect(rect))), wide);
  if (p.rounds && round()) await createZone(null, { kind: "perfume", label: p.label, rect, until: round() + p.rounds, owner: actor.uuid, disposition: tok.disposition, data: { recipe, wide } });
  return H.card(actor, "alquimia.perfume", [T("alc.cloud", { name: escape(p.label) }), ...lines]);
}
async function perfumeOn(actor, tok, p, tokens, wide) {
  const lines = [];
  // Fragrância Seletiva: the Perfurmista picks who is touched (the good ones on its side, the bad ones on the other)
  const chosen = wide ? tokens.filter(t => (p.good ? friendly(tok, t) : hostile(tok, t))) : tokens;
  const limit = wide ? Math.max(1, attributeValue(actor, "precisao")) : Infinity;
  for (const t of chosen.slice(0, limit)) {
    const a = tokActor(t);
    if (!a) continue;
    if (p.heal) {
      const roll = await new Roll(resolveFormula(actor, p.heal)).evaluate();
      const n = await applyHealing(a, roll.total, { healer: actor, source: "alquimia" });
      lines.push(T("alc.healed", { name: who(a), n: n ?? roll.total }));
    }
    if (p.mana) {
      await gainMana(a, p.mana);
      lines.push(T("alc.mana", { name: who(a), n: p.mana }));
    }
    if (p.effect) {
      const ok = await applyEffect(a, p.effect, p.n, { source: actor, sourceToken: tok, token: t, resist: p.resist ?? null, dc: H.dcOf(actor), via: "alquimia" });
      lines.push(T(ok ? "fxLanded" : "fxResisted", { name: who(a), effect: `${EFFECTS[p.effect].name} ×${p.n}` }));
    }
  }
  return lines;
}

/** A bomb: thrown up to 3 squares, everyone in its 2×2 (Granadeiro 3×3) area. */
async function useBomb(actor, recipe, second = null) {
  const tok = myTok(actor);
  if (!tok) return ui.notifications.warn(T("noToken"));
  const cell = await H.pickCellNear(tok, 3, T("alc.pickBomb"), { free: false });
  if (!cell) return false;
  const wide = H.knows(actor, "alquimia.granadeiro");
  const rect = wide ? boxAt(cell, 3) : { c0: cell.c, r0: cell.r, w: 2, h: 2 };
  const main = BOMBS[recipe];
  const extra = second ? BOMBS[second] : null;
  const lines = [];
  let dmg = 0;
  if (main.dmg) {
    const roll = await new Roll(resolveFormula(actor, main.dmg)).evaluate();
    await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `<span class="gm-flavor">${escape(main.label)}</span>` });
    dmg = roll.total;
  }
  for (const t of sceneTokens().filter(x => covers(x, cellsOfRect(rect)))) {
    const a = tokActor(t);
    if (dmg) {
      const r = await applyDamage(a, dmg, { source: "ability", type: main.type ?? "fisico", attacker: actor, token: t, area: true, quiet: true });
      lines.push(T("tookDamage", { name: who(a), n: r.damage ?? "?" }));
    }
    for (const b of [main, extra].filter(Boolean)) {
      if (!b.effect) continue;
      const ok = await applyEffect(a, b.effect, b.n, { source: actor, sourceToken: tok, token: t, resist: b.resist ?? null, dc: H.dcOf(actor), via: "alquimia" });
      lines.push(T(ok ? "fxLanded" : "fxResisted", { name: who(a), effect: `${EFFECTS[b.effect].name} ×${b.n}` }));
    }
  }
  if ((main.water || extra?.water) && round()) await createZone(null, { kind: "poca", label: BOMBS.hidraulica.label, rect, until: round() + 3, owner: actor.uuid, disposition: tok.disposition });
  else if (main.water || extra?.water) await createZone(null, { kind: "poca", label: BOMBS.hidraulica.label, rect, until: null, owner: actor.uuid, disposition: tok.disposition });
  return H.card(actor, "alquimia.bomba", [T("alc.boom", { name: escape(main.label + (extra ? ` + ${extra.label}` : "")) }), ...(lines.length ? lines : [T("nobodyInArea")])]);
}

/** A toxin or a coating on a weapon. */
async function coatWeapon(actor, cat, recipe) {
  const weapon = await H.pickWeapon(actor, null, T("alc.whichWeapon"));
  if (!weapon) return false;
  if (cat === "toxico") {
    const cur = weapon.getFlag(SYSTEM_ID, "toxico") ?? null;
    let next;
    if (recipe === "catalizador") next = { recipe: cur?.recipe ?? null, boost: (cur?.boost ?? 0) + 2 };
    else next = { recipe, boost: cur?.boost ?? 0 };
    await weapon.setFlag(SYSTEM_ID, "toxico", next);
    return H.card(actor, "alquimia.toxicos", [T("alc.toxinOn", { weapon: escape(weapon.name), name: escape(TOXINS[recipe].label) })]);
  }
  await weapon.setFlag(SYSTEM_ID, "revestimento", { recipe, left: COAT_HITS });
  return H.card(actor, "alquimia.revestimento-alquimico", [T("alc.coatOn", { weapon: escape(weapon.name), name: escape(COATINGS[recipe].label), n: COAT_HITS })]);
}

/** A kombucha drunk by the user or thrown at an ally up to 3 squares. */
async function useKombucha(actor, recipe, target = actor) {
  const k = KOMBUCHAS[recipe];
  const lines = [];
  if (k.heal) {
    const n = await applyHealing(target, k.heal, { healer: actor, source: "alquimia" });
    lines.push(T("alc.healed", { name: who(target), n: n ?? k.heal }));
  }
  if (k.mana) {
    const before = target.system.mana.value;
    await gainMana(target, k.mana);
    lines.push(T("alc.mana", { name: who(target), n: Math.max(0, (target.system.mana.value ?? before) - before) || k.mana }));
  }
  if (k.cleanse) lines.push(...(await cleanse(target, k.cleanse)));
  if (k.action) lines.push(T(`alc.action.${k.action}`, { name: who(target) }));
  return H.card(actor, (target === actor) ? "alquimia.preparar-kombuchas" : "alquimia.arremessar-kombuchas", [T("alc.kombucha", { name: escape(k.label), other: who(target) }), ...lines]);
}
/** Verde: the strongest simple negative effect; Oliva: a complex one, or else up to 3 simple ones. */
async function cleanse(actor, how) {
  const stacks = effectStacks(actor);
  const negs = Object.entries(stacks).filter(([id]) => (EFFECTS[id]?.kind === "neg") || COMPLEX.includes(id));
  const simple = negs.filter(([id]) => !COMPLEX.includes(id)).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const complex = negs.filter(([id]) => COMPLEX.includes(id)).map(([id]) => id);
  let gone = [];
  if (how === "simple") gone = simple.slice(0, 1);
  else gone = complex.length ? complex.slice(0, 1) : simple.slice(0, 3);
  for (const id of gone) await setStacks(actor, id, 0);
  return [gone.length ? T("alc.cleansed", { name: who(actor), effects: gone.map(id => EFFECTS[id].name).join(", ") }) : T("alc.nothingToCleanse", { name: who(actor) })];
}

/* -------------------------------------------- */
/*  The clicks                                  */
/* -------------------------------------------- */

/** Create or use (the products of a book). */
async function craftOrUse(actor, cat, key, title) {
  const stock = productsOf(actor, cat);
  let what = "criar";
  if (stock.length) {
    what = await choose(title, [{ value: "criar", label: T("alc.create") }, { value: "usar", label: T("alc.use", { n: stock.reduce((n, i) => n + (i.system.quantidade ?? 1), 0) }) }]);
    if (!what) return null;
  }
  if (what === "usar") {
    const id = (stock.length === 1) ? stock[0].id : await pickFrom(title, T("alc.which"), stock.map(i => ({ value: i.id, label: `${i.name} ×${i.system.quantidade ?? 1}` })));
    const item = actor.items.get(id);
    if (!item) return null;
    if (!(await spendTurnAction(actor, "movimento", title))) return null;
    const f = item.getFlag(SYSTEM_ID, "alquimia");
    const done = await applyProduct(actor, cat, f.recipe, f.second);
    if (done !== false) await spendProduct(item);
    return done;
  }
  const recipe = await pickRecipe(actor, cat, title);
  if (!recipe) return null;
  let second = null;
  if (!(await spendTurnAction(actor, "padrao", title))) return null;
  const mats = [...recipeMats(actor, cat, BOOKS[cat][recipe])];
  // Granadeiro · Dupla Reagência: two reagent fruits in one bomb (2 PEVs)
  if ((cat === "bomba") && H.knows(actor, "alquimia.granadeiro")) {
    const want = await choose(T("alc.double"), [{ value: "", label: T("none") }, ...Object.entries(BOMBS).filter(([k]) => k !== recipe).map(([k, b]) => ({ value: k, label: `${b.label} — ${matsText(b.mats)}` }))]);
    if (want) {
      const all = [...mats, ...BOMBS[want].mats];
      if (!enough(actor, all)) ui.notifications.warn(T("alc.noMaterials", { mats: matsText(all) }));
      else if (await H.payPEV(actor, 2)) { second = want; mats.push(...BOMBS[want].mats); }
    }
  }
  await consume(actor, mats);
  const now = await choose(title, [{ value: "agora", label: T("alc.useNow") }, { value: "guardar", label: T("alc.keep") }]);
  if (now === "agora") {
    const done = await applyProduct(actor, cat, recipe, second);
    if (done !== false) return done;
  }
  await addProduct(actor, cat, recipe, { second });
  return H.card(actor, key, [T("alc.made", { name: escape(BOOKS[cat][recipe].label + (second ? ` + ${BOMBS[second].label}` : "")), mats: matsText(mats) })]);
}

async function applyProduct(actor, cat, recipe, second = null) {
  if (cat === "perfume") return usePerfume(actor, recipe);
  if (cat === "bomba") return useBomb(actor, recipe, second);
  if ((cat === "toxico") || (cat === "revestimento")) return coatWeapon(actor, cat, recipe);
  if (cat === "kombucha") {
    let target = actor;
    if (H.knows(actor, "alquimia.arremessar-kombuchas")) {
      const t = [...game.user.targets][0]?.document;
      const mine = myTok(actor);
      if (t && (tokActor(t) !== actor)) {
        if (mine && (squares(mine, t) > 3)) { ui.notifications.warn(T("alc.tooFar")); return false; }
        target = tokActor(t);
      }
    }
    return useKombucha(actor, recipe, target);
  }
  return false;
}

/** Transmutar: 2 PEVs, one material becomes another of its group. */
async function transmute(actor) {
  const owned = actor.items.filter(i => (i.type === "objeto") && Object.values(GROUPS).some(g => g.some(n => plain(n) === plain(i.name))));
  if (!owned.length) return ui.notifications.warn(T("alc.noMaterial"));
  const id = await pickFrom(T("alc.transmute"), T("alc.from"), owned.map(i => ({ value: i.id, label: `${i.name} ×${i.system.quantidade ?? 1}` })));
  const item = actor.items.get(id);
  if (!item) return null;
  const kin = [...new Set(Object.values(GROUPS).filter(g => g.some(n => plain(n) === plain(item.name))).flat())].filter(n => plain(n) !== plain(item.name));
  const to = await pickFrom(T("alc.transmute"), T("alc.to"), kin.map(n => ({ value: n, label: n })));
  if (!to || !(await H.payPEV(actor, 2))) return null;
  await consume(actor, [[item.name, 1]]);
  await addMaterial(actor, to, 1);
  return H.card(actor, "alquimia.transmutar", [T("alc.transmuted", { from: escape(item.name), to: escape(to) })]);
}

/** Neutralização: Veneno, Sangramento and Espirro off the target (or the user); an ally cleaned gives 1 Mana. */
async function neutralize(actor) {
  const t = [...game.user.targets][0]?.document;
  const target = t ? tokActor(t) : actor;
  const gone = ["veneno", "sangramento", "espirro"].filter(id => effectStacks(target)[id]);
  for (const id of gone) await setStacks(target, id, 0);
  const lines = [gone.length ? T("alc.cleansed", { name: who(target), effects: gone.map(id => EFFECTS[id].name).join(", ") }) : T("alc.nothingToCleanse", { name: who(target) })];
  if (gone.length && (target !== actor) && await gainMana(actor)) lines.push(T("manaGained", { name: who(actor) }));
  return H.card(actor, "alquimia.neutralizacao", lines);
}

/** Suspensão Volátil on the allies: one coating of the inventory, spent, on a weapon of each ally beside the user. */
async function coatAllies(actor, tok, stock) {
  const key = "alquimia.suspensao-volatil";
  const title = H.nameOf(actor, key);
  const armed = sceneTokens().filter(t => allies(tok, t) && adjacent(tok, t)).map(t => {
    const a = tokActor(t);
    const arms = (a?.items ?? []).filter(i => (i.type === "arma") && i.system.dano && !i.getFlag(SYSTEM_ID, "quebrada") && !i.getFlag(SYSTEM_ID, "desarmado"));
    const held = arms.filter(i => (a.getFlag(SYSTEM_ID, "emMaos") ?? []).includes(i.id));
    return { t, a, arms: held.length ? held : arms };
  }).filter(x => x.arms.length);
  if (!armed.length) return ui.notifications.warn(T("alc.volatileNobody"));
  const id = (stock.length === 1) ? stock[0].id : await pickFrom(title, T("alc.which"), stock.map(i => ({ value: i.id, label: `${i.name} ×${i.system.quantidade ?? 1}` })));
  const item = actor.items.get(id);
  const recipe = item?.getFlag(SYSTEM_ID, "alquimia")?.recipe;
  if (!COATINGS[recipe] || !(await spendTurnAction(actor, "padrao", title)) || !(await H.pay(actor, key))) return null;
  await spendProduct(item);
  const lines = [];
  for (const { t, a, arms } of armed) {
    const pick = (arms.length === 1) ? arms[0].id : await pickFrom(`${title} — ${t.name}`, T("alc.whichWeapon"), arms.map(w => ({ value: w.id, label: w.name })));
    const weapon = a.items.get(pick) ?? arms[0];
    await write(weapon, { [`flags.${SYSTEM_ID}.revestimento`]: { recipe, left: COAT_HITS } });
    lines.push(`${escape(t.name)}: ${T("alc.coatOn", { weapon: escape(weapon.name), name: escape(COATINGS[recipe].label), n: COAT_HITS })}`);
  }
  return H.card(actor, key, lines);
}

/** Suspensão Volátil: 1 PEV, a cloud 3×3 around the user with a coating's effect on the foes; the user gets 2 Véu. */
async function volatile(actor) {
  const tok = myTok(actor);
  if (!tok) return ui.notifications.warn(T("noToken"));
  // Or a coating of the inventory, spent, on the weapons of the allies beside the user (user's rule, 2026-12-21)
  const stock = productsOf(actor, "revestimento");
  if (stock.length) {
    const how = await choose(H.nameOf(actor, "alquimia.suspensao-volatil"), [{ value: "nuvem", label: T("alc.volatileCloud") }, { value: "aliados", label: T("alc.volatileAllies") }]);
    if (!how) return null;
    if (how === "aliados") return coatAllies(actor, tok, stock);
  }
  const k = await choose(H.nameOf(actor, "alquimia.suspensao-volatil"), Object.entries(COATINGS).map(([key, c]) => ({ value: key, label: c.label })));
  if (!k || !(await spendTurnAction(actor, "padrao", H.nameOf(actor, "alquimia.suspensao-volatil"))) || !(await H.pay(actor, "alquimia.suspensao-volatil"))) return null;
  const c = COATINGS[k];
  const lines = [];
  for (const t of sceneTokens().filter(x => covers(x, cellsOfRect(boxAround(tok, 3))) && hostile(tok, x))) {
    const a = tokActor(t);
    if (c.barrier) {
      await write(a, { "system.barreira.value": Math.max(0, a.system.barreira.value - c.barrier) });
      lines.push(T("alc.corroded", { name: who(a), n: c.barrier }));
    } else {
      const ok = await applyEffect(a, c.effect, c.n, { source: actor, token: t, quiet: true, via: "alquimia" });
      lines.push(T(ok ? "fxLanded" : "fxResisted", { name: who(a), effect: `${EFFECTS[c.effect].name} ×${c.n}` }));
    }
  }
  await applyEffect(actor, "veu", 2, { source: actor, quiet: true });
  lines.push(T("alc.veil", { name: who(actor) }));
  return H.card(actor, "alquimia.suspensao-volatil", lines);
}

/** One search roll with every Busca technique the character has: 3d6 + Percepção. */
async function search(actor) {
  const what = await choose(T("search.title"), [{ value: "ervas", label: T("search.ervas") }, { value: "minerios", label: T("search.minerios") }, { value: "outros", label: T("search.outros") }]);
  if (!what) return null;
  const notes = [];
  let bonus = 0;
  if ((what === "ervas") && H.knows(actor, "busca.erveiro")) { bonus += 5; notes.push(T("search.more", { name: H.nameOf(actor, "busca.erveiro") })); }
  if ((what === "minerios") && H.knows(actor, "busca.garimpeiro")) { bonus += 5; notes.push(T("search.more", { name: H.nameOf(actor, "busca.garimpeiro") })); }
  if (H.knows(actor, "busca.material-raro")) notes.push(T("search.rare", { name: H.nameOf(actor, "busca.material-raro") }));
  if (H.knows(actor, "busca.coletor")) notes.push(T("search.collector", { name: H.nameOf(actor, "busca.coletor") }));
  if (H.knows(actor, "busca.busca-minuciosa")) notes.push(T("search.thorough", { name: H.nameOf(actor, "busca.busca-minuciosa") }));
  const msg = await rollTest(actor, "percepcao", L("GM.Attr.percepcao"), { bonus, subtitle: T(`search.${what}`), notes: [...(bonus ? [T("bonusNote", { n: bonus })] : []), ...notes] });
  const total = msg?.getFlag(SYSTEM_ID, "total") ?? 0;
  if (H.knows(actor, "busca.material-raro") && (total > 13)) await report([T("search.rareOk", { name: who(actor), total })], H.nameOf(actor, "busca.material-raro"));
  return msg;
}

/* -------------------------------------------- */
/*  Weapons that hit                            */
/* -------------------------------------------- */

/** The toxin (spent by this attack) and the coating (3 hits) on the weapon act on every target hit. */
async function onWeaponHits(actor, item, hits, auto) {
  if (!hits.length) return;
  const tox = item.getFlag(SYSTEM_ID, "toxico");
  const coat = item.getFlag(SYSTEM_ID, "revestimento");
  const tok = myTok(actor);
  const extra = H.knows(actor, "alquimia.venenario") ? 1 : 0;
  if (tox?.recipe) {
    const t = TOXINS[tox.recipe];
    for (const r of hits) {
      if (t.steal) {
        const n = Math.min(Math.max(0, r.actor.system.mana.value), (await new Roll(t.steal).evaluate()).total);
        if (n) {
          await write(r.actor, { "system.mana.value": r.actor.system.mana.value - n });
          await gainMana(actor, n);
        }
        auto.push(T("alc.manaStolen", { name: escape(r.name), n }));
      } else if (t.effect) {
        const n = t.n + (tox.boost ?? 0) + extra;
        const ok = await applyEffect(r.actor, t.effect, n, { source: actor, sourceToken: tok, token: tokenOfActor(r.actor), resist: "mente", dc: H.dcOf(actor), via: "toxico", toxicologist: actor.uuid });
        auto.push(`${escape(t.label)}: ${T(ok ? "fxLanded" : "fxResisted", { name: escape(r.name), effect: `${EFFECTS[t.effect].name} ×${n}` })}`);
      }
    }
    await item.unsetFlag(SYSTEM_ID, "toxico");
  }
  if (coat?.recipe) {
    const c = COATINGS[coat.recipe];
    for (const r of hits) {
      if (c.barrier) {
        await write(r.actor, { "system.barreira.value": Math.max(0, r.actor.system.barreira.value - c.barrier) });
        auto.push(T("alc.corroded", { name: escape(r.name), n: c.barrier }));
      } else {
        const n = c.n + extra;
        const ok = await applyEffect(r.actor, c.effect, n, { source: actor, token: tokenOfActor(r.actor), quiet: true, via: "alquimia" });
        auto.push(`${escape(c.label)}: ${T(ok ? "fxLanded" : "fxResisted", { name: escape(r.name), effect: `${EFFECTS[c.effect].name} ×${n}` })}`);
      }
    }
    const left = coat.left - 1;
    if (left > 0) await item.setFlag(SYSTEM_ID, "revestimento", { ...coat, left });
    else await item.unsetFlag(SYSTEM_ID, "revestimento");
  }
}

/* -------------------------------------------- */
/*  What masteries.mjs calls                    */
/* -------------------------------------------- */

export const ALCHEMY_USES = {
  search,
  onWeaponHits,
  granadeiro: actor => craftOrUse(actor, "bomba", "alquimia.bomba", H.nameOf(actor, "alquimia.granadeiro")),
  perfume: actor => craftOrUse(actor, "perfume", "alquimia.perfume", H.nameOf(actor, "alquimia.perfume")),
  bomba: actor => craftOrUse(actor, "bomba", "alquimia.bomba", H.nameOf(actor, "alquimia.bomba")),
  toxicos: actor => craftOrUse(actor, "toxico", "alquimia.toxicos", H.nameOf(actor, "alquimia.toxicos")),
  "revestimento-alquimico": actor => craftOrUse(actor, "revestimento", "alquimia.revestimento-alquimico", H.nameOf(actor, "alquimia.revestimento-alquimico")),
  "preparar-kombuchas": actor => craftOrUse(actor, "kombucha", "alquimia.preparar-kombuchas", H.nameOf(actor, "alquimia.preparar-kombuchas")),
  "arremessar-kombuchas": actor => craftOrUse(actor, "kombucha", "alquimia.arremessar-kombuchas", H.nameOf(actor, "alquimia.arremessar-kombuchas")),
  "suspensao-volatil": volatile,
  transmutar: transmute,
  neutralizacao: neutralize
};

export function registerAlchemy(helpers) {
  H = helpers;
  Object.assign(ZONES, {
    // A perfume cloud: whoever walks in gets it too
    perfume: {
      color: "#e58fd0",
      enter: async (zone, doc) => {
        const owner = zone.owner ? fromUuidSync(zone.owner) : null;
        const p = PERFUMES[zone.data?.recipe];
        const ot = owner ? tokenOfActor(owner) : null;
        if (!owner || !p || !ot) return;
        const lines = await perfumeOn(owner, ot, p, [doc], !!zone.data?.wide);
        await report(lines, zone.label);
      }
    },
    // The water of the Bomba Hidráulica (a body of water for the spells)
    poca: { color: "#3a7bd5" }
  });

  // Venenário: immune to Veneno from any source and to other toxicologists' toxins
  onTrigger("effectIn", async (n, target, id, ctx) => {
    if (!H.knows(target, "alquimia.venenario")) return n;
    if (id === "veneno") return 0;
    if ((ctx.via === "toxico") && (ctx.toxicologist !== target.uuid)) return 0;
    return n;
  });
  // Venenário · Sangue Contaminado: a melee attacker takes 1d4 more stacks of a toxin it already carries
  onTrigger("attackReactions", (html, attacker, results, info) => {
    if (!info.item || (Number(String(info.item.system.alcance ?? "1").match(/\d+/g)?.pop() ?? 1) > 1)) return html;
    let out = html;
    for (const r of results) {
      if (!r.actor || r.blocked || !H.knows(r.actor, "alquimia.venenario")) continue;
      const bid = `blood-${r.actor.id}`;
      out += `<button type="button" data-gm-action="mastery" data-op="tainted" data-actor="${r.actor.uuid}" data-target="${attacker.uuid}" data-bid="${bid}"><i class="fa-solid fa-droplet"></i> ${escape(T("alc.tainted"))} (${escape(r.name)})</button>`;
    }
    return out;
  });
}

/** Sangue Contaminado (registered as a mastery button by masteries.mjs). */
export async function taintedBlood(me, attacker) {
  const toxinFx = ["covardia", "tolice", "veneno", "azarado"].filter(id => effectStacks(attacker)[id]);
  if (!toxinFx.length) { ui.notifications.warn(T("alc.noToxinOn", { name: attacker.name })); return false; }
  const id = (toxinFx.length === 1) ? toxinFx[0] : await choose(T("alc.tainted"), toxinFx.map(x => ({ value: x, label: EFFECTS[x].name })));
  if (!id || !(await H.payPEV(me, 2))) return false;
  const n = (await new Roll("1d4").evaluate()).total;
  const ok = await applyEffect(attacker, id, n, { source: me, resist: "mente", dc: H.dcOf(me), via: "toxico", toxicologist: me.uuid });
  return H.card(me, "alquimia.venenario", [T(ok ? "fxLanded" : "fxResisted", { name: who(attacker), effect: `${EFFECTS[id].name} ×${n}` })]);
}

export const ALCHEMY_BOOKS = BOOKS;

/** The effect of each recipe, as the handouts write it. */
export const RECIPE_EFFECT = {
  kombucha: {
    vermelha: "Recupera uma pequena quantidade de PV: 10 PEVs.", rosada: "Recupera uma quantidade moderada de PV: 20 PEVs.",
    rubra: "Recupera uma grande quantidade de PV: 40 PEVs.", escarlate: "Recupera uma enorme quantidade de PV: 80 PEVs.",
    verde: "Solução efervescente que cura perjúrios: remove 1 efeito negativo simples.",
    oliva: "Solução pra lá de efervescente que cura grandes perjúrios: remove 1 efeito negativo complexo ou até 3 simples.",
    amarela: "Concede 1 Ação de Movimento, resolvida imediatamente.", ocre: "Concede 1 Ação Rápida, resolvida imediatamente.",
    azul: "Recebe até 2 de Mana.", cobalto: "Recebe até 4 de Mana.", prussia: "Recupera até 10 de Mana.",
    lilas: "Recupera fadiga mental e física: 8 PEVs e 1 Mana.", roxa: "Recupera significativa fadiga mental e física: 30 PEVs e 4 Mana.",
    violeta: "Recupera grande fadiga mental e física: 20 PEVs e 6 Mana.", fucsia: "Recupera uma quantidade enorme de fadiga mental e física: 50 PEVs e 10 Mana."
  },
  perfume: {
    revigorante: "Recupera 3d8 + Precisão×2 PEVs dos alvos na área. Dura 3 rodadas.",
    furia: "Aplica 3× Fúria na área a quem falhar num teste de Mente. Dura 3 rodadas.",
    surto: "Os alvos recuperam 3 de Mana imediatamente.",
    entorpecente: "Aplica 3× Sono na área a quem falhar num teste de Mente. Dura 2 rodadas.",
    estimulante: "Concede 3× Celeridade na área. Efeito imediato."
  },
  bomba: {
    incendiaria: "Aplica 2× Queimadura a quem falhar num teste de Corpo. Causa 2d8 + Precisão.",
    criogenica: "Aplica 2× Geladura a quem falhar num teste de Corpo. Causa 2d8 + Precisão.",
    caustica: "Aplica 2× Frágil a quem falhar num teste de Corpo. Causa 2d8 + Precisão.",
    hidraulica: "Cria uma área molhada que aplica 3× Molhado a todos; a área vira um corpo de água para magias como Míssil Aquático.",
    adesiva: "Aplica 1× Enraizado a quem falhar num teste de Corpo. Causa 1d12 + Precisão."
  },
  toxico: {
    miotico: "Aplica 2× Covardia ao alvo atingido que falhar num teste de Mente.",
    encefalotoxico: "Aplica 2× Tolice ao alvo atingido que falhar num teste de Mente.",
    necrosante: "Aplica 4× Veneno ao alvo atingido que falhar num teste de Mente.",
    alucinogeno: "Aplica 2× Azarado ao alvo atingido que falhar num teste de Mente.",
    manafagico: "Rouba 1d4 de Mana do alvo para si.",
    catalizador: "Aumenta os efeitos de outros tóxicos em +2 acúmulos."
  },
  revestimento: {
    neurotoxico: "Os próximos 3 acertos aplicam 2× Lentidão.", hemolitico: "Os próximos 3 acertos aplicam 2× Anti-Cura.",
    irritante: "Os próximos 3 acertos aplicam 2× Espirro.", acido: "Os próximos 3 acertos aplicam 2× Frágil.",
    corrosivo: "Os próximos 3 acertos tiram 5 de Barreira."
  }
};

/** The color of each ingredient (the products take the colors of what they are made of: user's request, 2026-12-08). */
const INGREDIENT_COLOR = {
  "Erva de Sangue": "#c0262d", "Erva Vital": "#3fa34d", "Erva Tenebra": "#2b3f9e", "Maçã": "#d33b2f", "Pêzura": "#e2a04a",
  "Romavinha": "#a3214a", "Sangaurora": "#e8552a", "Flynx": "#f2a7c9", "Aretana": "#b5c53a", "Mussurana": "#6b3a2a",
  "Gramosela": "#e5d04a", "Laranília": "#f08c2e", "Solpluma": "#ffd23f", "Nevrana": "#8fd3f0", "Hidroperla": "#2e86c1",
  "Melonana": "#9bd47a", "Garraselva": "#4c7a2a", "Burnessa": "#e0662a", "Zenoa": "#8e6fd8", "Sarabí": "#f5d76e",
  "Lírio Escarlate": "#c1121f", "Névria": "#6c5b7b", "Nóxium": "#3d5a1e", "Delirium": "#b05cc7", "Sifória": "#4a6fd1",
  "Baba de Cadáver": "#7d8b5a", "Verônica": "#6a5acd", "Quellcrista": "#f2c14e"
};
/** A kombucha is named after the color its herbs and fruit give it. */
const KOMBUCHA_COLOR = {
  vermelha: "#d1242f", rosada: "#f472b6", rubra: "#9f1239", escarlate: "#ff2400", verde: "#22a34a", oliva: "#6b7c23",
  amarela: "#facc15", ocre: "#cc7722", azul: "#2f6fde", cobalto: "#0047ab", prussia: "#1d4e89", lilas: "#c8a2c8",
  roxa: "#7e3fb5", violeta: "#8f00ff", fucsia: "#e11d8f"
};
/** The color of a recipe: the kombucha's own, or the blend of its ingredients (weighed by how many go in). */
export function recipeColor(cat, key) {
  if (cat === "kombucha") return KOMBUCHA_COLOR[key] ?? "#c2410c";
  const r = BOOKS[cat]?.[key];
  const mats = (r?.mats ?? []).filter(([name]) => INGREDIENT_COLOR[name]);
  if (!mats.length) return "#888888";
  const { Color } = foundry.utils;
  let total = 0;
  const sum = [0, 0, 0];
  for (const [name, n] of mats) {
    const c = Color.from(INGREDIENT_COLOR[name]).rgb;
    c.forEach((v, i) => { sum[i] += v * n; });
    total += n;
  }
  return Color.fromRGB(sum.map(v => v / total)).css;
}
/** An alchemy ingredient (a material the recipes spend): its color, or null. */
export const ingredientColor = name => INGREDIENT_COLOR[Object.keys(INGREDIENT_COLOR).find(k => plain(k) === plain(name))] ?? null;
/**
 * Is this object a consumable (user's request, 2026-12-08: the inventory splits consumables and key items)? Products,
 * scrolls, improvised items and ingredients are; the flag `consumivel` set by hand wins.
 */
export function isConsumable(item) {
  if (item?.type !== "objeto") return false;
  const own = item.getFlag(SYSTEM_ID, "consumivel");
  if (typeof own === "boolean") return own;
  return isProduct(item) || !!item.getFlag(SYSTEM_ID, "pergaminho") || !!item.getFlag(SYSTEM_ID, "improvisado") || !!ingredientColor(item.name);
}

/** How each book is used (for the descriptions). */
const USE_TEXT = {
  kombucha: "Beber ou arremessar num aliado a até 3 espaços: Ação de Movimento.",
  perfume: "Usar: Ação de Movimento. Nuvem 3×3 com você no centro.",
  bomba: "Arremessar a até 3 espaços: Ação de Movimento. Explosão 2×2.",
  toxico: "Aplicar numa arma: Ação de Movimento. Vale no próximo acerto (basta acertar, sem precisar causar dano).",
  revestimento: "Aplicar numa arma: Ação de Movimento."
};
/** What a consumable does, for its description and tooltip: { cat, color, effect, use, text }. */
export function productInfo(item) {
  const f = item?.getFlag?.(SYSTEM_ID, "alquimia");
  if (!f?.cat || !BOOKS[f.cat]?.[f.recipe]) return null;
  const effect = [RECIPE_EFFECT[f.cat]?.[f.recipe], f.second ? RECIPE_EFFECT[f.cat]?.[f.second] : null].filter(Boolean).join(" ");
  const use = USE_TEXT[f.cat] ?? "";
  return { cat: f.cat, color: recipeColor(f.cat, f.recipe), effect, use, text: `${effect} ${use}`.trim() };
}

/* -------------------------------------------- */
/*  The alchemy bench and the consumables       */
/* -------------------------------------------- */

/** The technique of each book (its card names the product). */
const BOOK_TECH = { kombucha: "alquimia.preparar-kombuchas", perfume: "alquimia.perfume", bomba: "alquimia.bomba", toxico: "alquimia.toxicos", revestimento: "alquimia.revestimento-alquimico" };

/** What the bench reads: for each recipe its materials (the set the character can make first), what is had, and the stock. */
export function benchView(actor, cat, { free = false } = {}) {
  const book = BOOKS[cat] ?? {};
  return Object.entries(book).map(([key, r]) => {
    const sets = (cat === "kombucha") ? r.alt.map(alt => [...r.base, ...alt]) : [r.mats];
    const usable = sets.find(m => enough(actor, m)) ?? null;
    const mats = usable ?? sets[0];
    return {
      key, label: r.label, sets: sets.map(m => ({ on: m === usable, mats: m.map(([name, n]) => ({ name, n, have: countOf(actor, name), ok: countOf(actor, name) >= n })) })),
      can: free || !!usable, mats, stock: productsOf(actor, cat).filter(i => i.getFlag(SYSTEM_ID, "alquimia")?.recipe === key).reduce((n, i) => n + (i.system.quantidade ?? 1), 0)
    };
  });
}

/**
 * Make a product at the bench: Ação Padrão in combat, the materials spent (the GM makes from an endless stock and
 * spends neither materials nor actions). The product goes to the inventory, ready to be used.
 */
export async function craftAtBench(actor, cat, key, { free = false } = {}) {
  const r = BOOKS[cat]?.[key];
  if (!r) return null;
  const mats = recipeMats(actor, cat, r);
  if (!free && !enough(actor, mats)) {
    ui.notifications.warn(T("alc.noMaterials", { mats: matsText(mats) }));
    return null;
  }
  if (!free && !(await spendTurnAction(actor, "padrao", r.label))) return null;
  if (!free) await consume(actor, mats);
  await addProduct(actor, cat, key);
  logItem(actor, game.i18n.format("GM.Log.itemMade", { name: productName(cat, key) }));
  return H.card(actor, BOOK_TECH[cat], [T("alc.made", { name: escape(r.label), mats: free ? L("GM.Bench.endless") : matsText(mats) })]);
}

/** Is this item something made by alchemy (a consumable)? */
export const isProduct = item => (item?.type === "objeto") && !!item.getFlag(SYSTEM_ID, "alquimia")?.cat;

/** Use a consumable (kombucha drunk or thrown, perfume, bomb, toxin or coating on a weapon): Ação de Movimento. */
export async function useProduct(item) {
  const actor = item?.actor;
  const f = item?.getFlag(SYSTEM_ID, "alquimia");
  if (!actor || !f?.cat || !BOOKS[f.cat]?.[f.recipe]) return item?.toChat?.();
  if (!(await spendTurnAction(actor, "movimento", item.name))) return null;
  const done = await applyProduct(actor, f.cat, f.recipe, f.second ?? null);
  if (done !== false) await spendProduct(item);
  return done;
}
