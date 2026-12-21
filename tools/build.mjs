/**
 * Build the compendiums: src/data/*.json (the texts of the game) → src/packs/<pack>/*.json (Foundry documents with
 * stable ids) → packs/<pack> (LevelDB, what Foundry reads). Foundry must not have the packs open.
 *
 *   node tools/build.mjs
 *
 * Uses @foundryvtt/foundryvtt-cli from node_modules (npm install) or, if missing, from the Eternia checkout.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CREATURE_TYPES } from "../module/monstros-data.mjs";
import { tarotFaceHTML } from "../module/taros-arte.mjs";
import { ABILITY_TEXTS, READY_ON_SHEET, abilityKey } from "../module/habilidades-data.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "src", "data");
const SRC = path.join(ROOT, "src", "packs");
const DEST = path.join(ROOT, "packs");
const read = name => JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8"));
/** A Roll20 picture as the system's own copy (tools/imagens.py saves it as assets/imagens/<id>.webp): no compendium
 * should depend on Roll20 keeping the file. A link with no copy yet stays a link and is reported. */
const REMOTE_MISSING = [];
const localImage = url => {
  const iid = /^https:\/\/files\.d20\.io\/images\/(\d+)\//.exec(url ?? "")?.[1];
  if (!iid) return url;
  if (fs.existsSync(path.join(ROOT, "assets", "imagens", `${iid}.webp`))) return `systems/guerreirosmagicos/assets/imagens/${iid}.webp`;
  REMOTE_MISSING.push(url);
  return url;
};

/** The token's picture: the square cut framed on the subject (tools/tokens.py), so the round border cuts nothing. */
const tokenImage = img => {
  const m = /^systems\/guerreirosmagicos\/assets\/imagens\/([^/]+\.webp)$/.exec(img ?? "");
  return (m && fs.existsSync(path.join(ROOT, "assets", "tokens", "recortes", m[1]))) ? `systems/guerreirosmagicos/assets/tokens/recortes/${m[1]}` : img;
};

/** A stable 16-character id from a key. */
const id = key => {
  const hash = crypto.createHash("sha256").update(key).digest();
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return [...hash.subarray(0, 16)].map(b => abc[b % abc.length]).join("");
};
const slug = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const ATTRS = ["forca", "agilidade", "precisao", "resiliencia", "percepcao", "sabedoria", "disciplina", "potencia"];
const ICON_HERITAGE = "icons/magic/life/heart-cross-strong-flame-blue.webp";
const ICONS = {
  "Morleniano": "icons/magic/control/silhouette-hold-change-blue.webp",
  "Dracun Squama": "icons/creatures/reptiles/dragon-horned-blue.webp",
  "Folkas": "icons/magic/nature/leaf-glow-teal.webp",
  "Deva": "icons/magic/holy/angel-wings-gray.webp",
  "Titã": "icons/magic/earth/strike-fist-stone-gray.webp",
  "Marebito": "icons/magic/unholy/silhouette-evil-horned-giant.webp",
  "Eranko": "icons/creatures/mammals/wolf-howl-moon-gray.webp",
  "Vathal": "icons/magic/nature/tree-spirit-green.webp",
  "Ta-Ur": "icons/creatures/mammals/bull-horned-blood-glowing-red.webp"
};
const icon = name => {
  const p = ICONS[name];
  const file = p && path.join("C:/Users/Administrador/AppData/Local/Programs/Foundry Virtual Tabletop/resources/app/public", p);
  return (p && fs.existsSync(file)) ? p : ICON_HERITAGE;
};
const choice = c => ({ label: c?.label ?? "", options: c?.options ?? [], chosen: "" });

function writePack(pack, docs) {
  const dir = path.join(SRC, pack);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const doc of docs) fs.writeFileSync(path.join(dir, `${slug(doc.name)}_${doc._id}.json`), JSON.stringify(doc, null, 1));
  return docs.length;
}

// ---------------------------------------------------------------------------------------------------- Heranças
const heritages = read("herancas.json");
const herancaDocs = [];
heritages.forEach((h, i) => {
  const folder = id(`folder:${h.name}`);
  herancaDocs.push({ _id: folder, _key: `!folders!${folder}`, name: h.name, type: "Item", folder: null, sorting: "m", sort: (i + 1) * 1000, color: null, flags: {} });
  const hid = id(`heranca:${h.name}`);
  herancaDocs.push({
    _id: hid, _key: `!items!${hid}`, name: h.name, type: "heranca", img: icon(h.name), folder, sort: 0,
    system: { chave: h.chave, escolha: choice(h.escolha), descricao: h.html }, effects: [], flags: {}
  });
  h.tipos.forEach((t, j) => {
    const tid = id(`linhagem:${h.name}:${t.name}`);
    const bonus = Object.fromEntries([...ATTRS, "energia", "mana"].map(k => [k, t.bonus[k] ?? 0]));
    herancaDocs.push({
      _id: tid, _key: `!items!${tid}`, name: t.name, type: "linhagem", img: icon(h.name), folder, sort: (j + 1) * 100,
      system: { heranca: h.name, bonus, livres: t.livres, escolhidos: [], tamanho: t.tamanho, capital: t.capital, escolha: choice(t.escolha), descricao: t.html },
      effects: [], flags: {}
    });
  });
});

// The creature types (Morto-Vivo, Entomoflora…): heritage items in a folder of their own; dropped on a sheet they mark
// the type (module/sheets.mjs), they are not heritages a warrior is born with (the wizard leaves them out)
{
  const folder = id("folder:Tipos de Criatura");
  herancaDocs.push({ _id: folder, _key: `!folders!${folder}`, name: "Tipos de Criatura", type: "Item", folder: null, sorting: "a", sort: (heritages.length + 1) * 1000, color: "#5a3a1c", flags: {} });
  for (const [key, t] of Object.entries(CREATURE_TYPES)) {
    const tid = id(`tipo-criatura:${key}`);
    herancaDocs.push({
      _id: tid, _key: `!items!${tid}`, name: t.name, type: "heranca", img: t.icon, folder, sort: 0,
      system: { chave: "", escolha: choice(null), descricao: t.html }, effects: [], flags: { guerreirosmagicos: { tipoCriatura: key } }
    });
  }
}

// ---------------------------------------------------------------------------------------------------- Regras
// The effects have a page each, so that the handouts of the simple and the complex ones can link to them
const EFFECT_JOURNAL = "Efeitos e Acúmulos";
const effectData = read("efeitos.json");
const effectLink = e => `@UUID[Compendium.guerreirosmagicos.regras.JournalEntry.${id(`journal:${EFFECT_JOURNAL}`)}.JournalEntryPage.${id(`page:${EFFECT_JOURNAL}:${e.name}`)}]{${e.name}}`;
/** Which spells of the compendium apply an effect: its line in the spell, or its name (capitalized) in the text. */
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function spellsApplying(e) {
  // "3xVeneno", "2 acúmulos de Enraizado", "aplica Medo", "inflige Queimadura" (a name only mentioned does not count)
  const n = escRe(e.name);
  const name = new RegExp(`(\\d\\s*x\\s*|\\bx\\s*|ac[uú]mulos? de |(aplica|aplicando|inflig\\p{L}*|induz|causa|recebe\\p{L}*|ganha\\p{L}*)\\s+(\\p{L}+\\s+){0,3}?(o efeito |efeito )?)${n}(?![\\p{L}])`, "iu");
  return read("magias.json").filter(m => (m.efeitos ?? []).some(l => l.id === e.id) || name.test(m.descricao ?? "")).map(m => m.name).sort((a, b) => a.localeCompare(b));
}
const plainText = html => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
function effectPages() {
  const list = [...effectData.efeitos].sort((a, b) => a.name.localeCompare(b.name));
  const of = test => `<ul>${list.filter(test).map(e => `<li>${effectLink(e)}</li>`).join("")}</ul>`;
  const simple = e => (e.kind === "neg") && !e.complex;
  // A compilation of the negative effects: what each one does and which spells apply it (user's request, 2026-12-14)
  const negatives = list.filter(e => (e.kind === "neg") || e.complex);
  const compiled = `<p>Todos os efeitos negativos num lugar só: o que cada um faz e quais magias do compêndio o aplicam.</p>
    <table><thead><tr><th>Efeito</th><th>Tipo</th><th>O que faz</th><th>Magias que aplicam</th></tr></thead><tbody>${negatives.map(e => {
      const spells = spellsApplying(e);
      return `<tr><td><strong>${effectLink(e)}</strong></td><td>${e.complex ? "Complexo" : "Simples"}</td><td>${plainText(e.html)}</td><td>${spells.length ? spells.join(", ") : "—"}</td></tr>`;
    }).join("")}</tbody></table>`;
  return [
    { name: "Acúmulos", html: `<p>${effectData.acumulos}</p><p>Na ficha, os efeitos aparecem na aba Ficha com o número de acúmulos; no mapa, use o HUD do token. A <strong>manutenção</strong> é o período entre o último e o primeiro da iniciativa: não é a vez de ninguém, os efeitos agem e cada um perde 1 acúmulo.</p>
      <p><strong>Dificuldade para resistir:</strong> igual ao total da rolagem que trouxe o efeito (o acerto da arma ou o teste de Disciplina da magia). Sem rolagem, 10 + Disciplina de quem aplica.</p>` },
    { name: "Compilado dos Efeitos Negativos", html: compiled },
    { name: "Efeitos Negativos Simples", html: `<p>Os efeitos negativos simples podem ser removidos pelo que fala em "efeito simples" (Véu, Nirvana, Remédio, Medicina, Kombuchas…).</p>${of(simple)}` },
    { name: "Efeitos Negativos Complexos", html: `<p>São mais difíceis de remover: só o que fala em "efeito complexo", ou no próprio efeito pelo nome, os tira.</p>${of(e => e.complex)}` },
    { name: "Efeitos Positivos", html: of(e => e.kind === "pos") },
    { name: "Estados", html: of(e => (e.kind === "state") && !e.complex) },
    ...list.map(e => {
      const spells = ((e.kind === "neg") || e.complex) ? spellsApplying(e) : [];
      return { name: e.name, html: `<h3>${e.name}</h3><p><em>${e.complex ? "Negativo complexo" : { neg: "Negativo simples", pos: "Positivo", state: "Estado" }[e.kind]}</em></p>${e.html}${spells.length ? `<p><strong>Magias que aplicam:</strong> ${spells.join(", ")}.</p>` : ""}` };
    })
  ];
}
const pagesOf = j => ((j.name === "Armas") ? weaponPages() : ((j.name === EFFECT_JOURNAL) ? effectPages() : j.pages));
// The Tarôs do Destino also have a journal of their own, one page per card with its face (user's request, 2026-12-08)
const tarotJournal = {
  name: "Cartas do Destino",
  pages: [
    { name: "Sobre as Cartas", html: "<p>Os Tarôs do Destino são tirados <strong>apenas na criação do personagem</strong>: três cartas, uma descartada. Servem ao background e à história de introdução. No assistente de criação, as cartas aparecem com estas mesmas faces.</p>" },
    ...read("taros.json").map(c => ({ name: c.name, html: tarotFaceHTML(c.name, c.texto) }))
  ]
};
const journals = [...read("regras.json"), tarotJournal].map((j, i) => {
  const jid = id(`journal:${j.name}`);
  return {
    _id: jid, _key: `!journal!${jid}`, name: j.name, folder: null, sort: (i + 1) * 1000, flags: {},
    pages: pagesOf(j).map((p, k) => {
      const pid = id(`page:${j.name}:${p.name}`);
      return { _id: pid, _key: `!journal.pages!${jid}.${pid}`, name: p.name, type: "text", sort: (k + 1) * 100,
        title: { show: false, level: 1 }, text: { format: 1, content: p.html }, flags: {} };
    })
  };
});

// ---------------------------------------------------------------------------------------------------- Tabelas
const tid = id("table:frequencia");
const ranges = [
  [[1, 20], "Dracun Squama ou Deva", "Raras: escolha entre Dracun Squama e Deva."],
  [[21, 40], "Titã, Marebito ou Folkas", "Incomuns: escolha entre Titã, Marebito e Folkas."],
  [[41, 70], "Vathal, Eranko ou Ta-Ur", "Comuns: escolha entre Vathal, Eranko e Ta-Ur."],
  [[71, 100], "Morleniano", "A herança mais numerosa de Granblue."]
];
const table = {
  _id: tid, _key: `!tables!${tid}`, name: "Frequência das Heranças", img: "icons/svg/d20-grey.svg", folder: null, sort: 0,
  description: "<p>Opcional: role 1d100 se não souber que herança quer, ou para deixar ao acaso. A frequência não torna nenhuma herança mais fraca que outra.</p>",
  formula: "1d100", replacement: true, displayRoll: true, flags: {},
  results: ranges.map(([range, name, desc], k) => {
    const rid = id(`result:frequencia:${k}`);
    return { _id: rid, _key: `!tables.results!${tid}.${rid}`, type: "text", name, description: desc, img: icon(name.split(" ou ")[0].split(",")[0]),
      range, weight: range[1] - range[0] + 1, drawn: false, flags: {} };
  })
};

// Tarôs do Destino: drawn only at the creation of a character
const taroId = id("table:taros");
const taros = read("taros.json");
const tarotTable = {
  _id: taroId, _key: `!tables!${taroId}`, name: "Tarôs do Destino", img: "icons/svg/card-hand.svg", folder: null, sort: 100,
  description: "<p>Role apenas na criação do personagem: as cartas servem ao background e à história de introdução.</p>",
  formula: `1d${taros.length}`, replacement: false, displayRoll: true, flags: {},
  results: taros.map((c, k) => {
    const rid = id(`result:taro:${c.name}`);
    return { _id: rid, _key: `!tables.results!${taroId}.${rid}`, type: "text", name: c.name, description: c.texto.split("\n").map(p => `<p>${p}</p>`).join(""), img: "icons/svg/card-joker.svg",
      range: [k + 1, k + 1], weight: 1, drawn: false, flags: {} };
  })
};

// ---------------------------------------------------------------------------------------------------- Magias
const SPELL_ICONS = {
  "Pequena Chama": "icons/magic/fire/flame-burning-hand-orange.webp",
  "Brilho Focado": "icons/magic/light/orb-lightbulb-gray.webp",
  "Lufada de Ar": "icons/magic/air/wind-tornado-funnel-blue.webp",
  "Centelha Elétrica": "icons/magic/lightning/bolt-strike-blue.webp",
  "Moldar Terra": "icons/magic/earth/projectile-stone-boulder-brown.webp",
  "Toque Sísmico": "icons/magic/earth/barrier-stone-brown-green.webp",
  "Criar Água": "icons/magic/water/water-drop-swirl-blue.webp",
  "Rajada de Bolhas": "icons/magic/water/bubbles-air-water-blue.webp",
  "Comunhão Espiritual": "icons/magic/perception/eye-ringed-glow-angry-teal.webp",
  "Dama da Noite": "icons/magic/nature/lotus-glow-pink.webp",
  "Sutura Espiã": "icons/magic/perception/eye-slit-pink.webp",
  "Embolsar": "icons/magic/symbols/runes-star-pentagon-blue.webp",
  "Apagar": "icons/magic/control/debuff-chains-blue.webp",
  "Fio Herege": "icons/magic/fire/blast-jet-stream-embers-red.webp",
  "Primeiros Socorros": "icons/magic/life/cross-worn-green.webp",
  "Remédio": "icons/magic/life/heart-cross-green.webp",
  "Barreira": "icons/magic/defensive/shield-barrier-glowing-blue.webp",
  "Dardo Arcano": "icons/magic/unholy/projectile-bolts-salvo-pink.webp",
  "Ar Estagnado": "icons/magic/air/fog-gas-smoke-swirling-gray.webp"
};
/** The other spells get an icon by their element, else by their arcano. */
const ELEMENT_ICONS = { calor: "icons/magic/fire/projectile-fireball-orange.webp", eletrico: "icons/magic/lightning/bolt-forked-blue.webp", frio: "icons/magic/water/barrier-ice-crystal-wall-faceted-blue.webp" };
const ARCANO_ICONS = {
  sol: "icons/magic/light/beam-rays-yellow.webp", ceu: "icons/magic/air/wind-swirl-gray-blue.webp", terra: "icons/magic/earth/projectiles-stone-salvo.webp",
  agua: "icons/magic/water/wave-water-blue.webp", lua: "icons/magic/control/hypnosis-mesmerism-swirl.webp", estrela: "icons/magic/symbols/star-rising-purple.webp",
  proibida: "icons/magic/unholy/orb-glowing-purple.webp", cura: "icons/magic/life/cross-area-circle-green-white.webp",
  protecao: "icons/magic/defensive/barrier-shield-dome-blue-purple.webp", ruina: "icons/magic/death/skull-energy-light-purple.webp"
};
const spellIcon = (name, m = {}) => {
  const PUBLIC = "C:/Users/Administrador/AppData/Local/Programs/Foundry Virtual Tabletop/resources/app/public";
  const ok = p => p && (!fs.existsSync(PUBLIC) || fs.existsSync(path.join(PUBLIC, p)));
  for (const p of [SPELL_ICONS[name], ELEMENT_ICONS[m.elemento], ARCANO_ICONS[m.arcano]]) if (ok(p)) return p;
  return "icons/magic/symbols/runes-star-blue.webp";
};
const FOUNDRY_PUBLIC = "C:/Users/Administrador/AppData/Local/Programs/Foundry Virtual Tabletop/resources/app/public";
const exists = p => !fs.existsSync(FOUNDRY_PUBLIC) || fs.existsSync(path.join(FOUNDRY_PUBLIC, p));

// Spells: a folder per Maestria discipline, a folder per Arcano inside it
// In the order spells are always listed (user's request, 2026-12-10)
const ARCANOS = {
  ruina: ["Ruína", "Energia"], cura: ["Cura", "Energia"], protecao: ["Proteção", "Energia"], sol: ["Sol", "Cósmica"],
  ceu: ["Céu", "Criação"], terra: ["Terra", "Criação"], agua: ["Água", "Criação"], lua: ["Lua", "Cósmica"],
  estrela: ["Estrela", "Cósmica"], proibida: ["Proibida", "Proibida"]
};
const arcSort = key => { const i = Object.keys(ARCANOS).indexOf(key); return ((i < 0) ? 99 : i + 1) * 1000; };
const magiaDocs = [];
const folders = new Map();
const folder = (key, name, parent, sort) => {
  if (folders.has(key)) return folders.get(key);
  const fid = id(`folder:magias:${key}`);
  folders.set(key, fid);
  magiaDocs.push({ _id: fid, _key: `!folders!${fid}`, name, type: "Item", folder: parent, sorting: "a", sort, color: null, flags: {} });
  return fid;
};
// A folder per arcano, in the order of ARCANOS (user's request, 2026-12-10: Arcana, Cura, Proteção, Sol, Céu…)
// Mana Blade, Mana Crush, Mana Reach and Mana Shot are techniques (user's request, 2026-12-15): they go to the
// Maestrias pack (below), still picked from the spell lists of Arcana, Criação, Cósmica and Proibida
for (const m of read("magias.json").filter(m => !m.tecnica)) {
  const [arcLabel] = ARCANOS[m.arcano] ?? ["Sem Arcano"];
  const afid = folder(`a:${m.arcano}`, arcLabel, null, arcSort(m.arcano));
  const mid = id(`magia:${m.name === "Barreira Mágica" ? "Barreira" : m.name}`);
  magiaDocs.push({
    _id: mid, _key: `!items!${mid}`, name: m.name, type: "magia", img: spellIcon(m.name === "Barreira Mágica" ? "Barreira" : m.name, m), folder: afid, sort: 0,
    system: { frase: m.frase, custo: m.custo, alcance: m.alcance, conjuracao: m.conjuracao, reacao: m.reacao, dificuldade: m.dificuldade,
      nivel: m.nivel ?? "", ranque: m.ranque, arcano: m.arcano, efeito: m.efeito, rolagens: m.rolagens, descricao: m.descricao,
      elemento: m.elemento ?? "magico", efeitos: m.efeitos ?? [] },
    effects: [], flags: {}
  });
}

// Mana maneuvers: a folder per group
const GROUPS = { fisica: "Físicas", magica: "Mágicas", defensiva: "Defensivas" };
const MANEUVER_ICONS = { fisica: "icons/skills/melee/strike-sword-steel-yellow.webp", magica: "icons/magic/symbols/runes-star-blue.webp", defensiva: "icons/equipment/shield/heater-steel-worn.webp" };
const manobraDocs = Object.entries(GROUPS).map(([k, name], i) => {
  const fid = id(`folder:manobras:${k}`);
  return { _id: fid, _key: `!folders!${fid}`, name, type: "Item", folder: null, sorting: "m", sort: (i + 1) * 1000, color: null, flags: {} };
});
read("manobras.json").forEach((m, i) => {
  const mid = id(`manobra:${m.name}`);
  manobraDocs.push({
    _id: mid, _key: `!items!${mid}`, name: m.name, type: "manobra", folder: id(`folder:manobras:${m.grupo}`), sort: (i + 1) * 100,
    img: exists(MANEUVER_ICONS[m.grupo]) ? MANEUVER_ICONS[m.grupo] : "icons/magic/control/buff-flight-wings-runes-blue.webp",
    system: { grupo: m.grupo, custo: m.custo, acumulavel: m.acumulavel, descricao: m.descricao, efeitos: m.efeitos ?? [] }, effects: [], flags: {}
  });
});

// Weapons: a folder per Maestria discipline, a folder per rank of Maestria inside it, and the scores (partituras)
const WEAPON_ICONS = {
  "Adaga": "icons/weapons/daggers/dagger-straight-blue.webp", "Foice Curta": "icons/weapons/sickles/sickle-curved.webp",
  "Espada Curta": "icons/weapons/swords/shortsword-guard-silver.webp", "Sabre": "icons/weapons/swords/scimitar-guard.webp",
  "Espada Longa": "icons/weapons/swords/sword-guard-blue.webp", "Shuriken": "icons/weapons/thrown/shuriken-blue.webp",
  "Kodachi": "icons/weapons/swords/sword-katana-purple.webp", "Baselarda": "icons/weapons/daggers/dagger-double-black.webp",
  "Florete": "icons/weapons/swords/rapier-ornate-blue.webp", "Cimitarra": "icons/weapons/swords/scimitar-blue.webp",
  "Kusarigama": "icons/weapons/sickles/sickle-kusarigama-chain.webp", "Espada Bastarda": "icons/weapons/swords/greatsword-crossguard-steel.webp",
  "Chokuto": "icons/weapons/swords/sword-katana.webp", "Garra": "icons/weapons/fist/claw-straight-gold.webp",
  "Gládio": "icons/weapons/swords/shortsword-broad-blue.webp", "Foice Grande": "icons/weapons/sickles/scythe-curved-steel.webp",
  "Wakizashi": "icons/weapons/swords/sword-katana-purple.webp", "Chakram": "icons/weapons/thrown/chakram-steel.webp",
  "Katar": "icons/weapons/fist/fist-katar-silver.webp", "Alfange": "icons/weapons/swords/scimitar-broad.webp",
  "Falcione": "icons/weapons/swords/machete.webp", "Zweihander": "icons/weapons/swords/greatsword-crossguard-flanged.webp",
  "Claymore": "icons/weapons/swords/greatsword-blue.webp", "Catana": "icons/weapons/swords/greatsword-sheathed.webp",
  "Vara": "icons/weapons/staves/staff-simple.webp", "Lança": "icons/weapons/polearms/spear-flared-blue.webp",
  "Azagaia": "icons/weapons/polearms/javelin-flared.webp", "Tridente": "icons/weapons/polearms/trident-silver-blue.webp",
  "Bordão": "icons/weapons/staves/staff-hooked-banded.webp", "Bisarma": "icons/weapons/polearms/glaive-hooked-steel.webp",
  "Bidente": "icons/weapons/polearms/spear-hooked-double-engraved.webp", "Lucerne": "icons/weapons/polearms/halberd-crescent-steel.webp",
  "Partisan": "icons/weapons/polearms/spear-hooked-broad.webp", "Trishula": "icons/weapons/polearms/trident-curved-steel.webp",
  "San Jie Gun": "icons/weapons/staves/staff-ornate-hook.webp", "Alabarda": "icons/weapons/polearms/halberd-engraved-steel.webp",
  "Naginata": "icons/weapons/polearms/glaive-simple.webp", "Sarissa": "icons/weapons/polearms/pike-flared-brown.webp",
  "Quindente": "icons/weapons/polearms/spear-hooked-double-jeweled.webp", "Porrete": "icons/weapons/clubs/club-simple-black.webp",
  "Clava": "icons/weapons/clubs/club-banded-brown.webp", "Machado": "icons/weapons/axes/axe-broad-simple.webp",
  "Soqueira": "icons/weapons/fist/fist-knuckles-brass.webp", "Maça": "icons/weapons/maces/mace-flanged-steel.webp",
  "Picareta": "icons/weapons/axes/pickaxe-iron-green.webp", "Machadinha": "icons/weapons/axes/axe-broad-worn.webp",
  "Machado Duplo": "icons/weapons/axes/axe-battle-black.webp", "Cestus": "icons/weapons/fist/fist-knuckles-spiked-grey.webp",
  "Marreta": "icons/weapons/hammers/hammer-double-steel.webp", "Tonfa": "icons/weapons/clubs/baton-night-stick-truncheon.webp",
  "Mangual": "icons/weapons/maces/flail-spiked-grey.webp", "Machado Grande": "icons/weapons/axes/axe-battle-heavy-black.webp",
  "Tekkõ": "icons/weapons/fist/fist-knuckles-spiked-gold.webp", "Estilingue": "icons/weapons/slings/slingshot-wood.webp",
  "Arco Curto": "icons/weapons/bows/shortbow-recurve.webp", "Pistola": "icons/weapons/guns/gun-pistol-flintlock.webp",
  "Chicote": "icons/weapons/misc/whip-red-yellow.webp", "Arco Longo": "icons/weapons/bows/longbow-recurve-leather-brown.webp",
  "Besta": "icons/weapons/crossbows/crossbow-simple-brown.webp", "Corrente": "icons/weapons/misc/chain-hook.webp",
  "Yumi": "icons/weapons/bows/longbow-gold-pink.webp", "Rifle": "icons/weapons/guns/gun-topbarrel.webp",
  "Flagrum": "icons/weapons/misc/flail-whip.webp", "Arbalesta": "icons/weapons/crossbows/crossbow-heavy-black.webp",
  "Canhão": "icons/weapons/artillery/cannon-engraved-gold.webp", "Rondel": "icons/equipment/shield/buckler-wooden-round-hole.webp",
  "Broquel": "icons/equipment/shield/buckler-wooden-boss.webp", "Áspis": "icons/equipment/shield/heater-wooden-blue.webp",
  "Pelta": "icons/equipment/shield/heater-steel-gray.webp", "Parma": "icons/equipment/shield/buckler-iron-cross-gray.webp",
  "Rondache": "icons/equipment/shield/heater-steel-spiral.webp", "Scutum": "icons/equipment/shield/Scutum-steel-worn.webp",
  "Tacho": "icons/equipment/shield/buckler-wooden-boss-steel.webp", "Alaúde": "icons/tools/instruments/lute-gold-brown.webp",
  "Flauta": "icons/tools/instruments/flute-simple-wood.webp", "Lira": "icons/tools/instruments/harp-lap-brown.webp",
  "Violino": "icons/tools/instruments/harp-gold-glowing.webp", "Castanholas": "icons/tools/instruments/chimes-wood-brown.webp",
  "Faixa de Dança": "icons/equipment/waist/sash-cloth-gold-purple.webp", "Leque Laminado": "icons/weapons/thrown/fan-steel.webp",
  "Leques Gêmeos": "icons/weapons/thrown/fan-steel.webp"
};
const WEAPON_DISC_ICONS = {
  laminas: "icons/weapons/swords/sword-guard-blue.webp", hastes: "icons/weapons/polearms/spear-flared-blue.webp",
  impacto: "icons/weapons/maces/mace-round-steel.webp", vetorial: "icons/weapons/bows/shortbow-recurve.webp",
  escudos: "icons/equipment/shield/heater-steel-worn.webp", performatica: "icons/tools/instruments/lute-gold-brown.webp"
};
const WEAPON_DISC_LABEL = { laminas: "Lâminas", hastes: "Hastes", impacto: "Impacto", vetorial: "Vetorial", escudos: "Escudos", performatica: "Performática" };
const ARMAS = read("armas.json");
const armaDocs = [];
const armaFolders = new Map();
const armaFolder = (key, name, parent, sort) => {
  if (armaFolders.has(key)) return armaFolders.get(key);
  const fid = id(`folder:armas:${key}`);
  armaFolders.set(key, fid);
  armaDocs.push({ _id: fid, _key: `!folders!${fid}`, name, type: "Item", folder: parent, sorting: "a", sort, color: null, flags: {} });
  return fid;
};
const discKeys = Object.keys(WEAPON_DISC_LABEL);
ARMAS.armas.forEach((w, i) => {
  const dfid = armaFolder(`d:${w.disciplina}`, WEAPON_DISC_LABEL[w.disciplina], null, (discKeys.indexOf(w.disciplina) + 1) * 1000);
  const rfid = armaFolder(`r:${w.disciplina}:${w.ranque}`, `Ranque ${w.ranque}`, dfid, ("FEDCBAS".indexOf(w.ranque) + 1) * 100);
  const wid = id(`arma:${w.name}`);
  const icon = [WEAPON_ICONS[w.name], WEAPON_DISC_ICONS[w.disciplina]].find(p => p && exists(p)) ?? "icons/weapons/swords/sword-guard-blue.webp";
  const desc = [
    w.exclusiva && `Arma exclusiva dos ${w.exclusiva}.`,
    `Pede Maestria ${w.ranque} em ${WEAPON_DISC_LABEL[w.disciplina]}${w.tambem.length ? `; também serve como ${w.tambem.map(t => `${WEAPON_DISC_LABEL[t.disciplina]} (${t.ranque})`).join(", ")}` : ""}.`,
    (w.critico === 1) && `Crítico: ${w.criticoTexto}.`,
    ...w.notas
  ].filter(Boolean).join(" ");
  armaDocs.push({
    _id: wid, _key: `!items!${wid}`, name: w.name, type: "arma", img: icon, folder: rfid, sort: i * 10,
    system: { ranque: w.ranque, disciplina: w.disciplina, tipo: w.tipo, categoria: w.categoria, propriedades: w.propriedades, evolucao: w.evolucao, materiais: w.materiais,
      acerto: w.acerto, critico: w.critico, dano: w.dano, alcance: w.alcance, elemento: "fisico", efeitos: [], duasMaos: false, peso: "", valor: w.valor ?? "", descricao: desc },
    effects: [], flags: {}
  });
});
// The scores: objects "Partitura: <song>" that teach the song to whoever has the rank of Performática to read it
const scoresFolder = armaFolder("partituras", "Partituras", null, 9000);
ARMAS["canções"].filter(s => s.partitura).forEach((s, i) => {
  const rfid = armaFolder(`partituras:${s.partitura}`, `Ranque ${s.partitura}`, scoresFolder, ("FEDCBAS".indexOf(s.partitura) + 1) * 100);
  const sid = id(`partitura:${s.name}`);
  armaDocs.push({
    _id: sid, _key: `!items!${sid}`, name: `Partitura: ${s.name}`, type: "objeto", folder: rfid, sort: i * 10,
    img: exists("icons/sundries/documents/document-sealed-signatures-red.webp") ? "icons/sundries/documents/document-sealed-signatures-red.webp" : "icons/svg/book.svg",
    system: { quantidade: 1, valor: `${ARMAS.precoPartitura?.[s.partitura] ?? 300} Zodia`, descricao: `${s.tipo === "danca" ? "Dança" : "Música"} — ${s.subtitulo}. ${s.efeito}${s.alcance ? ` Alcance ${s.alcance}.` : ""} Ler e aprender pede Maestria ${s.partitura} em Performática; depois, performe-a com qualquer foco de Performance.` },
    effects: [], flags: {}
  });
});

/** The pages of the rules journal "Armas", from armas.json (hoisted: the journals are built above). */
function weaponPages() {
  const data = read("armas.json");
  const LBL = { laminas: "Lâminas", hastes: "Hastes", impacto: "Impacto", vetorial: "Vetorial", escudos: "Escudos", performatica: "Performática" };
  const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const link = name => `@UUID[Compendium.guerreirosmagicos.armas.Item.${id(`arma:${name}`)}]{${name}}`;
  const cat = { leve: "Leve", media: "Média", pesada: "Pesada", "": "—" };
  const pages = [];
  pages.push({ name: "Armas e Maestria", html: `<h3>Ranque da arma = ranque de Maestria</h3>
    <p>Cada arma pertence a uma disciplina da Maestria (Lâminas, Hastes, Impacto, Vetorial, Escudos ou Performática) e tem um <strong>ranque</strong>, de F a S: é a nota de Maestria que o personagem precisa ter naquela disciplina para dominá-la. As tabelas por ranque de cada disciplina estão nas páginas seguintes, e o compêndio <em>Armas</em> traz uma pasta por disciplina e uma subpasta por ranque.</p>
    <p>Atacar com uma arma acima da sua nota dá <strong>−2 de acerto e de dano por ranque de diferença</strong>. As passivas e técnicas de uma disciplina só valem com arma daquela disciplina.</p>
    <p>A <strong>Evolução</strong> de uma arma diz em quais armas do ranque seguinte ela pode ser transformada.</p>
    <h3>Armas Híbridas</h3>${data.hibridas.map(p => `<p>${esc(p)}</p>`).join("")}
    <p>Na ficha, ao atacar com uma arma de dois tipos (ex.: "Impacto / Lâmina"), o sistema pergunta como o golpe é dado e guarda a escolha; o ranque cobrado e as técnicas que valem são os dessa categoria.</p>
    <h3>Categorias</h3><ul><li><strong>Leve</strong>: pode ser usada nas duas mãos sem penalidade.</li><li><strong>Média</strong>: nas duas mãos com ressalvas. Uma Média e uma Leve: só a média recebe −2 de acerto. Duas Médias: −2 de acerto com as duas.</li><li><strong>Pesada</strong>: não pode ser usada com uma mão; exige as duas.</li></ul>
    <h3>Crítico</h3><p>A linha Crítico diz quantos dados do acerto precisam cair iguais (ex.: 3 em 4d4). Em armas de um dado só (Zweihander, Mangual: 1d12), o crítico é tirar o maior número do dado.</p>
    <h3>Materiais</h3><p>As bolinhas coloridas da ficha da arma mostram quanto de cada material foi colocado nela:</p><ul><li><strong>Aurefer</strong> (⚫ preto): armas que precisam de mais material, maiores e pesadas.</li><li><strong>Virídeum</strong> (🟢 verde): design mais robusto e de maior integridade estrutural.</li><li><strong>Copravel</strong> (🟠 laranja): armas mais leves e aerodinâmicas.</li><li><strong>Mitralis</strong> (🔵 azul): sempre uma porção em armas exóticas e estrangeiras.</li></ul>` });
  for (const [disc, label] of Object.entries(LBL)) {
    const table = data.tabelas[disc] ?? {};
    const rows = "FEDCBAS".split("").map(r => {
      const names = [...(table[r] ?? []), ...((data.semFicha[disc] ?? []).filter(u => u.ranque === r).map(u => `${u.name} <small>(sem ficha)</small>`))];
      return `<tr><td><strong>${r}</strong></td><td>${names.length ? names.map(n => (n.includes("<small>") ? n : link(n))).join(", ") : "—"}</td></tr>`;
    }).join("");
    const own = data.armas.filter(w => w.disciplina === disc);
    const stats = disc === "performatica"
      ? `<table><thead><tr><th>Arma</th><th>Ranque</th><th>Categoria</th><th>Performances inatas / propriedades</th></tr></thead><tbody>${own.map(w => `<tr><td>${link(w.name)}</td><td>${w.ranque}</td><td>${cat[w.categoria]}</td><td>${esc(w.propriedades)}${w.dano ? ` · Dano ${esc(w.dano)}` : ""}</td></tr>`).join("")}</tbody></table>`
      : `<table><thead><tr><th>Arma</th><th>Rq.</th><th>Dano</th><th>Acerto</th><th>Crít.</th><th>Alc.</th><th>Cat.</th><th>Propriedades</th></tr></thead><tbody>${own.map(w => `<tr><td>${link(w.name)}${w.tambem.length ? ` <small>(+${w.tambem.map(t => LBL[t.disciplina]).join(", ")})</small>` : ""}</td><td>${w.ranque}</td><td>${esc(w.dano)}</td><td>${esc(w.acerto)}</td><td>${w.critico === 1 ? "máx." : `${w.critico}d`}</td><td>${esc(w.alcance)}</td><td>${cat[w.categoria]}</td><td>${esc(w.propriedades)}</td></tr>`).join("")}</tbody></table>`;
    pages.push({ name: label, html: `<h3>${label} por ranque de Maestria</h3><table><thead><tr><th>Ranque</th><th>Armas</th></tr></thead><tbody>${rows}</tbody></table><h3>As armas</h3>${stats}` });
  }
  const songs = data["canções"];
  const songLine = s => `<li><strong>${esc(s.name)}</strong> <em>(${esc(s.subtitulo)})</em>: ${esc(s.efeito)}${s.alcance ? ` Alcance ${esc(s.alcance)}.` : ""}${s.descricao ? ` ${esc(s.descricao)}` : ""}</li>`;
  const byRank = r => songs.filter(s => s.partitura === r);
  pages.push({ name: "Performances", html: `${data.performatica.map(p => `<p>${esc(p)}</p>`).join("")}
    <p>Na ficha, usar uma arma Performática abre a lista do que ela sabe tocar ou dançar (as performances inatas da arma e as partituras que o personagem carrega). O efeito cai sozinho em todos os aliados ou inimigos a até 2 quadrados. As partituras são objetos do compêndio <em>Armas</em> ("Partitura: …"); só performa quem tem a nota de Performática que a partitura pede.</p>
    <h3>Músicas</h3><ul>${songs.filter(s => s.tipo === "musica").map(songLine).join("")}</ul>
    <h3>Danças</h3><ul>${songs.filter(s => s.tipo === "danca").map(songLine).join("")}</ul>
    <h3>Partituras por ranque de Performática</h3><table><thead><tr><th>Ranque</th><th>Música</th><th>Dança</th></tr></thead><tbody>${["E", "C", "A"].map(r => `<tr><td><strong>${r}</strong></td><td>${byRank(r).filter(s => s.tipo === "musica").map(s => esc(s.name)).join(", ") || "—"}</td><td>${byRank(r).filter(s => s.tipo === "danca").map(s => esc(s.name)).join(", ") || "—"}</td></tr>`).join("")}</tbody></table>` });
  const NARRATIVE = { "Multiuso": "narrativa", "Telepática": "narrativa", "Radiante": "narrativa", "Canto da Colheita": "a colheita é narrativa", "Canto da Pedra": "a mineração é narrativa",
    "Montada": "a empunhadura é narrativa" };
  pages.push({ name: "Propriedades", html: `<p>O que cada propriedade faz. O sistema aplica todas sozinho ao atacar, causar dano, na manutenção e nas manobras, a não ser as marcadas como <em>narrativas</em> (a ficha não sabe em que mão está cada arma).</p><dl>${data.propriedades.map(p => `<dt><strong>${esc(p.name)}</strong>${NARRATIVE[p.name] ? ` <em>(${NARRATIVE[p.name]})</em>` : ""}</dt><dd>${p.texto.map(esc).join("<br>")}${p.notas.length ? `<br><em>Notas do mestre (valem no lugar do texto acima):</em> ${p.notas.map(esc).join(" ")}` : ""}</dd>`).join("")}</dl>` });
  return pages;
}

// Milestone fruits
const FRUITS = [
  ["Fruto do Vigor", "fisico", "icons/consumables/fruit/apple-ripe-red.webp", "Comido num marco da campanha, dá 1 ponto para os atributos físicos."],
  ["Fruto da Mente", "mental", "icons/consumables/fruit/berry-shiny-leaf-blue-teal.webp", "Comido num marco da campanha, dá 1 ponto para os atributos mentais."],
  ["Fruto Prismático", "livre", "icons/consumables/fruit/apple-glowing-green.webp", "Comido num marco da campanha, dá 1 ponto livre, para atributos físicos ou mentais."],
  ["Fruto da Maestria", "maestria", "icons/consumables/fruit/berry-cluster-glow-pink.webp", "Comido num marco da campanha, dá 10 pontos de maestria (XP) para subir disciplinas."]
];
const frutoDocs = FRUITS.map(([name, ponto, img, text]) => {
  const fid = id(`fruto:${ponto}`);
  return { _id: fid, _key: `!items!${fid}`, name, type: "fruto", img: exists(img) ? img : "icons/consumables/fruit/apple-glowing-green.webp", folder: null, sort: 0,
    system: { ponto, quantia: 10, descricao: text }, effects: [], flags: {} };
});

// Maestria techniques: a folder per discipline, a folder per rank inside it
const DISC_LABEL = {
  laminas: "Lâminas", hastes: "Hastes", impacto: "Impacto", vetorial: "Vetorial", escudos: "Escudos", performatica: "Performáticas",
  energia: "Magias", criacao: "Magias", busca: "Busca", subterfugio: "Subterfúgio", conhecimento: "Conhecimento", alquimia: "Alquimia",
  influencia: "Influência", movimentacao: "Movimentação", animais: "Animais", invocacoes: "Invocações", fe: "Fé", autoridade: "Autoridade"
};
const RANK_LABEL = { B: "B · Especialista", C: "C · Adepto", D: "D · Aprendiz", E: "E · Iniciado", lingua: "Línguas", treino: "Treinamentos de Animais", "": "Geral" };
const RANK_ORDER = ["B", "C", "D", "E", "lingua", "treino", ""];
const TECH_ICONS = {
  laminas: "icons/skills/melee/strike-sword-steel-yellow.webp", hastes: "icons/weapons/polearms/spear-flared-blue.webp",
  impacto: "icons/skills/melee/strike-hammer-destructive-orange.webp", vetorial: "icons/weapons/bows/longbow-recurve-leather-brown.webp",
  escudos: "icons/equipment/shield/heater-steel-worn.webp", performatica: "icons/tools/instruments/lute-gold-brown.webp",
  energia: "icons/magic/symbols/runes-star-blue.webp", criacao: "icons/magic/water/wave-water-blue.webp", busca: "icons/tools/scribal/magnifying-glass.webp",
  subterfugio: "icons/skills/social/theft-pickpocket-bribery-brown.webp", conhecimento: "icons/sundries/books/book-open-turquoise.webp",
  alquimia: "icons/consumables/potions/bottle-round-corked-pink.webp", influencia: "icons/skills/social/diplomacy-handshake.webp",
  movimentacao: "icons/skills/movement/feet-winged-boots-blue.webp", animais: "icons/creatures/mammals/wolf-howl-moon-gray.webp",
  invocacoes: "icons/magic/symbols/runes-triangle-blue.webp", fe: "icons/magic/holy/prayer-hands-glowing-yellow.webp",
  autoridade: "icons/skills/social/intimidation-impressing.webp"
};
const techIcon = disc => (TECH_ICONS[disc] && exists(TECH_ICONS[disc])) ? TECH_ICONS[disc] : "icons/magic/light/explosion-star-glow-blue.webp";
const maestriaDocs = [];
const techFolders = new Map();
const techFolder = (key, name, parent, sort) => {
  if (techFolders.has(key)) return techFolders.get(key);
  const fid = id(`folder:maestrias:${key}`);
  techFolders.set(key, fid);
  maestriaDocs.push({ _id: fid, _key: `!folders!${fid}`, name, type: "Item", folder: parent, sorting: "a", sort, color: null, flags: {} });
  return fid;
};
const discOrder = Object.keys(DISC_LABEL);
read("maestrias.json").forEach((t, i) => {
  const label = DISC_LABEL[t.disciplina] ?? t.disciplina;
  const dfid = techFolder(`d:${label}`, label, null, (discOrder.indexOf(t.disciplina) + 1) * 1000);
  const rfid = techFolder(`r:${label}:${t.ranque}`, RANK_LABEL[t.ranque] ?? t.ranque, dfid, (RANK_ORDER.indexOf(t.ranque) + 1) * 100);
  const tid = id(`tecnica:${t.chave}`);
  const desc = t.descricao || "Texto ainda não escrito no handout.";
  maestriaDocs.push({
    _id: tid, _key: `!items!${tid}`, name: t.name, type: "tecnica", img: techIcon(t.disciplina), folder: rfid, sort: i * 10,
    system: { disciplina: t.disciplina, chave: t.chave, ranque: ["B", "C", "D", "E"].includes(t.ranque) ? t.ranque : "", tipo: t.tipo, custo: t.custo, recurso: t.recurso, notas: t.notas, descricao: desc },
    effects: [], flags: {}
  });
});

// The Mana techniques: a technique that carries the spell it casts (flags.magia), picked like a spell
{
  const mfid = techFolder("d:mana", "Técnicas de Mana", null, 99000);
  read("magias.json").filter(m => m.tecnica).forEach((m, i) => {
    const tid = id(`tecnica:mana:${m.name}`);
    const spell = { frase: m.frase, custo: m.custo, alcance: m.alcance, conjuracao: m.conjuracao, reacao: m.reacao, dificuldade: m.dificuldade,
      nivel: m.nivel ?? "", ranque: m.ranque, arcano: m.arcano, efeito: m.efeito, rolagens: m.rolagens, descricao: m.descricao, elemento: m.elemento ?? "magico", efeitos: m.efeitos ?? [] };
    maestriaDocs.push({
      _id: tid, _key: `!items!${tid}`, name: m.name, type: "tecnica", img: spellIcon(m.name, m), folder: mfid, sort: i * 10,
      system: { disciplina: "", chave: `mana.${slug(m.name)}`, ranque: m.ranque, tipo: "tecnica", custo: m.custo, recurso: "recurso", notas: "", descricao: m.descricao },
      effects: [], flags: { guerreirosmagicos: { magia: spell } }
    });
  });
}

// The songs and dances of the Performática weapons go into the code (module/armas-data.mjs)
fs.writeFileSync(path.join(ROOT, "module", "armas-data.mjs"),
  `// Generated by tools/build.mjs from src/data/armas.json: do not edit by hand.
export default ${JSON.stringify({ songs: ARMAS["canções"], properties: Object.fromEntries(ARMAS.propriedades.map(p => [p.name, [...p.texto, ...p.notas].join(" ")])) }, null, 1)};
`);

// The effects with stacks go into the code (module/efeitos-data.mjs): the status effects are registered at init
const efeitos = read("efeitos.json");
for (const e of efeitos.efeitos) if (!exists(e.icon)) e.icon = "icons/svg/aura.svg";
fs.writeFileSync(path.join(ROOT, "module", "efeitos-data.mjs"),
  `// Generated by tools/build.mjs from src/data/efeitos.json: do not edit by hand.\nexport default ${JSON.stringify(efeitos, null, 1)};\n`);

// ---------------------------------------------------------------------------------------------------- Bestiário
// One character per creature; what the compendiums already have (spells, maneuvers, techniques) goes in as it is there
const compendium = new Map([...magiaDocs, ...manobraDocs, ...maestriaDocs].filter(d => d.system).map(d => [`${d.type}:${d.name}`, d]));
const CREATURE_ICONS = {
  "Dracun Squama": "icons/creatures/reptiles/lizard-iguana-green.webp", "Devas": "icons/magic/holy/angel-wings-gray.webp", "Folkas": "icons/creatures/invertebrates/bee-simple-green.webp",
  "Vathal": "icons/magic/nature/tree-spirit-green.webp", "Talvar": "icons/creatures/birds/raptor-hawk-flying.webp", "Titã": "icons/magic/earth/strike-fist-stone-gray.webp",
  "Marebito": "icons/magic/unholy/silhouette-evil-horned-giant.webp", "Eranko": "icons/creatures/mammals/wolf-howl-moon-gray.webp", "Ta-Ur": "icons/creatures/mammals/deer-antlers-blue.webp",
  "Morto-Vivo": "icons/magic/death/skull-energy-light-purple.webp", "Goblinóides": "icons/creatures/mammals/rodent-rat-green.webp", "Daemon": "icons/magic/unholy/silhouette-light-fire-blue.webp"
};
const TECH_KIND_ICON = { passiva: "icons/magic/life/heart-cross-blue.webp", reacao: "icons/magic/defensive/shield-barrier-glowing-blue.webp" };
// The abilities of the sheets (user's request, 2026-12-21): each one a technique with the key "criatura.<key>" that
// module/habilidades.mjs makes work, on the sheet and in the compendium Maestrias (folder "Habilidades de Fichas"), to go
// on any other sheet. A special attack named in the table of abilities is a technique that carries its weapon.
const HAB_ICONS = { passiva: "icons/magic/life/heart-cross-blue.webp", reacao: "icons/magic/defensive/shield-barrier-glowing-blue.webp", ataque: "icons/skills/melee/strike-sword-steel-yellow.webp", tecnica: "icons/magic/light/explosion-star-glow-blue.webp" };
const habText = html => plainText(html).replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
/** The rows of the tables "Habilidades" and "Passivas" of a sheet: [{ name, text, passive }]. */
function abilityRows(html) {
  const out = [];
  for (const m of String(html ?? "").matchAll(/<h3>(Habilidades|Passivas)<\/h3>\s*<table>([\s\S]*?)<\/table>/g)) {
    for (const r of m[2].matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const [name, text] = [...r[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map(c => habText(c[1]));
      if (name && text) out.push({ name, text, passive: m[1] === "Passivas" });
    }
  }
  return out;
}
/** The items of a sheet with its abilities as they work: keys, texts, the numbers already in it, the special attacks. */
function withAbilities(c) {
  const items = c.items.map(i => {
    if (i.ref || (i.type !== "tecnica") || (i.system.chave && !i.system.chave.startsWith("criatura.")) || i.system.disciplina) return i;
    const key = abilityKey(i.name);
    return { ...i, hab: { ...(READY_ON_SHEET.includes(key) ? { prontos: true } : {}) }, system: { ...i.system, chave: `criatura.${key}`, descricao: i.system.descricao || ABILITY_TEXTS[i.name] || "" } };
  });
  const has = name => items.some(i => (i.type === "tecnica") && (abilityKey(i.name) === abilityKey(name)));
  for (const row of abilityRows(c.system.biografia?.historia)) {
    const arma = items.find(i => (i.type === "arma") && (slug(i.name) === slug(row.name)));
    if (!arma || has(row.name) || /b[aá]sico/i.test(row.name)) continue;
    items.push({ type: "tecnica", name: arma.name, hab: row.passive ? {} : { ataque: { name: arma.name, system: arma.system } },
      system: { disciplina: "", chave: `criatura.${abilityKey(arma.name)}`, ranque: "", tipo: row.passive ? "passiva" : "tecnica", custo: 0, recurso: "", notas: "", descricao: row.passive ? row.text : (arma.system.descricao || row.text) } });
  }
  return { ...c, items };
}
/** Two deities in one field go to the two of the sheet. */
function twoDeities(system) {
  const list = String(system.details?.divindade ?? "").split(/\s*\/\s*|\s+e\s+/).map(s => s.trim()).filter(s => s && !/^nenhum/i.test(s));
  if ((list.length > 2) || /trindade/i.test(system.details?.divindade ?? "")) return system;
  return { ...system, details: { ...system.details, divindade: list[0] ?? "", divindade2: list[1] ?? "" } };
}
{
  const kinds = [["passiva", "Passivas"], ["tecnica", "Habilidades"], ["ataque", "Ataques Especiais"]];
  const root = techFolder("d:habilidades", "Habilidades de Fichas", null, 99500);
  const folderOf = Object.fromEntries(kinds.map(([k, label], i) => [k, techFolder(`hab:${k}`, label, root, (i + 1) * 100)]));
  // One of each: the same name with another text keeps both (the fuller one when a text only repeats part of the other)
  const all = new Map();
  for (const c of [...read("bestiario.json").criaturas, ...read("fichas.json"), ...read("fichas-tf.json")].map(withAbilities)) {
    for (const i of c.items) {
      if (!i.hab || !i.system.descricao || /compêndio não tem o texto/.test(i.system.descricao)) continue;
      const key = abilityKey(i.name);
      const bare = slug(i.system.descricao.replace(/^Nota:\s*/, ""));
      const list = all.get(key) ?? all.set(key, []).get(key);
      const twin = list.find(x => x.bare.includes(bare) || bare.includes(x.bare));
      if (!twin) list.push({ i, bare, who: c.name });
      else if (bare.length > twin.bare.length) Object.assign(twin, { i, bare, who: c.name });
    }
  }
  let sort = 0;
  for (const [key, list] of [...all].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const [n, { i, who }] of list.entries()) {
      const kindOf = i.hab.ataque ? "ataque" : (i.system.tipo === "passiva" ? "passiva" : "tecnica");
      const name = i.name.replace(/^\s*[Úú]nic[ao]\s*:?\s+/, "").replace(/\s+Esp$/, "");
      const same = list.some((x, k) => (k !== n) && (slug(x.i.name) === slug(i.name)));
      const tid = id(`tecnica:habilidade:${key}:${n}`);
      maestriaDocs.push({
        _id: tid, _key: `!items!${tid}`, name: same ? `${name} (${who})` : name, type: "tecnica", img: HAB_ICONS[kindOf], folder: folderOf[kindOf], sort: (sort += 10),
        system: i.system, effects: [], flags: { guerreirosmagicos: { habilidade: name, ...(i.hab.ataque ? { ataque: i.hab.ataque } : {}) } }
      });
    }
  }
}
/** The Elite or Boss effect of a creature of the Bestiário whose numbers have it already (module/superiores.mjs). */
function superiorEffect(aid, c) {
  const which = /boss/i.test(`${c.system.details.tipo} ${c.criatura.ranque}`) ? "boss" : (/elite/i.test(`${c.system.details.tipo} ${c.criatura.ranque}`) ? "elite" : null);
  if (!which) return [];
  const e = efeitos.efeitos.find(x => x.id === which);
  const eid = id(`efeito:${aid}:${which}`);
  return [{ _id: eid, _key: `!actors.effects!${aid}.${eid}`, name: e.name, img: e.icon, type: "base", statuses: [which], description: e.html, disabled: false, transfer: false, flags: { guerreirosmagicos: { stacks: 1, prontos: true } } }];
}
/** The items of a sheet read from Roll20: a { ref } becomes the compendium's own item, the rest goes in as read. */
function actorItems(aid, c, key, weaponIcon) {
  return withAbilities(c).items.map((i, k) => {
    const from = i.ref && compendium.get(`${i.ref.type}:${i.ref.name}`);
    if (i.ref && !from) { console.warn(`! ${c.name}: ${i.ref.name} não está no compêndio`); return null; }
    const iid = id(`${key}:${aid}:${i.ref?.name ?? i.name}:${k}`);
    const type = from?.type ?? i.type;
    const base = from ? { name: from.name, img: from.img, system: from.system } : {
      name: i.name, system: i.system,
      img: i.img ? i.img : type === "objeto" ? "icons/containers/bags/pack-leather-white-tan.webp" : type === "arma" ? weaponIcon : (type === "magia" ? spellIcon(i.name, i.system) : (TECH_KIND_ICON[i.system.tipo] ?? "icons/magic/light/explosion-star-glow-blue.webp"))
    };
    return { _id: iid, _key: `!actors.items!${aid}.${iid}`, type, ...base, sort: k * 10, effects: [], folder: null, flags: (i.hab && Object.keys(i.hab).length) ? { guerreirosmagicos: i.hab } : {} };
  }).filter(Boolean);
}
const bestiario = read("bestiario.json");
const bestiarioDocs = [];
const creatureFolders = new Map();
const creatureFolder = parts => {
  let parent = null;
  parts.forEach((name, k) => {
    const key = parts.slice(0, k + 1).join("/");
    if (!creatureFolders.has(key)) {
      const fid = id(`folder:bestiario:${key}`);
      creatureFolders.set(key, fid);
      bestiarioDocs.push({ _id: fid, _key: `!folders!${fid}`, name, type: "Actor", folder: parent, sorting: "a", sort: 0, color: null, flags: {},
        description: bestiario.pastas[key] ?? bestiario.pastas[`${key}/${name}`] ?? "" });
    }
    parent = creatureFolders.get(key);
  });
  return parent;
};
for (const c of bestiario.criaturas) {
  const aid = id(`criatura:${[...c.pasta, c.name].join("/")}`);
  const folderId = creatureFolder(c.pasta);
  const core = CREATURE_ICONS[c.pasta[0]];
  const img = localImage(c.img) || ((core && exists(core)) ? core : "icons/svg/mystery-man.svg");
  const items = actorItems(aid, c, "criatura", "icons/creatures/claws/claw-curved-jagged-gray.webp");
  bestiarioDocs.push({
    _id: aid, _key: `!actors!${aid}`, name: c.name, type: "character", img, folder: folderId, sort: 0, system: c.system, items, effects: superiorEffect(aid, c),
    prototypeToken: { name: c.name, actorLink: false, disposition: -1, displayName: 50, displayBars: 40, bar1: { attribute: "energia" }, bar2: { attribute: "mana" }, texture: { src: tokenImage(img), fit: "cover" }, ring: { enabled: true } },
    flags: { guerreirosmagicos: { criatura: c.criatura } }
  });
}

// ---------------------------------------------------------------------------------------------------- Personagens
// The teachers, assistants and students of the Instituto (tools/fichas.mjs): named NPCs, linked tokens, neutral
const PEOPLE_FOLDERS = ["Professores", "Assistentes", "Alunos"];
const personagemDocs = PEOPLE_FOLDERS.map((name, i) => {
  const fid = id(`folder:personagens:${name}`);
  return { _id: fid, _key: `!folders!${fid}`, name, type: "Actor", folder: null, sorting: "a", sort: (i + 1) * 1000, color: null, flags: {} };
});
const NPC_WEAPON = exists("icons/weapons/swords/sword-guard-steel-green.webp") ? "icons/weapons/swords/sword-guard-steel-green.webp" : "icons/svg/sword.svg";
// Their portraits (the user's Roll20 images, src/data/retratos.json): the same picture on the sheet and in the ringed token
const PORTRAITS = read("retratos.json");
for (const c of read("fichas.json")) {
  const aid = id(`personagem:${[...c.pasta, c.name].join("/")}`);
  if (!PORTRAITS[c.name]) console.warn(`! ${c.name}: sem retrato em retratos.json`);
  const img = localImage(PORTRAITS[c.name]) || "icons/svg/mystery-man.svg";
  personagemDocs.push({
    _id: aid, _key: `!actors!${aid}`, name: c.name, type: "character", img, folder: id(`folder:personagens:${c.pasta[0]}`), sort: 0,
    system: twoDeities(c.system), items: actorItems(aid, c, "personagem", NPC_WEAPON), effects: [],
    prototypeToken: { name: c.name, actorLink: true, disposition: 0, displayName: 50, displayBars: 40, bar1: { attribute: "energia" }, bar2: { attribute: "mana" }, texture: { src: tokenImage(img), fit: "cover" }, ring: { enabled: true } },
    flags: { guerreirosmagicos: { npc: c.npc } }
  });
}

// The TF table (tools/fichas-tf.mjs, user's request of 2026-12-10): folder "GM - TF" with the players (ruled sheets,
// already created, friendly tokens) and O Bando (NPCs, neutral), Homens de Ghengis Khan inside it
const tfFolders = new Map();
const tfFolder = parts => {
  let parent = null;
  parts.forEach((name, k) => {
    const key = parts.slice(0, k + 1).join("/");
    if (!tfFolders.has(key)) {
      const fid = id(`folder:personagens:${key}`);
      tfFolders.set(key, fid);
      personagemDocs.push({ _id: fid, _key: `!folders!${fid}`, name, type: "Actor", folder: parent, sorting: "m", sort: (PEOPLE_FOLDERS.length + tfFolders.size) * 1000, color: k ? null : "#3d7fd8", flags: {} });
    }
    parent = tfFolders.get(key);
  });
  return parent;
};
// A player's spell from the compendium fills a slot of its discipline and rank, as one picked in the wizard
const DISC_KEY = { "Energia": "energia", "Criação": "criacao", "Cósmica": "cosmica", "Proibida": "proibida" };
const chosenSpell = item => {
  if ((item.type !== "magia") || !item.system?.ranque || !ARCANOS[item.system.arcano]) return item;
  return { ...item, flags: { ...item.flags, guerreirosmagicos: { escolhida: `${DISC_KEY[ARCANOS[item.system.arcano][1]]}.${item.system.ranque}` } } };
};
read("fichas-tf.json").forEach((c, n) => {
  const aid = id(`personagem:${[...c.pasta, c.name].join("/")}`);
  const img = localImage(PORTRAITS[c.name]) || (c.inventario ? "icons/containers/chest/chest-reinforced-steel-brown.webp" : "icons/svg/mystery-man.svg");
  personagemDocs.push({
    _id: aid, _key: `!actors!${aid}`, name: c.name, type: "character", img, folder: tfFolder(c.pasta), sort: (n + 1) * 100,
    system: twoDeities(c.system), items: c.jogador ? actorItems(aid, c, "personagem", NPC_WEAPON).map(chosenSpell) : actorItems(aid, c, "personagem", NPC_WEAPON), effects: [],
    prototypeToken: { name: c.name, actorLink: true, disposition: c.jogador ? 1 : 0, displayName: 50, displayBars: 40, bar1: { attribute: "energia" }, bar2: { attribute: "mana" }, texture: { src: tokenImage(img), fit: "cover" }, ring: { enabled: true } },
    flags: { guerreirosmagicos: c.jogador
      ? { criacao: { versao: "roll20", quando: 0, quem: "Roll20 (Jogadores TF)" }, criacaoBase: { physical: 7, mental: 7, free: 7, max: 7 }, historico: [{ t: Date.UTC(2026, 11, 10), user: "Roll20", k: "criacao", text: "Ficha importada do Roll20 (Jogadores TF)" }] }
      : { npc: c.npc } }
  });
});

// ---------------------------------------------------------------------------------------------------- Mapas
// The scenes of the campaign (tools/mapas.py): a folder per place, the loose pieces of a Roll20 page as hidden tiles
const mapaDocs = [];
const mapFolders = new Map();
const mapFolder = parts => {
  let parent = null;
  parts.forEach((name, k) => {
    const key = parts.slice(0, k + 1).join("/");
    if (!mapFolders.has(key)) {
      const fid = id(`folder:mapas:${key}`);
      mapFolders.set(key, fid);
      mapaDocs.push({ _id: fid, _key: `!folders!${fid}`, name, type: "Scene", folder: parent, sorting: "m", sort: mapFolders.size * 100, color: null, flags: {} });
    }
    parent = mapFolders.get(key);
  });
  return parent;
};
const SYS = "systems/guerreirosmagicos";
read("mapas.json").forEach((m, i) => {
  const sid = id(`mapa:${m.name}`);
  const tiles = m.tiles.map((t, k) => {
    const tid = id(`mapa:${m.name}:tile:${k}`);
    return { _id: tid, _key: `!scenes.tiles!${sid}.${tid}`, texture: { src: `${SYS}/${t.img}` }, x: t.x, y: t.y, width: t.width, height: t.height, hidden: true, sort: k, flags: {} };
  });
  const battle = m.grid.type === 1;
  mapaDocs.push({
    _id: sid, _key: `!scenes!${sid}`, name: m.name, folder: mapFolder(m.pasta), sort: i * 10, navigation: false, active: false,
    background: { src: `${SYS}/${m.img}` }, thumb: `${SYS}/${m.thumb}`, width: m.width, height: m.height, padding: battle ? 0.1 : 0, backgroundColor: "#0b1020",
    grid: { type: m.grid.type, size: m.grid.size, distance: 1.5, units: "m" }, tokenVision: false, fog: { exploration: false },
    tiles, tokens: [], walls: [], lights: [], sounds: [], notes: [], drawings: [], templates: [], regions: [],
    flags: { guerreirosmagicos: { origem: m.origem, gradeEstimada: m.grid.estimada } }
  });
});

// ---------------------------------------------------------------------------------------------------- Materiais
const materiais = read("materiais.json");
const materialDocs = [];
const materialFolders = new Map();
const materialFolder = parts => {
  let parent = null;
  parts.forEach((name, k) => {
    const key = parts.slice(0, k + 1).join("/");
    if (!materialFolders.has(key)) {
      const fid = id(`folder:materiais:${key}`);
      materialFolders.set(key, fid);
      materialDocs.push({ _id: fid, _key: `!folders!${fid}`, name, type: "Item", folder: parent, sorting: "m", sort: materialFolders.size * 100, color: null, flags: {} });
    }
    parent = materialFolders.get(key);
  });
  return parent;
};
materiais.materiais.forEach((m, k) => {
  const mid = id(`material:${m.name}`);
  materialDocs.push({
    _id: mid, _key: `!items!${mid}`, name: m.name, type: "objeto", img: localImage(m.img) || (exists(m.icon) ? m.icon : "icons/containers/bags/pack-leather-white-tan.webp"), folder: materialFolder(m.pasta), sort: k * 10,
    system: { quantidade: 1, valor: m.valor, descricao: m.descricao }, effects: [], flags: {}
  });
});

// ---------------------------------------------------------------------------------------------------- Grimórios
// One per spell: the GM drags it to the player's sheet and releases it, the player learns the spell from it
const GRIMOIRE_PRICE = { E: 200, D: 500, C: 1000, B: 2000, A: 4000, S: 8000 };
const grimorioDocs = [];
const grimFolders = new Map();
for (const m of read("magias.json").filter(m => !m.tecnica)) {
  const [arc] = ARCANOS[m.arcano] ?? ["Sem Arcano"];
  if (!grimFolders.has(arc)) {
    const fid = id(`folder:grimorios:${arc}`);
    grimFolders.set(arc, fid);
    grimorioDocs.push({ _id: fid, _key: `!folders!${fid}`, name: arc, type: "Item", folder: null, sorting: "a", sort: arcSort(m.arcano), color: null, flags: {} });
  }
  const gid = id(`grimorio:${m.name}`);
  grimorioDocs.push({
    _id: gid, _key: `!items!${gid}`, name: `Grimório: ${m.name}`, type: "objeto", folder: grimFolders.get(arc), sort: 0,
    img: exists("icons/sundries/books/book-embossed-jewel-silver-green.webp") ? "icons/sundries/books/book-embossed-jewel-silver-green.webp" : "icons/svg/book.svg",
    system: { quantidade: 1, grimorio: m.name, valor: m.dificuldade ? `${GRIMOIRE_PRICE[m.ranque] ?? 200} Zodia` : "50 Zodia",
      descricao: `Estudado, ensina a magia ${m.name} (${arc}${m.ranque ? `, ranque ${m.ranque}` : ""}). O mestre libera o aprendizado no cadeado do inventário.` },
    effects: [], flags: {}
  });
}

// ---------------------------------------------------------------------------------------------------- Legados
const legadoDocs = [];
const legadoFolders = new Map();
read("legados.json").forEach((l, i) => {
  if (!legadoFolders.has(l.grupo)) {
    const fid = id(`folder:legados:${l.grupo}`);
    legadoFolders.set(l.grupo, fid);
    legadoDocs.push({ _id: fid, _key: `!folders!${fid}`, name: l.grupo, type: "Item", folder: null, sorting: "m", sort: legadoFolders.size * 100, color: null, flags: {} });
  }
  const lid = id(`legado:${l.name}`);
  legadoDocs.push({
    _id: lid, _key: `!items!${lid}`, name: l.name, type: "legado", folder: legadoFolders.get(l.grupo), sort: i * 10,
    img: exists("icons/sundries/documents/document-sealed-brown-red.webp") ? "icons/sundries/documents/document-sealed-brown-red.webp" : "icons/svg/book.svg",
    system: { grupo: l.grupo, itens: l.itens, zodia: l.zodia ?? 0,
      descricao: [l.descricao, `Inventário inicial: ${[...l.itens, ...(l.zodia ? [`${l.zodia} Zodia`] : [])].join("; ")}.`, l.extras.length && `Extras: ${l.extras.join(" ")}`, l.notas].filter(Boolean).join("\n\n") },
    effects: [], flags: {}
  });
});

// ---------------------------------------------------------------------------------------------------- Técnicas de Mana nas fichas
// Mana Blade, Mana Crush, Mana Reach and Mana Shot are techniques (user's request, 2026-12-15): on the compendiums'
// sheets too, carrying the spell they cast
const manaArt = name => /^Mana (Blade|Crush|Reach|Shot)\b/i.test(String(name ?? ""));
for (const doc of [...bestiarioDocs, ...personagemDocs]) {
  for (const it of doc.items ?? []) {
    if ((it.type !== "magia") || !manaArt(it.name)) continue;
    const spell = it.system;
    it.type = "tecnica";
    it.system = { disciplina: "", chave: "", ranque: spell.ranque ?? "", tipo: "tecnica", custo: spell.custo ?? 0, recurso: "recurso", notas: "", descricao: spell.descricao ?? "" };
    it.flags = { ...(it.flags ?? {}), guerreirosmagicos: { ...(it.flags?.guerreirosmagicos ?? {}), magia: spell } };
  }
}

// ---------------------------------------------------------------------------------------------------- Itens
// Every consumable and equippable item in one list (user's request, 2026-12-15), to drag onto the sheets: the alchemy
// products (their recipes are read from module/alchemy.mjs), the Pedras dos Arcanos, the Anel do Comandante and the
// starting items of the legacies
const itemDocs = [];
const itemFolders = new Map();
const itemFolder = (key, name, parent, sort) => {
  if (itemFolders.has(key)) return itemFolders.get(key);
  const fid = id(`folder:itens:${key}`);
  itemFolders.set(key, fid);
  itemDocs.push({ _id: fid, _key: `!folders!${fid}`, name, type: "Item", folder: parent, sorting: "a", sort, color: null, flags: {} });
  return fid;
};
{
  const alchemySrc = fs.readFileSync(path.join(ROOT, "module", "alchemy.mjs"), "utf8");
  const literal = name => {
    const m = alchemySrc.match(new RegExp(`(?:export )?const ${name} = (\\{[\\s\\S]*?\\n\\});`));
    if (!m) throw new Error(`alchemy.mjs: ${name} não encontrado`);
    return Function(`return (${m[1]})`)();
  };
  const BOOKS = { kombucha: literal("KOMBUCHAS"), perfume: literal("PERFUMES"), bomba: literal("BOMBS"), toxico: literal("TOXINS"), revestimento: literal("COATINGS") };
  const EFFECT = literal("RECIPE_EFFECT"), USE = literal("USE_TEXT"), ICON = literal("CAT_ICON");
  const BOOK_NAME = { kombucha: "Kombuchas", perfume: "Perfumes", bomba: "Bombas", toxico: "Tóxicos", revestimento: "Revestimentos" };
  const LABEL = { toxico: "Tóxico", revestimento: "Revestimento" };
  const short = (cat, label) => (((cat === "perfume") || (cat === "bomba")) ? (b => b.charAt(0).toUpperCase() + b.slice(1))(label.replace(/^(Bomba|Perfume)(\s+d[aeo]s?)?\s+/i, "")) : label);
  const cons = itemFolder("consumiveis", "Consumíveis", null, 100);
  Object.entries(BOOKS).forEach(([cat, book], b) => {
    const fid = itemFolder(`alq:${cat}`, BOOK_NAME[cat], cons, (b + 1) * 10);
    Object.entries(book).forEach(([key, r], k) => {
      const name = `${LABEL[cat] ? `${LABEL[cat]}: ` : ""}${short(cat, r.label)}`;
      const iid = id(`item:alq:${cat}:${key}`);
      itemDocs.push({ _id: iid, _key: `!items!${iid}`, name, type: "objeto", img: ICON[cat], folder: fid, sort: k * 10,
        system: { quantidade: 1, valor: "", grimorio: "", descricao: `${EFFECT[cat]?.[key] ?? ""} ${USE[cat] ?? ""}`.trim() },
        effects: [], flags: { guerreirosmagicos: { alquimia: { cat, recipe: key, second: null } } } });
    });
  });
  const stones = itemFolder("pedras", "Pedras dos Arcanos", cons, 90);
  materiais.materiais.filter(m => m.pasta?.[0] === "Pedras dos Arcanos").forEach((m, k) => {
    const iid = id(`item:pedra:${m.name}`);
    itemDocs.push({ _id: iid, _key: `!items!${iid}`, name: m.name, type: "objeto", img: localImage(m.img) || (exists(m.icon) ? m.icon : "icons/commodities/gems/gem-faceted-round-white.webp"), folder: stones, sort: k * 10,
      system: { quantidade: 1, valor: m.valor, grimorio: "", descricao: m.descricao }, effects: [], flags: { guerreirosmagicos: { consumivel: true } } });
  });
  const equip = itemFolder("equipaveis", "Equipáveis", null, 200);
  const adornos = itemFolder("adornos", "Adornos", equip, 10);
  const ring = id("item:anel-do-comandante");
  itemDocs.push({ _id: ring, _key: `!items!${ring}`, name: "Anel do Comandante", type: "objeto", img: exists("icons/equipment/finger/ring-band-engraved-gold.webp") ? "icons/equipment/finger/ring-band-engraved-gold.webp" : "icons/svg/item-bag.svg", folder: adornos, sort: 0,
    system: { quantidade: 1, valor: "1500 Zodia", grimorio: "",
      descricao: "Adorno. Um anel de ouro gravado com o brasão de uma companhia de mercenários. Quem o usa recebe a passiva Comandante: pode reunir e comandar um Esquadrão (Reunir Esquadrão no HUD do token), como um Guerreiro Mágico. Pode ser dado a jogadores e a outras fichas; vale enquanto estiver no inventário." },
    effects: [], flags: { guerreirosmagicos: { comandante: true, consumivel: false } } });
  const { LEGACY_ITEM_TEXT } = await import(pathToFileURL(path.join(ROOT, "module", "legados-itens.mjs")).href);
  const legacyEquip = itemFolder("legado", "Equipamentos de Legado", equip, 20);
  for (const l of read("legados.json")) {
    const lf = itemFolder(`legado:${l.name}`, l.name, legacyEquip, 0);
    l.itens.forEach((name, k) => {
      const iid = id(`item:legado:${l.name}:${name}`);
      itemDocs.push({ _id: iid, _key: `!items!${iid}`, name, type: "objeto", img: "icons/containers/bags/pack-leather-white-tan.webp", folder: lf, sort: k * 10,
        system: { quantidade: 1, valor: "", grimorio: "", descricao: [LEGACY_ITEM_TEXT[name], `Item inicial do legado ${l.name}.`].filter(Boolean).join(" ") }, effects: [], flags: {} });
    });
  }
}

const counts = {
  itens: writePack("itens", itemDocs),
  bestiario: writePack("bestiario", bestiarioDocs),
  personagens: writePack("personagens", personagemDocs),
  mapas: writePack("mapas", mapaDocs),
  materiais: writePack("materiais", materialDocs),
  herancas: writePack("herancas", herancaDocs),
  regras: writePack("regras", journals),
  tabelas: writePack("tabelas", [table, tarotTable]),
  grimorios: writePack("grimorios", grimorioDocs),
  legados: writePack("legados", legadoDocs),
  magias: writePack("magias", magiaDocs),
  manobras: writePack("manobras", manobraDocs),
  armas: writePack("armas", armaDocs),
  frutos: writePack("frutos", frutoDocs),
  maestrias: writePack("maestrias", maestriaDocs)
};
if (REMOTE_MISSING.length) console.warn(`! ${REMOTE_MISSING.length} imagens ainda no Roll20: rode python -I tools/imagens.py <pasta>`);
console.log("fontes:", JSON.stringify(counts));

// ---------------------------------------------------------------------------------------------------- Compile
async function loadCli() {
  const candidates = [
    path.join(ROOT, "node_modules", "@foundryvtt", "foundryvtt-cli", "index.mjs"),
    path.resolve(ROOT, "..", "..", "Eternia", "eternia", "node_modules", "@foundryvtt", "foundryvtt-cli", "index.mjs")
  ];
  for (const c of candidates) if (fs.existsSync(c)) return import(pathToFileURL(c).href);
  throw new Error("@foundryvtt/foundryvtt-cli não encontrado: rode npm install");
}
const { compilePack } = await loadCli();
for (const pack of Object.keys(counts)) {
  const dest = path.join(DEST, pack);
  fs.rmSync(dest, { recursive: true, force: true });
  await compilePack(path.join(SRC, pack), dest, { recursive: true, log: false });
  console.log(`+ ${pack}`);
}
