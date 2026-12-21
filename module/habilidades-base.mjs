/**
 * The ground the abilities of the sheets stand on: who has what, asking and moving, and the click that does what a text
 * says. The abilities themselves are in habilidades-lista.mjs; the moments they answer to, in habilidades.mjs.
 */
import { SYSTEM_ID } from "./config.mjs";
import { effectStacks } from "./data.mjs";
import { CHAT_ACTIONS, EFFECTS, applyDamage, applyEffect, applyHealing, beginAction, report, resist, setStacks, spendMana, write } from "./effects.mjs";
import { allies, foes, squares } from "./grid.mjs";
import { askOwner } from "./combat.mjs";
import { attributeValue, castMagic, reachOf, reachSet, resolveFormula, rollAttack, tokenOfActor } from "./rolls.mjs";
import { boxAround, cellOf, coneFrom, covers, pickArea, rectCells, sceneTokens, squaresToCell, tokensOn } from "./spell-engine.mjs";
import { TOOLS, catOf, keyOf } from "./masteries.mjs";
import { abilityKey, effectReader, readAbility } from "./habilidades-data.mjs";

export const { payPEV, pickCellNear } = TOOLS;
export const L = key => game.i18n.localize(key);
export const F = (key, data) => game.i18n.format(key, data);
/** The texts of this feature (GM.Hab). */
export const H = (key, data) => (data ? F(`GM.Hab.${key}`, data) : L(`GM.Hab.${key}`));
export const escape = s => foundry.utils.escapeHTML(String(s ?? ""));
export const who = actor => `<strong>${escape(actor?.name ?? "—")}</strong>`;
export const plain = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
export const has = (actor, id) => effectStacks(actor)[id] ?? 0;
export const size = () => canvas.grid.size;
export const round = () => (game.combat?.started ? game.combat.round : 0);
export const roundKey = () => (game.combat?.started ? `${game.combat.id}.${game.combat.round}` : "free");
export const dice = async formula => (await new Roll(String(formula)).evaluate()).total;
export const random = list => list[Math.floor(Math.random() * list.length)];
export const alive = actor => (actor?.system?.energia?.value ?? 0) > 0;
export const statusOf = e => [...(e.statuses ?? [])][0];

/* -------------------------------------------- */
/*  Who has what                                */
/* -------------------------------------------- */

/** key → { use, mods, attack, defend, attackMods, hits, damageIn, damaged, kill, round, start, cast, … }. */
export const ABILITY = {};
export const def = (keys, spec) => { for (const k of [].concat(keys)) ABILITY[k] = spec; };

/** The key of an ability item, or null when it is a technique of the Maestria. */
export function habKey(item) {
  if (item?.type !== "tecnica") return null;
  const chave = String(item.system?.chave ?? "");
  if (chave.startsWith("criatura.")) return chave.slice(9);
  if (chave || item.flags?.[SYSTEM_ID]?.magia || keyOf(item)) return null;
  return abilityKey(item.name);
}
/** The abilities of a character, one of each: [{ key, item }]. */
export function habsOf(actor) {
  const out = new Map();
  for (const item of actor?.items ?? []) {
    const key = habKey(item);
    if (key && !out.has(key)) out.set(key, item);
  }
  return [...out].map(([key, item]) => ({ key, item }));
}
export const hab = (actor, key) => habsOf(actor).find(h => h.key === key)?.item ?? null;

let reader = null;
const read = text => (reader ??= effectReader(EFFECTS))(text);
const readCache = new Map();
/** What an ability's text gives the engine (kept by text). */
export function textOf(item) {
  const t = String(item.system?.descricao ?? "");
  if (!readCache.has(t)) readCache.set(t, readAbility(t, read));
  return readCache.get(t);
}
export const costOf = item => Number(item?.system?.custo ?? 0) || 0;
/** Does its text say this (no accents)? */
export const says = (item, re) => re.test(plain(item.system.descricao));

/** State kept on the character for the fight: flags.fichaHab.<key>. */
const fk = key => key.replaceAll("-", "_");
export const stateOf = (actor, key) => actor?.getFlag(SYSTEM_ID, "fichaHab")?.[fk(key)] ?? null;
export const setState = (actor, key, value) => write(actor, { [`flags.${SYSTEM_ID}.fichaHab.${fk(key)}`]: value });
export const statePath = key => `flags.${SYSTEM_ID}.fichaHab.${fk(key)}`;
/** Once per round (or another scope): true when it was still free. */
export async function once(actor, key, scope = roundKey()) {
  if (stateOf(actor, key)?.vez === scope) return false;
  await setState(actor, key, { vez: scope });
  return true;
}

/** The tokens of the scene with an ability: [{ tok, actor, item }]. */
export const holders = key => sceneTokens().map(tok => ({ tok, actor: tok.actor, item: hab(tok.actor, key) })).filter(h => h.item && alive(h.actor));
export const near = (tok, n, test = () => true) => (tok ? sceneTokens().filter(t => (t !== tok) && (squares(tok, t) <= n) && test(t)) : []);
/** An "area of N" around a token: the N×N block of the spells, the token itself out of it. */
export const inArea = (tok, n, test = () => true) => (tok ? sceneTokens().filter(t => (t !== tok) && covers(t, rectCells(boxAround(tok, n))) && test(t)) : []);
export const friendsOf = tok => t => allies(tok, t);
export const foesOf = tok => t => foes(tok, t);
/** The difficulty of a test asked by an ability with no roll behind it. */
export const dcOf = (actor, test) => 10 + attributeValue(actor, (test === "corpo") ? "precisao" : "disciplina");

export const give = (me, target, id, n, { test = null, dc = null, tok = null } = {}) =>
  applyEffect(target, id, n, { source: me, sourceToken: tokenOfActor(me), token: tok ?? tokenOfActor(target), resist: test, dc: test ? (dc ?? dcOf(me, test)) : null, quiet: true, via: "habilidade" });
export const fxName = (id, n) => `${EFFECTS[id]?.name ?? id}${n > 1 ? ` ×${n}` : ""}`;
/** Lines under the ability's name in the chat. */
export const say = (item, lines) => report([].concat(lines).filter(Boolean), item.name);
export const gave = (actor, id, n) => H("receives", { name: who(actor), effect: fxName(id, n) });
export const namesOf = list => escape(list.map(t => t.name).join(", ") || "—");

/* -------------------------------------------- */
/*  Weapons                                     */
/* -------------------------------------------- */

const isBasicName = w => /b[aá]sico/i.test(w?.name ?? "");
export const weaponsOf = actor => (actor?.items ?? []).filter(i => (i.type === "arma") && i.system.dano && !i.getFlag(SYSTEM_ID, "quebrada") && !i.getFlag(SYSTEM_ID, "arremessada"));
/** Is this weapon the basic attack of the one who strikes? (A sheet with weapons called "Básico" has only those.) */
export const isBasic = (actor, weapon) => (weapon?.type === "arma") && (!weaponsOf(actor).some(isBasicName) || isBasicName(weapon));
/** The basic attack that reaches a foe (any, with no foe). */
export function basicFor(actor, foeTok) {
  const bare = w => (w.getFlag(SYSTEM_ID, "desarmado") ? 1 : 0);
  const list = weaponsOf(actor).sort((a, b) => (isBasicName(b) - isBasicName(a)) || (bare(a) - bare(b)));
  const mine = tokenOfActor(actor);
  if (!foeTok || !mine) return list[0] ?? null;
  const gap = squares(mine, foeTok);
  return list.find(w => reachSet(w).has(gap)) ?? null;
}
export const isMelee = item => (catOf(item) !== "vetorial") && (reachOf(item) <= 2);
export const isNatural = w => !!w && (!!w.flags?.[SYSTEM_ID]?.natural || /garra|mordida|presa|chifr|cauda|natura|punho|bico|casco|palma/i.test(`${w.name} ${w.system?.tipo ?? ""}`));
/** An extra basic attack that spends no action. */
export function strike(actor, foeTok, { label = "", noFx = false } = {}) {
  const w = basicFor(actor, foeTok);
  return w ? rollAttack(w, { free: true, targets: [foeTok], opportunity: false, label, noFx }) : null;
}

/* -------------------------------------------- */
/*  Asking and moving                           */
/* -------------------------------------------- */

const canPay = (actor, n) => !n || (actor.system.mana.value >= n);
const out = actor => ["inconsciente", "morto", "sono", "congelado", "desabilitado"].some(id => has(actor, id));
/** "… (N Mana)?", asked to who plays the creature; the Mana leaves on a yes. */
export async function askPay(actor, item, n, text) {
  if (!canPay(actor, n) || out(actor)) return false;
  if (!(await askOwner(actor, { title: `${item.name} — ${actor.name}`, text: n ? `${text} ${H("costs", { n })}` : text }))) return false;
  return n ? spendMana(actor, n) : true;
}
export const owners = actor => game.users.filter(u => u.isGM || actor?.testUserPermission(u, "OWNER")).map(u => u.id);
export const players = actor => owners(actor).filter(id => !game.users.get(id).isGM);
export const btn = (op, label, me, item, data = {}, icon = "fa-bolt") =>
  `<button type="button" data-gm-action="fichaHab" data-op="${op}" data-actor="${me.uuid}" data-item="${item.id}" ${Object.entries(data).map(([k, v]) => `data-${k}="${escape(v)}"`).join(" ")}><i class="fa-solid ${icon}"></i> ${escape(label)}</button>`;
/** A card whispered to who plays the creature, with what it may do now. */
export const offer = (me, item, text, buttons) => ChatMessage.create({
  speaker: ChatMessage.getSpeaker({ actor: me }), whisper: owners(me),
  content: `<div class="gm-card gm-card--auto gm-card--mastery"><header><img src="${escape(item.img)}" alt=""><div><small>${escape(me.name)}</small><h3>${escape(item.name)}</h3></div></header><p>${text}</p><div class="gm-card__buttons">${buttons}</div></div>`,
  flags: { [SYSTEM_ID]: { kind: "mastery", actorUuid: me.uuid } }
});
/** An extra basic attack on a foe it reaches. */
export const offerStrike = (me, item, foeTok, cost = 0) => ((canPay(me, cost) && !out(me) && basicFor(me, foeTok))
  ? offer(me, item, H("mayStrike", { foe: escape(foeTok.name) }), btn("strike", `${H("strike")} → ${foeTok.name}${cost ? ` (${cost} Mana)` : ""}`, me, item, { target: foeTok.uuid, cost }, "fa-khanda")) : null);
/** Some squares to a chosen cell (free: no attack of opportunity). */
export const offerMove = (me, item, n, { free = true } = {}) => offer(me, item, H("mayMove", { n }), btn("move", H("move", { n }), me, item, { n, free: free ? 1 : 0 }, "fa-shoe-prints"));
/** Some squares toward a foe. */
export const offerAdvance = (me, item, foeTok, n, { free = true, cost = 0 } = {}) => offer(me, item, H("mayAdvance", { foe: escape(foeTok.name), n }),
  btn("advance", `${H("advance")} → ${foeTok.name}${cost ? ` (${cost} Mana)` : ""}`, me, item, { n, free: free ? 1 : 0, cost, target: foeTok.uuid }, "fa-shoe-prints"));
/** Someone else moved to a chosen cell (an ally thrown, a foe led away). */
export const moveButton = (me, item, tok, n, free = true) => btn("move", `${tok.name} (${n})`, me, item, { n, free: free ? 1 : 0, mover: tok.uuid }, "fa-shoe-prints");

export const placeAt = (tok, cell, free = true) => write(tok, { x: cell.c * size(), y: cell.r * size() }, free ? { gmForced: true, animate: true } : { gmFree: true });
/** Is there a wall between two cells? */
const walled = (a, b) => {
  const p = c => ({ x: (c.c + 0.5) * size(), y: (c.r + 0.5) * size() });
  try { return !!CONFIG.Canvas.polygonBackends.move.testCollision(p(a), p(b), { type: "move", mode: "any" }); } catch (err) { return false; }
};
/** Walk up to n squares toward a foe by free squares (no wall crossed), as near as it gets. Returns the squares walked. */
export async function advance(tok, foeTok, n, free = true) {
  const w = Math.max(1, Math.round(tok.width)), h = Math.max(1, Math.round(tok.height));
  const taken = sceneTokens().filter(t => t !== tok);
  const fits = c => !taken.some(t => covers(t, rectCells({ c0: c.c, r0: c.r, w, h })));
  const far = c => squares(tok, foeTok, { x: c.c * size(), y: c.r * size() });
  const start = { ...cellOf(tok), s: 0 };
  let best = { ...start, d: far(start) };
  let edge = [start];
  const seen = new Set([`${start.c},${start.r}`]);
  while (edge.length) {
    const next = [];
    for (const at of edge) {
      const d = far(at);
      if ((d >= 1) && (d < best.d)) best = { ...at, d };
      if (at.s >= n) continue;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const to = { c: at.c + dc, r: at.r + dr, s: at.s + 1 };
        const k = `${to.c},${to.r}`;
        if (seen.has(k) || !fits(to) || walled(at, to)) continue;
        seen.add(k);
        next.push(to);
      }
    }
    edge = next;
  }
  if (!best.s) return 0;
  await placeAt(tok, best, free);
  return best.s;
}
export const nearestFoe = tok => (tok ? sceneTokens().filter(t => foes(tok, t) && alive(t.actor)).sort((a, b) => squares(tok, a) - squares(tok, b))[0] ?? null : null);

/** What the buttons of the cards do. */
export const OPS = {
  async strike({ me, item, tok, data }) {
    const n = Number(data.cost) || 0;
    if (n && !(await spendMana(me, n))) return void ui.notifications.warn(F("GM.Magic.noMana", { n: me.system.mana.value }));
    return strike(me, tok, { label: item.name });
  },
  async advance({ me, item, tok, data }) {
    const n = Number(data.cost) || 0;
    if (n && !(await spendMana(me, n))) return void ui.notifications.warn(F("GM.Magic.noMana", { n: me.system.mana.value }));
    return say(item, H("moved", { name: who(me), n: await advance(tokenOfActor(me), tok, Number(data.n) || 1, data.free === "1") }));
  },
  async move({ me, item, data }) {
    const mover = data.mover ? fromUuidSync(data.mover) : tokenOfActor(me);
    const cell = mover && await pickCellNear(mover, Number(data.n) || 1, H("pickCell", { n: data.n }));
    if (!cell) return null;
    const n = squaresToCell(mover, cell);
    await placeAt(mover, cell, data.free === "1");
    return say(item, H("moved", { name: escape(mover.name), n }));
  },
  /** Contra-Ataque Mágico: the Dardo Arcano on whoever hurt it. */
  async dart({ me, tok }) {
    let spell = me.items.find(i => (i.type === "magia") && /dardo arcano/i.test(i.name));
    if (!spell) {
      const doc = (await game.packs.get(`${SYSTEM_ID}.magias`)?.getDocuments() ?? []).find(d => /dardo arcano/i.test(d.name));
      if (!doc) return null;
      const data = doc.toObject();
      delete data._id;
      data.flags = { [SYSTEM_ID]: { usoUnico: true } };
      [spell] = await me.createEmbeddedDocuments("Item", [data], { gmRule: true });
    }
    if (!(await spendMana(me, 1))) return null;
    canvas.tokens.setTargets([tok.id]);
    return castMagic(spell, { forced: true, scroll: true });
  },
  /** Any ability's own click, from a card. */
  use: ({ me, item }) => ABILITY[habKey(item)]?.use?.(me, item)
};
CHAT_ACTIONS.fichaHab = {
  allowed: (message, actor, button) => !!fromUuidSync(button.dataset.actor)?.isOwner,
  run: async (message, button) => {
    const data = { ...button.dataset };
    const me = fromUuidSync(data.actor);
    const item = me?.items.get(data.item);
    const bid = [data.op, data.target, data.mover].filter(Boolean).join("|");
    const used = message.flags[SYSTEM_ID]?.habUsed ?? [];
    if (!item || used.includes(bid)) return null;
    const done = await OPS[data.op]?.({ me, item, tok: data.target ? fromUuidSync(data.target) : null, data });
    if (done && message.canUserModify(game.user, "update")) await message.update({ [`flags.${SYSTEM_ID}.habUsed`]: [...used, bid] });
    return done;
  }
};

/* -------------------------------------------- */
/*  A click                                     */
/* -------------------------------------------- */

export const aimed = () => [...game.user.targets].map(t => t.document).filter(t => t.actor);
/** The first target, or a warning. */
export function aim() {
  const t = aimed()[0];
  if (!t) ui.notifications.warn(L("GM.Ability.needTarget"));
  return t ?? null;
}
/** The action, then the cost ("Gastando 1 de Mana", PEVs); false when given up. */
export async function begin(actor, item, { acao = "padrao", damaging = false } = {}) {
  if (costOf(item) && (item.system.recurso !== "pev") && !canPay(actor, costOf(item))) {
    ui.notifications.warn(F("GM.Magic.noMana", { n: actor.system.mana.value }));
    return false;
  }
  if (!(await beginAction(actor, "ability", { damaging, acao, item }))) return false;
  const n = costOf(item);
  if (!n) return true;
  return (item.system.recurso === "pev") ? payPEV(actor, n) : spendMana(actor, n);
}
/** The action its text names (a Rápida, a Movimento), a Padrão if none. */
const actionIn = item => (says(item, /acao rapida/) ? "rapida" : (says(item, /acao de movimento/) ? "movimento" : "padrao"));

/** Take negative effects off, the last to come first, up to n (the simple ones, unless `complex`). */
export async function cleanse(target, n, complex = false) {
  const list = target.effects.contents.filter(e => { const d = EFFECTS[statusOf(e)]; return (d?.kind === "neg") && (complex || !d.complex); })
    .sort((a, b) => (b._stats?.createdTime ?? 0) - (a._stats?.createdTime ?? 0)).slice(0, n);
  for (const e of list) await setStacks(target, statusOf(e), 0);
  return list.map(e => EFFECTS[statusOf(e)].name);
}

/** What the text of an active ability does, or null when it names nothing the system knows. */
export function planOf(item) {
  const raw = String(item.system.descricao ?? "");
  const t = plain(raw).replace(/×/g, "x");
  const heal = t.match(/(?:cura|recupera|regenera|restaura)\w*[^.\n]*?(\d*d\d+(?:\s*\+\s*\w+)?|\d+)\s*(?:pontos?\s*)?(?:de\s*)?(?:pevs?|energia vital)/);
  const clean = t.match(/remove (?:ate )?(\d+)\s*(?:efeito|acumulo)/);
  const dmg = t.match(/dano:\s*(\d+)\b/) ?? t.match(/causa\w* (\d+) (?:pontos? )?de dano/);
  const fx = read(raw).filter(e => !["voador", "montado", "flanqueado", "desavisado"].includes(e.id));
  const neg = e => EFFECTS[e.id].kind === "neg";
  const plan = {
    bons: fx.filter(e => !neg(e)), maus: fx.filter(neg), cura: heal?.[1] ?? null, limpa: clean ? { n: Number(clean[1]), complexo: /complexo/.test(t) } : null, dano: Number(dmg?.[1] ?? 0),
    area: Number(t.match(/(?:area|alcance)\s*(?:de)?\s*(\d+)/)?.[1] ?? 0), cone: /cone/.test(t), si: /para si|sobre si|para se tornar/.test(t),
    aliados: /aliados/.test(t), alvos: Number(t.match(/(\d+) alvos?/)?.[1] ?? 1), adjacentes: /adjacentes?/.test(t),
    teste: t.match(/teste de (corpo|mente)/)?.[1] ?? null, dc: Number(t.match(/dificuldade (\d+)/)?.[1] ?? 0) || null
  };
  return (fx.length || plan.cura || plan.limpa || plan.dano) ? plan : null;
}

/** The click of an ability read from its text. `extraDC` raises the difficulty (Coral de Harpias). */
export async function useByText(actor, item, { extraDC = 0 } = {}) {
  const p = planOf(item);
  const tok = tokenOfActor(actor);
  if (!p) return item.toChat();
  const harmful = !!(p.maus.length || p.dano);
  const helpful = !!(p.bons.length || p.cura || p.limpa);
  let good = [], bad = [];
  if ((p.cone || p.area) && !tok) return ui.notifications.warn(L("GM.Mastery.noToken"));
  if (p.cone) {
    const area = await pickArea({ cellsOf: c => coneFrom(tok, c, [1, 3, 5]), hint: L("GM.Spell.placeCone"), from: tok });
    if (!area) return null;
    bad = tokensOn(area.cells, t => t !== tok);
  } else if (harmful) {
    // A range with a number of targets ("2 alvos no alcance 4") is not an area
    bad = (p.area && !/alvos?/.test(plain(item.system.descricao))) ? inArea(tok, p.area, foesOf(tok)) : aimed().filter(t => t !== tok).slice(0, Math.max(1, p.alvos));
    if (!bad.length) return ui.notifications.warn(L("GM.Ability.needTarget"));
  }
  if (helpful) {
    if (p.aliados && (p.area || p.adjacentes) && tok) good = [tok, ...(p.area ? inArea(tok, p.area, friendsOf(tok)) : near(tok, 1, friendsOf(tok)))];
    else if (!p.si) good = aimed().slice(0, Math.max(1, p.alvos));
    if (!good.length && tok) good = [tok];
  }
  if (!(await begin(actor, item, { acao: actionIn(item), damaging: harmful }))) return null;
  const lines = [];
  for (const t of bad) {
    if (p.dano) lines.push(H("hurt", { name: escape(t.name), n: (await applyDamage(t.actor, p.dano, { type: "magico", source: "ability", attacker: actor, token: t })).damage ?? p.dano }));
    if (!p.maus.length) continue;
    if (p.teste) {
      const { passed } = await resist(t.actor, p.teste, (p.dc ?? dcOf(actor, p.teste)) + extraDC, p.maus[0].id, { source: actor, sourceToken: tok, label: item.name, via: "habilidade" });
      if (passed) { lines.push(H("resisted", { name: escape(t.name) })); continue; }
    }
    for (const e of p.maus) if ((await give(actor, t.actor, e.id, e.n, { tok: t })) !== false) lines.push(gave(t.actor, e.id, e.n));
  }
  for (const t of good) {
    for (const e of p.bons) if ((await give(actor, t.actor, e.id, e.n, { tok: t })) !== false) lines.push(gave(t.actor, e.id, e.n));
    if (p.cura) {
      const amount = await dice(resolveFormula(actor, p.cura));
      lines.push(H("healed", { name: escape(t.name), n: (await applyHealing(t.actor, amount, { healer: actor, source: "ability", token: t })) ?? amount }));
    }
    if (p.limpa) {
      const gone = await cleanse(t.actor, p.limpa.n, p.limpa.complexo);
      lines.push(gone.length ? H("cleansed", { name: escape(t.name), effects: gone.join(", ") }) : H("nothingToCleanse", { name: escape(t.name) }));
    }
  }
  return say(item, lines.length ? lines : H("nothing"));
}

/** Does the ability do something on a click? */
export function habUsable(item) {
  const key = habKey(item);
  if (!key) return false;
  if (ABILITY[key]?.use || item.getFlag(SYSTEM_ID, "ataque")) return true;
  return !ABILITY[key] && (item.system.tipo !== "passiva") && !textOf(item).espinhos && !!planOf(item);
}

/** A click on an ability of a sheet. */
export async function useHab(item) {
  const actor = item.actor;
  const key = habKey(item);
  if (!actor || !key) return item.toChat();
  const own = item.getFlag(SYSTEM_ID, "ataque");
  if (own) {
    // The special attack it carries: the sheet's own weapon of that name, or one made from the compendium's numbers
    let weapon = actor.items.find(i => (i.type === "arma") && (plain(i.name) === plain(own.name)));
    if (!weapon) [weapon] = await actor.createEmbeddedDocuments("Item", [{ name: own.name, type: "arma", img: item.img, system: own.system, flags: { [SYSTEM_ID]: { natural: "habilidade" } } }], { gmRule: true });
    return weapon?.use();
  }
  if (ABILITY[key]?.use) return ABILITY[key].use(actor, item);
  return (!ABILITY[key] && (item.system.tipo !== "passiva")) ? useByText(actor, item) : item.toChat();
}
