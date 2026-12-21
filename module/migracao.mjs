/**
 * One-time fixes of what is already in a world, run by the active GM when the version they belong to is new to it
 * (configuration `migracao`, the last one done). The compendiums are rebuilt by tools/build.mjs; these follow the same
 * changes on the sheets and tokens already in play.
 */
import { OLD_CREATION, SYSTEM_ID } from "./config.mjs";
import { renameOldProducts } from "./alchemy.mjs";
import { ABILITY_TEXTS, READY_ON_SHEET, abilityKey } from "./habilidades-data.mjs";
import { splitDeities } from "./divindades.mjs";
import { EFFECTS } from "./effects.mjs";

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

/** The 1.8.0 changes (user's request, 2026-12-21). */
const CHANGED_180 = ["Tocha Guia", "Orbe Sinistro", "Lâmpada Astuta", "Véu Protetor", "Peste Ígnea", "Vazio Congelante", "Lamento de Asta"];
const TECH_180 = ["hastes.ponta-ameacadora", "busca.instinto-de-perigo", "alquimia.suspensao-volatil", "fe.cura-clerical"];
async function to180() {
  const docs = async name => (await game.packs.get(`${SYSTEM_ID}.${name}`)?.getDocuments()) ?? [];
  const spells = new Map((await docs("magias")).map(d => [d.name, d]));
  const techs = await docs("maestrias");
  const arts = new Map(techs.filter(d => d.getFlag(SYSTEM_ID, "magia")).map(d => [d.name, d]));
  const byKey = new Map(techs.map(d => [d.system.chave, d]));
  const sheets = new Map([...await docs("bestiario"), ...await docs("personagens")].map(d => [d.name, d]));
  const rule = () => ({ gmRule: true });
  const fixItem = async (i, actor = null) => {
    const change = {};
    const copy = (src, keys) => { for (const k of keys) change[`system.${k}`] = foundry.utils.deepClone(src.system[k]); };
    if ((i.type === "magia") && CHANGED_180.includes(i.name) && spells.has(i.name)) copy(spells.get(i.name), ["ranque", "custo", "alcance", "rolagens", "efeito", "efeitos", "descricao"]);
    if (i.type === "tecnica") {
      // Lâmina Infernal is of Sol; Lâmina Lasciva and Pomo Corrupto, of Ruína
      const art = i.getFlag(SYSTEM_ID, "magia") && arts.get(i.name);
      if (art) change[`flags.${SYSTEM_ID}.magia.arcano`] = art.getFlag(SYSTEM_ID, "magia").arcano;
      const key = i.system.chave;
      if (TECH_180.includes(key) && byKey.has(key)) copy(byKey.get(key), ["descricao", "tipo"]);
      // The abilities of the sheets get their key and, where the sheet left it empty, their text
      if (!i.getFlag(SYSTEM_ID, "magia") && !i.system.disciplina && (!key || key.startsWith("criatura."))) {
        change["system.chave"] = `criatura.${abilityKey(i.name)}`;
        if (!i.system.descricao && ABILITY_TEXTS[i.name]) change["system.descricao"] = ABILITY_TEXTS[i.name];
        if (actor && READY_ON_SHEET.includes(abilityKey(i.name)) && (actor.getFlag(SYSTEM_ID, "criatura") || actor.getFlag(SYSTEM_ID, "npc"))) change[`flags.${SYSTEM_ID}.prontos`] = true;
      }
    }
    if ((i.type === "arma") && (i.name === "Pistola") && (i.system.categoria === "pesada")) change["system.categoria"] = "media";
    if ((i.type === "linhagem") && (i.name === "Grande Fera") && !i.system.tamanho) change["system.tamanho"] = "grande";
    if (!foundry.utils.isEmpty(change)) await i.update(change, rule());
  };
  const fixActor = async actor => {
    if (!actor || (actor.type !== "character")) return;
    for (const i of actor.items) await fixItem(i, actor);
    const change = {};
    if (actor.items.some(i => (i.type === "linhagem") && (i.name === "Grande Fera")) && (actor.system.details.tamanho === "medio")) change["system.details.tamanho"] = "grande";
    const gods = splitDeities(actor.system.details.divindade);
    if ((gods.length === 2) && !actor.system.details.divindade2) Object.assign(change, { "system.details.divindade": gods[0], "system.details.divindade2": gods[1] });
    if (!foundry.utils.isEmpty(change)) await actor.update(change, rule());
    // A creature or NPC of the compendiums: the abilities its sheet has there now, and Elite or Boss
    if (!actor.getFlag(SYSTEM_ID, "criatura") && !actor.getFlag(SYSTEM_ID, "npc")) return;
    // The effect first: the passive Privilégios de Elite, when it comes, finds it there
    const text = `${actor.system.details.tipo} ${actor.getFlag(SYSTEM_ID, "criatura")?.ranque ?? ""}`;
    const which = /boss/i.test(text) ? "boss" : (/elite/i.test(text) ? "elite" : null);
    if (which && !actor.effects.some(e => e.statuses.has("elite") || e.statuses.has("boss"))) {
      await actor.createEmbeddedDocuments("ActiveEffect", [{ name: EFFECTS[which].name, img: EFFECTS[which].icon, statuses: [which], description: EFFECTS[which].html, flags: { [SYSTEM_ID]: { stacks: 1, prontos: true } } }], { gmPiped: true });
    }
    const own = new Set(actor.items.filter(i => i.type === "tecnica").map(i => abilityKey(i.name)));
    const add = (sheets.get(actor.name)?.items ?? []).filter(i => (i.type === "tecnica") && String(i.system.chave).startsWith("criatura.") && !own.has(abilityKey(i.name))).map(i => { const d = i.toObject(); delete d._id; return d; });
    if (add.length) await actor.createEmbeddedDocuments("Item", add, rule());
  };
  for (const i of game.items) await fixItem(i);
  for (const a of game.actors) await fixActor(a);
  for (const s of game.scenes) for (const t of s.tokens) if (!t.actorLink) await fixActor(t.actor);
}

/** The 1.9.0 changes (user's request of 2026-12-21, the spells by rank): ranks, names, texts, the new Mana techniques. */
const RENAMED_190 = { "Bálsamo": "Petricor", "Explosão de Fogo": "Big Bang", "Gume Espartano": "Mana Blade: Gume Espartano", "Arco Celeste de Atalanta": "Mana Shot: Disparo Celeste de Atalanta",
  "Flama Infernal": "Mana Blade: Flama do Pecado Infernal", "Toque Fantasmagórico": "Mana Crush: Toque Fantasmagórico" };
const DISCIPLINE_OF = { ruina: "energia", cura: "energia", protecao: "energia", ceu: "criacao", terra: "criacao", agua: "criacao", sol: "cosmica", lua: "cosmica", estrela: "cosmica", proibida: "proibida" };
async function to190() {
  const pack = game.packs.get(`${SYSTEM_ID}.magias`);
  const fresh = new Map((pack ? await pack.getDocuments() : []).map(d => [d.name, d]));
  const arts = game.packs.get(`${SYSTEM_ID}.maestrias`);
  const artDocs = new Map((arts ? await arts.getDocuments() : []).filter(d => d.getFlag(SYSTEM_ID, "magia")).map(d => [d.name, d]));
  const fixActor = async actor => {
    if (!actor || (actor.type !== "character")) return;
    const add = [], gone = [];
    for (const i of actor.items) {
      if (!["magia", "tecnica"].includes(i.type)) continue;
      const name = RENAMED_190[i.name] ?? i.name;
      const art = artDocs.get(name);
      const chosen = i.getFlag(SYSTEM_ID, "escolhida");
      // A spell that became a Mana technique, or a Mana technique of before: the compendium's, keeping the slot it filled
      if (art && ((i.type === "magia") || (i.getFlag(SYSTEM_ID, "magia")))) {
        const data = art.toObject();
        delete data._id;
        const spell = data.flags[SYSTEM_ID].magia;
        if (chosen) data.flags[SYSTEM_ID].escolhida = `${DISCIPLINE_OF[spell.arcano]}.${spell.ranque}`;
        add.push(data);
        gone.push(i.id);
        continue;
      }
      const src = (i.type === "magia") ? fresh.get(name) : null;
      if (!src) continue;
      const change = { name };
      for (const k of ["ranque", "arcano", "nivel", "custo", "alcance", "rolagens", "efeito", "efeitos", "descricao"]) change[`system.${k}`] = foundry.utils.deepClone(src.system[k]);
      if (chosen) change[`flags.${SYSTEM_ID}.escolhida`] = `${DISCIPLINE_OF[src.system.arcano]}.${src.system.ranque}`;
      await i.update(change, { gmRule: true });
    }
    if (add.length) await actor.createEmbeddedDocuments("Item", add, { gmRule: true });
    if (gone.length) await actor.deleteEmbeddedDocuments("Item", gone, { gmRule: true });
  };
  for (const a of game.actors) await fixActor(a);
  for (const s of game.scenes) for (const t of s.tokens) if (!t.actorLink) await fixActor(t.actor);
}

const STEPS = [["1.5.0", to150], ["1.6.0", to160], ["1.7.0", to170], ["1.8.0", to180], ["1.9.0", to190]];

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
