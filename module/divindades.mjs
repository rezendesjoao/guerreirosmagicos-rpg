/**
 * The deities of Granblue (and Belialluin, of Vastoblue): their texts, colours and runes (user's request, 2026-12-07).
 * - `DEITIES`: name, colour, epithets, domains, sacred symbol, description. Only Belialluin came with a full text from
 *   the user; the others hold what the books say of them (GM_Reborn, the Instituto's sheets, the materials).
 * - `runeSVG(key)`: the deity's rune, an inline SVG drawn from its personality and domains, in its colour.
 * - The Areia Divina is the party's (a world setting, `areiaGrupo`): spending it (`spendSand`) shows the rune of the
 *   spender's deity on the ground under the token, with a magic sound, for everyone (a socket broadcast).
 */
import { SYSTEM_ID } from "./config.mjs";
import { broadcast, onBroadcast, registerGMOp, gmOp } from "./effects.mjs";

const L = key => game.i18n.localize(key);
const F = (key, data) => game.i18n.format(key, data);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/* -------------------------------------------- */
/*  The deities                                 */
/* -------------------------------------------- */

export const DEITIES = {
  rhomir: {
    name: "Rhomir Odar", color: "#d62828", glow: "#ff8a5c",
    epithets: "o Grande Juiz, o Detentor da Espada de Fogo",
    domains: "Justiça, Honra, Fogo Sagrado e Liderança",
    symbol: "A espada de fogo sagrado",
    text: "<p>Senhor do panteão de Granblue, Rhomir Odar ascendeu com seus aliados e, depois dele, o Grande Sábio Morlai presenteou a humanidade com a magia e as armas. É o grande juiz, detentor da espada de fogo, cujo fogo dourado rechaça o profano. Com Benelavera e Mordecai forma o Triunvirato, a trindade divina dos humanos.</p><p>Seus servos seguem um caminho de honra e justiça. Sua liderança é feita de alianças e concessões, não de poder absoluto, o que Belialluin despreza.</p>"
  },
  benelavera: {
    name: "Benelavera", color: "#1e63d6", glow: "#7fb2ff",
    epithets: "a Senhora dos Mananciais",
    domains: "Amor, Bondade, Cura e as Águas que correm",
    symbol: "A Flor da Serenidade sobre as águas",
    text: "<p>Parte do Triunvirato, a trindade divina dos humanos, ao lado de Rhomir Odar e Mordecai. Favorece os mananciais e os rios, onde floresce a Essência da Serenidade, cuja floração anuncia o Festival da Primavera Anil, a época máxima de celebração do amor.</p><p>Sua bondade é sua força, e é justamente o que Belialluin vê como uma fraqueza a ser explorada. Seus devotos se dedicam a cuidar dos feridos e dos que sofrem.</p>"
  },
  mordecai: {
    name: "Mordecai", color: "#16161c", glow: "#9b8cff",
    epithets: "o Silencioso",
    domains: "Silêncio, Segredos e Sabedoria",
    symbol: "O olho que se fecha",
    text: "<p>O terceiro deus do Triunvirato, a trindade divina dos humanos, com Rhomir Odar e Benelavera. Dos três, é o que fala menos: sua face é o silêncio, e seus devotos guardam o que sabem. Há quem diga que algumas linhagens carregam seu sangue divino.</p>"
  },
  gloandi: {
    name: "Gloandi", color: "#d4a017", glow: "#ffe08a",
    epithets: "a Dragonesa Imperial, Dragão-Rei",
    domains: "Dragões, Soberania, Equilíbrio e Força",
    symbol: "O olho do dragão",
    text: "<p>Um dos Dragões-Reis, ao lado de Duplemar e Forbranir: uma dragonesa imperial, forte e poderosa, de olhos de soberania ancestral. Reteve seu dom aos humanos, prometendo concedê-lo só quando empunhassem armas e magia com o equilíbrio que a sabedoria exige. Padroeira dos Dracun Squama.</p><p>Sua natureza é dupla: a dominação do forte sobre o fraco e a proteção do fraco pelo forte. Para Belialluin, seu grito é só o som de um ser que precisa ser domado.</p>"
  },
  okagi: {
    name: "Okagi", color: "#dfe6ee", glow: "#ffffff",
    epithets: "o Senhor das Feras, e sua Dama Branca",
    domains: "Feras, Pureza, Lealdade e a Caça",
    symbol: "As garras sob a lua branca",
    text: "<p>O Senhor das Feras e da Pureza, que caminha com sua Dama Branca. Pelagens brancas entre as feras são tidas como sinal de sua bênção direta, e a lealdade inabalável e silenciosa é o reflexo de sua natureza. Padroeiro das Feras.</p>"
  },
  leharim: {
    name: "Leharim", color: "#7a5230", glow: "#e0b07a",
    epithets: "o Carvalho Antigo",
    domains: "Natureza, Raízes, Tradição e os Ta-Ur",
    symbol: "A galhada do carvalho",
    text: "<p>Divindade cultuada pelos Ta-Ur, a linhagem em que o humano e o animal se encontram. Seus símbolos e lendas são estudados no Conhecimento religioso de Granblue, e seus servos são recomendados às artes da Fé que invocam a forma selvagem.</p>"
  },
  aaas: {
    name: "Aaas", color: "#2e9e4f", glow: "#8df0a8",
    epithets: "a Senhora das Névoas",
    domains: "Névoas, Memória, Mistério e as Provas",
    symbol: "A espiral na névoa",
    text: "<p>Senhora das névoas de Aaas, onde fica Aaasimundia, terra das Provas, em que só a memória precisa guia o caminho. Seus servos são recomendados às artes da Fé ao lado dos de Okagi e de Mordecai.</p>"
  },
  belialluin: {
    name: "Belialluin", color: "#3d1361", glow: "#b77dff",
    epithets: "o Juiz Sombrio, o Rei do Vazio, o Executor do Destino",
    domains: "Vazio, Obsessão, Ambição, Destino e Subserviência",
    symbol: "Uma espada cerimonial com lâmina negra e um olho de safira incrustado no punho",
    flower: "Orquídea Negra. Uma flor rara que floresce apenas em ambientes onde a luz não pode alcançá-la; suas pétalas escuras e delicadas são um lembrete da beleza que existe na completa ausência de luz.",
    text: `<p>O Soberano da Ordem de Vastoblue, Belialluin é a única divindade de seu panteão. Ele ascendeu ao poder subjugando e eliminando seus rivais divinos, não através do caos, mas de um julgamento frio e final. Sua palavra é a lei, e ele acredita que a única verdade que importa é a que ele próprio decreta. Ele vê o panteão de Granblue como um grupo caótico e sentimental, e seu objetivo é impor sua ordem absoluta sobre eles, purificando este novo mundo com sua visão de perfeição.</p>
<p>A voz de Belialluin não é um trovão, mas um sussurro gelado que corta as névoas de Aaas; o grito de Gloandi é apenas o som de um ser que precisa ser domado, e a bondade de Benelavera é uma fraqueza que será explorada. Ele considera a liderança de Rhomir Odar uma farsa, uma liderança baseada em concessões, não em poder absoluto.</p>
<p>Belialluin não possui seguidores no sentido de devoção; ele possui súditos que se curvam a ele por medo ou por um desejo implacável por poder. Ele vê a ambição como a única virtude e a lealdade como uma ferramenta, não um sentimento. Para ele, as emoções, como o amor que sua filha Desiree tanto busca, são meras distrações que desviam os seres de seu verdadeiro potencial. Ele é o patrono da ordem pura e da justiça fria, e sua palavra é a lei final.</p>`,
    avatar: "Sua forma preferida é a de um Daemon imponente, como mostrado em sua carta sagrada. Ele é um ser majestoso, com pele púrpura e grandes chifres que se curvam para trás. Veste um manto escuro adornado com ouro e sua espada cerimonial, com um olho de safira em seu punho, está sempre em suas mãos, simbolizando seu poder como juiz. Ele se manifesta em Granblue desta forma para mostrar sua força, desprezando a ideia de se disfarçar, pois acredita que sua presença deve inspirar medo e total submissão."
  }
};

/** The names, in the order of the lists. */
export const GOD_NAMES = Object.values(DEITIES).map(d => d.name);

/** The key of a deity from what is written on a sheet ("Leharin", "rhomir odar"…), or null. */
export function deityKey(name) {
  const p = plain(name);
  if (!p) return null;
  if (/lehari[nm]/.test(p)) return "leharim";
  if (/belial/.test(p)) return "belialluin";
  if (/okag[ei]/.test(p)) return "okagi";
  return Object.keys(DEITIES).find(k => p.includes(k) || p === plain(DEITIES[k].name)) ?? null;
}

/** The deities of a sheet, one or two (user's rule, 2026-12-21): the names as written, and their keys. */
/** What was written in one field, split when it names more than one deity ("Gloandi e Okagi", "Benelavera / Mordecai"). */
export const splitDeities = text => String(text ?? "").replace(/^\s*trindade\s*\((.*)\)\s*$/i, "$1").split(/\s*[/,;&+]\s*|\s+e\s+/i).map(s => s.trim()).filter(s => s && !/^(nenhum[ae]?|—|-)$/i.test(s));
export const deityNames = actor => ["divindade", "divindade2"].flatMap(k => splitDeities(actor?.system?.details?.[k]))
  .map(n => DEITIES[deityKey(n)]?.name ?? n).filter((n, i, all) => all.indexOf(n) === i);
export const deityKeys = actor => deityNames(actor).map(deityKey).filter(Boolean);

/* -------------------------------------------- */
/*  The runes                                   */
/* -------------------------------------------- */

/** The glyph of each deity (viewBox −50…50), drawn inside the common sigil frame. */
const GLYPHS = {
  // Justice and the sword of fire: a sword with a flame for a tip over the beam of a balance
  rhomir: `<path d="M0 -26 L0 30 M-13 12 L13 12 M-7 30 L7 30"/><path d="M-9 -14 Q-10 -28 0 -38 Q10 -28 9 -14 Q4 -20 0 -16 Q-4 -20 -9 -14 Z"/><path d="M-30 -2 L30 -2 M-30 -2 L-35 10 L-25 10 Z M30 -2 L25 10 L35 10 Z"/>`,
  // Love, kindness and the running waters: a heart over three waves, a drop inside
  benelavera: `<path d="M0 8 C-30 -12 -20 -38 0 -22 C20 -38 30 -12 0 8 Z"/><path d="M0 -14 Q-5 -6 0 -2 Q5 -6 0 -14 Z"/><path d="M-28 18 q7 -6 14 0 t14 0 t14 0 t14 0 M-22 28 q5.5 -5 11 0 t11 0 t11 0 t11 0"/>`,
  // Silence: the eye that closes, a seal above and below
  mordecai: `<path d="M-30 0 Q0 22 30 0 M-30 0 L30 0"/><path d="M-8 10 L-11 17 M0 12 L0 20 M8 10 L11 17"/><path d="M0 -36 L9 -24 L0 -12 L-9 -24 Z M0 -6 L0 -12"/><circle cx="0" cy="32" r="3"/>`,
  // The dragon's eye: a slit in an almond, horns of sovereignty, the scales below
  gloandi: `<path d="M-30 0 Q0 -26 30 0 Q0 26 -30 0 Z"/><path d="M0 -15 Q6 0 0 15 Q-6 0 0 -15 Z"/><path d="M-20 -12 Q-26 -26 -36 -30 M20 -12 Q26 -26 36 -30"/><path d="M-12 26 l6 6 l6 -6 l6 6 l6 -6"/>`,
  // The beasts and the White Lady: three claw marks under a crescent
  okagi: `<path d="M-15 -36 A20 20 0 1 0 15 -36 A15 15 0 1 1 -15 -36 Z"/><path d="M-18 -4 Q-14 14 -10 32 M-2 -8 Q0 12 2 34 M14 -4 Q14 14 12 32"/>`,
  // The old oak and the Ta-Ur: a trunk branching into antlers, with roots
  leharim: `<path d="M0 34 L0 -8 M0 -8 L-18 -30 M-11 -21 L-26 -20 M0 -8 L18 -30 M11 -21 L26 -20 M0 8 L-15 -2 M0 8 L15 -2 M0 34 L-13 26 M0 34 L13 26 M-6 34 L6 34"/>`,
  // The mists and the memory: a spiral over drifting mist
  aaas: `<path d="M2 -8 a4 4 0 1 0 -4 4 a9 9 0 1 0 9 -9 a14 14 0 1 0 -14 14 a19 19 0 0 0 19 -19"/><path d="M-30 24 Q-15 18 0 24 T30 24 M-22 33 Q-10 28 2 33 T24 33"/>`,
  // The void and the final judgment: a ceremonial sword pointing down, the sapphire eye on its hilt, horns behind it
  belialluin: `<path d="M0 -16 L0 26 M-5 22 L0 36 L5 22 M-16 -14 L16 -14"/><path d="M-12 -27 Q0 -38 12 -27 Q0 -16 -12 -27 Z"/><circle cx="0" cy="-27" r="3.2" class="fill"/><path d="M-16 -14 Q-32 -24 -24 -42 M16 -14 Q32 -24 24 -42"/>`
};

/** The rune of a deity as an SVG string (`size` in px; `frame` false for the bare glyph). */
export function runeSVG(key, { size = 64, frame = true } = {}) {
  const d = DEITIES[key];
  if (!d) return "";
  const dash = (key === "belialluin") ? ` stroke-dasharray="26 7"` : "";
  const ticks = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    return `M${(c * 40).toFixed(1)} ${(s * 40).toFixed(1)} L${(c * 46).toFixed(1)} ${(s * 46).toFixed(1)}`;
  }).join(" ");
  const ring = frame ? `<circle r="44" stroke-width="3"${dash}/><circle r="37" stroke-width="1.4" opacity=".55"/><path d="${ticks}" stroke-width="2"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-50 -50 100 100" width="${size}" height="${size}" class="gm-rune gm-rune--${key}">
    <defs><filter id="gm-glow-${key}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
    <g fill="none" stroke="${d.color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" filter="url(#gm-glow-${key})">
      <g stroke="${d.glow}" stroke-opacity=".45" stroke-width="7">${ring}${GLYPHS[key]}</g>
      ${ring}${GLYPHS[key].replace('class="fill"', `fill="${d.color}"`)}
    </g></svg>`;
}

/** What the deity choice shows: name, epithets, domains, symbol, rune and text. */
export function deityCard(key) {
  const d = DEITIES[key];
  if (!d) return null;
  return { key, name: d.name, color: d.color, epithets: d.epithets, domains: d.domains, symbol: d.symbol, flower: d.flower ?? "", text: d.text, avatar: d.avatar ?? "", rune: runeSVG(key, { size: 96 }) };
}

/** A short tooltip of a deity (for lists). */
export const deityTip = key => {
  const d = DEITIES[key];
  return d ? `${d.name} — ${d.epithets}. ${L("GM.Deity.domains")}: ${d.domains}.` : "";
};

/* -------------------------------------------- */
/*  The Areia Divina of the party               */
/* -------------------------------------------- */

const SOUND = `systems/${SYSTEM_ID}/assets/sons/milagre.wav`;

export const sandPool = () => {
  const v = game.settings.get(SYSTEM_ID, "areiaGrupo") ?? {};
  return { value: Math.max(0, Number(v.value) || 0), max: Math.max(0, Number(v.max) || 0) };
};
/** Only the GM writes the setting (players go through the socket). */
const setPool = data => game.settings.set(SYSTEM_ID, "areiaGrupo", { ...sandPool(), ...data });
export const setSandPool = data => (game.user.isGM ? setPool(data) : null);
/** Fim de cena: the Areia Divina back to its maximum. */
export const refillSand = () => (game.user.isGM ? setPool({ value: sandPool().max }) : null);

/** Spend Areia Divina (asks how much and for what), then the miracle for everyone. */
export async function spendSand(actor) {
  const pool = sandPool();
  if (pool.value <= 0) return ui.notifications.warn(L("GM.Areia.empty"));
  // With two deities, the sheet says whose miracle it is
  const keys = deityKeys(actor);
  const key = keys[0] ?? null;
  const pick = (keys.length > 1) ? `<div class="form-group"><label>${L("GM.Details.divindade")}</label><select name="god">${keys.map(k => `<option value="${k}">${esc(DEITIES[k].name)}</option>`).join("")}</select></div>` : "";
  const content = `<div class="form-group"><label>${L("GM.Areia.howMany")}</label><input type="number" name="n" value="1" min="1" max="${pool.value}" autofocus></div>
    ${pick}
    <div class="form-group"><label>${L("GM.Areia.why")}</label><input type="text" name="why" placeholder="${esc(L("GM.Areia.whyHint"))}"></div>
    <p class="hint">${F("GM.Areia.left", { n: pool.value, max: pool.max })}${key ? "" : ` ${L("GM.Areia.noDeity")}`}</p>`;
  const data = await foundry.applications.api.DialogV2.prompt({ classes: ["guerreirosmagicos", "gm-dialog"],
    window: { title: L("GM.Areia.spend"), icon: "fa-solid fa-hourglass-half" }, content,
    ok: { label: L("GM.Areia.spend"), callback: (event, button) => ({ n: Number(button.form.elements.n.value) || 1, why: button.form.elements.why.value, god: button.form.elements.god?.value ?? key }) },
    rejectClose: false
  }).catch(() => null);
  if (!data) return null;
  const n = Math.max(1, Math.min(pool.value, Math.floor(data.n)));
  const token = actor ? (canvas.tokens?.controlled.find(t => t.actor === actor) ?? actor.getActiveTokens()[0]) : null;
  return gmOp("spendSand", { actorUuid: actor?.uuid ?? null, tokenUuid: token?.document?.uuid ?? null, n, why: String(data.why ?? "").slice(0, 200), key: data.god ?? null });
}

/** The GM's side: take it from the pool, tell the chat, show the miracle everywhere. */
async function gmSpendSand({ actorUuid, tokenUuid, n, why, key }) {
  const pool = sandPool();
  if (pool.value < n) return;
  await setPool({ value: pool.value - n });
  const actor = actorUuid ? await fromUuid(actorUuid) : null;
  const d = DEITIES[key];
  await ChatMessage.create({
    speaker: actor ? ChatMessage.getSpeaker({ actor }) : undefined,
    content: `<div class="gm-card gm-card--milagre" style="--deity:${d?.color ?? "#d9b54a"}">
      <header>${key ? `<span class="gm-card__rune">${runeSVG(key, { size: 44 })}</span>` : ""}<div><small>${L("GM.Areia.label")}</small><h3>${L("GM.Areia.miracle")}</h3></div></header>
      <p>${F("GM.Areia.spent", { name: `<strong>${esc(actor?.name ?? "—")}</strong>`, n, god: d ? esc(d.name) : L("GM.Areia.theGods") })}</p>
      ${why ? `<p class="gm-card__why">“${esc(why)}”</p>` : ""}
      <p class="gm-reach">${F("GM.Areia.left", { n: pool.value - n, max: pool.max })}</p>
    </div>`
  });
  broadcast("miracle", { tokenUuid, key });
}

/* -------------------------------------------- */
/*  The miracle on the ground                   */
/* -------------------------------------------- */

/** Textures of the runes, rasterized once per client. */
const textures = new Map();
async function runeTexture(key) {
  if (textures.has(key)) return textures.get(key);
  const svg = runeSVG(key, { size: 512 });
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  c.getContext("2d").drawImage(img, 0, 0, 512, 512);
  const tex = PIXI.Texture.from(c);
  textures.set(key, tex);
  return tex;
}

/** The rune grows out of the ground under the token, turns, glows and fades; the sound plays. */
async function showMiracle({ tokenUuid, key }) {
  foundry.audio.AudioHelper.play({ src: SOUND, volume: 0.8, autoplay: true, loop: false }, false);
  if (!canvas?.ready || !key || !DEITIES[key]) return;
  const doc = tokenUuid ? fromUuidSync(tokenUuid) : null;
  const token = doc?.object;
  if (!token || (doc.parent !== canvas.scene)) return;
  const tex = await runeTexture(key);
  const grid = canvas.dimensions.size;
  const side = Math.max(doc.width, doc.height) * grid * 2.6;
  const box = new PIXI.Container();
  box.elevation = doc.elevation ?? 0;
  box.sortLayer = 650;
  box.sort = -1;
  box.position.set(token.center.x, token.center.y);
  const glow = new PIXI.Sprite(tex);
  const rune = new PIXI.Sprite(tex);
  for (const s of [glow, rune]) {
    s.anchor.set(0.5);
    s.width = s.height = side;
  }
  glow.blendMode = PIXI.BLEND_MODES.ADD;
  glow.scale.set(glow.scale.x * 1.08);
  glow.tint = Number(`0x${DEITIES[key].glow.slice(1)}`);
  box.addChild(glow, rune);
  box.alpha = 0;
  box.scale.set(0.35);
  canvas.primary.addChild(box);
  canvas.primary.sortDirty = true;
  const T = 4200;
  const start = performance.now();
  const tick = () => {
    const t = (performance.now() - start) / T;
    if (t >= 1 || box.destroyed) {
      canvas.app.ticker.remove(tick);
      if (!box.destroyed) box.destroy({ children: true, texture: false });
      return;
    }
    const grow = Math.min(1, t / 0.18);
    box.scale.set(0.35 + 0.65 * (1 - (1 - grow) ** 3));
    box.alpha = (t < 0.18) ? grow : ((t > 0.72) ? (1 - t) / 0.28 : 1);
    box.rotation = t * 0.6;
    glow.alpha = 0.55 + 0.45 * Math.sin(t * Math.PI * 7);
    glow.rotation = -t * 1.4;
  };
  canvas.app.ticker.add(tick);
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

/** Call during the `init` hook. */
export function registerDeities() {
  game.settings.register(SYSTEM_ID, "areiaGrupo", {
    name: "GM.Areia.label", scope: "world", config: false, type: Object, default: { value: 0, max: 0 },
    onChange: () => {
      for (const app of foundry.applications.instances.values()) if (app.actor?.type === "character" && app.rendered && app.tabGroups?.primary === "inventario") app.render();
    }
  });
  registerGMOp("spendSand", gmSpendSand);
  onBroadcast("miracle", showMiracle);
}
