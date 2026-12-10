/**
 * One-time fixes of what is already in a world, run by the active GM when the version they belong to is new to it
 * (configuration `migracao`, the last one done). The compendiums are rebuilt by tools/build.mjs; these follow the same
 * changes on the sheets and tokens already in play.
 */
import { SYSTEM_ID } from "./config.mjs";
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

const STEPS = [["1.5.0", to150]];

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
