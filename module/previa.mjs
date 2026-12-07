/**
 * The preview of a weapon attack, before it is rolled (2026-12-07, "otimizar preview do ataque com armas"): the hit and
 * damage formulas with the attributes in, the average damage, the reach and the critical, and for every target aimed
 * at its Defesa (with the effects that change it), whether it is in reach and the exact chance to hit (every face of
 * the dice counted, the weapon's critical always hitting, the critical failure always missing). The action bar shows it
 * on hover. The bonuses that techniques decide when the attack is made are left out (the card still has them).
 */
import { effectStacks } from "./data.mjs";
import { squares } from "./grid.mjs";
import { actorOfToken, attackMods, manaTerm, moreDice, reachSet, resolveFormula, targetBlock, testDice, tokenOfActor } from "./rolls.mjs";
import { tidyFormula } from "./formula.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** Every outcome of the dice ([faces…]), or null past `cap`. */
function outcomes(faces, cap = 120000) {
  const total = faces.reduce((p, f) => p * f, 1);
  if (!faces.length || (total > cap)) return null;
  const out = [];
  const cur = Array(faces.length).fill(1);
  const walk = i => {
    if (i === faces.length) return void out.push([...cur]);
    for (let v = 1; v <= faces[i]; v++) {
      cur[i] = v;
      walk(i + 1);
    }
  };
  walk(0);
  return out;
}

/** The chance (0–1) that a hit formula ("3d6 + 5") reaches a Defesa; `needed` equal dice make the weapon's critical. */
export function hitChance(formula, defesa, needed) {
  const f = tidyFormula(formula);
  const dice = [...f.matchAll(/(\d*)d(\d+)/gi)].flatMap(m => Array(Number(m[1]) || 1).fill(Number(m[2])));
  const rest = f.replace(/(\d*)d(\d+)/gi, "0");
  if (/[a-z]/i.test(rest)) return null;
  let bonus;
  try { bonus = Number(Roll.safeEval(rest)); } catch(err) { return null; }
  const all = outcomes(dice);
  if (!all) return null;
  let hits = 0;
  for (const roll of all) {
    const n = roll.length;
    const fumble = (n > 1) && roll.every(v => v === 1);
    if (fumble) continue;
    let crit = (n > 1) && roll.every((v, i) => v === dice[i]);
    if (!crit && (needed === 1)) crit = roll.some((v, i) => v === dice[i]);
    else if (!crit && needed && (n >= needed)) {
      const counts = {};
      for (const v of roll) counts[v] = (counts[v] ?? 0) + 1;
      crit = Object.values(counts).some(c => c >= needed);
    }
    if (crit || ((roll.reduce((a, b) => a + b, 0) + bonus) >= defesa)) hits++;
  }
  return hits / all.length;
}

/** The average of a formula of sums: halfway between its least and its most. */
export function averageOf(formula) {
  try {
    const lo = new Roll(formula).evaluateSync({ minimize: true }).total;
    const hi = new Roll(formula).evaluateSync({ maximize: true }).total;
    return Math.round((lo + hi) / 2);
  } catch(err) { return null; }
}

/** What a weapon attack would do now (see the top of the file). */
export function attackPreview(item, targets = [...(game.user?.targets ?? [])].map(t => t.document)) {
  const actor = item.actor;
  const sys = item.system;
  const extra = actor?.system.acerto ?? 0;
  const hit = tidyFormula(resolveFormula(actor, sys.acerto || `${testDice()}d6 + Precisão`) + (extra ? ` + ${extra}` : "") + manaTerm(actor));
  const blessed = actor && effectStacks(actor).bencao;
  const dano = sys.dano ? resolveFormula(actor, blessed ? moreDice(sys.dano) : sys.dano) : "";
  const aTok = tokenOfActor(actor);
  const distances = reachSet(item);
  const reach = Math.max(1, ...distances);
  const rows = [];
  for (const tTok of targets) {
    const t = actorOfToken(tTok);
    if (!t || (t === actor)) continue;
    const gap = aTok ? squares(aTok, tTok) : null;
    let block = actor ? targetBlock(actor, t, { reach, weapon: true }) : null;
    const thrown = /arremess[aá]vel/i.test(sys.propriedades ?? "") && (gap !== null) && (gap <= Math.max(reach, 4));
    if (!block && (gap !== null) && sys.dano && (gap > 0) && !distances.has(gap) && !thrown) block = "alcance";
    const mods = (actor && aTok) ? attackMods(actor, t, aTok, tTok, item) : { hit: 0, notes: [] };
    const defesa = t.system.derivados?.defesa ?? 10;
    const chance = block ? 0 : hitChance(`${hit} + ${mods.hit ?? 0}`, defesa, sys.critico);
    rows.push({ name: tTok.name, defesa, gap, block, chance, notes: mods.notes ?? [] });
  }
  return { hit, dano, avg: dano ? averageOf(dano) : null, alcance: sys.alcance || "1", reach: [...distances].sort((a, b) => a - b), critico: sys.critico, blessed: !!blessed, rows };
}

/** The preview as the HTML of a tooltip. */
export function previewTooltip(item) {
  const p = attackPreview(item);
  // Never "100%" while a critical failure can still miss, never "0%" while a critical can still hit
  const pct = c => ((c === null) ? "?" : ((c > 0) && (c < 0.01) ? "<1%" : `${Math.min((c < 1) ? 99 : 100, Math.round(c * 100))}%`));
  const head = [
    `<strong>${esc(item.name)}</strong>`,
    `${L("GM.Weapon.acerto")}: ${esc(p.hit)}`,
    p.dano ? `${L("GM.Weapon.dano")}: ${esc(p.dano)}${(p.avg !== null) ? ` <small>(${F("GM.Preview.avg", { n: p.avg })})</small>` : ""}${p.blessed ? ` <small>· ${L("GM.Preview.blessed")}</small>` : ""}` : "",
    `${L("GM.Weapon.alcance")}: ${esc(p.reach.join(", "))} · ${L("GM.Weapon.critico")}: ${F("GM.Weapon.criticoShort", { n: p.critico })}`
  ].filter(Boolean);
  const rows = p.rows.map(r => {
    const why = r.block ? ((r.block === "alcance") ? F("GM.Preview.outOfReach", { n: r.gap }) : L("GM.Preview.blocked")) : `${pct(r.chance)}`;
    return `<li class="${r.block ? "is-off" : ((r.chance ?? 0) >= 0.5 ? "is-good" : "is-hard")}">${esc(r.name)} <small>(${L("GM.Derived.defesa")} ${r.defesa}${(r.gap !== null) ? ` · ${F("GM.Preview.squares", { n: r.gap })}` : ""})</small>: <b>${why}</b>${r.notes.length ? ` <small>${esc(r.notes.join(", "))}</small>` : ""}</li>`;
  });
  return `<div class="gm-preview">${head.join("<br>")}${rows.length ? `<ul>${rows.join("")}</ul>` : `<p><small>${L("GM.Preview.noTarget")}</small></p>`}</div>`;
}
