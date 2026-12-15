/**
 * The abilities of the Blood Heritages (Heranças Sanguíneas) and their types, every one of them working by itself:
 * - passives hang on the triggers of the pipelines (effects.mjs: effectIn, effectLanded, damageIn, damaged, healIn,
 *   healed, barrierGiven, castMods, accident, castButtons, rollButtons, maintenance, combatStart, combatEnd, mindFail);
 * - actions are a click on the sheet ("Habilidades da Herança") and reactions are buttons on the chat cards;
 * - recharges (the d6 of the Baforada, the Encantamento de Atração, the Carga Sangrenta) roll at the maintenance, and
 *   the "once per combat / scene / chapter" ones are counted.
 * Which abilities a character has comes from the names of its Herança Sanguínea and Tipo de Herança items.
 */
import { ACCIDENTS, ARCANOS, GRADES, SYSTEM_ID } from "./config.mjs";
import { effectStacks } from "./data.mjs";
import {
  CHAT_ACTIONS, EFFECTS, applyBarrier, applyDamage, applyEffect, applyHealing, beginAction, effectOf, gainMana, onTrigger, push, resist, setStacks,
  spendMana, write
} from "./effects.mjs";
import { adjacent, allies, difficultAt, foes, squares, tokensOf } from "./grid.mjs";
import { ran } from "./combat.mjs";
import { chebyshev, kind } from "./spell-engine.mjs";
import {
  accidentOf, actorOfToken, attributeValue, cardHTML, critOf, effectButtons, effectDC, flagKey, isCritHit, receivers, rollApplied, rollAttack,
  tokenOfActor, asSpellItem
} from "./rolls.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const escape = s => foundry.utils.escapeHTML(String(s ?? ""));
const { DialogV2 } = foundry.applications.api;
const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const who = actor => `<strong>${escape(actor?.name)}</strong>`;

/* -------------------------------------------- */
/*  Who has what                                */
/* -------------------------------------------- */

/** The blood of a character: heritage, type, the heritage's choice (Armadura de Escamas) and the type's (house). */
export function bloodOf(actor) {
  const her = actor?.items?.find(i => i.type === "heranca");
  const lin = actor?.items?.find(i => i.type === "linhagem");
  return {
    heranca: plain(her?.name ?? lin?.system.heranca ?? ""), tipo: plain(lin?.name ?? ""),
    escolha: her?.system.escolha?.chosen || "", casa: lin?.system.escolha?.chosen || ""
  };
}
const isH = (actor, h) => bloodOf(actor).heranca === plain(h);
const isT = (actor, t) => bloodOf(actor).tipo === plain(t);

/** Armadura de Escamas: the choice → the arcano it is immune to, and what its Baforada does. */
const SCALES = {
  "sol imperial": { arcano: "sol", type: "magico", effect: "ofuscado", n: 3, resist: "corpo", heal: true },
  "ceu alabama": { arcano: "ceu", type: "eletrico", effect: "choque", n: 3, resist: "mente" },
  "terra obelisco": { arcano: "terra", type: "fisico", effect: "queimadura", n: 3, resist: "corpo" },
  "agua preamar": { arcano: "agua", type: "frio", effect: "geladura", n: 2, resist: "mente" },
  "lua cheia plenilunio": { arcano: "lua", type: "magico", effect: "desorientar", n: 3, resist: "mente", push: 2 },
  "lua nova neomenio": { arcano: "ruina", type: "magico", effect: "anticura", n: 3, resist: "corpo" }
};
const scalesOf = actor => (isH(actor, "Dracun Squama") ? SCALES[plain(bloodOf(actor).escolha)] ?? null : null);

/** The Vathal auras: the arcano each type amplifies and the one whose accidents it softens. */
const AURAS = {
  "va thol": { amp: "sol", accident: "sol" }, "va rua": { amp: "lua", accident: "lua" }, "va tars": { amp: "estrela", accident: "estrela" },
  "thal yks": { amp: "ceu", accident: "ceu" }, "thal eas": { amp: "agua", accident: "agua" },
  "thal dowo": { amp: "protecao", accident: "protecao" }, "thal gid": { amp: "terra", accident: "terra" }
};
const auraOf = actor => (isH(actor, "Vathal") ? AURAS[bloodOf(actor).tipo] ?? null : null);

/** The level of a character in an arcano: its grade in the Maestria discipline of the arcano (F = 1 … S = 7). */
const arcanoLevel = (actor, arcano) => {
  const disc = ARCANOS[arcano]?.disciplina;
  return disc ? GRADES.indexOf(actor.system.maestria?.[disc] ?? "F") + 1 : 0;
};

/** The threads of the Tecelão Prismático: the shared table (d6) and the Alabastro of each type (d4). */
const THREADS = { 2: "ametista", 3: "ambar", 4: "esmeralda", 5: "carmesim" };
const ALABASTER = {
  leprechaum: ["turquesa", "verdejante", "lilas", "iris"],
  hada: ["sepia", "opalino", "violeta", "jade"],
  caepora: ["cereja", "girassol", "jasmim", "orquidea"]
};

/* -------------------------------------------- */
/*  The list                                    */
/* -------------------------------------------- */

/**
 * Every ability: id, heritage (and type), kind ("passiva", "acao", "reacao", "manutencao"), its use on a click,
 * a recharge ("acc": the d6 adds up to 6; "six": only a 6) or a limit ("combate", "cena", "capitulo").
 */
export const ABILITIES = [
  { id: "vislumbre", heranca: "Morleniano", kind: "reacao" },
  { id: "improvisacao", heranca: "Morleniano", tipo: "Plebeu", kind: "acao", use: improvise },
  { id: "dinheiro", heranca: "Morleniano", tipo: "Nobre", kind: "acao", use: moneyTalks },
  { id: "capital", heranca: "Morleniano", tipo: "Nobre", kind: "acao", use: restoreCapital },
  { id: "escamas", heranca: "Dracun Squama", kind: "passiva" },
  { id: "baforada", heranca: "Dracun Squama", kind: "acao", recarga: "acc", use: breath },
  { id: "lascas", heranca: "Dracun Squama", tipo: "Draco", kind: "passiva", uso: "combate" },
  { id: "inflexiveis", heranca: "Dracun Squama", tipo: "Sauro", kind: "passiva", use: saurianSize },
  { id: "tirano", heranca: "Dracun Squama", tipo: "Vorme", kind: "acao", use: wings },
  { id: "asasFolkas", heranca: "Folkas", kind: "acao", use: wings },
  { id: "tecelao", heranca: "Folkas", kind: "manutencao", use: dropThread },
  { id: "essencia", heranca: "Deva", kind: "passiva" },
  { id: "shanti", heranca: "Deva", kind: "acao", use: shanti },
  { id: "nirvana", heranca: "Deva", tipo: "Legna", kind: "acao", uso: "cena", use: nirvana },
  { id: "moksha", heranca: "Deva", tipo: "Tramudi", kind: "passiva", use: wings },
  { id: "emanacao", heranca: "Titã", kind: "acao", uso: "combate", use: emanation },
  { id: "artesao", heranca: "Titã", kind: "acao", use: artisan },
  { id: "instinto", heranca: "Titã", tipo: "Kourós", kind: "reacao" },
  { id: "tesouro", heranca: "Titã", tipo: "Kourós", kind: "acao", use: legendaryTreasure },
  { id: "estrutura", heranca: "Titã", tipo: "Aeterós", kind: "reacao" },
  { id: "montanha", heranca: "Titã", tipo: "Dvegar", kind: "reacao" },
  { id: "telestesia", heranca: "Marebito", kind: "acao", use: telesthesia },
  { id: "dadiva", heranca: "Marebito", tipo: "Genma", kind: "passiva" },
  { id: "adversidade", heranca: "Marebito", tipo: "Kishin", kind: "passiva" },
  { id: "sedimentacao", heranca: "Marebito", tipo: "Jirae", kind: "passiva" },
  { id: "devorar", heranca: "Marebito", tipo: "Yoma", kind: "passiva" },
  { id: "sentidos", heranca: "Eranko", kind: "passiva", use: pickSenses },
  { id: "senhor", heranca: "Eranko", tipo: "Híbrido", kind: "acao", use: lordOfKind },
  { id: "fera", heranca: "Eranko", tipo: "Híbrido", kind: "acao", uso: "capitulo", use: innerBeast },
  { id: "ferais", heranca: "Eranko", tipo: "Grande Fera", kind: "acao", use: actor => naturalAttack(actor, "ferais") },
  { id: "coracao", heranca: "Vathal", kind: "acao", use: greenHeart },
  { id: "aura", heranca: "Vathal", kind: "reacao" },
  { id: "asasYks", heranca: "Vathal", tipo: "Thal Yks", kind: "acao", use: wings },
  { id: "aquatico", heranca: "Vathal", tipo: "Thal Eas", kind: "passiva" },
  { id: "telurica", heranca: "Vathal", tipo: "Thal Gid", kind: "acao", use: burrow },
  { id: "naturais", heranca: "Ta-Ur", kind: "acao", use: actor => naturalAttack(actor, "naturais") },
  { id: "erratica", heranca: "Ta-Ur", kind: "passiva" },
  { id: "atracao", heranca: "Ta-Ur", tipo: "Fauno", kind: "reacao", recarga: "six", use: actor => attraction(actor, null) },
  { id: "carga", heranca: "Ta-Ur", tipo: "Auroque", kind: "acao", recarga: "six", use: bloodyCharge },
  { id: "labirintica", heranca: "Ta-Ur", tipo: "Auroque", kind: "passiva" },
  { id: "equino", heranca: "Ta-Ur", tipo: "Galopalma", kind: "passiva" },
  { id: "afinidade", heranca: "Ta-Ur", tipo: "Galopalma", kind: "reacao" }
];
const BY_ID = Object.fromEntries(ABILITIES.map(a => [a.id, a]));

/** The abilities a character has. */
export const abilitiesOf = actor => ABILITIES.filter(a => isH(actor, a.heranca) && (!a.tipo || isT(actor, a.tipo)));
const hasAbility = (actor, id) => !!actor && abilitiesOf(actor).some(a => a.id === id);

/** State of an ability: { recarga: null | number, usado: bool }. */
const stateOf = (actor, id) => actor.getFlag(SYSTEM_ID, `hab.${id}`) ?? {};
const ready = (actor, id) => {
  const s = stateOf(actor, id);
  return !s.usado && ((s.recarga === undefined) || (s.recarga === null));
};
async function spend(actor, id) {
  const a = BY_ID[id];
  if (a.recarga) await write(actor, { [`flags.${SYSTEM_ID}.hab.${id}.recarga`]: 0 });
  if (a.uso) await write(actor, { [`flags.${SYSTEM_ID}.hab.${id}.usado`]: true });
}

/** What the sheet shows of each ability. */
export function abilitiesView(actor) {
  return abilitiesOf(actor).map(a => {
    const s = stateOf(actor, a.id);
    let state = "";
    if (a.recarga && (s.recarga !== undefined) && (s.recarga !== null)) state = F("GM.Ability.recharging", { n: s.recarga });
    else if (a.uso && s.usado) state = L(`GM.Ability.used.${a.uso}`);
    if (a.id === "tecelao") {
      const fio = actor.getFlag(SYSTEM_ID, "fio");
      state = fio ? L(`GM.Ability.fio.${fio}`) : L("GM.Ability.noThread");
    }
    if (a.id === "shanti" && actor.getFlag(SYSTEM_ID, "shanti")) state = F("GM.Ability.linked", { name: fromUuidSync(actor.getFlag(SYSTEM_ID, "shanti"))?.name ?? "?" });
    if (a.id === "coracao" && actor.getFlag(SYSTEM_ID, "coracao")) state = F("GM.Ability.linked", { name: fromUuidSync(actor.getFlag(SYSTEM_ID, "coracao"))?.name ?? "?" });
    if (a.id === "emanacao" && actor.getFlag(SYSTEM_ID, "emanacao")) state = L("GM.Ability.active");
    if (a.id === "artesao") {
      const marks = actor.getFlag(SYSTEM_ID, "marcas") ?? [];
      if (marks.length) state = marks.map(m => L(`GM.Ability.mark.${m}`)).join(", ");
    }
    if (a.id === "sentidos") state = (actor.getFlag(SYSTEM_ID, "sentidos") ?? []).map(k => L(`GM.Ability.sense.${k}`)).join(", ") || L("GM.Ability.pickSenses");
    if (a.id === "telestesia" && actor.getFlag(SYSTEM_ID, "prever")) state = F("GM.Ability.foreseeing", { name: fromUuidSync(actor.getFlag(SYSTEM_ID, "prever"))?.name ?? "?" });
    return {
      id: a.id, kind: a.kind, kindLabel: L(`GM.Ability.kind.${a.kind}`), name: L(`GM.Ability.${a.id}.name`), text: L(`GM.Ability.${a.id}.text`),
      state, usable: !!a.use, ready: ready(actor, a.id) || !(a.recarga || a.uso)
    };
  });
}

/** A click on an ability of the sheet. */
export async function useAbility(actor, id) {
  const a = BY_ID[id];
  if (!a?.use || !hasAbility(actor, id)) return null;
  if ((a.recarga || a.uso) && !ready(actor, id) && (id !== "tecelao") && !((id === "emanacao") && actor.getFlag(SYSTEM_ID, "emanacao"))) return ui.notifications.warn(F("GM.Ability.notReady", { name: L(`GM.Ability.${id}.name`) }));
  return a.use(actor);
}

/** The GM renews every limited use (a new chapter) and every recharge. */
export async function renewAbilities(actor) {
  await actor.unsetFlag(SYSTEM_ID, "hab");
  ui.notifications.info(F("GM.Ability.renewed", { name: actor.name }));
}

/* -------------------------------------------- */
/*  Small tools                                 */
/* -------------------------------------------- */

async function report(lines, title) {
  lines = lines.filter(Boolean);
  if (!lines.length) return null;
  return ChatMessage.create({
    content: `<div class="gm-card gm-card--auto gm-card--ability"><header><div><small>${L("GM.Ability.label")}</small><h3>${escape(title)}</h3></div></header><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul></div>`
  });
}
const abilityName = id => L(`GM.Ability.${id}.name`);

/** A dialog that returns the form's values (or null). */
async function ask(title, content, label = L("GM.Ability.confirm")) {
  return DialogV2.prompt({
    window: { title }, classes: ["guerreirosmagicos", "gm-dialog"], content: `<div class="gm-choices">${content}</div>`,
    ok: { label, callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object },
    rejectClose: false
  });
}

/** The one token the user aims at (warns otherwise). */
function oneTarget() {
  const t = [...game.user.targets][0]?.document;
  if (!t) ui.notifications.warn(L("GM.Ability.needTarget"));
  return t ?? null;
}

/** Turn Voador on (or off, if already flying). */
async function wings(actor) {
  if (effectStacks(actor).voador) {
    await setStacks(actor, "voador", 0);
    return report([F("GM.Ability.landed", { name: who(actor) })], L("GM.Ability.wingsTitle"));
  }
  if (!(await beginAction(actor, "ability", { acao: "movimento" }))) return null;
  await applyEffect(actor, "voador", 1, { fromAbility: true, quiet: true });
  return report([F("GM.Ability.flying", { name: who(actor) })], L("GM.Ability.wingsTitle"));
}

/** Remove one simple negative effect (the most recent). */
async function cleanseOne(actor) {
  const neg = actor.effects.contents.filter(e => { const d = EFFECTS[[...(e.statuses ?? [])][0]]; return (d?.kind === "neg") && !d.complex; })
    .sort((a, b) => (b._stats?.createdTime ?? 0) - (a._stats?.createdTime ?? 0));
  if (!neg.length) return null;
  const name = EFFECTS[[...neg[0].statuses][0]].name;
  await setStacks(actor, [...neg[0].statuses][0], 0);
  return name;
}

/* -------------------------------------------- */
/*  Morleniano                                  */
/* -------------------------------------------- */

/** Itens Improvisados the Plebeu makes during a rest. */
const IMPROVISED = ["Corda", "Gancho", "Tocha", "Vara", "Bandagem", "Cobertor", "Chave"];

async function improvise(actor) {
  if (game.combat?.started && game.combat.combatants.some(c => c.actor === actor)) return ui.notifications.warn(L("GM.Class.restOnly"));
  const data = await ask(abilityName("improvisacao"), `<p>${L("GM.Ability.improvisacao.ask")}</p>
    <select name="item">${IMPROVISED.map(i => `<option>${i}</option>`).join("")}</select>`);
  if (!data) return null;
  const made = `${data.item} ${["Gancho", "Cobertor"].includes(data.item) ? "Improvisado" : "Improvisada"}`;
  await actor.createEmbeddedDocuments("Item", [{ name: made, type: "objeto", system: { quantidade: 1, descricao: L("GM.Ability.improvisacao.desc") }, flags: { [SYSTEM_ID]: { improvisado: true, usoUnico: true } } }]);
  return report([F("GM.Ability.improvisacao.done", { name: who(actor), item: escape(made) })], abilityName("improvisacao"));
}

/** Dinheiro fala!!: spend Capital for a mundane item (Comum 1, Especializado 2, Raro 3). */
async function moneyTalks(actor) {
  if (game.combat?.started && game.combat.combatants.some(c => c.actor === actor)) return ui.notifications.warn(L("GM.Class.restOnly"));
  const cap = actor.system.capital;
  const data = await ask(abilityName("dinheiro"), `<p>${F("GM.Ability.dinheiro.ask", { n: cap.value, max: cap.max })}</p>
    <input type="text" name="item" placeholder="${L("GM.Ability.dinheiro.itemName")}">
    <select name="custo"><option value="1">${L("GM.Ability.dinheiro.comum")}</option><option value="2">${L("GM.Ability.dinheiro.especializado")}</option><option value="3">${L("GM.Ability.dinheiro.raro")}</option></select>`);
  if (!data?.item) return null;
  const cost = Number(data.custo) || 1;
  if (cap.value < cost) return ui.notifications.warn(F("GM.Ability.dinheiro.poor", { n: cap.value }));
  await actor.update({ "system.capital.value": cap.value - cost });
  await actor.createEmbeddedDocuments("Item", [{ name: data.item, type: "objeto", system: { quantidade: 1, descricao: L("GM.Ability.dinheiro.desc") } }]);
  return report([F("GM.Ability.dinheiro.done", { name: who(actor), item: escape(data.item), n: cost })], abilityName("dinheiro"));
}

async function restoreCapital(actor) {
  await actor.update({ "system.capital.value": actor.system.capital.max });
  return report([F("GM.Ability.capital.done", { name: who(actor), n: actor.system.capital.max })], abilityName("capital"));
}

/**
 * Vislumbre Estratégico: 2 Mana per point moved on a die, up or down. A critical made this way hits for sure
 * whatever the Defesa, but does not double damage or stacks.
 */
CHAT_ACTIONS.vislumbre = {
  allowed: (message, actor) => !!actor?.isOwner,
  run: async (message, button, actor) => {
    const data = message.flags[SYSTEM_ID];
    if (data.used?.includes("vislumbre")) return null;
    const roll = message.rolls[0];
    if (!roll) return null;
    const dice = roll.dice.flatMap(d => d.results.filter(r => r.active !== false).map(r => ({ value: r.result, faces: d.faces })));
    const form = await ask(abilityName("vislumbre"), `<p>${F("GM.Ability.vislumbre.ask", { mana: actor.system.mana.value })}</p>
      <div class="gm-picks">${dice.map((d, i) => `<label class="gm-pick">d${d.faces} <input type="number" name="d${i}" value="${d.value}" min="1" max="${d.faces}"></label>`).join("")}</div>`);
    if (!form) return null;
    const faces = dice.map((d, i) => Math.max(1, Math.min(d.faces, Number(form[`d${i}`]) || d.value)));
    const moved = faces.reduce((acc, f, i) => acc + Math.abs(f - dice[i].value), 0);
    if (!moved) return null;
    if (!(await spendMana(actor, moved * 2))) return ui.notifications.warn(F("GM.Magic.noMana", { n: actor.system.mana.value }));
    const total = roll.total + faces.reduce((acc, f, i) => acc + (f - dice[i].value), 0);
    const item = data.itemId ? asSpellItem(actor.items.get(data.itemId)) : null;
    const needed = (data.kind === "attack") ? (item?.system.critico ?? 2) : 3;
    const fake = {};
    fake.dice = dice.map((d, i) => ({ faces: d.faces, results: [{ result: faces[i], active: true }] }));
    const crit = critOf(fake, needed);
    const sure = isCritHit(crit.crit);
    const view = { formula: roll.formula, total };
    const lines = [F("GM.Ability.vislumbre.paid", { name: who(actor), n: moved * 2, moved })];
    const flags = { ...data, used: [], crit: sure ? "vislumbre" : (crit.crit === "fumble" ? "fumble" : null) };
    let buttons = "";
    let extra = "";
    if (data.kind === "attack") {
      const checks = (data.checks ?? []).map(c => ({ ...c, hit: sure || ((crit.crit !== "fumble") && ((total + c.hitMod) >= c.defesa)) }));
      flags.hitUuids = checks.filter(c => c.hit).map(c => c.uuid);
      flags.perTarget = Object.fromEntries(checks.filter(c => c.hit).map(c => [flagKey(c.uuid), { bonus: c.dmg ?? 0, dice: c.dice ?? 0 }]));
      extra = checks.length ? `<ul class="gm-targets">${checks.map(c => `<li class="${c.hit ? "is-hit" : "is-miss"}">${escape(c.name)} <small>(${L("GM.Derived.defesa")} ${c.defesa})</small>: <strong>${L(c.hit ? "GM.Roll.hit" : "GM.Roll.miss")}</strong></li>`).join("")}</ul>` : "";
      if (item?.system.dano) buttons += `<button type="button" data-gm-action="damage"><i class="fa-solid fa-burst"></i> ${L("GM.Roll.damage")}</button>`;
      if (!checks.length || flags.hitUuids.length) buttons += effectButtons(item?.system.efeitos);
    } else if (data.kind === "magic") {
      const success = sure || ((crit.crit !== "fumble") && (total >= (data.dificuldade ?? 0)));
      flags.accident = success ? null : accidentOf((data.dificuldade ?? 0) - total, crit.crit);
      extra = `<p class="gm-reach"><strong>${L(success ? "GM.Magic.success" : "GM.Magic.failure")}</strong>${flags.accident ? ` · ${L(`GM.Accident.${flags.accident}`)}` : ""}</p>`;
      if (success && item) buttons += (item.system.rolagens ?? []).map((r, i) => `<button type="button" data-gm-action="spellRoll" data-index="${i}"><i class="fa-solid fa-wand-sparkles"></i> ${escape(r.rotulo)}</button>`).join("") + effectButtons(item.system.efeitos);
      if (["dreno", "queima"].includes(flags.accident)) buttons += `<button type="button" data-gm-action="accident"><i class="fa-solid fa-skull"></i> ${F(`GM.Accident.${flags.accident}Apply`, { n: (data.cost ?? 0) * 2 })}</button>`;
    }
    if (sure) lines.push(L("GM.Ability.vislumbre.sure"));
    extra = `<ul class="gm-auto">${lines.map(l => `<li>${l}</li>`).join("")}</ul>${extra}`;
    await message.update({ [`flags.${SYSTEM_ID}.used`]: [...(data.used ?? []), "vislumbre"] });
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: cardHTML({ title: item?.name ?? data.label ?? abilityName("vislumbre"), subtitle: abilityName("vislumbre"), roll: view, crit: { ...crit, crit: sure ? null : crit.crit }, buttons, extra, reach: data.kind === "test" }),
      flags: { [SYSTEM_ID]: flags }
    });
  }
};

/* -------------------------------------------- */
/*  Dracun Squama                               */
/* -------------------------------------------- */

/** Lascas Translúcidas: reached by its own element, +3 Bravura and +3 Genialidade once per combat (even immune). */
async function shards(actor) {
  if (!hasAbility(actor, "lascas") || !ready(actor, "lascas")) return;
  await spend(actor, "lascas");
  await applyEffect(actor, "bravura", 3, { fromAbility: true, quiet: true });
  await applyEffect(actor, "genialidade", 3, { fromAbility: true, quiet: true });
  await report([F("GM.Ability.lascas.done", { name: who(actor) })], abilityName("lascas"));
}

/** Escamas Inflexíveis: a Sauro may be Grande (or Médio again). */
async function saurianSize(actor) {
  const big = actor.system.details.tamanho === "grande";
  const ok = await DialogV2.confirm({ classes: ["guerreirosmagicos", "gm-dialog"], window: { title: abilityName("inflexiveis") }, content: `<p>${L(big ? "GM.Class.sauroMedium" : "GM.Class.sauroBig")}</p>`, rejectClose: false });
  return ok ? actor.update({ "system.details.tamanho": big ? "medio" : "grande" }, { gmRule: true }) : null;
}

/** Baforada Elemental: a cone of 2d8 + Resiliência of the chosen element and its second effect; then the d6 recharge. */
async function breath(actor) {
  const scales = scalesOf(actor);
  if (!scales) return ui.notifications.warn(L("GM.Ability.baforada.noScales"));
  if (!(await beginAction(actor, "ability", { damaging: true, acao: "padrao" }))) return null;
  await spend(actor, "baforada");
  const effect = EFFECTS[scales.effect];
  const buttons = `<button type="button" data-gm-action="breathEffect"><i class="fa-solid fa-hand-sparkles"></i> ${escape(effect.name)} ×${scales.n} <small>(${L(scales.resist === "corpo" ? "GM.Derived.corpo" : "GM.Derived.mente")})</small></button>`
    + (scales.heal ? `<button type="button" data-gm-action="breathHeal"><i class="fa-solid fa-heart"></i> ${L("GM.Ability.baforada.heal")}</button>` : "");
  return rollApplied(actor, `2d8 + ${attributeValue(actor, "resiliencia")}`, F("GM.Ability.baforada.flavor", { name: escape(actor.name), choice: escape(bloodOf(actor).escolha) }), "damage", {
    ctx: { type: scales.type, source: "ability", arcano: scales.arcano, area: true }, buttons, ability: "baforada"
  });
}
CHAT_ACTIONS.breathEffect = {
  allowed: (message, actor) => !!actor?.isOwner,
  run: async (message, button, actor) => {
    const scales = scalesOf(actor);
    if (!scales) return null;
    const sourceToken = tokenOfActor(actor);
    const list = receivers().filter(t => actorOfToken(t) !== actor);
    if (!list.length) return ui.notifications.warn(L("GM.Apply.none"));
    for (const token of list) {
      const target = actorOfToken(token);
      const landed = await applyEffect(target, scales.effect, scales.n, { source: actor, sourceToken, token, resist: scales.resist, dc: effectDC(actor, {}), arcano: scales.arcano, via: "ability" });
      if (landed && scales.push && sourceToken) await push(token, { x: sourceToken.object.center.x, y: sourceToken.object.center.y }, scales.push);
    }
  }
};
CHAT_ACTIONS.breathHeal = {
  allowed: (message, actor) => !!actor?.isOwner,
  run: async (message, button, actor) => {
    const half = Math.floor((message.rolls[0]?.total ?? 0) / 2);
    const list = receivers();
    if (!list.length) return ui.notifications.warn(L("GM.Apply.none"));
    for (const token of list) await applyHealing(actorOfToken(token), half, { healer: actor });
  }
};

/* -------------------------------------------- */
/*  Folkas                                      */
/* -------------------------------------------- */

/** Draw a thread at the maintenance (one at a time): the shared d6, and on 1 or 6 the type's own d4. */
async function drawThread(actor) {
  if (actor.getFlag(SYSTEM_ID, "fio")) return null;
  const d6 = (await new Roll("1d6").evaluate()).total;
  let fio = THREADS[d6];
  if (!fio) {
    const table = ALABASTER[bloodOf(actor).tipo];
    if (!table) return null;
    fio = table[(await new Roll("1d4").evaluate()).total - 1];
  }
  await actor.setFlag(SYSTEM_ID, "fio", fio);
  return fio;
}
async function dropThread(actor) {
  if (!actor.getFlag(SYSTEM_ID, "fio")) return ui.notifications.info(L("GM.Ability.noThread"));
  await actor.unsetFlag(SYSTEM_ID, "fio");
  return report([F("GM.Ability.threadDropped", { name: who(actor) })], abilityName("tecelao"));
}

/* -------------------------------------------- */
/*  Deva                                        */
/* -------------------------------------------- */

const partnerOf = actor => {
  const uuid = actor?.getFlag(SYSTEM_ID, "shanti");
  return uuid ? fromUuidSync(uuid) : null;
};
async function unlinkShanti(actor, why) {
  const partner = partnerOf(actor);
  if (!partner) return;
  await write(actor, { [`flags.${SYSTEM_ID}.-=shanti`]: null, [`flags.${SYSTEM_ID}.-=shantiDono`]: null });
  await write(partner, { [`flags.${SYSTEM_ID}.-=shanti`]: null, [`flags.${SYSTEM_ID}.-=shantiDono`]: null });
  await report([F("GM.Ability.shanti.end", { name: who(actor), other: who(partner), why: L(`GM.Ability.why.${why}`) })], abilityName("shanti"));
}

/** Shanti: a link with the target; effects, healing and barrier (at half) and Mana are shared. Clicking again ends it. */
async function shanti(actor) {
  if (partnerOf(actor)) return unlinkShanti(actor, "will");
  const token = oneTarget();
  if (!token) return null;
  const other = actorOfToken(token);
  if (!other || other === actor) return null;
  const mine = tokenOfActor(actor);
  if (mine && !adjacent(mine, token)) return ui.notifications.warn(L("GM.Class.touch"));
  if (!(await beginAction(actor, "ability", { acao: "rapida" }))) return null;
  if (partnerOf(other)) await unlinkShanti(other, "will");
  await write(actor, { [`flags.${SYSTEM_ID}.shanti`]: other.uuid, [`flags.${SYSTEM_ID}.shantiDono`]: true });
  await write(other, { [`flags.${SYSTEM_ID}.shanti`]: actor.uuid });
  return report([F("GM.Ability.shanti.start", { name: who(actor), other: who(other) })], abilityName("shanti"));
}

/** Nirvana: the wings open (Voador) and, once per scene, every one within 2 squares loses a simple negative effect. */
async function nirvana(actor) {
  await wings(actor);
  if (!effectStacks(actor).voador || !ready(actor, "nirvana")) return null;
  await spend(actor, "nirvana");
  const me = tokenOfActor(actor);
  const lines = [];
  const tokens = me ? (canvas.scene?.tokens.contents ?? []).filter(t => t.actor && (squares(me, t) <= 2)) : [];
  for (const t of tokens) {
    const gone = await cleanseOne(actorOfToken(t));
    if (gone) lines.push(F("GM.Ability.nirvana.cleansed", { name: who(t.actor), effect: escape(gone) }));
  }
  return report(lines.length ? lines : [L("GM.Ability.nirvana.nothing")], abilityName("nirvana"));
}

/* -------------------------------------------- */
/*  Titã                                        */
/* -------------------------------------------- */

/** Emanação Titânica (once per combat): one size bigger, +10 Energia Vital while it lasts, two Marks per action. Again to end. */
async function emanation(actor, { end = false, why = "will" } = {}) {
  const on = actor.getFlag(SYSTEM_ID, "emanacao");
  if (on || end) {
    if (!on) return null;
    await write(actor, { [`flags.${SYSTEM_ID}.-=emanacao`]: null });
    for (const t of tokensOf(actor)) {
      const size = t.getFlag(SYSTEM_ID, "emanacaoSize");
      if (size) await write(t, { width: size.w, height: size.h, [`flags.${SYSTEM_ID}.-=emanacaoSize`]: null }, { gmForced: true });
    }
    await write(actor, { "system.energia.value": Math.min(actor.system.energia.value, actor.system.energia.max) });
    return report([F("GM.Ability.emanacao.end", { name: who(actor), why: L(`GM.Ability.why.${why}`) })], abilityName("emanacao"));
  }
  if (!(await beginAction(actor, "ability", { acao: "padrao" }))) return null;
  await spend(actor, "emanacao");
  await write(actor, { [`flags.${SYSTEM_ID}.emanacao`]: true });
  await write(actor, { "system.energia.value": actor.system.energia.value + 10 });
  for (const t of tokensOf(actor)) await write(t, { width: t.width + 1, height: t.height + 1, [`flags.${SYSTEM_ID}.emanacaoSize`]: { w: t.width, h: t.height } }, { gmForced: true });
  return report([F("GM.Ability.emanacao.start", { name: who(actor) })], abilityName("emanacao"));
}

const MARKS = ["montanha", "brisa", "fortaleza", "restauracao", "destruicao"];

/** Artesão Nato: a Marca Artística on the targets (or on oneself); two at once in Emanação; three active at most. */
async function artisan(actor) {
  const twice = !!actor.getFlag(SYSTEM_ID, "emanacao");
  const options = MARKS.map(m => `<option value="${m}">${L(`GM.Ability.mark.${m}`)}</option>`).join("");
  const data = await ask(abilityName("artesao"), `<p>${L("GM.Ability.artesao.ask")}</p><select name="a">${options}</select>${twice ? `<select name="b"><option value="">—</option>${options}</select>` : ""}`);
  if (!data) return null;
  if (!(await beginAction(actor, "ability", { acao: "rapida" }))) return null;
  const picked = [data.a, data.b].filter(Boolean);
  const tokens = receivers();
  const targets = tokens.length ? tokens.map(t => actorOfToken(t)) : [actor];
  const pre = attributeValue(actor, "precisao");
  const lines = [];
  for (const mark of picked) {
    for (const target of targets) {
      // On an object of the scene the Mark works on its durability
      if (kind.object(target) && (mark === "restauracao")) {
        const n = await applyHealing(target, target.system.energia.max, { healer: actor, instant: false });
        lines.push(F("GM.Class.objectMended", { name: who(target), n }));
        lines.push(F("GM.Ability.artesao.marked", { name: who(target), mark: L(`GM.Ability.mark.${mark}`) }));
        continue;
      }
      if (kind.object(target) && ["destruicao", "fortaleza"].includes(mark)) {
        const dice = ((mark === "fortaleza") && hasAbility(actor, "estrutura")) ? 3 : 2;
        const r = await new Roll(`${dice}d8 + ${pre}`).evaluate();
        if (mark === "destruicao") await applyDamage(target, r.total, { source: "ability", type: "fisico", attacker: actor });
        else await write(target, { "system.energia.bonus": target.system.energia.bonus + r.total, "system.energia.value": target.system.energia.value + r.total });
        lines.push(F(mark === "destruicao" ? "GM.Class.objectBroke" : "GM.Class.objectStronger", { name: who(target), n: r.total }));
        continue;
      }
      if (mark === "montanha") await applyEffect(target, "bravura", 3, { source: actor, fromAbility: true });
      else if (mark === "brisa") await applyEffect(target, "celeridade", 3, { source: actor, fromAbility: true });
      else if (mark === "restauracao") await applyEffect(target, "algido", 2, { source: actor, fromAbility: true });
      else if (mark === "fortaleza") {
        const r = await new Roll(`2d8 + ${pre}`).evaluate();
        const n = await applyBarrier(target, r.total, { healer: actor });
        lines.push(F("GM.Ability.artesao.barrier", { name: who(target), n }));
      } else if (mark === "destruicao") {
        const r = await new Roll(`2d8 + ${pre}`).evaluate();
        const n = Math.min(target.system.barreira.value, r.total);
        await write(target, { "system.barreira.value": target.system.barreira.value - n });
        lines.push(F("GM.Ability.artesao.broke", { name: who(target), n }));
      }
      lines.push(F("GM.Ability.artesao.marked", { name: who(target), mark: L(`GM.Ability.mark.${mark}`) }));
    }
  }
  const marks = [...(actor.getFlag(SYSTEM_ID, "marcas") ?? []), ...picked].slice(-3);
  await write(actor, { [`flags.${SYSTEM_ID}.marcas`]: marks });
  return report(lines, abilityName("artesao"));
}

/* -------------------------------------------- */
/*  Marebito                                    */
/* -------------------------------------------- */

/** Telestesia: the target tests Mente against 10 + Disciplina; on a failure the Marebito picks what it reads. */
async function telesthesia(actor) {
  const token = oneTarget();
  if (!token) return null;
  const target = actorOfToken(token);
  if (!(await beginAction(actor, "ability", { acao: "padrao" }))) return null;
  const r = await resist(target, "mente", 10 + attributeValue(actor, "disciplina"), abilityName("telestesia"));
  if (r.passed) return report([F("GM.Ability.telestesia.resisted", { name: who(target) })], abilityName("telestesia"));
  const data = await ask(abilityName("telestesia"), `<p>${F("GM.Ability.telestesia.ask", { name: escape(target.name) })}</p>
    <select name="o">${["ler", "analisar", "revelar", "prever"].map(o => `<option value="${o}">${L(`GM.Ability.telestesia.${o}`)}</option>`).join("")}</select>`);
  if (!data) return null;
  const me = game.user.id;
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  if (data.o === "ler") {
    await write(actor, { [`flags.${SYSTEM_ID}.lerPensamentos`]: target.uuid });
    return report([F("GM.Ability.telestesia.lerDone", { name: who(actor), other: who(target) })], abilityName("telestesia"));
  }
  if (data.o === "prever") {
    await write(actor, { [`flags.${SYSTEM_ID}.prever`]: target.uuid });
    return report([F("GM.Ability.telestesia.preverDone", { name: who(actor), other: who(target) })], abilityName("telestesia"));
  }
  const sys = target.system;
  let body;
  if (data.o === "analisar") {
    const attrs = Object.entries(sys.atributos ?? {}).map(([k, v]) => `${L(CONFIG.GM.ATTRIBUTES[k])} ${v.total}`).join(" · ");
    const fx = Object.entries(effectStacks(target)).filter(([id]) => EFFECTS[id]).map(([id, n]) => `${EFFECTS[id].name} ×${n}`).join(", ") || "—";
    const b = bloodOf(target);
    body = `<dl><dt>${L("GM.Pool.energia")}</dt><dd>${sys.energia.value}/${sys.energia.max}</dd><dt>${L("GM.Pool.manaShort")}</dt><dd>${sys.mana.value}/${sys.mana.max}</dd>
      <dt>${L("GM.Derived.defesa")}</dt><dd>${sys.derivados.defesa}</dd><dt>RD</dt><dd>${sys.reducao}</dd></dl><p>${escape(attrs)}</p>
      <p><strong>${L("GM.Effect.label")}:</strong> ${escape(fx)}</p><p><strong>${L("GM.Heritage.label")}:</strong> ${escape([b.heranca, b.tipo, b.escolha].filter(Boolean).join(" · ") || "—")}</p>
      <p><strong>${L("GM.Weapon.plural")}:</strong> ${escape(target.items.filter(i => i.type === "arma").map(i => i.name).join(", ") || "—")} · <strong>${L("GM.Magic.plural")}:</strong> ${escape(target.items.filter(i => i.type === "magia").map(i => i.name).join(", ") || "—")}</p>`;
  } else {
    const loot = target.items.filter(i => ["objeto", "arma"].includes(i.type)).map(i => `${i.name}${i.system.quantidade > 1 ? ` ×${i.system.quantidade}` : ""}`);
    body = `<p>${loot.length ? escape(loot.join(", ")) : L("GM.Ability.telestesia.nothing")}</p>${sys.zodia ? `<p>Zodia: ${sys.zodia}</p>` : ""}`;
  }
  return ChatMessage.create({
    content: `<div class="gm-card gm-card--auto gm-card--ability"><header><div><small>${abilityName("telestesia")}</small><h3>${escape(target.name)} — ${L(`GM.Ability.telestesia.${data.o}`)}</h3></div></header>${body}</div>`,
    whisper: [...new Set([me, ...gms])]
  });
}

/* -------------------------------------------- */
/*  Titã · Kourós                               */
/* -------------------------------------------- */

/** Tesouro Lendário: one weapon of the Kourós becomes its perfect piece (+1d4 damage). */
async function legendaryTreasure(actor) {
  const list = actor.items.filter(i => (i.type === "arma") && i.system.dano);
  if (!list.length) return ui.notifications.warn(L("GM.Ability.carga.noWeapon"));
  const now = list.find(i => i.getFlag(SYSTEM_ID, "tesouro"));
  const data = await ask(abilityName("tesouro"), `<p>${L("GM.Class.treasureAsk")}</p><select name="w">${list.map(w => `<option value="${w.id}" ${w === now ? "selected" : ""}>${escape(w.name)}</option>`).join("")}</select>`);
  const weapon = data && actor.items.get(data.w);
  if (!weapon) return null;
  if (now && (now !== weapon)) await now.unsetFlag(SYSTEM_ID, "tesouro");
  await weapon.setFlag(SYSTEM_ID, "tesouro", true);
  return report([F("GM.Class.treasureDone", { name: who(actor), item: escape(weapon.name) })], abilityName("tesouro"));
}

/* -------------------------------------------- */
/*  Eranko                                      */
/* -------------------------------------------- */

async function pickSenses(actor) {
  const now = actor.getFlag(SYSTEM_ID, "sentidos") ?? [];
  const data = await ask(abilityName("sentidos"), `<p>${L("GM.Ability.sentidos.ask")}</p><div class="gm-picks">${["audicao", "visao", "faro"].map(k =>
    `<label class="gm-pick"><input type="checkbox" name="${k}" ${now.includes(k) ? "checked" : ""}> ${L(`GM.Ability.sense.${k}`)}</label>`).join("")}</div>`);
  if (!data) return null;
  const picked = ["audicao", "visao", "faro"].filter(k => data[k]);
  if (picked.length !== 2) return ui.notifications.warn(L("GM.Ability.sentidos.two"));
  await actor.setFlag(SYSTEM_ID, "sentidos", picked);
  return null;
}

/** Senhor da Espécie: every targeted animal that fails a Mente test (10 + Disciplina) comes to the user's side. */
async function lordOfKind(actor) {
  const tokens = receivers().filter(t => actorOfToken(t) !== actor);
  if (!tokens.length) return ui.notifications.warn(L("GM.Ability.needTarget"));
  const me = tokenOfActor(actor);
  const lines = [];
  // At most 3 animals at a time
  let held = (canvas.scene?.tokens.contents ?? []).filter(t => t.getFlag(SYSTEM_ID, "controladoPor") === actor.uuid).length;
  for (const t of tokens) {
    if (held >= 3) {
      lines.push(L("GM.Ability.senhor.full"));
      break;
    }
    const target = actorOfToken(t);
    const r = await resist(target, "mente", 10 + attributeValue(actor, "disciplina"), abilityName("senhor"));
    if (r.passed) lines.push(F("GM.Ability.senhor.resisted", { name: who(target) }));
    else {
      await write(t, { disposition: me?.disposition ?? CONST.TOKEN_DISPOSITIONS.FRIENDLY, [`flags.${SYSTEM_ID}.controladoPor`]: actor.uuid, [`flags.${SYSTEM_ID}.ladoAntes`]: t.disposition });
      held++;
      lines.push(F("GM.Ability.senhor.controlled", { name: who(target), master: who(actor) }));
    }
  }
  return report(lines, abilityName("senhor"));
}

/** A Fera Interior: 5 Fúria, once per chapter. */
async function innerBeast(actor) {
  // The GM agrees that the moment was strong enough
  const gm = game.users.activeGM;
  if (gm && !gm.isSelf) {
    const yes = Number(await gm.query(`${SYSTEM_ID}.ask`, { title: abilityName("fera"), text: F("GM.Class.feraAsk", { name: escape(actor.name) }) }, { timeout: 60000 }).catch(() => 0));
    if (!yes) return ui.notifications.warn(L("GM.Class.feraNo"));
  }
  await spend(actor, "fera");
  await applyEffect(actor, "furia", 5, { source: actor, fromAbility: true });
  return report([F("GM.Ability.fera.done", { name: who(actor) })], abilityName("fera"));
}

/** Armas Ferais (2d4 + Força) and Armas Naturais (1d6 + Força): a weapon of the body. */
const naturalData = kind => ({
  name: abilityName(kind), type: "arma", img: "icons/creatures/claws/claw-bear-paw-swipe-brown.webp",
  system: { acerto: "3d6 + Precisão", dano: (kind === "ferais") ? "2d4 + Força" : "1d6 + Força", alcance: "1", critico: 3, elemento: "fisico", descricao: L(`GM.Ability.${kind}.text`) },
  flags: { [SYSTEM_ID]: { natural: kind } }
});
async function naturalAttack(actor, kind) {
  let item = actor.items.find(i => (i.type === "arma") && (i.getFlag(SYSTEM_ID, "natural") === kind));
  if (!item) [item] = await actor.createEmbeddedDocuments("Item", [naturalData(kind)]);
  return rollAttack(item);
}
const NATURAL_BUSY = new Set();
/**
 * The weapons of the body stand in the sheet's Armas like any other (user's request, 2026-12-15: the Armas Naturais of
 * the Ta-Ur): made as soon as the heritage gives them, by one owner.
 */
export async function ensureNaturalWeapons(actor) {
  if (!actor?.isOwner || NATURAL_BUSY.has(actor.uuid) || (actor.type !== "character")) return;
  const wanted = ["naturais", "ferais"].filter(k => hasAbility(actor, k) && !actor.items.some(i => (i.type === "arma") && (i.getFlag(SYSTEM_ID, "natural") === k)));
  if (!wanted.length) return;
  // Only the GM when one is on, else the first owner: never two clients making the same weapon
  if (!game.user.isGM && game.users.activeGM) return;
  NATURAL_BUSY.add(actor.uuid);
  try { await actor.createEmbeddedDocuments("Item", wanted.map(naturalData), { gmRule: true }); }
  finally { NATURAL_BUSY.delete(actor.uuid); }
}

/* -------------------------------------------- */
/*  Vathal                                      */
/* -------------------------------------------- */

/** Coração Verde: a link of emotions with a living target (Sabedoria 0 or more). Again to end. */
async function greenHeart(actor, { end = false, why = "will" } = {}) {
  const linked = actor.getFlag(SYSTEM_ID, "coracao");
  if (linked || end) {
    if (!linked) return null;
    await write(actor, { [`flags.${SYSTEM_ID}.-=coracao`]: null });
    return report([F("GM.Ability.coracao.end", { name: who(actor), why: L(`GM.Ability.why.${why}`) })], abilityName("coracao"));
  }
  const token = oneTarget();
  if (!token) return null;
  const target = actorOfToken(token);
  if (kind.object(target) || kind.construct(target) || kind.undead(target) || ((target.system.atributos?.sabedoria?.total ?? 0) < 0)) return report([F("GM.Ability.coracao.empty", { name: who(target) })], abilityName("coracao"));
  await write(actor, { [`flags.${SYSTEM_ID}.coracao`]: target.uuid });
  return report([F("GM.Ability.coracao.start", { name: who(actor), other: who(target) })], abilityName("coracao"));
}

/** Pressão Telúrica: go under the ground (Subterrâneo) or come back up. */
async function burrow(actor) {
  if (effectStacks(actor).subterraneo) {
    await setStacks(actor, "subterraneo", 0);
    return report([F("GM.Ability.telurica.up", { name: who(actor) })], abilityName("telurica"));
  }
  if (!(await beginAction(actor, "ability", { acao: "conjunta" }))) return null;
  await applyEffect(actor, "subterraneo", 1, { fromAbility: true, quiet: true });
  return report([F("GM.Ability.telurica.down", { name: who(actor) })], abilityName("telurica"));
}

/** Vathal near a caster (the caster inside its 3×3 aura, or the caster itself) whose aura touches an arcano. */
function aurasNear(caster, arcano, key) {
  const me = tokenOfActor(caster);
  return (canvas.scene?.tokens.contents ?? []).filter(t => {
    const a = t.actor;
    const aura = a && auraOf(a);
    if (!aura || (aura[key] !== arcano)) return false;
    return (a === caster) || (me && (squares(me, t) <= 1));
  });
}
CHAT_ACTIONS.amplify = {
  allowed: (message, actor, button) => !!fromUuidSync(button.dataset.vathal)?.isOwner,
  run: async (message, button) => {
    const data = message.flags[SYSTEM_ID];
    const vathal = fromUuidSync(button.dataset.vathal);
    const used = data.ampBy ?? [];
    if (!vathal || used.includes(vathal.uuid)) return null;
    const n = Number(button.dataset.n) || 0;
    await message.update({ [`flags.${SYSTEM_ID}.amp`]: (data.amp ?? 0) + n, [`flags.${SYSTEM_ID}.ampBy`]: [...used, vathal.uuid] });
    return report([F("GM.Ability.aura.amplified", { name: who(vathal), n })], abilityName("aura"));
  }
};

/* -------------------------------------------- */
/*  Ta-Ur                                       */
/* -------------------------------------------- */

const DIRECTIONS = { n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], so: [-1, 1], o: [-1, 0], no: [-1, -1] };

/** Encantamento de Atração: lead a hit foe (or an ally) up to 3 squares in a direction; then the d6 recharge. */
async function attraction(actor, uuids) {
  if (!ready(actor, "atracao")) return ui.notifications.warn(F("GM.Ability.notReady", { name: abilityName("atracao") }));
  const tokens = uuids?.length
    ? (canvas.scene?.tokens.contents ?? []).filter(t => uuids.includes(actorOfToken(t)?.uuid))
    : receivers().filter(t => actorOfToken(t) !== actor);
  if (!tokens.length) return ui.notifications.warn(L("GM.Ability.needTarget"));
  const data = await ask(abilityName("atracao"), `<p>${L("GM.Ability.atracao.ask")}</p>
    <select name="dir">${Object.keys(DIRECTIONS).map(d => `<option value="${d}">${L(`GM.Ability.dir.${d}`)}</option>`).join("")}</select>
    <input type="number" name="n" value="3" min="1" max="3">`);
  if (!data) return null;
  const [dx, dy] = DIRECTIONS[data.dir];
  const n = Math.max(1, Math.min(3, Number(data.n) || 3));
  await spend(actor, "atracao");
  const size = canvas.grid.size;
  const lines = [];
  for (const t of tokens) {
    const c = t.object.center;
    // A foe is never led into difficult terrain
    const me = tokenOfActor(actor);
    let far = n;
    if (me && foes(me, t)) for (let i = 1; i <= n; i++) if (difficultAt({ x: c.x + (dx * size * i), y: c.y + (dy * size * i) })) { far = i - 1; break; }
    const moved = far ? await push(t, { x: c.x - (dx * size), y: c.y - (dy * size) }, far) : 0;
    lines.push(F("GM.Ability.atracao.done", { name: who(t.actor), n: moved }));
  }
  return report(lines, abilityName("atracao"));
}
CHAT_ACTIONS.attraction = {
  allowed: (message, actor) => !!actor?.isOwner,
  run: async (message, button, actor) => attraction(actor, message.flags[SYSTEM_ID].hitUuids ?? [])
};

/** Carga Sangrenta: after running 6 squares or more this turn, one more basic attack; then the d6 recharge. */
async function bloodyCharge(actor) {
  const run = actor.getFlag(SYSTEM_ID, "corrida");
  const combat = game.combat;
  const key = combat ? `${combat.id}-${combat.round}-${combat.turn}` : null;
  const spaces = (run && (run.key === key)) ? run.spaces : 0;
  if ((spaces < 6) || !ran(actor)) return ui.notifications.warn(F("GM.Ability.carga.short", { n: spaces }));
  const weapons = actor.items.filter(i => i.type === "arma");
  if (!weapons.length) return ui.notifications.warn(L("GM.Ability.carga.noWeapon"));
  let weapon = weapons[0];
  if (weapons.length > 1) {
    const data = await ask(abilityName("carga"), `<select name="w">${weapons.map(w => `<option value="${w.id}">${escape(w.name)}</option>`).join("")}</select>`);
    if (!data) return null;
    weapon = actor.items.get(data.w);
  }
  await spend(actor, "carga");
  await report([F("GM.Ability.carga.done", { name: who(actor), n: spaces })], abilityName("carga"));
  return rollAttack(weapon, { free: true, kind: "padrao" });
}

/* -------------------------------------------- */
/*  Test bonuses (Preferência Clara, Lógica Labiríntica, Afinidade com a Natureza) */
/* -------------------------------------------- */

const TEST_BONUSES = {
  instinto: [{ key: "d6", formula: "1d6", min: 10 }],
  estrutura: [{ key: "d6", formula: "1d6" }],
  montanha: [{ key: "d6", formula: "1d6" }],
  afinidade: [{ key: "2d", formula: "2d6" }]
};
CHAT_ACTIONS.testBonus = {
  allowed: (message, actor) => !!actor?.isOwner,
  run: async (message, button, actor) => {
    const data = message.flags[SYSTEM_ID];
    if (data.used?.includes("testBonus")) return null;
    const bonus = TEST_BONUSES[button.dataset.ability]?.find(b => b.key === button.dataset.key);
    if (!bonus) return null;
    let total = data.total ?? message.rolls[0]?.total ?? 0;
    let extra = 0;
    if (bonus.formula) extra = (await new Roll(bonus.formula).evaluate()).total;
    total += extra;
    if (bonus.min) total = Math.max(bonus.min, total);
    await message.update({ [`flags.${SYSTEM_ID}.used`]: [...(data.used ?? []), "testBonus"], [`flags.${SYSTEM_ID}.total`]: total });
    return report([F("GM.Ability.testBonus", { name: who(actor), ability: abilityName(button.dataset.ability), extra: `+${extra} (${bonus.formula})${bonus.min ? `, ${L("GM.Ability.min10")}` : ""}`, total })], abilityName(button.dataset.ability));
  }
};

/* -------------------------------------------- */
/*  Triggers                                    */
/* -------------------------------------------- */

/** Adjacent allies of an actor's token. */
const adjacentAllies = actor => {
  const me = tokenOfActor(actor);
  return me ? (canvas.scene?.tokens.contents ?? []).filter(t => t.actor && (t.actor !== actor) && allies(me, t) && adjacent(me, t)) : [];
};

export function registerAbilities() {
  // The weapons of the body come with the heritage (Ta-Ur, Eranko Grande Fera)
  Hooks.on("createItem", item => { if (["heranca", "linhagem"].includes(item.type) && item.parent) ensureNaturalWeapons(item.parent); });
  Hooks.once("ready", () => { if (game.user.isGM) for (const a of game.actors) ensureNaturalWeapons(a); });
  // The buttons of the roll cards
  onTrigger("rollButtons", (html, actor, kind, info = {}) => {
    let out = html;
    if (hasAbility(actor, "vislumbre")) out += `<button type="button" data-gm-action="vislumbre"><i class="fa-solid fa-eye"></i> ${abilityName("vislumbre")}</button>`;
    if (kind === "test") {
      for (const [id, list] of Object.entries(TEST_BONUSES)) {
        if (!hasAbility(actor, id)) continue;
        for (const b of list) out += `<button type="button" data-gm-action="testBonus" data-ability="${id}" data-key="${b.key}"><i class="fa-solid fa-plus"></i> ${abilityName(id)} (${b.formula})</button>`;
      }
    }
    if ((kind === "attack") && info.hits && hasAbility(actor, "atracao") && ready(actor, "atracao")) {
      out += `<button type="button" data-gm-action="attraction"><i class="fa-solid fa-hand-holding-heart"></i> ${abilityName("atracao")}</button>`;
    }
    return out;
  });

  // Folkas: the thread is spent on the next spell
  onTrigger("castMods", async (mods, actor) => {
    const fio = actor.getFlag(SYSTEM_ID, "fio");
    if (!fio) return mods;
    mods.fio = fio;
    if (fio === "ametista" && mods.cost > 0) mods.cost = Math.max(1, mods.cost - 1);
    if ((fio === "esmeralda" || fio === "orquidea") && mods.dificuldade > 0) mods.dificuldade -= 1;
    mods.notes.push(F("GM.Ability.threadSpent", { fio: L(`GM.Ability.fio.${fio}`) }));
    await actor.unsetFlag(SYSTEM_ID, "fio");
    return mods;
  });
  onTrigger("castButtons", (html, actor, item, info) => {
    let out = html;
    if ((info.fio === "sepia") && !info.accident) {
      out += (item.system.rolagens ?? []).map((r, i) => `<button type="button" data-gm-action="spellRoll" data-index="${i}" data-half="1"><i class="fa-solid fa-clone"></i> ${L("GM.Ability.fio.sepia")}: ${escape(r.rotulo)}</button>`).join("");
      out += (item.system.efeitos ?? []).map((l, i) => EFFECTS[l.id] ? `<button type="button" data-gm-action="applyEffect" data-index="${i}" data-half="1"><i class="fa-solid fa-clone"></i> ${L("GM.Ability.fio.sepia")}: ${escape(EFFECTS[l.id].name)}</button>` : "").join("");
    }
    // Vathal: amplify a spell of the aura's arcano
    if (item.system.arcano && !info.accident) {
      for (const t of aurasNear(actor, item.system.arcano, "amp")) {
        const n = arcanoLevel(t.actor, item.system.arcano);
        if (n) out += `<button type="button" data-gm-action="amplify" data-vathal="${t.actor.uuid}" data-n="${n}"><i class="fa-solid fa-sun"></i> ${F("GM.Ability.aura.button", { name: escape(t.actor.name), n })}</button>`;
      }
    }
    return out;
  });
  onTrigger("accident", (accident, actor, item) => {
    if (!accident || !item.system.arcano || !aurasNear(actor, item.system.arcano, "accident").length) return accident;
    const i = ACCIDENTS.findIndex(a => a.key === accident);
    return (i <= 0) ? null : ACCIDENTS[i - 1].key;
  });
  onTrigger("cast", async (actor, item, message, info) => {
    if (info.accident) return;
    const target = [...game.user.targets][0]?.document;
    // Fio Lilás: those next to the main target gain 1 Mana
    if ((info.fio === "lilas") && target) {
      for (const t of (canvas.scene?.tokens.contents ?? []).filter(o => o.actor && (o !== target) && adjacent(o, target))) await gainMana(t.actor);
    }
    // Fio Cereja: the targets' initiative goes up by 3
    if ((info.fio === "cereja") && game.combat) {
      for (const t of game.user.targets) {
        const c = game.combat.combatants.find(x => x.tokenId === t.id);
        if (c && (c.initiative !== null)) await (c.isOwner ? c.update({ initiative: c.initiative + 3 }) : write(c, { initiative: c.initiative + 3 }));
      }
    }
  });

  // Effects coming in: Armadura de Escamas, Sentidos Especiais
  onTrigger("effectIn", async (n, target, id, ctx) => {
    const scales = scalesOf(target);
    if (scales && ctx.arcano && (ctx.arcano === scales.arcano) && (EFFECTS[id]?.kind === "neg") && (ctx.source !== target)) {
      await report([F("GM.Ability.escamas.immune", { name: who(target), effect: EFFECTS[id].name })], abilityName("escamas"));
      await shards(target);
      return 0;
    }
    const senses = hasAbility(target, "sentidos") ? (target.getFlag(SYSTEM_ID, "sentidos") ?? []) : [];
    if ((id === "ofuscado" && senses.includes("visao")) || (id === "fedorento" && senses.includes("faro"))) return n + 1;
    return n;
  });

  // Effects landed: Dádiva, Adversidade, Sedimentação, Devorar, Shanti, the Folkas threads
  onTrigger("effectLanded", async (target, id, gained, ctx) => {
    const kind = EFFECTS[id]?.kind;
    const source = ctx.source ?? null;
    const free = !ctx.fromAbility && !ctx.shared && !ctx.devoured;
    const lines = [];
    if (free && kind === "pos") {
      if (source && (source !== target) && hasAbility(source, "dadiva")) {
        await applyEffect(source, id, Math.max(1, Math.floor(gained / 2)), { fromAbility: true, quiet: true });
        lines.push(F("GM.Ability.dadiva.gave", { name: who(source), effect: EFFECTS[id].name }));
      }
      if (hasAbility(target, "dadiva") && !(source && (source !== target) && hasAbility(source, "dadiva"))) {
        const near = adjacentAllies(target);
        const each = Math.max(1, Math.floor(Math.floor(gained / 2) / Math.max(1, near.length)));
        for (const t of near) await applyEffect(t.actor, id, each, { fromAbility: true, quiet: true });
        if (near.length) lines.push(F("GM.Ability.dadiva.spread", { name: who(target), effect: EFFECTS[id].name, n: each }));
      }
      // Devorar: a Yoma next to the target steals half
      const me = tokenOfActor(target);
      const yoma = me && (canvas.scene?.tokens.contents ?? []).find(t => t.actor && (t.actor !== target) && adjacent(me, t) && hasAbility(t.actor, "devorar"));
      const steal = Math.floor(gained / 2);
      if (yoma && steal) {
        await setStacks(target, id, (effectStacks(target)[id] ?? 0) - steal);
        await applyEffect(yoma.actor, id, steal, { fromAbility: true, devoured: true, quiet: true });
        lines.push(F("GM.Ability.devorar.stole", { name: who(yoma.actor), other: who(target), effect: EFFECTS[id].name, n: steal }));
      }
      // Fios Verdejante and Jade
      if (ctx.fio === "verdejante") await applyEffect(target, "trevo", 1, { fromAbility: true, quiet: true });
      if (ctx.fio === "jade") await applyEffect(target, "retaliar", 2, { fromAbility: true, quiet: true });
    }
    if (free && kind === "neg") {
      if (hasAbility(target, "adversidade")) {
        await applyEffect(target, "celeridade", 1, { fromAbility: true, quiet: true });
        lines.push(F("GM.Ability.adversidade.got", { name: who(target) }));
      }
      if (source && (source !== target) && hasAbility(source, "adversidade") && ((ctx.via === "spell") || (ctx.via === "weapon"))) {
        const gain = (ctx.via === "spell") ? "bravura" : "genialidade";
        await applyEffect(source, gain, 1, { fromAbility: true, quiet: true });
        lines.push(F("GM.Ability.adversidade.gave", { name: who(source), effect: EFFECTS[gain].name }));
      }
      // Sedimentação: the Jirae (the target, or one next to it on its side) purifies 1 stack at the maintenance
      const me = tokenOfActor(target);
      const jirae = hasAbility(target, "sedimentacao") ? target
        : (me && (canvas.scene?.tokens.contents ?? []).find(t => t.actor && (t.actor !== target) && allies(me, t) && adjacent(me, t) && hasAbility(t.actor, "sedimentacao"))?.actor);
      if (jirae) {
        const list = jirae.getFlag(SYSTEM_ID, "sedimentos") ?? [];
        await write(jirae, { [`flags.${SYSTEM_ID}.sedimentos`]: [...list, { uuid: target.uuid, id }] });
      }
      if (ctx.fio === "violeta") await applyEffect(target, "veneno", 2, { fromAbility: true, quiet: true });
    }
    // Shanti: every effect is shared with the partner
    const partner = partnerOf(target);
    // The Tocha is the caster's own flame: it does not cross the link (user's request, 2026-12-08)
    if (partner && !ctx.shared && kind && (kind !== "state") && (id !== "tocha")) {
      await applyEffect(partner, id, gained, { shared: true, fromAbility: true, quiet: true });
      lines.push(F("GM.Ability.shanti.shared", { name: who(partner), effect: EFFECTS[id].name, n: gained }));
    }
    await report(lines, L("GM.Ability.label"));
  });

  // Damage: Armadura de Escamas (immune to its arcano), Escamas Inflexíveis (−3 physical)
  onTrigger("damageIn", async (dmg, actor, ctx) => {
    const scales = scalesOf(actor);
    if (scales && ctx.arcano && (ctx.arcano === scales.arcano) && ["spell", "ability"].includes(ctx.source) && (ctx.attacker !== actor)) {
      await report([F("GM.Ability.escamas.immuneDamage", { name: who(actor) })], abilityName("escamas"));
      await shards(actor);
      return 0;
    }
    if (hasAbility(actor, "inflexiveis") && (ctx.type === "fisico") && ctx.direct) return Math.max(0, dmg - 3);
    return dmg;
  });
  onTrigger("damaged", async (actor, dmg, ctx) => {
    // Falling to −1 or less ends Shanti, Emanação and Coração Verde
    if (ctx.energia <= -1) {
      if (actor.getFlag(SYSTEM_ID, "shantiDono")) await unlinkShanti(actor, "down");
      if (actor.getFlag(SYSTEM_ID, "emanacao")) await emanation(actor, { end: true, why: "down" });
      if (actor.getFlag(SYSTEM_ID, "coracao")) await greenHeart(actor, { end: true, why: "down" });
    }
    // Fio Jasmim: a target downed by the spell gets 5 barrier and fights on the caster's side for a round
    if ((ctx.fio === "jasmim") && (ctx.energia <= 0) && ctx.attacker) {
      const mine = tokensOf(actor)[0];
      const theirs = tokenOfActor(ctx.attacker);
      await applyBarrier(actor, 5, { healer: ctx.attacker });
      if (mine && theirs) await write(mine, { disposition: theirs.disposition, [`flags.${SYSTEM_ID}.jasmim`]: { disposition: mine.disposition, round: game.combat?.round ?? 0 } });
      await report([F("GM.Ability.jasmim", { name: who(actor), other: who(ctx.attacker) })], L("GM.Ability.fio.jasmim"));
    }
  });
  onTrigger("mindFail", async target => {
    if (partnerOf(target)) await unlinkShanti(target, "mind");
    if (target.getFlag(SYSTEM_ID, "emanacao")) await emanation(target, { end: true, why: "mind" });
    if (target.getFlag(SYSTEM_ID, "coracao")) await greenHeart(target, { end: true, why: "mind" });
    for (const a of game.actors.contents) if ((a.getFlag(SYSTEM_ID, "coracao") === target.uuid) && a.isOwner) await greenHeart(a, { end: true, why: "mind" });
  });

  // Healing: Devorar steals half, Shanti shares half, the threads Turquesa, Opalino and Girassol
  onTrigger("healIn", async (heal, actor, ctx) => {
    if (ctx.devoured || ctx.shared || !heal) return heal;
    // Armadura de Escamas also refuses the healing of its arcano
    const scales = scalesOf(actor);
    if (scales && ctx.arcano && (ctx.arcano === scales.arcano) && (ctx.source === "spell") && (ctx.healer !== actor)) {
      await report([F("GM.Class.scalesHeal", { name: who(actor) })], abilityName("escamas"));
      return 0;
    }
    const me = tokenOfActor(actor);
    const yoma = me && (canvas.scene?.tokens.contents ?? []).find(t => t.actor && (t.actor !== actor) && adjacent(me, t) && hasAbility(t.actor, "devorar"));
    const steal = Math.floor(heal / 2);
    if (yoma && steal) {
      await applyHealing(yoma.actor, steal, { devoured: true, instant: false });
      await report([F("GM.Ability.devorar.heal", { name: who(yoma.actor), other: who(actor), n: steal })], abilityName("devorar"));
      return heal - steal;
    }
    return heal;
  });
  onTrigger("healed", async (actor, heal, ctx) => {
    const partner = partnerOf(actor);
    if (partner && !ctx.shared) await applyHealing(partner, Math.floor(heal / 2), { shared: true, instant: ctx.instant });
    if (ctx.fio === "turquesa") await applyEffect(actor, "fortificar", 2, { fromAbility: true, quiet: true });
    if (ctx.fio === "opalino") await applyEffect(actor, "regeneracao", 2, { fromAbility: true, quiet: true });
    if ((ctx.fio === "girassol") && ctx.healer) await applyBarrier(actor, attributeValue(ctx.healer, "sabedoria"), { healer: ctx.healer });
  });
  onTrigger("barrierGiven", async (actor, value, ctx) => {
    const partner = partnerOf(actor);
    if (partner && !ctx.shared) await applyBarrier(partner, Math.floor(value / 2), { shared: true });
  });
  onTrigger("manaPartner", (partner, actor) => partnerOf(actor) ?? partner);

  // Maintenance: recharges, threads, Sedimentação, Jasmim, Shanti out of the scene
  onTrigger("maintenance", async (actor, parts, combat) => {
    for (const a of abilitiesOf(actor)) {
      const s = stateOf(actor, a.id);
      if (!a.recarga || (s.recarga === undefined) || (s.recarga === null)) continue;
      const d6 = (await new Roll("1d6").evaluate()).total;
      const sum = (a.recarga === "acc") ? s.recarga + d6 : d6;
      const back = (a.recarga === "acc") ? (sum >= 6) : (d6 === 6);
      await actor.setFlag(SYSTEM_ID, `hab.${a.id}.recarga`, back ? null : ((a.recarga === "acc") ? sum : 0));
      parts.push(F(back ? "GM.Ability.recharged" : "GM.Ability.stillRecharging", { name: abilityName(a.id), d: d6, n: sum }));
    }
    if (hasAbility(actor, "tecelao")) {
      const fio = await drawThread(actor);
      if (fio) parts.push(F("GM.Ability.threadDrawn", { fio: L(`GM.Ability.fio.${fio}`) }));
    }
    const sediments = actor.getFlag(SYSTEM_ID, "sedimentos");
    if (sediments?.length) {
      for (const { uuid, id } of sediments) {
        const other = fromUuidSync(uuid);
        if (!other || !effectStacks(other)[id]) continue;
        await setStacks(other, id, effectStacks(other)[id] - 1);
        await applyBarrier(actor, 2);
        if (other !== actor) await applyBarrier(other, 2);
        parts.push(F("GM.Ability.sedimentacao.done", { name: escape(other.name), effect: EFFECTS[id]?.name ?? id }));
      }
      await actor.unsetFlag(SYSTEM_ID, "sedimentos");
    }
    for (const t of tokensOf(actor)) {
      const j = t.getFlag(SYSTEM_ID, "jasmim");
      if (j && (combat.round > j.round)) await t.update({ disposition: j.disposition, [`flags.${SYSTEM_ID}.-=jasmim`]: null });
    }
    const partner = partnerOf(actor);
    if (partner && actor.getFlag(SYSTEM_ID, "shantiDono") && !tokensOf(partner).length) await unlinkShanti(actor, "scene");
  });

  CONFIG.GM.neverFalls = actor => hasAbility(actor, "moksha") || hasAbility(actor, "essencia") || isH(actor, "Deva");
  // Combat: once-per-combat uses come back; the Tramudi walks as a Voador and the Galopalma is always Montado
  const passiveStates = async actor => {
    if (hasAbility(actor, "moksha") && !effectStacks(actor).voador) await applyEffect(actor, "voador", 1, { fromAbility: true, quiet: true });
    if (hasAbility(actor, "equino") && !effectStacks(actor).montado) await applyEffect(actor, "montado", 1, { fromAbility: true, quiet: true });
  };
  onTrigger("combatStart", async combat => {
    for (const actor of new Set(combat.combatants.map(c => c.actor).filter(Boolean))) {
      for (const a of abilitiesOf(actor)) if (a.uso === "combate") await actor.unsetFlag(SYSTEM_ID, `hab.${a.id}.usado`);
      await passiveStates(actor);
    }
  });
  onTrigger("combatEnd", async combat => {
    for (const actor of new Set(combat.combatants.map(c => c.actor).filter(Boolean))) {
      for (const a of abilitiesOf(actor)) if ((a.uso === "combate") || (a.uso === "cena")) await actor.unsetFlag(SYSTEM_ID, `hab.${a.id}.usado`);
      if (actor.getFlag(SYSTEM_ID, "emanacao")) await emanation(actor, { end: true, why: "scene" });
      if (actor.getFlag(SYSTEM_ID, "marcas")) await actor.unsetFlag(SYSTEM_ID, "marcas");
      if (actor.getFlag(SYSTEM_ID, "prever")) await actor.unsetFlag(SYSTEM_ID, "prever");
      if (actor.getFlag(SYSTEM_ID, "lerPensamentos")) await actor.unsetFlag(SYSTEM_ID, "lerPensamentos");
    }
    // Senhor da Espécie: the animals go back to their side at the end of the scene
    for (const t of canvas.scene?.tokens.contents ?? []) {
      if (t.getFlag(SYSTEM_ID, "controladoPor") === undefined) continue;
      const before = t.getFlag(SYSTEM_ID, "ladoAntes");
      await t.update({ ...(before === undefined ? {} : { disposition: before }), [`flags.${SYSTEM_ID}.-=controladoPor`]: null, [`flags.${SYSTEM_ID}.-=ladoAntes`]: null });
    }
  });

  // Prever Movimentos: the foreseen one fell, another may be foreseen
  onTrigger("damaged", async (actor, dmg, ctx) => {
    if ((ctx.energia ?? 1) > 0) return;
    for (const a of new Set((canvas.scene?.tokens.contents ?? []).map(t => t.actor).filter(x => x?.getFlag(SYSTEM_ID, "prever") === actor.uuid))) {
      await write(a, { [`flags.${SYSTEM_ID}.-=prever`]: null });
      await report([F("GM.Class.foreseeEnds", { name: who(a) })], abilityName("telestesia"));
    }
  });
  // Ler Pensamentos: +2 on Interrogatório, Intimidação (Força) and Lábia (Precisão) while its target is aimed at
  onTrigger("testMods", (mods, actor, key) => {
    const read = actor.getFlag(SYSTEM_ID, "lerPensamentos");
    if (read && ["forca", "precisao", "sabedoria", "disciplina", "potencia", "percepcao"].includes(key) && [...game.user.targets].some(t => t.actor?.uuid === read)) {
      mods.bonus += 2;
      mods.notes.push(`${L("GM.Ability.telestesia.ler")}: +2`);
    }
    return mods;
  });
  // Tesouro Lendário: +1d4 on the damage of the perfect weapon
  onTrigger("damageFormula", (w, actor, item) => {
    if (item.getFlag(SYSTEM_ID, "tesouro") && hasAbility(actor, "tesouro")) {
      w.dano = `${w.dano} + 1d4`;
      w.tags.push(abilityName("tesouro"));
    }
    return w;
  });
  CONFIG.GM.sturdyMaker = actor => hasAbility(actor, "estrutura");
  // Movimentação Errática and the ones of the water: terrain costs them nothing
  (CONFIG.GM.surefoot ??= []).push((actor, terrain) => hasAbility(actor, "erratica") || ((terrain === "agua") && hasAbility(actor, "aquatico")));

  // Armas Ferais: one more basic attack a round
  onTrigger("attackReactions", (html, attacker, results, info) => {
    const item = info.item;
    if ((item?.getFlag?.(SYSTEM_ID, "natural") !== "ferais") || info.opportunity || info.opts?.extra || !hasAbility(attacker, "ferais")) return html;
    const key = game.combat?.started ? `${game.combat.id}.${game.combat.round}` : null;
    if (key && (attacker.getFlag(SYSTEM_ID, "feralExtra") === key)) return html;
    return `${html}<button type="button" data-gm-action="feralExtra"><i class="fa-solid fa-paw"></i> ${L("GM.Class.feralExtra")}</button>`;
  });
  CHAT_ACTIONS.feralExtra = {
    allowed: (message, actor) => !!actor?.isOwner,
    run: async (message, button, actor) => {
      const data = message.flags[SYSTEM_ID];
      const key = game.combat?.started ? `${game.combat.id}.${game.combat.round}` : message.id;
      if (actor.getFlag(SYSTEM_ID, "feralExtra") === key) return null;
      await write(actor, { [`flags.${SYSTEM_ID}.feralExtra`]: key });
      const item = actor.items.get(data.itemId);
      return item ? rollAttack(item, { free: true, extra: true, label: L("GM.Class.feralExtra") }) : null;
    }
  };

  // Modelo Especial (Vorme, Grande Fera, Auroque): only what was made for that body
  const special = actor => isT(actor, "Vorme") || isT(actor, "Grande Fera") || isT(actor, "Auroque");
  const bodyWeapon = item => item.getFlag(SYSTEM_ID, "natural") || item.getFlag(SYSTEM_ID, "desarmado");
  Hooks.on("createItem", async (item, options, userId) => {
    if ((userId !== game.user.id) || options?.gmRule || (item.type !== "arma") || !(item.parent instanceof Actor)) return;
    if (item.parent.getFlag(SYSTEM_ID, "criatura") || !special(item.parent) || bodyWeapon(item) || item.getFlag(SYSTEM_ID, "usoUnico")) return;
    const fits = await DialogV2.confirm({ classes: ["guerreirosmagicos", "gm-dialog"], window: { title: item.name }, content: `<p>${F("GM.Class.madeFor", { name: escape(item.parent.name) })}</p>`, rejectClose: false });
    if (!fits) await item.setFlag(SYSTEM_ID, "foraDeMedida", true);
  });
  onTrigger("weaponGate", (ok, actor, item) => {
    if (!ok || !item.getFlag(SYSTEM_ID, "foraDeMedida") || !special(actor)) return ok;
    ui.notifications.warn(F("GM.Class.notMade", { name: actor.name, item: item.name }));
    return false;
  });

  // A new heritage type: the Galopalma takes 2×2 squares and is Montado, the Tramudi is a Voador
  Hooks.on("createItem", async (item, options, userId) => {
    if ((userId !== game.user.id) || (item.type !== "linhagem") || !(item.parent instanceof Actor)) return;
    const actor = item.parent;
    if (isT(actor, "Galopalma")) {
      await actor.update({ "prototypeToken.width": 2, "prototypeToken.height": 2 });
      for (const t of tokensOf(actor)) await t.update({ width: 2, height: 2 });
    }
    await passiveStates(actor);
  });

  // Carga Sangrenta: the squares run in the current turn
  Hooks.on("moveToken", (doc, movement, operation, user) => {
    if ((user?.id ?? user) !== game.user.id) return;
    const actor = doc.actor;
    if (!actor || !hasAbility(actor, "carga") || operation?.gmForced) return;
    const combat = game.combat;
    const key = combat ? `${combat.id}-${combat.round}-${combat.turn}` : "free";
    const size = canvas.grid.size;
    const o = movement.origin ?? {};
    const d = movement.destination ?? {};
    const steps = Math.round(Math.abs((d.x ?? 0) - (o.x ?? 0)) / size) + Math.round(Math.abs((d.y ?? 0) - (o.y ?? 0)) / size);
    const run = actor.getFlag(SYSTEM_ID, "corrida");
    const spaces = ((run?.key === key) ? run.spaces : 0) + steps;
    actor.setFlag(SYSTEM_ID, "corrida", { key, spaces });
  });
}
