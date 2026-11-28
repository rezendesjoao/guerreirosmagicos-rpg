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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "src", "data");
const SRC = path.join(ROOT, "src", "packs");
const DEST = path.join(ROOT, "packs");
const read = name => JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8"));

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

// ---------------------------------------------------------------------------------------------------- Regras
const journals = read("regras.json").map((j, i) => {
  const jid = id(`journal:${j.name}`);
  return {
    _id: jid, _key: `!journal!${jid}`, name: j.name, folder: null, sort: (i + 1) * 1000, flags: {},
    pages: j.pages.map((p, k) => {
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
const ARCANOS = {
  sol: ["Sol", "Cósmica"], lua: ["Lua", "Cósmica"], estrela: ["Estrela", "Cósmica"],
  ceu: ["Céu", "Criação"], agua: ["Água", "Criação"], terra: ["Terra", "Criação"],
  ruina: ["Ruína", "Energia"], cura: ["Cura", "Energia"], protecao: ["Proteção", "Energia"], proibida: ["Proibida", "Proibida"]
};
const magiaDocs = [];
const folders = new Map();
const folder = (key, name, parent, sort) => {
  if (folders.has(key)) return folders.get(key);
  const fid = id(`folder:magias:${key}`);
  folders.set(key, fid);
  magiaDocs.push({ _id: fid, _key: `!folders!${fid}`, name, type: "Item", folder: parent, sorting: "a", sort, color: null, flags: {} });
  return fid;
};
const DISC_ORDER = ["Energia", "Criação", "Cósmica", "Proibida"];
for (const m of read("magias.json")) {
  const [arcLabel, disc] = ARCANOS[m.arcano] ?? ["Sem Arcano", "Outras"];
  const dfid = folder(`d:${disc}`, disc, null, (DISC_ORDER.indexOf(disc) + 1) * 1000);
  const afid = folder(`a:${m.arcano}`, arcLabel, dfid, 0);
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

// Weapons: a folder per rank
const WEAPON_ICONS = { "Adaga": "icons/weapons/daggers/dagger-straight-blue.webp", "Espada Longa": "icons/weapons/swords/sword-guard-blue.webp",
  "Lança": "icons/weapons/polearms/spear-flared-blue.webp", "Clava": "icons/weapons/clubs/club-banded-brown.webp" };
const armaDocs = [];
const rankFolder = new Map();
for (const w of read("armas.json")) {
  if (!rankFolder.has(w.ranque)) {
    const fid = id(`folder:armas:${w.ranque}`);
    rankFolder.set(w.ranque, fid);
    armaDocs.push({ _id: fid, _key: `!folders!${fid}`, name: `Ranque ${w.ranque}`, type: "Item", folder: null, sorting: "a", sort: "FEDCBAS".indexOf(w.ranque) * 1000, color: null, flags: {} });
  }
  const wid = id(`arma:${w.name}`);
  const icon = WEAPON_ICONS[w.name];
  armaDocs.push({
    _id: wid, _key: `!items!${wid}`, name: w.name, type: "arma", img: (icon && exists(icon)) ? icon : "icons/weapons/swords/sword-guard-blue.webp",
    folder: rankFolder.get(w.ranque), sort: 0,
    system: { ranque: w.ranque, tipo: w.tipo, categoria: w.categoria, propriedades: w.propriedades, evolucao: w.evolucao, materiais: w.materiais,
      acerto: w.acerto, critico: w.critico, dano: w.dano, alcance: w.alcance, elemento: w.elemento ?? "fisico", efeitos: w.efeitos ?? [], peso: "", valor: "", descricao: "" },
    effects: [], flags: {}
  });
}

// Milestone fruits
const FRUITS = [
  ["Fruto do Vigor", "fisico", "icons/consumables/fruit/apple-ripe-red.webp", "Comido num marco da campanha, dá 1 ponto para os atributos físicos."],
  ["Fruto da Mente", "mental", "icons/consumables/fruit/berry-shiny-leaf-blue-teal.webp", "Comido num marco da campanha, dá 1 ponto para os atributos mentais."],
  ["Fruto Prismático", "livre", "icons/consumables/fruit/apple-glowing-green.webp", "Comido num marco da campanha, dá 1 ponto livre, para atributos físicos ou mentais."]
];
const frutoDocs = FRUITS.map(([name, ponto, img, text]) => {
  const fid = id(`fruto:${ponto}`);
  return { _id: fid, _key: `!items!${fid}`, name, type: "fruto", img: exists(img) ? img : "icons/consumables/fruit/apple-glowing-green.webp", folder: null, sort: 0,
    system: { ponto, descricao: text }, effects: [], flags: {} };
});

// The effects with stacks go into the code (module/efeitos-data.mjs): the status effects are registered at init
const efeitos = read("efeitos.json");
for (const e of efeitos.efeitos) if (!exists(e.icon)) e.icon = "icons/svg/aura.svg";
fs.writeFileSync(path.join(ROOT, "module", "efeitos-data.mjs"),
  `// Generated by tools/build.mjs from src/data/efeitos.json: do not edit by hand.\nexport default ${JSON.stringify(efeitos, null, 1)};\n`);

const counts = {
  herancas: writePack("herancas", herancaDocs),
  regras: writePack("regras", journals),
  tabelas: writePack("tabelas", [table]),
  magias: writePack("magias", magiaDocs),
  manobras: writePack("manobras", manobraDocs),
  armas: writePack("armas", armaDocs),
  frutos: writePack("frutos", frutoDocs)
};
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
