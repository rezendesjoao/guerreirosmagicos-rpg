/**
 * The weapons and relics: the Roll20 handouts transcribed in armas_reliquias.md (Downloads) → src/data/armas.json, the
 * text of the compendium Armas and of the rules journal "Armas" (tools/build.mjs). Run it again only to recreate the
 * JSON from the handouts:
 *
 *   node tools/armas.mjs [path/to/armas_reliquias.md]
 *
 * Every weapon gets the discipline of the Maestria it belongs to (the section of the handout) and the rank of the
 * "por Ranque" table of that discipline: the rank of Maestria the weapon asks for. A weapon in the tables of two
 * disciplines (the hybrids) keeps the other ones in `tambem`. The scores of the Performática table, the songs and
 * dances, and the properties come out too.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = process.argv[2] ?? "C:/Users/Administrador/Downloads/armas_reliquias.md";
const OUT = path.join(ROOT, "src", "data", "armas.json");

const plain = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const lines = fs.readFileSync(SOURCE, "utf8").replace(/\r/g, "").split("\n");

/** Section of the handout → discipline of the Maestria. */
const SECTION_DISC = { "laminas": "laminas", "hastes": "hastes", "impacto": "impacto", "vetorial": "vetorial", "escudos": "escudos", "performatica": "performatica" };
const DISC_TIPO = { laminas: "Lâmina", hastes: "Haste", impacto: "Impacto", vetorial: "Vetorial", escudos: "Escudo", performatica: "Performática" };

/** Spelling of the handouts, corrected (the text of the game). */
const NAME_FIX = { "leque laminado": "Leque Laminado", "leque laminado ": "Leque Laminado", "leque": "Leque Laminado" };
const TEXT_FIX = [
  [/Multiúso/g, "Multiuso"], [/Lâminado/g, "Laminado"], [/\s+e\s*$/, ""], [/resalvas/g, "ressalvas"], [/Usa-la/g, "Usá-la"],
  [/sobre o efeito Montado/g, "sob o efeito Montado"], [/O usuário recebe diminui 1d de/g, "Diminui em 1d os"],
  [/esta corroída/g, "está corroída"], [/que este voltem/g, "que estes voltem"], [/aprende ruma/g, "aprender uma"],
  [/aos foco de/g, "aos focos de"], [/contra o seu ataque\.com esta arma\./g, "contra o seu ataque com esta arma."],
  [/A Manobras de Mana/g, "A Manobra de Mana"], [/favorecia/g, "favorece"], [/Sútil/g, "Sutil"], [/acúmulo de/g, "acúmulos de"],
  [/recebem 1 acúmulos de/g, "recebem 1 acúmulo de"], [/um ataque básico rápido/g, "um ataque básico rápido"]
];
const fix = s => TEXT_FIX.reduce((t, [a, b]) => t.replace(a, b), String(s ?? "").replace(/\s+/g, " ").trim());

/** "1d4+Força/2" → "1d4 + Força/2"; "1d4+Força e 1d4+Percepção" → one formula; "Não se aplica" → "". */
function formula(s) {
  s = String(s ?? "").trim();
  if (!s || /^n[aã]o se aplica/i.test(s)) return "";
  s = s.replace(/\s+e\s+(?=\d)/g, " + ");
  // Alternatives (Kusarigama, Soqueira, Cestus, Tekkõ): kept as " / " between whole formulas
  s = s.replace(/\(\s*([A-Za-zÀ-ú]+\s*\/\s*\d+)\s*\)/g, "$1");
  const parts = s.split(/\s*\/\s*(?=\d+d\d)/i).map(p => p.replace(/\s*\+\s*/g, " + ").replace(/\(\s*/g, "(").replace(/\s*\)/g, ")").replace(/\s+/g, " ").trim());
  return parts.join(" / ");
}
const critOf = s => {
  if (/tirar\s*12/i.test(s)) return 1;
  return Number(String(s).match(/(\d+)\s*d/i)?.[1] ?? 3);
};
const CATEGORIES = { leve: "leve", media: "media", pesada: "pesada" };
const tipoOf = (raw, disc) => {
  if (!raw) return DISC_TIPO[disc];
  return raw.split("/").map(t => {
    const p = plain(t);
    if (/contundente|impacto/.test(p)) return "Impacto";
    if (/haste/.test(p)) return "Haste";
    if (/lamina/.test(p)) return "Lâmina";
    if (/vetorial/.test(p)) return "Vetorial";
    if (/escudo/.test(p)) return "Escudo";
    if (/perform/.test(p)) return "Performática";
    return t.trim();
  }).filter((t, i, a) => a.indexOf(t) === i).join(" / ");
};

// ------------------------------------------------------------------------------------------------ Walk the handout
const blocks = [];
let section = "";
let current = null;
for (const line of lines) {
  const h2 = line.match(/^## (.+)/);
  if (h2) {
    section = h2[1].trim();
    current = null;
    continue;
  }
  const h3 = line.match(/^### (.+)/);
  if (h3) {
    current = { section, name: h3[1].trim(), lines: [] };
    blocks.push(current);
    continue;
  }
  if (current) current.lines.push(line);
}

const sectionParts = s => s.split("/").map(p => plain(p));
const discOfSection = s => SECTION_DISC[sectionParts(s)[1]?.replace(/\s+/g, "")] ?? null;

// The weapons: the blocks under "Armas / <discipline> / Linha …"
const weapons = [];
for (const b of blocks.filter(b => /linha/i.test(b.section))) {
  const disc = discOfSection(b.section);
  const field = {};
  const notes = [];
  const mats = [];
  for (const raw of b.lines) {
    const line = raw.trim();
    if (!line) continue;
    const kv = line.match(/^([A-Za-zÀ-ú ]+?):\s*(.*)$/);
    if (kv && ["tipo", "dano", "acerto", "critico", "alcance", "categoria", "ranque", "propriedades", "evolucao"].includes(plain(kv[1]))) {
      field[plain(kv[1])] = kv[2].trim();
      continue;
    }
    if (/^\|/.test(line)) {
      const cells = line.split("|").slice(1, -1).map(c => c.trim());
      if (cells.every(c => /^\d+$/.test(c))) mats.push(...cells.map(Number));
      continue;
    }
    notes.push(fix(line.replace(/^-/, "").trim()));
  }
  const name = NAME_FIX[plain(b.name)] ?? b.name;
  const [aurefer = 0, virideum = 0, copravel = 0, mitralis = 0] = mats;
  const evo = fix(field.evolucao ?? "").replace(/^nenhuma$/i, "").replace(/\s+e\s+/g, " ou ").replace(/^Gládio ou Leque ou Baselarda$/, "Gládio, Leque Laminado ou Baselarda");
  weapons.push({
    name, disciplina: disc, tipo: tipoOf(field.tipo, disc), dano: formula(field.dano), acerto: formula(field.acerto),
    critico: critOf(field.critico ?? ""), criticoTexto: fix(field.critico ?? ""), alcance: (field.alcance ?? "").trim(),
    categoria: CATEGORIES[plain(field.categoria ?? "")] ?? "", ranqueFicha: (field.ranque ?? "").trim(), ranque: "",
    propriedades: fix(field.propriedades ?? "").replace(/,?\s+e$/, ""), evolucao: evo,
    materiais: { aurefer, virideum, copravel, mitralis }, notas: notes.filter(n => !/^UMA ARMA EXCLUSIVA/i.test(n)),
    exclusiva: /EXCLUSIVA PARA EXECUTORES WUGENJI/i.test(b.lines.join(" ")) ? "Executores Wugenji" : "", tambem: []
  });
}
const byName = new Map(weapons.map(w => [plain(w.name), w]));

/** Split a table cell of names ("Machado Duplo Machadinha") into the known names, longest first. */
function splitNames(cell, known) {
  const words = cell.replace(/\*/g, "").split(/\s+/).filter(Boolean);
  const out = [];
  let i = 0;
  while (i < words.length) {
    let found = null;
    for (let j = words.length; j > i; j--) {
      const cand = plain(words.slice(i, j).join(" "));
      const hit = known(cand);
      if (hit) {
        found = { name: hit, next: j };
        break;
      }
    }
    if (found) {
      out.push(found.name);
      i = found.next;
    } else {
      // An unknown run of words: one capitalized name ("Vajra-mushti") up to the next known start
      let j = i + 1;
      while ((j < words.length) && !known(plain(words[j])) && !/^[A-ZÀ-Ú]/.test(words[j])) j++;
      out.push({ unknown: words.slice(i, j).join(" ") });
      i = j;
    }
  }
  return out;
}

// The "por Ranque" tables: the rank of Maestria of each weapon, per discipline
const unknownByDisc = {};
const rankTables = {};
for (const b of blocks.filter(b => /por ranque/i.test(b.name) && !/linha/i.test(b.section))) {
  const disc = discOfSection(b.section);
  rankTables[disc] = {};
  for (const row of b.lines.filter(l => /^\|\s*[FEDCBAS]\s*\|/.test(l))) {
    const cells = row.split("|").slice(1, -1).map(c => c.trim());
    const rank = cells.shift();
    const names = [];
    for (const cell of cells.filter(Boolean)) {
      for (const n of splitNames(cell, cand => {
        const fixed = NAME_FIX[cand] ? plain(NAME_FIX[cand]) : cand;
        return byName.get(fixed)?.name ?? null;
      })) {
        if (typeof n === "string") names.push(n);
        else (unknownByDisc[disc] ??= []).push({ name: n.unknown, ranque: rank });
      }
    }
    rankTables[disc][rank] = names;
    for (const n of names) {
      const w = byName.get(plain(n));
      if (w.disciplina === disc) w.ranque ||= rank;
      else if (!w.tambem.some(t => t.disciplina === disc)) w.tambem.push({ disciplina: disc, ranque: rank });
    }
  }
}

// Performática: the instruments in its table, the scores (partituras) by rank and kind
const perfBlock = blocks.find(b => /^armas\s*\/\s*performatica$/.test(plain(b.section)) && /^performatica$/i.test(plain(b.name)));
const songBlocks = blocks.filter(b => /performatica\s*\/\s*(dancas|musicais)/.test(plain(b.section)));
const songByName = new Map(songBlocks.map(b => [plain(b.name), b.name]));
const scores = [];
rankTables.performatica = {};
if (perfBlock) {
  const KINDS = ["musica", "danca", "prestidigitacao"];
  for (const row of perfBlock.lines.filter(l => /^\|\s*[FEDCBAS]\s*\|/.test(l))) {
    const cells = row.split("|").slice(1, -1).map(c => c.trim());
    const rank = cells.shift();
    rankTables.performatica[rank] = [];
    cells.forEach((cell, k) => {
      if (!cell) return;
      const isScore = /\*Partituras/.test(cell);
      for (const n of splitNames(cell.replace(/\*Partituras/, "").replace(/\[\]/, ""), cand => byName.get(NAME_FIX[cand] ? plain(NAME_FIX[cand]) : cand)?.name ?? songByName.get(cand) ?? null)) {
        if (typeof n !== "string") continue;
        if (isScore && songByName.has(plain(n))) scores.push({ name: n, ranque: rank, tipo: KINDS[k] });
        else if (byName.has(plain(n))) {
          const w = byName.get(plain(n));
          rankTables.performatica[rank].push(w.name);
          if (w.disciplina === "performatica") w.ranque ||= rank;
          else if (!w.tambem.some(t => t.disciplina === "performatica")) w.tambem.push({ disciplina: "performatica", ranque: rank });
        }
      }
    });
  }
}
// Weapons found in no table keep the rank of their card
for (const w of weapons) if (!w.ranque) w.ranque = w.ranqueFicha || "F";

// The songs and dances: who receives what
const EFFECT_IDS = {
  bravura: "bravura", fortificar: "fortificar", celeridade: "celeridade", acuracia: "acuracia", esmero: "esmero", regeneracao: "regeneracao",
  retaliar: "retaliar", trevo: "trevo", guarda: "guarda", furor: "furor", queimadura: "queimadura", tolice: "tolice", desorientar: "desorientar",
  ofuscado: "ofuscado", fragil: "fragil", covardia: "covardia", azarado: "azarado", selo: "selo", geladura: "geladura", quebra: "quebrado",
  genialidade: "genialidade", deslumbramento: "deslumbre"
};
const songs = songBlocks.map(b => {
  const text = b.lines.map(l => l.trim()).filter(Boolean);
  const subtitulo = text[0] ?? "";
  const efeitoLine = text.find(l => /^Efeito:/i.test(l)) ?? "";
  const efeito = fix(efeitoLine.replace(/^Efeito:\s*/i, ""));
  const alvo = /^Aliados/i.test(efeito) ? "aliados" : (/^Inimigos/i.test(efeito) ? "inimigos" : "alvo");
  const raio = Number(efeito.match(/alcance de (\d+)/i)?.[1] ?? 2);
  const efeitos = [];
  for (const m of efeito.matchAll(/(\d+)\s*(?:x\s*|acúmulos? de\s+)([A-Za-zÀ-ú]+)/gi)) {
    const id = EFFECT_IDS[plain(m[2])];
    if (id) efeitos.push({ id, n: Number(m[1]) });
  }
  const dano = efeito.match(/Causa\s+([0-9d+\sA-Za-zÀ-ú]+?)\s+ao/i)?.[1];
  const score = scores.find(s => plain(s.name) === plain(b.name));
  return {
    name: b.name, tipo: /dancas/.test(plain(b.section)) ? "danca" : "musica", subtitulo, efeito, alvo, raio, efeitos,
    dano: dano ? formula(dano) : "", alcance: (text.find(l => /^Alcance:/i.test(l)) ?? "").replace(/^Alcance:\s*/i, ""),
    descricao: text.filter(l => !/^(Efeito|Alcance):/i.test(l) && l !== subtitulo).join(" "),
    partitura: score ? score.ranque : ""
  };
});

// The properties
const props = blocks.filter(b => /propriedades das armas/i.test(b.section)).map(b => {
  const text = b.lines.map(l => l.trim()).filter(Boolean);
  const notes = text.filter(l => l.startsWith(">")).map(l => fix(l.replace(/^>\s*/, "").replace(/^Notas do GM:\s*/i, "")));
  return { name: fix(b.name), texto: text.filter(l => !l.startsWith(">")).map(fix), notas: notes };
});

// The loose rules: hybrids and the notes of the Performática
const hybrid = blocks.find(b => /armas h[ií]bridas/i.test(b.name));
const perfNotes = perfBlock ? perfBlock.lines.map(l => l.trim()).filter(l => l && !l.startsWith("|")).map(l => fix(l.replace(/^-\s*/, ""))) : [];

// What the cards and the tables disagree on (the table wins: it is the rank of Maestria)
const mismatches = weapons.filter(w => w.ranqueFicha && (w.ranqueFicha !== w.ranque)).map(w => `${w.name}: ficha ${w.ranqueFicha}, tabela ${w.ranque}`);

const out = {
  armas: weapons.map(({ ranqueFicha, ...w }) => ({ ...w, ranqueFicha })),
  tabelas: rankTables,
  semFicha: unknownByDisc,
  canções: songs,
  propriedades: props,
  hibridas: hybrid ? hybrid.lines.map(l => l.trim()).filter(Boolean).filter(l => !/^Armas Híbridas$/i.test(l)).map(fix) : [],
  performatica: perfNotes,
  divergencias: mismatches
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(`${weapons.length} armas, ${songs.length} canções (${scores.length} partituras), ${props.length} propriedades`);
console.log("sem ficha:", JSON.stringify(unknownByDisc));
console.log("divergências:", mismatches.join("; "));
const noRank = weapons.filter(w => !w.ranqueFicha).map(w => `${w.name}=${w.ranque}`);
console.log("sem ranque na ficha:", noRank.join(", "));
