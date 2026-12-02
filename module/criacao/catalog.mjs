/** What the wizard and the technique picker read from the compendiums (kept for the session). */
import { SYSTEM_ID } from "../config.mjs";

let cache = null;
export const resetCatalog = () => { cache = null; };

const pack = name => game.packs.get(`${SYSTEM_ID}.${name}`);
const docsOf = async name => (await pack(name)?.getDocuments()) ?? [];

/** Every document by uuid, the heritages with their types, the legacies, the weapons, the techniques, the maneuvers and the cards. */
export async function loadCatalog() {
  if (cache) return cache;
  const [herancas, legados, armas, maestrias, manobras] = await Promise.all(["herancas", "legados", "armas", "maestrias", "manobras"].map(docsOf));
  const byUuid = new Map();
  for (const d of [...herancas, ...legados, ...armas, ...maestrias, ...manobras]) byUuid.set(d.uuid, d);
  const types = herancas.filter(d => d.type === "linhagem");
  const tables = pack("tabelas");
  const entry = tables && (await tables.getIndex()).find(e => e.name === game.i18n.localize("GM.Destiny.tarotTable"));
  const table = entry && await tables.getDocument(entry._id);
  const plain = html => String(html ?? "").replace(/<\/p>\s*<p>/g, "\n").replace(/<[^>]+>/g, "").trim();
  cache = {
    byUuid,
    herancas: herancas.filter(d => d.type === "heranca").sort((a, b) => a.name.localeCompare(b.name))
      .map(doc => ({ doc, tipos: types.filter(t => t.system.heranca === doc.name).sort((a, b) => a.sort - b.sort) })),
    legados: legados.filter(d => d.type === "legado").sort((a, b) => a.sort - b.sort),
    armas: armas.filter(d => d.type === "arma").sort((a, b) => a.name.localeCompare(b.name)),
    tecnicas: maestrias.filter(d => d.type === "tecnica").map(doc => ({
      doc, uuid: doc.uuid, name: doc.name, img: doc.img, chave: doc.system.chave, disciplina: doc.system.disciplina, ranque: doc.system.ranque,
      tipo: doc.system.tipo, custo: doc.system.custo, recurso: doc.system.recurso, descricao: doc.system.descricao
    })).sort((a, b) => a.name.localeCompare(b.name)),
    manobras: manobras.filter(d => d.type === "manobra"),
    cartas: (table?.results.contents ?? []).sort((a, b) => a.range[0] - b.range[0]).map(r => ({ id: r.id, name: r.name, text: plain(r.description) }))
  };
  return cache;
}

/** Item data of a compendium document, remembering where it came from. */
export function fromPack(doc) {
  const data = doc.toObject();
  delete data._id;
  data.folder = null;
  data._stats = { ...(data._stats ?? {}), compendiumSource: doc.uuid };
  return data;
}
