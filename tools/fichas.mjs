/**
 * The people of the Instituto: the Roll20 sheets exported to fichas-professores-assistentes-alunos.txt →
 * src/data/fichas.json (the compendium Personagens, tools/build.mjs). Run it again only to recreate the JSON:
 *
 *   node tools/fichas.mjs [path/to/fichas-professores-assistentes-alunos.txt]
 *
 * "# Group" is the folder, "## Name" a sheet with "### Atributos", "### Habilidades (macros)", "### Biografia" and
 * "### Notas do Mestre". Macros are read as in the Bestiário (tools/roll20.mjs); the biography goes in as HTML, without the
 * blank parts of the Roll20 template (empty tables, "???", lines with only a label).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bare, cells, cleanName, escape, fix, itemOf, known, num, plain, stats } from "./roll20.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = process.argv[2] ?? path.resolve(ROOT, "..", "fichas-professores-assistentes-alunos.txt");
const OUT = path.join(ROOT, "src", "data", "fichas.json");

/* -------------------------------------------- */
/*  Markdown → HTML (what the export uses)      */
/* -------------------------------------------- */

const inlineMd = s => escape(fix(String(s ?? "").replace(/\\/g, "")))
  .replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, "$1")
  .replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>").replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>")
  .replace(/\*+/g, "").replace(/^#+\s*/, "").replace(/\s{2,}/g, " ").trim();
const textOf = h => h.replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, "x").trim();
const EMPTY = /^[\s"“”'’.:?\-–—*➤]*$/;
const PLACEHOLDER = /^(\?+|escolher.*|se houver|-)$/i;

/** A label with nothing after it ("Raça:", "**Divindade:**", "Calor:"). */
const labelOnly = t => /^[^:]{1,40}:\s*$/.test(t);

function mdToHtml(md) {
  const out = [];
  const lines = md.replace(/\r/g, "").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    // Tables
    if (/^\s*(#+\s*)?\|/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\s*(#+\s*)?\|/.test(lines[i])) {
        const t = lines[i].replace(/^\s*#+\s*(?=\|)/, "");
        if (!/^\|[\s|:-]+\|?\s*$/.test(t)) rows.push(cells(t).map(c => inlineMd(c.replace(/^#+\s*/, ""))));
        i++;
      }
      const kept = rows.filter(r => r.some(c => !EMPTY.test(textOf(c)) && !PLACEHOLDER.test(textOf(c))));
      // A table whose only filled row is its header carries nothing
      if (kept.length > 1 || (kept.length === 1 && kept[0].filter(c => textOf(c)).length >= 2 && rows.length === 1)) {
        out.push(`<table><tbody>${kept.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
      }
      continue;
    }
    // Lists
    if (/^\s*[-•]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-•]\s+/.test(lines[i])) {
        const h = inlineMd(lines[i].replace(/^\s*[-•]\s+/, ""));
        if (!EMPTY.test(textOf(h)) && !labelOnly(textOf(h))) items.push(h);
        i++;
      }
      if (items.length) out.push(`<ul>${items.map(h => `<li>${h}</li>`).join("")}</ul>`);
      continue;
    }
    i++;
    if (/^```/.test(line) || /^---+\s*$/.test(line)) continue;
    const head = line.match(/^(#{3,6})\s*(.*)$/);
    const h = inlineMd(head ? head[2] : line);
    const t = textOf(h).replace(/^➤\s*/, "");
    if (EMPTY.test(t) || PLACEHOLDER.test(t)) continue;
    // "Próspero Gosta de:", "Rumores:" title what follows; "Calor:" alone is an empty field (dropped below)
    if (labelOnly(t)) { out.push(`<h4>${h.replace(/^➤\s*/, "").replace(/:\s*(<\/(strong|em)>)*\s*$/, "$1")}</h4>`); continue; }
    if (head && t.length < 70 && !/[.!?]["”]?$/.test(t)) out.push(`<h3>${h.replace(/^➤\s*/, "")}</h3>`);
    else out.push(`<p>${h.replace(/^➤\s*/, "")}</p>`);
  }
  // Headings left with nothing under them (the template's empty parts)
  const clean = [];
  for (let k = out.length - 1; k >= 0; k--) {
    const next = clean[0];
    if (/^<h[34]>/.test(out[k]) && (!next || /^<h[34]>/.test(next))) continue;
    clean.unshift(out[k]);
  }
  return clean.join("");
}

/* -------------------------------------------- */
/*  Sheets                                      */
/* -------------------------------------------- */

const FOLDER = { Professores: "Professores", Assistentes: "Assistentes", Alunos: "Alunos" };
const ROLE = { Professores: "Professor", Assistentes: "Assistente", Alunos: "Aluno" };
const text = fs.readFileSync(SOURCE, "utf8").replace(/^﻿/, "").replace(/\r/g, "");

// Split into "# group" → "## sheet" → "### part", ignoring headings inside code fences
const sheets = [];
let group = null, fence = false, cur = null, part = null;
for (const line of text.split("\n")) {
  if (line.startsWith("```")) fence = !fence;
  const m = !fence && line.match(/^(#{1,3}) (.+?)\s*$/);
  if (m && m[1] === "#") { group = FOLDER[m[2].trim()] ?? null; cur = null; continue; }
  if (m && m[1] === "##" && group) { cur = { group, name: m[2].trim(), parts: {} }; sheets.push(cur); part = null; continue; }
  if (m && m[1] === "###" && cur) { part = m[2].trim(); cur.parts[part] = []; continue; }
  if (cur && part) cur.parts[part].push(line);
}

const people = [];
const report = { semMacro: [], semBio: [], pv: [] };
for (const s of sheets) {
  const attrs = (s.parts.Atributos ?? []).join("\n");
  const macros = (s.parts["Habilidades (macros)"] ?? []).join("\n");
  const bio = (s.parts.Biografia ?? []).join("\n");
  const notes = (s.parts["Notas do Mestre"] ?? []).join("\n");

  // Attributes: the "Atual" column (the "Máx" one holds the formula of the old sheet)
  const at = {};
  for (const l of attrs.split("\n")) {
    if (!l.startsWith("|") || /^\|[\s|:-]+\|?$/.test(l)) continue;
    const [k, v, max] = cells(l);
    if (plain(k) !== "atributo") at[plain(k)] = [v, max];
  }
  const val = k => num(at[k]?.[0]) ?? 0;
  const res = val("resiliencia"), sab = val("sabedoria");
  // Life: HP / Max Hp first (Energia Vital is the current value in a few sheets), then Energia Vital
  // (the two disagree in four sheets: the larger is the maximum, the other a value left mid-fight)
  const hpCands = [at.hp?.[0], at["max hp"]?.[0], at["max hp"]?.[1]].map(num).filter(n => n !== null && n >= 10);
  const ev = num(at["energia vital"]?.[0]);
  const hp = Math.max(...hpCands, (ev !== null && ev >= 10) ? ev : 0) || (25 + res * 3);
  if (ev !== null && hpCands[0] && ev !== hpCands[0]) report.pv.push(`${s.name}: HP ${hpCands[0]}, Energia Vital ${ev}`);
  const mp = [at.mp?.[0], at.mana?.[1], at.mana?.[0]].map(num).find(n => n !== null && n > 0) ?? null;

  // Macros: "**Name**" then a fenced block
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
  for (const m of macros.matchAll(/^\*{2,3}(.+?)\*{2}\s*\n+```[^\n]*\n([\s\S]*?)\n?```/gm)) {
    // A name that starts with "*" is a template macro of the old sheet (Imunidade, Iniciativa, Defesa...)
    if (/^\*/.test(m[0].slice(2)) && /^(imunidade|iniciativa|atributos|defesa|resiliencia|percepcao|disciplina|forca|precisao|reacao|sabedoria|potencia)$/.test(plain(cleanName(m[1]).name))) continue;
    // The macro names "Valbar" or another sheet's owner when it was copied: the item is still this sheet's
    // "Manut.Silhueta", "Pass.Frio", "AçãoRáp Sombra", "Ataque Básico=====": the prefixes the Bestiário reads, spaced
    const rawName = m[1].replace(/=+$/, "").replace(/^(\*?)(Manut|Pass|Mpass|Atv|Mag)\.(?=\S)/i, "$1$2. ").replace(/^(\*?)A[çc][ãa]oR[áa]p\.? */i, "$1Atv ");
    put(itemOf(rawName, m[2].replace(/\{\{name=[^}]*\}\}/, "{{name=@{character_name}}}"), "", s.name));
  }
  if (!items.length) report.semMacro.push(s.name);

  // The card: "- **Nome:** ...", "| #### Alcunha | ... |", "Cargo: ..."
  const card = {};
  for (const l of bio.split("\n")) {
    let m = l.replace(/[\\*]/g, "").match(/^\s*- ([\p{L} ]{2,25}):\s*(.*)$/u);
    if (!m) m = l.replace(/[\\*#]/g, "").match(/^\|\s*([\p{L} ]{2,25})\s*\|\s*(.*?)\s*\|\s*$/u);
    if (!m) m = l.replace(/[\\*#]/g, "").match(/^\s*(Cargo|Nome Completo|Alcunha):\s*(.*)$/u);
    if (m) {
      const k = plain(m[1]), v = fix(m[2].replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")).trim();
      if (v && !PLACEHOLDER.test(v) && !/^[-?. ]+$/.test(v) && !card[k]) card[k] = v;
    }
  }
  const historia = mdToHtml(bio) + (notes.trim() ? `<h2>Notas do Mestre</h2>${mdToHtml(notes)}` : "");
  if (!textOf(historia)) report.semBio.push(s.name);
  // The heritage heading of the long sheets: "#### ➤ Morleaniano/Nobre - Casa Valsatrovão"
  const blood = bio.split("\n").map(l => l.match(/^#{2,6}\s*➤\s*(.+?)\s*$/)?.[1]).find(h => h && !/\?/.test(h)
    && /^(Morl\w+|Ta-Ur|Sage|Oni|Dracun|Folkas|Tit[ãa]|Deva|Marebito|Eranko|Vathal|Talvar)(?![a-z])/.test(h));
  const tipo = [blood ? fix(blood.replace(/\s*\/\s*/g, " / ")) : "", card.raca, card.heranca, card.tipo && !/^(aluno|humanoide)/i.test(card.tipo) ? card.tipo : ""].filter(Boolean).join(" · ");
  const ranque = (card.tipo ?? "").match(/\b(?:rank|ranque)\s*([A-GS])\b/i)?.[1]?.toUpperCase() ?? "";

  people.push({
    name: s.name, pasta: [s.group],
    system: {
      details: {
        alcunha: (card.alcunha ?? "").replace(/^["“]|["”]$/g, ""), genero: card.genero ?? "", idade: card.idade ?? "", altura: card.altura ?? "", peso: card.peso ?? "",
        divindade: card.divindade ?? "", tipo, tamanho: "medio"
      },
      fisicos: { forca: val("forca"), agilidade: val("reacao") || val("agilidade"), precisao: val("precisao"), resiliencia: res },
      magicos: { percepcao: val("percepcao"), sabedoria: sab, disciplina: val("disciplina"), potencia: val("potencia") },
      energia: { value: hp, bonus: hp - (25 + res * 3) },
      mana: { value: 0, bonus: mp === null ? 0 : mp - sab * 2 },
      biografia: { historia, anotacoes: "" }
    },
    npc: {
      papel: ROLE[s.group], ranque,
      nome: card["nome completo"] ?? card.nome ?? "", cargo: card.cargo ?? "", filiacao: card.filiacao ?? "", arma: card.arma ?? "",
      classe: card["classe guerreiro"] ?? "", elemento: card.elemento ?? ""
    },
    items
  });
}

fs.writeFileSync(OUT, `${JSON.stringify(people, null, 1)}\n`);
const by = {};
for (const p of people) for (const i of p.items) { const k = i.ref ? `ref:${i.ref.type}` : i.type; by[k] = (by[k] ?? 0) + 1; }
console.log(`${people.length} fichas →`, path.relative(ROOT, OUT), JSON.stringify(by));
console.log(JSON.stringify({ macros: stats.macros, genericas: stats.genericas, naoLidas: stats.naoLidas, ...report }, null, 1));
void known; void bare;
