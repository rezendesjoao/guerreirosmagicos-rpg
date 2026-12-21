/**
 * Every ability of the sheets (Bestiário, Personagens) whose rule the text alone does not give the engine, by key
 * (habilidades-data.mjs `abilityKey`). What each handler receives is in habilidades.mjs, at the moment that calls it; a
 * handler that returns a text has it told in the chat under the ability's name.
 */
import { SYSTEM_ID } from "./config.mjs";
import { EFFECTS, applyBarrier, applyDamage, applyEffect, applyHealing, gainMana, gmOp, push, resist, setStacks, spendMana, write } from "./effects.mjs";
import { adjacent, allies, cellsOf, difficultAt, foes, squares } from "./grid.mjs";
import { askOwner } from "./combat.mjs";
import { attributeValue, reachSet, resolveFormula, rollAttack, rollTest, tokenOfActor } from "./rolls.mjs";
import { ZONES, askNumber, boxAround, cellFree, cellOf, covers, createZone, dirTo, freeCellsAround, kind, lineCells, pathCells, pickArea, pickFrom, rectCells, sceneTokens, squaresToCell, tokensOn } from "./spell-engine.mjs";
import { catOf, walkOf } from "./masteries.mjs";
import { inSquad, sameSquad } from "./esquadrao.mjs";
import { ABILITIES } from "./abilities.mjs";
import { isBeast } from "./monstros-data.mjs";
import {
  ABILITY, F, H, L, advance, aim, alive, askPay, basicFor, begin, btn, cleanse, costOf, dcOf, def, dice, escape, foesOf, friendsOf, fxName, gave, give, hab, habKey, has,
  holders, inArea, isBasic, isMelee, isNatural, moveButton, namesOf, near, nearestFoe, offer, offerAdvance, offerMove, offerStrike, once, owners, pickCellNear, placeAt, plain,
  players, random, round, roundKey, say, says, setState, size, stateOf, statePath, statusOf, strike, useByText, weaponsOf, who
} from "./habilidades-base.mjs";

const isNeg = e => EFFECTS[statusOf(e)]?.kind === "neg";
const noMana = actor => ui.notifications.warn(F("GM.Magic.noMana", { n: actor.system.mana.value }));
/** This turn of the fight. */
const turnScope = () => `${roundKey()}.${game.combat?.turn ?? ""}`;
/** Its combatant with an initiative. */
const fighter = actor => game.combat?.combatants.find(c => (c.actor === actor) && (c.initiative !== null)) ?? null;

/* ---------- Numbers of the sheet ---------- */

/** A sheet of the Bestiário that already has the number in its own attributes and PEVs. */
const ready = item => !!item.flags?.[SYSTEM_ID]?.prontos;
const natural = actor => actor.items.some(i => (i.type === "arma") && isNatural(i));
const flagOf = (actor, key) => actor.flags?.[SYSTEM_ID]?.fichaHab?.[key];
def("aceleracao-com-armas-naturais", { mods: actor => (natural(actor) ? { deslocamento: 1 } : null) });
def("defesa-com-armas-naturais", { mods: actor => (natural(actor) ? { defesa: 1 } : null) });
def("eficacia-com-armas-naturais", { attack: (out, { weapon }) => { if (!isNatural(weapon)) return null; out.dmg += 5; return "+5"; } });
def("arisco", { mods: (actor, item) => (ready(item) ? { defesa: 2 } : { defesa: 2, energia: -10 }) });
def("volumoso", { mods: (actor, item) => (ready(item) ? null : { energia: 10 }) });
def("olho-de-gaviao", { mods: (actor, item) => (ready(item) ? null : { percepcao: 2 }) });
def("vontade-inabalavel", { mods: () => ({ mente: 2 }) });
def("quadrupeda", { mods: actor => ({ deslocamento: Math.max(0, 5 - (actor.system.deslocamento?.base ?? 4)) }) });
def("sintonia-com-instrumentos", { mods: actor => (actor.items.some(i => (i.type === "arma") && (i.system.disciplina === "performatica")) ? { mana: 5 } : null) });
def("agilidade", {
  mods: actor => (flagOf(actor, "agilidade")?.on ? { defesa: 2 } : null),
  async use(actor, item) {
    if (!(await begin(actor, item, { acao: "rapida" }))) return null;
    await setState(actor, "agilidade", { on: true });
    return say(item, H("agility", { name: who(actor) }));
  },
  async damaged(me) { if (stateOf(me, "agilidade")?.on) await setState(me, "agilidade", { on: false }); }
});
def("turbo", {
  mods: actor => (flagOf(actor, "turbo")?.on ? { deslocamento: 4 } : null),
  async use(actor, item) {
    if (!(await begin(actor, item, { acao: "rapida" }))) return null;
    await setState(actor, "turbo", { on: true });
    return say(item, H("turbo", { name: who(actor) }));
  },
  async round(me) { if (stateOf(me, "turbo")?.on) await setState(me, "turbo", { on: false }); }
});
def(["privilegios-de-elite", "privilegios-de-boss", "morto-vivo"], {});

/* ---------- Narrative: the card, or a test with a bonus ---------- */

def(["animal-de-carga", "bolsa-de-ervas", "olho-da-lua", "charada", "equity", "preparacao-salto", "gaiola-gigante", "pequena-rede", "molho-de-churrasco", "ganimedes", "labaredas", "retirada-estrategica"], {});
def(["faro", "curiosidade-inocente"], { use: (actor, item) => rollTest(actor, "percepcao", L("GM.Attr.percepcao"), { bonus: 2, subtitle: item.name, notes: [`${escape(item.name)}: +2`] }) });
const whisper = (actor, title, html) => ChatMessage.create({ whisper: owners(actor), content: `<div class="gm-card gm-card--auto"><header><h3>${escape(title)}</h3></header><p>${html}</p></div>` });
def("farejador-de-brasas", { use(actor, item) {
  const tok = tokenOfActor(actor);
  const prey = near(tok, 20, t => has(t.actor, "queimadura")).sort((a, b) => squares(tok, a) - squares(tok, b))[0];
  if (!prey) return whisper(actor, item.name, H("noneBurning"));
  const a = cellOf(tok), b = cellOf(prey);
  const dir = ["e", "se", "s", "so", "o", "no", "n", "ne"][(Math.round(Math.atan2(b.r - a.r, b.c - a.c) / (Math.PI / 4)) + 8) % 8];
  return whisper(actor, item.name, H("burningAt", { dir: L(`GM.Ability.dir.${dir}`), n: squares(tok, prey) }));
} });
def("revelo-stupido", { use(actor, item) {
  const t = aim();
  if (!t) return null;
  const s = t.actor.system;
  const weak = t.actor.effects.contents.filter(isNeg).map(e => e.name).join(", ");
  return whisper(actor, `${item.name} — ${t.name}`, `PEV ${s.energia.value}/${s.energia.max} · Mana ${s.mana.value}/${s.mana.max} · ${L("GM.Derived.defesa")} ${s.derivados.defesa}<br>${escape(s.tipoAtual || "—")}<br>${escape(weak || "—")}`);
} });
def("balir-ou-latir", { async use(actor, item) {
  const tok = tokenOfActor(actor);
  if (!tok || !(await begin(actor, item))) return null;
  const list = sceneTokens().filter(t => foes(tok, t) && (has(t.actor, "oculto") || has(t.actor, "invisivel")));
  for (const t of list) for (const id of ["oculto", "invisivel"]) if (has(t.actor, id)) await setStacks(t.actor, id, 0);
  return say(item, list.length ? H("revealed", { names: namesOf(list) }) : H("nothing"));
} });
def("telestasia", { use: actor => ABILITIES.find(a => a.id === "telestesia").use(actor) });
def("producao", { async use(actor, item) {
  const to = [...game.user.targets][0]?.actor ?? actor;
  const lucky = (await dice("1d2")) === 2;
  if (lucky) await gmOp("habItem", to.uuid, { name: "Leite Fresco", type: "objeto", system: { quantidade: 1 } });
  return say(item, lucky ? H("gift", { name: who(to), item: "Leite Fresco" }) : H("noGift"));
} });
def("placenta", { use: async (actor, item) => say(item, H("healed", { name: who(actor), n: await applyHealing(actor, 20, { healer: actor, source: "other" }) })) });
def("proteina-de-qualidade", { async use(actor, item) {
  if (alive(actor)) return ui.notifications.warn(H("onlyFallen"));
  const t = aim();
  return t && say(item, H("healed", { name: escape(t.name), n: await applyHealing(t.actor, Math.floor(t.actor.system.energia.max / 2), { healer: actor, source: "other" }) }));
} });

/* ---------- The start of a fight: start(me, item, tok) ---------- */

def("energia-de-terra", { async start(me) { await write(me, { "system.mana.value": Math.min(me.system.mana.max, 3) }); return H("mana", { name: who(me), n: 3 }); } });
def("medroso-atrevido", { async start(me, item, tok) {
  const foe = nearestFoe(tok);
  if (!foe) return null;
  const id = (foe.actor.system.energia.value > me.system.energia.value) ? "covardia" : "bravura";
  await give(me, me, id, 2);
  return gave(me, id, 2);
} });
def("valhacouto-amarante", { async start(me, item, tok) {
  // Several of them do not add up: the first one's
  if (holders("valhacouto-amarante").filter(h => (h.tok === tok) || allies(tok, h.tok))[0]?.tok !== tok) return null;
  const n = Math.max(5, attributeValue(me, "resiliencia"));
  for (const t of sceneTokens().filter(t => (t === tok) || allies(tok, t))) await applyBarrier(t.actor, n, { healer: me, source: "ability" });
  return H("barrierAll", { n });
} });
def("teia-grudenta", { async start(me, item, tok) {
  const at = cellOf(tok);
  const spots = [];
  for (let i = 0; (i < 60) && (spots.length < 2); i++) {
    const c = { c: at.c + Math.floor(Math.random() * 7) - 3, r: at.r + Math.floor(Math.random() * 7) - 3 };
    const d = squaresToCell(tok, c);
    if ((d >= 1) && (d <= 3) && !spots.some(s => (s.c === c.c) && (s.r === c.r))) spots.push(c);
  }
  for (const c of spots) await createZone(null, { kind: "teia", label: "Teia", rect: { c0: c.c, r0: c.r, w: 1, h: 1 }, until: null, owner: me.uuid, disposition: tok.disposition, difficult: true });
  return H("webs", { name: who(me) });
} });
ZONES.teia = { color: "#e8e8f0", ownColor: "#e8e8f0", alpha: 0.4, async enter(z, t) {
  if (!t.actor || (t.disposition === z.disposition)) return;
  const me = z.owner ? fromUuidSync(z.owner) : null;
  await applyEffect(t.actor, "enraizado", 1, { source: me, token: t, resist: "corpo", dc: me ? dcOf(me, "corpo") : 12, via: "habilidade" });
} };

/* ---------- The maintenance: round(me, item, tok, { even }) ---------- */

def("agressivo", { round(me, item, tok, { even }) {
  const foe = even ? nearestFoe(tok) : null;
  if (foe && (squares(tok, foe) > 1)) offerAdvance(me, item, foe, me.system.deslocamento.value, { free: false });
} });
def("algas-pantanosas", { async round(me, item, tok) {
  if (!near(tok, 1, friendsOf(tok)).length) return null;
  const n = await applyBarrier(me, attributeValue(me, "sabedoria"), { healer: me, source: "ability" });
  return n ? H("barrier", { name: who(me), n }) : null;
} });
def("boa-estrela", { async round(me, item, tok, { even }) {
  if (even) return null;
  const list = sceneTokens().filter(t => allies(tok, t) && alive(t.actor));
  const lucky = list.length ? random(list) : null;
  await gainMana(me);
  if (lucky) await gainMana(lucky.actor);
  return H("mana", { name: `${who(me)}${lucky ? `, ${escape(lucky.name)}` : ""}`, n: 1 });
} });
def("casca-grossa", { async round(me) {
  if (me.effects.contents.some(isNeg)) return null;
  await give(me, me, "guarda", 1);
  return gave(me, "guarda", 1);
} });
def("chifre-sagrado", { async round(me, item, tok) {
  for (const a of [me, ...near(tok, 1, friendsOf(tok)).map(t => t.actor)]) {
    const e = a.effects.contents.find(isNeg);
    if (!e) continue;
    const id = statusOf(e);
    await setStacks(a, id, has(a, id) - 1);
    return H("lessEffect", { name: who(a), effect: EFFECTS[id].name });
  }
  return null;
} });
def("encanto-ofuscante", { async round(me, item, tok) { for (const t of near(tok, 1, foesOf(tok))) await give(me, t.actor, "ofuscado", 2, { test: "mente", tok: t }); } });
def("silhueta-intimidadora", { async round(me, item, tok) {
  const list = near(tok, 1, foesOf(tok));
  for (const t of list) for (const id of ["covardia", "desorientar"]) await give(me, t.actor, id, 1, { tok: t });
  return list.length ? H("receives", { name: namesOf(list), effect: `${fxName("covardia", 1)}, ${fxName("desorientar", 1)}` }) : null;
} });
def("fedor-da-colonia", { async round(me, item, tok) {
  // One Ragnatar speaks for the colony, so that each foe is counted once
  const colony = holders("fedor-da-colonia").filter(h => (h.tok === tok) || allies(tok, h.tok));
  if (colony[0]?.tok !== tok) return null;
  const lines = [];
  for (const t of sceneTokens().filter(foesOf(tok))) {
    const n = colony.filter(h => covers(t, rectCells(boxAround(h.tok, 4)))).length;
    if (n < 2) continue;
    await give(me, t.actor, "fedorento", 3, { tok: t });
    if (n > 2) await give(me, t.actor, "anticura", 3, { tok: t });
    lines.push(H("receives", { name: escape(t.name), effect: `${fxName("fedorento", 3)}${n > 2 ? `, ${fxName("anticura", 3)}` : ""}` }));
  }
  return lines.join("<br>");
} });
def("grito-de-alerta", { round(me, item, tok) {
  const winged = sceneTokens().filter(t => allies(tok, t) && kind.flying(t.actor));
  if (winged.length) offer(me, item, H("alert"), winged.map(t => moveButton(me, item, t, 2)).join(""));
} });
def("iaijutsu", {
  round(me, item) { offer(me, item, H("iai"), btn("use", item.name, me, item, {}, "fa-eye-slash")); },
  async use(actor, item) {
    const c = fighter(actor);
    if (!c) return ui.notifications.warn(H("noFight"));
    const room = id => Math.max(0, 5 - has(actor, id));
    const brave = await askNumber(item.name, H("iaiAsk", { effect: EFFECTS.bravura.name }), { max: room("bravura"), value: room("bravura") });
    if (brave === null) return null;
    const pen = await askNumber(item.name, H("iaiAsk", { effect: EFFECTS.penetracao.name }), { max: Math.min(room("penetracao"), 10 - brave), value: 0 });
    if ((pen === null) || !(brave + pen)) return null;
    await write(c, { initiative: c.initiative - brave - pen });
    if (brave) await give(actor, actor, "bravura", brave);
    if (pen) await give(actor, actor, "penetracao", pen);
    return say(item, H("iaiDone", { name: who(actor), i: brave + pen, b: brave, p: pen }));
  }
});
def("kit-medico", { async round(me, item, tok) {
  const list = near(tok, 1, friendsOf(tok)).map(t => t.actor);
  const share = a => a.system.energia.value / a.system.energia.max;
  const hurt = list.filter(a => share(a) < 1).sort((a, b) => share(a) - share(b))[0];
  let helped = null, line = null;
  if (hurt) {
    helped = hurt;
    line = H("healed", { name: who(hurt), n: await applyHealing(hurt, await dice(`1d4 + ${attributeValue(me, "precisao")}`), { healer: me, source: "ability" }) });
  } else for (const a of list) {
    const gone = await cleanse(a, 1);
    if (!gone.length) continue;
    helped = a;
    line = H("cleansed", { name: who(a), effects: gone.join(", ") });
    break;
  }
  // Retirada Estratégica: the one treated goes behind
  const back = helped && hab(me, "retirada-estrategica");
  const t = back && tokenOfActor(helped);
  if (t) offer(me, back, H("moveAlly", { name: escape(t.name) }), moveButton(me, back, t, 3));
  return line;
} });
def("luz-do-sol", { async round(me, item, tok) {
  const list = near(tok, 1, friendsOf(tok)).filter(t => t.actor.system.energia.value < t.actor.system.energia.max);
  for (const t of list) await applyHealing(t.actor, 2, { healer: me, source: "ability" });
  return list.length ? H("healed", { name: namesOf(list), n: 2 }) : null;
} });
def("presenca-magica", { async round(me, item, tok) {
  const list = [];
  for (const t of near(tok, 1, friendsOf(tok))) if (await gainMana(t.actor)) list.push(t);
  return list.length ? H("mana", { name: namesOf(list), n: 1 }) : null;
} });
def("mare-hipnotica", { async round(me, item, tok) {
  const t = near(tok, 3, foesOf(tok)).filter(x => x.actor.system.mana.value > 0).sort((a, b) => b.actor.system.mana.value - a.actor.system.mana.value)[0];
  if (!t) return null;
  const { passed } = await resist(t.actor, "mente", dcOf(me, "mente"), null, { source: me, label: item.name });
  if (passed) return H("resisted", { name: escape(t.name) });
  await write(t.actor, { "system.mana.value": t.actor.system.mana.value - 1 });
  return H("losesMana", { name: escape(t.name), n: 1 });
} });
def("olhos-do-horizonte", { async round(me) {
  // One more eye every round: that many Acurácia and Guarda while the fight goes on
  const n = Math.min(10, Math.max(1, round() - 1));
  for (const id of ["acuracia", "guarda"]) await setStacks(me, id, Math.max(n, has(me, id)));
  return H("eyes", { name: who(me), n });
} });
def("ofensiva-mercurial", {
  start(me, item, tok) { const foe = near(tok, 1, foesOf(tok))[0]; if (foe) offerStrike(me, item, foe, 0); },
  round(me, item, tok) { const foe = near(tok, 1, foesOf(tok))[0]; if (foe) offerStrike(me, item, foe, 1); }
});
def("presente-de-partida", { async round(me, item, tok) {
  const foe = near(tok, 1, t => foes(tok, t) && alive(t.actor))[0];
  if (foe) await strike(me, foe, { label: item.name, noFx: true });
} });
def("passo-silencioso", { round(me, item) { offerMove(me, item, 1, { free: false }); } });
def("poder-do-amor", { async round(me, item, tok) {
  const pals = sceneTokens().filter(friendsOf(tok));
  if (!pals.some((a, i) => pals.slice(i + 1).some(b => adjacent(a, b)))) return null;
  await give(me, me, "bravura", 2);
  return gave(me, "bravura", 2);
} });
def("palavra-consoladora", { async round(me, item, tok) {
  const lines = [];
  for (const t of near(tok, 1, friendsOf(tok))) {
    const gone = ["covardia", "tolice", "fragil"].filter(id => has(t.actor, id));
    for (const id of gone) await setStacks(t.actor, id, 0);
    if (gone.length) lines.push(H("cleansed", { name: escape(t.name), effects: gone.map(id => EFFECTS[id].name).join(", ") }));
  }
  if (lines.length) await gainMana(me);
  return lines.join("<br>");
} });
def("reparos-rapidos", { async round(me, item, tok) {
  const t = near(tok, 1, friendsOf(tok)).find(x => x.actor.system.barreira.value > 0);
  const n = t ? await applyBarrier(t.actor, Math.max(1, Math.floor(t.actor.system.barreira.value / 2)), { healer: me, source: "ability" }) : 0;
  return n ? H("barrier", { name: escape(t.name), n }) : null;
} });
/** Mud, plants or shallow water under the token: a difficult zone or region, a region named so, or the switch of the ability. */
function naturalGround(actor, tok) {
  if (stateOf(actor, "camuflagem-natural")?.on) return true;
  const p = { x: tok.x + ((tok.width * size()) / 2), y: tok.y + ((tok.height * size()) / 2) };
  if (difficultAt(p, tok.parent)) return true;
  return (tok.parent?.regions?.contents ?? []).some(r => { try { return /lama|vegeta|mata|floresta|natur|p[aâ]ntano|[aá]gua/i.test(r.name) && r.testPoint({ ...p, elevation: r.elevation?.bottom ?? 0 }); } catch (err) { return false; } });
}
def("camuflagem-natural", {
  async round(me, item, tok) {
    if (!naturalGround(me, tok)) return null;
    await give(me, me, "guarda", 1);
    await give(me, me, "penetracao", 3);
    return H("receives", { name: who(me), effect: `${fxName("guarda", 1)}, ${fxName("penetracao", 3)}` });
  },
  async use(actor, item) {
    const on = !stateOf(actor, "camuflagem-natural")?.on;
    await setState(actor, "camuflagem-natural", { on });
    return say(item, H(on ? "groundOn" : "groundOff", { name: who(actor) }));
  }
});

/* ---------- Attacking: attack(out, ctx), hits(me, item, ctx) → lines, after(me, item, ctx) ---------- */

def("afanar-mana", { noMana: true, async hits(me, item, { hits }) {
  const lines = [];
  for (const r of hits) {
    const n = Math.min(2, Math.max(0, r.actor.system.mana.value));
    if (!n) continue;
    await write(r.actor, { "system.mana.value": r.actor.system.mana.value - n });
    // To itself, and what does not fit to its squad
    const mine = Math.min(n, Math.max(0, me.system.mana.max - me.system.mana.value));
    if (mine) await write(me, { "system.mana.value": me.system.mana.value + mine });
    const pal = (n > mine) ? sceneTokens().find(t => sameSquad(tokenOfActor(me), t) && (t.actor.system.mana.value < t.actor.system.mana.max)) : null;
    if (pal) await write(pal.actor, { "system.mana.value": Math.min(pal.actor.system.mana.max, pal.actor.system.mana.value + n - mine) });
    lines.push(H("stole", { name: escape(r.name), n }));
  }
  return lines;
} });
def("ameaca-tripla", { attack(out, { aTok, attacker }) {
  if (!out.notes.some(n => n.includes(EFFECTS.flanqueado.name))) return null;
  const kin = ["ambar", "cerul", "escarlate"].filter(k => !plain(attacker.name).includes(k));
  const pals = sceneTokens().filter(t => allies(aTok, t) && alive(t.actor)).map(t => plain(t.name));
  if (!kin.every(k => pals.some(n => n.includes(`koboldo ${k}`)))) return null;
  const n = has(attacker, "invisivel") ? 5 : 2;
  out.hit += n;
  out.dmg += n;
  return `+${n}`;
} });
def("celsitude", { attack(out, { target }) { if (has(target, "montado") || has(target, "voador") || kind.object(target)) return null; out.hit += 2; return "+2"; } });
def("bicada-fulminante", { attack(out, { target }) { if (!Object.values(target.system.atributos ?? {}).some(a => a.efeito < 0)) return null; out.dmg += 2; return "+2"; } });
def("estocada-comprida", {
  attack(out, { target }) { if (!has(target, "montado")) return null; out.dice += 2; return "+2d"; },
  attackTargets(list, me, item, weapon) {
    // Two squares in a row: whoever stands right behind the first
    const mine = tokenOfActor(me), t = list[0];
    if (!mine || !t || (list.length > 1) || !/estocada/i.test(weapon.name)) return list;
    const d = dirTo(mine, t), c = cellOf(t);
    const behind = tokensOn([{ c: c.c + d.dx, r: c.r + d.dy }], x => foes(mine, x) && (x !== t))[0];
    return behind ? [...list, behind] : list;
  }
});
def("mergulho-predatorio", { attack(out, { aTok, weapon }) { if (!aTok || !isMelee(weapon) || (walkOf(aTok).n < 4)) return null; out.dmg += 2; return "+2"; } });
const cursed = out => { out.autoHit = true; return L("GM.Roll.hit"); };
def("maldicao-sem-defesa", { attack: cursed, defend: cursed });
def("punho-suave", {
  attack(out, { target, item }) { if (!says(item, /dano adicional/) || (target.system.mana.value > 0)) return null; out.dmg += 3; return "+3"; },
  async hits(me, item, { hits }) {
    const lines = [];
    for (const r of hits) {
      const mana = r.actor.system.mana.value;
      if (mana > 0) {
        await write(r.actor, { "system.mana.value": mana - 1 });
        lines.push(H("losesMana", { name: escape(r.name), n: 1 }));
      } else if (says(item, /selo/) && (has(r.actor, "selo") < 2)) {
        await give(me, r.actor, "selo", 1);
        lines.push(gave(r.actor, "selo", 1));
      }
    }
    return lines;
  }
});
def("enorme", { attackTargets(list, me, item, weapon) {
  const mine = tokenOfActor(me);
  if (!mine || !list.length) return list;
  const set = reachSet(weapon);
  return [...new Set([...list, ...sceneTokens().filter(t => foes(mine, t) && alive(t.actor) && set.has(squares(mine, t)))])];
} });
def("flechas-gemeas", {
  round(me, item) { offer(me, item, H("twinAsk"), btn("use", item.name, me, item, {}, "fa-bullseye")); },
  async use(actor, item) {
    if (stateOf(actor, "flechas-gemeas")?.on) return ui.notifications.info(H("already", { name: item.name }));
    const c = fighter(actor);
    if (c) await write(c, { initiative: c.initiative - 3 });
    await setState(actor, "flechas-gemeas", { on: true });
    return say(item, H("twinArrows", { name: who(actor) }));
  },
  async attackTargets(list, me, item, weapon) {
    if (!stateOf(me, "flechas-gemeas")?.on || !isBasic(me, weapon) || (list.length !== 1)) return list;
    const mine = tokenOfActor(me);
    const other = mine && sceneTokens().find(t => foes(mine, t) && (t !== list[0]) && alive(t.actor) && reachSet(weapon).has(squares(mine, t)));
    if (!other) return list;
    await setState(me, "flechas-gemeas", { on: false });
    return [...list, other];
  }
});
/** What a click pays for and the next attack takes. */
const armer = (key, change) => ({
  async use(actor, item) {
    if (stateOf(actor, key)?.on) return ui.notifications.info(H("already", { name: item.name }));
    if (!(await spendMana(actor, costOf(item) || 1))) return noMana(actor);
    await setState(actor, key, { on: true });
    return say(item, H("armed", { name: who(actor) }));
  },
  async attackMods(mods, me, item) {
    if (!stateOf(me, key)?.on) return;
    await setState(me, key, { on: false });
    mods.notes.push(`${escape(item.name)}: ${change(mods)}`);
  }
});
def("olho-de-aguia", armer("olho-de-aguia", mods => { mods.autoHit = true; return L("GM.Roll.hit"); }));
def("concentrar", armer("concentrar", mods => { mods.critDice = 2; return `+2d (${L("GM.Weapon.critico")})`; }));
def("quebra-guarda", armer("quebra-guarda", mods => { mods.flags = { ...(mods.flags ?? {}), ignoreRD: true, noInterpose: true }; return H("guardBroken"); }));
def("combustao", { async hits(me, item, { hits, basic }) {
  const lines = [];
  for (const r of basic ? hits : []) {
    const n = has(r.actor, "queimadura");
    if (!n) continue;
    await applyDamage(r.actor, n, { source: "dot", type: "calor", attacker: me, quiet: true });
    lines.push(H("hurt", { name: escape(r.name), n }));
  }
  return lines;
} });
def("fome-crescente", { ownBasics: true, async hits(me, item, { basic }) { if (!basic) return []; await give(me, me, "esmero", 2); return [gave(me, "esmero", 2)]; } });
def("recarga-rapida", { after(me, item, { weapon, targets }) { const t = targets[0]; if (t && (catOf(weapon) === "vetorial" || !isMelee(weapon)) && alive(t.actor) && !/recarga/i.test(weapon.name)) offerStrike(me, item, t, 1); } });
def("formacao", { ownBasics: true, async after(me, item, { basic }) {
  const tok = tokenOfActor(me);
  const list = (basic && tok) ? [tok, ...inArea(tok, 4, friendsOf(tok))].filter(t => /esqueleto/i.test(t.name)) : [];
  for (const t of list) await give(me, t.actor, "fortificar", 2, { tok: t });
  if (list.length) await say(item, H("receives", { name: namesOf(list), effect: fxName("fortificar", 2) }));
} });
def("fragilizar", { ownBasics: true, async hits(me, item, { hits, basic, weapon, total }) {
  // "Gastando 1 de Mana…", on a melee blow; the Executor's version is free, on its basic attacks
  const n = costOf(item);
  const lines = [];
  for (const r of hits) {
    if (n ? !isMelee(weapon) : !basic) continue;
    if (n && !(await askPay(me, item, n, H("askFragile", { foe: escape(r.name) })))) continue;
    if ((await give(me, r.actor, "fragil", 2, { test: "corpo", dc: total })) !== false) lines.push(gave(r.actor, "fragil", 2));
  }
  return lines;
} });
def("flecha-suja", { ownBasics: true, async hits(me, item, { hits, total }) {
  const lines = [];
  for (const r of hits) if ((await give(me, r.actor, "ofuscado", 2, { test: has(r.actor, "fedorento") ? null : "corpo", dc: total })) !== false) lines.push(gave(r.actor, "ofuscado", 2));
  return lines;
} });
def("asas-incansaveis", { async after(me, item) { if (has(me, "montado") && await once(me, "asas-incansaveis", turnScope())) offerMove(me, item, 2); } });
def("rasante", { after(me, item, { weapon }) { if (isMelee(weapon) && has(me, "voador")) offerMove(me, item, 2); } });
def("reposicionar", { after(me, item) { offerMove(me, item, 2, { free: false }); } });
def("mergulho-do-necrofago", { after(me, item, { weapon }) { if (/mergulho/i.test(weapon.name)) offerMove(me, item, me.system.deslocamento.value); } });
const lead = (me, item, t) => offer(me, item, H("moveAlly", { name: escape(t.name) }), moveButton(me, item, t, 3));
def("encantamento-de-atracao", {
  hits(me, item, { hits }) { const t = tokenOfActor(hits[0].actor); if (t) lead(me, item, t); return []; },
  use(actor, item) { const t = aim(); return t && lead(actor, item, t); }
});
def("salto-acrobatico", { async after(me, item, { targets }) {
  const tok = tokenOfActor(me), t = targets[0];
  if (!tok || !t) return;
  const d = dirTo(tok, t), A = cellsOf(t);
  const cell = { c: d.dx ? (d.dx > 0 ? A.c1 + 1 : A.c0 - 1) : A.c0, r: d.dy ? (d.dy > 0 ? A.r1 + 1 : A.r0 - 1) : A.r0 };
  if (cellFree(cell)) await placeAt(tok, cell);
} });
def("bainha-dos-ancestrais", {
  async after(me) { await setState(me, "bainha-dos-ancestrais", { n: (stateOf(me, "bainha-dos-ancestrais")?.n ?? 0) + 1 }); },
  async use(actor, item) {
    const n = stateOf(actor, "bainha-dos-ancestrais")?.n ?? 0;
    if (!n) return ui.notifications.warn(H("noStrikes"));
    const cost = says(item, /gasta 1 de mana/) ? 1 : costOf(item);
    if (cost && !(await spendMana(actor, cost))) return noMana(actor);
    await setState(actor, "bainha-dos-ancestrais", { n: 0 });
    return say(item, H("healed", { name: who(actor), n: await applyHealing(actor, 2 * n, { healer: actor, source: "other" }) }));
  }
});
def("carga-sangrenta", {
  async round(me) {
    if (!stateOf(me, "carga-sangrenta")?.gasta) return null;
    const d = await dice("1d6");
    if (d === 6) await setState(me, "carga-sangrenta", { gasta: false });
    return H(d === 6 ? "recharged" : "notRecharged", { d });
  },
  async use(actor, item) {
    if (stateOf(actor, "carga-sangrenta")?.gasta) return ui.notifications.warn(H("recharging"));
    const foe = aim(), tok = tokenOfActor(actor);
    if (!foe || !tok) return null;
    if (game.combat?.started && (walkOf(tok).n < 6)) return ui.notifications.warn(H("mustRun", { n: 6 }));
    await setState(actor, "carga-sangrenta", { gasta: true });
    return strike(actor, foe, { label: item.name });
  }
});
def("mordida-bestial", { async hits(me, item, { weapon }) {
  if (!/mordida/i.test(weapon.name)) return [];
  const gone = await cleanse(me, 1);
  if (gone.length) return [H("cleansed", { name: who(me), effects: gone.join(", ") })];
  return [H("healed", { name: who(me), n: await applyHealing(me, attributeValue(me, "forca"), { healer: me, source: "other" }) })];
} });

/* ---------- Allies striking: allyHit(me, item, { ally, foe }), allyMods(mods, me, item, ctx) ---------- */

def("perseguir", { allyHit(me, item, { ally, foe }) {
  const mine = tokenOfActor(me);
  if (says(item, /esquadrao/) && inSquad(mine) && !sameSquad(mine, ally)) return;
  offerStrike(me, item, foe, costOf(item) || 1);
} });
def("incremento-solar", { async allyMods(mods, me, item, { ally, actor, weapon }) {
  if ((squares(tokenOfActor(me), ally) > 6) || !isBasic(actor, weapon) || !(await askPay(me, item, 1, H("askSolar", { ally: escape(ally.name) })))) return;
  mods.hit += 2;
  mods.dmg += 2;
  mods.notes.push(`${escape(item.name)}: +2`);
} });
def("incitar-hostilidade", { async allyMods(mods, me, item, { ally, actor }) {
  if (!kind.beast(actor) && !kind.eranko(actor)) return;
  const room = Math.min(5 - has(actor, "bravura"), me.system.mana.value);
  if (room < 1) return;
  const n = await askOwner(me, { title: `${item.name} — ${me.name}`, text: H("askIncite", { ally: escape(ally.name) }), max: room });
  if (!n || !(await spendMana(me, n))) return;
  await give(me, actor, "bravura", n);
  mods.notes.push(`${escape(item.name)}: ${fxName("bravura", n)}`);
} });

/* ---------- Being attacked: defend(out, ctx), attacked / missed(me, item, attacker), damageIn(dmg, me, item, ctx) ---------- */

def("corpo-de-correnteza", { defend(out, { weapon }) {
  if (!["hastes", "vetorial"].includes(catOf(weapon))) return null;
  const n = Math.ceil(CONFIG.Dice.randomUniform() * 6) || 1;
  out.hit -= n;
  return `−1d (−${n})`;
} });
def("fogo-camuflado", { defend(out, { aTok, tTok }) {
  if (!aTok || !tTok) return null;
  const path = pathCells(cellOf(aTok), cellOf(tTok)).slice(1, -1);
  if (!path.length || !sceneTokens().some(t => allies(tTok, t) && covers(t, path))) return null;
  out.hit -= 1;
  return "−1";
} });
def("predador-da-bruma", { defend(out, { tTok }) { if (!near(tTok, 1, t => has(t.actor, "ofuscado") || has(t.actor, "desorientar")).length) return null; out.hit -= 1; return "−1"; } });
def("areia-hipnotica", { missed: (me, item, attacker) => { give(me, attacker, "sonolento", 2, { test: "mente" }); } });
def("mandinga-perversa", {
  async attacked(me, item, attacker) {
    // The Mandingueiro's: only the last foe that fought it carries the Azarado
    if (!says(item, /ultimo inimigo/)) return;
    const old = stateOf(me, "mandinga-perversa")?.alvo;
    if (old === attacker.uuid) return;
    const was = old && fromUuidSync(old);
    if (was && has(was, "azarado")) await setStacks(was, "azarado", has(was, "azarado") - 1);
    await setState(me, "mandinga-perversa", { alvo: attacker.uuid });
    await give(me, attacker, "azarado", 1);
  },
  async use(actor, item) {
    if (says(item, /ultimo inimigo/)) return item.toChat();
    const t = aim();
    if (!t || !(await begin(actor, item))) return null;
    const old = stateOf(actor, "mandinga-perversa")?.alvo;
    const was = old && fromUuidSync(old);
    if (was) await write(was, { [`flags.${SYSTEM_ID}.-=mandinga`]: null });
    await write(t.actor, { [`flags.${SYSTEM_ID}.mandinga`]: actor.uuid });
    await setState(actor, "mandinga-perversa", { alvo: t.actor.uuid });
    return say(item, H("hexed", { name: escape(t.name) }));
  }
});
def("espirito-brincalhao", {
  missed(me, item) { if (!says(item, /reverte/)) offerMove(me, item, 2); },
  reverse: item => (says(item, /reverte/) ? { covardia: "bravura", tolice: "genialidade", fragil: "fortificar", lentidao: "celeridade" } : {})
});
def("sangue-demoniaco", { reverse: () => ({ veneno: "regeneracao", sangramento: "regeneracao", ofuscado: "acuracia" }) });
def("escamas-marinhas", { damageIn: async (dmg, me, item, ctx) => ((["weapon", "spell"].includes(ctx.source) && await once(me, "escamas-marinhas")) ? dmg - 5 : dmg) });
def("corpo-rochoso", { damageIn: (dmg, me, item, ctx) => (ctx.crit ? Math.ceil(dmg / 2) : dmg) });
const weaker = level => (/novato|aprendiz/i.test(level ?? "") ? 0.1 : (/experiente/i.test(level ?? "") ? 0.5 : 1));
def("contra-arcano", {
  damageIn: (dmg, me, item, ctx) => ((ctx.source === "spell") ? Math.floor(dmg * weaker(ctx.spellLevel)) : dmg),
  effectIn: (n, me, item, id, ctx) => (((ctx.via === "spell") && (EFFECTS[id].kind === "neg")) ? Math.floor(n * weaker(ctx.spellLevel)) : n)
});
def("fome-predatoria", {
  async turn(me, item, tok) {
    const n = Math.min(3, near(tok, 1, t => foes(tok, t) && t.actor.effects.contents.some(isNeg)).length);
    await setState(me, "fome-predatoria", { n });
    return n ? H("hunger", { name: who(me), n }) : null;
  },
  attack(out, { me }) { const n = stateOf(me, "fome-predatoria")?.n ?? 0; out.dmg += n; return n ? `+${n}` : null; },
  damageIn: (dmg, me) => dmg - (stateOf(me, "fome-predatoria")?.n ?? 0)
});
def("experiencia-com-armadilhas", { damageIn: (dmg, me, item, ctx) => ((ctx.trap || /armadilha/i.test(ctx.attacker?.name ?? "")) ? Math.floor(dmg / 2) : dmg) });
def("aparo-perfeito", { async damageIn(dmg, me, item, ctx) {
  const parries = (ctx.source === "weapon") && (ctx.type === "fisico") && ((ctx.reach ?? 1) <= 2);
  return (parries && await askPay(me, item, 1, H("askHalf", { n: dmg }))) ? Math.floor(dmg / 2) : dmg;
} });
def("evasao-garantida", { damageIn: async (dmg, me, item, ctx) => ((["weapon", "spell"].includes(ctx.source) && await askPay(me, item, 2, H("askEvade", { n: dmg }))) ? 0 : dmg) });
/** Covering an ally at its side (or corner): cost in Mana, which blows, what is left of the damage. */
def("cobertura-anti-disparos", { guard: { cost: 1, test: ctx => (ctx.source === "weapon") && ((ctx.reach ?? 1) > 2), left: dmg => Math.floor(dmg / 2) } });
def("cobertura-anti-magia", { guard: { cost: 1, test: ctx => ctx.source === "spell", left: dmg => Math.max(0, dmg - 3) } });
def("cobertura-pesada", { guard: { cost: 1, test: ctx => !!ctx.area, left: () => 0 } });
def("proteger-aliados", { guard: { cost: 0, takes: true, test: ctx => ["weapon", "spell"].includes(ctx.source) && !ctx.area, left: () => 0 } });

/* ---------- Hurt: damaged(me, item, ctx, dmg, before) → a line ---------- */

def("alma-flamejante", { async damaged(me, item, ctx, dmg) {
  const total = (stateOf(me, "alma-flamejante")?.n ?? 0) + dmg;
  await setState(me, "alma-flamejante", { n: total % 10 });
  const tok = tokenOfActor(me);
  if ((total < 10) || !tok) return null;
  const aimRoll = await dice(`3d6 + ${attributeValue(me, "disciplina")}`);
  const hit = inArea(tok, 4).filter(t => aimRoll >= t.actor.system.derivados.defesa);
  for (const t of hit) await give(me, t.actor, "queimadura", 3 * Math.floor(total / 10), { tok: t });
  return H("explodes", { name: who(me), total: aimRoll, names: namesOf(hit) });
} });
def("aumento-de-massa", { async damaged(me) {
  if (!alive(me) || (me.system.mana.value < 1) || !(await spendMana(me, 1))) return null;
  return H("healed", { name: who(me), n: await applyHealing(me, await dice("2d6"), { healer: me, source: "other" }) });
} });
def("botar-ovos", { async damaged(me, item, ctx) {
  if ((ctx.type !== "fisico") || (ctx.source !== "weapon") || (Math.random() < 0.5)) return null;
  await gmOp("habItem", me.uuid, { name: "Ovo", type: "objeto", system: { quantidade: 1 } });
  return H("egg", { name: who(me) });
} });
def("contra-ataque-magico", { damaged(me, item, ctx) {
  const foe = (ctx.attacker && (ctx.attacker !== me)) ? tokenOfActor(ctx.attacker) : null;
  if (foe && alive(me) && (me.system.mana.value >= 1)) offer(me, item, H("mayDart", { foe: escape(foe.name) }), btn("dart", `Dardo Arcano → ${foe.name} (1 Mana)`, me, item, { target: foe.uuid }, "fa-wand-sparkles"));
} });
def("juba-rubra", { async damaged(me, item, ctx, dmg) {
  if ((dmg < 5) || !["weapon", "spell"].includes(ctx.source)) return null;
  for (const id of ["furor", "bravura"]) await give(me, me, id, 2);
  return H("receives", { name: who(me), effect: `${fxName("furor", 2)}, ${fxName("bravura", 2)}` });
} });
def("grito-funebre", { async damaged(me, item, ctx, dmg, before) {
  const e = me.system.energia;
  if ((e.value * 2 > e.max) || (before * 2 <= e.max) || !(await once(me, "grito-funebre", game.combat?.id ?? "free"))) return null;
  const tok = tokenOfActor(me);
  const list = inArea(tok, 4, foesOf(tok));
  for (const t of list) await give(me, t.actor, "medo", 1, { tok: t });
  return H("receives", { name: namesOf(list), effect: EFFECTS.medo.name });
} });
def("lodo", { async damaged(me, item, ctx) {
  const tok = tokenOfActor(me);
  if ((ctx.source !== "weapon") || !tok || (me.system.energia.value < 2) || me.getFlag(SYSTEM_ID, "metade")) return null;
  const cell = freeCellsAround(tok, 1)[0];
  if (!cell) return null;
  await gmOp("habSplit", tok.uuid, cell);
  return H("split", { name: who(me) });
} });
def("aquatico", { swims: true, async damaged(me, item, ctx) { if ((ctx.arcano !== "agua") || !says(item, /reativam/)) return null; await give(me, me, "molhado", 3); return gave(me, "molhado", 3); } });
def("igneo", { async damaged(me, item, ctx) { if ((ctx.source !== "spell") || (ctx.type !== "calor")) return null; await give(me, me, "queimadura", 3); return gave(me, "queimadura", 3); } });
def("movimentos-pelvicos", { first: true });

/* ---------- The last moment: lastBreath(energia, me, item, ctx, lines) → the PEVs it stays with ---------- */

def("milagre", {
  lastBreath(energia, me, item, ctx, lines) {
    if (stateOf(me, "milagre")) return energia;
    ctx.flags[statePath("milagre")] = { on: true };
    lines.push(H("miracle", { name: who(me) }));
    return 1;
  },
  async use(actor, item) {
    if (!game.user.isGM) return item.toChat();
    await setState(actor, "milagre", null);
    return say(item, H("renewed", { name: who(actor) }));
  }
});
def("ultimo-suspiro", {
  lastBreath(energia, me, item, ctx, lines) {
    if (stateOf(me, "ultimo-suspiro")) return energia;
    ctx.flags[statePath("ultimo-suspiro")] = { ate: round() + 1 };
    ctx.barrier = (ctx.barrier ?? 0) + 10;
    lines.push(H("lastBreath", { name: who(me) }));
    return 1;
  },
  async round(me) {
    const s = stateOf(me, "ultimo-suspiro");
    if (!s || s.fim || (round() <= s.ate)) return null;
    await setState(me, "ultimo-suspiro", { ate: 0, fim: true });
    await write(me, { "system.energia.value": -1, "system.barreira.value": 0 });
    return H("falls", { name: who(me) });
  }
});
def("amorfo", { healIn: (heal, me, item, ctx) => ((ctx.source === "spell") ? 0 : heal) });
def("regeneracao", {
  lastBreath(energia, me, item, ctx, lines) {
    ctx.flags[statePath("regeneracao")] = { on: true };
    lines.push(H("reforms", { name: who(me) }));
    return 1;
  },
  async damaged(me) {
    if (!stateOf(me, "regeneracao")?.on || has(me, "desabilitado")) return;
    await give(me, me, "algido", 9);
    await setStacks(me, "desabilitado", 1);
  },
  async round(me) {
    if (!stateOf(me, "regeneracao")?.on) return null;
    const e = me.system.energia;
    const now = Math.min(e.max, e.value + Math.max(1, has(me, "algido")));
    const n = now - e.value;
    await write(me, { "system.energia.value": now });
    if (now >= e.max) await setState(me, "regeneracao", { on: false });
    await setStacks(me, "desabilitado", (now >= e.max) ? 0 : 1);
    return H("healed", { name: who(me), n });
  }
});

/* ---------- Others hurt, healed or fallen ---------- */

def("contra-golpe", { async allyHurt(me, item, { attacker, ally }) {
  const foe = tokenOfActor(attacker), mine = tokenOfActor(me);
  if (!foe || !foes(mine, foe) || !basicFor(me, foe)) return;
  if (says(item, /acao livre/)) {
    if ((squares(mine, ally) <= me.system.deslocamento.value) && await once(me, "contra-golpe")) offerStrike(me, item, foe, 0);
  } else if (!says(item, /adjacente/) || adjacent(mine, foe)) offerStrike(me, item, foe, 1);
} });
def("enfurecer", { async allyHurt(me, item, { ally }) {
  const mine = tokenOfActor(me);
  if (inSquad(mine) && !sameSquad(mine, ally)) return;
  const n = says(item, /2 acumulos/) ? 2 : 1;
  await give(me, me, "bravura", n);
  await say(item, gave(me, "bravura", n));
} });
def("escudo-da-fe", { async allyHurt(me, item, { ally }) {
  const n = adjacent(tokenOfActor(me), ally) ? await applyBarrier(ally.actor, attributeValue(me, "sabedoria"), { healer: me, source: "ability" }) : 0;
  if (n) await say(item, H("barrier", { name: escape(ally.name), n }));
} });
def("instinto-protetor", { async allyHurt(me, item, { ally, before }) {
  const e = ally.actor.system.energia;
  if (!adjacent(tokenOfActor(me), ally) || (e.value * 2 >= e.max) || (before * 2 < e.max)) return;
  for (const id of ["bravura", "fortificar"]) await give(me, me, id, 2);
  await say(item, H("receives", { name: who(me), effect: `${fxName("bravura", 2)}, ${fxName("fortificar", 2)}` }));
} });
def("paciencia-do-carniceiro", { foeHurt(me, item, { foe, before }) {
  const e = foe.actor.system.energia;
  if ((e.value > 0) && (e.value * 2 <= e.max) && (before * 2 > e.max)) offerAdvance(me, item, foe, me.system.deslocamento.value);
} });
def("predador-oportunista", { foeHurt(me, item, { foe }) {
  const d = squares(tokenOfActor(me), foe);
  if ((d <= 4) && (d > 1) && (me.system.mana.value >= 1)) offerAdvance(me, item, foe, Math.max(1, Math.floor(me.system.deslocamento.value / 2)), { free: false, cost: 1 });
} });
def("devorar", {
  /** The Garun's takes the healing of foes within 3; the Gaki's, the healing and good effects of anyone beside it. */
  async othersHeal(heal, me, item, { tok, target }) {
    const mine = tokenOfActor(me);
    const n = Math.floor(heal / 2);
    if (!n || (says(item, /3 espacos/) ? (!foes(mine, tok) || (squares(mine, tok) > 3)) : !adjacent(mine, tok))) return heal;
    await applyHealing(me, n, { source: "other", devoured: true, instant: false });
    await say(item, H("devours", { name: who(me), n, other: who(target) }));
    return heal - n;
  },
  async othersEffect(n, me, item, { tok, target, id }) {
    const part = Math.floor(n / 2);
    if (!part || says(item, /3 espacos/) || (EFFECTS[id].kind !== "pos") || !adjacent(tokenOfActor(me), tok)) return n;
    await applyEffect(me, id, part, { source: me, quiet: true, devoured: true });
    await say(item, H("devoursFx", { name: who(me), effect: fxName(id, part), other: who(target) }));
    return n - part;
  }
});
def("folhas-secas", { async death(me, item, { tok }) { if ((squares(tokenOfActor(me), tok) <= 5) && await gainMana(me)) await say(item, H("mana", { name: who(me), n: 1 })); } });
def("lamento-incandescente", { async death(me, item, { tok }) { if (squares(tokenOfActor(me), tok) > 5) return; await give(me, me, "genialidade", 2); await say(item, gave(me, "genialidade", 2)); } });
def("executor-divino", { async kill(me) { await give(me, me, "esmero", 3); return gave(me, "esmero", 3); } });
def("uivo-gelado", { async kill(me) { await give(me, me, "algido", 2); return gave(me, "algido", 2); } });
def("hora-extra", { kill(me, item) { const mine = tokenOfActor(me); const foe = mine && sceneTokens().find(t => foes(mine, t) && alive(t.actor) && basicFor(me, t)); if (foe) offerStrike(me, item, foe, 0); } });
def("predador-em-disparada", { kill(me, item) { offerMove(me, item, 2); } });
/** Creatures of the Bestiário put beside the summoner; how many came. */
async function call(actor, name, n, spell) {
  const tok = tokenOfActor(actor);
  const pack = game.packs.get(`${SYSTEM_ID}.bestiario`);
  const entry = pack && (await pack.getIndex()).find(e => e.name === name);
  if (!tok || !entry) return 0;
  const cells = freeCellsAround(tok, n);
  for (const cell of cells) await gmOp("summonCreature", canvas.scene.uuid, entry.uuid ?? `Compendium.${pack.collection}.Actor.${entry._id}`, { cell, kind: "fera", by: actor.uuid, spell, disposition: tok.disposition, owners: players(actor) });
  return cells.length;
}
def("uivo-gigante", { async kill(me, item) { const n = await call(me, "Lobo Selvagem", await dice("1d4"), item.name); return n ? H("howl", { name: who(me), n }) : null; } });
def("regalo", {
  async fallen(me, item, ctx) {
    const n = Math.max(0, me.system.mana.value);
    if (!n || !ctx.attacker || (ctx.attacker === me)) return null;
    await write(me, { "system.mana.value": 0 });
    await write(ctx.attacker, { "system.mana.value": Math.min(ctx.attacker.system.mana.max, ctx.attacker.system.mana.value + n) });
    return H("mana", { name: who(ctx.attacker), n });
  },
  async use(actor, item) {
    const t = aim();
    if (!t) return null;
    const most = Math.min(actor.system.mana.value, t.actor.system.mana.max - t.actor.system.mana.value);
    if (most < 1) return noMana(actor);
    const n = await askNumber(item.name, "Mana", { min: 1, max: most, value: most });
    if (!n) return null;
    await write(actor, { "system.mana.value": actor.system.mana.value - n });
    await write(t.actor, { "system.mana.value": t.actor.system.mana.value + n });
    return say(item, H("mana", { name: escape(t.name), n }));
  }
});
def("disciplina-tatica", { async gave(me) { if (await once(me, "disciplina-tatica", turnScope())) await give(me, me, "guarda", 1); } });
def("interposicao-galinacea", { async interposed(me, item, ally) {
  if (!/talvar/.test(plain(`${ally.system.tipoAtual} ${ally.system.tipoHeranca}`))) return null;
  await give(me, me, "guarda", 1);
  return gave(me, "guarda", 1);
} });
def("frio-na-espinha", { async failed(me, item, { target, test, source }) { if ((test === "mente") && source && ((source === me) || kind.marebito(source))) await give(me, target, "geladura", 1); } });
def("risada-debochada", { async failed(me, item) { if (await gainMana(me, 2)) await say(item, H("mana", { name: who(me), n: 2 })); } });
/** While it is on the field, the negative stacks of its foes do not come down. */
def("fofoca-maldita", { keeps: (me, tok, id) => (EFFECTS[id]?.kind === "neg") && foes(tokenOfActor(me), tok) });

/* ---------- Magic ---------- */

def("amplificador-eletrico", { castMods(mods, me, item, spell) {
  if ((spell.system.elemento !== "eletrico") && !/choque/i.test(spell.system.descricao ?? "")) return;
  mods.bonus += 2;
  mods.dmgBonus += 2;
  mods.notes.push(`${escape(item.name)}: +2`);
} });
def("aura-de-pressao", { othersCast(mods, me, item, { tok }) {
  const mine = tokenOfActor(me);
  if (!foes(mine, tok) || (squares(mine, tok) > 3) || !mods.dificuldade) return;
  mods.dificuldade += 1;
  mods.notes.push(`${escape(item.name)}: +1`);
} });
def("polen-revigorante", { cast: async me => ((await gainMana(me)) ? H("mana", { name: who(me), n: 1 }) : null) });
def("convergencia-arcana", { cast(me, item) {
  const mine = tokenOfActor(me);
  const kin = near(mine, 2, t => allies(mine, t) && /kobold/i.test(`${t.name} ${t.actor.system.tipoAtual}`));
  if (kin.length) offer(me, item, H("moveOne"), kin.map(t => moveButton(me, item, t, 1, false)).join(""));
} });
def("fofoca-incessante", { async othersCasting(me, item, { caster, tok }) {
  if ((squares(tokenOfActor(me), tok) > 5) || !(await once(me, "fofoca-incessante"))) return;
  const f = caster.getFlag(SYSTEM_ID, "fofoca");
  await write(caster, { [`flags.${SYSTEM_ID}.fofoca`]: { n: ((f?.ate >= round()) ? f.n : 0) + 1, ate: round() + 1 } });
  await say(item, H("gossip", { name: who(caster) }));
} });
def("cofrinho-protetor", {
  async cast(me, item, info) { await setState(me, "cofrinho-protetor", { custo: info.cost ?? 0 }); },
  async barrierGiven(value, me, item, ctx) {
    const cost = stateOf(me, "cofrinho-protetor")?.custo ?? 0;
    const n = (ctx.source === "spell") ? Math.floor(cost / (/cada 1 /.test(plain(item.system.descricao)) ? 1 : 2)) : 0;
    return (n && await askOwner(me, { title: `${item.name} — ${me.name}`, text: H("askPiggy", { n: cost, b: n }) })) ? value + n : value;
  }
});
def("misericordia-de-benelavera", { healGiven: (heal, me, item, ctx) => ((ctx.source === "ability") ? heal * 2 : heal) });
def("brigao", { maneuverCost: (cost, me, item, maneuver) => (/contra-?\s?ataque/i.test(maneuver.name) ? 1 : cost) });

/* ---------- Clicks with more than a text ---------- */

def("assimilar", { async use(actor, item) {
  const tok = tokenOfActor(actor), t = aim();
  if (!t || !tok) return null;
  if (!adjacent(tok, t) || (t.actor.system.energia.value >= -5)) return ui.notifications.warn(H("notFallenEnough"));
  if (!(await begin(actor, item))) return null;
  await gmOp("despawn", t.uuid);
  for (const id of ["bravura", "celeridade", "fortificar"]) await give(actor, actor, id, 2);
  return say(item, H("absorbs", { name: who(actor), other: escape(t.name) }));
} });
def(["afastar", "arremesso-telecinetico"], { async use(actor, item) {
  const tok = tokenOfActor(actor), t = aim();
  if (!t || !tok) return null;
  const mind = habKey(item) !== "afastar";
  if (!mind && !adjacent(tok, t)) return ui.notifications.warn(L("GM.Maneuver.outOfReach"));
  if (!(await begin(actor, item))) return null;
  const test = mind ? "mente" : "corpo";
  const { passed } = await resist(t.actor, test, dcOf(actor, test), null, { source: actor, label: item.name });
  if (passed) return say(item, H("resisted", { name: escape(t.name) }));
  return say(item, H("moved", { name: escape(t.name), n: await push(t, tok.object.center, mind ? 2 : 1) }));
} });
def("agulhas-do-sonho", { async use(actor, item) {
  const t = aim();
  if (!t || !(await begin(actor, item, { damaging: true }))) return null;
  const total = await dice(`3d6 + ${attributeValue(actor, "precisao")}`);
  if (total < t.actor.system.derivados.defesa) return say(item, H("missed", { name: escape(t.name), total }));
  const n = await dice("1d6");
  const d = await dice(`${n}d4`);
  const r = await applyDamage(t.actor, d, { type: "fisico", source: "ability", attacker: actor, token: t });
  await give(actor, t.actor, "sonolento", 3, { test: "mente", dc: total, tok: t });
  return say(item, H("needles", { n, name: escape(t.name), d: r.damage ?? d }));
} });
def(["cancao-da-harpia", "cancao-da-harpia-nevada"], { async use(actor, item) {
  // Coral de Harpias: +2 for each other Harpia that sang in this round or the last
  const tok = tokenOfActor(actor);
  const chorus = holders("coral-de-harpias").filter(h => (h.tok !== tok) && allies(tok, h.tok) && ((stateOf(h.actor, "cancao-da-harpia")?.r ?? -9) >= round() - 1)).length;
  const done = await useByText(actor, item, { extraDC: hab(actor, "coral-de-harpias") ? 2 * chorus : 0 });
  if (done) await setState(actor, "cancao-da-harpia", { r: round() });
  return done;
} });
def("coral-de-harpias", {});
def("convocar-fera", { async use(actor, item) {
  const pack = game.packs.get(`${SYSTEM_ID}.bestiario`);
  const list = (await pack.getIndex({ fields: ["system.details.tipo"] })).filter(e => /fera|animal|besta/i.test(e.system?.details?.tipo ?? "") && !/boss|elite/i.test(e.system.details.tipo));
  const name = await pickFrom(item.name, H("whichBeast"), list.map(e => ({ value: e.name, label: e.name })).sort((a, b) => a.label.localeCompare(b.label)));
  if (!name || !(await begin(actor, item))) return null;
  await call(actor, name, 1, item.name);
  return say(item, H("summons", { name: who(actor), what: escape(name) }));
} });
def(["broto-invocar", "tentaculo-invocar"], { async use(actor, item) {
  const tok = tokenOfActor(actor);
  const cell = tok && await pickCellNear(tok, 4, H("pickCell", { n: 4 }));
  if (!cell || !(await begin(actor, item))) return null;
  const arm = habKey(item) === "tentaculo-invocar";
  const name = arm ? "Tentáculo" : "Broto";
  await gmOp("summon", canvas.scene.uuid, {
    name, img: item.img, cell, energia: arm ? 15 : 8, attrs: { forca: attributeValue(actor, "forca"), precisao: attributeValue(actor, "precisao") }, kind: "broto", until: null, by: actor.uuid, spell: item.name,
    owners: players(actor), disposition: tok.disposition, deslocamento: 0, weapon: { name: arm ? "Chicotada" : "Espinhada", dano: arm ? "1d8 + Força" : "1d6 + Força", alcance: arm ? "2" : "1" }
  });
  return say(item, H("summons", { name: who(actor), what: name }));
} });
/** The aimed creature acts again: its actions of the turn come back. */
const actAgain = (test, warnKey, cost) => ({ async use(actor, item) {
  const t = aim();
  if (!t) return null;
  if (!test(t, tokenOfActor(actor))) return ui.notifications.warn(H(warnKey));
  if (cost && !(await spendMana(actor, cost))) return noMana(actor);
  await write(t.actor, { [`flags.${SYSTEM_ID}.-=acoes`]: null });
  return say(item, H("actsAgain", { name: escape(t.name) }));
} });
def("ordem-expressa", actAgain((t, me) => allies(me, t) && (kind.beast(t.actor) || isBeast(t.actor)), "needTamed", 1));
def("comando-marionete", actAgain((t, me) => allies(me, t) && kind.undead(t.actor), "needUndead", 0));
def("domar-criatura", { async use(actor, item) {
  const tok = tokenOfActor(actor), t = aim();
  if (!t || !tok) return null;
  if (!isBeast(t.actor) || t.getFlag(SYSTEM_ID, "esquadrao")?.membros?.length) return ui.notifications.warn(H("cantTame"));
  if (!(await begin(actor, item))) return null;
  const { passed } = await resist(t.actor, "mente", await dice(`3d6 + ${attributeValue(actor, "precisao")}`), null, { source: actor, label: item.name });
  if (passed) return say(item, H("resisted", { name: escape(t.name) }));
  await gmOp("habTame", t.uuid, tok.disposition, players(actor));
  return say(item, H("tamed", { name: escape(t.name), other: who(actor) }));
} });
def("devorador-da-morte", { async use(actor, item) {
  const t = aim();
  if (!t) return null;
  if (alive(t.actor)) return ui.notifications.warn(H("onlyFallenTarget"));
  // The table counts death by how far below 0 the PEVs are (dead at minus the maximum): one tenth nearer
  const n = Math.max(1, Math.ceil(t.actor.system.energia.max / 10));
  await write(t.actor, { "system.energia.value": t.actor.system.energia.value - n });
  return say(item, H("nearDeath", { name: escape(t.name), n }));
} });
def("icebergue", {
  async hits(me, item, { hits, weapon, total }) {
    const t = tokenOfActor(hits[0].actor), mine = tokenOfActor(me);
    if (!t || !mine || !/icebergue/i.test(weapon.name)) return [];
    const cells = [[1, 0], [-1, 0], [0, 1], [0, -1]].flatMap(([dx, dy]) => lineCells(cellOf(t), { dx, dy }, 2));
    const lines = [];
    for (const x of tokensOn(cells, x => (x !== t) && foes(mine, x) && (total >= x.actor.system.derivados.defesa))) {
      const n = await dice(resolveFormula(me, weapon.system.dano || "1d6"));
      await applyDamage(x.actor, n, { type: "frio", source: "ability", area: true, attacker: me, token: x });
      lines.push(H("hurt", { name: escape(x.name), n }));
    }
    return lines;
  },
  use: (actor, item) => actor.items.find(i => (i.type === "arma") && /icebergue/i.test(i.name))?.use() ?? item.toChat()
});
def("inspirar-competencia", { async use(actor, item) {
  const t = aim();
  if (!t || !(await begin(actor, item, { acao: "rapida" }))) return null;
  await write(t.actor, { [`flags.${SYSTEM_ID}.inspirado`]: 2 });
  return say(item, H("inspired", { name: escape(t.name) }));
} });
def("palma-do-purgatorio", { async use(actor, item) {
  const tok = tokenOfActor(actor), t = aim();
  if (!t || !tok) return null;
  if (!adjacent(tok, t)) return ui.notifications.warn(L("GM.Maneuver.outOfReach"));
  if (!(await begin(actor, item, { damaging: true }))) return null;
  const total = await dice(`3d6 + ${attributeValue(actor, "precisao")}`);
  const list = [t, ...near(t, 1, x => (x !== tok) && foes(tok, x))].filter(x => total >= x.actor.system.derivados.defesa);
  if (!list.length) return say(item, H("missed", { name: escape(t.name), total }));
  const w = weaponsOf(actor).find(isNatural) ?? basicFor(actor, null);
  const lines = [];
  for (const x of list) {
    const n = await dice(resolveFormula(actor, w?.system.dano || "1d8 + Força"));
    await applyDamage(x.actor, n, { type: "fisico", source: "ability", area: x !== t, attacker: actor, token: x });
    lines.push(H("hurt", { name: escape(x.name), n }));
  }
  if (list.includes(t)) await give(actor, t.actor, "desalmado", 1, { test: "corpo", dc: total, tok: t });
  return say(item, lines);
} });
def("puff-puff", { async use(actor, item) {
  const tok = tokenOfActor(actor);
  const list = near(tok, 10, t => foes(tok, t) && /^\s*(m\b|masc|homem|macho)/i.test(t.actor.system.details.genero ?? ""));
  if (!list.length) return ui.notifications.warn(L("GM.Spell.noneInArea"));
  if (!(await begin(actor, item))) return null;
  const lines = [];
  for (const t of list) {
    if ((await dice(`3d6 + ${attributeValue(t.actor, "sabedoria")}`)) >= 15) lines.push(H("resisted", { name: escape(t.name) }));
    else if ((await give(actor, t.actor, "escravo", 1, { tok: t })) !== false) lines.push(gave(t.actor, "escravo", 1));
  }
  return say(item, lines);
} });
def("kombucha-amarela", { async use(actor, item) {
  const to = [...game.user.targets][0]?.actor ?? actor;
  if (!(await begin(actor, item))) return null;
  if (to.getFlag(SYSTEM_ID, "acoes")) await write(to, { [`flags.${SYSTEM_ID}.acoes.movimento`]: 0 });
  return say(item, H("moveBack", { name: who(to) }));
} });
def("tiro-de-rede", { async use(actor, item) {
  const t = aim();
  if (!t || !(await begin(actor, item))) return null;
  const total = await dice(`3d6 + ${attributeValue(actor, "precisao")}`);
  if (total < t.actor.system.derivados.defesa) return say(item, H("missed", { name: escape(t.name), total }));
  await give(actor, t.actor, "enraizado", 3, { tok: t });
  await write(t.actor, { [`flags.${SYSTEM_ID}.rede`]: true });
  return say(item, H("netted", { name: escape(t.name) }));
} });
def("trampolim", { async use(actor, item) {
  const tok = tokenOfActor(actor);
  const list = near(tok, 1, friendsOf(tok));
  if (!list.length) return ui.notifications.warn(L("GM.Mastery.needAdjacentAlly"));
  if (!(await begin(actor, item))) return null;
  for (const t of list) await write(t.actor, { [`flags.${SYSTEM_ID}.trampolim`]: roundKey() });
  return offer(actor, item, H("trampoline"), list.map(t => moveButton(actor, item, t, 3)).join(""));
} });
/** A blow with the basic weapon that also does something: before(actor, foe) and options of the attack. */
const blow = (before, opts = {}, after = null) => ({ async use(actor, item) {
  const foe = aim();
  if (!foe || !(await begin(actor, item, { damaging: true }))) return null;
  const more = await before?.(actor, foe, item) ?? {};
  const w = basicFor(actor, foe) ?? basicFor(actor, null);
  const done = w ? await rollAttack(w, { free: true, targets: [foe], opportunity: false, label: item.name, ...opts, ...more }) : null;
  after?.(actor, item);
  return done;
} });
def("danca-da-folha-errante", blow(null, {}, (actor, item) => offerMove(actor, item, 2)));
def("espada-de-odar", blow(async actor => { const tok = tokenOfActor(actor); for (const t of [tok, ...near(tok, 1, friendsOf(tok))].filter(Boolean)) await give(actor, t.actor, "ardor", 3, { tok: t }); }));
def("mizu-denpo", blow(async (actor, foe) => { await give(actor, foe.actor, "molhado", 2, { tok: foe }); }, { anyReach: true, autoHit: true }));
def("investida-do-porquinho", blow(async (actor, foe) => ({ onHit: ((await advance(tokenOfActor(actor), foe, 2)) >= 2) ? { id: "derrubado", n: 1 } : null }), { anyReach: true }));
def("explode-coracao", {
  ...blow(async (actor, foe) => { await setState(actor, "explode-coracao", { alvo: foe.uuid }); }),
  async round(me) {
    const uuid = stateOf(me, "explode-coracao")?.alvo;
    const foe = uuid && fromUuidSync(uuid);
    if (!foe) return null;
    await setState(me, "explode-coracao", null);
    const n = await dice(resolveFormula(me, basicFor(me, null)?.system.dano || "1d6"));
    const list = [foe, ...near(foe, 1)];
    for (const t of list) await applyDamage(t.actor, n, { type: "magico", source: "ability", area: true, attacker: me, token: t });
    return H("heart", { names: namesOf(list), n });
  }
});
def("surra", { async use(actor, item) {
  const foe = aim();
  const w = foe && basicFor(actor, foe);
  if (!foe) return null;
  if (!w) return ui.notifications.warn(L("GM.Maneuver.outOfReach"));
  if (!(await begin(actor, item, { damaging: true }))) return null;
  let n = 0;
  for (let i = 1; i <= 3; i++) {
    const m = await rollAttack(w, { free: true, targets: [foe], opportunity: false, half: true, label: `${item.name} ${i}/3` });
    if (m?.flags?.[SYSTEM_ID]?.hitUuids?.length) n++;
  }
  if (n < 2) return say(item, H("onlyHits", { n }));
  await give(actor, foe.actor, "desorientar", 3, { tok: foe });
  return say(item, gave(foe.actor, "desorientar", 3));
} });
def("wakizashi", { async use(actor, item) {
  const tok = tokenOfActor(actor);
  if (!tok) return ui.notifications.warn(L("GM.Mastery.noToken"));
  const area = await pickArea({ cellsOf: c => lineCells(cellOf(tok), dirTo(cellOf(tok), c), 4), hint: L("GM.Spell.placeArea"), from: tok });
  if (!area || !(await begin(actor, item, { damaging: true }))) return null;
  const list = tokensOn(area.cells, t => t !== tok);
  const w = weaponsOf(actor).find(i => /wakizashi/i.test(i.name)) ?? basicFor(actor, null);
  return (w && list.length) ? rollAttack(w, { free: true, anyReach: true, targets: list, opportunity: false, label: item.name }) : say(item, L("GM.Spell.noneInArea"));
} });

export { ABILITY };
