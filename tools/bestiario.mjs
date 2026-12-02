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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = process.argv[2] ?? path.resolve(ROOT, "..", "bestiario-reborn.txt");
const OUT = path.join(ROOT, "src", "data", "bestiario.json");
const read = f => JSON.parse(fs.readFileSync(path.join(ROOT, "src", "data", f), "utf8"));

const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const escape = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const stats = { macros: 0, genericas: 0, vazias: 0, duplicadas: 0, naoLidas: [], pvConflito: [], semTabela: [], ignoradas: [], repetidas: [] };

/* -------------------------------------------- */
/*  Names the compendiums already know          */
/* -------------------------------------------- */

const known = new Map();
for (const m of read("maestrias.json")) if (["Riposte", "Recuperar Postura", "Cura Clerical"].includes(m.name)) known.set(plain(m.name), { type: "tecnica", name: m.name });
for (const m of read("manobras.json")) known.set(plain(m.name), { type: "manobra", name: m.name });
for (const m of read("magias.json")) known.set(plain(m.name), { type: "magia", name: m.name });
const ALIASES = {
  "barreira": "Barreira Mágica", "ar stagnado": "Ar Estagnado", "primeiro socorros": "Primeiros Socorros", "sara feridas": "Sarar Feridas",
  "fio herenge": "Fio Herege", "beijo ardente do mau": "Beijo Ardente do Mal", "cancao das mare": "Canção da Maré", "sibillo ignobil": "Sibilo Ignóbil", "socorro clerical": "Cura Clerical"
};
for (const [k, v] of Object.entries(ALIASES)) if (known.has(plain(v))) known.set(k, known.get(plain(v)));
// Techniques of Maestria that a creature's own skill must not be mistaken for: their keys get a namespace of their own
const techNames = new Set(read("maestrias.json").map(t => plain(t.name)));

/* -------------------------------------------- */
/*  Text                                        */
/* -------------------------------------------- */

const FIXES = [
  [/\bsue corpo\b/g, "seu corpo"], [/\baonde doi\b/g, "onde dói"], [/Estocada Cumprida/g, "Estocada Comprida"], [/estivere adjacentes/g, "estiver adjacente"],
  [/conjuura/g, "conjura"], [/caos esteja/g, "caso esteja"], [/Primeiro Socorros/g, "Primeiros Socorros"], [/Expessa/g, "Espessa"],
  [/Insessante/g, "Incessante"], [/Venenosoa/g, "Venenosa"], [/Gelationoso/g, "Gelatinoso"], [/acertarme/g, "acertarem"],
  [/Estalgmite/g, "Estalagmite"], [/estalgmite/g, "estalagmite"], [/Morleaniano/g, "Morleniano"], [/Bússula/g, "Bússola"],
  [/Ludovilica/g, "Lodovílica"], [/Slicraio/g, "Sílicraio"], [/ {2,}/g, " "]
];
const fix = s => FIXES.reduce((t, [a, b]) => t.replace(a, b), String(s ?? "")).trim();
const bare = s => fix(String(s ?? "").replace(/\\/g, "").replace(/([\p{L}\d)])\*(\d)/gu, "$1×$2").replace(/\*+/g, "").replace(/&#124;/g, "|").replace(/&#44;/g, ",").replace(/&#125;/g, "}").replace(/ {2,}/g, " "));
/** Bold kept, the rest of the markdown dropped, in HTML. */
const html = s => escape(fix(String(s ?? "").replace(/\\/g, "").replace(/^#+\s*/gm, ""))).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>").replace(/\*/g, "").replace(/\[([^[\]]+)\]/g, "$1");
const paras = s => s.split(/\n+/).map(l => html(l)).filter(l => l && !/^["“”'’\s]*$/.test(l.replace(/<[^>]+>/g, ""))).map(l => `<p>${l}</p>`).join("");
const num = s => {
  const t = String(s ?? "").replace(/\s/g, "");
  if (!/^[+-]?\d+([+-]\d+)*$/.test(t)) return null;
  return t.match(/[+-]?\d+/g).reduce((a, b) => a + Number(b), 0);
};
const image = url => {
  if (!url) return "";
  const u = url.replace("https://s3.amazonaws.com/files.d20.io/", "https://files.d20.io/");
  if (/495391534|494177719/.test(u)) return ""; // gone from Roll20 (404)
  return /\.(png|jpe?g|webp|gif)$/i.test(u) ? u : "";
};

/* -------------------------------------------- */
/*  Effects named in a text                     */
/* -------------------------------------------- */

const effects = read("efeitos.json").efeitos;
const FX = new Map();
for (const e of effects) { FX.set(plain(e.name), e); FX.set(e.id, e); }
const fxAlias = { sono: "sonolento", quebra: "quebrado", deslumbramento: "deslumbre", desorientado: "desorientar", frost: "geladura", sneeze: "espirro", perfuracao: "penetracao", enraizados: "enraizado", tolicie: "tolice", invisibilidade: "invisivel" };
for (const [k, v] of Object.entries(fxAlias)) if (FX.has(v)) FX.set(k, FX.get(v));
const FXRE = [...FX.keys()].sort((a, b) => b.length - a.length).map(n => n.replace(/ /g, "\\s+")).join("|");
const PASSIVE_FX = new Set(["voador", "montado", "flanqueado", "desavisado", "submergido", "subterraneo"]);

/** The effect lines of a macro: [{ id, n, resist, dc, self }]. */
function effectLines(fields) {
  const out = new Map();
  const whole = fields.map(([k, v]) => `${k} = ${v}`).join(" ; ").replace(/[[\]]/g, " ");
  const text = ` ${whole.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\*/g, "").replace(/(\p{L})-(?=\p{L})/gu, "$1 ").replace(/\s+/g, " ")} `;
  const test = text.match(/\b(?:testes? de|teste|falh\w* (?:em|no|num) (?:um )?(?:teste de )?)\s*(corpo|mente)\b/)?.[1] ?? text.match(/\b(corpo|mente)\s*(?:<|=)?\s*\d{1,2}\b/)?.[1] ?? "";
  const dc = text.match(/\b(?:corpo|mente)\s*(?:<|=)?\s*(\d{2})\b/)?.[1] ?? "";
  const add = (name, n, at, len) => {
    const e = FX.get(name.replace(/\s+/g, " ").trim());
    if (!e || out.has(e.id)) return;
    if (PASSIVE_FX.has(e.id) && !n) return;
    const before = text.slice(Math.max(0, at - 45), at), after = text.slice(at + len, at + len + 25);
    if (/imun|remov|retir|limp|cura |purific|por acumulo|contra|alvos? com|sob |estiver|caso tenha|sofrendo|resist\w+ a|perde/.test(before.slice(-25))) return;
    const self = (/\b(recebe|ganha|adquire|sobre si|em si|para si|si mesmo)\b[^;.]*$/.test(before) && !/\balvos?\b[^;.]*$/.test(before) && !/aliad/.test(before)) || /^\s*(sobre si|em si|para si|a si)\b/.test(after);
    const bad = e.kind === "neg";
    out.set(e.id, { id: e.id, n: Math.max(1, Math.min(10, n || 3)), resist: (bad && !self) ? test : "", dc: (bad && !self && test) ? dc : "", self: !!self });
  };
  const patterns = [
    [new RegExp(`\\b(\\d{1,2})\\s*x\\s*(${FXRE})\\b`, "g"), 1, 2], [new RegExp(`\\bx\\s?(\\d{1,2})\\s*(${FXRE})\\b`, "g"), 1, 2],
    [new RegExp(`\\b(\\d{1,2})\\s*(?:acumulos?)?\\s*(?:de|da|do)\\s*(${FXRE})\\b`, "g"), 1, 2],
    [new RegExp(`(?:^|; )\\|?\\s?(${FXRE})\\s*x\\s*(\\d{1,2}) =`, "g"), 2, 1], [new RegExp(`\\b(?:um|uma) acumulo de (${FXRE})\\b`, "g"), null, 1]
  ];
  for (const [re, ni, fi] of patterns) for (const m of text.matchAll(re)) add(m[fi], ni ? Number(m[ni]) : 1, m.index, m[0].length);
  for (const m of text.matchAll(new RegExp(`(?:^|; )\\|?\\s?(${FXRE}) = (?:teste de )?(?:corpo|mente)`, "g"))) add(m[1], 3, m.index, m[0].length);
  for (const m of text.matchAll(new RegExp(`(?:^|; )\\S[^;]*= (${FXRE}) (\\d{1,2})\\b`, "g"))) add(m[1], Number(m[2]), m.index, m[0].length);
  for (const m of text.matchAll(new RegExp(`\\b(?:aplica|inflige|infligindo|concede|causa)\\s+(?:o efeito\\s+)?(${FXRE})\\b`, "g"))) add(m[1], 3, m.index, m[0].length);
  return [...out.values()];
}

/* -------------------------------------------- */
/*  Macros                                      */
/* -------------------------------------------- */

const ATTR_WORDS = { forca: "Força", reacao: "Agilidade", precisao: "Precisão", resiliencia: "Resiliência", percepcao: "Percepção", sabedoria: "Sabedoria", disciplina: "Disciplina", potencia: "Potência", corpo: "Corpo", mente: "Mente", defesa: "Defesa" };
const ATTR_RE = /Força|Agilidade|Precisão|Resiliência|Percepção|Sabedoria|Disciplina|Potência|Corpo|Mente|Defesa/g;

/** A Roll20 formula in the system's words. */
function formula(f) {
  let t = String(f).replace(/\}\s*\?\{[^}]*\}/g, "}").replace(/\?\{[^}]*\}/g, "0").replace(/&#\d+;|&/g, "").replace(/(\d)\s*[<>]\s*\d+/g, "$1").replace(/&#\d+;/g, "").replace(/@\(\{/g, "(@{").replace(/(\d*d\d+)m/gi, "$1");
  t = t.replace(/@\{([^}\]]+)\]*\}/g, (m, a) => ATTR_WORDS[plain(a)] ?? "0");
  t = t.replace(/=.*$/, "").replace(/[[\]]/g, "").replace(/\s+/g, " ").trim();
  t = t.replace(/^\/(r|roll)\s*/i, "").replace(/(^|[+\-*( ])d(\d+)/g, "$11d$2").replace(/\*\s*0[.,]5/g, "/2").replace(/\b1d0\s*\+?\s*/g, "");
  t = t.replace(/\(\s*(\p{L}+)\s*\)/gu, "$1").replace(/\(\s*(\p{L}+)\s*\/\s*(\d)\s*\)/gu, "$1/$2").replace(/\s*([+\-*/])\s*/g, (m, o) => (/[+-]/.test(o) ? ` ${o} ` : o));
  t = t.replace(/ \+ 0(?![\d.d])/g, "").replace(/^0 \+ /, "").trim();
  t = t.replace(/\b(Destrutivo|Arcano|dano|PEVs?|pontos?)\b/gi, "").replace(/\s+/g, " ").trim();
  return t.replace(/^[+ ]+/, "").replace(/[+\-*/ }]+$/, "");
}
const good = f => !!f && /d\d|\p{L}{4,}/u.test(f) && !/[\p{L}]{2,}/u.test(f.replace(ATTR_RE, "").replace(/\d*d\d+/g, "").replace(/floor/g, "")) && !/[{}@?|#]/.test(f)
  && ((f.match(/\(/g) ?? []).length === (f.match(/\)/g) ?? []).length);

/** The fields of &{template:default}, the plain text and the rolls of a macro. */
function parseMacro(raw) {
  const body = raw.replace(/&amp;/g, "&");
  const fields = [];
  // Fields end at "}}"; a missing brace ends them at the next field, at a roll line or at the end
  const re = /\{\{([\s\S]*?)(?:\}\}(?!\})|\}\}(?=\})|\}(?=&?\{\{)|(?=\n\/r)|$)/g;
  const rest = body.replace(re, (m, inner) => {
    const text = inner.replace(/^\s+/, "");
    const eq = text.indexOf("=");
    const open = (text.match(/\{/g) ?? []).length - (text.match(/\}/g) ?? []).length;
    const value = (eq < 0 ? text : text.slice(eq + 1)).trim() + (open > 0 ? "}".repeat(open) : "");
    fields.push([bare(eq < 0 ? "" : text.slice(0, eq)), value]);
    return "";
  });
  const rolls = [...rest.matchAll(/^\s*\/(?:r|roll)\s+(.+)$/gm)].map(m => formula(m[1]));
  const text = rest.replace(/&\{[^}]*\}/g, "").replace(/^\s*\/(?:r|roll|w|em|desc).*$/gm, "").replace(/\*\*Perícia mágica\*\*/g, "").replace(/[&{}]/g, "").replace(/^\s*\.\s*$/gm, "").trim();
  return { fields, rolls, text };
}

const GENERIC = /^(atributos?|defesa|resist.*|iniciativa|inciativa|resitencia.*|teste de resist.*|testes?|template magia|contabilizador.*|mente ou corpo|imunidade|efeitos imunes)$/;
function cleanName(raw) {
  let n = raw.replace(/\\/g, "").replace(/\*/g, "").replace(/^[^\p{L}\d]+/u, "").replace(/^\d+[- ]*(?=\p{L})/u, "");
  n = n.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  let kind = "";
  const m = n.match(/^(mpass|passdano|pass|manut|atv|rea[çc][ãa]o|mag|entrada|kill|morte|td|te|lowpv)\.? (.+)$/i);
  if (m) {
    n = m[2];
    kind = /^(mpass|pass|manut|entrada|kill|morte|lowpv)/i.test(m[1]) ? "passiva" : (/^rea/i.test(m[1]) ? "reacao" : (/^atv/i.test(m[1]) ? "tecnica" : ""));
  }
  n = n.replace(/\b1 Mana$/i, "").trim().replace(/\bPass(iva)?$/i, () => { kind = "passiva"; return ""; }).trim().replace(/ LowPV /i, " ");
  if (/^b[áa]sico\b/i.test(n)) n = `Ataque ${n}`;
  if (/^ataque[ -]?b[áa]sico$/i.test(n)) n = "Ataque Básico";
  return { name: fix(n.replace(/Olho de Águi$/, "Olho de Águia")) || "Habilidade", kind };
}

const fieldOf = (fields, re) => fields.find(([k]) => re.test(plain(k)))?.[1] ?? "";
const inline = s => [...String(s).matchAll(/\[\[([\s\S]*?)\]\]/g)].map(m => formula(m[1])).filter(good);
const element = text => (/fogo|chama|flamej|labareda|incendi|queim|brasa/i.test(text) ? "calor" : /gelo|gelad|g[ée]lid|fr[ií]gid|neve|blizzard|congel/i.test(text) ? "frio" : /el[ée]tric|\braio\b(?! de luz)|rel[âa]mpago|choque|trov/i.test(text) ? "eletrico" : "");

function describe(fields, text, extra = []) {
  const skip = /^(name|custo|alcance|acao|conjuracao|dificuldade|cantico|nivel)$/;
  const lines = fields.filter(([k, v]) => (plain(v) !== "descricao") && !/corpo gelatinoso\.$/.test(bare(v)) && !skip.test(plain(k)) && bare(v)).map(([k, v]) => {
    const body = bare(v.replace(/\[\[([\s\S]*?)\]\]/g, (m, f) => `${formula(f)};`).replace(/@\{([^}]+)\}/g, "$1").replace(/\[([^[\]]+)\]/g, "$1")).replace(/[;\s}]+$/g, "").replace(/^([^[]*)\]$/, "$1").replace(/(\S)[{}]+(\S)/g, "$1 $2").replace(/\s*\n\s*/g, " ");
    return /^(note|descricao|efeito|)$/.test(plain(k)) ? body : `${k}: ${body}`;
  });
  return [...lines, bare(text), ...extra].filter(Boolean).join("\n");
}

/** The text of the card's table, then what the macro adds to it. */
function joined(tableText, macroText) {
  if (!tableText) return macroText;
  const base = plain(tableText);
  return [tableText, ...macroText.split("\n").filter(l => plain(l) && !base.includes(plain(l)) && !plain(l).includes(base))].join("\n");
}

/** One macro → one item (or null). */
function itemOf(rawName, raw, tableText, who) {
  stats.macros++;
  const { name, kind } = cleanName(rawName);
  const key = plain(name);
  if (!raw.trim()) { stats.vazias++; return null; }
  if ((/\?\{\s*Escolha/i.test(raw) && !/\{\{\s*(dano|acerto)/i.test(raw)) || GENERIC.test(key)) { stats.genericas++; return null; }
  const { fields, rolls, text } = parseMacro(raw);
  const title = fieldOf(fields, /^name$/);
  if (/testa su/i.test(title) && (rolls.length === 1) && (fields.length === 1)) { stats.genericas++; return null; }
  const ref = known.get(key);
  if (ref && ((kind !== "passiva") || (ref.type === "tecnica"))) return { ref };

  const all = `${name} ${fields.filter(([k]) => plain(k) !== "name").map(f => f.join(" ")).join(" ")}`;
  const numOf = v => Number(String(v).match(/\d+/)?.[0] ?? 0);
  const alcance = bare(fieldOf(fields, /^alcance$/)).replace(/\s*[–—]\s*/g, "-");
  const custo = numOf(fieldOf(fields, /^custo/));
  const hits = fields.filter(([k]) => /^acerto/.test(plain(k))).flatMap(([, v]) => inline(v));
  const dmgs = fields.filter(([k]) => /^(dano|lamina|golpe)/.test(plain(k))).flatMap(([k, v]) => inline(v).map(f => [k, f]));
  const heals = fields.filter(([k]) => /^cura/.test(plain(k))).flatMap(([, v]) => inline(v));
  const others = fields.filter(([k]) => !/^(acerto|dano|cura|lamina|golpe)/.test(plain(k))).flatMap(([k, v]) => inline(v).map(f => [k, f]));
  const lines = effectLines(tableText ? [...fields, ["", tableText]] : fields);
  const clean = rolls.filter(good);
  if (clean.length < rolls.length) stats.naoLidas.push(`${who} / ${rawName}: ${rolls.filter(r => !good(r)).join(" | ")}`);
  const isTest = f => /^\d+d\d+(?: ?[+-] ?(?:\d+|Disciplina|Precisão|Força|Agilidade|Percepção|Sabedoria|Resiliência))+$/.test(f);
  const first = clean[0] ?? hits[0] ?? "";
  const spell = /Disciplina/.test(first) || (fields.some(([k]) => /^(dificuldade|cantico)$/.test(plain(k))) && !/Precisão/.test(first));

  // Weapon: a hit with Precisão (or Força…) and the damage
  const hit = hits[0] ?? ((clean.length && isTest(clean[0])) ? clean[0] : "");
  const dano = hits.length ? (dmgs[0]?.[1] ?? clean.find(f => f !== hit) ?? "") : (dmgs[0]?.[1] ?? clean[1] ?? "");
  const basic = /^ataque b[áa]sico/i.test(name);
  if (!spell && hit && (dano || lines.some(l => !l.self) || basic)) {
    const dice = (hit.match(/(\d+)d\d+/g) ?? []).reduce((a, d) => a + Number(d.match(/^\d+/)[0]), 0);
    const extra = [];
    if (hits.length > 1) extra.push(`Este golpe ataca ${hits.length} vezes: use-o uma vez para cada ataque${new Set(hits).size > 1 ? ` (acertos: ${hits.join("; ")})` : ""}.`);
    const more = [...new Set(dmgs.slice(1).map(([, f]) => f))].filter(f => f !== dano);
    if (more.length) extra.push(`Outros danos: ${more.join("; ")}.`);
    if (clean.length > 2) extra.push(`Outras rolagens: ${clean.slice(2).join("; ")}.`);
    return { type: "arma", name, system: { acerto: hit, dano, alcance: alcance || "1", critico: Math.max(1, dice), elemento: element(all) || (/Potência/.test(dano) ? "magico" : "fisico"), efeitos: lines, descricao: joined(tableText, describe(fields, text, extra)) } };
  }
  // Spell: a Disciplina test, or something to roll
  const rolagens = [];
  const push = (rotulo, f) => { if (good(f) && !rolagens.some(r => (r.formula === f) && (r.rotulo === rotulo))) rolagens.push({ rotulo, formula: f, unidade: "" }); };
  const healing = /cura|cure\b|restaur|regener|recuper|alivia/i.test(all) && !/dano/i.test(all);
  const rest = spell ? clean.filter((f, i) => !((i === 0) && /Disciplina/.test(f) && isTest(f))) : clean;
  for (const f of rest) push(/invoca/i.test(all) ? "Quantidade" : (/^3d6/.test(f) && isTest(f)) ? "Teste" : healing ? "Cura" : ((/barreira|escudo|shield|prote/i.test(all) && !/dano/i.test(all)) ? "Barreira" : "Dano"), f);
  for (const [k, f] of dmgs) push(k || "Dano", f);
  for (const f of heals) push("Cura", f);
  for (const [k, f] of others) push(/^(efeito|descricao|note|)$/.test(plain(k)) ? "Efeito" : k, f);
  const extra = hits.length > 1 ? [`Ataca ${hits.length} vezes.`] : [];
  if (spell || rolagens.length || (custo && lines.length) || (lines.length && (kind !== "passiva"))) {
    const acao = plain(fieldOf(fields, /^(acao|conjuracao)$/));
    const conj = { rapida: "Rápida", normal: "Normal", padrao: "Normal", total: "Total", conjunta: "Conjunta", reacao: "Reação" }[acao] ?? "";
    return { type: "magia", name, system: { frase: bare(fieldOf(fields, /^cantico$/)).replace(/^["“\s]+|["”\s]+$/g, ""), custo, alcance: alcance || (spell ? "4" : ""), conjuracao: conj, reacao: (conj === "Reação") || (kind === "reacao"),
      dificuldade: spell ? numOf(fieldOf(fields, /^dificuldade$/)) : 0, nivel: bare(fieldOf(fields, /^nivel$/)), ranque: "", arcano: "", efeito: "", elemento: element(all) || "magico", efeitos: lines, rolagens,
      descricao: joined(tableText, describe(fields, text, extra)) } };
  }
  return { type: "tecnica", name, system: techSystem(name, kind, joined(tableText, describe(fields, text)), custo) };
}

function techSystem(name, kind, descricao, custo = 0) {
  const pev = descricao.match(/gast\w+\s+(\d+)\s*(?:de\s*)?PEVs?/i);
  const mana = descricao.match(/gast\w+\s+(\d+)\s*(?:de\s*)?Mana/i);
  return { disciplina: "", chave: techNames.has(plain(name)) ? `criatura.${plain(name).replace(/ /g, "-")}` : "", ranque: "", tipo: kind || (/rea[çc][ãa]o/i.test(descricao) ? "reacao" : "tecnica"),
    custo: Number(pev?.[1] ?? mana?.[1] ?? custo ?? 0), recurso: pev ? "pev" : ((mana || custo) ? "recurso" : ""), notas: "", descricao };
}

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
const cells = line => line.replace(/^\|/, "").replace(/\|\s*$/, "").split(/(?<!\\)\|/).map(c => c.trim());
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
