/**
 * The players of the TF table and the NPCs of "O Bando" (user's request, 2026-12-10): the Roll20 export
 * Fichas-Jogadores-TF-e-O-Bando.md → src/data/fichas-tf.json (the compendium Personagens, folder "GM - TF", in
 * tools/build.mjs). Run it again only to recreate the JSON:
 *
 *   node tools/fichas-tf.mjs [path/to/Fichas-Jogadores-TF-e-O-Bando.md]
 *
 * "# Group" → "## Sheet" (or "## Subfolder" → "### Sheet") with the parts Atributos, Ficha, Notas do Mestre, Habilidades
 * e macros and Boletim. The macros come already translated ("- **Name**", then "*Field:* value" lines and the rolls in
 * backticks); they are put back into the shape of a Roll20 macro and read by itemOf, as in the Bestiário. The Boletim
 * gives the Maestria grades and the techniques (taken from the compendium by name). A sheet that only says it is the
 * same as another ("idêntica à de Lucien Gauner") is a copy of it under its own name.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PLACEHOLDER, cells, fix, itemOf, known, mdToHtml, num, plain, stats, techSystem, textOf } from "./roll20.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = process.argv[2] ?? path.join(process.env.USERPROFILE ?? "", "Downloads", "Fichas-Jogadores-TF-e-O-Bando.md");
const OUT = path.join(ROOT, "src", "data", "fichas-tf.json");
const read = f => JSON.parse(fs.readFileSync(path.join(ROOT, "src", "data", f), "utf8"));

const TOP = "GM - TF";
const GROUPS = { "Jogadores TF": "jogador", "O Bando": "bando" };
const DISCIPLINES = {
  laminas: "laminas", hastes: "hastes", impacto: "impacto", vetorial: "vetorial", escudos: "escudos", performatica: "performatica",
  energia: "energia", criacao: "criacao", cosmica: "cosmica", proibida: "proibida", busca: "busca", subterfugio: "subterfugio",
  conhecimento: "conhecimento", alquimia: "alquimia", influencia: "influencia", movimentacao: "movimentacao", animais: "animais",
  fe: "fe", invocacoes: "invocacoes", autoridade: "autoridade"
};
const GRADES = ["F", "E", "D", "C", "B", "A", "S"];
const ARCANO_NAMES = new Set(["arcana", "ruina", "cura", "protecao", "sol", "ceu", "terra", "agua", "lua", "estrela", "proibida"]);
const techniques = read("maestrias.json");
const materials = new Map(read("materiais.json").materiais.map(m => [plain(m.name), m]));

/* -------------------------------------------- */
/*  The file → groups, sheets and parts         */
/* -------------------------------------------- */

const text = fs.readFileSync(SOURCE, "utf8").replace(/^﻿/, "").replace(/\r/g, "");
const sheets = [];
let group = null, sub = null, cur = null, part = null, fence = false;
for (const line of text.split("\n")) {
  if (line.startsWith("```")) fence = !fence;
  const m = !fence && line.match(/^(#{1,4}) (.+?)\s*$/);
  const level = m ? m[1].length : 0;
  const title = m ? m[2].trim() : "";
  if (level === 1) { group = GROUPS[title] ? title : null; sub = null; cur = null; continue; }
  if (!group) continue;
  // "## Name" is a sheet; "## Homens de Ghengis Khan" (followed by "### Ibi") is a subfolder of sheets
  if (level === 2) { sub = null; cur = { group, folder: [TOP, group], name: title, parts: {}, lines: [] }; sheets.push(cur); part = null; continue; }
  if (cur && level === 3 && !["Atributos", "Ficha", "Notas do Mestre", "Habilidades e macros", "Boletim"].includes(title)) {
    // A sheet inside the subfolder: the "##" above was the folder, not a sheet
    if (!sub) { sub = cur.name; if (!Object.keys(cur.parts).length) sheets.pop(); }
    cur = { group, folder: [TOP, group, sub], name: title, parts: {}, lines: [] };
    sheets.push(cur); part = null; continue;
  }
  const isPart = cur && ((!sub && level === 3) || (sub && level === 4));
  if (isPart) { part = title; cur.parts[part] = []; continue; }
  if (cur) (part ? cur.parts[part] : cur.lines).push(line);
}

/* -------------------------------------------- */
/*  Macros                                      */
/* -------------------------------------------- */

const ATTRS = ["Força", "Reação", "Agilidade", "Precisão", "Resiliência", "Percepção", "Sabedoria", "Disciplina", "Potência", "Corpo", "Mente", "Defesa"];
const ATTR_TOKEN = new RegExp(`(${ATTRS.join("|")})`, "g");
/** "4d4+Precisão" → "4d4+@{Precisão}" (what the Roll20 reader expects); the questions asked at roll time go away. */
const roll20 = f => f.replace(/\[[^\]]*\?[^\]]*\]/g, "").replace(/\+\s*$/, "").replace(ATTR_TOKEN, "@{$1}").trim();
const DICE_TOKEN = /^[+-]?(\d*d\d+m?|\d+)([+\-*/]([\d.,]+|\d*d\d+m?|@\{[^}]+\}|\([^)]*\)))*$/i;
/** A field value: the formulas in it become inline rolls ("2d6+Potência*2" → "[[2d6+@{Potência}*2]]"). */
const fieldValue = v => {
  const withAttrs = v.replace(ATTR_TOKEN, "@{$1}");
  return withAttrs.split(/(\s+)/).map(tok => (DICE_TOKEN.test(tok) && /d\d|@\{/.test(tok) ? `[[${tok}]]` : tok)).join("").replace(/@\{([^}]+)\}(?![^[]*\]\])/g, "$1");
};
/** "PlumasDeFênix" → "Plumas De Fênix", "Criar-Agua" stays for cleanName. */
const spaced = n => {
  const s = n.replace(/^B[áa]sicp\b/, "Básico").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2");
  return MACRO_ALIASES[plain(s)] ?? s;
};
/** Macros named differently from the compendium's spell. */
const MACRO_ALIASES = { "selvageria": "Selvageria Lupina", "faxina ondinas": "Faxina das Ondinas" };

function macrosOf(lines) {
  const out = [];
  let m = null;
  for (const line of lines) {
    if (/^#{3,6}\s*Testes padr/i.test(line)) break;
    const head = line.match(/^- \*\*(.+?)\*\*\s*$/);
    if (head) { m = { name: head[1], fields: [], rolls: [], text: [] }; out.push(m); continue; }
    if (!m) continue;
    const sub = line.match(/^\s{2,}- (.*)$/);
    if (!sub) continue;
    const body = sub[1].trim();
    const kv = body.match(/^\*([^*]+?):\*\s*(.*)$/);
    if (kv && /^Rolagem$/i.test(kv[1].trim())) { m.rolls.push(...[...kv[2].matchAll(/`([^`]+)`/g)].map(x => roll20(x[1]))); continue; }
    if (kv) { m.fields.push([kv[1].trim(), kv[2].trim()]); continue; }
    m.text.push(body.replace(/^\*(.+)\*$/, "$1"));
  }
  return out.map(x => {
    const fields = x.fields.map(([k, v]) => `{{${k}=${fieldValue(v)}}}`).join(" ");
    const raw = `&{template:default} {{name=@{character_name}}} ${fields}\n${x.text.filter(t => !/^Teste de per[ií]cia m[aá]gica$/i.test(t)).join("\n")}\n${x.rolls.map(r => `/r ${r}`).join("\n")}`;
    return { name: spaced(x.name), raw };
  });
}

/* -------------------------------------------- */
/*  Boletim → grades and techniques             */
/* -------------------------------------------- */

function boletimOf(lines) {
  const grades = {}, picks = [];
  const rows = lines.filter(l => l.startsWith("|") && !/^\|[\s|:-]+\|?$/.test(l)).map(cells);
  for (let r = 0; r + 1 < rows.length; r += 2) {
    rows[r].forEach((h, c) => {
      const key = DISCIPLINES[plain(h.replace(/\*/g, ""))];
      if (!key) return;
      const cell = (rows[r + 1][c] ?? "").split(/<br\s*\/?>/i).map(s => s.replace(/\*/g, "").trim()).filter(Boolean);
      const grade = cell.find(s => GRADES.includes(s));
      if (grade) grades[key] = grade;
      for (const name of cell.filter(s => !GRADES.includes(s))) picks.push({ key, raw: name, name: name.replace(/\s*\(\d+\)\s*$/, "") });
    });
  }
  return { grades, picks };
}

/** A technique of the Boletim → the compendium's technique (or spell) of that name. */
function pickRef(key, name) {
  const p = plain(name);
  const t = techniques.find(x => (x.disciplina === key) && (plain(x.name) === p)) ?? techniques.find(x => plain(x.name) === p)
    ?? techniques.find(x => (x.disciplina === key) && plain(x.name).endsWith(p) && p.length > 6);
  if (t) return { ref: { type: "tecnica", name: t.name } };
  const spell = known.get(p);
  if (spell?.type === "magia") return { ref: spell };
  return null;
}

/* -------------------------------------------- */
/*  The sheet's text: card, destinies, inventory */
/* -------------------------------------------- */

function cardOf(bio) {
  const card = {};
  for (const l of bio.split("\n")) {
    const m = l.replace(/[\\*]/g, "").match(/^\s*- ([\p{L} ]{2,25}):\s*(.*)$/u);
    if (!m) continue;
    const k = plain(m[1]), v = fix(m[2]).replace(/^\(.*\)$/, "").trim();
    if (v && !PLACEHOLDER.test(v) && !/^escolher em/i.test(v) && !card[k]) card[k] = v;
  }
  return card;
}

function destiniesOf(bio) {
  const at = bio.search(/^#{2,6}\s*➤\s*Destinos/m);
  if (at < 0) return [];
  const rest = bio.slice(at).split("\n").slice(1);
  const out = [];
  for (const l of rest) {
    if (/^#{2,6}\s*➤/.test(l) || /^---/.test(l)) break;
    const m = l.match(/^- \*\*(.+?)\*\*\s*(.*)$/);
    if (!m) continue;
    const nome = m[1].replace(/:$/, "").replace(/^\d+\s*-\s*/, "").trim();
    out.push({ nome, descricao: fix(m[2].replace(/^:\s*/, "")) });
  }
  return out.slice(0, 2);
}

/** The rows of the inventory table: objects (a weapon that is also an attack stays only as the attack). */
function inventoryOf(bio, weapons) {
  const at = bio.search(/^#{2,6}\s*➤\s*Invent[áa]rio/m);
  if (at < 0) return [];
  const out = [];
  for (const l of bio.slice(at).split("\n").slice(1)) {
    if (/^#{2,6}\s/.test(l)) break;
    if (!l.startsWith("|") || /^\|[\s|:-]+\|?$/.test(l)) continue;
    const [name, desc, qty] = cells(l).map(c => fix(c.replace(/\*\*/g, "").replace(/<br\s*\/?>/gi, " ")));
    if (!name || /^nome$/i.test(name) || /^itens/i.test(name)) continue;
    if (weapons.some(w => plain(w).includes(plain(name)))) continue;
    const n = num(String(qty ?? "").match(/^\s*(\d+)/)?.[1]);
    const unit = String(qty ?? "").replace(/^\s*\d+\s*/, "").replace(/[()]/g, "").trim();
    const mat = materials.get(plain(name));
    out.push({ type: "objeto", name, ...(mat?.icon ? { img: mat.icon } : {}), system: { quantidade: n ?? 1, valor: mat?.valor ?? "", descricao: [desc || mat?.descricao || "", unit ? `Quantidade: ${qty}.` : ""].filter(Boolean).join("\n") } });
  }
  return out;
}

/* -------------------------------------------- */
/*  Sheets                                      */
/* -------------------------------------------- */

const people = [];
const report = { semMacro: [], copias: [], tecnicasFora: [], semAtributos: [] };
const byName = new Map();

for (const s of sheets) {
  // "A ficha de Kzar no Roll20 é idêntica à de Lucien Gauner": a copy, made after the original is read
  if (/^(Invent[áa]rio Comum|Quest Log)/i.test(s.name)) continue;
  const same = s.lines.join("\n").match(/id[êe]ntica\*{0,2} [àa] de ([^(]+?) \(/);
  if (same) { s.copyOf = same[1].trim(); continue; }
  const attrs = (s.parts.Atributos ?? []).join("\n");
  const bio = (s.parts.Ficha ?? []).join("\n");
  const notes = (s.parts["Notas do Mestre"] ?? []).join("\n");
  const at = {};
  for (const l of attrs.split("\n")) {
    if (!l.startsWith("|") || /^\|[\s|:-]+\|?$/.test(l)) continue;
    const [k, v, max] = cells(l);
    if (plain(k) !== "atributo") at[plain(k)] = [v, max];
  }
  const val = k => num(at[k]?.[0]) ?? 0;
  const res = val("resiliencia"), sab = val("sabedoria");
  const hpCands = [at["max hp"]?.[0], at["max hp"]?.[1], at["energia vital"]?.[1], at["energia vital"]?.[0]].map(num).filter(n => n !== null && n >= 10);
  const hp = hpCands.length ? Math.max(...hpCands) : (25 + res * 3);
  const mp = [at.mana?.[1], at.mana?.[0]].map(num).find(n => n !== null && n > 0) ?? null;
  if (!Object.values(at).some(([v]) => num(v))) report.semAtributos.push(s.name);

  const items = [];
  const used = new Set();
  const put = item => {
    if (!item) return;
    const k = plain(item.ref ? `${item.ref.type} ${item.ref.name}` : item.name);
    if (used.has(k)) { stats.duplicadas++; return; }
    used.add(k);
    items.push(item);
  };
  for (const m of macrosOf(s.parts["Habilidades e macros"] ?? [])) put(itemOf(m.name, m.raw, "", s.name));
  if (!items.length) report.semMacro.push(s.name);

  const { grades, picks } = boletimOf(s.parts.Boletim ?? []);
  // Learned in the Boletim: from the compendium; one the compendium doesn't have goes in by name, under its discipline
  // ("Água (3)" in Criação is the arcano's level, not a technique: it goes to the notes)
  const arcanos = [];
  for (const p of picks) {
    if (ARCANO_NAMES.has(plain(p.name))) { arcanos.push(p.raw); continue; }
    const r = pickRef(p.key, p.name);
    if (r) { put(r); continue; }
    report.tecnicasFora.push(`${s.name}: ${p.name} (${p.key})`);
    put({ type: "tecnica", name: p.name, system: { ...techSystem(p.name, "", "Técnica do boletim do Roll20 (o compêndio não tem o texto dela)."), disciplina: p.key, ranque: grades[p.key] ?? "" } });
  }
  const weapons = items.filter(i => i.type === "arma").map(i => i.name);
  for (const o of inventoryOf(bio, weapons)) put(o);

  const card = cardOf(bio);
  const blood = bio.split("\n").map(l => l.match(/^#{4,6}\s*\*\s*(Morl\w+|Sage|Oni|Dracun[\w ]*|Folkas|Tit[ãa]|Deva|Marebito|Eranko|Vathal|Talvar|Ta-Ur)\s*$/)?.[1]).find(Boolean);
  const tipo = [card.raca, card["tipo de heranca"], !card.raca && blood].filter(Boolean).map(t => fix(t)).join(" · ");
  const fates = destiniesOf(bio);
  const historia = mdToHtml(bio) + (arcanos.length ? `<h3>Arcanos (boletim)</h3><p>${arcanos.map(a => a.replace(/&/g, "&amp;").replace(/</g, "&lt;")).join(", ")}</p>` : "")
    + (notes.trim() ? `<h2>Notas do Mestre</h2>${mdToHtml(notes)}` : "");
  const player = GROUPS[s.group] === "jogador";
  const fisicos = { forca: val("forca"), agilidade: val("reacao") || val("agilidade"), precisao: val("precisao"), resiliencia: res };
  const magicos = { percepcao: val("percepcao"), sabedoria: sab, disciplina: val("disciplina"), potencia: val("potencia") };
  const total = Object.values(fisicos).reduce((a, b) => a + b, 0) + Object.values(magicos).reduce((a, b) => a + b, 0);
  const person = {
    name: s.name, pasta: s.folder, jogador: player, controle: (s.lines.join("\n").match(/Controlado por:\*\*\s*(.+)/)?.[1] ?? "").trim(),
    system: {
      details: {
        alcunha: (card.alcunha ?? "").replace(/^["“]|["”]$/g, ""), genero: card.genero ?? "", idade: card.idade ?? "", altura: card.altura ?? "",
        peso: card.peso ?? "", divindade: card.divindade ?? "", legado: card.legado ?? "", tipo, tamanho: "medio"
      },
      fisicos, magicos,
      energia: { value: hp, bonus: hp - (25 + res * 3) },
      mana: { value: 0, bonus: mp === null ? 0 : mp - sab * 2 },
      zodia: num(at.zodia?.[0]) ?? 0,
      ...(Object.keys(grades).length ? { maestria: Object.fromEntries(Object.keys(DISCIPLINES).map(k => [k, grades[k] ?? "F"])) } : {}),
      // A player's sheet comes from the middle of the campaign: the points past creation count as fruits already eaten
      ...(player ? { pontosExtra: { fisicos: 0, mentais: 0, livres: Math.max(0, total - 21) } } : {}),
      ...(fates.length ? { destinos: { a: fates[0] ?? { nome: "", descricao: "" }, b: fates[1] ?? { nome: "", descricao: "" } } } : {}),
      biografia: { historia, anotacoes: "" }
    },
    npc: player ? null : { papel: s.folder.at(-1), ranque: "", nome: card.nome ?? "", cargo: "", filiacao: card.filiacao ?? "", arma: card.afinidade ?? "", classe: "", elemento: "" },
    items
  };
  if (!textOf(historia)) delete person.system.biografia;
  people.push(person);
  byName.set(s.name, person);
}
for (const s of sheets.filter(x => x.copyOf)) {
  const from = byName.get(s.copyOf);
  if (!from) { console.warn(`! ${s.name}: ${s.copyOf} não encontrado`); continue; }
  const copy = structuredClone(from);
  copy.name = s.name;
  copy.pasta = s.folder;
  people.splice(people.indexOf(from) + 1, 0, copy);
  report.copias.push(`${s.name} = ${s.copyOf}`);
}

// The group's shared inventory, as a sheet with the items (the GM hands them out by trading)
const shared = text.match(/## Invent[áa]rio Comum Provis[óo]rio\n([\s\S]*?)\n## /)?.[1] ?? "";
const sharedItems = [];
for (const l of shared.split("\n")) {
  if (!l.startsWith("|") || /^\|[\s|:-]+\|?$/.test(l)) continue;
  const c = cells(l).map(x => fix(x.replace(/\*\*/g, "").replace(/<br\s*\/?>/gi, "\n")));
  if (/^itens/i.test(c[0]) || !c[0]) continue;
  const four = c.length >= 4;
  const qty = num(four ? c[3] : c[2]) ?? 1;
  const mat = materials.get(plain(c[0]));
  sharedItems.push({ type: "objeto", name: c[0], ...(mat?.icon ? { img: mat.icon } : {}), system: { quantidade: qty, valor: mat?.valor ?? "", descricao: [c[1] || mat?.descricao || "", four ? c[2] : ""].filter(Boolean).join("\n") } });
}
if (sharedItems.length) {
  people.unshift({
    name: "Inventário Comum (TF)", pasta: [TOP, "Jogadores TF"], jogador: false, controle: "",
    system: { details: { alcunha: "", genero: "", idade: "", altura: "", peso: "", divindade: "", legado: "", tipo: "", tamanho: "medio" },
      fisicos: { forca: 0, agilidade: 0, precisao: 0, resiliencia: 0 }, magicos: { percepcao: 0, sabedoria: 0, disciplina: 0, potencia: 0 },
      energia: { value: 25, bonus: 0 }, mana: { value: 0, bonus: 0 },
      biografia: { historia: "<p>O que o grupo carrega em comum (Roll20: Inventário Comum Provisório). Arraste ou troque os itens para as fichas.</p>", anotacoes: "" } },
    npc: { papel: "Inventário", ranque: "", nome: "", cargo: "", filiacao: "", arma: "", classe: "", elemento: "" },
    items: sharedItems, inventario: true
  });
}

fs.writeFileSync(OUT, `${JSON.stringify(people, null, 1)}\n`);
const by = {};
for (const p of people) for (const i of p.items) { const k = i.ref ? `ref:${i.ref.type}` : i.type; by[k] = (by[k] ?? 0) + 1; }
console.log(`${people.length} fichas →`, path.relative(ROOT, OUT), JSON.stringify(by));
console.log(JSON.stringify({ macros: stats.macros, genericas: stats.genericas, naoLidas: stats.naoLidas, ...report }, null, 1));
