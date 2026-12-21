/**
 * The abilities of the sheets (Bestiário, Personagens) — names, texts and pure reading, no hooks, so that tools/build.mjs
 * (which puts each of them in the compendium Maestrias, folder "Habilidades de Fichas") and module/habilidades.mjs (which
 * makes them work) agree on what an item is. An ability is a `tecnica` item whose `chave` is "criatura.<key>".
 */
const plain = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const slug = s => plain(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Several names of the Roll20 sheets for one ability. */
const ALIASES = {
  "problema-triplo": "ameaca-tripla", "jubra-rubra": "juba-rubra", contragolpe: "contra-golpe", evasao: "evasao-garantida", "surto-afiado": "concentrar",
  "par-agressivo": "agressivo", volumosa: "volumoso", robusto: "volumoso", "proteger-companheiros": "proteger-aliados", "proteger-amigos": "proteger-aliados",
  "mana-predador-oportunista": "predador-oportunista", "anti-lamina": "estrutura-esqueletica", "rugido-luminoso": "grito-funebre", "def-escamas-pluviais": "escamas-marinhas",
  "contra-ataque-aprimorado": "brigao", "mergulho-necrofago": "mergulho-do-necrofago", "erva-curativa": "erva-curativa", "polca-dos-ventos-flauta": "polca-dos-ventos"
};
/** The key of an ability from its name ("Única: Surra" → "surra", "Problema Triplo" → "ameaca-tripla"). */
export function abilityKey(name) {
  const s = slug(String(name ?? "").replace(/^\s*[úÚuU]nic[ao]\s*:?\s+/u, "").replace(/^\s*\([^)]*\)\s*/, "").replace(/\s+(Esp|\d+)$/i, ""));
  return ALIASES[s] ?? s;
}

/** Texts the Roll20 sheets left empty, or that only their name tells (mine, to be confirmed by the GM). */
export const ABILITY_TEXTS = {
  "Anti-Lâmina": "Remove 1d do dano de armas do grupo Lâmina, Haste ou Vetorial.",
  "Privilégios de Elite": "Esta criatura é Elite: PEVs +50%, Mana +5, +1 em todos os atributos, e roda Iniciativa 2 vezes, com 1 Ação Principal e 1 de Movimento em cada turno.",
  "Privilégios de Boss": "Esta criatura é um Boss: PEVs +100%, Mana +10, +2 em todos os atributos, roda Iniciativa 2 vezes, com 1 Ação Principal, 1 de Movimento e 1 Rápida em cada turno, e tem a Ação Transcendental e as Fases.",
  "Volumoso": "PEVs máximos aumentados em 10.", "Volumosa": "PEVs máximos aumentados em 10.", "Robusto": "PEVs máximos aumentados em 10.",
  "Arremesso Telecinético": "Arremessa um inimigo com a força da mente: move o alvo até 2 espaços caso ele falhe em um teste de Mente.",
  "Ferrão Venenoso": "Aplica 2xVeneno caso o alvo falhe em um teste de Corpo.",
  "Partículas de Luz da Cura": "Partículas de luz curam os aliados: recupera 5 PEVs de aliados em um alcance de 2."
};
/** Numbers a sheet of the Bestiário already has in its own attributes and PEVs: on it, these add nothing more. */
export const READY_ON_SHEET = ["volumoso", "olho-de-gaviao", "arisco"];

/* -------------------------------------------- */
/*  Reading the text                            */
/* -------------------------------------------- */

const FX_ALIAS = { sono: "sonolento", quebra: "quebrado", deslumbramento: "deslumbre", desorientado: "desorientar", perfuracao: "penetracao", tolicie: "tolice", invisibilidade: "invisivel", slave: "escravo", bencao: "bencao" };
const ARCANO_WORDS = { ceu: "ceu", terra: "terra", agua: "agua", sol: "sol", lua: "lua", estrela: "estrela", cura: "cura", protecao: "protecao", proibida: "proibida", ruina: "ruina" };

/** A reader of texts for a table of effects ({ id: { id, name, kind } }): the effects named, in order: [{ id, n, at }]. */
export function effectReader(effects) {
  const names = new Map();
  // The states of the pools and the words that are not effects in these texts
  for (const e of Object.values(effects)) if (!["esquadrao", "morto", "elite", "boss", "exaurido", "limiar", "quasemorto", "inconsciente", "cerne", "coral"].includes(e.id)) names.set(plain(e.name), e.id);
  for (const [k, id] of Object.entries(FX_ALIAS)) if (effects[id]) names.set(k, id);
  const list = [...names.keys()].sort((a, b) => b.length - a.length).map(n => n.replace(/[^a-z0-9 ]/g, "\\$&"));
  const re = new RegExp(`(?:(?:\\bx\\s?(\\d+)|(\\d+)\\s*x?)\\s*(?:acumulos? de\\s*)?|\\b)(${list.join("|")})(?:\\s?x\\s?(\\d+)|\\b)`, "g");
  return text => {
    // Letter by letter as written, so that a name without a number only counts in capitals ("Medo", not "sua graça")
    const raw = String(text ?? "").normalize("NFC");
    const flat = [...raw].map(c => (c === "×") ? "x" : ((c === "+") ? " " : (c.normalize("NFD")[0] ?? c).toLowerCase())).join("");
    return [...flat.matchAll(re)].map(m => {
    const id = names.get(m[3]);
    const n = Number(m[1] ?? m[2] ?? m[4]);
    const at = m.index + m[0].indexOf(m[3]);
    if (!n && !/\p{Lu}/u.test([...raw][at] ?? "")) return null;
    return { id, n: n || ((effects[id].stackable === false || effects[id].kind === "state" || ["derrubado", "medo"].includes(id)) ? 1 : 3), counted: !!n, at };
    }).filter(Boolean);
  };
}

/** What the engine can do straight from a text: immunities, what basic attacks inflict, thorns, a die less, the start of a combat. */
export function readAbility(text, read) {
  const t = plain(text).replace(/×/g, "x");
  const out = { arcanos: new Set(), tipos: new Set(), imunes: new Set(), basicos: [], teste: null, espinhos: null, menosDado: null, inicio: [] };
  const lines = String(text ?? "").split(/\n|(?<=[.!?:])\s+/);
  let immune = false;
  for (const part of String(text ?? "").split(/\n|\.\s*/)) {
    const s = plain(part);
    if (/imun/.test(s)) {
      immune = true;
      for (const m of s.matchAll(/arcano\s+d[aoe]\s+(\w+)/g)) if (ARCANO_WORDS[m[1]]) out.arcanos.add(ARCANO_WORDS[m[1]]);
      if (/gelo|frio/.test(s)) { out.tipos.add("frio"); out.imunes.add("geladura"); }
      if (/raio|eletricidade|choque/.test(s)) { out.tipos.add("eletrico"); out.imunes.add("choque"); }
      if (/fogo|calor/.test(s)) { out.tipos.add("calor"); out.imunes.add("queimadura"); }
      if (!/magias/.test(s)) for (const e of read(part)) out.imunes.add(e.id);
    }
  }
  const test = t.match(/teste de (corpo|mente)/);
  out.teste = test?.[1] ?? null;
  if (/ataques? basicos?|ao atacar|acertar um ataque/.test(t) && !immune) out.basicos = read(text).filter(e => e.id !== "queimadura" || !/ativam os efeitos/.test(t));
  const thorn = t.match(/(?:ao ser atingido[^.\n]*?|ataques de contato causam )(\d+)\s*pontos? de dano/);
  const flame = t.match(/levar dano de ataques fisicos causa (\d+d\d+)/);
  if (thorn) out.espinhos = { formula: thorn[1], perto: /curta distancia|contato/.test(t), penetra: /penetrante/.test(t) };
  else if (flame) out.espinhos = { formula: flame[1], perto: false, penetra: false };
  if (/remove 1d do dano de ataques fisicos|ataques fisicos sao reduzidos em 1d/.test(t)) out.menosDado = "fisico";
  else if (/remove 1d do dano de ataques magicos/.test(t)) out.menosDado = "magico";
  else if (/(reduza o|remove 1d do) dano[^.]*(1d|lamina)/.test(t) && /lamina, haste ou vetorial/.test(t)) out.menosDado = "corte";
  for (const s of lines) if (/((no|ao) )?(inicio|comeco) d[eoa] (combate|batalha)|^\s*comeca com/.test(plain(s))) out.inicio.push(...read(s));
  return out;
}
