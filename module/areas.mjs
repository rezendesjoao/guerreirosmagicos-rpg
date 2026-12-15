/**
 * Clearing the field (user's request, 2026-12-15): one button of the GM, in the token controls, that takes away every
 * area the spells, techniques and products left on the scene (the zones of spell-engine.mjs and their drawings), each
 * ending as if its time had run out.
 */
import { SYSTEM_ID } from "./config.mjs";
import { gmOp } from "./effects.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);

/** Remove every area of a scene (asks first). */
export async function clearAreas(scene = canvas?.scene) {
  if (!scene || !game.user.isGM) return;
  const zones = scene.getFlag(SYSTEM_ID, "zones") ?? [];
  const loose = scene.drawings.filter(d => d.getFlag(SYSTEM_ID, "zone") && !zones.some(z => z.drawing === d.id));
  if (!zones.length && !loose.length) return ui.notifications.info(L("GM.Areas.none"));
  const ok = await foundry.applications.api.DialogV2.confirm({
    classes: ["guerreirosmagicos", "gm-dialog"], window: { title: L("GM.Areas.clear") },
    content: `<p>${F("GM.Areas.ask", { n: zones.length + loose.length })}</p>`, rejectClose: false
  }).catch(() => false);
  if (!ok) return;
  // One by one through the same operation a spell uses, so each zone's end runs (the Oculto of a mist goes away…)
  for (const z of zones) await gmOp("zoneDelete", scene.uuid, z.id);
  if (loose.length) await scene.deleteEmbeddedDocuments("Drawing", loose.map(d => d.id), { zoneGone: true });
  if ((scene.getFlag(SYSTEM_ID, "zones") ?? []).length) await scene.setFlag(SYSTEM_ID, "zones", []);
  ui.notifications.info(F("GM.Areas.done", { n: zones.length + loose.length }));
}

export function registerAreas() {
  Hooks.on("getSceneControlButtons", controls => {
    if (!game.user.isGM) return;
    const tokens = controls.tokens ?? controls.token;
    if (!tokens?.tools) return;
    tokens.tools.gmClearAreas = {
      name: "gmClearAreas", title: "GM.Areas.clear", icon: "fa-solid fa-broom", button: true, order: 99,
      onChange: () => clearAreas()
    };
  });
}
