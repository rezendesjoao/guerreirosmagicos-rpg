/**
 * The Maestria techniques: the handouts transcribed in maestrias.md (Downloads) → src/data/maestrias.json, the text of
 * the compendium Maestrias (tools/build.mjs). Run it again only to recreate the JSON from the handouts:
 *
 *   node tools/maestrias.mjs [path/to/maestrias.md]
 *
 * Every technique gets a stable key (`chave`, "laminas.corte-duplo") that module/masteries.mjs automates; the
 * discipline, the rank (E, D, C, B), the kind (passiva, tecnica, reacao, acao, especializacao, narrativa, informacao)
 * and the cost in PEVs or resources are read from the first lines of each handout.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = process.argv[2] ?? "C:/Users/Administrador/Downloads/maestrias.md";
const OUT = path.join(ROOT, "src", "data", "maestrias.json");

const slug = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Heading of a discipline in the handouts → its key in the Maestria. */
const DISCIPLINES = {
  "laminas": "laminas", "hastes": "hastes", "impacto": "impacto", "vetorial": "vetorial", "performaticas": "performatica",
  "escudos": "escudos", "magias": "magias", "criacao": "criacao", "busca": "busca", "subterfugio": "subterfugio",
  "conhecimento": "conhecimento", "alquimia": "alquimia", "influencia": "influencia", "movimentacao": "movimentacao",
  "animais": "animais", "invocacao": "invocacoes", "fe": "fe", "autoridade": "autoridade"
};
const discOf = heading => DISCIPLINES[slug(heading.split(/[/-]/)[0]).replace(/-/g, "")] ?? null;

/** "Lâminas / B - Especialista" → "B"; "Animais / Efeitos" → "" (no rank). */
const rankOf = heading => (heading.match(/\/\s*([BCDE])\b/)?.[1] ?? "");

/** Spelling fixes of the handouts (the text of the game, corrected). */
const FIXES = [
  [/Seu ataques/g, "Seus ataques"], [/recebendo alcance 1-2 de quando usar/g, "recebendo alcance 1-2 quando usar"],
  [/PEREFURINGU/g, "PERFURINGU"], [/x1Ofuscado \./g, "×1 Ofuscado."], [/aplica 2xQuebra/g, "aplica ×2 Quebrado"],
  [/Alguams/g, "Algumas"], [/eDaemons/g, "e Daemons"], [/Dragoneiro/g, "Dragooneiro"], [/Sua hastes/g, "Suas hastes"],
  [/o alvo alvo/g, "o alvo"], [/Bastião/g, "Bastione"], [/você pode realiza um/g, "você pode realizar um"],
  [/com eu chicote/g, "com seu chicote"], [/Ações de Movimento não pode sem/g, "Ações de Movimento não podem ser"],
  [/Esse movimentação/g, "Essa movimentação"], [/Teste de Mente do alvo/g, "teste de Mente do alvo"],
  [/Poda atacar/g, "Pode atacar"], [/dependo do que/g, "dependendo do que"], [/enrome/g, "enorme"],
  [/Deve ser declaro/g, "Deve ser declarado"], [/uma uma Ação/g, "uma Ação"], [/seus animais \+1/g, "seus animais recebem +1"],
  [/um das rolagens/g, "uma das rolagens"], [/Retêm/g, "retém"], [/retêm/g, "retém"], [/de uma alvo/g, "de um alvo"],
  [/vigia-lo/g, "vigiá-lo"], [/\(alcance 1\) pode utilizar um recurso/g, "(alcance 1), pode gastar o custo"],
  [/Ao usar a postura defensiva/g, "Ao usar a Postura Defensiva"], [/Técnica - ! PEV/g, "Técnica • 1 PEV"],
  [/Criar e é uma/g, "Criar é uma"], [/Aplica 3xSono ao na área/g, "Aplica ×3 Sono na área"], [/Músical/g, "Musical"],
  [/(\d)x ?([A-ZÁÉÍÓÚÂÊÔÃÕÇ][\p{L}-]+)/gu, "×$1 $2"], [/x(\d) ?([A-ZÁÉÍÓÚÂÊÔÃÕÇ][\p{L}-]+)/gu, "×$1 $2"],
  [/×(\d) Quebra\b/g, "×$1 Quebrado"], [/ {2,}/g, " "]
];
const fix = s => FIXES.reduce((t, [a, b]) => t.replace(a, b), s).trim();

/** Kind and cost read from the lines of a handout. */
function kindOf(lines, rank) {
  const head = lines.slice(0, 4).join(" \n ");
  if (/Passiva de Especialização/i.test(head) || rank === "B") return "especializacao";
  const first = lines.find(l => /^(Passiva|Técnica|Reação|Ação|Interpretativa|Treinamento|Condução|Aves)/i.test(l)) ?? "";
  if (/^Passiva/i.test(first)) return "passiva";
  if (/^Reação/i.test(first)) return "reacao";
  if (/^Técnica/i.test(first)) return /Musical|Música/i.test(first) ? "musical" : "tecnica";
  if (/^Ação/i.test(first)) return "acao";
  return "narrativa";
}
function costOf(lines) {
  const head = lines.slice(0, 4).join(" ");
  const pev = head.match(/(\d+)\s*(?:de\s*)?PEVs?/i);
  if (pev) return { custo: Number(pev[1]), recurso: "pev" };
  const res = head.match(/(\d+)\s*(?:de\s*)?Recursos?/i);
  if (res) return { custo: Number(res[1]), recurso: "recurso" };
  return { custo: 0, recurso: "" };
}

const text = fs.readFileSync(SOURCE, "utf8").replace(/\r/g, "");
const out = [];
let section = null;
let discipline = null;
let rank = "";
let current = null;
const flush = () => {
  if (!current) return;
  const lines = current.lines.map(l => l.trim()).filter(Boolean);
  const gm = lines.filter(l => l.startsWith(">")).map(l => l.replace(/^>\s?/, "").trim()).filter(l => l && !/^Notas do GM:\s*\.\.\.$/.test(l));
  const body = lines.filter(l => !l.startsWith(">"));
  const empty = body.some(l => /handout vazio/i.test(l)) || !body.length;
  const isMystery = /^Mysterious Note$/i.test(current.name);
  if (!(empty && isMystery)) {
    const { custo, recurso } = costOf(body);
    out.push({
      name: current.name, disciplina: current.disciplina, ranque: current.rank, tipo: empty ? "vazio" : kindOf(body, current.rank),
      custo, recurso, descricao: empty ? "" : fix(body.join("\n")), notas: gm.map(fix).join("\n").replace(/^Notas do GM:\s*/i, "")
    });
  }
  current = null;
};
for (const raw of text.split("\n")) {
  const line = raw.trimEnd();
  if (line.startsWith("## ")) {
    flush();
    section = line.slice(3).trim();
    discipline = discOf(section);
    rank = "";
    continue;
  }
  if (line.startsWith("### ")) {
    flush();
    const heading = line.slice(4).trim();
    if (!/raiz da pasta/i.test(heading)) discipline = discOf(heading) ?? discipline;
    rank = rankOf(heading);
    if (/Línguas/i.test(heading)) rank = "lingua";
    if (/Efeitos/i.test(heading)) rank = "treino";
    continue;
  }
  if (line.startsWith("#### ")) {
    flush();
    current = { name: line.slice(5).trim(), disciplina: discipline, rank, lines: [] };
    continue;
  }
  if (current && !line.startsWith("*Transcrito")) current.lines.push(line);
}
flush();

// The handouts of the magic disciplines (Energia, Criação, Cósmica, Proibida) share one folder
for (const t of out) if (t.disciplina === "magias" || t.disciplina === "criacao") t.disciplina = (t.name === "Hidromante") ? "criacao" : "energia";

// Names that the handouts lost or repeat
for (const t of out) {
  if (t.name === "das Sombras") t.name = "Das Sombras";
  if ((t.rank === "lingua") || (t.ranque === "lingua")) t.tipo = "informacao";
  if (t.ranque === "treino") t.tipo = "informacao";
  if (/^(Sobre Invocações|Geral - E - D - C|Familiares|Cimélio|Mímicos|Mesalfo)$/.test(t.name)) t.tipo = "informacao";
}
// What the first lines get wrong: the specializations' costs belong to their parts; Cura Clerical heals 10, costs 0
const OVERRIDES = {
  "Cura Clerical": { custo: 0, recurso: "" }, "Granadeiro": { custo: 0, recurso: "" }, "Hidromante": { custo: 0, recurso: "" },
  "Acupuntura": { tipo: "tecnica" }, "Instinto Protetor": { tipo: "passiva" }, "Neutralização": { tipo: "tecnica" },
  "Mãos Leves": { tipo: "tecnica" }, "Rito": { custo: 0, recurso: "" }, "Golpe Carregado": { tipo: "tecnica" }
};
for (const t of out) Object.assign(t, OVERRIDES[t.name] ?? {});
const seen = new Map();
for (const t of out) {
  let key = `${t.disciplina}.${slug(t.name)}`;
  if (seen.has(key)) key = `${key}-${(t.ranque || "x").toLowerCase()}`;
  if (seen.has(key)) key = `${key}-${out.indexOf(t)}`;
  seen.set(key, true);
  t.chave = key;
}
// The first Coordenação Animal (C) also needs its own key, not the plain one
const coord = out.filter(t => t.name === "Coordenação Animal");
if (coord.length === 2) {
  coord[0].chave = "animais.coordenacao-animal-c";
  coord[1].chave = "animais.coordenacao-animal-d";
}

fs.writeFileSync(OUT, `${JSON.stringify(out, null, 1)}\n`);
const by = {};
for (const t of out) by[t.disciplina] = (by[t.disciplina] ?? 0) + 1;
console.log(`${out.length} técnicas →`, path.relative(ROOT, OUT), JSON.stringify(by));
