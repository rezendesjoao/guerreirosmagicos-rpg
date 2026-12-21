/**
 * The abilities and passives of the sheets (Bestiário, Personagens; user's request, 2026-12-21), working as their texts
 * say on any sheet that has the item: they are techniques of the compendium Maestrias ("Habilidades de Fichas").
 * - What many share comes from the text itself (habilidades-data.mjs `readAbility`): immunities to an arcano, an element
 *   or an effect, what the basic attacks inflict, thorns, one die less, what a fight starts with.
 * - The rest has an entry in ABILITY, by key (habilidades-lista.mjs), called here at the moments of the pipelines.
 * - A click with no rule of its own does what the text names (`useByText`), and a special attack of a sheet (Seta Tóxica,
 *   Baforada…) is a technique that carries its weapon (flag `ataque`).
 * What says "pode" or costs Mana asks whoever plays the creature, or waits as a button on a whispered card.
 */
import { SYSTEM_ID } from "./config.mjs";
import { ATTACK_TARGET_MODS, EFFECTS, applyDamage, applyEffect, onTrigger, registerGMOp, write } from "./effects.mjs";
import { allies, cellsOf, difficultAt, foes, squares } from "./grid.mjs";
import { isCritHit, tokenOfActor } from "./rolls.mjs";
import { sceneTokens } from "./spell-engine.mjs";
import { catOf } from "./masteries.mjs";
import { SUPERIOR, setSuperior, superiorOf } from "./superiores.mjs";
import { ABILITY } from "./habilidades-lista.mjs";
import { H, alive, askPay, dice, escape, fxName, gave, give, habKey, habUsable, habsOf, has, isBasic, round, roundKey, say, setState, size, statusOf, textOf, useHab, who } from "./habilidades-base.mjs";

export { habKey, habUsable, habsOf, useHab };

/** Beside each other, a corner included (what the shields of the sheets cover). */
function touching(a, b) {
  const A = cellsOf(a), B = cellsOf(b);
  const gap = (a0, a1, b0, b1) => Math.max(0, b0 - a1, a0 - b1);
  return Math.max(gap(A.c0, A.c1, B.c0, B.c1), gap(A.r0, A.r1, B.r0, B.r1)) <= 1;
}

/** Run a moment of every ability of a character; the text a handler returns goes to the chat under its name. */
async function run(moment, me, ...args) {
  for (const { key, item } of habsOf(me)) {
    const fn = ABILITY[key]?.[moment];
    if (!fn) continue;
    try {
      const line = await fn(me, item, ...args);
      if (line && (typeof line === "string")) await say(item, line);
    } catch (err) { console.error(`${SYSTEM_ID} | ${key} · ${moment}`, err); }
  }
}
/** The standing tokens of the scene, but one, with an ability that hears a moment: [{ tok, me, item, on }]. */
const listeners = (moment, except = null) => sceneTokens().filter(t => t.actor && (t.actor !== except) && alive(t.actor))
  .flatMap(tok => habsOf(tok.actor).filter(h => ABILITY[h.key]?.[moment]).map(h => ({ tok, me: tok.actor, item: h.item, on: ABILITY[h.key][moment] })));
/** The tokens of a fight, once each. */
const fightTokens = combat => [...new Map(combat.combatants.contents.filter(c => c.actor && c.token).map(c => [c.tokenId, c.token])).values()];

/** The numbers the abilities add to the sheet. */
function habMods(actor) {
  const out = {};
  for (const { key, item } of habsOf(actor)) {
    for (const [k, v] of Object.entries(ABILITY[key]?.mods?.(actor, item) ?? {})) out[k] = (out[k] ?? 0) + v;
  }
  // Tiro de Rede: −1 Defesa while the net holds
  if (actor.flags?.[SYSTEM_ID]?.rede && actor.effects.some(e => e.statuses?.has("enraizado"))) out.defesa = (out.defesa ?? 0) - 1;
  return out;
}

/** Call during the `init` hook, after the Maestrias. */
export function registerHabs() {
  const older = CONFIG.GM.masteryMods;
  CONFIG.GM.masteryMods = actor => {
    const out = { ...(older?.(actor) ?? {}) };
    if (actor?.items) for (const [k, v] of Object.entries(habMods(actor))) out[k] = (out[k] ?? 0) + v;
    return out;
  };
  // Aquático: water is no hard ground and doubles the pace; Movimentos Pélvicos: +1 when it moves before anything else
  const swims = actor => habsOf(actor).some(h => ABILITY[h.key]?.swims);
  (CONFIG.GM.surefoot ??= []).push((actor, terrain) => (terrain === "agua") && swims(actor));
  CONFIG.GM.paceOf = (doc, pace, used) => {
    const at = { x: doc.x + ((doc.width * size()) / 2), y: doc.y + ((doc.height * size()) / 2) };
    if (swims(doc.actor) && (difficultAt(at, doc.parent) === "agua")) pace *= 2;
    if (!used.padrao && !used.rapida && habsOf(doc.actor).some(h => ABILITY[h.key]?.first)) pace += 1;
    return pace;
  };
  // Afanar Mana: no Mana but the stolen one
  CONFIG.GM.noManaGain = actor => habsOf(actor).some(h => ABILITY[h.key]?.noMana);
  CONFIG.GM.habUsable = habUsable;
  CONFIG.GM.useHab = useHab;
  registerOps();

  // Privilégios de Elite / Boss given by the GM: the effect itself
  Hooks.on("createItem", (item, options, userId) => {
    if ((userId !== game.user.id) || !game.user.isGM || !(item.parent instanceof Actor)) return;
    const id = SUPERIOR.find(s => habKey(item) === `privilegios-de-${s}`);
    if (id && (superiorOf(item.parent) !== id)) setSuperior(item.parent, id);
  });

  /* ---------- Attack ---------- */
  ATTACK_TARGET_MODS.push((attacker, target, aTok, tTok, weapon, out) => {
    for (const [side, me] of [["attack", attacker], ["defend", target]]) {
      for (const { key, item } of habsOf(me)) {
        const n = ABILITY[key]?.[side]?.(out, { me, attacker, target, aTok, tTok, weapon, item });
        if (n) out.notes.push(`${item.name} ${n}`);
      }
    }
    // Mandinga Perversa: −2 on every roll of the one hexed; Trampolim: +2 to hit and damage of the one thrown
    if (attacker.getFlag(SYSTEM_ID, "mandinga")) { out.hit -= 2; out.notes.push("Mandinga Perversa −2"); }
    if (attacker.getFlag(SYSTEM_ID, "trampolim") === roundKey()) { out.hit += 2; out.dmg += 2; out.notes.push("Trampolim +2"); }
  });
  onTrigger("attackTargets", async (list, actor, weapon) => {
    for (const { key, item } of habsOf(actor)) list = (await ABILITY[key]?.attackTargets?.(list, actor, item, weapon)) ?? list;
    return list;
  });
  onTrigger("attackMods", async (mods, actor, weapon) => {
    for (const { key, item } of habsOf(actor)) await ABILITY[key]?.attackMods?.(mods, actor, item, weapon);
    const mine = tokenOfActor(actor);
    if (mine && (weapon.type === "arma")) for (const h of listeners("allyMods", actor)) if (allies(mine, h.tok)) await h.on(mods, h.me, h.item, { ally: mine, actor, weapon });
    return mods;
  });
  onTrigger("attackResolved", async (actor, weapon, results, info, auto) => {
    if (weapon.type !== "arma") return;
    const hits = results.filter(r => r.hit && r.actor);
    const crit = isCritHit(info.crit);
    const ctx = { hits, weapon, basic: isBasic(actor, weapon), total: info.total, targets: results.map(r => r.actor && tokenOfActor(r.actor)).filter(Boolean) };
    // Presente de Partida sets off no secondary effect
    for (const { key, item } of info.opts?.noFx ? [] : habsOf(actor)) {
      const lines = [];
      if (ctx.basic && !ABILITY[key]?.ownBasics) {
        // What its text says the basic attacks inflict
        const t = textOf(item);
        const named = t.basicos.filter(e => EFFECTS[e.id].kind === "neg");
        const sure = named.some(e => e.counted) ? named.filter(e => e.counted) : named;
        for (const r of hits) for (const e of sure) {
          const n = crit ? e.n * 2 : e.n;
          if ((await give(actor, r.actor, e.id, n, { test: crit ? null : t.teste, dc: info.total })) !== false) lines.push(gave(r.actor, e.id, n));
        }
      }
      try {
        if (hits.length) lines.push(...((await ABILITY[key]?.hits?.(actor, item, ctx)) ?? []));
        // What follows an attack does not follow an extra blow (it would never end)
        if (!info.opts?.free) await ABILITY[key]?.after?.(actor, item, ctx);
      } catch (err) { console.error(`${SYSTEM_ID} | ${key}`, err); }
      for (const l of lines) auto.push(`${escape(item.name)}: ${l}`);
    }
    for (const on of [].concat(info.opts?.onHit ?? [])) for (const r of hits) {
      if ((await give(actor, r.actor, on.id, on.n, { test: on.test ?? null, dc: info.total })) !== false) auto.push(gave(r.actor, on.id, on.n));
    }
    for (const r of results) {
      if (!r.actor || r.blocked) continue;
      await run("attacked", r.actor, actor);
      if (!r.hit) await run("missed", r.actor, actor);
    }
    // Perseguir: an ally struck someone in reach (not another extra blow: they would chase each other)
    const mine = tokenOfActor(actor), foe = ctx.targets[0];
    if (mine && foe && !info.opts?.free) for (const h of listeners("allyHit", actor)) if (allies(mine, h.tok) && foes(h.tok, foe)) await h.on(h.me, h.item, { ally: mine, foe });
  });

  /* ---------- Effects ---------- */
  onTrigger("effectIn", async (n, target, id, ctx) => {
    if (!n) return n;
    for (const { key, item } of habsOf(target)) {
      const t = textOf(item);
      // Its own ability may still put on it what it resists (Ígneo)
      if ((ctx.source !== target) && (EFFECTS[id].kind === "neg") && (t.imunes.has(id) || t.arcanos.has(ctx.arcano))) {
        await say(item, H("immune", { name: who(target), effect: EFFECTS[id].name }));
        return 0;
      }
      const other = ABILITY[key]?.reverse?.(item)[id];
      if (other) {
        await say(item, H("reversed", { name: who(target), from: EFFECTS[id].name, to: fxName(other, n) }));
        await applyEffect(target, other, n, { source: target, quiet: true });
        return 0;
      }
      n = ABILITY[key]?.effectIn?.(n, target, item, id, ctx) ?? n;
    }
    const tok = (n && !ctx.devoured) ? tokenOfActor(target) : null;
    if (tok) for (const h of listeners("othersEffect", target)) n = await h.on(n, h.me, h.item, { tok, target, id });
    return n;
  });
  onTrigger("effectLanded", async (target, id, n, ctx) => {
    if (ctx.source && (ctx.source !== target) && (EFFECTS[id]?.kind === "pos")) await run("gave", ctx.source, target, id);
  });
  onTrigger("keepStack", (keep, actor, id) => {
    const tok = (!keep && (EFFECTS[id]?.kind === "neg")) ? tokenOfActor(actor) : null;
    return tok ? listeners("keeps", actor).some(h => h.on(h.me, tok, id)) : keep;
  });
  const failed = async (target, test, source = null) => {
    const tok = tokenOfActor(target);
    if (tok) for (const h of listeners("failed", target)) if (foes(h.tok, tok)) await h.on(h.me, h.item, { target, test, source });
  };
  onTrigger("testFailed", (target, test, id, ctx = {}) => failed(target, test, ctx.source));

  /* ---------- Damage ---------- */
  onTrigger("damageIn", async (dmg, actor, ctx) => {
    if (!dmg || (ctx.source === "dot")) return dmg;
    for (const { key, item } of habsOf(actor)) {
      const t = textOf(item);
      if (t.arcanos.has(ctx.arcano) || t.tipos.has(ctx.type)) {
        await say(item, H("immuneDamage", { name: who(actor) }));
        return 0;
      }
      let now = dmg;
      if (t.menosDado) {
        const weapon = ctx.itemUuid ? fromUuidSync(ctx.itemUuid) : null;
        const on = { fisico: (ctx.type === "fisico") && (ctx.source === "weapon"), magico: (ctx.source === "spell") || (ctx.type === "magico"), corte: !!weapon && ["laminas", "hastes", "vetorial"].includes(catOf(weapon)) }[t.menosDado];
        if (on) now -= await dice(`1d${ctx.faces ?? 6}`);
      }
      now = Math.max(0, (await ABILITY[key]?.damageIn?.(now, actor, item, ctx)) ?? now);
      if (now < dmg) await say(item, H("lessDamage", { name: who(actor), n: dmg - now }));
      dmg = now;
      if (!dmg) return 0;
    }
    // Who may cover the one hurt
    const tok = (ctx.attacker && !ctx.guarded) ? tokenOfActor(actor) : null;
    if (tok) for (const { tok: gTok, me, item, on: g } of listeners("guard", actor)) {
      if (!allies(tok, gTok) || !touching(tok, gTok) || (me === ctx.attacker) || !g.test(ctx)) continue;
      if (!(await askPay(me, item, g.cost, H(g.takes ? "askTake" : "askCover", { name: escape(tok.name), n: dmg })))) continue;
      const left = g.left(dmg);
      // The one who takes it has its shield's RD counted twice
      if (g.takes) await applyDamage(me, Math.max(0, dmg - Math.max(0, me.system.reducao ?? 0)), { ...ctx, guarded: true, token: gTok });
      await say(item, H(g.takes ? "takes" : "covers", { name: who(me), other: escape(tok.name), n: dmg - left }));
      dmg = left;
      if (!dmg) return 0;
    }
    return dmg;
  });
  onTrigger("damaged", async (actor, dmg, ctx) => {
    const tok = tokenOfActor(actor);
    const now = actor.system.energia.value;
    const before = ctx.before ?? now;
    if (dmg > 0) {
      if ((ctx.source === "weapon") && ctx.attacker && (ctx.attacker !== actor)) for (const { item } of habsOf(actor)) {
        const e = textOf(item).espinhos;
        if (!e || (e.perto && ((ctx.reach ?? 1) > 2)) || (ctx.type !== "fisico")) continue;
        const n = await dice(e.formula);
        await applyDamage(ctx.attacker, n, { type: "fisico", source: "other", attacker: actor, ignoreRD: e.penetra, quiet: true });
        await say(item, H("hurt", { name: who(ctx.attacker), n }));
      }
      await run("damaged", actor, ctx, dmg, before);
      if (tok) {
        if (ctx.attacker) for (const h of listeners("allyHurt", actor)) if (allies(tok, h.tok)) await h.on(h.me, h.item, { ally: tok, attacker: ctx.attacker, before });
        for (const h of listeners("foeHurt", actor)) if (foes(tok, h.tok)) await h.on(h.me, h.item, { foe: tok, before });
      }
    }
    // Brought down
    if ((before > 0) && (now <= 0)) {
      await run("fallen", actor, ctx);
      if (ctx.attacker && (ctx.attacker !== actor)) await run("kill", ctx.attacker, actor);
      if (tok) for (const h of listeners("death", actor)) await h.on(h.me, h.item, { tok });
    }
  });
  onTrigger("lastBreath", async (energia, actor, ctx, lines) => {
    for (const { key, item } of habsOf(actor)) if (energia <= 0) energia = (await ABILITY[key]?.lastBreath?.(energia, actor, item, ctx, lines)) ?? energia;
    return energia;
  });
  onTrigger("healIn", async (heal, actor, ctx) => {
    if (!heal) return heal;
    for (const { key, item } of habsOf(ctx.healer)) heal = ABILITY[key]?.healGiven?.(heal, ctx.healer, item, ctx) ?? heal;
    for (const { key, item } of habsOf(actor)) heal = ABILITY[key]?.healIn?.(heal, actor, item, ctx) ?? heal;
    const tok = ctx.devoured ? null : tokenOfActor(actor);
    if (tok) for (const h of listeners("othersHeal", actor)) heal = await h.on(heal, h.me, h.item, { tok, target: actor });
    return heal;
  });
  onTrigger("barrierIn", async (value, actor, ctx) => {
    for (const { key, item } of habsOf(ctx.healer)) value = (await ABILITY[key]?.barrierGiven?.(value, ctx.healer, item, ctx)) ?? value;
    return value;
  });

  /* ---------- Magic, tests, maneuvers ---------- */
  onTrigger("castMods", async (mods, actor, spell) => {
    for (const { key, item } of habsOf(actor)) ABILITY[key]?.castMods?.(mods, actor, item, spell);
    const tok = tokenOfActor(actor);
    if (tok) for (const h of listeners("othersCast", actor)) h.on(mods, h.me, h.item, { tok });
    if (actor.getFlag(SYSTEM_ID, "mandinga")) { mods.bonus -= 2; mods.notes.push("Mandinga Perversa: −2"); }
    const f = actor.getFlag(SYSTEM_ID, "fofoca");
    if (f) {
      if ((f.ate >= round()) && mods.dificuldade) { mods.dificuldade += f.n; mods.notes.push(`Fofoca Incessante: +${f.n}`); }
      await write(actor, { [`flags.${SYSTEM_ID}.-=fofoca`]: null });
    }
    return mods;
  });
  onTrigger("cast", async (actor, spell, message, info) => {
    await run("cast", actor, info);
    const tok = tokenOfActor(actor);
    if (tok) for (const h of listeners("othersCasting", actor)) await h.on(h.me, h.item, { caster: actor, tok });
    if (message?.flags?.[SYSTEM_ID]?.accident) await failed(actor, "disciplina");
  });
  onTrigger("testMods", async (mods, actor) => {
    if (actor.getFlag(SYSTEM_ID, "mandinga")) { mods.bonus -= 2; mods.notes.push("Mandinga Perversa: −2"); }
    const n = actor.getFlag(SYSTEM_ID, "inspirado");
    if (n) {
      mods.bonus += n;
      mods.notes.push(`Inspirar Competência: +${n}`);
      await write(actor, { [`flags.${SYSTEM_ID}.-=inspirado`]: null });
    }
    return mods;
  });
  onTrigger("resistBonus", (bonus, actor) => (actor.getFlag(SYSTEM_ID, "mandinga") ? bonus - 2 : bonus));
  onTrigger("maneuverCost", (cost, actor, maneuver) => {
    for (const { key, item } of habsOf(actor)) cost = ABILITY[key]?.maneuverCost?.(cost, actor, item, maneuver) ?? cost;
    return cost;
  });
  onTrigger("interposed", (me, ally) => run("interposed", me, ally));

  /* ---------- The combat ---------- */
  onTrigger("combatStart", async combat => {
    for (const tok of fightTokens(combat)) {
      for (const { item } of habsOf(tok.actor)) for (const e of textOf(item).inicio) {
        if ((await give(tok.actor, tok.actor, e.id, e.n, { tok })) !== false) await say(item, gave(tok.actor, e.id, e.n));
      }
      await run("start", tok.actor, tok);
    }
  });
  onTrigger("roundStart", async combat => {
    for (const tok of fightTokens(combat)) if (alive(tok.actor) && !has(tok.actor, "morto")) await run("round", tok.actor, tok, { even: (combat.round % 2) === 0 });
  });
  Hooks.on("updateCombat", (combat, changed) => {
    if ((game.users.activeGM?.isSelf !== true) || !("turn" in changed) || (combat.turn === null)) return;
    const c = combat.combatant;
    if (c?.actor && c.token) run("turn", c.actor, c.token);
  });
  onTrigger("combatEnd", async combat => {
    for (const actor of new Set(combat.combatants.map(c => c.actor).filter(Boolean))) {
      const mine = actor.getFlag(SYSTEM_ID, "fichaHab");
      const drop = mine ? { [`flags.${SYSTEM_ID}.-=fichaHab`]: null } : {};
      for (const f of ["mandinga", "fofoca", "inspirado", "trampolim", "rede"]) if (actor.getFlag(SYSTEM_ID, f) !== undefined) drop[`flags.${SYSTEM_ID}.-=${f}`] = null;
      if (!foundry.utils.isEmpty(drop)) await actor.update(drop);
      // Milagre: once per session, not per fight (the GM's click renews it)
      if (mine?.milagre) await setState(actor, "milagre", mine.milagre);
    }
  });
}

/** What only the GM may write: an item made for someone, a slime cut in two, a creature that changes sides. */
function registerOps() {
  registerGMOp("habItem", async (uuid, data) => {
    const actor = await fromUuid(uuid);
    const same = actor?.items.find(i => (i.type === "objeto") && (i.name === data.name));
    if (same) return same.update({ "system.quantidade": (same.system.quantidade ?? 1) + 1 });
    return actor?.createEmbeddedDocuments("Item", [data], { gmRule: true });
  });
  registerGMOp("habSplit", async (tokenUuid, cell) => {
    const tok = await fromUuid(tokenUuid);
    if (!tok?.actor) return;
    const half = Math.max(1, Math.floor(tok.actor.system.energia.value / 2));
    const data = tok.toObject();
    delete data._id;
    const gs = tok.parent.grid.size;
    const [made] = await tok.parent.createEmbeddedDocuments("Token", [{ ...data, x: cell.c * gs, y: cell.r * gs, actorLink: false }]);
    for (const t of [tok, made]) await t.actor.update({ "system.energia.value": half, [`flags.${SYSTEM_ID}.metade`]: true });
  });
  registerGMOp("habTame", async (tokenUuid, disposition, users) => {
    const tok = await fromUuid(tokenUuid);
    if (!tok) return;
    await tok.update({ disposition });
    if (users.length) await tok.actor?.update({ ownership: { ...tok.actor.ownership, ...Object.fromEntries(users.map(id => [id, 3])) } });
  });
}
