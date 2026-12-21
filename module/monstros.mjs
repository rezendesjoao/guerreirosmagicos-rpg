/**
 * The creature types, automated (user's request, 2026-12-07; the data in module/monstros-data.mjs):
 * - Morto-Vivo: immune to Sangramento, Veneno, Anti-Cura, Sono (and Sonolento), Espirro and Fedorento; every healing of
 *   PEVs (spells, Regeneração, kombuchas, perfumes…) hurts it instead, unless it channels negative energy (the
 *   spells of the Proibida, or `ctx.negative`); the rest (Descanso) heals it as anyone.
 * - Entomoflora: Calor damage doubled, Queimadura and Geladura stacks doubled, immune to Elétrico damage and to the
 *   spells of Terra; regenerates in every maintenance while on the ground (Resiliência PEVs, at least 1; my choice,
 *   the text gives no number).
 * - Goblinóides and Daemon: their bonuses (module/data.mjs, when the GM marked the type).
 * - Montaria (and a creature trained as one): its token is at least Grande (2×2).
 * The monster sheet: "Monstro" in the Actors directory makes a creature (flag `criatura`) with its types and size; the
 * sheet shows the types (hover: the rules) and the GM marks them. The trainings of animals (Prospector, Guarda…) are
 * chips with their text on hover in the discipline Animais.
 */
import { SHEET_RANKS, SHEET_RANK_ORDER, SYSTEM_ID, SIZES, UNIT_KINDS } from "./config.mjs";
import { CREATURE_TYPES, TRAININGS, creatureTypes, easeExtra, hasType, isBeast, markedTypes } from "./monstros-data.mjs";
import { undoLast, undoLabel } from "./desfazer.mjs";
import { applyDamage, onTrigger, report } from "./effects.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const who = actor => `<strong>${esc(actor?.name ?? "—")}</strong>`;
const strip = html => String(html ?? "").replace(/<li>/g, " • ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

const UNDEAD_IMMUNE = ["sangramento", "veneno", "anticura", "sono", "sonolento", "espirro", "fedorento"];

/* -------------------------------------------- */
/*  What the sheet shows                        */
/* -------------------------------------------- */

/** The types of an actor for its sheet: [{ key, name, icon, tip, marked }]. */
export function creatureTypesView(actor) {
  const marked = markedTypes(actor);
  return [...creatureTypes(actor)].map(k => ({ key: k, name: CREATURE_TYPES[k].name, icon: CREATURE_TYPES[k].icon, tip: `<strong>${esc(CREATURE_TYPES[k].name)}</strong><br>${CREATURE_TYPES[k].html}`, marked: !!marked }));
}

/** The trainings, each on or off: [{ key, name, on, tip }]. */
export function trainingsView(actor) {
  const on = actor.getFlag(SYSTEM_ID, "treinos") ?? [];
  return Object.entries(TRAININGS).map(([k, t]) => ({ key: k, name: t.name, on: on.includes(k), tip: `<strong>${esc(t.name)}</strong><br><em>“${esc(t.quote)}”</em><br>${esc(t.text)}` }));
}

/** A training on or off (the GM, or the owner of a sheet not ruled by the creation). */
export async function toggleTraining(actor, key) {
  if (!TRAININGS[key] || !actor?.isOwner) return null;
  const on = new Set(actor.getFlag(SYSTEM_ID, "treinos") ?? []);
  if (on.has(key)) on.delete(key);
  else on.add(key);
  await actor.setFlag(SYSTEM_ID, "treinos", [...on]);
  return fitMount(actor);
}

/** The GM marks the types of an actor (checkboxes; the ones read from the sheet come ticked). */
export async function editCreatureTypes(actor) {
  if (!game.user.isGM) return ui.notifications.warn(L("GM.Creature.gmOnly"));
  const now = creatureTypes(actor);
  const content = `<p class="hint">${L("GM.Creature.editHint")}</p>${Object.entries(CREATURE_TYPES).map(([k, t]) => `
    <label class="gm-ctype-pick" data-tooltip="${esc(strip(t.html))}"><input type="checkbox" name="${k}" ${now.has(k) ? "checked" : ""}> <img src="${esc(t.icon)}" alt="" width="22" height="22"> ${esc(t.name)}</label>`).join("")}
    <label class="gm-ctype-pick"><input type="checkbox" name="__auto" ${markedTypes(actor) ? "" : "checked"}> ${L("GM.Creature.auto")}</label>`;
  const picked = await foundry.applications.api.DialogV2.prompt({ classes: ["guerreirosmagicos", "gm-dialog"],
    window: { title: F("GM.Creature.editTitle", { name: actor.name }), icon: "fa-solid fa-dragon" }, content,
    ok: { label: L("GM.Creature.save"), callback: (event, button) => Object.fromEntries([...button.form.elements].filter(e => e.type === "checkbox").map(e => [e.name, e.checked])) },
    rejectClose: false
  }).catch(() => null);
  if (!picked) return null;
  if (picked.__auto) await actor.unsetFlag(SYSTEM_ID, "tipos");
  else await actor.setFlag(SYSTEM_ID, "tipos", Object.keys(CREATURE_TYPES).filter(k => picked[k]));
  return fitMount(actor);
}

/* -------------------------------------------- */
/*  Montaria: a Large token at least            */
/* -------------------------------------------- */

const isMount = actor => isBeast(actor) && hasType(actor, "montaria");

/** The prototype and the tokens of a mount grow to 2×2 when smaller. */
async function fitMount(actor) {
  if (!game.user.isGM || !isMount(actor)) return null;
  const proto = actor.prototypeToken;
  if ((proto.width < 2) || (proto.height < 2)) await actor.update({ "prototypeToken.width": Math.max(2, proto.width), "prototypeToken.height": Math.max(2, proto.height) });
  const big = ["grande", "enorme", "gigante"];
  if (!big.includes(actor.system.details?.tamanho)) await actor.update({ "system.details.tamanho": "grande" });
  for (const t of actor.getActiveTokens(false, true)) {
    if ((t.width < 2) || (t.height < 2)) await t.update({ width: Math.max(2, t.width), height: Math.max(2, t.height) });
  }
  return true;
}

/* -------------------------------------------- */
/*  Creating a monster                          */
/* -------------------------------------------- */

/** "Monstro" in the Actors directory: a creature with its name, types and size, opened on its sheet. */
export async function createMonster() {
  if (!game.user.isGM) return null;
  // The rank (user's table, 2026-12-15) and what the sheet is: a monster or a unit of a Squad
  const ranks = Object.entries(SHEET_RANKS).map(([k, r]) => `<option value="${k}" ${k === "E" ? "selected" : ""}>${k} — ${r.pontos} ${esc(L("GM.Rank.pointsShort"))}, máx. ${r.max}${r.pev ? `, +${r.pev} PEV` : ""}</option>`).join("");
  const units = Object.entries(UNIT_KINDS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("");
  const content = `<div class="form-group"><label>${L("GM.Creature.name")}</label><input type="text" name="name" value="${esc(L("GM.Creature.newName"))}" autofocus></div>
    <div class="form-group"><label>${L("GM.Rank.label")}</label><select name="rank">${ranks}</select></div>
    <div class="form-group"><label>${L("GM.Unit.label")}</label><select name="unit">${units}</select></div>
    <div class="form-group" data-tooltip="${esc(L("GM.Unit.pointsTip"))}"><label>${L("GM.Unit.points")}</label><input type="number" name="points" value="" min="1" placeholder="${esc(L("GM.Unit.pointsAuto"))}"></div>
    <p class="hint">${L("GM.Unit.hint")}</p>
    <div class="form-group"><label>${L("GM.Details.tamanho")}</label><select name="size">${Object.entries(SIZES).map(([k, v]) => `<option value="${k}" ${k === "medio" ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></div>
    <fieldset><legend>${L("GM.Creature.types")}</legend>${Object.entries(CREATURE_TYPES).map(([k, t]) => `<label class="gm-ctype-pick" data-tooltip="${esc(strip(t.html))}"><input type="checkbox" name="t-${k}"> <img src="${esc(t.icon)}" alt="" width="22" height="22"> ${esc(t.name)}</label>`).join("")}</fieldset>`;
  const data = await foundry.applications.api.DialogV2.prompt({ classes: ["guerreirosmagicos", "gm-dialog"],
    window: { title: L("GM.Creature.create"), icon: "fa-solid fa-dragon" }, content,
    ok: { label: L("GM.Creature.createOk"), callback: (event, button) => {
      const f = button.form.elements;
      return { name: f.name.value.trim() || L("GM.Creature.newName"), size: f.size.value, types: Object.keys(CREATURE_TYPES).filter(k => f[`t-${k}`]?.checked),
        rank: f.rank.value, unit: f.unit.value, points: Number(f.points.value) || 0 };
    } },
    rejectClose: false
  }).catch(() => null);
  if (!data) return null;
  const first = CREATURE_TYPES[data.types[0]];
  const folder = game.folders.find(f => (f.type === "Actor") && (f.name === L("GM.Creature.folder"))) ?? await Folder.create({ name: L("GM.Creature.folder"), type: "Actor" });
  const SPACE = { diminuto: 0.5, minusculo: 0.5, pequeno: 1, medio: 1, grande: 2, enorme: 3, gigante: 4 };
  const space = Math.max(SPACE[data.size] ?? 1, data.types.includes("montaria") ? 2 : 0);
  // Units: a Familiar has few PEVs, an Inocente counts hits (3 by default), a Cimélio or Mímico has Durabilidade
  const unit = (data.unit === "monstro") ? "" : data.unit;
  const rankIdx = Object.keys(SHEET_RANKS).indexOf(data.rank);
  const fixed = data.points || { familiar: 8 + (2 * rankIdx), inocente: 3, cimelio: 10 + (5 * rankIdx), mimico: 10 + (5 * rankIdx) }[unit] || 0;
  const friendly = ["mercenario", "familiar", "cimelio", "mimico", "inocente"].includes(unit);
  const icon = { familiar: "icons/creatures/mammals/cat-hunched-glowing-red.webp", cimelio: "icons/commodities/gems/gem-rough-ball-purple.webp", mimico: "icons/containers/chest/chest-reinforced-steel-red.webp", inocente: "icons/environment/people/commoner.webp", mercenario: "icons/environment/people/infantry-armored.webp" }[unit];
  const actor = await Actor.create({
    name: data.name, type: "character", img: icon ?? first?.icon ?? "icons/svg/mystery-man.svg", folder: folder?.id ?? null,
    system: {
      ranque: data.rank, energia: fixed ? { value: fixed, bonus: fixed - 25 - ((SHEET_RANKS[data.rank]?.pev) ?? 0) } : {},
      details: { tamanho: (data.types.includes("montaria") && (space === 2) && !["grande", "enorme", "gigante"].includes(data.size)) ? "grande" : data.size, tipo: [UNIT_KINDS[unit], ...data.types.map(k => CREATURE_TYPES[k].name)].filter(Boolean).join(" · ") }
    },
    prototypeToken: { width: space, height: space, disposition: friendly ? CONST.TOKEN_DISPOSITIONS.FRIENDLY : CONST.TOKEN_DISPOSITIONS.HOSTILE, actorLink: false },
    flags: { [SYSTEM_ID]: { criatura: { ranque: data.rank, imunidades: [], porRanque: true }, tipos: data.types, ...(unit ? { unidade: unit } : {}) } }
  });
  if (fixed && actor) {
    const max = actor.system.energia.max;
    if (max !== fixed) await actor.update({ "system.energia.bonus": actor.system.energia.bonus + (fixed - max), "system.energia.value": fixed });
  } else if (actor && (actor.system.energia.value !== actor.system.energia.max)) await actor.update({ "system.energia.value": actor.system.energia.max });
  actor?.sheet.render(true);
  return actor;
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

/** Call during the `init` hook. */
export function registerMonsters() {
  // The rank of a sheet rises by itself when its attribute points reach the next one (the GM may lower it again)
  Hooks.on("updateActor", async (actor, changes) => {
    if ((game.users.activeGM?.isSelf !== true) || (actor.type !== "character")) return;
    if (!foundry.utils.hasProperty(changes, "system.fisicos") && !foundry.utils.hasProperty(changes, "system.magicos")) return;
    const set = actor.system.ranque, auto = actor.system.ranqueAuto;
    if (set && (SHEET_RANK_ORDER.indexOf(auto) > SHEET_RANK_ORDER.indexOf(set))) {
      await actor.update({ "system.ranque": auto });
      await report([F("GM.Rank.rose", { name: who(actor), rank: auto })]);
    }
  });

  // Effects: the undead are immune to some, Entomoflora takes Queimadura and Geladura doubled
  onTrigger("effectIn", async (n, target, id) => {
    if (!n || !target) return n;
    if (UNDEAD_IMMUNE.includes(id) && hasType(target, "mortovivo")) {
      await report([F("GM.Creature.immune", { name: who(target), effect: CONFIG.GM.EFFECTS[id]?.name ?? id })]);
      return 0;
    }
    if (["queimadura", "geladura"].includes(id) && hasType(target, "entomoflora")) return easeExtra(target, n, n * 2);
    return n;
  });

  // Damage: Entomoflora burns twice as much, and electricity and the earth do nothing to it
  onTrigger("damageIn", async (dmg, actor, ctx) => {
    if (!dmg || !hasType(actor, "entomoflora")) return dmg;
    if ((ctx.type === "eletrico") || (ctx.arcano === "terra")) {
      await report([F("GM.Creature.immuneDamage", { name: who(actor) })]);
      return 0;
    }
    if (ctx.type === "calor") return easeExtra(actor, dmg, dmg * 2);
    return dmg;
  });

  // Healing: the undead are hurt by it, unless it channels negative energy
  onTrigger("healIn", async (heal, actor, ctx) => {
    if (!heal || !hasType(actor, "mortovivo") || ctx.negative || (ctx.arcano === "proibida") || ctx.rest || ctx.undeadOk) return heal;
    await applyDamage(actor, heal, { type: "magico", source: "other", ignoreRD: true, quiet: true });
    await report([F("GM.Creature.undeadHurt", { name: who(actor), n: heal })]);
    return 0;
  });

  // Entomoflora regenerates while bound to the ground
  onTrigger("maintenance", async (actor, parts) => {
    if (!hasType(actor, "entomoflora") || (actor.system.energia.value >= actor.system.energia.max) || (actor.system.energia.value <= 0)) return;
    const token = actor.getActiveTokens(false, true)[0];
    const flying = (token?.elevation ?? 0) > 0 || !!actor.effects.find(e => e.statuses?.has("voador"));
    if (flying) return;
    const n = Math.max(1, actor.system.atributos?.resiliencia?.total ?? 1);
    await actor.update({ "system.energia.value": Math.min(actor.system.energia.max, actor.system.energia.value + n) });
    parts.push(F("GM.Creature.rooted", { n }));
  });

  // Montaria: tokens of a mount are 2×2 at least
  Hooks.on("preCreateToken", (token, data) => {
    const actor = token.actor;
    if (!isMount(actor)) return;
    if ((token.width < 2) || (token.height < 2)) token.updateSource({ width: Math.max(2, token.width), height: Math.max(2, token.height) });
  });
  Hooks.on("preUpdateToken", (token, changes) => {
    if (!isMount(token.actor)) return;
    if (("width" in changes) && (changes.width < 2)) changes.width = 2;
    if (("height" in changes) && (changes.height < 2)) changes.height = 2;
  });
  Hooks.on("updateActor", (actor, changes) => {
    if (foundry.utils.hasProperty(changes, `flags.${SYSTEM_ID}.tipos`) || foundry.utils.hasProperty(changes, `flags.${SYSTEM_ID}.-=tipos`) || foundry.utils.hasProperty(changes, `flags.${SYSTEM_ID}.treinos`)) fitMount(actor);
  });

  // The Actors directory: "Monstro" (create one) and "Desfazer" for the GM
  Hooks.on("renderActorDirectory", (app, html) => {
    if (!game.user.isGM) return;
    const root = (html instanceof HTMLElement) ? html : html[0];
    const bar = root?.querySelector(".gm-table-actions");
    if (!bar || bar.querySelector("[data-gm-monster]")) return;
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.gmMonster = "1";
    b.innerHTML = `<i class="fa-solid fa-dragon"></i> ${L("GM.Creature.button")}`;
    b.addEventListener("click", () => createMonster());
    const u = document.createElement("button");
    u.type = "button";
    u.innerHTML = `<i class="fa-solid fa-rotate-left"></i> ${L("GM.Undo.button")}`;
    u.addEventListener("mouseenter", () => { u.dataset.tooltip = undoLabel(); });
    u.addEventListener("click", () => undoLast());
    bar.append(b, u);
  });
}
