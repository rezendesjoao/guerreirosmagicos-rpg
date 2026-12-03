/**
 * The bestiary: the Roll20 sheets exported to bestiario-reborn.txt → src/data/bestiario.json (the compendium Bestiário,
 * tools/build.mjs). Run it again only to recreate the JSON from the export:
 *
 *   node tools/bestiario.mjs [path/to/bestiario-reborn.txt]
 *
 * One creature per heading that carries an attribute table. A macro becomes a weapon (hit + damage), a spell (a Disciplina
 * test, with the rolls and effects it names) or a technique (text only); a name the compendiums know becomes a
 * reference ({ ref: { type, name } }) that the build replaces by the compendium's own, automated item.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bare, cells, cleanName, fix, FX, html, image, itemOf, known, num, paras, plain, stats, techSystem } from "./roll20.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = process.argv[2] ?? path.resolve(ROOT, "..", "bestiario-reborn.txt");
const OUT = path.join(ROOT, "src", "data", "bestiario.json");

/* -------------------------------------------- */
/*  Sheets                                      */
/* -------------------------------------------- */

const lines = fs.readFileSync(SOURCE, "utf8").replace(/^﻿/, "").replace(/\r/g, "").split("\n");
const blocks = [];
let fence = false;
for (const line of lines) {
  if (line.startsWith("```")) fence = !fence;
  const m = !fence && line.match(/^(#{2,5}) +([^\s#"“*➤|].*?)\s*$/);
  // The fifth level is only used by the sheets of Grão D'oro; the rest are quotes and labels inside a sheet
  if (m && !line.includes("➤") && ((m[1].length < 5) || /^[A-Z]\w+\?*$/.test(m[2]))) blocks.push({ level: m[1].length, name: bare(m[2]), lines: [] });
  else blocks.at(-1)?.lines.push(line);
}

const SIZE_WORDS = { diminut: "diminuto", pequen: "pequeno", medi: "medio", grand: "grande", enorm: "enorme", gigant: "enorme" };
const ATTR_HEAD = /^\| Atributo \| Atual/m;
const creatures = [];
const folders = {};
const ranks = [];
const stack = [];
const seen = new Map();

for (const [bi, b] of blocks.entries()) {
  while (stack.length && (stack.at(-1).level >= b.level)) stack.pop();
  const body = b.lines.join("\n");
  const hasSheet = ATTR_HEAD.test(body);
  const parents = stack.map(s => s.name);
  const hasChildren = blocks[bi + 1]?.level > b.level;
  if (/^Copy of|^Modelo Capa/.test(b.name)) { stats.ignoradas.push(b.name); continue; }
  if (!hasSheet) {
    if (hasChildren) stack.push(b);
    if (/^Ranques/.test(b.name)) { for (const l of b.lines) if (/^\| [GFEDCBAS] \|/.test(l)) ranks.push(cells(l)); continue; }
    if (body.trim()) {
      folders[[...parents, b.name].join("/")] = paras(body);
      if (!hasChildren) stats.semTabela.push(b.name);
    }
    continue;
  }
  if (hasChildren) stack.push(b);

  const [before, ...macroPart] = body.split("**Habilidades (macros):**");
  const macrosText = macroPart.join("\n");
  // The attributes
  const at = {};
  for (const l of before.slice(before.search(ATTR_HEAD)).split("\n").slice(2)) {
    if (!l.startsWith("|")) { if (l.trim()) break; continue; }
    const [k, v, max] = cells(l);
    at[plain(k)] = [v, max];
  }
  const val = k => num(at[k]?.[0]) ?? num(at[k]?.[1]) ?? 0;
  const res = val("resiliencia"), sab = val("sabedoria");
  const hpSheet = num(at["max hp"]?.[0]) ?? num(at["max hp"]?.[1]);
  const [ev, evMax] = at["energia vital"] ?? [];
  const hpRow = Math.max(num(ev) ?? 0, num(evMax) ?? 0);
  // A Max HP of a few points beside a full Energia Vital is the template's leftover
  const stale = (hpSheet !== null) && (hpSheet < 10) && (hpRow >= 25) && (num(evMax) !== hpSheet);
  const hp = stale ? hpRow : (hpSheet ?? (hpRow || null));
  if ((hpSheet !== null) && hpRow && (hpSheet !== hpRow)) stats.pvConflito.push(`${b.name}: Max HP ${hpSheet}, Energia Vital ${ev} | ${evMax}`);
  const manaMax = num(at.mana?.[1]) ?? num(at.mana?.[0]);
  const blank = !["forca", "reacao", "precisao", "percepcao", "energia vital"].some(k => at[k]);

  // The Roll20 card
  const img = image(body.match(/!\[\]\(([^)]+)\)/)?.[1]);
  const card = {};
  for (const l of before.split("\n")) {
    const m = l.replace(/[\\*]/g, "").match(/^- ([\p{L} ]+):\s*(.*)$/u);
    if (m && !card[plain(m[1])]) card[plain(m[1])] = fix(m[2].replace(/[}]/g, ")").replace(/^[\s]+/, ""));
  }
  for (const k of Object.keys(card)) if (!card[k] || /^[-?. ]+$/.test(card[k])) delete card[k];
  const top = before.slice(0, before.search(ATTR_HEAD));
  const descStart = top.search(/^#{2,6} *➤ *D[e\p{L}]*ri[çc][ãa]o/mu);
  let descr = "";
  if (descStart >= 0) {
    const after = top.slice(descStart).replace(/^.*\n/, "");
    const end = after.search(/^(#{2,6} *➤|#{0,6} *\|)/m);
    descr = paras((end < 0 ? after : after.slice(0, end)).replace(/```/g, "").replace(/^#+ */gm, "").replace(/^["“\s]+(?=\S)/, "").replace(/\s*["”]\s*$/, ""));
  }
  // Every table of the card but the attributes
  const tables = [];
  let cur = null;
  for (const l of top.split("\n")) {
    const t = l.replace(/^#+ *(?=\|)/, "");
    if (!t.startsWith("|")) { cur = null; continue; }
    if (!cur) tables.push(cur = []);
    if (!/^[|\s:-]+$/.test(t) || !t.includes("---")) cur.push(cells(t).map(c => c.replace(/#+ */g, "").trim()));
  }
  const sint = {}, skills = [], refs = [];
  let tableHtml = "";
  for (const t of tables) {
    if (!t.length) continue;
    if (/Sol/.test(t[0].join()) && /Lua/.test(t[0].join())) {
      for (let i = 0; i + 1 < t.length; i += 2) t[i].forEach((h, j) => { const k = plain(h); if (k) sint[k] = num(t[i + 1][j]) ?? 0; });
      if (Object.values(sint).some(Boolean)) tableHtml += `<h3>Sintonia Arcana</h3><table><tbody><tr>${Object.keys(sint).map(k => `<th>${html(k[0].toUpperCase() + k.slice(1))}</th>`).join("")}</tr><tr>${Object.values(sint).map(v => `<td>${v}</td>`).join("")}</tr></tbody></table>`;
      continue;
    }
    const head = plain(t[0].join(" "));
    const isSkill = /habilidades|passiva/.test(head) && /descricao/.test(head);
    const passive = /passiva/.test(head);
    let type = passive ? "passiva" : "tecnica";
    let rows = "";
    for (const r of t.slice(isSkill ? 1 : 0)) {
      if (/^passivas?/.test(plain(r[0])) && /^descricao$/.test(plain(r[1]))) { type = "passiva"; continue; }
      if (!r.some(c => bare(c))) continue;
      rows += `<tr>${r.map(c => `<td>${html(c)}</td>`).join("")}</tr>`;
      const onlyNames = r.every(c => !bare(c) || /^(\[[^\]]+\]\s*)+$/.test(bare(c)));
      if (onlyNames) for (const m of r.join(" ").matchAll(/\[([^\]]+)\]/g)) refs.push([bare(m[1]), type]);
      else if (isSkill) skills.push({ name: bare(r[0]).replace(/[[\]]/g, "").replace(/[:.]+$/, ""), type, text: bare(r.slice(1).join(" ")).replace(/\[([^[\]]+)\]/g, "$1") });
      else for (const c of r) for (const m of c.matchAll(/\[([^\]]+)\]/g)) if (known.has(plain(m[1]))) refs.push([bare(m[1]), type]);
    }
    if (rows) tableHtml += `<h3>${isSkill ? (passive ? "Passivas" : "Habilidades") : (html(bare(t[0].join(" ")).slice(0, 60)) || "Detalhes")}</h3><table><tbody>${rows}</tbody></table>`;
  }

  // Items
  const items = [];
  const used = new Map();
  const put = item => {
    if (!item) return;
    const k = plain(item.ref?.name ?? item.name);
    const same = used.get(k);
    if (same) {
      if (item.ref || (JSON.stringify(same) === JSON.stringify(item))) { stats.duplicadas++; return; }
      let n = 2;
      while (used.has(`${k} ${n}`)) n++;
      item.name = `${item.name} ${n}`;
      used.set(`${k} ${n}`, item);
    } else used.set(k, item);
    items.push(item);
  };
  for (const m of macrosText.matchAll(/^- \*\*(.*?)\*\*\s*\n+```[^\n]*\n([\s\S]*?)\n?```/gm)) {
    const { name, kind } = cleanName(m[1]);
    const t = skills.find(s => plain(s.name) === plain(name));
    const it = itemOf(m[1], m[2], t?.text ?? "", b.name);
    if (it && !it.ref && t && (it.type === "tecnica")) it.system.tipo = kind || t.type;
    if (t && it) t.done = true;
    put(it);
  }
  for (const s of skills) {
    if (s.done || !plain(s.name)) continue;
    const ref = known.get(plain(s.name));
    if (ref && (s.type !== "passiva")) put({ ref });
    else if (!used.has(plain(s.name))) put({ type: "tecnica", name: s.name, system: techSystem(s.name, s.type, s.text) });
  }
  for (const [n, type] of refs) {
    if (/^\d+ - /.test(n)) continue; // the Tarot of a hero
    const ref = known.get(plain(n));
    if (ref) put({ ref });
    else if (!used.has(plain(n))) put({ type: "tecnica", name: n, system: techSystem(n, type, plain(n) === "morto vivo" ? "Imune a Sangramento, Veneno, Anti-Cura, Sono, Espirro e Fedorento. Magias de Cura e efeitos que restauram PEVs causam dano." : "") });
  }

  // Who it is
  const tipoParts = [];
  const addTipo = raw => {
    const s = bare(raw).replace(/\s+-\s*|\s*-\s+/g, " - ").replace(/Morto( - | )Vivo/g, "Morto-Vivo").replace(/Tal - /g, "Tal ").replace(/Dracun -? ?Squama/g, "Dracun Squama").replace(/Morleniana/g, "Morleniano").trim();
    if (s && !/^(nenhuma|sage.*|aluno.*|cavalos)$/i.test(s) && !tipoParts.some(p => plain(p).includes(plain(s)))) tipoParts.push(s);
  };
  [card.heranca, card.raca, card.tipo, card.classe].filter(Boolean).forEach(addTipo);
  parents.filter(p => !/^(Nenhuma|Montaria)$/.test(p)).forEach(addTipo);
  if (parents[0] === "Montaria") addTipo("Animal (Montaria)");
  if (/daemon|demonic/i.test(tipoParts.join(" "))) addTipo("Demônio");
  const ranque = card.ranque ?? card.rank ?? "";
  if (/elite/i.test(ranque)) addTipo("Elite");
  if (/boss/i.test(ranque)) addTipo("Boss");
  const sizeWord = plain(`${descr} ${tableHtml}`).match(/\b(?:tamanho|porte) (diminut|pequen|medi|grand|enorm|gigant)/)?.[1];
  const dead = /morto/.test(plain(tipoParts.join(" "))) || refs.some(([n]) => plain(n) === "morto vivo");
  const imun = new Set(dead ? ["sangramento", "veneno", "anticura", "sono", "sonolento", "espirro", "fedorento"] : []);
  for (const m of macrosText.matchAll(/Imunidades?\s*=\s*([^{}]*)/g)) for (const w of m[1].matchAll(/\[([^\]]+)\]/g)) {
    const e = FX.get(plain(w[1]));
    if (e) imun.add(e.id);
  }

  // Nothing but the template's own macros: not a creature yet
  if (blank && !descr && !skills.length && !refs.length) { stats.semTabela.push(`${b.name} (só o modelo: fora)`); continue; }
  const creature = {
    name: b.name.replace(/\?+$/, ""), pasta: parents, img,
    system: {
      details: { tipo: tipoParts.join(" · "), tamanho: SIZE_WORDS[sizeWord] ?? "medio", idade: card.idade ?? "", divindade: card.divindade ?? "" },
      fisicos: { forca: val("forca"), agilidade: val("reacao"), precisao: val("precisao"), resiliencia: res },
      magicos: { percepcao: val("percepcao"), sabedoria: sab, disciplina: val("disciplina"), potencia: val("potencia") },
      energia: { value: hp ?? (25 + (res * 3)), bonus: hp ? hp - (25 + (res * 3)) : 0 },
      mana: { value: 0, bonus: manaMax === null ? 0 : manaMax - (sab * 2) },
      biografia: { historia: `${descr}${tableHtml}`, anotacoes: "" }
    },
    criatura: { ranque, sintonia: sint, ...Object.fromEntries(Object.entries(card).filter(([k]) => !["nome", "ranque", "rank"].includes(k))), imunidades: [...imun], semAtributos: blank },
    items
  };
  if (blank) stats.semTabela.push(`${b.name} (sem atributos)`);
  const print = JSON.stringify({ ...creature, img: "" });
  const full = [...parents, creature.name].join("/");
  const prev = seen.get(full) ?? [];
  if (prev.includes(print)) { stats.repetidas.push(b.name); continue; }
  seen.set(full, [...prev, print]);
  if (prev.length) creature.name = `${creature.name} ${prev.length + 1}`;
  creatures.push(creature);
}

fs.writeFileSync(OUT, `${JSON.stringify({ ranques: ranks, pastas: folders, criaturas: creatures }, null, 1)}\n`);
const by = {};
for (const c of creatures) for (const i of c.items) {
  const k = i.ref ? `ref:${i.ref.type}` : i.type;
  by[k] = (by[k] ?? 0) + 1;
}
console.log(`${creatures.length} criaturas →`, path.relative(ROOT, OUT), JSON.stringify(by));
console.log(JSON.stringify({ ...stats, naoLidas: stats.naoLidas.length, pvConflito: stats.pvConflito.length }));
if (process.env.VERBOSE) console.log(`${stats.naoLidas.join("\n")}\n--- PV\n${stats.pvConflito.join("\n")}`);
