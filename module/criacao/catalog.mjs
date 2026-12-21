/** What the wizard and the technique picker read from the compendiums (kept for the session). */
import { ARCANOS, SYSTEM_ID, bySpellOrder } from "../config.mjs";

let cache = null;
/** The order the heritages are shown in (user's request, 2026-12-08); any other one comes after, by name. */
const HERITAGE_ORDER = ["morleniano", "dracun squama", "folkas", "deva", "tita", "marebito", "vathal", "eranko", "ta-ur"];
const heritageRank = name => {
  const k = String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const i = HERITAGE_ORDER.indexOf(k);
  return (i < 0) ? HERITAGE_ORDER.length : i;
};
export const resetCatalog = () => { cache = null; };

const pack = name => game.packs.get(`${SYSTEM_ID}.${name}`);
const docsOf = async name => (await pack(name)?.getDocuments()) ?? [];

/** Every document by uuid, the heritages with their types, the legacies, the weapons, the techniques, the spells, the maneuvers and the cards. */
export async function loadCatalog() {
  if (cache) return cache;
  const [herancas, legados, armas, maestrias, manobras, magias] = await Promise.all(["herancas", "legados", "armas", "maestrias", "manobras", "magias"].map(docsOf));
  const byUuid = new Map();
  for (const d of [...herancas, ...legados, ...armas, ...maestrias, ...manobras, ...magias]) byUuid.set(d.uuid, d);
  const types = herancas.filter(d => d.type === "linhagem");
  const tables = pack("tabelas");
  const entry = tables && (await tables.getIndex()).find(e => e.name === game.i18n.localize("GM.Destiny.tarotTable"));
  const table = entry && await tables.getDocument(entry._id);
  const plain = html => String(html ?? "").replace(/<\/p>\s*<p>/g, "\n").replace(/<[^>]+>/g, "").trim();
  cache = {
    byUuid,
    herancas: herancas.filter(d => (d.type === "heranca") && !d.getFlag(SYSTEM_ID, "tipoCriatura")).sort((a, b) => (heritageRank(a.name) - heritageRank(b.name)) || a.name.localeCompare(b.name))
      .map(doc => ({ doc, tipos: types.filter(t => t.system.heranca === doc.name).sort((a, b) => a.sort - b.sort) })),
    legados: legados.filter(d => d.type === "legado").sort((a, b) => a.sort - b.sort),
    armas: armas.filter(d => d.type === "arma").sort((a, b) => a.name.localeCompare(b.name)),
    tecnicas: maestrias.filter(d => d.type === "tecnica").map(doc => ({
      doc, uuid: doc.uuid, name: doc.name, img: doc.img, chave: doc.system.chave, disciplina: doc.system.disciplina, ranque: doc.system.ranque,
      tipo: doc.system.tipo, custo: doc.system.custo, recurso: doc.system.recurso, descricao: doc.system.descricao
    })).sort((a, b) => a.name.localeCompare(b.name)),
    magias: magias.filter(d => d.type === "magia").map(doc => ({
      doc, uuid: doc.uuid, name: doc.name, img: doc.img, disciplina: ARCANOS[doc.system.arcano]?.disciplina ?? "", ranque: doc.system.ranque, arcano: doc.system.arcano ?? "",
      tipo: ARCANOS[doc.system.arcano]?.label ?? "", custo: doc.system.custo, descricao: doc.system.descricao || doc.system.efeito
    })).concat(manaArts(maestrias)).sort(bySpellOrder),
    manobras: manobras.filter(d => d.type === "manobra"),
    cartas: (table?.results.contents ?? []).sort((a, b) => a.range[0] - b.range[0]).map(r => ({ id: r.id, name: r.name, text: plain(r.description) }))
  };
  return cache;
}

/**
 * The Mana techniques (Mana Blade, Mana Crush…: techniques since 2026-12-15) in the spell list of the arcano each belongs
 * to (user's rule, 2026-12-21: Lâmina Infernal is of Sol, Lâmina Lasciva and Pomo Corrupto of Ruína).
 */
function manaArts(maestrias) {
  return maestrias.filter(d => (d.type === "tecnica") && d.getFlag(SYSTEM_ID, "magia")).map(doc => {
    const arcano = doc.getFlag(SYSTEM_ID, "magia").arcano ?? "";
    return {
      doc, uuid: doc.uuid, name: doc.name, img: doc.img, disciplina: ARCANOS[arcano]?.disciplina ?? "", ranque: doc.system.ranque, arcano, asTechnique: true,
      tipo: `${game.i18n.localize("TYPES.Item.tecnica")} · ${ARCANOS[arcano]?.label ?? ""}`, custo: doc.system.custo, descricao: doc.system.descricao
    };
  });
}
/** Is this item a spell picked for a rank, or a Mana technique picked like one? */
export const isPickedSpell = item => ((item.type === "magia") || ((item.type === "tecnica") && !!item.getFlag(SYSTEM_ID, "magia")));

/** Item data of a spell picked from a discipline's rank (the flag tells it from the ones of grimoires). */
export function pickedSpell(spell) {
  const data = fromPack(spell.doc);
  data.flags = foundry.utils.mergeObject(data.flags ?? {}, { [SYSTEM_ID]: { escolhida: `${spell.disciplina}.${spell.ranque}` } });
  return data;
}

/** Item data of a compendium document, remembering where it came from. */
export function fromPack(doc) {
  const data = doc.toObject();
  delete data._id;
  data.folder = null;
  data._stats = { ...(data._stats ?? {}), compendiumSource: doc.uuid };
  return data;
}
