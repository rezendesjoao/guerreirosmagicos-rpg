/**
 * What the Roll20 exports have in common (bestiario-reborn.txt, fichas-professores-assistentes-alunos.txt): text clean-up,
 * the effects a text names, and a macro read as a weapon, a spell or a technique (itemOf). Used by tools/bestiario.mjs and
 * tools/fichas.mjs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = f => JSON.parse(fs.readFileSync(path.join(ROOT, "src", "data", f), "utf8"));
export const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const escape = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const stats = { macros: 0, genericas: 0, vazias: 0, duplicadas: 0, naoLidas: [], pvConflito: [], semTabela: [], ignoradas: [], repetidas: [] };

/* -------------------------------------------- */
/*  Names the compendiums already know          */
/* -------------------------------------------- */

export const known = new Map();
for (const m of read("maestrias.json")) if (["Riposte", "Recuperar Postura", "Cura Clerical"].includes(m.name)) known.set(plain(m.name), { type: "tecnica", name: m.name });
for (const m of read("manobras.json")) known.set(plain(m.name), { type: "manobra", name: m.name });
for (const m of read("magias.json")) known.set(plain(m.name), { type: "magia", name: m.name });
export const ALIASES = {
  "barreira": "Barreira Mágica", "ar stagnado": "Ar Estagnado", "primeiro socorros": "Primeiros Socorros", "sara feridas": "Sarar Feridas",
  "fio herenge": "Fio Herege", "beijo ardente do mau": "Beijo Ardente do Mal", "cancao das mare": "Canção da Maré", "sibillo ignobil": "Sibilo Ignóbil", "socorro clerical": "Cura Clerical"
};
for (const [k, v] of Object.entries(ALIASES)) if (known.has(plain(v))) known.set(k, known.get(plain(v)));
// Techniques of Maestria that a creature's own skill must not be mistaken for: their keys get a namespace of their own
export const techNames = new Set(read("maestrias.json").map(t => plain(t.name)));

/* -------------------------------------------- */
/*  Text                                        */
/* -------------------------------------------- */

export const FIXES = [
  [/\bsue corpo\b/g, "seu corpo"], [/\baonde doi\b/g, "onde dói"], [/Estocada Cumprida/g, "Estocada Comprida"], [/estivere adjacentes/g, "estiver adjacente"],
  [/conjuura/g, "conjura"], [/caos esteja/g, "caso esteja"], [/Primeiro Socorros/g, "Primeiros Socorros"], [/Expessa/g, "Espessa"],
  [/Insessante/g, "Incessante"], [/Venenosoa/g, "Venenosa"], [/Gelationoso/g, "Gelatinoso"], [/acertarme/g, "acertarem"],
  [/Estalgmite/g, "Estalagmite"], [/estalgmite/g, "estalagmite"], [/Morleaniano/g, "Morleniano"], [/Bússula/g, "Bússola"],
  [/Ludovilica/g, "Lodovílica"], [/Slicraio/g, "Sílicraio"], [/ {2,}/g, " "]
];
export const fix = s => FIXES.reduce((t, [a, b]) => t.replace(a, b), String(s ?? "")).trim();
export const bare = s => fix(String(s ?? "").replace(/\\/g, "").replace(/([\p{L}\d)])\*(\d)/gu, "$1×$2").replace(/\*+/g, "").replace(/&#124;/g, "|").replace(/&#44;/g, ",").replace(/&#125;/g, "}").replace(/ {2,}/g, " "));
/** Bold kept, the rest of the markdown dropped, in HTML. */
export const html = s => escape(fix(String(s ?? "").replace(/\\/g, "").replace(/^#+\s*/gm, ""))).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>").replace(/\*/g, "").replace(/\[([^[\]]+)\]/g, "$1");
export const paras = s => s.split(/\n+/).map(l => html(l)).filter(l => l && !/^["“”'’\s]*$/.test(l.replace(/<[^>]+>/g, ""))).map(l => `<p>${l}</p>`).join("");
export const num = s => {
  const t = String(s ?? "").replace(/\s/g, "");
  if (!/^[+-]?\d+([+-]\d+)*$/.test(t)) return null;
  return t.match(/[+-]?\d+/g).reduce((a, b) => a + Number(b), 0);
};
export const image = url => {
  if (!url) return "";
  const u = url.replace("https://s3.amazonaws.com/files.d20.io/", "https://files.d20.io/");
  if (/495391534|494177719/.test(u)) return ""; // gone from Roll20 (404)
  return /\.(png|jpe?g|webp|gif)$/i.test(u) ? u : "";
};

/* -------------------------------------------- */
/*  Effects named in a text                     */
/* -------------------------------------------- */

export const effects = read("efeitos.json").efeitos;
export const FX = new Map();
for (const e of effects) { FX.set(plain(e.name), e); FX.set(e.id, e); }
export const fxAlias = { sono: "sonolento", quebra: "quebrado", deslumbramento: "deslumbre", desorientado: "desorientar", frost: "geladura", sneeze: "espirro", perfuracao: "penetracao", enraizados: "enraizado", tolicie: "tolice", invisibilidade: "invisivel" };
for (const [k, v] of Object.entries(fxAlias)) if (FX.has(v)) FX.set(k, FX.get(v));
export const FXRE = [...FX.keys()].sort((a, b) => b.length - a.length).map(n => n.replace(/ /g, "\\s+")).join("|");
export const PASSIVE_FX = new Set(["voador", "montado", "flanqueado", "desavisado", "submergido", "subterraneo"]);

/** The effect lines of a macro: [{ id, n, resist, dc, self }]. */
export function effectLines(fields) {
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

export const ATTR_WORDS = { forca: "Força", reacao: "Agilidade", precisao: "Precisão", resiliencia: "Resiliência", percepcao: "Percepção", sabedoria: "Sabedoria", disciplina: "Disciplina", potencia: "Potência", corpo: "Corpo", mente: "Mente", defesa: "Defesa" };
export const ATTR_RE = /Força|Agilidade|Precisão|Resiliência|Percepção|Sabedoria|Disciplina|Potência|Corpo|Mente|Defesa/g;

/** A Roll20 formula in the system's words. */
export function formula(f) {
  let t = String(f).replace(/\}\s*\?\{[^}]*\}/g, "}").replace(/\?\{[^}]*\}/g, "0").replace(/&#\d+;|&/g, "").replace(/(\d)\s*[<>]\s*\d+/g, "$1").replace(/&#\d+;/g, "").replace(/@\(\{/g, "(@{").replace(/(\d*d\d+)m/gi, "$1");
  t = t.replace(/@\{([^}\]]+)\]*\}/g, (m, a) => ATTR_WORDS[plain(a)] ?? "0");
  t = t.replace(/=.*$/, "").replace(/[[\]]/g, "").replace(/\s+/g, " ").trim();
  t = t.replace(/^\/(r|roll)\s*/i, "").replace(/(^|[+\-*( ])d(\d+)/g, "$11d$2").replace(/\*\s*0[.,]5/g, "/2").replace(/\b1d0\s*\+?\s*/g, "");
  t = t.replace(/\(\s*(\p{L}+)\s*\)/gu, "$1").replace(/\(\s*(\p{L}+)\s*\/\s*(\d)\s*\)/gu, "$1/$2").replace(/\s*([+\-*/])\s*/g, (m, o) => (/[+-]/.test(o) ? ` ${o} ` : o));
  t = t.replace(/ \+ 0(?![\d.d])/g, "").replace(/^0 \+ /, "").trim();
  t = t.replace(/\b(Destrutivo|Arcano|dano|PEVs?|pontos?)\b/gi, "").replace(/\s+/g, " ").trim();
  return t.replace(/^[+ ]+/, "").replace(/[+\-*/ }]+$/, "");
}
export const good = f => !!f && /d\d|\p{L}{4,}/u.test(f) && !/[\p{L}]{2,}/u.test(f.replace(ATTR_RE, "").replace(/\d*d\d+/g, "").replace(/floor/g, "")) && !/[{}@?|#]/.test(f)
  && ((f.match(/\(/g) ?? []).length === (f.match(/\)/g) ?? []).length);

/** The fields of &{template:default}, the plain text and the rolls of a macro. */
export function parseMacro(raw) {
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

export const GENERIC = /^(atributos?|defesa|resist.*|iniciativa|inciativa|resitencia.*|teste de resist.*|testes?|template magia|contabilizador.*|mente ou corpo|imunidade|efeitos imunes)$/;
export function cleanName(raw) {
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

/** The cells of a markdown table row. */
export const cells = line => line.replace(/^\|/, "").replace(/\|\s*$/, "").split(/(?<!\\)\|/).map(c => c.trim());
export const fieldOf = (fields, re) => fields.find(([k]) => re.test(plain(k)))?.[1] ?? "";
export const inline = s => [...String(s).matchAll(/\[\[([\s\S]*?)\]\]/g)].map(m => formula(m[1])).filter(good);
export const element = text => (/fogo|chama|flamej|labareda|incendi|queim|brasa/i.test(text) ? "calor" : /gelo|gelad|g[ée]lid|fr[ií]gid|neve|blizzard|congel/i.test(text) ? "frio" : /el[ée]tric|\braio\b(?! de luz)|rel[âa]mpago|choque|trov/i.test(text) ? "eletrico" : "");

export function describe(fields, text, extra = []) {
  const skip = /^(name|custo|alcance|acao|conjuracao|dificuldade|cantico|nivel)$/;
  const lines = fields.filter(([k, v]) => (plain(v) !== "descricao") && !/corpo gelatinoso\.$/.test(bare(v)) && !skip.test(plain(k)) && bare(v)).map(([k, v]) => {
    const body = bare(v.replace(/\[\[([\s\S]*?)\]\]/g, (m, f) => `${formula(f)};`).replace(/@\{([^}]+)\}/g, "$1").replace(/\[([^[\]]+)\]/g, "$1")).replace(/[;\s}]+$/g, "").replace(/^([^[]*)\]$/, "$1").replace(/(\S)[{}]+(\S)/g, "$1 $2").replace(/\s*\n\s*/g, " ");
    return /^(note|descricao|efeito|)$/.test(plain(k)) ? body : `${k}: ${body}`;
  });
  return [...lines, bare(text), ...extra].filter(Boolean).join("\n");
}

/** The text of the card's table, then what the macro adds to it. */
export function joined(tableText, macroText) {
  if (!tableText) return macroText;
  const base = plain(tableText);
  return [tableText, ...macroText.split("\n").filter(l => plain(l) && !base.includes(plain(l)) && !plain(l).includes(base))].join("\n");
}

/** One macro → one item (or null). */
export function itemOf(rawName, raw, tableText, who) {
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

export function techSystem(name, kind, descricao, custo = 0) {
  const pev = descricao.match(/gast\w+\s+(\d+)\s*(?:de\s*)?PEVs?/i);
  const mana = descricao.match(/gast\w+\s+(\d+)\s*(?:de\s*)?Mana/i);
  return { disciplina: "", chave: techNames.has(plain(name)) ? `criatura.${plain(name).replace(/ /g, "-")}` : "", ranque: "", tipo: kind || (/rea[çc][ãa]o/i.test(descricao) ? "reacao" : "tecnica"),
    custo: Number(pev?.[1] ?? mana?.[1] ?? custo ?? 0), recurso: pev ? "pev" : ((mana || custo) ? "recurso" : ""), notas: "", descricao };
}

/* -------------------------------------------- */
/*  Markdown → HTML (what the exports use)      */
/* -------------------------------------------- */

export const inlineMd = s => escape(fix(String(s ?? "").replace(/\\/g, "")))
  .replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, "$1")
  .replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>").replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>")
  .replace(/\*+/g, "").replace(/^#+\s*/, "").replace(/\s{2,}/g, " ").trim();
export const textOf = h => h.replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, "x").trim();
export const EMPTY = /^[\s"“”'’.:?\-–—*➤]*$/;
export const PLACEHOLDER = /^(\?+|escolher.*|se houver|-)$/i;

/** A label with nothing after it ("Raça:", "**Divindade:**", "Calor:"). */
const labelOnly = t => /^[^:]{1,40}:\s*$/.test(t);

export function mdToHtml(md) {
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
