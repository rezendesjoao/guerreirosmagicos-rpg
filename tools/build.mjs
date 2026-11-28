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
    pages: ((j.name === "Armas") ? weaponPages() : j.pages).map((p, k) => {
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
      acerto: w.acerto, critico: w.critico, dano: w.dano, alcance: w.alcance, elemento: "fisico", efeitos: [], duasMaos: false, peso: "", valor: "", descricao: desc },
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
    system: { quantidade: 1, descricao: `${s.tipo === "danca" ? "Dança" : "Música"} — ${s.subtitulo}. ${s.efeito}${s.alcance ? ` Alcance ${s.alcance}.` : ""} Ler e aprender pede Maestria ${s.partitura} em Performática; depois, performe-a com qualquer foco de Performance.` },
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
    <p>Atacar com uma arma acima da sua nota não é proibido, mas o cartão do ataque avisa. As passivas e técnicas de uma disciplina só valem com arma daquela disciplina.</p>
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
  const NARRATIVE = { "Companheira": "narrativa", "Duas Mãos": "narrativa", "Leve": "narrativa", "Média": "narrativa", "Pesada": "narrativa",
    "Multiuso": "narrativa", "Munição Mágica": "narrativa", "Repulsora": "narrativa", "Canto da Colheita": "a colheita é narrativa", "Canto da Pedra": "a mineração é narrativa",
    "Montada": "a empunhadura é narrativa" };
  pages.push({ name: "Propriedades", html: `<p>O que cada propriedade faz. O sistema aplica todas sozinho ao atacar, causar dano, na manutenção e nas manobras, a não ser as marcadas como <em>narrativas</em> (a ficha não sabe em que mão está cada arma).</p><dl>${data.propriedades.map(p => `<dt><strong>${esc(p.name)}</strong>${NARRATIVE[p.name] ? ` <em>(${NARRATIVE[p.name]})</em>` : ""}</dt><dd>${p.texto.map(esc).join("<br>")}${p.notas.length ? `<br><em>Notas do mestre (valem no lugar do texto acima):</em> ${p.notas.map(esc).join(" ")}` : ""}</dd>`).join("")}</dl>` });
  return pages;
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
  const desc = [t.descricao, t.notas && `Notas do mestre: ${t.notas}`].filter(Boolean).join("\n\n") || "Texto ainda não escrito no handout.";
  maestriaDocs.push({
    _id: tid, _key: `!items!${tid}`, name: t.name, type: "tecnica", img: techIcon(t.disciplina), folder: rfid, sort: i * 10,
    system: { disciplina: t.disciplina, chave: t.chave, ranque: ["B", "C", "D", "E"].includes(t.ranque) ? t.ranque : "", tipo: t.tipo, custo: t.custo, recurso: t.recurso, notas: t.notas, descricao: desc },
    effects: [], flags: {}
  });
});

// The songs and dances of the Performática weapons go into the code (module/armas-data.mjs)
fs.writeFileSync(path.join(ROOT, "module", "armas-data.mjs"),
  `// Generated by tools/build.mjs from src/data/armas.json: do not edit by hand.
export default ${JSON.stringify({ songs: ARMAS["canções"] }, null, 1)};
`);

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
  frutos: writePack("frutos", frutoDocs),
  maestrias: writePack("maestrias", maestriaDocs)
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
