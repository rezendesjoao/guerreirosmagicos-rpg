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

const counts = {
  herancas: writePack("herancas", herancaDocs),
  regras: writePack("regras", journals),
  tabelas: writePack("tabelas", [table])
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
