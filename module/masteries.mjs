/**
 * The Maestria techniques (compendium Maestrias, src/data/maestrias.json), every one of them working by itself:
 * - who has what: the character's `tecnica` items, by their key (`system.chave`, "laminas.corte-duplo", or the name);
 * - passives hang on the triggers of the pipelines (attackMods, ATTACK_TARGET_MODS, attackResolved, damageIn, damaged,
 *   effectLanded, resistBonus, testMods, castMods, cast, action, roundStart, combatStart, combatEnd, testFailed) and on
 *   the movement of tokens (moveToken: a tracker of how far each token walked this turn, and the reactions of the
 *   Hastes, Vetorial and Impacto techniques when a foe walks into reach, whispered to the owner as a card);
 * - techniques and actions are a click on the sheet (Ficha strip and Maestria tab); the ones that change the next
 *   attack are armed (`flags.guerreirosmagicos.tec.<key>`) and spent by it;
 * - reactions are buttons on the attack cards (the attacker's: Corte Duplo, Volante, Ricochete…; the target's: Riposte,
 *   Passo Evasivo, Recuo Estratégico…; the neighbours': Legião, Cobertura, Advertência, Casulo Silvestre…) and on the
 *   test cards (Pequena Prece, Profecia);
 * - costs in PEVs come out of the Energia Vital; costs in "recursos" are Mana or PEVs at the user's choice.
 * Alchemy (recipes, materials, products) lives in module/alchemy.mjs; the narrative techniques post their card with
 * the test they ask for.
 */
import { GRADES, SYSTEM_ID } from "./config.mjs";
import { TECHNIQUE_KINDS, effectStacks } from "./data.mjs";
import { REACH_MODS,
  ATTACK_TARGET_MODS, CHAT_ACTIONS, EFFECTS, TARGET_RULES, applyBarrier, applyDamage, applyEffect, applyHealing, beginAction, gainMana, gmOp, onTrigger,
  ownTurn, push, registerGMOp, report, resist, setStacks, write
} from "./effects.mjs";
import { adjacent, squares, allies, foes, difficultAt, ignoresTerrain } from "./grid.mjs";
import { ran, spendTurnAction, textAction } from "./combat.mjs";
import { actorOfToken, applyLuck, attributeValue, critOf, flagKey, isCritHit, reachOf, rollAttack, rollTest, tokenOfActor } from "./rolls.mjs";
import {
  ZONES, boxAround, boxAt, cellFree, cellOf, choose, coneCells, covers, createZone, deleteZone, dirTo, freeCellsAround, kind, lineCells,
  payResources, pathCells, pickCell, pickFrom, askNumber, sceneTokens, squaresToCell, summon, summons, zoneCells, zones
} from "./spell-engine.mjs";
import { ALCHEMY_USES, registerAlchemy, taintedBlood } from "./alchemy.mjs";
import { dangerSense, easeExtra } from "./monstros-data.mjs";
import { deityNames } from "./divindades.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const T = (key, data) => (data ? F(`GM.Mastery.${key}`, data) : L(`GM.Mastery.${key}`));
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));
const who = actor => `<strong>${escape(actor?.name ?? "—")}</strong>`;
const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const slug = s => plain(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const has = (actor, id) => effectStacks(actor)[id] ?? 0;
const round = () => (game.combat?.started ? game.combat.round : 0);
/** The moment: combat, round and turn (outside a combat, a counter that never repeats). */
const turnKey = () => (game.combat?.started ? `${game.combat.id}.${game.combat.round}.${game.combat.turn}` : "free");
const roundKey = () => (game.combat?.started ? `${game.combat.id}.${game.combat.round}` : "free");
const size = () => canvas.grid.size;

/* -------------------------------------------- */
/*  Who has what                                */
/* -------------------------------------------- */

/** Every technique the system knows: key → what it does (use on a click, a test for the narrative ones). */
export const MASTERY = {};

/** The key of a technique item: its `chave`, or the name matched to a known key (same discipline first). */
export function keyOf(item) {
  const k = item?.system?.chave;
  if (k && MASTERY[k]) return k;
  if (k?.startsWith("criatura.")) return null;
  const s = slug(item?.name);
  if (!s) return null;
  const keys = Object.keys(MASTERY).filter(key => {
    const tail = key.split(".")[1];
    return (tail === s) || (tail === `${s}-${plain(item.system?.ranque)}`);
  });
  return keys.find(key => key.startsWith(`${item.system?.disciplina}.`)) ?? keys[0] ?? null;
}
const techniques = actor => (actor?.items ?? []).filter(i => i.type === "tecnica");
/** The technique item of a key on a character. */
export const techOf = (actor, key) => techniques(actor).find(i => keyOf(i) === key) ?? null;
/** Does this character know this technique? */
export const knows = (actor, key) => !!actor && !!techOf(actor, key);
/** The name of a technique the character does not have: its label, or its key written out ("preparar-kombuchas" → "Preparar Kombuchas"). */
const ACCENTS = { toxicos: "Tóxicos", alquimico: "Alquímico", neutralizacao: "Neutralização", volatil: "Volátil", suspensao: "Suspensão" };
const tname = key => MASTERY[key]?.label ?? String(key.split(".")[1] ?? key).split("-").map(w => ACCENTS[w] ?? (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
const nameOf = (actor, key) => techOf(actor, key)?.name ?? tname(key);

/* -------------------------------------------- */
/*  State                                       */
/* -------------------------------------------- */

const fk = key => key.replace(/\./g, "_");
const stateOf = (actor, key) => actor?.getFlag?.(SYSTEM_ID, "tec")?.[fk(key)] ?? null;
const setState = (actor, key, value) => write(actor, { [`flags.${SYSTEM_ID}.tec.${fk(key)}`]: value });
const clearState = (actor, key) => write(actor, { [`flags.${SYSTEM_ID}.tec.-=${fk(key)}`]: null });
/** Used in this turn / round / combat (scope "turn" | "round" | "combat" | "session")? */
function used(actor, key, scope) {
  const s = stateOf(actor, key);
  if (!s?.used) return false;
  if (scope === "turn") return s.used === turnKey();
  if (scope === "round") return s.used === roundKey();
  if (scope === "combat") return s.used === (game.combat?.id ?? "free");
  return !!s.used;
}
const markUsed = (actor, key, scope) => setState(actor, key, { ...(stateOf(actor, key) ?? {}), used: scope === "turn" ? turnKey() : (scope === "round" ? roundKey() : (scope === "combat" ? (game.combat?.id ?? "free") : true)) });
const armed = (actor, key) => stateOf(actor, key)?.armed ?? null;
const arm = (actor, key, value = true) => setState(actor, key, { ...(stateOf(actor, key) ?? {}), armed: value });
async function disarm(actor, key) {
  const s = { ...(stateOf(actor, key) ?? {}) };
  delete s.armed;
  return Object.keys(s).length ? write(actor, { [`flags.${SYSTEM_ID}.tec.${fk(key)}`]: s, [`flags.${SYSTEM_ID}.tec.${fk(key)}.-=armed`]: null }) : clearState(actor, key);
}

/**
 * Stacks given "until the start of the next turn": they land now and what the maintenance did not take is taken at
 * the start of the next round (roundStart).
 */
async function grantTemp(actor, id, n, source = actor) {
  const ok = await applyEffect(actor, id, n, { source, quiet: true });
  if (ok === false) return false;
  const list = [...(actor.getFlag(SYSTEM_ID, "tecTemp") ?? []), { id, n, round: round() }];
  await write(actor, { [`flags.${SYSTEM_ID}.tecTemp`]: list });
  return true;
}

/* -------------------------------------------- */
/*  Paying                                      */
/* -------------------------------------------- */

/** Pay PEVs (Energia Vital); refuses when there are not enough. */
export async function payPEV(actor, n) {
  if (!n) return true;
  if (actor.system.energia.value < n) {
    ui.notifications.warn(T("noPEV", { name: actor.name, n }));
    return false;
  }
  await write(actor, { "system.energia.value": actor.system.energia.value - n });
  return true;
}
/** Pay a technique's cost: PEVs, or resources (Mana or PEVs, asked). */
async function pay(actor, key, n = null, kindOf = null) {
  const item = techOf(actor, key);
  const cost = n ?? item?.system.custo ?? 0;
  const how = kindOf ?? item?.system.recurso ?? "pev";
  if (!cost) return true;
  if (how === "recurso") return payResources(actor, cost, nameOf(actor, key));
  return payPEV(actor, cost);
}

/* -------------------------------------------- */
/*  Weapons and the grid                        */
/* -------------------------------------------- */

/** The Maestria discipline of a weapon, from its type ("Lâmina", "Haste"…) or name. */
export function catOf(item) {
  // The way a hybrid weapon is used this time, else the discipline it belongs to
  // Moldar Terra: the stone makes it an Impacto weapon while it lasts
  if (item?.getFlag?.(SYSTEM_ID, "rocha")) return "impacto";
  const mode = item?.getFlag?.(SYSTEM_ID, "modo");
  if (mode) return mode;
  if (item?.system?.disciplina) return item.system.disciplina;
  const t = plain(`${item?.system?.tipo ?? ""} ${item?.name ?? ""}`);
  if (/escudo|broquel|pavise/.test(t)) return "escudos";
  if (/lamina|espada|adaga|faca|katana|catana|sabre|machado|gladio|cimitarra|baselarda|leque/.test(t)) return "laminas";
  if (/haste|lanca|bastao|alabarda|bordao|bisarma|partisan|tridente|dardo de haste|naginata/.test(t)) return "hastes";
  if (/impacto|maca|martelo|marreta|clava|punho|soco|desarmad|mangual|picareta|malho|manopla/.test(t)) return "impacto";
  if (/vetorial|arco|besta|pistola|rifle|fogo|chicote|funda|zarabatana|arremess/.test(t)) return "vetorial";
  if (/perform|instrumento|alaude|flauta|lira|tambor|violino|harpa/.test(t)) return "performatica";
  return "";
}
const isWhip = item => /chicote|açoite|acoite/i.test(`${item?.system?.tipo ?? ""} ${item?.name ?? ""}`);
const isGun = item => /pistola|rifle|fogo|mosquete|bacamarte/i.test(`${item?.system?.tipo ?? ""} ${item?.name ?? ""}`);
const isBow = item => /arco|besta/i.test(`${item?.system?.tipo ?? ""} ${item?.name ?? ""}`);
const weaponsOf = (actor, cat = null) => (actor?.items ?? []).filter(i => (i.type === "arma") && (!cat || catOf(i) === cat));
const wieldsShield = actor => weaponsOf(actor, "escudos").length > 0;
/** Melee: not a Vetorial weapon, reach 2 or less. */
const isMelee = item => (catOf(item) !== "vetorial") && (reachOf(item) <= 2);

/** Pick a weapon (of a discipline): the only one, or asked. */
async function pickWeapon(actor, cat = null, title = null) {
  const list = weaponsOf(actor, cat);
  if (!list.length) {
    ui.notifications.warn(T("noWeapon", { cat: cat ? CONFIG.GM.DISCIPLINE_NAMES[cat] ?? cat : "—" }));
    return null;
  }
  if (list.length === 1) return list[0];
  const id = await pickFrom(title ?? L("GM.Weapon.plural"), L("GM.Weapon.plural"), list.map(w => ({ value: w.id, label: w.name })));
  return id ? actor.items.get(id) : null;
}

const myTok = actor => tokenOfActor(actor);
const tokActor = tok => actorOfToken(tok);
const hostile = foes;
const friendly = allies;
const targetsNow = () => [...game.user.targets].map(t => t.document).filter(t => tokActor(t));
const firstTarget = () => targetsNow()[0] ?? null;
/** The physical difficulty of a technique: 10 + Precisão of the user. */
const dcOf = actor => 10 + attributeValue(actor, "precisao");

/** Move a token to a cell (pushed by the system: no rule stops it). */
export const moveTo = (tok, cell) => write(tok, { x: cell.c * size(), y: cell.r * size() }, { gmForced: true, animate: true });

/** Wait for a click on a free cell within n squares of a token (null when cancelled). */
async function pickCellNear(tok, n, hint, { free = true, from = null } = {}) {
  for (let tries = 0; tries < 3; tries++) {
    const cell = await pickCell(hint);
    if (!cell) return null;
    const dist = squaresToCell(from ?? tok, cell);
    if ((dist <= n) && (!free || cellFree(cell) || covers(tok, [cell]))) return cell;
    ui.notifications.warn(T("badCell", { n }));
  }
  return null;
}

/** The test of a technique's user: 3d6 + an attribute (+ Mana bonus) as a card; returns the total. */
async function userRoll(actor, attr, label, bonus = 0) {
  const mana = actor.system.manaBonus ?? 0;
  const roll = await applyLuck(actor, await new Roll(`3d6 + ${attributeValue(actor, attr)}${bonus ? ` + ${bonus}` : ""}${mana ? ` + ${mana}` : ""}`).evaluate());
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `<span class="gm-flavor">${escape(label)} — ${L(`GM.Attr.${attr}`)}</span>` });
  return { total: roll.total, crit: critOf(roll, 3).crit };
}

/** A contest: the user's Precisão against the target's Corpo; true when the target failed (margin = by how much). */
async function contest(actor, targetTok, label, id = "push") {
  const { total } = await userRoll(actor, "precisao", label);
  const target = tokActor(targetTok);
  const r = await resist(target, "corpo", total, id, { source: actor, via: "maestria" });
  return { failed: !r.passed, margin: r.margin ?? 0, total };
}

/** "Stop right there": the movement ends (1 Enraizado until the maintenance). */
const stopMove = (actor, target, tok) => applyEffect(target, "enraizado", 1, { source: actor, token: tok, quiet: true, via: "maestria" });

/** A card of a technique. */
function card(actor, key, lines, buttons = "", flags = {}) {
  const item = techOf(actor, key);
  lines = lines.filter(Boolean);
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="gm-card gm-card--auto gm-card--mastery"><header>${item?.img ? `<img src="${escape(item.img)}" alt="">` : ""}<div><small>${L("GM.Mastery.label")}</small><h3>${escape(nameOf(actor, key))}</h3></div></header>
      ${lines.length ? `<ul class="gm-auto">${lines.map(l => `<li>${l}</li>`).join("")}</ul>` : ""}
      ${buttons ? `<div class="gm-card__buttons">${buttons}</div>` : ""}</div>`,
    flags: { [SYSTEM_ID]: { kind: "mastery", actorUuid: actor.uuid, tec: key, ...flags } }
  });
}
/** A whispered card for the owners of an actor (a reaction offered when a foe walks, fails, casts…). */
function offer(actor, key, text, buttons, flags = {}) {
  const ids = game.users.filter(u => u.isGM || actor.testUserPermission(u, "OWNER")).map(u => u.id);
  return ChatMessage.create({
    content: `<div class="gm-card gm-card--auto gm-card--mastery"><header><div><small>${L("GM.Mastery.reaction")}</small><h3>${escape(key ? nameOf(actor, key) : actor.name)}</h3></div></header><p>${text}</p><div class="gm-card__buttons">${buttons}</div></div>`,
    whisper: ids, flags: { [SYSTEM_ID]: { kind: "mastery", actorUuid: actor.uuid, tec: key, ...flags } }
  });
}
/** A button of a technique on a card: op = the handler, actor = who uses it, data = extra attributes. */
function btn(op, label, actor, data = {}, icon = "fa-star") {
  const attrs = Object.entries(data).map(([k, v]) => `data-${k}="${escape(v)}"`).join(" ");
  const bid = `${op}-${actor?.id ?? ""}-${data.target ?? data.key ?? ""}`;
  return `<button type="button" data-gm-action="mastery" data-op="${op}" data-actor="${actor?.uuid ?? ""}" data-bid="${escape(bid)}" ${attrs}><i class="fa-solid ${icon}"></i> ${escape(label)}</button>`;
}

/* -------------------------------------------- */
/*  The movement tracker                        */
/* -------------------------------------------- */

/** How each token walked this turn: tokenId → { key, n, dir, straight, forced }. Kept on every client. */
const WALK = new Map();
const walkOf = tok => {
  const w = tok ? WALK.get(tok.id) : null;
  return (w && (w.key === turnKey())) ? w : { n: 0, straight: true, dir: null };
};
function trackMove(doc, movement, operation) {
  const o = movement?.origin ?? {};
  const d = movement?.destination ?? {};
  const from = { x: o.x ?? doc.x, y: o.y ?? doc.y };
  const to = { x: d.x ?? doc.x, y: d.y ?? doc.y };
  const n = squares(doc, doc, from, to);
  if (!n) return;
  const dir = { dx: Math.sign(Math.round((to.x - from.x) / size())), dy: Math.sign(Math.round((to.y - from.y) / size())) };
  const line = (dir.dx === 0) || (dir.dy === 0);
  const w = walkOf(doc);
  // Difficult terrain: +1 per square walked in (Passo Seguro forgives the first one of the turn)
  let rough = 0;
  let safe = w.safe ?? false;
  if (!operation?.gmForced) {
    const cell = p => ({ c: Math.round(p.x / size()), r: Math.round(p.y / size()) });
    for (const p of pathCells(cell(from), cell(to)).slice(1)) {
      const terrain = difficultAt({ x: (p.c + 0.5) * size(), y: (p.r + 0.5) * size() }, doc.parent);
      if (!terrain || ignoresTerrain(doc.actor, terrain)) continue;
      if (!safe && knows(doc.actor, "movimentacao.passo-seguro")) { safe = true; continue; }
      rough++;
    }
  }
  // Escalador Experiente: a climb costs half
  const climb = (movement?.method === "climb") || (doc.movementAction === "climb");
  const paid = (climb && knows(doc.actor, "movimentacao.pioneiro")) ? Math.ceil(n / 2) : n;
  const same = !w.dir || ((w.dir.dx === dir.dx) && (w.dir.dy === dir.dy));
  WALK.set(doc.id, { key: turnKey(), n: w.n + n, cost: (w.cost ?? 0) + paid + rough, safe, dir, straight: (w.n ? w.straight && same : true) && line, forced: !!operation?.gmForced, from });
}

/* -------------------------------------------- */
/*  The list                                    */
/* -------------------------------------------- */

/**
 * What a click does, per key. Techniques that change the next attack pay and arm; the others act at once.
 * `test`: the narrative ones roll this attribute; `info`: a card only.
 */
const def = (key, o = {}) => { MASTERY[key] = { ...o }; };

/** A technique that pays its cost and waits for the next attack (with a choice, optionally). */
const armer = (key, choices = null, { needCat = null, spends = false } = {}) => async actor => {
  if (armed(actor, key)) return ui.notifications.info(T("alreadyArmed", { name: nameOf(actor, key) }));
  let value = true;
  if (choices) {
    value = await choose(nameOf(actor, key), choices.map(c => ({ value: c, label: T(`choice.${c}`) })));
    if (!value) return null;
  }
  if (needCat && !weaponsOf(actor, needCat).length) return ui.notifications.warn(T("noWeapon", { cat: CONFIG.GM.DISCIPLINE_NAMES[needCat] }));
  if (spends && !(await spendTurnAction(actor, value, nameOf(actor, key)))) return null;
  if (!(await pay(actor, key))) return null;
  await arm(actor, key, value);
  ui.notifications.info(T("armed", { name: nameOf(actor, key) }));
  return card(actor, key, [T(`armedText.${key.split(".")[1]}`, { choice: (value === true) ? "" : T(`choice.${value}`) })]);
};

/* ---------- Lâminas ---------- */
def("laminas.sicario");
def("laminas.wugenji", { info: true });
def("laminas.vingador");
def("laminas.corte-duplo");
def("laminas.fulgor-perfurante", { use: armer("laminas.fulgor-perfurante", null, { needCat: "laminas" }) });
def("laminas.passo-do-duelista");
def("laminas.contencao");
def("laminas.riposte");
def("laminas.acupuntura", { use: armer("laminas.acupuntura", ["braco", "perna", "tronco"]) });
def("laminas.lamina-precisa");
def("laminas.lamina-guardia");
def("laminas.saque-rapido");

/* ---------- Hastes ---------- */
def("hastes.cacador", { use: interdict });
def("hastes.dragooneiro");
def("hastes.bastione");
def("hastes.linha-intransponivel");
def("hastes.passo-obliquo", { use: armer("hastes.passo-obliquo", null, { needCat: "hastes" }) });
def("hastes.volante");
def("hastes.carga", { use: armer("hastes.carga", null, { needCat: "hastes" }) });
def("hastes.intercepcao");
def("hastes.fluxo-hidrico", { use: armer("hastes.fluxo-hidrico", ["liquido", "solido", "gasoso"], { needCat: "hastes" }) });
def("hastes.ponta-ameacadora");
def("hastes.guarda-de-hastes");
def("hastes.perfurar");

/* ---------- Impacto ---------- */
def("impacto.devastador");
def("impacto.contramestre");
def("impacto.asceta", { use: mysticVigor });
def("impacto.interrupcao-brutal");
def("impacto.peso-implacavel");
def("impacto.peao-esmagador", { use: actor => spin(actor, "impacto.peao-esmagador", "impacto", true) });
def("impacto.demolidor");
def("impacto.forcar-a-barra");
def("impacto.golpe-carregado", { use: armer("impacto.golpe-carregado", ["rapida", "padrao"], { spends: true }) });
def("impacto.base-firme");
def("impacto.abalo-sismico");
def("impacto.recuperar-postura");

/* ---------- Vetorial ---------- */
def("vetorial.atirador-de-elite", { use: eliteShooter });
def("vetorial.franco-atirador", { use: sniper });
def("vetorial.aventureiro");
def("vetorial.tiro-broca", { use: drillShot });
def("vetorial.salto-mortal");
def("vetorial.marca-do-atirador");
def("vetorial.tiro-de-aviso");
def("vetorial.disparo-calculado", { use: calculatedShot });
def("vetorial.ricochete");
def("vetorial.mira-firme");
def("vetorial.recuo-estrategico");
def("vetorial.olho-de-aguia");

/* ---------- Performáticas ---------- */
for (const k of ["bardabim", "salahmaleko", "momaro"]) def(`performatica.${k}`, { info: true });
def("performatica.melodia-cativante", { use: actor => song(actor, "performatica.melodia-cativante") });
def("performatica.ruptura-timpanica", { use: actor => song(actor, "performatica.ruptura-timpanica") });
def("performatica.ouvido-treinado");
def("performatica.estouro-harmonico", { use: actor => song(actor, "performatica.estouro-harmonico") });
def("performatica.musica-de-fundo", { test: "precisao" });
def("performatica.codigo-harmonico", { test: "precisao" });
def("performatica.ritmo-do-trabalho", { use: actor => narrative(actor, "performatica.ritmo-do-trabalho", null, [T("work")]) });
def("performatica.cartografia-acustica", { test: "percepcao" });
def("performatica.acalanto", { use: actor => song(actor, "performatica.acalanto") });

/* ---------- Escudos ---------- */
def("escudos.centuriao", { use: shieldWall });
def("escudos.heroi", { use: pickPrincess });
def("escudos.templario", { use: suppression });
def("escudos.muralha-viva", { use: livingWall });
def("escudos.investida-blindada", { use: armoredCharge });
def("escudos.defesa-elefante");
def("escudos.aparar");
def("escudos.cobertura");
def("escudos.pancada-circular", { use: actor => spin(actor, "escudos.pancada-circular", "escudos", false) });
def("escudos.enroque", { use: castling });
def("escudos.gambito", { use: gambit });
def("escudos.apartar", { use: partAlly });

/* ---------- Magias ---------- */
def("criacao.hidromante");
def("energia.geral-e-d-c", { info: true });

/* ---------- Busca (rolled by module/alchemy.mjs: one search roll with every technique of Busca) ---------- */
for (const k of ["pioneiro", "peregrino"]) def(`busca.${k}`, { info: true });
for (const k of ["erveiro", "material-raro", "garimpeiro", "coletor", "busca-minuciosa"]) def(`busca.${k}`, { use: actor => ALCHEMY_USES.search(actor) });
def("busca.nada-se-esconde", { test: "percepcao", note: "hidden" });
def("busca.apontar-fraqueza", { use: pointWeakness });
def("busca.instinto-de-perigo", { test: "percepcao" });
def("busca.rastreador", { test: "percepcao" });

/* ---------- Subterfúgio ---------- */
def("subterfugio.gatuno", { info: true });
def("subterfugio.esgueirar", { info: true });
def("subterfugio.imitacao", { test: "disciplina" });
def("subterfugio.emboscada", { use: ambush });
def("subterfugio.disfarce", { test: "disciplina" });
def("subterfugio.arrombamento", { test: "precisao" });
def("subterfugio.falsificacao", { test: "precisao" });
def("subterfugio.furtividade", { use: actor => silentStep(actor, "subterfugio.furtividade", 3) });
def("subterfugio.prestigitacao", { use: sleight });
def("subterfugio.punga", { use: actor => lightHands(actor, "subterfugio.punga") });
def("subterfugio.passagem-estreita", { info: true });
def("subterfugio.troca-de-identidade", { test: "disciplina" });
def("subterfugio.das-sombras");
def("subterfugio.sem-testemunhas", { use: actor => narrative(actor, "subterfugio.sem-testemunhas", null, [], true) });
def("subterfugio.desaparecer-na-multidao", { info: true });
def("subterfugio.entrada-clandestina", { test: "agilidade" });
def("subterfugio.passo-silencioso", { use: silentStep });
def("subterfugio.desengajar", { use: disengage });
def("subterfugio.maos-leves", { use: lightHands });

/* ---------- Conhecimento ---------- */
def("conhecimento.erudito", { use: scholar });
def("conhecimento.mecanicista", { use: mechanist });
def("conhecimento.escriba", { use: scribe });
for (const k of ["automato-de-combate", "sentinela-mecanica", "engenho-de-guerra", "pena-viva", "grimorio-desperto"]) def(`conhecimento.${k}`, { info: true });
for (const k of ["geografia", "comercio", "historia", "criaturas", "arcanologia", "heraldica", "religiao"]) def(`conhecimento.${k}`, { test: "sabedoria" });
def("conhecimento.medicina", { use: medicine });
for (const k of ["mecanico", "frase-em-diferentes-linguas", "hermes", "ladon", "pan", "metis", "quiron", "inari"]) def(`conhecimento.${k}`, { info: true });
for (const k of ["mente-preparada", "analise-rapida", "cruciverbista", "decifrar", "solucao-improvisada", "cultura-geral", "mecanica"]) def(`conhecimento.${k}`, { test: "sabedoria" });
def("conhecimento.memoria-precisa", { test: "sabedoria", note: "memory" });
def("conhecimento.bestiario", { use: bestiary });

/* ---------- Alquimia (module/alchemy.mjs) ---------- */
for (const k of ["perfurmista", "venenario"]) def(`alquimia.${k}`, { info: true });
for (const k of ["granadeiro", "perfume", "bomba", "toxicos", "suspensao-volatil", "transmutar", "preparar-kombuchas", "neutralizacao", "arremessar-kombuchas", "revestimento-alquimico"]) {
  def(`alquimia.${k}`, { use: (actor, item) => ALCHEMY_USES[k]?.(actor, item) });
}

/* ---------- Influência ---------- */
def("influencia.convencer-o-impossivel", { test: "social" });
def("influencia.nao-caio-nessa", { use: armer("influencia.nao-caio-nessa") });
def("influencia.palavra-na-ferida", { use: actor => woundWord(actor) });
def("influencia.apelo-irresistivel", { use: actor => narrative(actor, "influencia.apelo-irresistivel", "social", [], true, 5) });
def("influencia.isca-social", { test: "social" });
def("influencia.flerte", { test: "social", note: "flirt" });
def("influencia.a-palavra-certa-no-momento-certo", { use: rightWord });
def("influencia.boa-impressao", { test: "social" });
def("influencia.ler-pessoa", { test: "percepcao" });

/* ---------- Movimentação ---------- */
def("movimentacao.peregrino", { use: mountKind });
def("movimentacao.pioneiro", { info: true });
def("movimentacao.nictante", { use: shadowWalk });
def("movimentacao.impulso");
def("movimentacao.nadador", { info: true });
def("movimentacao.ler-o-vento");
def("movimentacao.predacao", { use: actor => stepTechnique(actor, "movimentacao.predacao", 2) });
def("movimentacao.rolamento");
def("movimentacao.esgueirar", { use: actor => stepTechnique(actor, "movimentacao.esgueirar", 1) });
def("movimentacao.trabalho-de-pernas");
def("movimentacao.movimento-impossivel", { info: true });
def("movimentacao.giro-de-corpo");
def("movimentacao.passo-de-combate");
def("movimentacao.passo-evasivo");
def("movimentacao.passo-fantasma", { use: phantomStep });
def("movimentacao.acrobacia", { use: acrobatics });
def("movimentacao.arrancada", { info: true });
def("movimentacao.passo-seguro", { info: true });

/* ---------- Animais ---------- */
def("animais.chevalier", { use: steedSurge });
def("animais.alfa", { use: markPrey });
def("animais.cetrario", { use: actor => pickPartner(actor, "ave") });
for (const k of ["prospector", "forrageador", "rastreador", "provedor", "guarda", "mensageiro", "montaria", "carga"]) def(`animais.${k}`, { info: true });
def("animais.instinto-protetor", { use: actor => pickPartner(actor, "parceiro") });
def("animais.coordenacao-animal-c", { use: coordinateBeast });
def("animais.treinamento-especializado", { use: specialTraining });
def("animais.coordenacao-animal-d", { use: coordinateD });
def("animais.ataque-de-rapina", { use: raptorStrike });
def("animais.investida-montada", { use: armer("animais.investida-montada") });
def("animais.companheiro-de-jornada", { use: actor => pickPartner(actor, "parceiro") });
def("animais.montaria-confiavel", { info: true });
def("animais.falcoaria", { use: actor => pickPartner(actor, "ave") });

/* ---------- Invocações ---------- */
for (const k of ["sobre-invocacoes", "mesalfo", "familiares", "cimelio", "mimicos"]) def(`invocacoes.${k}`, { info: true });

/* ---------- Fé ---------- */
def("fe.paladino", { use: devotion });
def("fe.oraculo", { use: prophecy });
def("fe.druida", { use: wildShape });
def("fe.santuario", { use: sanctuary });
def("fe.herois-nunca-morrem");
def("fe.expurgar", { use: actor => purge(actor, firstTarget()) });
def("fe.benesse", { use: boon });
def("fe.rito", { use: rite });
def("fe.mao-estendida", { test: "social" });
def("fe.pequena-prece");
def("fe.coracao-firme");
def("fe.cura-clerical", { use: clericalCure });

/* ---------- Autoridade ---------- */
def("autoridade.ataquem-juntos", { use: attackTogether });
def("autoridade.ninguem-fica-para-tras");
def("autoridade.comando-coordenado", { use: coordinatedCommand });
def("autoridade.avancar", { use: advance });
def("autoridade.distracao");
def("autoridade.retirada-organizada", { use: orderlyRetreat });
def("autoridade.ordem-direta", { use: directOrder });
def("autoridade.formacao-defensiva");
def("autoridade.formacao-de-ataque");

/* -------------------------------------------- */
/*  Using a technique                           */
/* -------------------------------------------- */

/** Can a click do something with this technique? */
export const usable = item => {
  // The Mana techniques (Mana Blade, Reach, Crush, Shot) are cast like a spell
  if (item?.getFlag?.(SYSTEM_ID, "magia")) return true;
  const m = MASTERY[keyOf(item)];
  // The abilities of the sheets (habilidades.mjs)
  return m ? !!(m.use || m.test) : !!CONFIG.GM?.habUsable?.(item);
};

/** A click on a technique: its own use, or the narrative card with its test, or just the card. */
export async function useTechnique(item) {
  const actor = item.actor;
  const key = keyOf(item);
  const m = MASTERY[key];
  if (actor && !m && CONFIG.GM?.useHab) return CONFIG.GM.useHab(item);
  if (!actor || !m) return item.toChat();
  // The action its text names is spent (given back when the technique was called off)
  const acao = !key.startsWith("alquimia.") && textAction(item.system.descricao);
  const before = actor.getFlag(SYSTEM_ID, "acoes") ?? null;
  if (acao && !(await beginAction(actor, "technique", { item }))) return null;
  const done = m.use ? await m.use(actor, item) : (m.test ? await narrative(actor, key, m.test, m.note ? [T(`note.${m.note}`)] : []) : await item.toChat());
  if (acao && (done?.documentName !== "ChatMessage")) {
    await write(actor, before ? { [`flags.${SYSTEM_ID}.acoes`]: before } : { [`flags.${SYSTEM_ID}.-=acoes`]: null });
  }
  return done;
}

/** The social tests (Influência, Fé): the attribute the user picks (Sabedoria by default, remembered). */
async function socialAttr(actor) {
  const last = actor.getFlag(SYSTEM_ID, "socialAttr") ?? "sabedoria";
  const keys = ["sabedoria", "disciplina", "potencia", "percepcao"];
  const v = await pickFrom(T("socialTitle"), T("socialLabel"), [last, ...keys.filter(k => k !== last)].map(k => ({ value: k, label: L(`GM.Attr.${k}`) })));
  if (!v) return null;
  if (v !== last) await write(actor, { [`flags.${SYSTEM_ID}.socialAttr`]: v });
  return v;
}

/** A narrative technique: its text on a card and the test it asks for (with a bonus, after paying). */
async function narrative(actor, key, attr, notes = [], paid = false, bonus = 0) {
  if (paid && !(await pay(actor, key))) return null;
  const item = techOf(actor, key);
  if (attr === "social") attr = await socialAttr(actor);
  if (!attr) return item ? item.toChat() : null;
  return rollTest(actor, attr, L(`GM.Attr.${attr}`), {
    bonus, technique: key, subtitle: nameOf(actor, key), notes: [...(bonus ? [T("bonusNote", { n: bonus })] : []), ...notes],
    extra: item?.system.descricao ? `<p class="gm-mastery-text">${escape(item.system.descricao).replace(/\n/g, "<br>")}</p>` : ""
  });
}

/* -------------------------------------------- */
/*  The click techniques                        */
/* -------------------------------------------- */

/** Caçador · Interditar: once per round, a foe moving is contested (Precisão × Corpo); failing, it stops. */
async function interdict(actor) {
  const key = "hastes.cacador";
  const tok = firstTarget();
  if (!tok) return ui.notifications.warn(L("GM.Ability.needTarget"));
  if (used(actor, `${key}.interditar`, "round")) return ui.notifications.warn(T("oncePerRound", { name: T("interdict") }));
  if (!(await payPEV(actor, 2))) return null;
  await markUsed(actor, `${key}.interditar`, "round");
  const r = await contest(actor, tok, T("interdict"), "stop");
  if (r.failed) await stopMove(actor, tokActor(tok), tok);
  return card(actor, key, [T(r.failed ? "stopped" : "notStopped", { name: who(tokActor(tok)) })]);
}

/** Asceta · Vigor Místico: 1 Mana → 1 PEV and 1 Bravura or 1 Fortificar. */
async function mysticVigor(actor) {
  const key = "impacto.asceta";
  if ((actor.system.mana.value ?? 0) < 1) return ui.notifications.warn(F("GM.Magic.noMana", { n: actor.system.mana.value }));
  const pick = await choose(T("mysticVigor"), [{ value: "bravura", label: EFFECTS.bravura.name }, { value: "fortificar", label: EFFECTS.fortificar.name }]);
  if (!pick || !(await spendTurnAction(actor, "rapida", T("mysticVigor")))) return null;
  await write(actor, { "system.mana.value": actor.system.mana.value - 1 });
  await applyHealing(actor, 1, { source: "ability" });
  await applyEffect(actor, pick, 1, { source: actor, quiet: true });
  return card(actor, key, [T("vigorDone", { name: who(actor), effect: EFFECTS[pick].name })]);
}

/** Peão Esmagador (one roll per foe) / Pancada Circular (one roll for every adjacent foe). */
async function spin(actor, key, cat, separate) {
  const tok = myTok(actor);
  if (!tok) return ui.notifications.warn(T("noToken"));
  const weapon = await pickWeapon(actor, cat);
  if (!weapon) return null;
  const foes = sceneTokens().filter(t => hostile(tok, t) && adjacent(tok, t));
  if (!foes.length) return ui.notifications.warn(T("noAdjacentFoe"));
  if (!(await pay(actor, key))) return null;
  if (!separate) return rollAttack(weapon, { targets: foes, technique: key, label: nameOf(actor, key) });
  for (const [i, f] of foes.entries()) await rollAttack(weapon, { targets: [f], technique: key, label: nameOf(actor, key), free: i > 0 });
  return null;
}

/** Atirador de Elite: Foco Absoluto (not moved this turn: the next bow shot hits) or Flechas Gêmeas (−3 initiative). */
async function eliteShooter(actor) {
  const key = "vetorial.atirador-de-elite";
  const pick = await choose(nameOf(actor, key), [{ value: "foco", label: T("focus") }, { value: "gemeas", label: T("twinArrows") }]);
  if (pick === "foco") {
    const tok = myTok(actor);
    if (walkOf(tok).n) return ui.notifications.warn(T("movedThisTurn"));
    if (!(await spendTurnAction(actor, "rapida", T("focus")))) return null;
    await setState(actor, `${key}.foco`, { armed: { x: tok?.x, y: tok?.y } });
    return card(actor, key, [T("focusOn", { name: who(actor) })]);
  }
  if (pick === "gemeas") {
    const c = game.combat?.combatants.find(x => (x.actor === actor) && !x.getFlag(SYSTEM_ID, "impeto"));
    if (!c || (c.initiative === null)) return ui.notifications.warn(L("GM.Maneuver.noCombat"));
    await c.update({ initiative: c.initiative - 3 });
    await setState(actor, `${key}.gemeas`, { armed: roundKey() });
    return card(actor, key, [T("twinOn", { name: who(actor) })]);
  }
  return null;
}

/** Franco-Atirador: Postura do Atirador (on/off) or a Granada thrown to a cell (3 PEVs), or a grenade set off. */
async function sniper(actor) {
  const key = "vetorial.franco-atirador";
  const stance = !!stateOf(actor, `${key}.postura`)?.armed;
  const mine = zones().filter(z => (z.kind === "granada") && (z.owner === actor.uuid));
  const options = [{ value: "postura", label: stance ? T("stanceOff") : T("stanceOn") }, { value: "granada", label: T("grenade") }];
  if (mine.length) options.push({ value: "detonar", label: T("detonate") });
  const pick = await choose(nameOf(actor, key), options);
  if (pick === "postura") {
    if (!stance && !(await spendTurnAction(actor, "movimento", T("stanceOn")))) return null;
    if (stance) await clearState(actor, `${key}.postura`);
    else await setState(actor, `${key}.postura`, { armed: true });
    return card(actor, key, [T(stance ? "stanceEnds" : "stanceStarts", { name: who(actor) })]);
  }
  if (pick === "granada") {
    const tok = myTok(actor);
    if (!tok) return ui.notifications.warn(T("noToken"));
    const cell = await pickCellNear(tok, Math.max(3, reachOf(weaponsOf(actor, "vetorial")[0])), T("pickGrenade"), { free: false });
    if (!cell || !(await payPEV(actor, 3))) return null;
    await createZone(null, { kind: "granada", label: T("grenade"), rect: boxAt(cell, 5), until: null, owner: actor.uuid, disposition: tok.disposition, data: { formula: "4d8" } });
    return card(actor, key, [T("grenadeSet", { name: who(actor) })]);
  }
  if (pick === "detonar") {
    for (const z of mine) await explodeGrenade(z);
  }
  return null;
}

/** A grenade goes off: 4d8 to everyone in its area (the 2 squares around it), then it is gone. */
async function explodeGrenade(zone) {
  await deleteZone(zone.id);
  const owner = zone.owner ? fromUuidSync(zone.owner) : null;
  const roll = await new Roll(zone.data?.formula ?? "4d8").evaluate();
  await roll.toMessage({ speaker: owner ? ChatMessage.getSpeaker({ actor: owner }) : undefined, flavor: `<span class="gm-flavor">${T("grenadeBoom")}</span>` });
  const lines = [];
  for (const t of sceneTokens().filter(x => covers(x, zoneCells(zone)))) {
    const r = await applyDamage(tokActor(t), roll.total, { source: "ability", type: "fisico", attacker: owner, token: t, area: true, quiet: true });
    lines.push(T("tookDamage", { name: who(tokActor(t)), n: r.damage ?? "?" }));
  }
  await report(lines, T("grenade"));
}

/** Tiro Broca: a line of 4 squares toward the target; each foe hit lets the shot go on (−1 per foe hit). */
async function drillShot(actor) {
  const key = "vetorial.tiro-broca";
  const tok = myTok(actor);
  const aim = firstTarget();
  if (!tok || !aim) return ui.notifications.warn(L("GM.Ability.needTarget"));
  const weapon = await pickWeapon(actor, "vetorial");
  if (!weapon || !(await pay(actor, key))) return null;
  const dir = dirTo(tok, aim);
  const cells = lineCells(cellOf(tok), dir, 4);
  const inLine = [];
  for (const c of cells) for (const t of sceneTokens()) if (covers(t, [c]) && hostile(tok, t) && !inLine.includes(t)) inLine.push(t);
  if (!inLine.length) inLine.push(aim);
  let hits = 0;
  for (const [i, t] of inLine.entries()) {
    const msg = await rollAttack(weapon, { targets: [t], hitMod: -hits, technique: key, label: nameOf(actor, key), free: i > 0 });
    if (!msg?.getFlag(SYSTEM_ID, "hitUuids")?.length) break;
    hits++;
  }
  return null;
}

/** Disparo Calculado: the actions spent aiming; while it does not move or get hurt, the next shot is stronger. */
async function calculatedShot(actor) {
  const key = "vetorial.disparo-calculado";
  const quick = await askNumber(nameOf(actor, key), T("calcQuick"), { min: 0, max: 3, value: 1 });
  if (quick === null) return null;
  const main = await askNumber(nameOf(actor, key), T("calcMain"), { min: 0, max: 2, value: 0 });
  if (main === null || (!quick && !main)) return null;
  for (const k of [quick > 0 && "rapida", quick > 1 && "movimento", main > 0 && "padrao"].filter(Boolean)) if (!(await spendTurnAction(actor, k, nameOf(actor, key)))) return null;
  if (!(await pay(actor, key))) return null;
  const dmg = (2 * quick) + (3 * main);
  const pen = quick + (2 * main);
  await arm(actor, key, { dmg, pen });
  return card(actor, key, [T("calcOn", { name: who(actor), dmg, pen })]);
}

/** The songs of the Performáticas: Mente of the target against 10 + Precisão. */
async function song(actor, key) {
  const tok = myTok(actor);
  const dc = dcOf(actor);
  const ctx = { source: actor, sourceToken: tok, via: "performatica" };
  if (key === "performatica.estouro-harmonico") {
    const aim = firstTarget();
    if (!tok || !aim) return ui.notifications.warn(L("GM.Ability.needTarget"));
    const cells = coneCells(cellOf(tok), dirTo(tok, aim), [1, 3, 5]);
    const lines = [];
    for (const t of sceneTokens().filter(x => covers(x, cells) && hostile(tok, x))) {
      const ok = await applyEffect(tokActor(t), "quebrado", 2, { ...ctx, token: t, resist: "mente", dc, performatica: true });
      lines.push(T(ok ? "fxLanded" : "fxResisted", { name: who(tokActor(t)), effect: `${EFFECTS.quebrado.name} ×2` }));
    }
    return card(actor, key, lines.length ? lines : [T("nobodyInArea")]);
  }
  const aim = firstTarget();
  if (!aim) return ui.notifications.warn(L("GM.Ability.needTarget"));
  const target = tokActor(aim);
  const r = await resist(target, "mente", dc, "performatica", { ...ctx, performatica: true });
  if (r.passed) return card(actor, key, [T("songResisted", { name: who(target) })]);
  if (key === "performatica.ruptura-timpanica") {
    const roll = await new Roll(`2d8 + ${attributeValue(actor, "precisao") * 2}`).evaluate();
    await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `<span class="gm-flavor">${escape(nameOf(actor, key))}</span>` });
    const d = await applyDamage(target, roll.total, { source: "ability", type: "magico", attacker: actor, token: aim, performatica: true, quiet: true });
    return card(actor, key, [T("tookDamage", { name: who(target), n: d.damage ?? "?" })]);
  }
  if (key === "performatica.melodia-cativante") {
    await setStacks(target, "desavisado", 1);
    await write(target, { [`flags.${SYSTEM_ID}.tecDistraido`]: round() });
    return card(actor, key, [T("charmed", { name: who(target) })]);
  }
  // Acalanto: a beast or a creature open to it calms down until it is threatened
  await setStacks(target, "pacificado", 1);
  return card(actor, key, [T("lulled", { name: who(target) })]);
}

/** Centurião · Muralha de Escudos: up to 3 shadow centurions (1 PEV each) on free cells within 3 squares. */
async function shieldWall(actor) {
  const key = "escudos.centuriao";
  const tok = myTok(actor);
  if (!tok) return ui.notifications.warn(T("noToken"));
  const n = await askNumber(T("shieldWall"), T("shieldWallHow"), { min: 1, max: 3, value: 3 });
  if (!n || !(await spendTurnAction(actor, "padrao", T("shieldWall"))) || !(await payPEV(actor, n))) return null;
  const fake = { caster: actor, name: T("shieldWall"), token: tok };
  for (let i = 0; i < n; i++) {
    const cell = await pickCellNear(tok, 3, T("pickShadow", { i: i + 1, n }));
    if (!cell) break;
    await summon(fake, {
      name: T("shadowName"), img: "icons/equipment/shield/heater-steel-boss-red.webp", cell, energia: 1, object: true, kind: "sombraCenturiao",
      until: round() ? round() + 3 : null, alpha: 0.6, tint: "#8fb4ff", disposition: tok.disposition
    });
  }
  return card(actor, key, [T("shieldWallDone", { name: who(actor), n })]);
}

/** Herói · Resgate Triunfal: the "Princesa" is the target (one per combat). */
async function pickPrincess(actor) {
  const key = "escudos.heroi";
  const tok = firstTarget();
  if (!tok || (tokActor(tok) === actor)) return ui.notifications.warn(T("pickPrincessHint"));
  await setState(actor, `${key}.princesa`, { armed: tokActor(tok).uuid });
  return card(actor, key, [T("princessSet", { name: who(actor), other: who(tokActor(tok)) })]);
}

/** Templário · Campo de Supressão: the aura on or off (foes within 3: +2 on their Disciplina tests' difficulty). */
async function suppression(actor) {
  const key = "escudos.templario";
  const on = !!stateOf(actor, `${key}.campo`)?.armed;
  if (!on && !(await spendTurnAction(actor, "rapida", nameOf(actor, key)))) return null;
  if (on) await clearState(actor, `${key}.campo`);
  else await setState(actor, `${key}.campo`, { armed: true });
  return card(actor, key, [T(on ? "fieldOff" : "fieldOn", { name: who(actor) })]);
}

/** Muralha Viva: until the next turn, +2 Defesa for the user and the adjacent allies; the user gets 1 Geladura. */
async function livingWall(actor) {
  const key = "escudos.muralha-viva";
  const tok = myTok(actor);
  if (!(await pay(actor, key))) return null;
  const list = [actor, ...(tok ? sceneTokens().filter(t => friendly(tok, t) && adjacent(tok, t)).map(tokActor) : [])];
  for (const a of new Set(list)) await write(a, { [`flags.${SYSTEM_ID}.tecMuralha`]: round() + 1 });
  await applyEffect(actor, "geladura", 1, { source: actor, quiet: true });
  return card(actor, key, [T("livingWall", { names: [...new Set(list)].map(who).join(", ") })]);
}

/** Investida Blindada: up to 3 squares in a straight line, then a Golpe de Escudo on an adjacent foe. */
async function armoredCharge(actor) {
  const key = "escudos.investida-blindada";
  const tok = myTok(actor);
  const shield = await pickWeapon(actor, "escudos");
  if (!tok || !shield) return null;
  const cell = await pickCellNear(tok, 3, T("pickCharge"));
  if (!cell) return null;
  const at = cellOf(tok);
  if ((cell.c !== at.c) && (cell.r !== at.r)) return ui.notifications.warn(T("straightLine"));
  if (!(await pay(actor, key))) return null;
  await moveTo(tok, cell);
  await new Promise(r => setTimeout(r, 300));
  const foe = firstTarget() && adjacent(tok, firstTarget()) && hostile(tok, firstTarget()) ? firstTarget() : sceneTokens().find(t => hostile(tok, t) && adjacent(tok, t));
  if (!foe) return card(actor, key, [T("chargeNoFoe", { name: who(actor) })]);
  return rollAttack(shield, { targets: [foe], technique: key, label: nameOf(actor, key) });
}

/** Enroque: swap places with an adjacent token; an ally gets 2 Fortificar, a foe 2 Frágil. */
async function castling(actor) {
  const key = "escudos.enroque";
  const tok = myTok(actor);
  const other = firstTarget();
  if (!tok || !other || !adjacent(tok, other)) return ui.notifications.warn(T("needAdjacentTarget"));
  const a = cellOf(tok);
  const b = cellOf(other);
  await moveTo(tok, b);
  await moveTo(other, a);
  const ally = friendly(tok, other);
  await applyEffect(tokActor(other), ally ? "fortificar" : "fragil", 2, { source: actor, token: other, quiet: true });
  return card(actor, key, [T("castled", { name: who(actor), other: who(tokActor(other)), effect: EFFECTS[ally ? "fortificar" : "fragil"].name })]);
}

/** The front of a token: toward the nearest foe (or the way it faces, down when none). */
function frontOf(tok) {
  const foes = sceneTokens().filter(t => hostile(tok, t)).sort((x, y) => squares(tok, x) - squares(tok, y));
  return foes[0] ? dirTo(tok, foes[0]) : { dx: 0, dy: 1 };
}

/** Gâmbito: an adjacent ally goes to the front (2 Bravura) or to the back (1 Guarda) of the user. */
async function gambit(actor) {
  const key = "escudos.gambito";
  const tok = myTok(actor);
  const ally = firstTarget();
  if (!tok || !ally || !friendly(tok, ally) || !adjacent(tok, ally)) return ui.notifications.warn(T("needAdjacentAlly"));
  const where = await choose(nameOf(actor, key), [{ value: "frente", label: T("toFront") }, { value: "tras", label: T("toBack") }]);
  if (!where) return null;
  const f = frontOf(tok);
  const at = cellOf(tok);
  const sign = (where === "frente") ? 1 : -1;
  const cell = { c: at.c + (f.dx * sign), r: at.r + (f.dy * sign) };
  if (!cellFree(cell) && !covers(ally, [cell])) return ui.notifications.warn(T("cellTaken"));
  await moveTo(ally, cell);
  if (where === "frente") await applyEffect(tokActor(ally), "bravura", 2, { source: actor, quiet: true });
  else await grantTemp(tokActor(ally), "guarda", 1, actor);
  return card(actor, key, [T(where === "frente" ? "gambitFront" : "gambitBack", { name: who(tokActor(ally)) })]);
}

/** Apartar on an ally: no damage, it goes up to 2 squares forward (away from the user). */
async function partAlly(actor) {
  const key = "escudos.apartar";
  const tok = myTok(actor);
  const ally = firstTarget();
  if (!tok || !ally || !friendly(tok, ally) || !adjacent(tok, ally)) return ui.notifications.warn(T("partHint"));
  const moved = await push(ally, tok.object.center, 2);
  return card(actor, key, [T("parted", { name: who(tokActor(ally)), n: moved })]);
}

/** Apontar Fraqueza: what the target has (Energia, Defesa, Redução de Dano, effects, kind), whispered to the user. */
async function pointWeakness(actor) {
  const tok = firstTarget();
  if (!tok) return ui.notifications.warn(L("GM.Ability.needTarget"));
  const t = tokActor(tok);
  const fx = Object.entries(effectStacks(t)).filter(([id]) => EFFECTS[id]).map(([id, n]) => `${EFFECTS[id].name}${n > 1 ? ` ×${n}` : ""}`).join(", ") || "—";
  const weak = [has(t, "molhado") && T("weakWet"), has(t, "veneno") && T("weakPoison"), has(t, "congelado") && T("weakFrozen"), (t.system.reducao < 0) && T("weakFragile"), (t.system.barreira.value <= 0) && T("weakNoBarrier")].filter(Boolean);
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }), whisper: game.users.filter(u => u.isGM || actor.testUserPermission(u, "OWNER")).map(u => u.id),
    content: `<div class="gm-card gm-card--auto gm-card--mastery"><header><div><small>${L("GM.Mastery.label")}</small><h3>${escape(nameOf(actor, "busca.apontar-fraqueza"))}: ${escape(t.name)}</h3></div></header><ul class="gm-auto">
      <li>PEV ${t.system.energia.value}/${t.system.energia.max} · ${L("GM.Pool.barreira")} ${t.system.barreira.value}</li>
      <li>${L("GM.Derived.defesa")} ${t.system.derivados.defesa} · ${L("GM.Derived.corpo")} ${t.system.derivados.corpo} · ${L("GM.Derived.mente")} ${t.system.derivados.mente} · RD ${t.system.reducao}</li>
      <li>${T("effectsNow")}: ${escape(fx)}</li>${t.system.details?.tipo ? `<li>${escape(t.system.details.tipo)}</li>` : ""}
      ${weak.map(w => `<li>${w}</li>`).join("")}</ul></div>`
  });
}

/** Bestiário: a Sabedoria test; the kind, heritage, size and the effects the creature shows, whispered. */
async function bestiary(actor) {
  const tok = firstTarget();
  const msg = await narrative(actor, "conhecimento.bestiario", "sabedoria");
  if (!tok) return msg;
  const t = tokActor(tok);
  const her = t.items.find(i => i.type === "heranca")?.name ?? t.items.find(i => i.type === "linhagem")?.system.heranca ?? "—";
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }), whisper: game.users.filter(u => u.isGM || actor.testUserPermission(u, "OWNER")).map(u => u.id),
    content: `<div class="gm-card gm-card--auto gm-card--mastery"><header><div><small>${L("GM.Mastery.label")}</small><h3>${escape(t.name)}</h3></div></header><ul class="gm-auto">
      <li>${escape(t.system.details?.tipo || "—")} · ${escape(her)} · ${escape(CONFIG.GM.SIZES[t.system.details?.tamanho] ?? "")}</li>
      <li>${T("movement")} ${t.system.deslocamento.value}</li></ul><p>${T("bestiaryHint")}</p></div>`
  });
}

/** Passo Silencioso: a Percepção test; every 5 points give 1 Invisível. */
async function silentStep(actor, key = "subterfugio.passo-silencioso", every = 5) {
  const { total } = await userRoll(actor, "percepcao", nameOf(actor, key));
  const n = Math.floor(total / every);
  if (n) await applyEffect(actor, "invisivel", n, { source: actor, quiet: true });
  return card(actor, key, [T("silent", { name: who(actor), n })]);
}

/** Desengajar: 1 square away from the target (or the nearest foe), no attack of opportunity. */
async function disengage(actor) {
  const key = "subterfugio.desengajar";
  const tok = myTok(actor);
  if (!tok) return ui.notifications.warn(T("noToken"));
  const from = firstTarget() ?? sceneTokens().filter(t => hostile(tok, t)).sort((a, b) => squares(tok, a) - squares(tok, b))[0];
  if (!from) return ui.notifications.warn(T("noFoe"));
  if (!(await pay(actor, key))) return null;
  const moved = await push(tok, from.object.center, 1);
  return card(actor, key, [T("disengaged", { name: who(actor), n: moved })]);
}

/** Mãos Leves: Precisão against the Defesa of the target; success takes one of its objects; failing by more than 3, caught. */
async function lightHands(actor, key = "subterfugio.maos-leves") {
  const tok = firstTarget();
  if (!tok) return ui.notifications.warn(L("GM.Ability.needTarget"));
  const t = tokActor(tok);
  const { total, crit } = await userRoll(actor, "precisao", nameOf(actor, key));
  const defesa = t.system.derivados.defesa;
  const ok = isCritHit(crit) || ((crit !== "fumble") && (total >= defesa));
  if (!ok) return card(actor, key, [T((defesa - total > 3) ? "caught" : "nothingStolen", { name: who(actor), other: who(t) })]);
  const loot = t.items.filter(i => i.type === "objeto");
  if (!loot.length) return card(actor, key, [T("emptyPockets", { other: who(t) })]);
  const item = loot[Math.floor(Math.random() * loot.length)];
  await gmOp("tecSteal", t.uuid, item.id, actor.uuid);
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }), whisper: game.users.filter(u => u.isGM || actor.testUserPermission(u, "OWNER")).map(u => u.id),
    content: `<div class="gm-card gm-card--auto gm-card--mastery"><p>${T("stole", { name: who(actor), item: escape(item.name), other: who(t) })}</p></div>`
  });
}

/** Palavra na Ferida: pick the disposition to stir, pay, roll the social test. */
async function woundWord(actor) {
  const key = "influencia.palavra-na-ferida";
  const opts = ["provocar", "acalmar", "culpa", "ambicao", "duvida", "confianca"];
  const pick = await choose(nameOf(actor, key), opts.map(o => ({ value: o, label: T(`wound.${o}`) })));
  if (!pick) return null;
  return narrative(actor, key, "social", [T("woundNote", { what: T(`wound.${pick}`) })], true);
}

/** A Palavra Certa no Momento Certo: once per scene, +3 on a simple, reasonable request. */
async function rightWord(actor) {
  const key = "influencia.a-palavra-certa-no-momento-certo";
  if (used(actor, key, "session")) return ui.notifications.warn(T("oncePerScene", { name: nameOf(actor, key) }));
  await markUsed(actor, key, "session");
  return narrative(actor, key, "social", [], false, 3);
}

/** Passo Fantasma (at the maintenance, offered too): 1 PEV, 1 square. */
async function phantomStep(actor) {
  const key = "movimentacao.passo-fantasma";
  const tok = myTok(actor);
  if (!tok) return ui.notifications.warn(T("noToken"));
  const cell = await pickCellNear(tok, 1, T("pickStep"));
  if (!cell || !(await pay(actor, key))) return null;
  await write(tok, { x: cell.c * size(), y: cell.r * size() });
  return card(actor, key, [T("stepped", { name: who(actor) })]);
}

/** Acrobacia: 1d6 PEVs for the stunt. */
async function acrobatics(actor) {
  const key = "movimentacao.acrobacia";
  const roll = await new Roll("1d6").evaluate();
  const n = roll.total;
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `<span class="gm-flavor">${escape(nameOf(actor, key))} — PEV</span>` });
  if (!(await payPEV(actor, n))) return null;
  return narrative(actor, key, "agilidade", [T("acroPaid", { n })]);
}

/** A step at the maintenance (Predação, Esgueirar): it costs PEVs and still draws attacks of opportunity. */
async function stepTechnique(actor, key, n) {
  const tok = myTok(actor);
  if (!tok) return ui.notifications.warn(T("noToken"));
  if ((key === "movimentacao.predacao") && sceneTokens().some(t => hostile(tok, t) && adjacent(tok, t))) return ui.notifications.warn(T("foeNear"));
  const cell = await pickCellNear(tok, n, T("pickStepN", { n }));
  if (!cell || !(await pay(actor, key))) return null;
  await write(tok, { x: cell.c * size(), y: cell.r * size() }, { gmFree: true });
  return card(actor, key, [T("stepped", { name: who(actor) })]);
}

/** Emboscada: 3 PEVs, at the start of the combat and at each maintenance, an attack on the last of the initiative. */
async function ambush(actor) {
  const key = "subterfugio.emboscada";
  const combat = game.combat;
  const tok = myTok(actor);
  if (!combat?.started || !tok) return ui.notifications.warn(L("GM.Maneuver.noCombat"));
  const last = combat.turns.filter(c => c.actor && c.token && !c.defeated && hostile(tok, c.token)).at(-1);
  if (!last) return ui.notifications.warn(T("noFoe"));
  const weapon = await pickWeapon(actor);
  if (!weapon || !(await pay(actor, key))) return null;
  return rollAttack(weapon, { targets: [last.token], technique: key, label: nameOf(actor, key), free: true });
}

/** Prestigitação: 1 PEV; the target that fails Mente gets 1 Desorientar. */
async function sleight(actor) {
  const key = "subterfugio.prestigitacao";
  const tok = firstTarget();
  if (!tok) return narrative(actor, key, "precisao");
  if (!(await pay(actor, key))) return null;
  const { total } = await userRoll(actor, "precisao", nameOf(actor, key));
  await applyEffect(tokActor(tok), "desorientar", 1, { source: actor, token: tok, resist: "mente", dc: total });
  return card(actor, key, [T("sleight", { name: who(actor), other: who(tokActor(tok)) })]);
}

/** Medicina: the Sabedoria test; with a medical kit, 1d8 + Precisão healed or a simple negative effect removed. */
async function medicine(actor) {
  const key = "conhecimento.medicina";
  const pick = await choose(nameOf(actor, key), [{ value: "test", label: T("medTest") }, { value: "heal", label: T("medHeal") }, { value: "clean", label: T("medClean") }]);
  if (!pick) return null;
  if (pick === "test") return narrative(actor, key, "sabedoria");
  if (!actor.items.some(i => (i.type === "objeto") && /kit (m[eé]dico|de primeiros socorros)/i.test(i.name))) return ui.notifications.warn(T("noKit"));
  const tok = firstTarget();
  const target = tok ? tokActor(tok) : actor;
  if (pick === "heal") {
    const roll = await new Roll(`1d8 + ${attributeValue(actor, "precisao")}`).evaluate();
    await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `<span class="gm-flavor">${escape(nameOf(actor, key))}</span>` });
    const n = await applyHealing(target, roll.total, { healer: actor, source: "ability" });
    return card(actor, key, [T("medHealed", { name: who(target), n: n ?? roll.total })]);
  }
  const list = target.effects.contents.map(e => [...(e.statuses ?? [])][0]).filter(id => (EFFECTS[id]?.kind === "neg") && !EFFECTS[id].complex);
  if (!list.length) return ui.notifications.info(T("medNone"));
  const id = (list.length === 1) ? list[0] : await pickFrom(nameOf(actor, key), L("GM.Effect.label"), list.map(x => ({ value: x, label: EFFECTS[x].name })));
  if (!id) return null;
  await setStacks(target, id, 0);
  return card(actor, key, [T("medCleaned", { name: who(target), effect: EFFECTS[id].name })]);
}

/** Erudito: the three fields it dominates, and Combate Intelectual (2 PEVs): half the Sabedoria in Defesa or Acerto. */
async function scholar(actor) {
  const key = "conhecimento.erudito";
  const half = Math.floor(attributeValue(actor, "sabedoria") / 2);
  const pick = await choose(nameOf(actor, key), [{ value: "defesa", label: T("scholarDef", { n: half }) }, { value: "acerto", label: T("scholarHit", { n: half }) }, { value: "info", label: L("GM.Class.scholarPick") }]);
  if (!pick) return null;
  if (pick === "info") return CONFIG.GM.scholarFields(actor);
  if (!(await payPEV(actor, 2))) return null;
  await write(actor, { [`flags.${SYSTEM_ID}.tecErudito`]: { what: pick, n: half, round: round() } });
  return card(actor, key, [T("scholarOn", { name: who(actor), what: L(pick === "defesa" ? "GM.Derived.defesa" : "GM.Weapon.acerto"), n: half })]);
}

/** The machines of the Mecanicista (name → what they are). */
const MACHINES = {
  automato: { name: "Autômato de Combate", energia: 10, montaria: true, arma: { name: "Broca", alcance: "1", acerto: "3d6 + Precisão", dano: "2d6 + Sabedoria*2" } },
  sentinela: { name: "Sentinela Mecânica", energia: 10, arma: { name: "Torreta", alcance: "4-5-6-7", acerto: "3d6 + Precisão", dano: "2d6 + Sabedoria" } },
  engenho: { name: "Engenho de Guerra", energia: 20, arma: { name: "Canhão de Cerco", alcance: "5-6-7-8-9-10", acerto: "2d8 + Precisão", dano: "2d10 + Sabedoria" } }
};
/** Mecanicista: Mãos Habilidosas (1 PEV, Precisão × 3 of an object's durability) or one of its machines. */
async function mechanist(actor, item = null, chosen = null) {
  const key = "conhecimento.mecanicista";
  const tok = myTok(actor);
  const pick = chosen ?? await choose(nameOf(actor, key), [{ value: "repair", label: T("mechRepair") }, ...Object.entries(MACHINES).map(([v, m]) => ({ value: v, label: m.name }))]);
  if (!pick) return null;
  if (pick === "repair") {
    const t = firstTarget();
    if (!t || !(kind.object(tokActor(t)) || kind.construct(tokActor(t)))) return ui.notifications.warn(T("mechWhat"));
    if (!(await spendTurnAction(actor, "rapida", T("mechRepair"))) || !(await payPEV(actor, 1))) return null;
    const n = await applyHealing(tokActor(t), 3 * attributeValue(actor, "precisao"), { healer: actor, source: "ability", instant: false });
    return card(actor, key, [T("mechRepaired", { name: who(tokActor(t)), n })]);
  }
  if (!tok) return ui.notifications.warn(T("noToken"));
  const m = MACHINES[pick];
  // A machine that was destroyed is repaired (Zodia) before it wakes again
  const broken = actor.getFlag(SYSTEM_ID, `tecQuebrada.${pick}`);
  const price = { automato: 200, sentinela: 80, engenho: 500 }[pick];
  if (broken) {
    if (actor.system.zodia < price) return ui.notifications.warn(F("GM.Class.repairPoor", { n: price }));
    if ((await choose(m.name, [{ value: "yes", label: F("GM.Class.repairPay", { n: price }) }, { value: "no", label: L("No") }])) !== "yes") return null;
  }
  const cell = await pickCellNear(tok, 2, T("mechWhere"));
  if (!cell) return null;
  if (broken) await write(actor, { "system.zodia": actor.system.zodia - price, [`flags.${SYSTEM_ID}.tecQuebrada.-=${pick}`]: null });
  await summon({ caster: actor, token: tok, name: m.name }, {
    name: m.name, img: "icons/svg/clockwork.svg", cell, energia: m.energia, kind: "maquina", data: { maquina: pick }, tipo: "Construto · Máquina",
    attrs: { precisao: attributeValue(actor, "precisao"), sabedoria: attributeValue(actor, "sabedoria") }, deslocamento: 4, weapon: m.arma, disposition: tok.disposition
  });
  if (m.montaria && (await choose(m.name, [{ value: "yes", label: T("mechBoard") }, { value: "no", label: L("No") }])) === "yes") {
    await applyBarrier(actor, 10, { source: "ability" });
    await applyEffect(actor, "montado", 1, { source: actor, quiet: true });
  }
  return card(actor, key, [T("mechUp", { name: who(actor), what: m.name })]);
}

/** Escriba: Grimório Desperto (3 PEVs: a grimoire the spells may leave from) or Pena Viva (5 PEVs: a scroll). */
async function scribe(actor, item = null, chosen = null) {
  const key = "conhecimento.escriba";
  const tok = myTok(actor);
  const book = summons("grimorio", actor.uuid)[0] ?? null;
  const pick = (chosen === "book") ? (book ? "origin" : "book") : chosen ?? await choose(nameOf(actor, key), [
    book ? { value: "origin", label: T(actor.getFlag(SYSTEM_ID, "grimorioOrigem") ? "scribeSelf" : "scribeBook") } : { value: "book", label: T("scribeOpen") },
    { value: "pen", label: T("scribePen") }
  ]);
  if (!pick) return null;
  if (pick === "origin") {
    const on = !actor.getFlag(SYSTEM_ID, "grimorioOrigem");
    await actor.setFlag(SYSTEM_ID, "grimorioOrigem", on);
    return card(actor, key, [T(on ? "scribeBookOn" : "scribeBookOff", { name: who(actor) })]);
  }
  if (pick === "book") {
    if (!tok) return ui.notifications.warn(T("noToken"));
    const cell = await pickCellNear(tok, 10, T("scribeWhere"));
    if (!cell || !(await spendTurnAction(actor, "padrao", T("scribeOpen"))) || !(await payPEV(actor, 3))) return null;
    await summon({ caster: actor, token: tok, name: "Grimório Desperto" }, {
      name: "Grimório Desperto", img: "icons/sundries/books/book-embossed-blue.webp", cell, energia: 10, kind: "grimorio", tipo: "Mímico", deslocamento: 4, alpha: 0.85, disposition: tok.disposition
    });
    await actor.setFlag(SYSTEM_ID, "grimorioOrigem", true);
    return card(actor, key, [T("scribeBookOn", { name: who(actor) })]);
  }
  const ready = actor.items.filter(i => (i.type === "objeto") && i.getFlag(SYSTEM_ID, "pergaminho")).reduce((n, i) => n + i.system.quantidade, 0);
  const max = Math.max(1, attributeValue(actor, "sabedoria"));
  if (ready >= max) return ui.notifications.warn(T("scribeFull", { n: max }));
  const known = actor.items.filter(i => ["magia", "tecnica"].includes(i.type));
  const id = await pickFrom(nameOf(actor, key), T("scribeWhat"), known.map(i => ({ value: i.id, label: i.name })));
  const spell = id && actor.items.get(id);
  if (!spell || !(await spendTurnAction(actor, "total", T("scribePen"))) || !(await payPEV(actor, 5))) return null;
  const data = spell.toObject();
  delete data._id;
  await actor.createEmbeddedDocuments("Item", [{ name: `Pergaminho: ${spell.name}`, type: "objeto", img: "icons/sundries/scrolls/scroll-runed-brown.webp",
    system: { quantidade: 1, descricao: T("scribeScroll", { name: spell.name }) }, flags: { [SYSTEM_ID]: { pergaminho: data } } }]);
  return card(actor, key, [T("scribeWrote", { name: who(actor), spell: escape(spell.name) })]);
}

/** Peregrino: the mount it rides (Pégaso +1 Defesa, Grifo +2 Acerto, Serpe +2 dano) while Montado and Voador. */
async function mountKind(actor) {
  const key = "movimentacao.peregrino";
  const pick = await choose(nameOf(actor, key), ["pegaso", "grifo", "serpe", "nenhuma"].map(v => ({ value: v, label: T(`mountOf.${v}`) })));
  if (!pick) return null;
  await write(actor, { [`flags.${SYSTEM_ID}.tecMontaria`]: (pick === "nenhuma") ? null : pick });
  if (pick !== "nenhuma") for (const id of ["montado", "voador"]) if (!has(actor, id)) await applyEffect(actor, id, 1, { source: actor, quiet: true });
  return card(actor, key, [T(`mountOf.${pick}`)]);
}
const skyMount = actor => (knows(actor, "movimentacao.peregrino") && has(actor, "montado")) ? actor.getFlag(SYSTEM_ID, "tecMontaria") : null;

/** Nictante: Passo Sombrio (3 PEVs, 3 squares, then an Ataque Rápido) or Sombra Asfixiante (3 PEVs, Enraizado around). */
async function shadowWalk(actor) {
  const key = "movimentacao.nictante";
  const tok = myTok(actor);
  if (!tok) return ui.notifications.warn(T("noToken"));
  const pick = await choose(nameOf(actor, key), [{ value: "step", label: T("shadowStep") }, { value: "choke", label: T("shadowChoke") }]);
  if (!pick) return null;
  const cell = await pickCellNear(tok, 3, T("pickStepN", { n: 3 }));
  if (!cell) return null;
  if (!(await spendTurnAction(actor, (pick === "step") ? "rapida" : "movimento", nameOf(actor, key))) || !(await payPEV(actor, 3))) return null;
  await write(tok, { x: cell.c * size(), y: cell.r * size() }, { gmForced: true, animate: false });
  if (pick === "choke") {
    const list = sceneTokens().filter(t => hostile(tok, t) && (squares(tok, t) <= 2));
    for (const t of list) await applyEffect(tokActor(t), "enraizado", 3, { source: actor, token: t, resist: "corpo", dc: dcOf(actor) });
    return card(actor, key, [T("shadowChoked", { name: who(actor), n: list.length })]);
  }
  return card(actor, key, [T("shadowStepped", { name: who(actor) })], btn("quickHit", T("shadowHit"), actor, { key }, "fa-bolt"));
}

/** Chevalier · Ímpeto do Corcel: 2 PEVs, a quick action during the mounted move. */
async function steedSurge(actor) {
  const key = "animais.chevalier";
  if (!has(actor, "montado")) return ui.notifications.warn(T("notMounted"));
  if (!(await payPEV(actor, 2))) return null;
  return card(actor, key, [T("steedSurge", { name: who(actor) })], btn("quickHit", T("shadowHit"), actor, { key }, "fa-horse"));
}

/** The partner animal (parceiro) or the bird (ave): the target becomes it. */
export const partnerOf = (actor, which = "parceiro") => {
  const uuid = actor?.getFlag?.(SYSTEM_ID, "tecPartner")?.[which];
  return uuid ? fromUuidSync(uuid) : null;
};
async function pickPartner(actor, which) {
  const tok = firstTarget();
  if (!tok || (tokActor(tok) === actor)) {
    const now = partnerOf(actor, which);
    return ui.notifications.info(now ? T("partnerIs", { name: now.name, which: T(`partner.${which}`) }) : T("pickPartnerHint", { which: T(`partner.${which}`) }));
  }
  await write(actor, { [`flags.${SYSTEM_ID}.tecPartner.${which}`]: tokActor(tok).uuid });
  return report([T("partnerSet", { name: who(actor), other: who(tokActor(tok)), which: T(`partner.${which}`) })], T(`partner.${which}`));
}
const isPartnerOf = (beast, master) => [partnerOf(master, "parceiro"), partnerOf(master, "ave")].includes(beast);
/** The animals of a character: its partner and bird, and the beasts of the same owners on the scene. */
function beastsOf(actor) {
  const owners = game.users.filter(u => !u.isGM && actor.testUserPermission(u, "OWNER"));
  const list = new Set([partnerOf(actor, "parceiro"), partnerOf(actor, "ave")].filter(Boolean));
  for (const t of sceneTokens()) {
    const a = tokActor(t);
    if (a && (a !== actor) && kind.beast(a) && owners.some(u => a.testUserPermission(u, "OWNER"))) list.add(a);
  }
  return [...list];
}

/** Alfa · Território de Caça: the target becomes the Presa. */
async function markPrey(actor) {
  const key = "animais.alfa";
  const tok = firstTarget();
  if (!tok) return ui.notifications.warn(L("GM.Ability.needTarget"));
  await setState(actor, `${key}.presa`, { armed: tokActor(tok).uuid });
  for (const b of beastsOf(actor)) b.reset();
  return card(actor, key, [T("preySet", { name: who(actor), other: who(tokActor(tok)) })]);
}

/** Coordenação Animal (C): 1 PEV, the partner's next physical attack deals 1 die more. */
async function coordinateBeast(actor) {
  const key = "animais.coordenacao-animal-c";
  const beast = partnerOf(actor) ?? (firstTarget() ? tokActor(firstTarget()) : null);
  if (!beast || beast === actor) return ui.notifications.warn(T("pickPartnerHint", { which: T("partner.parceiro") }));
  if (!(await pay(actor, key))) return null;
  await write(beast, { [`flags.${SYSTEM_ID}.tecCoord`]: actor.uuid });
  return card(actor, key, [T("coordOn", { name: who(actor), other: who(beast) })]);
}

/** Treinamento Especializado: the specialty of the partner (a card with what it can do). */
async function specialTraining(actor) {
  const key = "animais.treinamento-especializado";
  const opts = ["provedor", "guarda", "rastreador", "forrageador", "mensageiro", "montaria", "carga"];
  const pick = await choose(nameOf(actor, key), opts.map(o => ({ value: o, label: T(`train.${o}`) })));
  if (!pick) return null;
  const beast = partnerOf(actor);
  if (beast?.isOwner) await write(beast, { [`flags.${SYSTEM_ID}.tecTreino`]: pick });
  return card(actor, key, [T("trained", { name: who(beast ?? actor), what: T(`train.${pick}`) })]);
}

/** Coordenação Animal (D): 1 PEV, this turn the second attack on the same target (by the user or the animal) gets +2. */
async function coordinateD(actor) {
  const key = "animais.coordenacao-animal-d";
  if (!(await pay(actor, key))) return null;
  await arm(actor, key, turnKey());
  return card(actor, key, [T("coordDOn", { name: who(actor) })]);
}

/** Ataque de Rapina: once per turn, 1 PEV, the bird distracts the target: 2 Ofuscado, no consumables. */
async function raptorStrike(actor) {
  const key = "animais.ataque-de-rapina";
  const tok = firstTarget();
  if (!tok) return ui.notifications.warn(L("GM.Ability.needTarget"));
  if (used(actor, key, "turn")) return ui.notifications.warn(T("oncePerTurn", { name: nameOf(actor, key) }));
  if (!(await pay(actor, key))) return null;
  await markUsed(actor, key, "turn");
  const target = tokActor(tok);
  await applyEffect(target, "ofuscado", 2, { source: actor, token: tok, quiet: true });
  await write(target, { [`flags.${SYSTEM_ID}.tecRapina`]: round() });
  return card(actor, key, [T("raptor", { name: who(target) })]);
}

/** Paladino · Devoção: the target (within 3) becomes the protected one; Golpe Divino lives on the attack card. */
async function devotion(actor) {
  const key = "fe.paladino";
  const tok = firstTarget();
  const mine = myTok(actor);
  if (!tok || (tokActor(tok) === actor)) return ui.notifications.warn(L("GM.Ability.needTarget"));
  if (mine && (squares(mine, tok) > 3)) return ui.notifications.warn(L("GM.Maneuver.tooFar"));
  await setState(actor, `${key}.devocao`, { armed: tokActor(tok).uuid });
  return card(actor, key, [T("devotionSet", { name: who(actor), other: who(tokActor(tok)) })]);
}

/** Oráculo · Profecia: 3d6 kept apart, each one added to an ally's test or taken from a foe's (up to 3 per session). */
async function prophecy(actor) {
  const key = "fe.oraculo";
  const s = stateOf(actor, `${key}.profecia`) ?? {};
  if ((s.count ?? 0) >= 3) return ui.notifications.warn(T("prophecySpent"));
  const roll = await new Roll("3d6").evaluate();
  const dice = roll.dice[0].results.map(r => r.result);
  await setState(actor, `${key}.profecia`, { dice, count: (s.count ?? 0) + 1 });
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `<span class="gm-flavor">${T("prophecy")}</span>` });
  return card(actor, key, [T("prophecyDice", { dice: dice.join(", ") })]);
}

/** Druída · Forma Selvagem: 3 rounds in the shape of a creature of the god's kind. */
async function wildShape(actor) {
  const key = "fe.druida";
  const on = stateOf(actor, `${key}.forma`)?.armed;
  if (on) {
    await clearState(actor, `${key}.forma`);
    return card(actor, key, [T("shapeEnds", { name: who(actor) })]);
  }
  const god = plain(deityNames(actor).join(" "));
  const form = /okagi/.test(god) ? T("shape.okagi") : (/leharin|leharim/.test(god) ? T("shape.leharin") : (/gloandi/.test(god) ? T("shape.gloandi") : T("shape.any")));
  await setState(actor, `${key}.forma`, { armed: round() + 3 });
  return card(actor, key, [T("shapeOn", { name: who(actor), form, until: round() + 3 })]);
}

/** Santuário: radius 2 around a cell within 3, 3 rounds: allies −5 direct damage, the profane repelled 2 squares. */
async function sanctuary(actor) {
  const key = "fe.santuario";
  const tok = myTok(actor);
  if (!tok) return ui.notifications.warn(T("noToken"));
  const cell = await pickCellNear(tok, 3, T("pickSanctuary"), { free: false });
  if (!cell || !(await pay(actor, key))) return null;
  await createZone(null, { kind: "santuario", label: nameOf(actor, key), rect: boxAt(cell, 5), until: round() ? round() + 3 : null, owner: actor.uuid, disposition: tok.disposition });
  return card(actor, key, [T("sanctuaryUp", { name: who(actor) })]);
}
/** The profane: Morto-Vivo, Folkas, Marebito, Daemon. */
const profane = a => kind.undead(a) || kind.demon(a) || kind.marebito(a) || /folkas/.test(plain(a?.items?.find(i => i.type === "heranca")?.name)) || /daemon/.test(plain(a?.system?.details?.tipo));

/** Expurgar: 2 resources; on the profane: every positive effect goes, 5 Frágil and 5 Covardia if it fails Mente. */
async function purge(actor, tok) {
  const key = "fe.expurgar";
  if (!tok) return ui.notifications.warn(L("GM.Ability.needTarget"));
  const t = tokActor(tok);
  if (!profane(t)) return ui.notifications.warn(T("notProfane", { name: t.name }));
  if (!(await pay(actor, key))) return null;
  const gone = t.effects.contents.filter(e => EFFECTS[[...(e.statuses ?? [])][0]]?.kind === "pos");
  for (const e of gone) await setStacks(t, [...e.statuses][0], 0);
  const r = await resist(t, "mente", 10 + attributeValue(actor, "disciplina"), "expurgar", { source: actor });
  if (!r.passed) {
    const n = easeExtra(t, 0, 5);
    await applyEffect(t, "fragil", n, { source: actor, token: tok, quiet: true });
    await applyEffect(t, "covardia", n, { source: actor, token: tok, quiet: true });
  }
  return card(actor, key, [T("purged", { name: who(t), n: gone.length }), !r.passed && T("purgedFx", { name: who(t) })]);
}

/** Benesse: 1 PEV, the user or the target gets +1 Guarda, +2 Acurácia, +1 Véu or +2 Bravura until the next turn. */
async function boon(actor) {
  const key = "fe.benesse";
  const tok = firstTarget();
  const target = tok ? tokActor(tok) : actor;
  const pick = await choose(nameOf(actor, key), [
    { value: "guarda:1", label: `${EFFECTS.guarda.name} +1` }, { value: "acuracia:2", label: `${EFFECTS.acuracia.name} +2` },
    { value: "veu:1", label: `${EFFECTS.veu.name} +1` }, { value: "bravura:2", label: `${EFFECTS.bravura.name} +2` }
  ]);
  if (!pick || !(await pay(actor, key))) return null;
  const [id, n] = pick.split(":");
  await grantTemp(target, id, Number(n), actor);
  return card(actor, key, [T("boon", { name: who(target), effect: `${EFFECTS[id].name} +${n}` })]);
}

/** Rito: the rite performed (consagrar, funeral, purificar, orientação). */
async function rite(actor) {
  const key = "fe.rito";
  const pick = await choose(nameOf(actor, key), ["consagrar", "funeral", "purificar", "orientacao"].map(o => ({ value: o, label: T(`rite.${o}`) })));
  if (!pick) return null;
  return card(actor, key, [T(`riteText.${pick}`, { name: who(actor) })]);
}

/** Cura Clerical: 10 PEVs healed on the target (or the user); uses = grade of Fé + 3 (F = 3), back at the end of an adventure. */
async function clericalCure(actor) {
  const key = "fe.cura-clerical";
  const max = GRADES.indexOf(actor.system.maestria?.fe ?? "F") + 3;
  const s = stateOf(actor, key) ?? {};
  if ((s.n ?? 0) >= max) return ui.notifications.warn(T("cureSpent", { n: max }));
  const tok = firstTarget();
  const target = tok ? tokActor(tok) : actor;
  await setState(actor, key, { ...s, n: (s.n ?? 0) + 1 });
  const healed = await applyHealing(target, 10, { healer: actor, source: "ability" });
  // The words of the miracle name the deity (or deities) of the sheet (user's request, 2026-12-21)
  const gods = deityNames(actor);
  return card(actor, key, [`<em class="gm-frase">“${gods.length ? T("inTheName", { god: escape(gods.join(` ${T("and")} `)) }) : T("inTheNameNone")}”</em>`, T("cured", { name: who(target), n: healed ?? 10, left: max - (s.n ?? 0) - 1 })]);
}

/** Ataquem Juntos: 3 PEVs; up to 3 allies on the target: each hit gives the next ally +2 to hit and damage. */
async function attackTogether(actor) {
  const key = "autoridade.ataquem-juntos";
  const tok = myTok(actor);
  const target = firstTarget();
  if (!tok || !target) return ui.notifications.warn(L("GM.Ability.needTarget"));
  const near = sceneTokens().filter(t => friendly(tok, t) || (t === tok)).sort((a, b) => squares(tok, a) - squares(tok, b)).slice(0, 4);
  const picks = [];
  for (let i = 0; i < 3; i++) {
    const v = await pickFrom(nameOf(actor, key), T("allyN", { i: i + 1 }), [{ value: "", label: "—" }, ...near.filter(t => !picks.includes(t.actor?.uuid)).map(t => ({ value: tokActor(t).uuid, label: t.name }))]);
    if (!v) break;
    picks.push(v);
  }
  if (!picks.length || !(await pay(actor, key))) return null;
  await write(tokActor(target), { [`flags.${SYSTEM_ID}.tecJuntos`]: { allies: picks, last: null, bonus: 0, round: round() } });
  return card(actor, key, [T("together", { other: who(tokActor(target)), names: picks.map(u => who(fromUuidSync(u))).join(", ") })]);
}

/** Comando Coordenado: 5 PEVs; two allies: one acts now with a quick action that helps the other. */
async function coordinatedCommand(actor) {
  const key = "autoridade.comando-coordenado";
  const tok = myTok(actor);
  const near = sceneTokens().filter(t => friendly(tok, t));
  const a = await pickFrom(nameOf(actor, key), T("whoActs"), near.map(t => ({ value: t.id, label: t.name })));
  if (!a) return null;
  const b = await pickFrom(nameOf(actor, key), T("whoHelped"), near.filter(t => t.id !== a).map(t => ({ value: t.id, label: t.name })));
  if (!b || !(await pay(actor, key))) return null;
  const doer = tokActor(canvas.scene.tokens.get(a));
  return card(actor, key, [T("commanded", { a: who(doer), b: who(tokActor(canvas.scene.tokens.get(b))) })], btn("quickHit", `${T("shadowHit")} (${doer.name})`, doer, { key: "autoridade.comando-coordenado" }, "fa-bolt"));
}

/** Avançar: 1 PEV; up to 2 NPC allies step 1 square toward the cell clicked. */
async function advance(actor) {
  const key = "autoridade.avancar";
  const tok = myTok(actor);
  if (!tok) return ui.notifications.warn(T("noToken"));
  const npcs = sceneTokens().filter(t => friendly(tok, t) && !game.users.some(u => !u.isGM && tokActor(t).testUserPermission(u, "OWNER"))).sort((a, b) => squares(tok, a) - squares(tok, b)).slice(0, 2);
  if (!npcs.length) return ui.notifications.warn(T("noNPC"));
  const cell = await pickCell(T("pickGoal"));
  if (!cell || !(await pay(actor, key))) return null;
  for (const t of npcs) {
    const at = cellOf(t);
    const step = { c: at.c + Math.sign(cell.c - at.c), r: at.r + Math.sign(cell.r - at.r) };
    if (cellFree(step)) await write(t, { x: step.c * size(), y: step.r * size() });
  }
  return card(actor, key, [T("advanced", { names: npcs.map(t => who(tokActor(t))).join(", ") })]);
}

/** Retirada Organizada: 1 PEV, the targeted adjacent ally steps 1 back (away from the nearest foe). */
async function orderlyRetreat(actor) {
  const key = "autoridade.retirada-organizada";
  const tok = myTok(actor);
  const ally = firstTarget();
  if (!tok || !ally || !friendly(tok, ally)) return ui.notifications.warn(T("needAdjacentAlly"));
  const foe = sceneTokens().filter(t => hostile(ally, t)).sort((a, b) => squares(ally, a) - squares(ally, b))[0];
  if (!foe) return ui.notifications.warn(T("noFoe"));
  if (!(await pay(actor, key))) return null;
  const moved = await push(ally, foe.object.center, 1);
  return card(actor, key, [T("retreated", { name: who(tokActor(ally)), n: moved })]);
}

/** Ordem Direta: the targeted ally gets +2 on its next test (or attack). */
async function directOrder(actor) {
  const key = "autoridade.ordem-direta";
  const tok = firstTarget();
  if (!tok || (tokActor(tok) === actor)) return ui.notifications.warn(L("GM.Ability.needTarget"));
  await write(tokActor(tok), { [`flags.${SYSTEM_ID}.tecOrdem`]: 2 });
  return card(actor, key, [T("ordered", { name: who(tokActor(tok)) })]);
}

/* -------------------------------------------- */
/*  Zones of the techniques                     */
/* -------------------------------------------- */

Object.assign(ZONES, {
  // Granada: a foe walking in sets it off
  granada: {
    color: "#c0392b",
    enter: async (zone, doc) => {
      if (zone.disposition === doc.disposition) return;
      await explodeGrenade(zone);
    }
  },
  // Santuário: the profane walking in are pushed 2 squares away from its centre; it ends when its caster falls
  santuario: {
    color: "#f4e7a1",
    tick: async zone => {
      const owner = zone.owner ? fromUuidSync(zone.owner) : null;
      if (owner && (owner.system.energia.value <= 0)) await deleteZone(zone.id);
    },
    enter: async (zone, doc) => {
      const a = tokActor(doc);
      if (!profane(a)) return;
      const c = { x: (zone.rect.c0 + (zone.rect.w / 2)) * size(), y: (zone.rect.r0 + (zone.rect.h / 2)) * size() };
      await new Promise(r => setTimeout(r, 300));
      const n = await push(doc, c, 2);
      await report([T("repelled", { name: who(a), n })], zone.label);
    }
  }
});

/* -------------------------------------------- */
/*  Passive numbers (data.mjs asks for them)    */
/* -------------------------------------------- */

/** The numbers some techniques change for good: Trabalho de Pernas (+1 movement), Coração Firme (+2 Mente). */
export function masteryMods(actor) {
  const out = {};
  if (!actor?.items) return out;
  if (game.ready) {
    for (const a of game.actors) {
      const p = a.flags?.[SYSTEM_ID]?.tecPartner;
      if (p && (a !== actor) && [p.parceiro, p.ave].includes(actor.uuid) && a.flags[SYSTEM_ID].tec?.["animais_alfa_presa"]?.armed) { out.deslocamento = (out.deslocamento ?? 0) + 1; break; }
    }
  }
  const shape = actor.flags?.[SYSTEM_ID]?.tecForma;
  if (shape) out.deslocamento = (out.deslocamento ?? 0) + (shape.passo ?? 0);
  for (const item of techniques(actor)) {
    const key = keyOf(item);
    if ((key === "movimentacao.trabalho-de-pernas") || (key === "movimentacao.impulso")) out.deslocamento = (out.deslocamento ?? 0) + 1;
    if (key === "fe.coracao-firme") out.mente = (out.mente ?? 0) + 2;
    if (key === "conhecimento.erudito") {
      const e = actor.getFlag?.(SYSTEM_ID, "tecErudito");
      if (e && (e.round >= round())) out[e.what] = (out[e.what] ?? 0) + e.n;
    }
    if ((key === "movimentacao.peregrino") && actor.effects.some(x => x.statuses?.has("montado"))) {
      const m = actor.getFlag?.(SYSTEM_ID, "tecMontaria");
      if (m === "pegaso") out.defesa = (out.defesa ?? 0) + 1;
      if (m === "grifo") out.acerto = (out.acerto ?? 0) + 2;
    }
  }
  return out;
}

/* -------------------------------------------- */
/*  Chat buttons                                */
/* -------------------------------------------- */

/** What each button of a technique does: op → async (message, button, user actor). */
const OPS = {};

CHAT_ACTIONS.mastery = {
  allowed: (message, actor, button) => !!fromUuidSync(button.dataset.actor)?.isOwner,
  run: async (message, button) => {
    const me = fromUuidSync(button.dataset.actor);
    const op = OPS[button.dataset.op];
    if (!me || !op) return null;
    const bid = button.dataset.bid;
    if ((message.getFlag(SYSTEM_ID, "mUsed") ?? []).includes(bid)) return null;
    const done = await op(message, button, me);
    if (done === false) return null;
    if (!button.dataset.repeat) await write(message, { [`flags.${SYSTEM_ID}.mUsed`]: [...(message.getFlag(SYSTEM_ID, "mUsed") ?? []), bid] });
    return done;
  }
};

/** The token of a uuid kept on a button (an actor or a token). */
const tokOfUuid = uuid => {
  const doc = uuid ? fromUuidSync(uuid) : null;
  if (!doc) return null;
  return (doc.documentName === "Token") ? doc : tokenOfActor(doc);
};
const attackItem = message => {
  const data = message.flags[SYSTEM_ID] ?? {};
  return fromUuidSync(data.actorUuid)?.items.get(data.itemId) ?? null;
};

/** Another attack with the same weapon on the same target (Corte Duplo) — it cannot make another one. */
OPS.doubleCut = async (message, button, me) => {
  if (!(await pay(me, "laminas.corte-duplo"))) return false;
  const item = attackItem(message);
  const tok = tokOfUuid(button.dataset.target);
  if (!item || !tok) return false;
  return rollAttack(item, { targets: [tok], extra: true, technique: "laminas.corte-duplo", label: nameOf(me, "laminas.corte-duplo"), free: true });
};
/** Volante: 3 PEVs, 1 square past the hit target, through it. */
OPS.vault = async (message, button, me) => {
  const mine = myTok(me);
  const tok = tokOfUuid(button.dataset.target);
  if (!mine || !tok) return false;
  const d = dirTo(mine, tok);
  const t = cellOf(tok);
  const cell = { c: t.c + (d.dx * Math.max(1, Math.round(tok.width))), r: t.r + (d.dy * Math.max(1, Math.round(tok.height))) };
  if (!cellFree(cell)) { ui.notifications.warn(T("cellTaken")); return false; }
  if (!(await pay(me, "hastes.volante"))) return false;
  await moveTo(mine, cell);
  return card(me, "hastes.volante", [T("vaulted", { name: who(me), other: who(tokActor(tok)) })]);
};
/** Passo Oblíquo: occupy a free cell in reach, or swap with the hit target. */
OPS.oblique = async (message, button, me) => {
  const mine = myTok(me);
  const tok = tokOfUuid(button.dataset.target);
  const item = attackItem(message);
  if (!mine) return false;
  if (button.dataset.swap && tok) {
    const a = cellOf(mine);
    const b = cellOf(tok);
    await moveTo(mine, b);
    await moveTo(tok, a);
    return card(me, "hastes.passo-obliquo", [T("swapped", { name: who(me), other: who(tokActor(tok)) })]);
  }
  const cell = await pickCellNear(mine, reachOf(item), T("pickOblique"));
  if (!cell) return false;
  await moveTo(mine, cell);
  return null;
};
/** Carga: push the hit target 1 square. */
OPS.pushOne = async (message, button, me) => {
  const mine = myTok(me);
  const tok = tokOfUuid(button.dataset.target);
  if (!mine || !tok) return false;
  const n = await push(tok, mine.object.center, Number(button.dataset.n) || 1);
  return report([T("pushed", { name: who(tokActor(tok)), n })], nameOf(me, button.dataset.key));
};
/** Laçar / Finta: move the lassoed target 1 square (the cell clicked, next to it). */
OPS.lasso = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  if (!tok) return false;
  const cell = await pickCellNear(tok, Number(button.dataset.n) || 1, T("pickLasso"));
  if (!cell) return false;
  await moveTo(tok, cell);
  return report([T("lassoed", { name: who(tokActor(tok)) })], nameOf(me, "vetorial.aventureiro"));
};
/** Marca do Atirador: 2 PEVs, the target is marked until the start of the next turn. */
OPS.mark = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  if (!tok || !(await pay(me, "vetorial.marca-do-atirador"))) return false;
  await write(tokActor(tok), { [`flags.${SYSTEM_ID}.tecMarca.${flagKey(me.uuid)}`]: round() + 1 });
  return card(me, "vetorial.marca-do-atirador", [T("marked", { name: who(tokActor(tok)) })]);
};
/** Ricochete: a new attack (−2) on another foe within 2 squares of the one hit. */
OPS.ricochet = async (message, button, me) => {
  const item = attackItem(message);
  const from = tokOfUuid(button.dataset.target);
  const mine = myTok(me);
  if (!item || !from || !mine) return false;
  const near = sceneTokens().filter(t => (t !== from) && hostile(mine, t) && (squares(from, t) <= 2));
  if (!near.length) { ui.notifications.warn(T("noRicochet")); return false; }
  let tok = near[0];
  if (near.length > 1) {
    const id = await pickFrom(nameOf(me, "vetorial.ricochete"), T("ricochetWho"), near.map(t => ({ value: t.id, label: t.name })));
    tok = near.find(t => t.id === id);
    if (!tok) return false;
  }
  return rollAttack(item, { targets: [tok], hitMod: -2, extra: true, technique: "vetorial.ricochete", label: nameOf(me, "vetorial.ricochete"), free: true });
};
/** Forçar a Barra: half the damage on the target missed by less than 5, past Barreira. */
OPS.force = async (message, button, me) => {
  const item = attackItem(message);
  const uuid = button.dataset.target;
  if (!item) return false;
  const { rollDamage } = await import("./rolls.mjs");
  const data = message.flags[SYSTEM_ID];
  return rollDamage(item, data.crit, { ...data, half: true, ignoreBarrier: true, onlyUuids: [uuid], perTarget: {} });
};
/** Abalo Sísmico: 1 die less on the target, 2 Lentidão with no test. */
OPS.quake = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  if (!tok) return false;
  const key = flagKey(tokActor(tok).uuid);
  const per = foundry.utils.deepClone(message.flags[SYSTEM_ID].perTarget ?? {});
  per[key] = { ...(per[key] ?? {}), dice: (per[key]?.dice ?? 0) - 1 };
  await write(message, { [`flags.${SYSTEM_ID}.perTarget`]: per });
  await applyEffect(tokActor(tok), "lentidao", 2, { source: me, token: tok, quiet: true });
  return report([T("quake", { name: who(tokActor(tok)) })], nameOf(me, "impacto.abalo-sismico"));
};
/** Passo de Combate (1 PEV, up to 2 squares), Passo Evasivo (1 PEV, 1 square), Passo do Duelista (1 square; +1 Guarda next to a foe), Recuo Estratégico (1 back). */
/** Nictante: the Ataque Rápido after the step. */
OPS.quickHit = async (message, button, me) => {
  const tok = firstTarget();
  const weapon = tok && await pickWeapon(me);
  if (!weapon) { if (!tok) ui.notifications.warn(L("GM.Ability.needTarget")); return false; }
  return rollAttack(weapon, { targets: [tok], free: true, kind: "rapido", label: nameOf(me, button.dataset.key) });
};
/** A technique offered at the maintenance. */
OPS.useTec = async (message, button, me) => MASTERY[button.dataset.key]?.use?.(me);
OPS.step = async (message, button, me) => {
  const key = button.dataset.key;
  const mine = myTok(me);
  if (!mine) return false;
  if (key === "vetorial.recuo-estrategico") {
    if (used(me, key, "turn")) { ui.notifications.warn(T("oncePerTurn", { name: nameOf(me, key) })); return false; }
    const from = tokOfUuid(button.dataset.target);
    if (!from) return false;
    await markUsed(me, key, "turn");
    const n = await push(mine, from.object.center, 1);
    return report([T("stepBack", { name: who(me), n })], nameOf(me, key));
  }
  const n = Number(button.dataset.n) || 1;
  const cell = await pickCellNear(mine, n, T("pickStepN", { n }));
  if (!cell) return false;
  if (!(await pay(me, key))) return false;
  await moveTo(mine, cell);
  await new Promise(r => setTimeout(r, 300));
  const lines = [T("stepped", { name: who(me) })];
  if ((key === "laminas.passo-do-duelista") && sceneTokens().some(t => hostile(mine, t) && adjacent(mine, t))) {
    await grantTemp(me, "guarda", 1);
    lines.push(T("duelistGuard", { name: who(me) }));
  }
  return report(lines, nameOf(me, key));
};
/** Riposte: 1 PEV, a Lâminas attack on the adjacent attacker who missed. */
OPS.riposte = async (message, button, me) => {
  const attacker = tokOfUuid(button.dataset.target);
  const weapon = await pickWeapon(me, "laminas");
  if (!attacker || !weapon || !(await pay(me, "laminas.riposte"))) return false;
  return rollAttack(weapon, { targets: [attacker], technique: "laminas.riposte", label: nameOf(me, "laminas.riposte"), opportunity: true, free: true });
};
/** Golpe Divino: 2 resources per stack, +3 dice of sacred damage on the profane target. */
OPS.divine = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  if (!tok) return false;
  const n = await askNumber(T("divineTitle"), T("divineHow"), { min: 1, max: 5, value: 1 });
  if (!n || !(await pay(me, "fe.paladino", 2 * n, "recurso"))) return false;
  const key = flagKey(tokActor(tok).uuid);
  const per = foundry.utils.deepClone(message.flags[SYSTEM_ID].perTarget ?? {});
  per[key] = { ...(per[key] ?? {}), dice: (per[key]?.dice ?? 0) + (3 * n), ...(dangerSense(tokActor(tok)) ? { typedDice: (per[key]?.typedDice ?? 0) + (3 * n) } : {}) };
  await write(message, { [`flags.${SYSTEM_ID}.perTarget`]: per });
  return report([T("divine", { name: who(tokActor(tok)), n: 3 * n })], T("divineTitle"));
};
OPS.purge = async (message, button, me) => purge(me, tokOfUuid(button.dataset.target));
/** Das Sombras: 3 PEVs, +2 dice on the unaware target and 1 free square after. */
OPS.shadow = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  if (!tok || !(await pay(me, "subterfugio.das-sombras"))) return false;
  const key = flagKey(tokActor(tok).uuid);
  const per = foundry.utils.deepClone(message.flags[SYSTEM_ID].perTarget ?? {});
  per[key] = { ...(per[key] ?? {}), dice: (per[key]?.dice ?? 0) + 2 };
  await write(message, { [`flags.${SYSTEM_ID}.perTarget`]: per });
  const mine = myTok(me);
  const cell = mine ? await pickCellNear(mine, 1, T("pickStepN", { n: 1 })) : null;
  if (cell) await moveTo(mine, cell);
  return report([T("shadowStrike", { name: who(tokActor(tok)) })], nameOf(me, "subterfugio.das-sombras"));
};
/** Apartar: push the hit target 1 square back. */
OPS.part = async (message, button, me) => OPS.pushOne(message, button, me);
/** Caçada Coordenada: 1 PEV, the Presa hit: the next attacks on it this round use this Precisão (and crit, on a crit). */
OPS.hunt = async (message, button, me) => {
  if (!(await payPEV(me, 1))) return false;
  const tok = tokOfUuid(button.dataset.target);
  const data = message.flags[SYSTEM_ID];
  const attacker = fromUuidSync(data.actorUuid);
  await write(tokActor(tok), { [`flags.${SYSTEM_ID}.tecCacada`]: { round: round(), precisao: attributeValue(attacker, "precisao"), crit: isCritHit(data.crit), alfa: me.uuid } });
  return report([T("hunt", { name: who(tokActor(tok)) })], T("huntTitle"));
};
/** Legião: the Centurião takes the damage meant for the adjacent ally (one more Fortificar per ally this round). */
OPS.legion = async (message, button, me) => {
  const key = button.dataset.key;
  await write(message, { [`flags.${SYSTEM_ID}.interpose.${key}`]: me.uuid });
  const s = stateOf(me, "escudos.centuriao.legiao") ?? {};
  const n = (s.round === roundKey()) ? (s.n ?? 0) + 1 : 1;
  await setState(me, "escudos.centuriao.legiao", { round: roundKey(), n, given: (s.round === roundKey() ? (s.given ?? 0) : 0) + 1 });
  await applyEffect(me, "fortificar", 1, { source: me, quiet: true });
  return report([T("legion", { name: who(me), other: escape(button.dataset.name), n })], T("legionTitle"));
};
/** Cobertura: 2 PEVs (and 2 of the protected ally, when it is not the user), 1 die less on that target. */
OPS.cover = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  if (!tok) return false;
  const ally = tokActor(tok);
  if (!(await pay(me, "escudos.cobertura"))) return false;
  if ((ally !== me) && !(await payPEV(ally, 2))) return false;
  const key = flagKey(ally.uuid);
  const per = foundry.utils.deepClone(message.flags[SYSTEM_ID].perTarget ?? {});
  per[key] = { ...(per[key] ?? {}), dice: (per[key]?.dice ?? 0) - 1 };
  await write(message, { [`flags.${SYSTEM_ID}.perTarget`]: per });
  return report([T("covered", { name: who(ally) })], nameOf(me, "escudos.cobertura"));
};
/** Advertência: 4 resources; +2 Defesa against this attack, or 1 die less when it still hits. */
OPS.warn = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  if (!tok || !(await pay(me, "fe.oraculo", 4, "recurso"))) return false;
  const ally = tokActor(tok);
  const data = message.flags[SYSTEM_ID];
  const check = (data.checks ?? []).find(c => c.uuid === ally.uuid);
  const key = flagKey(ally.uuid);
  const per = foundry.utils.deepClone(data.perTarget ?? {});
  const total = (data.total ?? 0) + (check?.hitMod ?? 0);
  const crit = isCritHit(data.crit);
  if (check && !crit && (total < check.defesa + 2)) {
    delete per[key];
    await write(message, { [`flags.${SYSTEM_ID}.perTarget`]: per, [`flags.${SYSTEM_ID}.hitUuids`]: (data.hitUuids ?? []).filter(u => u !== ally.uuid) });
    return report([T("warnedMiss", { name: who(ally) })], T("warnTitle"));
  }
  per[key] = { ...(per[key] ?? {}), dice: (per[key]?.dice ?? 0) - 1 };
  await write(message, { [`flags.${SYSTEM_ID}.perTarget`]: per });
  return report([T("warnedLess", { name: who(ally) })], T("warnTitle"));
};
/** Casulo Silvestre: 3 resources; the next damage on the target is lowered by 2d6. */
OPS.cocoon = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  if (!tok || !(await pay(me, "fe.druida", 3, "recurso"))) return false;
  await write(tokActor(tok), { [`flags.${SYSTEM_ID}.tecCasulo`]: me.uuid });
  return report([T("cocoon", { name: who(tokActor(tok)) })], T("cocoonTitle"));
};
/** Resgate Triunfal: the Herói appears next to the Princesa and gives a barrier of its Resiliência; the mark goes. */
OPS.rescue = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  const mine = myTok(me);
  if (!tok || !mine) return false;
  const cell = freeCellsAround(tok, 8)[0];
  if (cell) await moveTo(mine, cell);
  const n = attributeValue(me, "resiliencia");
  await applyBarrier(tokActor(tok), n, { healer: me, source: "ability" });
  await clearState(me, "escudos.heroi.princesa");
  return report([T("rescued", { name: who(me), other: who(tokActor(tok)), n })], T("rescueTitle"));
};
/** Profecia: a kept die added to an ally's roll or taken from a foe's. */
OPS.prophecy = async (message, button, me) => {
  const s = stateOf(me, "fe.oraculo.profecia") ?? {};
  const value = Number(button.dataset.v);
  const i = (s.dice ?? []).indexOf(value);
  if (i < 0) { ui.notifications.warn(T("prophecyGone")); return false; }
  const dice = [...s.dice];
  dice.splice(i, 1);
  await setState(me, "fe.oraculo.profecia", { ...s, dice });
  return adjustRoll(message, Number(button.dataset.sign) * value, me, T("prophecy"));
};
/** Pequena Prece: once per round, +1 on an ally's roll. */
OPS.prayer = async (message, button, me) => {
  if (used(me, "fe.pequena-prece", "round")) { ui.notifications.warn(T("oncePerRound", { name: nameOf(me, "fe.pequena-prece") })); return false; }
  await markUsed(me, "fe.pequena-prece", "round");
  return adjustRoll(message, 1, me, nameOf(me, "fe.pequena-prece"));
};
/** Movement reactions: Bastione's sweep, Linha Intransponível, Intercepção, Tiro de Aviso, Salto Mortal. */
OPS.sweep = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  if (!tok) return false;
  if (used(me, "hastes.bastione", "round")) { ui.notifications.warn(T("oncePerRound", { name: nameOf(me, "hastes.bastione") })); return false; }
  await markUsed(me, "hastes.bastione", "round");
  const weapon = weaponsOf(me, "hastes")[0];
  const formula = weapon?.system.acerto || "3d6 + Precisão";
  const { resolveFormula } = await import("./rolls.mjs");
  const roll = await new Roll(resolveFormula(me, formula)).evaluate();
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: me }), flavor: `<span class="gm-flavor">${T("sweep")}</span>` });
  const target = tokActor(tok);
  const r = await resist(target, "corpo", roll.total, "derrubado", { source: me });
  const lines = [];
  if (!r.passed) {
    await stopMove(me, target, tok);
    lines.push(T("stopped", { name: who(target) }));
    if ((r.margin ?? 0) >= 5) {
      await applyEffect(target, "derrubado", 1, { source: me, token: tok, quiet: true });
      lines.push(T("knockedDown", { name: who(target) }));
    }
  } else lines.push(T("notStopped", { name: who(target) }));

  return report(lines, T("sweep"));
};
OPS.line = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  if (!tok || !(await pay(me, "hastes.linha-intransponivel"))) return false;
  const r = await contest(me, tok, nameOf(me, "hastes.linha-intransponivel"), "stop");
  const target = tokActor(tok);
  if (r.failed) {
    await stopMove(me, target, tok);
    await applyEffect(target, "quebrado", 2, { source: me, token: tok, quiet: true });
  }
  return report([T(r.failed ? "stoppedBroken" : "notStopped", { name: who(target) })], nameOf(me, "hastes.linha-intransponivel"));
};
OPS.intercept = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  const weapon = weaponsOf(me, "hastes")[0] ?? await pickWeapon(me);
  if (!tok || !weapon) return false;
  const msg = await rollAttack(weapon, { targets: [tok], technique: "hastes.intercepcao", label: nameOf(me, "hastes.intercepcao"), opportunity: true, free: true });
  if (msg?.getFlag(SYSTEM_ID, "hitUuids")?.length) {
    await stopMove(me, tokActor(tok), tok);
    await report([T("stopped", { name: who(tokActor(tok)) })], nameOf(me, "hastes.intercepcao"));
  }
  return msg;
};
OPS.warning = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  const weapon = weaponsOf(me, "vetorial")[0];
  if (!tok || !weapon) return false;
  if (used(me, "vetorial.tiro-de-aviso", "round")) { ui.notifications.warn(T("oncePerRound", { name: nameOf(me, "vetorial.tiro-de-aviso") })); return false; }
  await markUsed(me, "vetorial.tiro-de-aviso", "round");
  return rollAttack(weapon, { targets: [tok], half: true, technique: "vetorial.tiro-de-aviso", label: nameOf(me, "vetorial.tiro-de-aviso"), opportunity: true, free: true });
};
OPS.leap = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  const mine = myTok(me);
  const weapon = weaponsOf(me, "vetorial")[0];
  if (!tok || !mine) return false;
  const cell = await pickCellNear(mine, 2, T("pickStepN", { n: 2 }));
  if (!cell || !(await pay(me, "vetorial.salto-mortal"))) return false;
  await moveTo(mine, cell);
  await new Promise(r => setTimeout(r, 300));
  if (weapon && (squares(mine, tok) > 1)) return rollAttack(weapon, { targets: [tok], half: true, technique: "vetorial.salto-mortal", label: nameOf(me, "vetorial.salto-mortal"), free: true });
  return report([T("leapt", { name: who(me) })], nameOf(me, "vetorial.salto-mortal"));
};
/** Attacks of opportunity offered by Contramestre (a failed test next to it) and Interrupção Brutal (a spell cast in reach). */
OPS.opportunity = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  const weapon = await pickWeapon(me, button.dataset.cat || null);
  if (!tok || !weapon) return false;
  return rollAttack(weapon, { targets: [tok], opportunity: true, technique: button.dataset.key, label: nameOf(me, button.dataset.key), free: true });
};
/** Passo Fantasma at the maintenance. */
OPS.phantom = async (message, button, me) => phantomStep(me);
/** Ninguém Fica para Trás: 5 PEVs, the fallen ally stands at 1 PEV until the end of the turn. */
OPS.noOne = async (message, button, me) => {
  const ally = fromUuidSync(button.dataset.target);
  if (!ally || !(await pay(me, "autoridade.ninguem-fica-para-tras"))) return false;
  const was = ally.system.energia.value;
  await write(ally, { "system.energia.value": 1, [`flags.${SYSTEM_ID}.tecNinguem`]: { was, turn: turnKey() } });
  return report([T("noOneLeft", { name: who(ally) })], nameOf(me, "autoridade.ninguem-fica-para-tras"));
};
/** Devastador · Bruto: one resource for one more square of the throw. */
OPS.brute = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  const mine = myTok(me);
  if (!tok || !mine || !(await payResources(me, 1, T("bruteTitle")))) return false;
  const n = await push(tok, mine.object.center, 1);
  return report([T("pushed", { name: who(tokActor(tok)), n })], T("bruteTitle"));
};

/** A die of the Profecia or a Pequena Prece on a roll already made: the new total, and for an attack the new hits. */
async function adjustRoll(message, delta, me, label) {
  const data = message.flags[SYSTEM_ID] ?? {};
  const total = (data.total ?? message.rolls?.[0]?.total ?? 0) + delta;
  const lines = [T("adjusted", { name: who(me), what: escape(label), d: delta > 0 ? `+${delta}` : delta, total })];
  if (data.kind === "attack") {
    const crit = isCritHit(data.crit);
    const per = foundry.utils.deepClone(data.perTarget ?? {});
    const hits = [];
    for (const c of data.checks ?? []) {
      const hit = crit || ((data.crit !== "fumble") && (total + (c.hitMod ?? 0) >= c.defesa));
      if (hit) {
        hits.push(c.uuid);
        per[flagKey(c.uuid)] ??= { bonus: c.dmg ?? 0, dice: c.dice ?? 0, mult: 1 };
      } else delete per[flagKey(c.uuid)];
      lines.push(`${escape(c.name)}: <strong>${L(hit ? "GM.Roll.hit" : "GM.Roll.miss")}</strong>`);
    }
    await write(message, { [`flags.${SYSTEM_ID}.total`]: total, [`flags.${SYSTEM_ID}.hitUuids`]: hits, [`flags.${SYSTEM_ID}.perTarget`]: per });
  } else await write(message, { [`flags.${SYSTEM_ID}.total`]: total });
  return report(lines, label);
}

/* -------------------------------------------- */
/*  Triggers                                    */
/* -------------------------------------------- */

const CAT_NAME = cat => CONFIG.GM.DISCIPLINE_NAMES[cat] ?? cat;

export function registerMasteries() {
  // Saque Rápido (user's request, 2026-12-15: it counts the swap of weapons): drawing or swapping to a blade costs no
  // action, and the first blade drawn in a combat gives 3 Bravura
  CONFIG.GM.freeDraw = (actor, item) => (catOf(item) === "laminas") && knows(actor, "laminas.saque-rapido");
  onTrigger("weaponDrawn", async (actor, item) => {
    if ((catOf(item) !== "laminas") || !knows(actor, "laminas.saque-rapido") || !game.combat?.started || used(actor, "laminas.saque-rapido", "combat")) return;
    await markUsed(actor, "laminas.saque-rapido", "combat");
    await applyEffect(actor, "bravura", 3, { source: actor, quiet: true });
    await report([`${nameOf(actor, "laminas.saque-rapido")}: ${EFFECTS.bravura.name} ×3`]);
  });
  CONFIG.GM.softFall = actor => knows(actor, "movimentacao.ler-o-vento");
  CONFIG.GM.hardToDown = actor => knows(actor, "laminas.vingador");
  CONFIG.GM.walked = tok => walkOf(tok).cost ?? walkOf(tok).n;
  CONFIG.GM.runBonus = actor => (knows(actor, "movimentacao.arrancada") ? 2 : 0);
  CONFIG.GM.acrobatic = item => (catOf(item) === "hastes") && knows(item.actor, "hastes.dragooneiro");
  CONFIG.GM.threatReach = (actor, weapon, set) => { if ((catOf(weapon) === "hastes") && knows(actor, "hastes.bastione")) set.add(1).add(2); };
  (CONFIG.GM.surefoot ??= []).push((actor, terrain) => (knows(actor, "movimentacao.pioneiro") && !has(actor, "montado")) || ((terrain === "agua") && knows(actor, "movimentacao.nadador")));
  // Vingador (heavy blades reach 1-2) and Perfurar (one square past the reach of a Haste)
  REACH_MODS.push((item, set) => {
    const actor = item.actor;
    if (!actor) return;
    const cat = catOf(item);
    if ((cat === "laminas") && (item.system.categoria === "pesada") && knows(actor, "laminas.vingador")) set.add(1).add(2);
    if ((cat === "hastes") && knows(actor, "hastes.perfurar")) set.add(Math.max(...set) + 1);
    if ((cat === "vetorial") && knows(actor, "vetorial.olho-de-aguia")) set.add(Math.max(...set) + 1);
    if ((cat === "vetorial") && stateOf(actor, "vetorial.franco-atirador.postura")?.armed) {
      const top = Math.max(...set);
      for (let n = top + 1; n <= top * 2; n++) set.add(n);
    }
  });
  CONFIG.GM.masteryMods = masteryMods;
  registerAlchemy({ knows, techOf, nameOf, pay, payPEV, card, catOf, grantTemp, T, dcOf, weaponsOf, pickWeapon, pickCellNear, MASTERY });

  // The GM moves an object from one inventory to another (Mãos Leves)
  registerGMOp("tecSteal", async (fromId, itemId, toId) => {
    const from = await fromUuid(fromId);
    const to = await fromUuid(toId);
    const item = from?.items.get(itemId);
    if (!item || !to) return;
    const data = item.toObject();
    delete data._id;
    const qty = item.system.quantidade ?? 1;
    if (qty > 1) {
      data.system.quantidade = 1;
      await item.update({ "system.quantidade": qty - 1 });
    } else await item.delete();
    await to.createEmbeddedDocuments("Item", [data]);
  });

  // A technique's button is used once per card
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const spent = message.getFlag?.(SYSTEM_ID, "mUsed") ?? [];
    if (!spent.length) return;
    for (const b of html.querySelectorAll("[data-gm-action=mastery]")) if (spent.includes(b.dataset.bid)) b.disabled = true;
  });

  // Who can see the hidden: Nada se Esconde; Cetrário and its bird always find the Oculto and the Invisível
  TARGET_RULES.sees.push((attacker) => knows(attacker, "busca.nada-se-esconde") || knows(attacker, "animais.cetrario"));
  TARGET_RULES.sees.push((attacker) => game.actors.some(a => knows(a, "animais.cetrario") && (partnerOf(a, "ave") === attacker)));
  // Desaparecer na Multidão: in a battle, not a single target while more than 3 others stand within 2 squares
  TARGET_RULES.blocks.push((attacker, target, { area }) => {
    if (area || !knows(target, "subterfugio.desaparecer-na-multidao")) return null;
    const tok = tokenOfActor(target);
    if (!tok) return null;
    const crowd = sceneTokens().filter(t => (t !== tok) && (tokActor(t) !== attacker) && (squares(tok, t) <= 2)).length;
    return (crowd > 3) ? techOf(target, "subterfugio.desaparecer-na-multidao").name : null;
  });

  /* ---------- The next attack ---------- */
  onTrigger("attackMods", async (mods, actor, item, opts = {}) => {
    const cat = catOf(item);
    const tok = myTok(actor);
    const walk = walkOf(tok);
    mods.tec ??= {};
    const note = (key, text) => mods.notes.push(`${nameOf(actor, key)}: ${text}`);
    // Lâminas
    if ((cat === "laminas") && knows(actor, "laminas.lamina-precisa") && !used(actor, "laminas.lamina-precisa", "turn")) {
      await markUsed(actor, "laminas.lamina-precisa", "turn");
      mods.hit += 2;
      note("laminas.lamina-precisa", "+2");
    }
    if ((cat === "laminas") && armed(actor, "laminas.fulgor-perfurante")) {
      await disarm(actor, "laminas.fulgor-perfurante");
      mods.pen += 2;
      mods.hit -= 1;
      note("laminas.fulgor-perfurante", `${EFFECTS.penetracao.name} +2, ${EFFECTS.ofuscado.name} −1`);
    }
    if ((cat === "laminas") && (opts.opportunity ?? !ownTurn(actor)) && knows(actor, "laminas.contencao")) {
      mods.dmg += 1;
      mods.tec.contencao = true;
      note("laminas.contencao", "+1");
    }
    const acu = armed(actor, "laminas.acupuntura");
    if (acu) {
      await disarm(actor, "laminas.acupuntura");
      mods.tec.acupuntura = acu;
      if (acu === "tronco") mods.dmg += 1;
      note("laminas.acupuntura", T(`choice.${acu}`));
    }
    // Hastes
    if ((cat === "hastes") && armed(actor, "hastes.carga")) {
      await disarm(actor, "hastes.carga");
      if ((walk.n >= 2) && walk.straight && ran(actor)) {
        mods.pen += 3;
        mods.tec.carga = true;
        note("hastes.carga", `${EFFECTS.penetracao.name} +3`);
      } else note("hastes.carga", T("chargeFailed"));
    }
    if ((cat === "hastes") && armed(actor, "hastes.fluxo-hidrico")) {
      mods.tec.fluxo = armed(actor, "hastes.fluxo-hidrico");
      await disarm(actor, "hastes.fluxo-hidrico");
      note("hastes.fluxo-hidrico", T(`choice.${mods.tec.fluxo}`));
    }
    if ((cat === "hastes") && armed(actor, "hastes.passo-obliquo")) {
      await disarm(actor, "hastes.passo-obliquo");
      mods.tec.obliquo = true;
    }
    if ((cat === "hastes") && knows(actor, "hastes.dragooneiro") && (walk.n >= 2)) mods.tec.dragoon = true;
    // Impacto
    const charged = armed(actor, "impacto.golpe-carregado");
    if (charged) {
      await disarm(actor, "impacto.golpe-carregado");
      if (charged === "padrao") mods.maximize = true;
      else mods.dice += 1;
      note("impacto.golpe-carregado", charged === "padrao" ? T("maximized") : "+1d");
    }
    // Vetorial
    if (cat === "vetorial") {
      const foco = stateOf(actor, "vetorial.atirador-de-elite.foco")?.armed;
      if (foco && isBow(item)) {
        await clearState(actor, "vetorial.atirador-de-elite.foco");
        if (tok && (tok.x === foco.x) && (tok.y === foco.y)) {
          mods.autoHit = true;
          note("vetorial.atirador-de-elite", T("focusHit"));
        }
      }
      if (stateOf(actor, "vetorial.atirador-de-elite.gemeas")?.armed === roundKey()) {
        await clearState(actor, "vetorial.atirador-de-elite.gemeas");
        note("vetorial.atirador-de-elite", T("twinShot"));
      }
      if (stateOf(actor, "vetorial.franco-atirador.postura")?.armed) {
        mods.hit += 3;
        mods.pen += 3;
        note("vetorial.franco-atirador", T("stanceBonus"));
      }
      const calc = armed(actor, "vetorial.disparo-calculado");
      if (calc) {
        await disarm(actor, "vetorial.disparo-calculado");
        mods.dmg += calc.dmg;
        mods.pen += calc.pen;
        note("vetorial.disparo-calculado", `+${calc.dmg}, ${EFFECTS.penetracao.name} +${calc.pen}`);
      }
      if (knows(actor, "vetorial.mira-firme") && !walk.n) {
        mods.hit += 2;
        note("vetorial.mira-firme", "+2");
      }
      if (knows(actor, "vetorial.olho-de-aguia") && opts.technique) {
        mods.hit += 1;
        note("vetorial.olho-de-aguia", "+1");
      }
      // Finta do Pistoleiro: whip then gun → the shot hits; gun then whip → Laçar is harder
      if (knows(actor, "vetorial.aventureiro")) {
        const last = stateOf(actor, "vetorial.aventureiro.finta");
        if (last && (last.turn === turnKey()) && !last.spent) {
          if ((last.kind === "chicote") && isGun(item)) {
            mods.autoHit = true;
            note("vetorial.aventureiro", T("feintHit"));
            await setState(actor, "vetorial.aventureiro.finta", { ...last, spent: true });
          } else if ((last.kind === "disparo") && isWhip(item)) {
            mods.tec.lassoHarder = 3;
            note("vetorial.aventureiro", T("feintLasso"));
            await setState(actor, "vetorial.aventureiro.finta", { ...last, spent: true });
          }
        }
      }
    }
    // Animais: the partner of a Coordenação (C); the mounted charge
    const coord = actor.getFlag(SYSTEM_ID, "tecCoord");
    if (coord) {
      await write(actor, { [`flags.${SYSTEM_ID}.-=tecCoord`]: null });
      mods.dice += 1;
      mods.notes.push(`${T("coordName")}: +1d`);
    }
    if (skyMount(actor) === "serpe") {
      mods.dmg += 2;
      note("movimentacao.peregrino", "+2");
    }
    if (armed(actor, "animais.investida-montada")) {
      await disarm(actor, "animais.investida-montada");
      if (has(actor, "montado") && (walk.n >= 3) && ran(actor)) {
        const n = (cat === "hastes") ? 2 : 1;
        mods.dice += n;
        note("animais.investida-montada", `+${n}d`);
      } else note("animais.investida-montada", T("chargeFailed"));
    }
    // Ordem Direta
    const order = actor.getFlag(SYSTEM_ID, "tecOrdem");
    if (order) {
      await write(actor, { [`flags.${SYSTEM_ID}.-=tecOrdem`]: null });
      mods.hit += order;
      mods.notes.push(`${T("orderName")}: +${order}`);
    }
    // Caçada Coordenada: a crit on the Presa this round makes the next attacks on it critical
    const target = (opts.targets ?? targetsNow())[0];
    const hunt = target ? tokActor(target)?.getFlag(SYSTEM_ID, "tecCacada") : null;
    if (hunt && (hunt.round === round()) && hunt.crit) {
      const alfa = fromUuidSync(hunt.alfa);
      if ((alfa === actor) || isPartnerOf(actor, alfa) || beastsOf(alfa).includes(actor)) {
        mods.forceCrit = true;
        mods.notes.push(`${T("huntTitle")}: ${L("GM.Crit.hit")}`);
      }
    }
    return mods;
  });

  /* ---------- Per target ---------- */
  ATTACK_TARGET_MODS.push((attacker, target, aTok, tTok, item, out) => {
    const cat = catOf(item);
    const t = target;
    // Caçador · Anti-Fera
    if ((cat === "hastes") && knows(attacker, "hastes.cacador") && (kind.beast(t) || kind.eranko(t) || /ta-ur/.test(plain(t.items.find(i => i.type === "heranca")?.name)) || /vathal|talvar/.test(plain(`${t.items.find(i => i.type === "heranca")?.name} ${t.system.details?.tipo}`)))) {
      out.dice += 1;
      // Instinto de Perigo: half of what comes because of the Type or Heritage
      if (dangerSense(t)) out.typedDice = (out.typedDice ?? 0) + 1;
      (out.onHit ??= []).push({ id: "lentidao", n: easeExtra(t, 0, 2) });
      out.notes.push(`${T("antiBeast")} +1d${dangerSense(t) ? ` (${T("dangerHalf")})` : ""}`);
    }
    // Guarda de Hastes: +1 Defesa while it holds a Haste and did not attack this turn
    if (knows(t, "hastes.guarda-de-hastes") && weaponsOf(t, "hastes").length && (t.getFlag(SYSTEM_ID, "tecAttacked") !== turnKey())) {
      out.hit -= 1;
      out.notes.push(`${nameOf(t, "hastes.guarda-de-hastes")} −1`);
    }
    // Demolidor: +1d on Barreira, ×3 on structures
    if ((cat === "impacto") && knows(attacker, "impacto.demolidor")) {
      if (kind.object(t)) { out.mult = 3; out.notes.push(`${nameOf(attacker, "impacto.demolidor")} ×3`); }
      else if (t.system.barreira.value > 0) { out.dice += 1; out.notes.push(`${nameOf(attacker, "impacto.demolidor")} +1d`); }
    }
    // Marca do Atirador
    const marca = t.getFlag(SYSTEM_ID, "tecMarca")?.[flagKey(attacker.uuid)];
    if (marca && (round() < marca)) {
      out.hit += 2;
      out.dmg += 2;
      out.notes.push(`${T("markName")} +2`);
    }
    // Giro de Corpo: +2 Defesa against Vetorial and reach over 2
    if (knows(t, "movimentacao.ler-o-vento") && ((cat === "vetorial") || (reachOf(item) > 2))) {
      out.hit -= 2;
      out.notes.push(`${nameOf(t, "movimentacao.ler-o-vento")} −2`);
    }
    if (knows(t, "movimentacao.giro-de-corpo") && ((cat === "vetorial") || (reachOf(item) > 2))) {
      out.hit -= 2;
      out.notes.push(`${nameOf(t, "movimentacao.giro-de-corpo")} −2`);
    }
    // Muralha Viva
    if ((t.getFlag(SYSTEM_ID, "tecMuralha") ?? -1) > round()) {
      out.hit -= 2;
      out.notes.push(`${T("wallName")} −2`);
    }
    // Autoridade: Distração (foes next to the user, against the user), Formação Defensiva / de Ataque (allies next to the user)
    if (aTok && tTok) {
      if (knows(t, "autoridade.distracao") && adjacent(aTok, tTok)) {
        out.hit -= 2;
        out.notes.push(`${nameOf(t, "autoridade.distracao")} −2`);
      }
      for (const lead of sceneTokens()) {
        const la = tokActor(lead);
        if (!la || (la === t) || (la === attacker)) continue;
        if (knows(la, "autoridade.formacao-defensiva") && friendly(lead, tTok) && adjacent(lead, tTok)) {
          out.hit -= 2;
          out.notes.push(`${nameOf(la, "autoridade.formacao-defensiva")} −2`);
        }
        if (knows(la, "autoridade.formacao-de-ataque") && friendly(lead, aTok) && adjacent(lead, aTok)) {
          out.dmg += 2;
          out.notes.push(`${nameOf(la, "autoridade.formacao-de-ataque")} +2`);
        }
      }
    }
    // Ataquem Juntos: the next ally after a hit
    const juntos = t.getFlag(SYSTEM_ID, "tecJuntos");
    if (juntos && (juntos.round === round()) && juntos.bonus && juntos.allies.includes(attacker.uuid) && (juntos.last !== attacker.uuid)) {
      out.hit += 2;
      out.dmg += 2;
      out.notes.push(`${T("togetherName")} +2`);
    }
    // Coordenação Animal (D): the second attack on the target this turn
    const coordD = t.getFlag(SYSTEM_ID, "tecCoordD");
    if (coordD && (coordD.turn === turnKey()) && (coordD.first !== attacker.uuid) && coordD.team.includes(attacker.uuid)) {
      out.hit += 2;
      out.dmg += 2;
      out.notes.push(`${T("coordDName")} +2`);
    }
    // Olhar do Predador: the Cetrário hits what its bird attacked this round
    if (knows(attacker, "animais.cetrario")) {
      const bird = partnerOf(attacker, "ave");
      if (bird && (t.getFlag(SYSTEM_ID, "tecAtacado")?.[flagKey(bird.uuid)] === round())) {
        out.autoHit = true;
        out.notes.push(T("predatorGaze"));
      }
    }
    // Caçada Coordenada: the Precisão of the one who hit the Presa
    const hunt = t.getFlag(SYSTEM_ID, "tecCacada");
    if (hunt && (hunt.round === round())) {
      const alfa = fromUuidSync(hunt.alfa);
      if (alfa && ((alfa === attacker) || beastsOf(alfa).includes(attacker))) {
        const d = hunt.precisao - attributeValue(attacker, "precisao");
        if (d > 0) { out.hit += d; out.notes.push(`${T("huntTitle")} +${d}`); }
      }
    }
  });

  /* ---------- After the attack ---------- */
  onTrigger("attackResolved", async (actor, item, results, info, auto) => {
    const cat = catOf(item);
    const tok = myTok(actor);
    const man = info.man ?? {};
    const tec = man.tec ?? {};
    const own = !info.opportunity;
    const hits = results.filter(r => r.hit && r.actor);
    const misses = results.filter(r => !r.hit && !r.blocked && r.actor);
    const line = (key, text) => auto.push(`${escape(nameOf(actor, key))}: ${text}`);
    await write(actor, { [`flags.${SYSTEM_ID}.tecAttacked`]: turnKey() });

    // Lâminas
    if ((cat === "laminas") && own && knows(actor, "laminas.lamina-guardia") && !used(actor, "laminas.lamina-guardia", "turn")) {
      await markUsed(actor, "laminas.lamina-guardia", "turn");
      await grantTemp(actor, "guarda", 1);
      line("laminas.lamina-guardia", `${EFFECTS.guarda.name} +1`);
    }
    // Sicário: both blades in the Padrão and one in the Rápida on the same target give the Rápida back
    if ((cat === "laminas") && knows(actor, "laminas.sicario") && (results.length === 1) && own && !used(actor, "laminas.sicario.extra", "turn")) {
      const s = stateOf(actor, "laminas.sicario");
      const now = (s?.turn === turnKey()) && (s.alvo === results[0].uuid) ? { ...s } : { turn: turnKey(), alvo: results[0].uuid, par: false, rapida: false };
      if ((info.opts?.kind === "padrao") && info.opts.pair) {
        const other = actor.items.get(info.opts.pair);
        if (other && (catOf(other) === "laminas")) now.par = true;
      }
      if (info.opts?.kind === "rapido") now.rapida = true;
      await setState(actor, "laminas.sicario", now);
      if (now.par && now.rapida && game.combat?.started) {
        await markUsed(actor, "laminas.sicario.extra", "turn");
        await write(actor, { [`flags.${SYSTEM_ID}.acoes.rapida`]: 0 });
        line("laminas.sicario", T("twinBlades"));
      }
    }
    for (const r of hits) {
      const rTok = tokenOfActor(r.actor);
      const ctx = { source: actor, sourceToken: tok, token: rTok, via: "maestria" };
      if (tec.contencao) await applyEffect(r.actor, "enraizado", 1, { ...ctx, resist: "corpo", dc: dcOf(actor) });
      if ((cat === "laminas") && knows(actor, "laminas.vingador") && wieldsShield(r.actor)) {
        await applyEffect(r.actor, "quebrado", 2, { ...ctx, quiet: true });
        line("laminas.vingador", `${escape(r.name)}: ${EFFECTS.quebrado.name} ×2`);
      }
      if (tec.acupuntura && (tec.acupuntura !== "tronco")) {
        await applyEffect(r.actor, tec.acupuntura === "braco" ? "covardia" : "lentidao", 1, { ...ctx, resist: "corpo", dc: dcOf(actor) });
      }
      if (tec.fluxo) {
        const res = await resist(r.actor, "corpo", dcOf(actor), "fluxo", ctx);
        if (!res.passed) {
          if (tec.fluxo === "liquido" && rTok && tok) line("hastes.fluxo-hidrico", T("pushed", { name: escape(r.name), n: await push(rTok, tok.object.center, 2) }));
          if (tec.fluxo === "solido") await applyEffect(r.actor, "geladura", 2, { ...ctx, quiet: true });
          if (tec.fluxo === "gasoso") await applyEffect(actor, "oculto", 1, { source: actor, quiet: true });
        }
      }
      if ((cat === "hastes") && knows(actor, "hastes.ponta-ameacadora") && (walkOf(rTok).n >= 2)) {
        await applyEffect(actor, "bravura", 3, { source: actor, quiet: true });
        line("hastes.ponta-ameacadora", `${EFFECTS.bravura.name} +3`);
      }
      // Devastador · Bruto: Corpo or thrown 1d4 squares back
      if ((cat === "impacto") && knows(actor, "impacto.devastador") && rTok && tok) {
        const res = await resist(r.actor, "corpo", dcOf(actor), "push", ctx);
        if (!res.passed) {
          const n = (await new Roll("1d4").evaluate()).total;
          line("impacto.devastador", T("pushed", { name: escape(r.name), n: await push(rTok, tok.object.center, n) }));
        }
      }
      // Asceta · Fūinjutsu: 1 Mana drained to the user (or an adjacent ally when full)
      if ((cat === "impacto") && knows(actor, "impacto.asceta") && (r.actor.system.mana.value > 0)) {
        await write(r.actor, { "system.mana.value": r.actor.system.mana.value - 1 });
        let to = actor;
        if (actor.system.mana.value >= actor.system.mana.max) to = sceneTokens().filter(t => tok && friendly(tok, t) && adjacent(tok, t)).map(tokActor).find(a => a.system.mana.value < a.system.mana.max) ?? actor;
        await gainMana(to);
        line("impacto.asceta", T("drained", { name: escape(r.name), other: escape(to.name) }));
      }
      // Templário · Dissipação: shield blows take away the barrier and the newest positive effect
      if ((cat === "escudos") && knows(actor, "escudos.templario")) {
        if (r.actor.system.barreira.value) await write(r.actor, { "system.barreira.value": 0 });
        const pos = r.actor.effects.contents.filter(e => EFFECTS[[...(e.statuses ?? [])][0]]?.kind === "pos").sort((a, b) => (b._stats?.createdTime ?? 0) - (a._stats?.createdTime ?? 0))[0];
        if (pos) await setStacks(r.actor, [...pos.statuses][0], 0);
        line("escudos.templario", T("dispelled", { name: escape(r.name) }));
      }
      // Investida Blindada: Derrubado on a failed Corpo
      if (info.opts?.technique === "escudos.investida-blindada") await applyEffect(r.actor, "derrubado", 1, { ...ctx, resist: "corpo", dc: dcOf(actor) });
      // Aventureiro · Laçar (whip): Corpo or moved 1 square
      if (isWhip(item) && knows(actor, "vetorial.aventureiro")) {
        const res = await resist(r.actor, "corpo", dcOf(actor) + (tec.lassoHarder ?? 0), "push", ctx);
        if (!res.passed) auto.push(`${escape(r.name)}: ${T("lassoReady")}`);
        r.lasso = !res.passed;
      }
      // Olhar do Predador: the bird's attacks are remembered for the round
      for (const a of game.actors.filter(x => knows(x, "animais.cetrario") && (partnerOf(x, "ave") === actor))) {
        void a;
        await write(r.actor, { [`flags.${SYSTEM_ID}.tecAtacado.${flagKey(actor.uuid)}`]: round() });
      }
      // Coordenação Animal (D): the first attack of the team on the target this turn
      for (const lead of [actor, ...game.actors.filter(x => isPartnerOf(actor, x))]) {
        if (armed(lead, "animais.coordenacao-animal-d") !== turnKey()) continue;
        const team = [lead.uuid, ...beastsOf(lead).map(b => b.uuid)];
        const cur = r.actor.getFlag(SYSTEM_ID, "tecCoordD");
        if (!cur || (cur.turn !== turnKey())) await write(r.actor, { [`flags.${SYSTEM_ID}.tecCoordD`]: { turn: turnKey(), first: actor.uuid, team } });
      }
      // Dragooneiro: 2 Furor after advancing 2 squares and attacking
      if (tec.dragoon && !used(actor, "hastes.dragooneiro", "turn")) {
        await markUsed(actor, "hastes.dragooneiro", "turn");
        await applyEffect(actor, "furor", 2, { source: actor, quiet: true });
        line("hastes.dragooneiro", `${EFFECTS.furor.name} ×2`);
      }
    }
    // Ataquem Juntos: a hit lets the next ally in (+2); the bonus is spent by the next ally's attack
    for (const r of results.filter(x => x.actor && !x.blocked)) {
      const juntos = r.actor.getFlag(SYSTEM_ID, "tecJuntos");
      if (!juntos || (juntos.round !== round()) || !juntos.allies.includes(actor.uuid)) continue;
      const next = r.hit ? { ...juntos, last: actor.uuid, bonus: 2 } : ((juntos.last !== actor.uuid) ? { ...juntos, bonus: 0 } : juntos);
      await write(r.actor, { [`flags.${SYSTEM_ID}.tecJuntos`]: next });
    }
    // Alquimia: toxins and coatings on the weapon act on the hits
    await ALCHEMY_USES.onWeaponHits?.(actor, item, hits, auto);
    // Recuperar Postura: a miss with Impacto gives 3 Acurácia and 2 Bravura
    if ((cat === "impacto") && results.length && !hits.length && knows(actor, "impacto.recuperar-postura")) {
      await applyEffect(actor, "acuracia", 3, { source: actor, quiet: true });
      await applyEffect(actor, "bravura", 2, { source: actor, quiet: true });
      line("impacto.recuperar-postura", `${EFFECTS.acuracia.name} ×3, ${EFFECTS.bravura.name} ×2`);
    }
    // Finta do Pistoleiro: the last Aventureiro move of this turn
    if (knows(actor, "vetorial.aventureiro") && hits.length && (isWhip(item) || isGun(item))) {
      const last = stateOf(actor, "vetorial.aventureiro.finta");
      if (!last || (last.turn !== turnKey()) || !last.spent) await setState(actor, "vetorial.aventureiro.finta", { turn: turnKey(), kind: isWhip(item) ? "chicote" : "disparo", spent: last?.turn === turnKey() ? !!last.spent : false });
    }
    info.lassoes = hits.filter(r => r.lasso).map(r => r.uuid);
  });

  /* ---------- Reaction buttons on the attack card ---------- */
  onTrigger("attackReactions", (html, attacker, results, info) => {
    let out = html;
    const item = info.item;
    if (!item) return out;
    const cat = catOf(item);
    const opts = info.opts ?? {};
    const aTok = myTok(attacker);
    const crit = isCritHit(info.crit);
    const add = s => { out += s; };
    for (const r of results) {
      if (r.blocked || !r.actor) continue;
      const tTok = tokenOfActor(r.actor);
      const data = { target: r.actor.uuid, key: "" };
      // The attacker's
      if (r.hit) {
        if ((cat === "laminas") && knows(attacker, "laminas.corte-duplo") && !opts.extra && !info.opportunity) add(btn("doubleCut", `${nameOf(attacker, "laminas.corte-duplo")} → ${r.name}`, attacker, data, "fa-khanda"));
        if ((cat === "hastes") && knows(attacker, "hastes.volante")) add(btn("vault", `${nameOf(attacker, "hastes.volante")} → ${r.name}`, attacker, data, "fa-person-running"));
        if ((cat === "hastes") && opts.technique !== "hastes.intercepcao" && (info.man?.tec?.obliquo || false)) add(btn("oblique", `${nameOf(attacker, "hastes.passo-obliquo")}: ${T("swap")}`, attacker, { ...data, swap: 1 }, "fa-right-left"));
        if (info.man?.tec?.carga) add(btn("pushOne", `${nameOf(attacker, "hastes.carga")}: ${T("push1")} ${r.name}`, attacker, { ...data, key: "hastes.carga", n: 1 }, "fa-arrow-right"));
        if (isWhip(item) && (info.lassoes ?? []).includes(r.uuid)) add(btn("lasso", `${T("lasso")} ${r.name}`, attacker, { ...data, n: 1 }, "fa-gopuram"));
        if (knows(attacker, "vetorial.aventureiro") && (stateOf(attacker, "vetorial.aventureiro.finta")?.turn === turnKey()) && !stateOf(attacker, "vetorial.aventureiro.finta").spent) {
          if (isGun(item)) add(btn("feintRoll", L("GM.Class.feintRoll"), attacker, data, "fa-person-running"));
          if (isWhip(item)) add(btn("feintVault", `${L("GM.Class.feintVault")} ${r.name}`, attacker, data, "fa-person-falling"));
        }
        if ((cat === "vetorial") && knows(attacker, "vetorial.marca-do-atirador")) add(btn("mark", `${nameOf(attacker, "vetorial.marca-do-atirador")} → ${r.name}`, attacker, data, "fa-crosshairs"));
        if ((cat === "impacto") && knows(attacker, "impacto.abalo-sismico")) add(btn("quake", `${nameOf(attacker, "impacto.abalo-sismico")} → ${r.name}`, attacker, data, "fa-house-crack"));
        if ((cat === "impacto") && knows(attacker, "impacto.devastador")) add(btn("brute", `${T("bruteTitle")} +1 → ${r.name}`, attacker, { ...data, repeat: 1 }, "fa-hand-back-fist"));
        if (knows(attacker, "movimentacao.passo-de-combate")) add(btn("step", nameOf(attacker, "movimentacao.passo-de-combate"), attacker, { key: "movimentacao.passo-de-combate", n: 2 }, "fa-shoe-prints"));
        if (isMelee(item) && knows(attacker, "fe.paladino") && profane(r.actor)) add(btn("divine", `${T("divineTitle")} → ${r.name}`, attacker, data, "fa-sun"));
        if (knows(attacker, "fe.expurgar") && profane(r.actor)) add(btn("purge", `${nameOf(attacker, "fe.expurgar")} → ${r.name}`, attacker, data, "fa-hand-sparkles"));
        if (isMelee(item) && knows(attacker, "subterfugio.das-sombras") && (has(r.actor, "desavisado") || has(attacker, "invisivel"))) add(btn("shadow", `${nameOf(attacker, "subterfugio.das-sombras")} → ${r.name}`, attacker, data, "fa-user-ninja"));
        if ((cat === "escudos") && knows(attacker, "escudos.apartar")) add(btn("part", `${nameOf(attacker, "escudos.apartar")}: ${T("push1")} ${r.name}`, attacker, { ...data, key: "escudos.apartar", n: 1 }, "fa-arrow-right"));
        for (const lead of game.actors.filter(a => knows(a, "animais.alfa") && (stateOf(a, "animais.alfa.presa")?.armed === r.actor.uuid))) {
          if ((lead === attacker) || beastsOf(lead).includes(attacker)) add(btn("hunt", `${T("huntTitle")} (1 PEV)`, lead, data, "fa-paw"));
        }
        if ((cat === "vetorial") && knows(attacker, "vetorial.ricochete") && !opts.extra) add(btn("ricochet", `${nameOf(attacker, "vetorial.ricochete")} (${r.name})`, attacker, data, "fa-arrows-split-up-and-left"));
      } else {
        if ((cat === "impacto") && knows(attacker, "impacto.forcar-a-barra") && ((r.defesa - r.total) < 5)) add(btn("force", `${nameOf(attacker, "impacto.forcar-a-barra")} → ${r.name}`, attacker, data, "fa-weight-hanging"));
      }
      // The target's
      if (!r.hit) {
        if (isMelee(item) && knows(r.actor, "laminas.passo-do-duelista")) add(btn("step", `${nameOf(r.actor, "laminas.passo-do-duelista")} (${r.name})`, r.actor, { key: "laminas.passo-do-duelista", n: 1 }, "fa-shoe-prints"));
        if (isMelee(item) && aTok && tTok && adjacent(aTok, tTok) && knows(r.actor, "laminas.riposte")) add(btn("riposte", `${nameOf(r.actor, "laminas.riposte")} (${r.name})`, r.actor, { target: attacker.uuid }, "fa-reply"));
        if (knows(r.actor, "movimentacao.rolamento")) add(btn("step", `${nameOf(r.actor, "movimentacao.rolamento")} (${r.name})`, r.actor, { key: "movimentacao.rolamento", n: 1 }, "fa-shoe-prints"));
        if (knows(r.actor, "movimentacao.passo-evasivo")) add(btn("step", `${nameOf(r.actor, "movimentacao.passo-evasivo")} (${r.name})`, r.actor, { key: "movimentacao.passo-evasivo", n: 1 }, "fa-shoe-prints"));
      }
      if ((reachOf(item) < 3) && knows(r.actor, "vetorial.recuo-estrategico")) add(btn("step", `${nameOf(r.actor, "vetorial.recuo-estrategico")} (${r.name})`, r.actor, { key: "vetorial.recuo-estrategico", target: attacker.uuid }, "fa-person-walking-arrow-loop-left"));
      // The neighbours' (only while the damage is still to come)
      if (r.hit && tTok) {
        if (!crit && (cat === "hastes" || cat === "vetorial") && knows(r.actor, "escudos.cobertura")) add(btn("cover", `${nameOf(r.actor, "escudos.cobertura")} (${r.name})`, r.actor, data, "fa-shield"));
        for (const t of sceneTokens()) {
          const a = tokActor(t);
          if (!a || (a === r.actor) || (a === attacker) || !friendly(t, tTok)) continue;
          if (adjacent(t, tTok) && knows(a, "escudos.centuriao") && !crit) add(btn("legion", `${T("legionTitle")}: ${a.name} → ${r.name}`, a, { key: flagKey(r.uuid), name: r.name, target: r.actor.uuid }, "fa-shield-halved"));
          if (!crit && adjacent(t, tTok) && (cat === "hastes" || cat === "vetorial") && knows(a, "escudos.cobertura")) add(btn("cover", `${nameOf(a, "escudos.cobertura")}: ${a.name} → ${r.name}`, a, data, "fa-shield"));
          if (!crit && (squares(t, tTok) <= 6) && knows(a, "fe.oraculo")) add(btn("warn", `${T("warnTitle")}: ${a.name} → ${r.name}`, a, data, "fa-eye"));
          if (!crit && (squares(t, tTok) <= 4) && knows(a, "fe.druida")) add(btn("cocoon", `${T("cocoonTitle")}: ${a.name} → ${r.name}`, a, data, "fa-leaf"));
        }
        if (!crit && knows(r.actor, "fe.druida")) add(btn("cocoon", `${T("cocoonTitle")} (${r.name})`, r.actor, data, "fa-leaf"));
      }
      // Herói: the Princesa attacked
      for (const hero of game.actors.filter(a => knows(a, "escudos.heroi") && (stateOf(a, "escudos.heroi.princesa")?.armed === r.actor.uuid))) {
        add(btn("rescue", `${T("rescueTitle")}: ${hero.name} → ${r.name}`, hero, data, "fa-crown"));
      }
    }
    return out;
  });

  /* ---------- Tests: Pequena Prece and Profecia ---------- */
  onTrigger("rollButtons", (html, actor, kindOf) => {
    if (!["test", "attack", "magic"].includes(kindOf)) return html;
    const tok = myTok(actor);
    let out = html;
    for (const a of game.actors.filter(x => knows(x, "fe.pequena-prece") || knows(x, "fe.oraculo"))) {
      const at = myTok(a);
      const ally = (a === actor) || (tok && at && friendly(tok, at));
      if (knows(a, "fe.pequena-prece") && ally && (a !== actor)) out += btn("prayer", `${nameOf(a, "fe.pequena-prece")} +1 (${a.name})`, a, {}, "fa-hands-praying");
      const dice = stateOf(a, "fe.oraculo.profecia")?.dice ?? [];
      if (!dice.length || (tok && at && (a !== actor) && (squares(tok, at) > 6))) continue;
      dice.forEach((d, i) => { out += btn("prophecy", `${T("prophecy")} ${ally ? "+" : "−"}${d} (${a.name})`, a, { v: d, sign: ally ? 1 : -1, key: `p${i}` }, "fa-eye"); });
    }
    return out;
  });

  /* ---------- Damage taken ---------- */
  onTrigger("damageIn", async (dmg, actor, ctx) => {
    if (!dmg) return dmg;
    const lines = [];
    const weapon = ctx.source === "weapon";
    const melee = weapon && ((ctx.reach ?? 1) <= 2) && !/vetorial|arco|besta|pistola|rifle/i.test(ctx.weaponTipo ?? "");
    // Aparar: a melee hit is lowered by half the Agilidade, holding a shield
    if (melee && !ctx.crit && knows(actor, "escudos.aparar") && wieldsShield(actor)) {
      const n = Math.floor(attributeValue(actor, "agilidade") / 2);
      if (n > 0) { dmg = Math.max(0, dmg - n); lines.push(T("parried", { name: who(actor), n })); }
    }
    // Instinto Protetor: the partner next to it takes the edge off (−2, −4 mounted)
    if (weapon && !ctx.crit && knows(actor, "animais.instinto-protetor")) {
      const beast = partnerOf(actor);
      const bt = beast ? tokenOfActor(beast) : null;
      const mt = tokenOfActor(actor);
      if (bt && mt && adjacent(bt, mt)) {
        const n = has(actor, "montado") ? 4 : 2;
        dmg = Math.max(0, dmg - n);
        lines.push(T("protectiveInstinct", { name: who(beast), n }));
      }
    }
    // Casulo Silvestre: −2d6 on the next damage; brought to 0, both gain 1 Mana
    const cocoon = actor.getFlag(SYSTEM_ID, "tecCasulo");
    if (cocoon && !ctx.crit) {
      await write(actor, { [`flags.${SYSTEM_ID}.-=tecCasulo`]: null });
      const n = (await new Roll("2d6").evaluate()).total;
      dmg = Math.max(0, dmg - n);
      lines.push(T("cocoonAbsorb", { name: who(actor), n }));
      if (!dmg) {
        await gainMana(actor);
        const druid = fromUuidSync(cocoon);
        if (druid && (druid !== actor)) await gainMana(druid);
      }
    }
    // Santuário: allies inside take 5 less direct damage
    if (ctx.direct !== false) {
      const mt = tokenOfActor(actor);
      const z = mt && zones().find(x => (x.kind === "santuario") && (x.disposition === mt.disposition) && covers(mt, zoneCells(x)));
      if (z) { dmg = Math.max(0, dmg - 5); lines.push(T("sanctuaryShield", { name: who(actor) })); }
    }
    // Ouvido Treinado: one die less of a sonic technique
    if (ctx.performatica && knows(actor, "performatica.ouvido-treinado")) {
      const n = (await new Roll("1d8").evaluate()).total;
      dmg = Math.max(0, dmg - n);
      lines.push(T("trainedEar", { name: who(actor), n }));
    }
    // Paladino · Devoção: the protector takes half
    if (dmg > 1 && !ctx.devotion && !ctx.crit) {
      for (const pal of game.actors.filter(a => knows(a, "fe.paladino") && (stateOf(a, "fe.paladino.devocao")?.armed === actor.uuid))) {
        if (pal.system.energia.value <= 0) continue;
        const half = Math.floor(dmg / 2);
        dmg -= half;
        await applyDamage(pal, half, { source: "other", type: ctx.type, devotion: true, ignoreRD: true, quiet: true });
        lines.push(T("devotionTook", { name: who(pal), n: half, other: who(actor) }));
        break;
      }
    }
    if (lines.length) await report(lines, L("GM.Mastery.label"));
    return dmg;
  });

  onTrigger("damaged", async (actor, dmg, ctx) => {
    const attacker = ctx.attacker ?? null;
    const tipo = ctx.weaponTipo ?? "";
    const impact = (ctx.source === "weapon") && (catOf({ system: { tipo }, name: "" }) === "impacto");
    const tok = tokenOfActor(actor);
    if (dmg > 0 && attacker && impact) {
      if (knows(attacker, "impacto.contramestre")) await applyEffect(actor, "fragil", 2, { source: attacker, token: tok, quiet: true });
      if (knows(attacker, "impacto.peso-implacavel")) await applyEffect(actor, "lentidao", 1, { source: attacker, token: tok, resist: "corpo", dc: dcOf(attacker) });
    }
    // Disparo Calculado: hurt while aiming, the aim is lost
    if (dmg > 0 && armed(actor, "vetorial.disparo-calculado")) {
      await disarm(actor, "vetorial.disparo-calculado");
      await report([T("calcLost", { name: who(actor) })], nameOf(actor, "vetorial.disparo-calculado"));
    }
    // Fallen: Heróis Nunca Morrem (a test next to the hero) or Ninguém Fica para Trás (offered)
    if (((ctx.energia ?? 1) <= 0) && tok && !ctx.devotion) await fallen(actor, tok, dmg);
  });

  onTrigger("effectLanded", async (target, id) => {
    if ((EFFECTS[id]?.kind === "neg") && armed(target, "vetorial.disparo-calculado")) {
      await disarm(target, "vetorial.disparo-calculado");
      await report([T("calcLost", { name: who(target) })], nameOf(target, "vetorial.disparo-calculado"));
    }
  });

  /* ---------- Resistance and tests ---------- */
  onTrigger("resistBonus", async (bonus, actor, kindOf, id, ctx = {}) => {
    if ((id === "derrubado" || id === "push") && knows(actor, "impacto.base-firme")) bonus += 3;
    if ((id === "derrubado") && has(actor, "montado") && knows(actor, "animais.montaria-confiavel")) bonus += 2;
    if (ctx.performatica && knows(actor, "performatica.ouvido-treinado")) bonus += 2;
    if ((kindOf === "mente") && armed(actor, "influencia.nao-caio-nessa")) {
      await disarm(actor, "influencia.nao-caio-nessa");
      bonus += 5;
    }
    const order = actor.getFlag(SYSTEM_ID, "tecOrdem");
    if (order) {
      await write(actor, { [`flags.${SYSTEM_ID}.-=tecOrdem`]: null });
      bonus += order;
    }
    return bonus;
  });
  onTrigger("testMods", async (mods, actor) => {
    const order = actor.getFlag(SYSTEM_ID, "tecOrdem");
    if (order) {
      await write(actor, { [`flags.${SYSTEM_ID}.-=tecOrdem`]: null });
      mods.bonus += order;
      mods.notes.push(`${T("orderName")}: +${order}`);
    }
    if (armed(actor, "influencia.nao-caio-nessa")) {
      await disarm(actor, "influencia.nao-caio-nessa");
      mods.bonus += 5;
      mods.notes.push(`${nameOf(actor, "influencia.nao-caio-nessa")}: +5`);
    }
    return mods;
  });
  // Contramestre · Resposta Imediata: a foe next to it fails a test
  onTrigger("testFailed", async (target, kindOf, id) => {
    const tt = tokenOfActor(target);
    if (!tt) return;
    for (const t of sceneTokens()) {
      const a = tokActor(t);
      if (!a || !hostile(t, tt) || !adjacent(t, tt) || !knows(a, "impacto.contramestre")) continue;
      await offer(a, "impacto.contramestre", T("counterOffer", { name: who(target) }), btn("opportunity", T("aoo"), a, { target: target.uuid, key: "impacto.contramestre", cat: "impacto" }, "fa-hand-fist"));
    }
  });

  /* ---------- Spells ---------- */
  onTrigger("castMods", async (mods, actor, item) => {
    // Campo de Supressão: +2 on the difficulty of foes within 3 of a Templário
    const tok = myTok(actor);
    if (tok) {
      for (const t of sceneTokens()) {
        const a = tokActor(t);
        if (a && hostile(t, tok) && (squares(t, tok) <= 3) && stateOf(a, "escudos.templario.campo")?.armed && (mods.dificuldade > 0)) {
          mods.dificuldade += 2;
          mods.notes.push(`${T("fieldName")}: +2`);
          break;
        }
      }
    }
    // Hidromante: Condensação Glacial (+1 die, 1 Geladura) or Vaporização Sublime (a mist of 3 Ofuscado) on a water spell
    if ((item.system.arcano === "agua") && knows(actor, "criacao.hidromante")) {
      const pick = await choose(nameOf(actor, "criacao.hidromante"), [{ value: "", label: T("none") }, { value: "condensacao", label: T("condensation") }, { value: "vaporizacao", label: T("vaporization") }]);
      if (pick === "condensacao" && await payResources(actor, 2, T("condensation"))) {
        if (!mods.fio) mods.fio = "carmesim";
        await write(actor, { [`flags.${SYSTEM_ID}.tecCondensacao`]: true });
        mods.notes.push(T("condensationOn"));
      }
      if (pick === "vaporizacao" && await payResources(actor, 3, T("vaporization"))) {
        await write(actor, { [`flags.${SYSTEM_ID}.tecVapor`]: true });
        mods.notes.push(T("vaporizationOn"));
      }
    }
    return mods;
  });
  onTrigger("cast", async (actor, item) => {
    const tok = myTok(actor);
    // Vaporização Sublime: a mist on the spell's area (3×3 around the target or the caster): 3 Ofuscado to those inside
    if (actor.getFlag(SYSTEM_ID, "tecVapor")) {
      await write(actor, { [`flags.${SYSTEM_ID}.-=tecVapor`]: null });
      const center = firstTarget() ?? tok;
      const n = Number(String(item.system.alcance ?? "").match(/(\d+)\s*[x×]\s*\d+/i)?.[1] ?? 3);
      if (center) {
        const rect = boxAround(center, n);
        const lines = [];
        for (const t of sceneTokens().filter(x => covers(x, [...Array(rect.w * rect.h)].map((_, i) => ({ c: rect.c0 + (i % rect.w), r: rect.r0 + Math.floor(i / rect.w) }))))) {
          await applyEffect(tokActor(t), "ofuscado", 3, { source: actor, token: t, quiet: true });
          lines.push(who(tokActor(t)));
        }
        await report([T("mist", { names: lines.join(", ") || "—" })], T("vaporization"));
      }
    }
    // Interrupção Brutal: foes in reach of an Impacto weapon may strike the caster
    if (tok) {
      for (const t of sceneTokens()) {
        const a = tokActor(t);
        if (!a || !hostile(t, tok) || !knows(a, "impacto.interrupcao-brutal")) continue;
        const w = weaponsOf(a, "impacto")[0];
        if (!w || (squares(t, tok) > reachOf(w))) continue;
        await offer(a, "impacto.interrupcao-brutal", T("interruptOffer", { name: who(actor), spell: escape(item.name) }), btn("opportunity", T("aoo"), a, { target: actor.uuid, key: "impacto.interrupcao-brutal", cat: "impacto" }, "fa-hand-fist"));
      }
    }
  });
  // Condensação Glacial: the water spell's damage freezes (1 Geladura) until the caster acts again
  onTrigger("damaged", async (actor, dmg, ctx) => {
    const caster = ctx.attacker;
    if (dmg > 0 && caster && (ctx.source === "spell") && (ctx.arcano === "agua") && caster.getFlag?.(SYSTEM_ID, "tecCondensacao")) {
      await applyEffect(actor, "geladura", 1, { source: caster, quiet: true });
    }
  });
  onTrigger("action", async (actor, kindOf, info) => {
    if (actor.getFlag(SYSTEM_ID, "tecCondensacao") && kindOf !== "spell") await write(actor, { [`flags.${SYSTEM_ID}.-=tecCondensacao`]: null });
    // Defesa Elefante: the Postura Defensiva gives the user and adjacent allies 2 Fortificar
    if ((kindOf === "maneuver") && /postura defensiva/i.test(plain(info.item?.name)) && knows(actor, "escudos.defesa-elefante")) {
      const tok = myTok(actor);
      const list = [actor, ...(tok ? sceneTokens().filter(t => friendly(tok, t) && adjacent(tok, t)).map(tokActor) : [])];
      for (const a of new Set(list)) await applyEffect(a, "fortificar", 2, { source: actor, quiet: true });
      await report([T("elephant", { names: [...new Set(list)].map(who).join(", ") })], nameOf(actor, "escudos.defesa-elefante"));
    }
  });

  /* ---------- Movement ---------- */
  Hooks.on("canvasReady", () => WALK.clear());
  Hooks.on("moveToken", (doc, movement, operation) => {
    trackMove(doc, movement, operation);
    if (game.users.activeGM?.isSelf !== true) return;
    afterMove(doc, movement, operation);
  });

  /* ---------- Rounds and combats ---------- */
  onTrigger("roundStart", async combat => {
    const r = combat.round;
    for (const t of sceneTokens()) {
      const a = tokActor(t);
      if (!a) continue;
      // Stacks given until the next turn
      const temp = a.getFlag(SYSTEM_ID, "tecTemp");
      if (temp?.length) {
        const keep = [];
        for (const g of temp) {
          if (g.round >= r) { keep.push(g); continue; }
          const left = Math.max(0, (effectStacks(a)[g.id] ?? 0) - Math.max(0, g.n - 1));
          await setStacks(a, g.id, left);
        }
        await a.update({ [`flags.${SYSTEM_ID}.tecTemp`]: keep });
      }
      // Legião: the Fortificar of the round goes at the maintenance
      const leg = stateOf(a, "escudos.centuriao.legiao");
      if (leg?.given) {
        await setStacks(a, "fortificar", Math.max(0, (effectStacks(a).fortificar ?? 0) - Math.max(0, leg.given - 1)));
        await clearState(a, "escudos.centuriao.legiao");
      }
      // Melodia Cativante: the distraction lasts until the next round
      const distracted = a.getFlag(SYSTEM_ID, "tecDistraido");
      if ((distracted !== undefined) && (distracted < r)) {
        await setStacks(a, "desavisado", 0);
        await a.unsetFlag(SYSTEM_ID, "tecDistraido");
      }
      // Forma Selvagem: 3 rounds
      const shape = stateOf(a, "fe.druida.forma")?.armed;
      if (shape && (r >= shape)) {
        await clearState(a, "fe.druida.forma");
        await report([T("shapeEnds", { name: who(a) })], nameOf(a, "fe.druida"));
      }
      // Passo Fantasma: offered at the maintenance
      if (knows(a, "movimentacao.passo-fantasma")) await offer(a, "movimentacao.passo-fantasma", T("phantomOffer"), btn("phantom", nameOf(a, "movimentacao.passo-fantasma"), a, { key: "phantom" }, "fa-ghost"));
      for (const key of ["movimentacao.predacao", "movimentacao.esgueirar", "subterfugio.emboscada", "conhecimento.erudito", "conhecimento.mecanicista"]) {
        if (!knows(a, key)) continue;
        const at = tokenOfActor(a);
        if ((key === "movimentacao.predacao") && at && sceneTokens().some(t => hostile(at, t) && adjacent(at, t))) continue;
        await offer(a, key, T("offerTec"), btn("useTec", nameOf(a, key), a, { key }, "fa-star"));
      }
      // Alfa: two of its animals next to the Presa intimidate it (2 Quebrado, once a round)
      await preyCheck(a);
    }
  });
  Hooks.on("updateCombat", async (combat, changed) => {
    if ((game.users.activeGM?.isSelf !== true) || !("turn" in changed || "round" in changed)) return;
    // Ninguém Fica para Trás: at the end of the turn the ally falls back if not healed
    for (const t of sceneTokens()) {
      const a = tokActor(t);
      const f = a?.getFlag(SYSTEM_ID, "tecNinguem");
      if (!f || (f.turn === turnKey())) continue;
      await a.unsetFlag(SYSTEM_ID, "tecNinguem");
      if (a.system.energia.value <= 1) await a.update({ "system.energia.value": f.was });
    }
  });
  onTrigger("combatStart", async combat => {
    for (const c of combat.combatants) {
      const a = c.actor;
      if (!a || (a.type !== "character")) continue;
      if (knows(a, "subterfugio.emboscada")) await offer(a, "subterfugio.emboscada", T("offerTec"), btn("useTec", nameOf(a, "subterfugio.emboscada"), a, { key: "subterfugio.emboscada" }, "fa-user-ninja"));
      // Devastador · Durão: 10 Barreira
      if (knows(a, "impacto.devastador")) {
        await applyBarrier(a, 10, { source: "ability" });
        await report([T("tough", { name: who(a) })], nameOf(a, "impacto.devastador"));
      }
    }
    // Herói · Valhacouto Amarante: the allies of each hero (not the hero) get a barrier of its Resiliência (at least 5); heroes do not stack
    const given = new Map();
    for (const c of combat.combatants) {
      const hero = c.actor;
      if (!hero || !knows(hero, "escudos.heroi") || !c.token) continue;
      const n = Math.max(5, attributeValue(hero, "resiliencia"));
      for (const o of combat.combatants) {
        if (!o.actor || (o.actor === hero) || !o.token || (o.token.disposition !== c.token.disposition)) continue;
        given.set(o.actor, Math.max(given.get(o.actor) ?? 0, n));
      }
    }
    for (const [a, n] of given) await applyBarrier(a, n, { source: "ability" });
    if (given.size) await report([T("haven", { n: given.size })], T("havenTitle"));
  });
  onTrigger("combatEnd", async combat => {
    for (const c of combat.combatants) {
      const a = c.actor;
      if (!a) continue;
      const tec = a.getFlag(SYSTEM_ID, "tec") ?? {};
      const drop = {};
      for (const k of ["vetorial_franco-atirador_postura", "escudos_heroi_princesa", "escudos_templario_campo", "vetorial_atirador-de-elite_foco", "fe_oraculo_profecia", "fe_druida_forma", "escudos_centuriao_legiao"]) {
        if (tec[k]) drop[`flags.${SYSTEM_ID}.tec.-=${k}`] = null;
      }
      for (const f of ["tecTemp", "tecMuralha", "tecMarca", "tecJuntos", "tecCoordD", "tecCacada", "tecAtacado", "tecDistraido", "tecNinguem", "tecCasulo"]) if (a.getFlag(SYSTEM_ID, f) !== undefined) drop[`flags.${SYSTEM_ID}.-=${f}`] = null;
      if (!foundry.utils.isEmpty(drop)) await a.update(drop);
    }
  });
}

/** Someone fell: a hero next to it tests Corpo or Mente against the damage; an Autoridade nearby may hold it up. */
async function fallen(actor, tok, dmg) {
  for (const t of sceneTokens()) {
    const hero = tokActor(t);
    if (!hero || (hero === actor) || !friendly(t, tok)) continue;
    if (adjacent(t, tok) && knows(hero, "fe.herois-nunca-morrem") && !used(hero, "fe.herois-nunca-morrem", "session")) {
      await markUsed(hero, "fe.herois-nunca-morrem", "session");
      const attr = (attributeValue(hero, "corpo") >= attributeValue(hero, "mente")) ? "corpo" : "mente";
      const roll = await new Roll(`3d6 + ${attributeValue(hero, attr)}`).evaluate();
      await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: hero }), flavor: `<span class="gm-flavor">${escape(nameOf(hero, "fe.herois-nunca-morrem"))} — ${L(`GM.Derived.${attr}`)} vs ${dmg}</span>` });
      if (roll.total >= dmg) {
        await write(actor, { "system.energia.value": 1 });
        await report([T("heroesNeverDie", { name: who(actor), hero: who(hero) })], nameOf(hero, "fe.herois-nunca-morrem"));
        return;
      }
    }
  }
  for (const t of sceneTokens()) {
    const lead = tokActor(t);
    if (!lead || (lead === actor) || !friendly(t, tok) || (squares(t, tok) > 6) || !knows(lead, "autoridade.ninguem-fica-para-tras")) continue;
    await offer(lead, "autoridade.ninguem-fica-para-tras", T("noOneOffer", { name: who(actor) }), btn("noOne", nameOf(lead, "autoridade.ninguem-fica-para-tras"), lead, { target: actor.uuid }, "fa-people-pulling"));
  }
}

/** Alfa: two of its animals next to the Presa give it 2 Quebrado (once a round). */
async function preyCheck(alfa) {
  const uuid = stateOf(alfa, "animais.alfa.presa")?.armed;
  if (!uuid || !knows(alfa, "animais.alfa")) return;
  const prey = fromUuidSync(uuid);
  const pt = prey ? tokenOfActor(prey) : null;
  if (!pt || used(alfa, "animais.alfa.quebra", "round")) return;
  const near = beastsOf(alfa).filter(b => { const bt = tokenOfActor(b); return bt && adjacent(bt, pt); });
  if (near.length < 2) return;
  await markUsed(alfa, "animais.alfa.quebra", "round");
  await applyEffect(prey, "quebrado", 2, { source: alfa, token: pt, quiet: true });
  await report([T("preyCornered", { name: who(prey) })], nameOf(alfa, "animais.alfa"));
}

/**
 * After a token moved (on the active GM): the stances it loses (Postura do Atirador, Foco Absoluto, Disparo
 * Calculado), the Presa cornered, and the reactions of those who see a foe walk into reach.
 */
async function afterMove(doc, movement, operation) {
  const mover = tokActor(doc);
  if (!mover) return;
  if (!operation?.gmForced) {
    if (stateOf(mover, "vetorial.franco-atirador.postura")?.armed) {
      await clearState(mover, "vetorial.franco-atirador.postura");
      await report([T("stanceEnds", { name: who(mover) })], nameOf(mover, "vetorial.franco-atirador"));
    }
    if (stateOf(mover, "vetorial.atirador-de-elite.foco")?.armed) await clearState(mover, "vetorial.atirador-de-elite.foco");
    if (armed(mover, "vetorial.disparo-calculado")) {
      await disarm(mover, "vetorial.disparo-calculado");
      await report([T("calcLost", { name: who(mover) })], nameOf(mover, "vetorial.disparo-calculado"));
    }
  }
  for (const a of game.actors.filter(x => knows(x, "animais.alfa"))) await preyCheck(a);
  if (operation?.gmForced) return;
  const o = movement?.origin ?? {};
  const before = { x: o.x ?? doc.x, y: o.y ?? doc.y };
  for (const t of sceneTokens()) {
    const a = tokActor(t);
    if (!a || (a === mover) || !hostile(t, doc) || (a.system.energia.value <= 0)) continue;
    const now = squares(t, doc);
    const was = squares(t, doc, null, before);
    const buttons = [];
    const hasteReach = Math.max(0, ...weaponsOf(a, "hastes").map(reachOf));
    const vetReach = Math.max(0, ...weaponsOf(a, "vetorial").map(reachOf));
    const data = { target: doc.uuid };
    if (knows(a, "hastes.bastione") && (now === 1) && (was > 1) && !used(a, "hastes.bastione", "round")) buttons.push(btn("sweep", T("sweep"), a, data, "fa-broom"));
    if (hasteReach && knows(a, "hastes.linha-intransponivel") && (was <= hasteReach) && (now <= hasteReach)) buttons.push(btn("line", nameOf(a, "hastes.linha-intransponivel"), a, data, "fa-grip-lines-vertical"));
    if (hasteReach && knows(a, "hastes.intercepcao") && (now <= hasteReach) && (was > hasteReach)) buttons.push(btn("intercept", nameOf(a, "hastes.intercepcao"), a, data, "fa-ban"));
    if (hasteReach && knows(a, "hastes.cacador") && (now <= hasteReach + 3) && !used(a, "hastes.cacador.interditar", "round")) buttons.push(btn("interdict", T("interdict"), a, data, "fa-road-barrier"));
    if (vetReach && knows(a, "vetorial.tiro-de-aviso") && (now <= vetReach) && !used(a, "vetorial.tiro-de-aviso", "round")) buttons.push(btn("warning", nameOf(a, "vetorial.tiro-de-aviso"), a, data, "fa-gun"));
    if (knows(a, "vetorial.salto-mortal") && (now === 1) && (was > 1)) buttons.push(btn("leap", nameOf(a, "vetorial.salto-mortal"), a, data, "fa-person-falling"));
    if (buttons.length) await offer(a, null, T("walkOffer", { name: who(mover) }), buttons.join(""), { mover: doc.uuid });
  }
}
/** Venenário · Sangue Contaminado. */
OPS.tainted = async (message, button, me) => taintedBlood(me, fromUuidSync(button.dataset.target));

/** Interditar from a movement card. */
OPS.interdict = async (message, button, me) => {
  const tok = tokOfUuid(button.dataset.target);
  if (!tok) return false;
  if (used(me, "hastes.cacador.interditar", "round")) { ui.notifications.warn(T("oncePerRound", { name: T("interdict") })); return false; }
  await markUsed(me, "hastes.cacador.interditar", "round");
  const r = await contest(me, tok, T("interdict"), "stop");
  if (r.failed) await stopMove(me, tokActor(tok), tok);
  return report([T(r.failed ? "stopped" : "notStopped", { name: who(tokActor(tok)) })], T("interdict"));
};

/** The techniques of a character for the sheet: usable ones on the Ficha strip, every one in the Maestria tab. */
export function techniquesView(actor) {
  return techniques(actor).map(item => {
    const key = keyOf(item);
    const s = key ? (actor.getFlag(SYSTEM_ID, "tec") ?? {}) : {};
    const armedNow = key && Object.entries(s).some(([k, v]) => k.startsWith(fk(key)) && v?.armed);
    // A Mana technique shows always, but greyed out without the weapon of its kind in hand (or its durability)
    const art = item.getFlag(SYSTEM_ID, "magia") ? (CONFIG.GM?.artReady?.(actor, item) ?? { ok: true }) : null;
    return {
      art: !!art, ready: art ? art.ok : true, why: art?.why ?? "",
      id: item.id, name: item.name, key, usable: usable(item), armed: !!armedNow, cost: item.system.custo || 0,
      costLabel: art ? (item.system.custo ? `${item.system.custo} Dur` : "") : item.system.custo ? `${item.system.custo}${item.system.recurso === "recurso" ? "R" : ""}` : "",
      kind: item.system.tipo, kindLabel: TECHNIQUE_KINDS[item.system.tipo] ?? "", tip: item.system.descricao ?? "",
      active: ["tecnica", "acao", "musical", "especializacao", "reacao"].concat(key ? [] : ["passiva", ""]).includes(item.system.tipo) && usable(item)
    };
  });
}

/** For the console and macros. */
export const masteryList = () => Object.keys(MASTERY);
/** What module/classes.mjs builds on. */
export const TOOLS = {
  OPS, T, arm, armed, btn, beastsOf, card, clearState, dcOf, def, disarm, firstTarget, friendly, hostile, isGun, isWhip, knows, markUsed, mechanist, myTok,
  nameOf, narrative, offer, partnerOf, pay, payPEV, pickCellNear, pickPartner, plain, profane, report, resist, round, roundKey, scribe, setState, size, stateOf,
  targetsNow, techOf, techniques, tokActor, tokOfUuid, turnKey, used, userRoll, weaponsOf, who
};
export { CAT_NAME, walkOf };
