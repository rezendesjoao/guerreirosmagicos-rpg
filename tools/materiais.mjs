/**
 * The materials: the handouts exported to materiais.txt → src/data/materiais.json (the compendium Materiais,
 * tools/build.mjs) and the forge effects (`forja`) that module/weapons.mjs automates. Run it again only to recreate the
 * JSON from the export:
 *
 *   node tools/materiais.mjs [path/to/materiais.txt]
 *
 * The prices are ours (the GM asked for them: players rarely have more than 5,000 Zodia).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = process.argv[2] ?? path.resolve(ROOT, "..", "materiais.txt");
const OUT = path.join(ROOT, "src", "data", "materiais.json");
const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Zodia each unit costs; a missing name falls to its folder's price. */
const PRICES = {
  "Ovo de Podorna": 8, "Ovo Sáurico": 40, "Ovo de Basilisco": 250, "Ovo de Grifo": 400,
  "Leite Fresco": 5, "Leite Caprino": 10, "Creme Fresco": 12, "Coalhada": 8, "Manteiga Artesanal": 12, "Queijo Branco": 15, "Queijo Grão D'oro": 90, "Iogurte Artesanal": 10,
  "Couve Selvagem": 4, "Repolho Imperial": 10, "Sal em Pedra": 10, "Cana de Açúcar": 6, "Pimenta Rubra": 15, "Alho Perolado": 6, "Cebola de Prata": 8,
  "Cenoura-do-Campo": 3, "Raiz de Mandrágora": 350, "Beterraba Celeste": 10, "Nabo Escamado": 5, "Gengibre Bronze": 8,
  "Erva de Sangue": 20, "Erva Vital": 15, "Erva Tenebra": 30, "Lírio Escarlate": 60, "Névria": 60, "Nóxium": 90, "Delirium": 70, "Sifória": 100, "Baba de Cadáver": 80,
  "Quellcrista": 80, "Algodão Azul": 60, "Sarabí": 50, "Burnessa": 60, "Flynx": 50, "Verônica": 45, "Zenoa": 80, "Mussurana": 70,
  "Maçã": 3, "Pêzura": 8, "Sangaurora": 40, "Romavinha": 10, "Gramosela": 12, "Solpluma": 30, "Laranília": 12, "Aretana": 30, "Nevrana": 35, "Hidroperla": 35, "Garraselva": 35, "Melonana": 25,
  "Luzimbar": 900, "Véu de Naur": 1200, "Gildar Dourado": 2500, "Gildar Branco": 2500, "Sangrith": 900, "Miranthia": 900, "Manazú": 1000, "Liga Vulcânica": 700, "Mistralita": 800,
  "Aurefer": 60, "Virídeum": 150, "Copravel": 100, "Mitralis": 300,
  "Pergaminho de Pacto - Mímico": 1500, "Cogumelo Dourado": 60
};
const FOLDER_PRICES = { "Pedras dos Arcanos": 500 };
const FOLDER_ICONS = {
  "Pedras dos Arcanos": "icons/commodities/gems/gem-faceted-round-white.webp", "Ovos": "icons/consumables/eggs/egg-cracked-white.webp", "Mineração": "icons/commodities/stone/ore-pile-grey.webp"
};
const NAME_FIX = { "Laticíneos": "Laticínios", "Cana de Açucar": "Cana de Açúcar", "Agua-Marinha": "Água-Marinha", "Obsidiana Funebre": "Obsidiana Fúnebre" };
const FIXES = [[/recém ordenhado/g, "recém-ordenhado"], [/catalizadores/g, "catalisadores"], [/um um /g, "um "], [/Cinzentaso/g, "Cinzentas o"], [/materiais maiores/g, "materiais maiores"],
  [/um material maiores e pesadas/g, "materiais maiores e mais pesados"], [/ajudar a digestão/g, "ajudar na digestão"], [/venenos necrosante\b/g, "venenos necrosantes"], [/Sua pétalas/g, "Suas pétalas"], [/tbm/g, "também"], [/ {2,}/g, " "]];
const fix = s => FIXES.reduce((t, [a, b]) => t.replace(a, b), s);
const clean = s => fix(s.replace(/!\[\]\([^)]*\)/g, "").replace(/\*/g, "").replace(/\[([^[\]]+)\]/g, "$1").replace(/^-(?=\S)/gm, "- ").replace(/ ([,.;:])/g, "$1").replace(/["“] +/g, "“").replace(/ +["”]/g, "”").replace(/"([^"\n]+)"/g, "“$1”")).replace(/\n{2,}/g, "\n").trim();
const image = t => {
  const u = t.match(/!\[\]\(([^)]+)\)/)?.[1]?.replace("https://s3.amazonaws.com/files.d20.io/", "https://files.d20.io/") ?? "";
  return /\.(png|jpe?g|webp|gif)$/i.test(u) ? u : "";
};

const lines = fs.readFileSync(SOURCE, "utf8").replace(/^﻿/, "").replace(/\r/g, "").split("\n");
const blocks = [];
for (const line of lines) {
  const m = line.match(/^(#{2,4}) +(.+?)\s*$/);
  if (m) blocks.push({ level: m[1].length, name: NAME_FIX[m[2]] ?? m[2], lines: [] });
  else blocks.at(-1)?.lines.push(line);
}
const materiais = [], forja = [], notas = [], ignoradas = [], semPreco = [];
const stack = [];
const push = (name, pasta, img, text, extra = "") => {
  const price = PRICES[name] ?? FOLDER_PRICES[pasta[0]];
  if (price === undefined) semPreco.push(name);
  const valor = `${price ?? 10} Zodia`;
  materiais.push({ name, pasta, img, icon: FOLDER_ICONS[pasta[0]] ?? "icons/commodities/materials/bowl-powder-teal.webp", valor, descricao: [text, extra, `Valor: ${valor}.`].filter(Boolean).join("\n") });
};
blocks.forEach((b, i) => {
  while (stack.length && (stack.at(-1).level >= b.level)) stack.pop();
  const pasta = stack.map(s => s.name);
  const hasChildren = blocks[i + 1]?.level > b.level;
  const raw = b.lines.join("\n");
  if (hasChildren) { stack.push(b); return; }
  if (/^Copy of/.test(b.name)) { ignoradas.push(b.name); return; }
  if (b.name === "Pedras dos Arcanos") {
    for (const l of b.lines) if (/^-\s*\S/.test(l)) push(NAME_FIX[l.slice(1).trim()] ?? l.slice(1).trim(), [b.name], "", "Pedra que guarda a essência de um dos dez Arcanos.");
    return;
  }
  if (pasta.at(-1) === "Efeitos de Forja") {
    const [corpo, fonte = ""] = raw.split(/\*\*Fonte:\*\*/);
    forja.push({ nome: b.name, texto: clean(corpo).replace(new RegExp(`^${b.name}\\n`), ""), fonte: clean(fonte).replace(/\.$/, "") });
    return;
  }
  // "⚫": how much of a metal a weapon takes (a legend, not a material)
  if (!/\p{L}/u.test(b.name)) { notas.push(clean(raw)); return; }
  const [texto, gm = ""] = raw.split(/^> \*\*Notas do GM:\*\*/m);
  const note = clean(gm.replace(/^> ?/gm, ""));
  push(b.name, pasta, image(raw), clean(texto), note ? `Na forja: ${note.replace(/\n/g, " ")}` : "");
});

// Miranthia's forge effects are only written in the GM notes of the material
forja.push(
  { nome: "Maré Mágica", texto: "Depois de gastar Mana recebe +1 Deslumbramento.", fonte: "Armas forjadas com Miranthia", notaGM: true },
  { nome: "Hipnagogia", texto: "A primeira vez que cair abaixo de metade dos PEVs, recebe +3 Mana.", fonte: "Armas forjadas com Miranthia", notaGM: true },
  { nome: "Reservatório", texto: "A arma pode armazenar até 3 Mana do portador. Essa Mana pode ser recuperada posteriormente.", fonte: "Armas forjadas com Miranthia", notaGM: true }
);
fs.writeFileSync(OUT, `${JSON.stringify({ materiais, forja, notas }, null, 1)}\n`);

// Every ingredient of the alchemy must exist by its exact name
const alquimia = fs.readFileSync(path.join(ROOT, "module", "alchemy.mjs"), "utf8").match(/\["(\p{L}[\p{L} ]+)", \d+\]/gu)?.map(s => s.match(/"(.+?)"/)[1]) ?? [];
const missing = [...new Set(alquimia)].filter(n => !materiais.some(m => plain(m.name) === plain(n)));
console.log(`${materiais.length} materiais, ${forja.length} efeitos de forja →`, path.relative(ROOT, OUT), JSON.stringify({ ignoradas, semPreco, ingredientesSemMaterial: missing }));
