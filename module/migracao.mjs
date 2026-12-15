/**
 * One-time fixes of what is already in a world, run by the active GM when the version they belong to is new to it
 * (configuration `migracao`, the last one done). The compendiums are rebuilt by tools/build.mjs; these follow the same
 * changes on the sheets and tokens already in play.
 */
import { OLD_CREATION, SYSTEM_ID } from "./config.mjs";
import { renameOldProducts } from "./alchemy.mjs";

/** The 1.5.0 changes (user's request, 2026-12-10). */
const APARAR = "Reação.\nQuando sofrer um ataque corpo-a-corpo, reduza o dano recebido em valor igual à metade da sua Agilidade.";

async function to150() {
  const fixItems = async actor => {
    if (!actor) return;
    // Legado Erudito → Pesquisador
    if (actor.system?.details?.legado === "Erudito") await actor.update({ "system.details.legado": "Pesquisador" }, { gmRule: true });
    for (const i of actor.items) {
      const change = {};
      if ((i.type === "legado") && (i.name === "Erudito")) change.name = "Pesquisador";
      // Aparar uses Agilidade (the old text said Reação, the old name of the attribute)
      if ((i.type === "tecnica") && (i.system.chave === "escudos.aparar") && /Reação\.?$/.test(String(i.system.descricao ?? "").trim())) change["system.descricao"] = APARAR;
      // Selvageria Lupina is no longer only for canine Erankos
      if ((i.type === "magia") && (i.name === "Selvageria Lupina")) {
        const d = String(i.system.descricao ?? "");
        if (/Exclusivo para Erankos Caninos\.\s*/i.test(d)) change["system.descricao"] = d.replace(/Exclusivo para Erankos Caninos\.\s*/i, "");
      }
      if (Object.keys(change).length) await i.update(change, { gmRule: true });
    }
  };
  for (const a of game.actors) await fixItems(a);
  for (const s of game.scenes) for (const t of s.tokens) if (!t.actorLink) await fixItems(t.actor);
  // Perfumes and bombs without their kind in the name
  await renameOldProducts();
}

/** The 1.6.0 changes (user's request, 2026-12-14). */
const CHANGED_SPELLS = ["Pequena Chama", "Fogo Caçador", "Lança Arcana", "Mordida do Wendigo", "Cobra", "Anátema", "Névoa Fétida", "Glifo da Paralisia",
  "Veneno Escarlate", "Feitiço de Circe", "Ar Estagnado", "Anel Devorador", "Companhia"];
async function to160() {
  const pack = game.packs.get(`${SYSTEM_ID}.magias`);
  const fresh = new Map((pack ? await pack.getDocuments() : []).map(d => [d.name, d]));
  const fixActor = async actor => {
    if (!actor) return;
    // Sheets made with 7/7/7 keep their points (creation is 5/5/5 from now on)
    if ((actor.getFlag(SYSTEM_ID, "criacao") || actor.items.some(i => i.type === "linhagem")) && !actor.getFlag(SYSTEM_ID, "criacaoBase")) await actor.update({ [`flags.${SYSTEM_ID}.criacaoBase`]: OLD_CREATION }, { gmRule: true });
    for (const i of actor.items) {
      if (i.type !== "magia") continue;
      const src = CHANGED_SPELLS.includes(i.name) ? fresh.get(i.name) : null;
      const change = {};
      if (src) for (const k of ["custo", "alcance", "rolagens", "efeito", "efeitos", "descricao"]) change[`system.${k}`] = foundry.utils.deepClone(src.system[k]);
      else {
        // The GM's notes leave every description
        const d = String(i.system.descricao ?? "");
        const clean = d.replace(/\n?Notas? d[oe] GM:[^\n]*/gi, "").replace(/ \(Notas do GM\)/g, "").trim();
        if (clean !== d.trim()) change["system.descricao"] = clean;
      }
      if (Object.keys(change).length) await i.update(change, { gmRule: true });
    }
  };
  for (const a of game.actors) await fixActor(a);
  for (const s of game.scenes) for (const t of s.tokens) if (!t.actorLink) await fixActor(t.actor);
  // The Tocha's light already lit: weak and half as far
  for (const s of game.scenes) {
    const d = s.grid.distance ?? 1.5;
    const ups = s.tokens.filter(t => t.getFlag(SYSTEM_ID, "torchSaved")).map(t => ({ _id: t.id, "light.bright": 0, "light.dim": 3 * d, "light.alpha": 0.25 }));
    if (ups.length) await s.updateEmbeddedDocuments("Token", ups);
  }
}

/** The 1.7.0 changes (user's request, 2026-12-15). */
const CHANGED_170 = ["Pequena Chama", "Moldar Terra", "Lágrimas de Pedra", "Lufada de Ar", "Névoa Misteriosa"];
/** Mana Blade, Mana Crush, Mana Reach and Mana Shot are techniques now (they carry the spell they cast). */
export const isManaArt = name => /^Mana (Blade|Crush|Reach|Shot)\b/i.test(String(name ?? ""));
async function to170() {
  const pack = game.packs.get(`${SYSTEM_ID}.magias`);
  const fresh = new Map((pack ? await pack.getDocuments() : []).map(d => [d.name, d]));
  const arts = game.packs.get(`${SYSTEM_ID}.maestrias`);
  const artDocs = new Map((arts ? await arts.getDocuments() : []).filter(d => d.getFlag(SYSTEM_ID, "magia")).map(d => [d.name, d]));
  const fixActor = async actor => {
    if (!actor || (actor.type !== "character")) return;
    // Every sheet gets the rank its attribute points reach (the GM may change it on the Ficha tab)
    if (!actor.system.ranque) await actor.update({ "system.ranque": actor.system.ranqueAuto }, { gmRule: true });
    const add = [], gone = [];
    for (const i of actor.items) {
      if (i.type !== "magia") continue;
      if (isManaArt(i.name)) {
        const src = artDocs.get(i.name);
        const data = src ? src.toObject() : { name: i.name, type: "tecnica", img: i.img, system: { chave: "", ranque: i.system.ranque, tipo: "tecnica", custo: i.system.custo, recurso: "recurso", descricao: i.system.descricao } };
        delete data._id;
        data.flags = foundry.utils.mergeObject(data.flags ?? {}, { [SYSTEM_ID]: { magia: i.toObject().system, ...(i.getFlag(SYSTEM_ID, "escolhida") ? { escolhida: i.getFlag(SYSTEM_ID, "escolhida") } : {}) } });
        add.push(data);
        gone.push(i.id);
        continue;
      }
      const src = CHANGED_170.includes(i.name) ? fresh.get(i.name) : null;
      if (!src) continue;
      const change = {};
      for (const k of ["custo", "alcance", "rolagens", "efeito", "efeitos", "descricao"]) change[`system.${k}`] = foundry.utils.deepClone(src.system[k]);
      await i.update(change, { gmRule: true });
    }
    if (add.length) await actor.createEmbeddedDocuments("Item", add, { gmRule: true });
    if (gone.length) await actor.deleteEmbeddedDocuments("Item", gone, { gmRule: true });
  };
  for (const a of game.actors) await fixActor(a);
  for (const s of game.scenes) for (const t of s.tokens) if (!t.actorLink) await fixActor(t.actor);
}

const STEPS = [["1.5.0", to150], ["1.6.0", to160], ["1.7.0", to170]];

/** Call during the `init` hook. */
export function registerMigrations() {
  game.settings.register(SYSTEM_ID, "migracao", { scope: "world", config: false, type: String, default: "0" });
  Hooks.once("ready", async () => {
    // The spells' compendiums list their arcano folders in the table's order (by `sort`), not alphabetically; only
    // where this client never chose a mode for them
    const modes = foundry.utils.deepClone(game.settings.get("core", "collectionSortingModes") ?? {});
    const missing = [`${SYSTEM_ID}.magias`, `${SYSTEM_ID}.grimorios`].filter(k => !modes[k]);
    if (missing.length) {
      for (const k of missing) modes[k] = "m";
      await game.settings.set("core", "collectionSortingModes", modes);
    }
    if (!game.users.activeGM?.isSelf) return;
    const done = game.settings.get(SYSTEM_ID, "migracao");
    for (const [version, run] of STEPS) {
      if (!foundry.utils.isNewerVersion(version, done)) continue;
      try {
        await run();
        await game.settings.set(SYSTEM_ID, "migracao", version);
      } catch (err) {
        console.error(`${SYSTEM_ID} | migração ${version}`, err);
        return;
      }
    }
  });
}
