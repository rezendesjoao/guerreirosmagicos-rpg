/**
 * The parts of the Maestria techniques (and of their classes, the Especializações) that were only text:
 * - the targets taken in by Perfurar and Flechas Gêmeas, the moves of the Finta do Pistoleiro;
 * - the fields of the Erudito, the languages, the signals of the Código Harmônico, the social tests against Mente;
 * - the trainings of the animals, the Garupa of the Chevalier, the summons, the Forma Selvagem and the Rito;
 * - the warnings of the Instinto de Perigo and the advantage of Nada se Esconde and Pioneiro.
 * Built on the tools of masteries.mjs (TOOLS).
 */
import { GRADES, SYSTEM_ID } from "./config.mjs";
import { EFFECTS, applyEffect, gmOp, onTrigger, setStacks, write } from "./effects.mjs";
import { foes, squares } from "./grid.mjs";
import { spendTurnAction } from "./combat.mjs";
import { MASTERY, TOOLS, catOf, knows } from "./masteries.mjs";
import { flagKey, reachSet, rollTest, tokenOfActor } from "./rolls.mjs";
import { ZONES, askText, boxAround, cellOf, choose, covers, createZone, dirTo, kind, pathCells, pickFrom, sceneTokens, summon, zoneCells, zones } from "./spell-engine.mjs";
import { hasType } from "./monstros-data.mjs";
import { deityNames } from "./divindades.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const C = (key, data) => (data ? F(`GM.Class.${key}`, data) : L(`GM.Class.${key}`));
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));
const { DialogV2 } = foundry.applications.api;
const {
  OPS, T, card, clearState, def, firstTarget, friendly, hostile, myTok, nameOf, narrative, partnerOf, pickCellNear,
  plain, mechanist, report, resist, round, roundKey, scribe, setState, size, stateOf, techOf, techniques, tokActor, tokOfUuid, who
} = TOOLS;
const isGM = () => game.users.activeGM?.isSelf === true;
const ownersOf = actor => game.users.filter(u => u.isGM || actor?.testUserPermission(u, "OWNER")).map(u => u.id);
const mounted = actor => actor.effects.some(e => e.statuses?.has("montado"));

/** Pick some tokens of a list (checkboxes, all marked). */
async function pickTokens(title, text, list) {
  if (!list.length) return [];
  const ids = await DialogV2.prompt({
    window: { title }, classes: ["guerreirosmagicos", "gm-dialog"], rejectClose: false,
    content: `<p>${text}</p><div class="gm-picks">${list.map(t => `<label class="gm-pick"><input type="checkbox" name="t" value="${t.id}" checked> ${escape(t.name)}</label>`).join("")}</div>`,
    ok: { label: L("GM.Spell.ok"), callback: (ev, button) => [...button.form.querySelectorAll("input[name=t]:checked")].map(i => i.value) }
  }).catch(() => null);
  return list.filter(t => (ids ?? []).includes(t.id));
}

/** The eight winds from one token to another. */
function windOf(from, to) {
  const a = from.object?.center ?? { x: from.x, y: from.y };
  const b = to.object?.center ?? { x: to.x, y: to.y };
  const dirs = ["e", "se", "s", "so", "o", "no", "n", "ne"];
  return L(`GM.Ability.dir.${dirs[(Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) + 8) % 8]}`);
}
/** The trail of the aimed target: its direction and how far, whispered to the seeker's owners. */
async function trail(actor, seeker, title) {
  const tok = tokenOfActor(seeker);
  const aim = firstTarget();
  if (!tok || !aim || (aim === tok)) return null;
  return ChatMessage.create({ whisper: ownersOf(actor), content: `<div class="gm-card gm-card--auto gm-card--mastery"><header><div><small>${L("GM.Mastery.label")}</small><h3>${escape(title)}</h3></div></header><p>${C("trail", { name: escape(aim.name), dir: windOf(tok, aim), n: squares(tok, aim) })}</p></div>` });
}

/* -------------------------------------------- */
/*  Conhecimento                                */
/* -------------------------------------------- */

const FIELDS = ["geografia", "medicina", "mecanica", "comercio", "historia", "criaturas", "arcanologia", "heraldica", "religiao"];

/** Erudito · Conhecimento Enciclopédico: three fields known without a test. */
async function scholarFields(actor) {
  const key = "conhecimento.erudito";
  const now = actor.getFlag(SYSTEM_ID, "tecAreas") ?? [];
  const label = f => techOf(actor, `conhecimento.${f}`)?.name ?? C(`field.${f}`);
  const picked = await DialogV2.prompt({
    window: { title: nameOf(actor, key) }, classes: ["guerreirosmagicos", "gm-dialog"], rejectClose: false,
    content: `<p>${C("fieldsAsk")}</p><div class="gm-picks">${FIELDS.map(f => `<label class="gm-pick"><input type="checkbox" name="t" value="${f}" ${now.includes(f) ? "checked" : ""}> ${escape(label(f))}</label>`).join("")}</div>`,
    ok: { label: L("GM.Spell.ok"), callback: (ev, button) => [...button.form.querySelectorAll("input[name=t]:checked")].map(i => i.value) }
  }).catch(() => null);
  if (!picked) return null;
  if (picked.length !== 3) return ui.notifications.warn(C("fieldsThree"));
  await write(actor, { [`flags.${SYSTEM_ID}.tecAreas`]: picked });
  return card(actor, key, [C("fieldsDone", { name: who(actor), list: picked.map(label).map(escape).join(", ") })]);
}

/** Speak a language: everyone sees that it was said, only who knows it reads the words. */
async function speak(actor, item) {
  const key = item.system.chave;
  const text = await askText(item.name, C("speakAsk"), 80);
  if (!text) return null;
  const knowers = game.users.filter(u => u.isGM || u.isSelf || game.actors.some(a => (a.type === "character") && a.testUserPermission(u, "OWNER") && knows(a, key))).map(u => u.id);
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<em>${C("speakHeard", { name: who(actor), lang: escape(item.name) })}</em>` });
  return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), whisper: knowers, content: `<strong>${escape(item.name)}:</strong> ${escape(text)}` });
}

/* -------------------------------------------- */
/*  Influência                                  */
/* -------------------------------------------- */

/** A social test: with a target it resists with Mente against the total; what it leaves lasts until the end of the scene. */
async function social(actor, key, mood, { paid = false, bonus = 0 } = {}) {
  const aim = firstTarget();
  const msg = await narrative(actor, key, "social", [], paid, bonus);
  if (!msg || !aim || (tokActor(aim) === actor)) return msg;
  const target = tokActor(aim);
  const total = msg.getFlag?.(SYSTEM_ID, "total") ?? 0;
  const r = await resist(target, "mente", total, "influencia", { source: actor });
  if (!r.passed) await write(target, { [`flags.${SYSTEM_ID}.tecHumor.${flagKey(actor.uuid)}`]: mood });
  await card(actor, key, [C(r.passed ? "moodResisted" : "moodSet", { name: who(target), other: who(actor), mood: C(`mood.${mood}`) })]);
  return msg;
}

/* -------------------------------------------- */
/*  Animais                                     */
/* -------------------------------------------- */

/** Get on the mount or off it. */
async function ride(actor) {
  const on = !mounted(actor);
  if (on) await applyEffect(actor, "montado", 1, { source: actor, quiet: true });
  else await setStacks(actor, "montado", 0);
  return report([C(on ? "mounted" : "dismounted", { name: who(actor) })], L("GM.Mastery.label"));
}

/** What a trained animal does on a click. */
async function training(actor, which) {
  if (which === "montaria") return ride(actor);
  const beast = partnerOf(actor) ?? partnerOf(actor, "ave");
  if (!beast) return ui.notifications.warn(T("pickPartnerHint", { which: T("partner.parceiro") }));
  const name = techniques(actor).find(i => i.system.chave === `animais.${which}`)?.name ?? which;
  if (["prospector", "forrageador", "provedor"].includes(which)) return rollTest(beast, "percepcao", L("GM.Attr.percepcao"), { subtitle: name, notes: [C(`train.${which}`, { name: escape(beast.name) })] });
  if (which === "rastreador") {
    const msg = await rollTest(beast, "percepcao", L("GM.Attr.percepcao"), { subtitle: name });
    await trail(actor, beast, name);
    return msg;
  }
  if (which === "guarda") {
    const on = !beast.getFlag(SYSTEM_ID, "tecGuarda");
    await write(beast, { [`flags.${SYSTEM_ID}.tecGuarda`]: on });
    return report([C(on ? "guardOn" : "guardOff", { name: who(beast) })], name);
  }
  if (which === "mensageiro") {
    const list = game.actors.filter(a => (a !== actor) && game.users.some(u => !u.isGM && a.testUserPermission(u, "OWNER")));
    const id = await pickFrom(name, C("messageWho"), list.map(a => ({ value: a.id, label: a.name })));
    const text = id && await askText(name, C("messageText"), 60);
    if (!text) return null;
    const to = game.actors.get(id);
    return ChatMessage.create({ whisper: [...new Set([game.user.id, ...ownersOf(to)])], speaker: ChatMessage.getSpeaker({ actor }), content: `<strong>${escape(beast.name)} → ${escape(to.name)}:</strong> ${escape(text)}` });
  }
  return report([C("train.carga", { name: who(beast) })], name);
}

/** Chevalier: the Garupa (an ally within 2 squares carried along) or the Ímpeto do Corcel. */
async function chevalier(actor, item, old) {
  const on = actor.getFlag(SYSTEM_ID, "tecGarupa");
  const pick = await choose(item?.name ?? nameOf(actor, "animais.chevalier"), [{ value: "impeto", label: C("steed") }, { value: "garupa", label: C(on ? "pillionOff" : "pillionOn") }]);
  if (pick === "impeto") return old(actor, item);
  if (pick !== "garupa") return null;
  if (on) {
    await write(actor, { [`flags.${SYSTEM_ID}.-=tecGarupa`]: null });
    return card(actor, "animais.chevalier", [C("pillionEnds", { name: who(actor) })]);
  }
  const tok = myTok(actor);
  const aim = firstTarget();
  if (!tok || !aim || !friendly(tok, aim) || (squares(tok, aim) > 2)) return ui.notifications.warn(C("pillionWho"));
  if (!mounted(actor)) return ui.notifications.warn(T("notMounted"));
  await write(actor, { [`flags.${SYSTEM_ID}.tecGarupa`]: aim.uuid });
  return card(actor, "animais.chevalier", [C("pillion", { name: who(actor), other: who(tokActor(aim)) })]);
}

/* -------------------------------------------- */
/*  Invocações                                  */
/* -------------------------------------------- */

const rankOf = text => String(text ?? "").match(/[A-G]/)?.[0] ?? "E";
const ORDER = ["G", ...GRADES];
const withinGrade = (rank, grade) => ORDER.indexOf(rank) <= ORDER.indexOf(grade);

/** A free place for a summon within 3 squares of its summoner. */
async function summonSpot(actor) {
  const tok = myTok(actor);
  if (!tok) { ui.notifications.warn(T("noToken")); return null; }
  const cell = await pickCellNear(tok, 3, C("summonWhere"));
  return cell ? { tok, cell } : null;
}

/** The rank of a creature sheet: the GM's mark of the Bestiário, else the sheet's rank (ranque of the Ficha tab). */
const creatureRank = d => (/[A-G]/.test(d.getFlag(SYSTEM_ID, "criatura")?.ranque ?? "") ? rankOf(d.getFlag(SYSTEM_ID, "criatura").ranque) : (d.system.ranqueAtual || d.system.ranque || "E"));
/**
 * What Invocações calls (user's rule, 2026-12-15): creatures of the type Invocação (and the Mesalfos), from the
 * Bestiário and the world's sheets, whose rank is the summoner's grade in Invocações or lower.
 */
async function callMesalfo(actor, item) {
  const pack = game.packs.get(`${SYSTEM_ID}.bestiario`);
  const grade = actor.system.maestria.invocacoes ?? "F";
  const summonable = d => (d.type === "character") && (hasType(d, "invocacao") || /mesalfo/i.test(d.system.details?.tipo ?? "")) && !d.getFlag(SYSTEM_ID, "summon") && withinGrade(creatureRank(d), grade);
  const docs = [...(await pack?.getDocuments() ?? []), ...game.actors.contents].filter(summonable);
  if (!docs.length) return ui.notifications.warn(C("summonNone", { grade }));
  const id = await pickFrom(item.name, C("summonPick"), docs.map(d => ({ value: d.uuid, label: `${d.name} (${creatureRank(d)})` })));
  const at = id && await summonSpot(actor);
  if (!at) return null;
  await gmOp("summonCreature", canvas.scene.uuid, id, { cell: at.cell, kind: "mesalfo", by: actor.uuid, spell: item.name, disposition: at.tok.disposition, owners: ownersOf(actor).filter(u => !game.users.get(u).isGM) });
  return card(actor, "invocacoes.mesalfo", [C("summoned", { name: who(actor), what: escape(docs.find(d => d.uuid === id).name) })]);
}

/** Familiares and Mímicos: the ones the text lists, by rank (a simple profile: the Bestiário has no sheet of them). */
async function callListed(actor, item, kindOf) {
  const grade = actor.system.maestria.invocacoes ?? "F";
  const list = [...String(item.system.descricao).matchAll(/Ranque\s+([A-G])\s*:\s*(.+)/g)].filter(m => withinGrade(m[1], grade)).flatMap(m => m[2].split(",").map(n => ({ rank: m[1], name: n.trim() })));
  if (!list.length) return ui.notifications.warn(C("summonNone", { grade }));
  const i = await pickFrom(item.name, C("summonPick"), list.map((x, k) => ({ value: String(k), label: `${x.name} (${x.rank})` })));
  const at = i && await summonSpot(actor);
  if (!at) return null;
  const x = list[Number(i)];
  await summon({ caster: actor, token: at.tok, name: item.name }, {
    name: x.name, img: (kindOf === "mimico") ? "icons/svg/chest.svg" : "icons/svg/pawprint.svg", cell: at.cell, kind: kindOf, tipo: (kindOf === "mimico") ? "Mímico" : "Fera · Familiar",
    energia: { E: 10, D: 15, C: 20 }[x.rank] ?? 10, deslocamento: (kindOf === "mimico") ? 0 : 5, disposition: at.tok.disposition, attrs: { percepcao: 3 }
  });
  return card(actor, item.system.chave, [C("summoned", { name: who(actor), what: escape(x.name) })]);
}

/* -------------------------------------------- */
/*  Fé                                          */
/* -------------------------------------------- */

/** Druída · Forma Selvagem: a creature of the Bestiário, of the god's kind and of the grade in Fé, for 3 rounds. */
async function wildShape(actor, item) {
  const key = "fe.druida";
  if (actor.getFlag(SYSTEM_ID, "tecForma")) return endShape(actor);
  // With two deities, the creatures of either
  const god = plain(deityNames(actor).join(" "));
  const kinds = [/okagi/.test(god) && "fera", /lehari/.test(god) && "ta-ur", /gloandi/.test(god) && "dracun"].filter(Boolean);
  const want = kinds.length ? new RegExp(kinds.join("|")) : null;
  if (!want) return ui.notifications.warn(C("shapeGod"));
  const grade = actor.system.maestria.fe ?? "F";
  const docs = (await game.packs.get(`${SYSTEM_ID}.bestiario`)?.getDocuments() ?? [])
    .filter(d => want.test(plain(d.system.details.tipo)) && !/boss/.test(plain(d.system.details.tipo)) && (rankOf(d.getFlag(SYSTEM_ID, "criatura")?.ranque) === grade));
  if (!docs.length) return ui.notifications.warn(C("shapeNone", { grade }));
  const uuid = await pickFrom(item?.name ?? nameOf(actor, key), C("shapePick"), docs.map(d => ({ value: d.uuid, label: d.name })).sort((a, b) => a.label.localeCompare(b.label)));
  const beast = docs.find(d => d.uuid === uuid);
  if (!beast || !(await spendTurnAction(actor, "movimento", nameOf(actor, key)))) return null;
  const weapons = beast.items.filter(i => i.type === "arma").map(i => {
    const d = i.toObject();
    delete d._id;
    d.name = `${d.name} (${beast.name})`;
    d.flags = { [SYSTEM_ID]: { usoUnico: true, forma: true, natural: "forma" } };
    return d;
  });
  if (weapons.length) await actor.createEmbeddedDocuments("Item", weapons, { gmRule: true });
  const until = round() + 3;
  const tokens = actor.getActiveTokens(false, true);
  const old = tokens.map(t => ({ id: t.uuid, src: t.texture.src, w: t.width, h: t.height }));
  const passo = Math.max(0, (beast.system.deslocamento?.base ?? 5) - (actor.system.deslocamento.base ?? 5));
  await write(actor, { [`flags.${SYSTEM_ID}.tecForma`]: { nome: beast.name, tipo: beast.system.details.tipo, passo, tokens: old } });
  await setState(actor, `${key}.forma`, { armed: until });
  for (const t of tokens) await write(t, { "texture.src": beast.prototypeToken.texture.src, width: beast.prototypeToken.width, height: beast.prototypeToken.height }, { gmForced: true });
  return card(actor, key, [T("shapeOn", { name: who(actor), form: escape(beast.name), until })]);
}
async function endShape(actor) {
  const f = actor.getFlag(SYSTEM_ID, "tecForma");
  if (!f) return null;
  for (const o of f.tokens ?? []) {
    const t = fromUuidSync(o.id);
    if (t) await write(t, { "texture.src": o.src, width: o.w, height: o.h }, { gmForced: true });
  }
  const ids = actor.items.filter(i => i.getFlag(SYSTEM_ID, "forma")).map(i => i.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids, { gmRule: true });
  await write(actor, { [`flags.${SYSTEM_ID}.-=tecForma`]: null });
  await clearState(actor, "fe.druida.forma");
  return card(actor, "fe.druida", [T("shapeEnds", { name: who(actor) })]);
}

/** Rito: Consagrar raises a zone (5×5) the undead cannot walk into; Purificar takes a simple negative effect of the target. */
async function rite(actor) {
  const key = "fe.rito";
  const pick = await choose(nameOf(actor, key), ["consagrar", "funeral", "purificar", "orientacao"].map(o => ({ value: o, label: T(`rite.${o}`) })));
  if (!pick) return null;
  const tok = myTok(actor);
  if ((pick === "consagrar") && tok) await createZone(null, { kind: "consagrado", label: T("rite.consagrar"), rect: boxAround(tok, 5), until: null, owner: actor.uuid, disposition: tok.disposition });
  if (pick === "purificar") {
    const target = firstTarget() ? tokActor(firstTarget()) : actor;
    const e = target.effects.contents.find(x => { const d = EFFECTS[[...(x.statuses ?? [])][0]]; return (d?.kind === "neg") && !d.complex; });
    if (e) await setStacks(target, [...e.statuses][0], 0);
  }
  return card(actor, key, [T(`riteText.${pick}`, { name: who(actor) })]);
}

/* -------------------------------------------- */
/*  Registering                                 */
/* -------------------------------------------- */

/** Give a technique a new click, keeping the old one at hand. */
const wrap = (key, fn) => {
  const old = MASTERY[key]?.use ?? null;
  def(key, { ...(MASTERY[key] ?? {}), use: (actor, item) => fn(actor, item ?? techOf(actor, key), old) });
};

export function registerClasses() {
  CONFIG.GM.scholarFields = scholarFields;

  /* ---------- Conhecimento ---------- */
  for (const f of FIELDS) {
    const key = `conhecimento.${f}`;
    const test = MASTERY[key]?.test ?? "sabedoria";
    wrap(key, async (actor, item, old) => {
      if ((f !== "medicina") && knows(actor, "conhecimento.erudito") && (actor.getFlag(SYSTEM_ID, "tecAreas") ?? []).includes(f)) {
        await card(actor, key, [C("fieldKnown", { name: who(actor) })]);
        return item.toChat();
      }
      return old ? old(actor, item) : narrative(actor, key, test);
    });
  }
  for (const lang of ["hermes", "ladon", "pan", "metis", "quiron", "inari"]) wrap(`conhecimento.${lang}`, speak);
  for (const [k, pick] of [["automato-de-combate", "automato"], ["sentinela-mecanica", "sentinela"], ["engenho-de-guerra", "engenho"]]) {
    wrap(`conhecimento.${k}`, async actor => {
      if (!knows(actor, "conhecimento.mecanicista")) return ui.notifications.warn(C("needsMechanist"));
      const msg = await mechanist(actor, null, pick);
      const tok = myTok(actor);
      // Sensores Ópticos: what hides within 15 squares
      if (msg && (pick === "sentinela") && tok) {
        const hidden = sceneTokens().filter(t => hostile(tok, t) && (squares(tok, t) <= 15) && tokActor(t).effects.some(e => e.statuses?.has("oculto") || e.statuses?.has("invisivel")));
        if (hidden.length) await ChatMessage.create({ whisper: ownersOf(actor), content: C("sensors", { names: hidden.map(t => `${escape(t.name)} (${windOf(tok, t)}, ${squares(tok, t)})`).join(", ") }) });
      }
      return msg;
    });
  }
  wrap("conhecimento.grimorio-desperto", actor => (knows(actor, "conhecimento.escriba") ? scribe(actor, null, "book") : ui.notifications.warn(C("needsScribe"))));
  wrap("conhecimento.pena-viva", actor => (knows(actor, "conhecimento.escriba") ? scribe(actor, null, "pen") : ui.notifications.warn(C("needsScribe"))));

  /* ---------- Performáticas ---------- */
  wrap("performatica.ritmo-do-trabalho", async (actor, item) => {
    const tok = myTok(actor);
    const list = tok ? sceneTokens().filter(t => (t === tok) || (friendly(tok, t) && (squares(tok, t) <= 6))) : [];
    const picked = await pickTokens(item.name, C("rhythmWho"), list);
    if (!picked.length) return item.toChat();
    for (const t of picked) await write(tokActor(t), { [`flags.${SYSTEM_ID}.tecRitmo`]: 2 });
    return card(actor, "performatica.ritmo-do-trabalho", [C("rhythm", { names: picked.map(t => who(tokActor(t))).join(", ") })]);
  });
  wrap("performatica.codigo-harmonico", async (actor, item) => {
    const pick = await choose(item.name, ["perigo", "recuo", "livre", "reuniao", "intrusos"].map(s => ({ value: s, label: C(`signal.${s}`) })));
    if (!pick) return null;
    const tok = myTok(actor);
    const ids = new Set([game.user.id, ...sceneTokens().filter(t => tok && friendly(tok, t)).flatMap(t => ownersOf(tokActor(t)))]);
    return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), whisper: [...ids], content: C("signalHeard", { name: who(actor), what: C(`signal.${pick}`) }) });
  });

  /* ---------- Busca, Movimentação ---------- */
  wrap("busca.rastreador", async (actor, item) => {
    const msg = await narrative(actor, "busca.rastreador", "percepcao");
    if (msg) await trail(actor, actor, item.name);
    return msg;
  });
  wrap("movimentacao.pioneiro", actor => narrative(actor, "movimentacao.pioneiro", "agilidade"));

  /* ---------- Influência, Fé ---------- */
  for (const [key, mood] of [["convencer-o-impossivel", "convencido"], ["isca-social", "curioso"], ["flerte", "favoravel"], ["boa-impressao", "favoravel"]]) wrap(`influencia.${key}`, actor => social(actor, `influencia.${key}`, mood));
  wrap("influencia.apelo-irresistivel", actor => social(actor, "influencia.apelo-irresistivel", "convencido", { paid: true, bonus: 5 }));
  wrap("influencia.palavra-na-ferida", async (actor, item) => {
    const pick = await choose(item.name, ["provocar", "acalmar", "culpa", "ambicao", "duvida", "confianca"].map(o => ({ value: o, label: T(`wound.${o}`) })));
    return pick ? social(actor, "influencia.palavra-na-ferida", pick, { paid: true }) : null;
  });
  wrap("fe.mao-estendida", actor => social(actor, "fe.mao-estendida", "redimido"));
  wrap("fe.rito", rite);
  wrap("fe.druida", wildShape);

  /* ---------- Animais, Invocações ---------- */
  for (const k of ["prospector", "forrageador", "rastreador", "provedor", "guarda", "mensageiro", "montaria", "carga"]) wrap(`animais.${k}`, actor => training(actor, k));
  wrap("animais.montaria-confiavel", ride);
  wrap("animais.chevalier", chevalier);
  wrap("invocacoes.mesalfo", callMesalfo);
  wrap("invocacoes.sobre-invocacoes", callMesalfo);
  wrap("invocacoes.familiares", (actor, item) => callListed(actor, item, "familiar"));
  wrap("invocacoes.mimicos", (actor, item) => callListed(actor, item, "mimico"));

  /* ---------- Finta do Pistoleiro: the moves ---------- */
  const spendFeint = me => setState(me, "vetorial.aventureiro.finta", { ...(stateOf(me, "vetorial.aventureiro.finta") ?? {}), spent: true });
  OPS.feintRoll = async (message, button, me) => {
    const mine = myTok(me);
    const cell = mine && await pickCellNear(mine, 2, T("pickStepN", { n: 2 }));
    if (!cell) return false;
    await spendFeint(me);
    await write(mine, { x: cell.c * size(), y: cell.r * size() }, { gmFree: true });
    return report([C("feintRolled", { name: who(me) })], nameOf(me, "vetorial.aventureiro"));
  };
  OPS.feintVault = async (message, button, me) => {
    const mine = myTok(me);
    const tok = tokOfUuid(button.dataset.target);
    const cell = mine && tok && await pickCellNear(mine, 4, T("pickStepN", { n: 4 }));
    if (!cell) return false;
    const d = dirTo(mine, tok);
    const t = cellOf(tok);
    if ((((cell.c - t.c) * d.dx) + ((cell.r - t.r) * d.dy)) <= 0) { ui.notifications.warn(C("otherSide")); return false; }
    await spendFeint(me);
    await write(mine, { x: cell.c * size(), y: cell.r * size() }, { gmForced: true });
    return report([C("feintVaulted", { name: who(me), other: who(tokActor(tok)) })], nameOf(me, "vetorial.aventureiro"));
  };

  /* ---------- One more target ---------- */
  onTrigger("attackTargets", async (targets, actor, item, opts) => {
    const tok = myTok(actor);
    const main = targets[0];
    if (!tok || !main || (targets.length !== 1) || opts.technique || opts.extra || opts.pair) return targets;
    const cat = catOf(item);
    // Perfurar: the foes on the way and the one past the main target
    if ((cat === "hastes") && knows(actor, "hastes.perfurar")) {
      const path = pathCells(cellOf(tok), cellOf(main)).slice(1);
      const d = dirTo(tok, main);
      const at = cellOf(main);
      path.push({ c: at.c + (d.dx * Math.max(1, Math.round(main.width))), r: at.r + (d.dy * Math.max(1, Math.round(main.height))) });
      const list = sceneTokens().filter(t => (t !== main) && hostile(tok, t) && covers(t, path));
      const more = await pickTokens(nameOf(actor, "hastes.perfurar"), C("pierceWho"), list);
      opts.through = more.map(t => t.uuid);
      return [...targets, ...more];
    }
    // Flechas Gêmeas: a second target for the first basic attack of the round
    if ((cat === "vetorial") && (stateOf(actor, "vetorial.atirador-de-elite.gemeas")?.armed === roundKey())) {
      const reach = reachSet(item);
      const list = sceneTokens().filter(t => (t !== main) && hostile(tok, t) && reach.has(squares(tok, t)));
      const id = list.length ? await pickFrom(nameOf(actor, "vetorial.atirador-de-elite"), C("twinWho"), [...list.map(t => ({ value: t.id, label: t.name })), { value: "", label: "—" }]) : null;
      const second = list.find(t => t.id === id);
      return second ? [...targets, second] : targets;
    }
    return targets;
  });

  /* ---------- Tests ---------- */
  onTrigger("testMods", async (mods, actor, key, opts) => {
    if (["busca.nada-se-esconde", "movimentacao.pioneiro"].includes(opts?.technique)) {
      mods.advantage = true;
      mods.notes.push(C("advantage"));
    }
    const rhythm = actor.getFlag(SYSTEM_ID, "tecRitmo");
    if (rhythm) {
      await write(actor, { [`flags.${SYSTEM_ID}.-=tecRitmo`]: null });
      mods.bonus += rhythm;
      mods.notes.push(`${C("rhythmName")}: +${rhythm}`);
    }
    // Cetrário · Visão Compartilhada: the bird gets +2 on Percepção
    if ((key === "percepcao") && game.actors.some(a => knows(a, "animais.cetrario") && (partnerOf(a, "ave") === actor))) {
      mods.bonus += 2;
      mods.notes.push(`${C("birdEyes")}: +2`);
    }
    return mods;
  });

  /* ---------- Forma Selvagem: only the weapons of the shape ---------- */
  onTrigger("weaponGate", (ok, actor, item) => {
    if (!ok || !actor.getFlag(SYSTEM_ID, "tecForma") || item.getFlag(SYSTEM_ID, "natural") || item.getFlag(SYSTEM_ID, "desarmado")) return ok;
    ui.notifications.warn(C("shapeWeapon", { name: actor.name }));
    return false;
  });
  onTrigger("roundStart", async () => {
    for (const t of sceneTokens()) {
      const a = tokActor(t);
      if (!a?.getFlag(SYSTEM_ID, "tecForma")) continue;
      const until = stateOf(a, "fe.druida.forma")?.armed;
      if (!until || (until <= round())) await endShape(a);
    }
  });

  /* ---------- Guarda: nobody near the watch is taken unawares ---------- */
  onTrigger("effectIn", (n, target, id) => {
    if (id !== "desavisado") return n;
    const tok = tokenOfActor(target);
    return (tok && sceneTokens().some(t => tokActor(t)?.getFlag(SYSTEM_ID, "tecGuarda") && ((t === tok) || friendly(tok, t)) && (squares(tok, t) <= 2))) ? 0 : n;
  });

  /* ---------- Machines destroyed must be repaired ---------- */
  onTrigger("damaged", async (actor, dmg, ctx) => {
    const s = actor.getFlag(SYSTEM_ID, "summon");
    if ((s?.kind !== "maquina") || !s.data?.maquina || ((ctx.energia ?? 1) > 0) || !s.by) return;
    const owner = fromUuidSync(s.by);
    if (owner) await write(owner, { [`flags.${SYSTEM_ID}.tecQuebrada.${s.data.maquina}`]: true });
  });

  /* ---------- Movement ---------- */
  ZONES.consagrado = { color: "#fff3b0" };
  Hooks.on("preMoveToken", (doc, movement, operation) => {
    if (operation?.gmForced || !doc.actor || !kind.undead(doc.actor)) return;
    const d = movement.destination ?? {};
    const inside = p => zones().some(z => (z.kind === "consagrado") && covers(doc, zoneCells(z), p));
    if (!inside({ x: d.x ?? doc.x, y: d.y ?? doc.y }) || inside({ x: doc.x, y: doc.y })) return;
    ui.notifications.warn(C("holyGround", { name: doc.name }));
    return false;
  });
  Hooks.on("moveToken", async (doc, movement, operation) => {
    if (!isGM() || !doc.actor) return;
    const from = { x: movement?.origin?.x ?? doc.x, y: movement?.origin?.y ?? doc.y };
    const to = { x: movement?.destination?.x ?? doc.x, y: movement?.destination?.y ?? doc.y };
    // Garupa: the ally rides along
    const rider = !operation?.gmForced && doc.actor.getFlag(SYSTEM_ID, "tecGarupa");
    const ally = rider ? fromUuidSync(rider) : null;
    if (ally && (ally.parent === doc.parent)) await ally.update({ x: ally.x + (to.x - from.x), y: ally.y + (to.y - from.y) }, { gmForced: true });
    // Instinto de Perigo: a hidden trap or foe within 2 squares
    if (!knows(doc.actor, "busca.instinto-de-perigo")) return;
    const at = { c: Math.round(to.x / size()), r: Math.round(to.y / size()) };
    const trap = zones().find(z => (z.disposition !== doc.disposition) && (z.hidden || (z.kind === "granada")) && zoneCells(z).some(cell => (Math.abs(at.c - cell.c) + Math.abs(at.r - cell.r)) <= 2));
    const foe = sceneTokens().find(t => (t.hidden || tokActor(t)?.effects.some(e => e.statuses?.has("invisivel"))) && foes(t, doc) && (squares(t, doc, null, to) <= 2));
    const what = trap?.id ?? foe?.id;
    if (!what || (doc.actor.getFlag(SYSTEM_ID, "tecPerigo") === `${what}.${round()}`)) return;
    await doc.actor.setFlag(SYSTEM_ID, "tecPerigo", `${what}.${round()}`);
    await ChatMessage.create({ whisper: ownersOf(doc.actor), content: `<div class="gm-card gm-card--auto gm-card--mastery"><p>${C("danger", { name: who(doc.actor) })}</p></div>` });
  });

  /* ---------- End of the combat ---------- */
  onTrigger("combatEnd", async combat => {
    for (const a of new Set(combat.combatants.map(c => c.actor).filter(Boolean))) {
      if (a.getFlag(SYSTEM_ID, "tecForma")) await endShape(a);
      const drop = {};
      for (const f of ["tecHumor", "tecRitmo", "tecGarupa", "tecPerigo"]) if (a.getFlag(SYSTEM_ID, f) !== undefined) drop[`flags.${SYSTEM_ID}.-=${f}`] = null;
      if (!foundry.utils.isEmpty(drop)) await a.update(drop);
    }
  });
}
