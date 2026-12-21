/**
 * The machinery the spells stand on (module/spells.mjs holds what each spell does):
 * - Cast: one resolution of a spell — the caster, its token, the critical of the Disciplina test, the rolls (with the
 *   caster's attributes, +1 per 5 Mana, the Folkas' threads, the Vathal's amplification, doubled on a critical), and
 *   the pipelines of effects.mjs (damage, healing, barrier, effects with the resistance test) aimed at tokens.
 * - The grid: cells, areas around a token (an N×N area is the block of cells within floor(N/2), at least 1, of it),
 *   cones and lines from the caster, the first token on a path, picking a cell or a direction.
 * - Zones: areas that stay on the scene (a wall of fire, a pool of acid, a glyph, a fog…), kept in the scene's flags
 *   with a Drawing to show them; they act at the start of every round, when a token walks into them and when they end.
 * - Summons: actors made for the scene (a stalagmite, a soldier, an orb of blood…), removed when they fall or expire.
 * - Marks: what a spell leaves on a character (`flags.guerreirosmagicos.magia.<key>`), with an end round.
 * Everything that creates or removes documents runs on the active GM (gmOp).
 */
import { ARCANO_COLORS, SYSTEM_ID } from "./config.mjs";
import { effectStacks } from "./data.mjs";
import { EFFECTS, applyBarrier, applyDamage, applyEffect, applyHealing, gmOp, push, registerGMOp, report, setStacks, spendMana, write } from "./effects.mjs";
import { actorOfToken, attributeValue, isCritHit, moreDice, reachOf, resolveFormula, targetBlock, tokenOfActor } from "./rolls.mjs";
import { allies, cellsOf, foes, pushAway, squares, tokensOf } from "./grid.mjs";
import { dangerSense, easeExtra } from "./monstros-data.mjs";

export const L = key => game.i18n.localize(key);
export const F = (key, data) => game.i18n.format(key, data);
export const escape = s => foundry.utils.escapeHTML(String(s ?? ""));
export const who = actor => `<strong>${escape(actor?.name ?? "—")}</strong>`;
export const plain = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
export const random = list => list[Math.floor(Math.random() * list.length)];
export const round = () => game.combat?.started ? game.combat.round : 0;
export const has = (actor, id) => effectStacks(actor)[id] ?? 0;

/* -------------------------------------------- */
/*  Who a creature is                           */
/* -------------------------------------------- */

const HERITAGES = ["morleniano", "dracun squama", "folkas", "deva", "tita", "marebito", "eranko", "vathal", "ta-ur"];
/** The heritage: its item, or (a creature) the one its type names. */
const heritageOf = actor => {
  const own = plain(actor?.items?.find(i => i.type === "heranca")?.name ?? actor?.items?.find(i => i.type === "linhagem")?.system.heranca ?? "");
  if (own) return own;
  const tipo = typeText(actor);
  return HERITAGES.find(h => tipo.includes(h)) ?? "";
};
const typeText = actor => plain(actor?.system?.details?.tipo ?? "");

/** The kinds of creature the spells care about, from the "Tipo" of the sheet and the heritage. */
export const kind = {
  undead: a => /morto/.test(typeText(a)) || !!a?.getFlag?.(SYSTEM_ID, "magia")?.zumbi,
  construct: a => /construto|golem|autômato|automato/.test(typeText(a)),
  beast: a => /besta|fera|animal/.test(typeText(a)),
  demon: a => /demonio|demon|daemon/.test(typeText(a)),
  spirit: a => /espirito|etere|fantasma/.test(typeText(a)),
  reptile: a => /reptil|dragao/.test(typeText(a)) || (heritageOf(a) === "dracun squama"),
  holy: a => /sagrad|celestial/.test(typeText(a)) || (heritageOf(a) === "deva"),
  furred: a => /pel[oa]|pelagem|\bla\b|plum/.test(typeText(a)) || ["eranko", "ta-ur"].includes(heritageOf(a)) || /talvar/.test(typeText(a)),
  pagan: a => ["folkas", "marebito"].includes(heritageOf(a)),
  marebito: a => heritageOf(a) === "marebito",
  morleniano: a => heritageOf(a) === "morleniano",
  dracun: a => heritageOf(a) === "dracun squama",
  eranko: a => heritageOf(a) === "eranko",
  flying: a => !!has(a, "voador") || /voador/.test(typeText(a)),
  fearless: a => /destemid|imune a medo|construto|sem medo/.test(typeText(a)),
  /** Elite, Boss or above. */
  elite: a => !!has(a, "elite") || !!has(a, "boss") || /elite|boss|chefe|lendari/.test(typeText(a)),
  boss: a => !!has(a, "boss") || /boss|chefe|lendari/.test(typeText(a)),
  /** A summoned object (stalagmite, wall, pyramid, totem). */
  object: a => !!a?.getFlag?.(SYSTEM_ID, "summon")?.object || ["cimelio", "mimico"].includes(a?.getFlag?.(SYSTEM_ID, "unidade"))
};
export const sameHeritage = (a, b) => !!heritageOf(a) && (heritageOf(a) === heritageOf(b));

/** Is it night on this scene (darkness half or more)? */
export const isNight = () => (canvas?.scene?.environment?.darknessLevel ?? canvas?.scene?.darkness ?? 0) >= 0.5;
/** Is it raining on this scene? */
export const isRaining = () => /rain|chuva|storm|tempest/i.test(canvas?.scene?.weather ?? "");

/* -------------------------------------------- */
/*  The grid                                    */
/* -------------------------------------------- */

const size = () => canvas.grid.size;
export const sceneTokens = () => (canvas?.scene?.tokens?.contents ?? []).filter(t => actorOfToken(t));
/** The top-left cell of a token. */
export const cellOf = tok => { const c = cellsOf(tok); return { c: c.c0, r: c.r0 }; };
/** The cell of a point in pixels. */
export const cellAt = p => ({ c: Math.floor(p.x / size()), r: Math.floor(p.y / size()) });
/** Does a token cover one of these cells? (cells: [{c, r}]) */
export function covers(tok, cells, at = null) {
  const A = cellsOf(tok, at?.x ?? tok.x, at?.y ?? tok.y);
  return cells.some(({ c, r }) => (c >= A.c0) && (c <= A.c1) && (r >= A.r0) && (r <= A.r1));
}
/** The cells of a rectangle. */
export const rectCells = ({ c0, r0, w, h }) => Array.from({ length: w * h }, (_, i) => ({ c: c0 + (i % w), r: r0 + Math.floor(i / w) }));
/** Chebyshev distance in cells between two tokens (0 = overlapping, 1 = touching, corners included). */
export function chebyshev(a, b) {
  const A = cellsOf(a);
  const B = cellsOf(b);
  const g = (a0, a1, b0, b1) => Math.max(0, b0 - a1, a0 - b1);
  return Math.max(g(A.c0, A.c1, B.c0, B.c1), g(A.r0, A.r1, B.r0, B.r1));
}
/** The radius of an "N×N area around" something. */
export const boxRadius = n => Math.max(1, Math.floor(n / 2));
/** The rectangle of an N×N area around a token. */
export function boxAround(tok, n) {
  const A = cellsOf(tok);
  const r = boxRadius(n);
  return { c0: A.c0 - r, r0: A.r0 - r, w: (A.c1 - A.c0) + 1 + (2 * r), h: (A.r1 - A.r0) + 1 + (2 * r) };
}
/** The rectangle of an N×N area around a cell. */
export function boxAt({ c, r }, n) {
  const k = boxRadius(n);
  return { c0: c - k, r0: r - k, w: (2 * k) + 1, h: (2 * k) + 1 };
}
/** The direction (a unit step) from one token or cell toward another. */
export function dirTo(from, to) {
  const a = from.c !== undefined ? from : cellOf(from);
  const b = to.c !== undefined ? to : cellOf(to);
  const dx = b.c - a.c;
  const dy = b.r - a.r;
  if (!dx && !dy) return { dx: 0, dy: 1 };
  return (Math.abs(dx) >= Math.abs(dy)) ? { dx: Math.sign(dx), dy: 0 } : { dx: 0, dy: Math.sign(dy) };
}
/** A cone in front of a cell: row i (from 1) has widths[i - 1] cells, centred on the line. */
export function coneCells(from, dir, widths) {
  const cells = [];
  widths.forEach((w, i) => {
    const cx = from.c + (dir.dx * (i + 1));
    const cy = from.r + (dir.dy * (i + 1));
    const half = Math.floor(w / 2);
    for (let k = -half; k <= half; k++) cells.push({ c: cx + (dir.dy ? k : 0), r: cy + (dir.dx ? k : 0) });
  });
  return cells;
}
/** A cone leaving the edge of a token (of any size) toward a cell. */
export function coneFrom(tok, cell, widths) {
  const A = cellsOf(tok);
  const cx = Math.floor((A.c0 + A.c1) / 2), cy = Math.floor((A.r0 + A.r1) / 2);
  const dir = dirTo({ c: cx, r: cy }, cell);
  const from = { c: dir.dx > 0 ? A.c1 : (dir.dx < 0 ? A.c0 : cx), r: dir.dy > 0 ? A.r1 : (dir.dy < 0 ? A.r0 : cy) };
  return coneCells(from, dir, widths);
}
/** A cross: the token standing on a cell (or the cell alone) and every square beside it (diagonals are not adjacent). */
export function crossCells(cell) {
  const tok = sceneTokens().find(t => !t.hidden && covers(t, [cell]));
  const A = tok ? cellsOf(tok) : { c0: cell.c, c1: cell.c, r0: cell.r, r1: cell.r };
  const out = [];
  for (let c = A.c0 - 1; c <= A.c1 + 1; c++) for (let r = A.r0 - 1; r <= A.r1 + 1; r++) {
    if (((c >= A.c0) && (c <= A.c1)) || ((r >= A.r0) && (r <= A.r1))) out.push({ c, r });
  }
  return out;
}
/** The rectangle around a list of cells. */
export function boundsOf(cells) {
  const cs = cells.map(x => x.c), rs = cells.map(x => x.r);
  const c0 = Math.min(...cs), r0 = Math.min(...rs);
  return { c0, r0, w: Math.max(...cs) - c0 + 1, h: Math.max(...rs) - r0 + 1 };
}
/** The outline of a list of joined cells (no holes): the corners in order, as [c, r] grid points. */
export function outlineOf(cells) {
  const inside = new Set(cells.map(x => `${x.c},${x.r}`));
  const next = new Map();
  for (const { c, r } of cells) {
    if (!inside.has(`${c},${r - 1}`)) next.set(`${c},${r}`, [c + 1, r]);
    if (!inside.has(`${c + 1},${r}`)) next.set(`${c + 1},${r}`, [c + 1, r + 1]);
    if (!inside.has(`${c},${r + 1}`)) next.set(`${c + 1},${r + 1}`, [c, r + 1]);
    if (!inside.has(`${c - 1},${r}`)) next.set(`${c},${r + 1}`, [c, r]);
  }
  const first = next.keys().next().value;
  const out = [];
  let at = first;
  while (at && next.has(at)) {
    out.push(at.split(",").map(Number));
    const to = next.get(at).join(",");
    next.delete(at);
    at = to;
  }
  return out;
}
/** A straight line of cells from (not including) a cell. */
export const lineCells = (from, dir, len) => Array.from({ length: len }, (_, i) => ({ c: from.c + (dir.dx * (i + 1)), r: from.r + (dir.dy * (i + 1)) }));
/** The cells of a straight path between two cells (both ends included). */
export function pathCells(a, b) {
  const n = Math.max(Math.abs(b.c - a.c), Math.abs(b.r - a.r));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = n ? i / n : 0;
    const cell = { c: Math.round(a.c + ((b.c - a.c) * t)), r: Math.round(a.r + ((b.r - a.r) * t)) };
    if (!out.some(o => (o.c === cell.c) && (o.r === cell.r))) out.push(cell);
  }
  return out;
}
/** The tokens standing on some cells (optionally only some of them). */
export const tokensOn = (cells, test = () => true) => sceneTokens().filter(t => covers(t, cells) && test(t));

/** A token's distance from a cell, in squares (diagonal = 2). */
export function squaresToCell(tok, { c, r }) {
  const A = cellsOf(tok);
  const dc = (c < A.c0) ? A.c0 - c : ((c > A.c1) ? c - A.c1 : 0);
  const dr = (r < A.r0) ? A.r0 - r : ((r > A.r1) ? r - A.r1 : 0);
  return dc + dr;
}
/** The centre of a cell, in pixels. */
export const cellCenter = ({ c, r }) => ({ x: (c + 0.5) * size(), y: (r + 0.5) * size() });
/** Is a cell free of tokens? */
export const cellFree = cell => !sceneTokens().some(t => covers(t, [cell]));
/** The free cells around a token (or cell), nearest first. */
export function freeCellsAround(center, max = 8) {
  const at = center.c !== undefined ? center : cellOf(center);
  const out = [];
  for (let d = 1; (d <= 6) && (out.length < max); d++) {
    for (let dc = -d; dc <= d; dc++) for (let dr = -d; dr <= d; dr++) {
      if ((Math.abs(dc) + Math.abs(dr)) !== d) continue; // rings by squares walked (diagonal = 2)
      const cell = { c: at.c + dc, r: at.r + dr };
      if (cellFree(cell) && !out.some(o => (o.c === cell.c) && (o.r === cell.r))) out.push(cell);
    }
  }
  return out.slice(0, max);
}

/** Pull a token n squares toward a point (Buraco Negro). */
export async function pullToward(doc, point, n) {
  let moved = 0;
  for (let i = 0; i < n; i++) {
    // One square at a time, aiming again each step (a diagonal pull must not overshoot the centre)
    const me = { x: doc.x + ((doc.width * size()) / 2), y: doc.y + ((doc.height * size()) / 2) };
    const dx = Math.sign(Math.round((point.x - me.x) / size()));
    const dy = Math.sign(Math.round((point.y - me.y) / size()));
    if (!dx && !dy) break;
    const mirror = { x: me.x - (dx * size()), y: me.y - (dy * size()) };
    const step = doc.isOwner ? await pushAway(doc, mirror, 1) : await push(doc, mirror, 1);
    if (!step) break;
    moved += step;
  }
  return moved;
}

/* -------------------------------------------- */
/*  Asking the caster                           */
/* -------------------------------------------- */

const { DialogV2 } = foundry.applications.api;

/** Pick one of some options (buttons). Returns the value or null. */
export async function choose(title, options, text = "") {
  return DialogV2.wait({ classes: ["guerreirosmagicos", "gm-dialog"],
    window: { title }, content: text ? `<p>${text}</p>` : "",
    buttons: options.map((o, i) => ({ action: String(o.value), label: o.label, default: i === 0 })),
    rejectClose: false
  }).catch(() => null);
}

/** Ask for a number. */
export async function askNumber(title, label, { min = 0, max = 99, value = min } = {}) {
  const r = await DialogV2.prompt({ classes: ["guerreirosmagicos", "gm-dialog"],
    window: { title },
    content: `<div class="form-group"><label>${label}</label><input type="number" name="n" value="${value}" min="${min}" max="${max}" step="1" autofocus></div>`,
    ok: { label: L("GM.Spell.ok"), callback: (ev, button) => Number(button.form.elements.n.value) },
    rejectClose: false
  }).catch(() => null);
  if (r === null || r === undefined || Number.isNaN(r)) return null;
  return Math.max(min, Math.min(max, Math.round(r)));
}

/** Ask for a text (with a word limit). */
export async function askText(title, label, words = 30) {
  const r = await DialogV2.prompt({ classes: ["guerreirosmagicos", "gm-dialog"],
    window: { title },
    content: `<div class="form-group stacked"><label>${label}</label><textarea name="t" rows="3" autofocus></textarea></div>`,
    ok: { label: L("GM.Spell.ok"), callback: (ev, button) => button.form.elements.t.value },
    rejectClose: false
  }).catch(() => null);
  if (!r) return null;
  const list = String(r).trim().split(/\s+/);
  if (list.length > words) ui.notifications.warn(F("GM.Spell.tooManyWords", { n: words }));
  return list.slice(0, words).join(" ");
}

/** Pick one entry of a list (a select). */
export async function pickFrom(title, label, entries) {
  if (!entries.length) return null;
  const options = entries.map(e => `<option value="${escape(e.value)}">${escape(e.label)}</option>`).join("");
  return DialogV2.prompt({ classes: ["guerreirosmagicos", "gm-dialog"],
    window: { title }, content: `<div class="form-group"><label>${label}</label><select name="v">${options}</select></div>`,
    ok: { label: L("GM.Spell.ok"), callback: (ev, button) => button.form.elements.v.value },
    rejectClose: false
  }).catch(() => null);
}

/** A direction: toward the first target, or asked. */
export async function askDirection(title) {
  const v = await choose(title, [
    { value: "0,-1", label: L("GM.Spell.dir.n") }, { value: "1,0", label: L("GM.Spell.dir.e") },
    { value: "0,1", label: L("GM.Spell.dir.s") }, { value: "-1,0", label: L("GM.Spell.dir.w") }
  ]);
  if (!v) return null;
  const [dx, dy] = v.split(",").map(Number);
  return { dx, dy };
}

/** Wait for a click on the canvas: the cell clicked (right click cancels). */
export function pickCell(hint) {
  if (!canvas?.ready) return Promise.resolve(null);
  ui.notifications.info(hint);
  return new Promise(resolve => {
    const handler = ev => {
      canvas.stage.off("pointerdown", handler);
      if (ev.button === 2) return resolve(null);
      const p = ev.getLocalPosition ? ev.getLocalPosition(canvas.stage) : canvas.mousePosition;
      resolve(cellAt(p));
    };
    canvas.stage.on("pointerdown", handler);
  });
}

/* -------------------------------------------- */
/*  Marks on characters                         */
/* -------------------------------------------- */

/**
 * Place an area by hand (user's request, 2026-12-14): its shape follows the mouse over the grid, in the color of the
 * arcano (red past the reach); a left click sets it, a right click or Esc gives up. `rectOf(cell)` → { c0, r0, w, h }
 * around the cell under the mouse; `cellsOf(cell)` → [{ c, r }] for the areas that are not a rectangle (a cross, a cone).
 * Whoever stands in it becomes targeted. Resolves { cell, rect, cells } or null.
 */
export function pickArea({ rectOf = cell => ({ c0: cell.c, r0: cell.r, w: 1, h: 1 }), cellsOf: shapeOf = null, hint = "", color = "#7b5cff", from = null, range = null } = {}) {
  if (!canvas?.ready) return Promise.resolve(null);
  if (hint) ui.notifications.info(hint);
  const s = size();
  const g = new PIXI.Graphics();
  g.eventMode = "none";
  (canvas.interface ?? canvas.stage).addChild(g);
  const base = Color.from(color).valid ? Number(Color.from(color)) : 0x7b5cff;
  let cell = null;
  const tooFar = c => !!(from && Number.isFinite(range) && (squaresToCell(from, c) > range));
  const draw = () => {
    g.clear();
    if (!cell) return;
    const tint = tooFar(cell) ? 0xd02030 : base;
    g.lineStyle(3, tint, 0.95).beginFill(tint, 0.28);
    if (shapeOf) g.drawPolygon(outlineOf(shapeOf(cell)).flatMap(([c, r]) => [c * s, r * s]));
    else {
      const r = rectOf(cell);
      g.drawRect(r.c0 * s, r.r0 * s, r.w * s, r.h * s);
    }
    g.endFill();
    g.lineStyle(2, 0xffffff, 0.8).drawRect((cell.c * s) + (s * 0.35), (cell.r * s) + (s * 0.35), s * 0.3, s * 0.3);
  };
  return new Promise(resolve => {
    const done = value => {
      canvas.stage.off("pointermove", move);
      canvas.stage.off("pointerdown", down);
      window.removeEventListener("keydown", key);
      g.destroy();
      resolve(value);
    };
    const move = ev => {
      const p = ev.getLocalPosition ? ev.getLocalPosition(canvas.stage) : canvas.mousePosition;
      const next = cellAt(p);
      if (!cell || (next.c !== cell.c) || (next.r !== cell.r)) { cell = next; draw(); }
    };
    const down = ev => {
      if (ev.button === 2) return done(null);
      move(ev);
      if (tooFar(cell)) return ui.notifications.warn(game.i18n.format("GM.Spell.cellTooFar", { n: range }));
      const cells = shapeOf ? shapeOf(cell) : rectCells(rectOf(cell));
      if (shapeOf) canvas.tokens?.setTargets?.(tokensOn(cells, t => !t.hidden && (t !== from)).map(t => t.id));
      done({ cell, cells, rect: shapeOf ? boundsOf(cells) : rectOf(cell) });
    };
    const key = ev => { if (ev.key === "Escape") done(null); };
    canvas.stage.on("pointermove", move);
    canvas.stage.on("pointerdown", down);
    window.addEventListener("keydown", key);
    const p = canvas.mousePosition;
    if (p) { cell = cellAt(p); draw(); }
  });
}
/** The color of an arcano. */
export const arcanoColor = (key, fallback = "#7b5cff") => ARCANO_COLORS[key] ?? fallback;

export const markOf = (actor, key) => actor?.getFlag?.(SYSTEM_ID, "magia")?.[key] ?? null;
export const setMark = (actor, key, value) => write(actor, { [`flags.${SYSTEM_ID}.magia.${key}`]: value });
export const clearMark = (actor, key) => write(actor, { [`flags.${SYSTEM_ID}.magia.-=${key}`]: null });
/** Every actor on the scene (tokens), once. */
export const sceneActors = () => [...new Set(sceneTokens().map(t => actorOfToken(t)).filter(Boolean))];

/* -------------------------------------------- */
/*  Paying                                      */
/* -------------------------------------------- */

/** Pay n "resources": Mana, or Energia Vital at the caster's choice. */
export async function payResources(actor, n, title) {
  const how = await choose(title, [{ value: "mana", label: F("GM.Magic.payMana", { n }) }, { value: "pev", label: F("GM.Magic.payEnergy", { n }) }]);
  if (!how) return false;
  if (how === "mana") {
    if (await spendMana(actor, n)) return true;
    ui.notifications.warn(F("GM.Magic.noMana", { n: actor.system.mana.value }));
    return false;
  }
  await write(actor, { "system.energia.value": actor.system.energia.value - n });
  return true;
}

/* -------------------------------------------- */
/*  A casting                                   */
/* -------------------------------------------- */

/** Spell categories for Desvelar. */
export function categoryOf(item) {
  const name = plain(item?.name);
  if (/ilus|eco silencioso|miragem|vivencia|seu medo/.test(name)) return "ilusao";
  const rot = (item?.system?.rolagens ?? []).map(r => plain(r.rotulo)).join(" ");
  if (/dano|potencia da explosao/.test(rot)) return "dano";
  if (/cura|reparo/.test(rot) || item?.system?.arcano === "cura") return "cura";
  if (/barreira|durabilidade|escudo/.test(rot) || item?.system?.arcano === "protecao") return "protecao";
  return "manipulacao";
}

/** Where a spell leaves from: the caster, or the awakened grimoire of an Escriba within 10 squares. */
function originOf(caster) {
  const mine = tokenOfActor(caster);
  if (!mine || !caster?.getFlag?.(SYSTEM_ID, "grimorioOrigem")) return mine;
  const book = summons("grimorio", caster.uuid)[0];
  return (book && (squares(mine, book) <= 10)) ? book : mine;
}

/**
 * One resolution of a spell. `data` carries what the casting card knows (critical, thread, amplification, damage
 * bonus, ignored targets) and what a follow-up button stored.
 */
export class Cast {
  constructor(item, message = null, extra = {}) {
    this.item = item;
    this.caster = item.actor;
    this.sys = item.system;
    this.message = message;
    this.data = { ...(message?.flags?.[SYSTEM_ID] ?? {}), ...extra };
    this.crit = isCritHit(this.data.crit);
    /** A Pedra dos Arcanos was spent on it: sure, at its highest (rolls.mjs askStone). */
    this.gem = !!this.data.gem;
    this.token = originOf(this.caster);
    this.level = this.sys.nivel || "";
    this.arcano = this.sys.arcano || "";
    this.elem = this.sys.elemento || "magico";
    this.castTotal = message?.rolls?.[0]?.total ?? null;
    this.lines = [];
    this.rolls = [];
    this.checked = new Map();
    this.buttons = [];
    this.store = {};
    /** Damage rolled and aimed, put on its targets by the card's "Aplicar dano" (user's request, 2026-12-14). */
    this.pending = [];
  }

  attr(key) { return attributeValue(this.caster, key); }
  get pot() { return this.attr("potencia"); }
  get sab() { return this.attr("sabedoria"); }
  get forca() { return this.attr("forca"); }
  /** The difficulty to resist this spell's effects: the total of its Disciplina test (10 + Disciplina with no test). */
  get dc() { return this.castTotal ?? (this.data.castTotal ?? (10 + this.attr("disciplina"))); }

  /** The roll an offensive spell hits with: its Disciplina test; a spell with no test rolls 3d6 + Disciplina once. */
  async accuracy() {
    if (Number.isFinite(this.castTotal)) return this.castTotal;
    if (Number.isFinite(this.data.castTotal)) return (this.castTotal = this.data.castTotal);
    const roll = await new Roll(`3d6 + ${this.attr("disciplina")}${this.caster.system.manaBonus ? ` + ${this.caster.system.manaBonus}` : ""}`).evaluate();
    this.rolls.push(roll);
    this.lines.push(`${L("GM.Spell.aimRoll")}: <strong>${roll.total}</strong>`);
    return (this.castTotal = roll.total);
  }

  /** Does the spell overcome the Defesa of a token? A critical always does. */
  async beats(tok) {
    const target = actorOfToken(tok);
    if (this.crit || this.gem || !target || (target === this.caster)) return true;
    const id = tok.uuid ?? tok.id;
    if (this.checked.has(id)) return this.checked.get(id);
    const total = await this.accuracy();
    const defesa = target.system.derivados?.defesa ?? 10;
    const ok = total >= defesa;
    this.checked.set(id, ok);
    if (!ok) this.lines.push(F("GM.Spell.missed", { name: escape(tok.name), total, defesa }));
    return ok;
  }

  /** Who an offensive area catches: everyone in it, friends too, but the ones left out with Ignorar Alvo. */
  victim(tok) { return !!tok && !(this.data.ignored ?? []).includes(actorOfToken(tok)?.uuid); }

  /** Ignorar Alvo: before an offensive area acts, the caster may pay 2 Mana for each ally to be left out of it. */
  async spare(list) {
    const item = this.caster.items.find(i => (i.type === "manobra") && (plain(i.name) === "ignorar alvo"));
    const friends = list.filter(t => this.friend(t) && actorOfToken(t));
    if (!item || !friends.length) return list;
    const each = item.system.custo || 2;
    const max = Math.floor(Math.max(0, this.caster.system.mana.value) / each);
    if (max < 1) return list;
    const picked = await DialogV2.prompt({
      window: { title: item.name }, classes: ["guerreirosmagicos", "gm-dialog"],
      content: `<p>${F("GM.Spell.spareAsk", { n: each, max })}</p><div class="gm-picks">${friends.map((t, i) => `<label class="gm-pick"><input type="checkbox" name="t" value="${i}"> ${escape(t.name)}</label>`).join("")}</div>`,
      ok: { label: L("GM.Spell.ok"), callback: (ev, button) => [...button.form.querySelectorAll("input[name=t]:checked")].map(i => Number(i.value)) }, rejectClose: false
    }).catch(() => null);
    const out = (picked ?? []).slice(0, max).map(i => friends[i]);
    if (!out.length || !(await spendMana(this.caster, each * out.length))) return list;
    this.lines.push(F("GM.Maneuver.ignored", { names: escape(out.map(t => t.name).join(", ")), n: each * out.length }));
    return list.filter(t => !out.includes(t));
  }
  get reach() { return reachOf(this.item); }
  /** What a range becomes for this casting (Fio Âmbar: +1). */
  far(range) { return range + ((this.data?.fio === "ambar") ? 1 : 0); }
  get name() { return this.item.name; }

  /** A formula with the caster's attributes as numbers (for what a zone or a mark rolls later). */
  fixed(formula) { return resolveFormula(this.caster, formula); }

  /** Is this token on the other side? */
  foe(tok) { return !!tok && (!this.token || foes(tok, this.token)) && (actorOfToken(tok) !== this.caster); }
  /** Is this token on the caster's side (the caster included)? */
  friend(tok) { return !!tok && ((actorOfToken(tok) === this.caster) || (!!this.token && allies(tok, this.token))); }

  /** The tokens the user aims at (targets), the ignored ones left out. */
  targets() {
    const ignored = this.data.ignored ?? [];
    return [...game.user.targets].map(t => t.document).filter(t => actorOfToken(t) && !ignored.includes(actorOfToken(t).uuid));
  }

  /** Within reach (squares, diagonal = 2)? */
  within(tok, range = this.reach) { return !this.token || (squares(this.token, tok) <= this.far(range)); }

  /**
   * The aimed targets within reach: `min` needed (warns and returns null when missing), at most `max`; `self` lets the
   * caster be one; `selfOnly` / `noSelf` for the spells that say so.
   */
  aim({ range = this.reach, min = 1, max = Infinity, noSelf = false, defaultSelf = false } = {}) {
    let list = this.targets();
    if (!list.length && defaultSelf && this.token) list = [this.token];
    if (noSelf) {
      const me = list.filter(t => actorOfToken(t) === this.caster);
      if (me.length) ui.notifications.warn(F("GM.Spell.noSelf", { spell: this.name }));
      list = list.filter(t => actorOfToken(t) !== this.caster);
    }
    const far = list.filter(t => !this.within(t, range) && (actorOfToken(t) !== this.caster));
    for (const t of far) ui.notifications.warn(F("GM.Spell.outOfRange", { name: t.name, n: this.far(range) }));
    list = list.filter(t => !far.includes(t));
    if (list.length < min) {
      ui.notifications.warn(F(min > 1 ? "GM.Spell.needTargets" : "GM.Spell.needTarget", { spell: this.name, n: min }));
      return null;
    }
    return list.slice(0, max);
  }

  /** The first token on the straight path from the caster to the aimed target (projectiles). */
  firstOnPath(target, range = this.reach) {
    if (!this.token || !target) return target;
    const path = pathCells(cellOf(this.token), cellOf(target)).slice(1);
    for (const cell of path) {
      const hit = sceneTokens().find(t => (t !== this.token) && covers(t, [cell]));
      if (hit) return (squares(this.token, hit) <= this.far(range)) ? hit : null;
    }
    return target;
  }

  /** Roll a formula of the spell (kind: damage | heal | barrier | other); damage doubles on a critical. */
  async roll(formula, label, rollKind = "damage") {
    let f = String(formula);
    const powered = ["damage", "heal", "barrier"].includes(rollKind);
    if ((this.data.fio === "carmesim") && ["damage", "heal"].includes(rollKind)) f = moreDice(f);
    let expr = resolveFormula(this.caster, f);
    if (powered && this.data.amp) expr += ` + ${this.data.amp}`;
    if ((rollKind === "damage") && this.data.dmgBonus) expr += ` + ${this.data.dmgBonus}`;
    const doubled = (rollKind === "damage") && this.crit;
    if (doubled) expr = `(${expr}) * 2`;
    const roll = await new Roll(expr).evaluate({ maximize: this.gem && powered });
    this.rolls.push(roll);
    this.lines.push(`${escape(label)}: <strong>${roll.total}</strong> <small>${escape(roll.formula)}${doubled ? ` · ${L("GM.Roll.doubled")}` : ""}${roll.dice.length ? ` · [${roll.dice.flatMap(d => d.results.map(r => r.result)).join(", ")}]` : ""}</small>`);
    return roll.total;
  }

  /**
   * The damage of a spell that hurts a Type or Heritage more: `strong` and `normal` are { formula, label }. Instinto de
   * Perigo halves what comes on top of the normal roll. `cache` shares the rolls between the targets of an area.
   */
  async typed(tok, strong, normal, cache = {}) {
    cache.strong ??= await this.roll(strong.formula, strong.label);
    const target = actorOfToken(tok);
    if (!dangerSense(target)) return cache.strong;
    cache.normal ??= await this.roll(normal.formula, normal.label);
    const n = easeExtra(target, cache.normal, cache.strong);
    if (n < cache.strong) this.lines.push(F("GM.Mastery.dangerSense", { name: escape(tok.name), n: cache.strong - n }));
    return n;
  }

  /** A plain roll (not powered by the caster): a d4 of Kyrie, the chance of Runa Chave. */
  async dice(formula, label) {
    const roll = await new Roll(formula).evaluate({ maximize: this.gem });
    this.rolls.push(roll);
    if (label) this.lines.push(`${escape(label)}: <strong>${roll.total}</strong>`);
    return roll.total;
  }

  /**
   * Damage to a token. opts: type, ignoreRD, ignoreBarrier, area, bonus, now. The damage waits on the result card for
   * its "Aplicar dano" button (user's request, 2026-12-14); `now` puts it on at once (the spells that read what it did:
   * Força Umbra, Lapso Temporal, Gume Espartano). Returns { damage, energia, killed, pending }.
   */
  async hit(tok, amount, opts = {}) {
    const target = actorOfToken(tok);
    if (!target || amount === null || amount === undefined) return { damage: 0 };
    const block = (!opts.area && !opts.unblockable) ? targetBlock(this.caster, target, { reach: this.reach, area: false }) : null;
    if (block) {
      this.lines.push(F("GM.Spell.untargetable", { name: escape(tok.name), effect: EFFECTS[block]?.name ?? block }));
      return { damage: 0, blocked: true };
    }
    if (!opts.sure && !(await this.beats(tok))) return { damage: 0, missed: true };
    if (!opts.now) {
      const ctx = {
        type: opts.type ?? this.elem, source: opts.source ?? "spell", spellLevel: this.level, arcano: this.arcano, attackerUuid: this.caster.uuid,
        ignoreBarrier: !!(opts.ignoreBarrier || this.data.ignoreBarrier), ignoreRD: !!opts.ignoreRD, area: !!opts.area, fio: this.data.fio ?? null,
        crit: this.crit, reach: this.reach, bonus: opts.bonus ?? 0, spell: this.name
      };
      this.pending.push({ uuid: target.uuid, tokenUuid: tok.uuid ?? null, name: tok.name, amount, ctx });
      this.lines.push(F("GM.Spell.damagePending", { name: escape(tok.name), n: amount + (opts.bonus ?? 0) }));
      return { damage: 0, pending: true, energia: target.system.energia.value, killed: false };
    }
    const before = target.system.energia.value;
    const r = await applyDamage(target, amount, {
      type: opts.type ?? this.elem, source: opts.source ?? "spell", spellLevel: this.level, arcano: this.arcano, attacker: this.caster, token: tok,
      ignoreBarrier: !!(opts.ignoreBarrier || this.data.ignoreBarrier), ignoreRD: !!opts.ignoreRD, area: !!opts.area, fio: this.data.fio ?? null,
      crit: this.crit, reach: this.reach, bonus: opts.bonus ?? 0, spell: this.name
    });
    const fresh = tok.actor ?? target;
    const energia = fresh.system?.energia?.value ?? (before - (r.damage ?? 0));
    if (r.damage !== null && r.damage !== undefined) this.lines.push(F("GM.Spell.damaged", { name: escape(tok.name), n: r.damage }));
    return { ...r, energia, killed: (before > 0) && (energia <= 0) };
  }

  /** An effect on a token (the caster's Disciplina sets the resistance; a critical doubles it and skips the test). */
  async fx(tok, id, n, resist = null, opts = {}) {
    const target = tok ? actorOfToken(tok) : this.caster;
    if (!target || !EFFECTS[id] || n <= 0) return false;
    // What rides on a blow that missed the Defesa does not land (an effect with its own Corpo or Mente test does)
    if (tok && !resist && (EFFECTS[id].kind === "neg") && (this.checked.get(tok.uuid ?? tok.id) === false)) return false;
    const stacks = (this.crit && !opts.noCrit) ? n * 2 : n;
    const landed = await applyEffect(target, id, stacks, {
      source: this.caster, sourceToken: this.token, token: tok ?? this.token,
      resist: (this.crit || this.gem || !resist) ? null : resist, dc: opts.dc ?? this.dc,
      spellLevel: this.level, arcano: this.arcano, fio: this.data.fio ?? null, via: "spell", quiet: !!opts.quiet,
      origin: { magia: this.name, nivel: this.level, categoria: categoryOf(this.item), ...(opts.origin ?? {}) }
    });
    const label = `${EFFECTS[id].name}${stacks > 1 ? ` ×${stacks}` : ""}`;
    this.lines.push(F((landed === false) ? "GM.Spell.fxMissed" : "GM.Spell.fxLanded", { name: escape(tok?.name ?? this.caster.name), effect: label }));
    return landed;
  }

  /** Healing on a token. */
  async heal(tok, amount, opts = {}) {
    const target = actorOfToken(tok);
    if (!target) return 0;
    const n = await applyHealing(target, amount, { healer: this.caster, source: "spell", spellLevel: this.level, arcano: this.arcano, token: tok, fio: this.data.fio ?? null, ...opts });
    if (typeof n === "number") this.lines.push(F("GM.Spell.healed", { name: escape(tok.name), n }));
    return n;
  }

  /** Barrier on a token. */
  async barrier(tok, amount, opts = {}) {
    const target = actorOfToken(tok);
    if (!target) return 0;
    const n = await applyBarrier(target, amount, { healer: this.caster, source: "spell", spellLevel: this.level, arcano: this.arcano, token: tok, ...opts });
    if (typeof n === "number") this.lines.push(F("GM.Spell.barrier", { name: escape(tok.name), n }));
    return n;
  }

  /** Take every stack of some effects off a token; returns the names taken. */
  async cleanse(tok, ids) {
    const target = actorOfToken(tok);
    const gone = ids.filter(id => has(target, id));
    for (const id of gone) await setStacks(target, id, 0);
    if (gone.length) this.lines.push(F("GM.Spell.cleansed", { name: escape(tok.name), effects: gone.map(id => EFFECTS[id].name).join(", ") }));
    return gone;
  }

  note(text) { this.lines.push(text); }

  /** A follow-up button on the result card (data-act → the spell's acts). */
  button(act, label, icon = "fa-wand-sparkles", extra = {}) {
    this.buttons.push({ act, label, icon });
    Object.assign(this.store, extra);
  }

  /** Post the result card: the rolls, what happened, the follow-up buttons. */
  async finish(title = null) {
    const apply = this.pending.length ? `<button type="button" data-gm-action="spellApplyDamage"><i class="fa-solid fa-heart-crack"></i> ${L("GM.Apply.damage")}</button>` : "";
    const buttons = apply + this.buttons.map(b => `<button type="button" data-gm-action="spellAct" data-act="${b.act}"><i class="fa-solid ${b.icon}"></i> ${escape(b.label)}</button>`).join("");
    if (!this.lines.length && !buttons) return null;
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.caster }),
      rolls: this.rolls,
      content: `<div class="gm-card gm-card--auto gm-card--spell"><header><img src="${escape(this.item.img)}" alt=""><div><small>${L("GM.Spell.result")}</small><h3>${escape(title ?? this.name)}</h3></div></header>
        ${this.lines.length ? `<ul class="gm-auto">${this.lines.map(l => `<li>${l}</li>`).join("")}</ul>` : ""}
        ${buttons ? `<div class="gm-card__buttons">${buttons}</div>` : ""}</div>`,
      flags: { [SYSTEM_ID]: { kind: "spellResult", actorUuid: this.caster.uuid, itemId: this.item.id, crit: this.data.crit ?? null, fio: this.data.fio ?? null, amp: this.data.amp ?? 0, dmgBonus: this.data.dmgBonus ?? 0, gem: this.gem, store: this.store, pending: this.pending } }
    });
  }
}

/* -------------------------------------------- */
/*  Zones                                       */
/* -------------------------------------------- */

/** What each kind of zone does: { color, tick(zone, combat), enter(zone, tokenDoc), end(zone), blocks }. */
export const ZONES = {};

const zonesOf = scene => foundry.utils.deepClone(scene?.getFlag(SYSTEM_ID, "zones") ?? []);

/** The zones of the current scene. */
export const zones = () => zonesOf(canvas?.scene);

/** Create a zone: { kind, label, rect, until (round), hidden, data } (a Drawing shows it). */
export function createZone(cast, zone) {
  const full = {
    id: foundry.utils.randomID(), spell: cast?.name ?? zone.label, nivel: cast?.level ?? "", arcano: cast?.arcano ?? "",
    categoria: cast ? categoryOf(cast.item) : "", owner: cast?.caster.uuid ?? null, ownerToken: cast?.token?.uuid ?? null,
    disposition: cast?.token?.disposition ?? 0, created: round(), hits: 0, ...zone
  };
  if (cast?.note) cast.note(F(full.until ? "GM.Spell.zoneUp" : "GM.Spell.zoneUpOpen", { zone: escape(full.label ?? full.spell), n: zoneCells(full).length, r: full.until ? full.until - round() : 0 }));
  return gmOp("zoneCreate", canvas.scene.uuid, full);
}
export const updateZone = (id, changes) => gmOp("zoneUpdate", canvas.scene.uuid, id, changes);
export const deleteZone = id => gmOp("zoneDelete", canvas.scene.uuid, id);

/** The cells of a zone. */
export const zoneCells = zone => zone.cells ?? rectCells(zone.rect);

/* -------------------------------------------- */
/*  Summons                                     */
/* -------------------------------------------- */

/**
 * Summon a creature or object for the scene: { name, img, cell, energia (durability), attrs, disposition, kind,
 * object (an obstacle), until (round), data, weapon: { name, dano, acerto, alcance } }.
 */
export function summon(cast, def) {
  const owners = cast ? game.users.filter(u => !u.isGM && cast.caster.testUserPermission(u, "OWNER")).map(u => u.id) : [];
  return gmOp("summon", canvas.scene.uuid, {
    ...def, by: cast?.caster.uuid ?? null, spell: cast?.name ?? "", owners,
    disposition: def.disposition ?? cast?.token?.disposition ?? CONST.TOKEN_DISPOSITIONS.NEUTRAL
  });
}
/** The summons on the scene (token documents), optionally of a kind and a summoner. */
export const summons = (k = null, by = null) => sceneTokens().filter(t => {
  const s = t.actor?.getFlag(SYSTEM_ID, "summon");
  return s && (!k || s.kind === k) && (!by || s.by === by);
});
export const despawn = tok => gmOp("despawn", tok.uuid);

/* -------------------------------------------- */
/*  The GM's side                               */
/* -------------------------------------------- */

const ZONE_STYLE = { fillType: 1, fillAlpha: 0.22, strokeWidth: 3, strokeAlpha: 0.9, fontSize: 20, textColor: "#ffffff", textAlpha: 0.9 };

export function registerEngineOps() {
  registerGMOp("zoneCreate", async (sceneUuid, zone) => {
    const scene = await fromUuid(sceneUuid);
    if (!scene) return;
    const s = scene.grid.size;
    // Each area in the color of its arcano (user's request, 2026-12-14); some have their own (mists, blood)
    const color = zone.color ?? ZONES[zone.kind]?.ownColor ?? ARCANO_COLORS[zone.arcano] ?? ZONES[zone.kind]?.color ?? "#7b5cff";
    const alpha = zone.alpha ?? ZONES[zone.kind]?.alpha ?? ZONE_STYLE.fillAlpha;
    const shape = zone.cells ? { type: "p", width: zone.rect.w * s, height: zone.rect.h * s, points: outlineOf(zone.cells).flatMap(([c, r]) => [(c - zone.rect.c0) * s, (r - zone.rect.r0) * s]) }
      : { type: "r", width: zone.rect.w * s, height: zone.rect.h * s };
    // A polygon is closed by repeating its first point
    if (shape.points) shape.points.push(shape.points[0], shape.points[1]);
    const [drawing] = await scene.createEmbeddedDocuments("Drawing", [{
      ...ZONE_STYLE, fillAlpha: alpha, x: zone.rect.c0 * s, y: zone.rect.r0 * s, shape,
      fillColor: color, strokeColor: color, text: zone.label ?? zone.spell, hidden: !!zone.hidden, locked: true,
      flags: { [SYSTEM_ID]: { zone: zone.id } }
    }]);
    zone.drawing = drawing?.id ?? null;
    await scene.setFlag(SYSTEM_ID, "zones", [...zonesOf(scene), zone]);
  });
  registerGMOp("zoneUpdate", async (sceneUuid, id, changes) => {
    const scene = await fromUuid(sceneUuid);
    const list = zonesOf(scene);
    const zone = list.find(z => z.id === id);
    if (!zone) return;
    Object.assign(zone, changes);
    if (changes.rect && zone.drawing) {
      const s = scene.grid.size;
      await scene.drawings.get(zone.drawing)?.update({ x: zone.rect.c0 * s, y: zone.rect.r0 * s, shape: { type: "r", width: zone.rect.w * s, height: zone.rect.h * s } });
    }
    await scene.setFlag(SYSTEM_ID, "zones", list);
  });
  registerGMOp("zoneDelete", async (sceneUuid, id) => {
    const scene = await fromUuid(sceneUuid);
    const list = zonesOf(scene);
    const zone = list.find(z => z.id === id);
    if (!zone) return;
    await scene.setFlag(SYSTEM_ID, "zones", list.filter(z => z.id !== id));
    if (zone.drawing && scene.drawings.get(zone.drawing)) await scene.drawings.get(zone.drawing).delete({ zoneGone: true });
    try { await ZONES[zone.kind]?.end?.(zone); } catch(err) { console.error(`${SYSTEM_ID} | zone end`, err); }
  });

  registerGMOp("summon", async (sceneUuid, def) => {
    const scene = await fromUuid(sceneUuid);
    if (!scene) return;
    let folder = game.folders.find(f => (f.type === "Actor") && f.getFlag(SYSTEM_ID, "summons"));
    folder ??= await Folder.create({ name: L("GM.Spell.summonFolder"), type: "Actor", color: "#5a3fb0", flags: { [SYSTEM_ID]: { summons: true } } });
    const a = def.attrs ?? {};
    // Estrutura Viva (Aeterós): what it makes is sturdier
    const maker = def.by ? fromUuidSync(def.by) : null;
    const sturdy = (def.object && maker && CONFIG.GM?.sturdyMaker?.(maker)) ? (await new Roll("1d6").evaluate()).total : 0;
    const energia = Math.max(1, (def.energia ?? 1) + sturdy);
    const resiliencia = 0;
    const actor = await Actor.create({
      name: def.name, type: "character", img: def.img ?? "icons/svg/mystery-man.svg", folder: folder.id,
      ownership: { default: 0, ...Object.fromEntries((def.owners ?? []).map(id => [id, 3])) },
      system: {
        energia: { value: energia, bonus: energia - 25 - (resiliencia * 3) },
        fisicos: { forca: a.forca ?? 0, agilidade: a.agilidade ?? 0, precisao: a.precisao ?? 0, resiliencia },
        magicos: { sabedoria: a.sabedoria ?? 0, disciplina: a.disciplina ?? 0, potencia: a.potencia ?? 0, percepcao: a.percepcao ?? 0 },
        details: { tipo: def.tipo ?? "" }, deslocamento: { base: def.deslocamento ?? (def.object ? 0 : 5) }
      },
      prototypeToken: { name: def.name, actorLink: true, disposition: def.disposition, texture: { src: def.img ?? "icons/svg/mystery-man.svg", tint: def.tint ?? "#ffffff", scaleX: def.scale ?? 1, scaleY: def.scale ?? 1 }, alpha: def.alpha ?? 1 },
      flags: { [SYSTEM_ID]: { summon: { kind: def.kind, by: def.by, spell: def.spell, object: !!def.object, until: def.until ?? null, data: def.data ?? {} } } }
    });
    if (def.weapon) {
      await actor.createEmbeddedDocuments("Item", [{ name: def.weapon.name, type: "arma", img: def.weapon.img ?? "icons/weapons/maces/mace-round-steel.webp",
        system: { dano: def.weapon.dano, acerto: def.weapon.acerto ?? "3d6 + Precisão", alcance: def.weapon.alcance ?? "1", critico: 3 } }]);
    }
    const s = scene.grid.size;
    const td = await actor.getTokenDocument({ x: def.cell.c * s, y: def.cell.r * s, disposition: def.disposition, actorLink: true, alpha: def.alpha ?? 1 });
    await scene.createEmbeddedDocuments("Token", [td.toObject()]);
  });
  // A creature of the Bestiário (a Mesalfo), conjured beside its summoner
  registerGMOp("summonCreature", async (sceneUuid, packUuid, def) => {
    const scene = await fromUuid(sceneUuid);
    const from = await fromUuid(packUuid);
    if (!scene || !from) return;
    let folder = game.folders.find(f => (f.type === "Actor") && f.getFlag(SYSTEM_ID, "summons"));
    folder ??= await Folder.create({ name: L("GM.Spell.summonFolder"), type: "Actor", color: "#5a3fb0", flags: { [SYSTEM_ID]: { summons: true } } });
    const data = from.toObject();
    delete data._id;
    const actor = await Actor.create(foundry.utils.mergeObject(data, {
      folder: folder.id, ownership: { default: 0, ...Object.fromEntries((def.owners ?? []).map(id => [id, 3])) },
      prototypeToken: { actorLink: true, disposition: def.disposition },
      flags: { [SYSTEM_ID]: { summon: { kind: def.kind, by: def.by, spell: def.spell, object: false, until: null, data: {} } } }
    }));
    const s = scene.grid.size;
    const td = await actor.getTokenDocument({ x: def.cell.c * s, y: def.cell.r * s, disposition: def.disposition, actorLink: true });
    await scene.createEmbeddedDocuments("Token", [td.toObject()]);
  });
  registerGMOp("despawn", async tokenUuid => {
    const tok = await fromUuid(tokenUuid);
    if (!tok) return;
    const actor = tok.actor;
    const s = actor?.getFlag(SYSTEM_ID, "summon");
    await tok.delete();
    if (s && actor && !actor.isToken && game.actors.get(actor.id)) await actor.delete();
  });

  // Move tokens to a point of a scene (Companhia, Moção Fotométrica, Portal to a safe place), owners pulled along
  registerGMOp("teleport", async (tokenUuids, sceneId, point) => {
    const dest = game.scenes.get(sceneId);
    if (!dest) return;
    const s = dest.grid.size;
    const base = { c: Math.floor(point.x / s), r: Math.floor(point.y / s) };
    let i = 0;
    const spot = () => { const k = i++; return { x: (base.c + (k % 3) - 1) * s, y: (base.r + Math.floor(k / 3) - 1) * s }; };
    const pull = new Set();
    for (const uuid of tokenUuids) {
      const tok = await fromUuid(uuid);
      if (!tok) continue;
      const at = spot();
      if (tok.parent === dest) {
        await tok.update(at, { gmForced: true, animate: false });
        continue;
      }
      const data = tok.toObject();
      delete data._id;
      Object.assign(data, at);
      await dest.createEmbeddedDocuments("Token", [data]);
      for (const u of game.users) if (u.active && !u.isGM && tok.actor?.testUserPermission(u, "OWNER")) pull.add(u.id);
      await tok.delete();
    }
    for (const id of pull) game.socket.emit("pullToScene", sceneId, id);
  });

  // Scene weather (Desejo de Urano, Arauto da Chuva)
  registerGMOp("weather", async (sceneUuid, weather) => { await (await fromUuid(sceneUuid))?.update({ weather }); });

  // Token light (Tocha Guia, Orbe Sinistro, Lâmpada Astuta): on with { bright, dim, color, alpha, animation } or off with null
  registerGMOp("spellLight", async (tokenUuid, light) => {
    const doc = await fromUuid(tokenUuid);
    if (!doc) return;
    const saved = doc.getFlag(SYSTEM_ID, "spellLightSaved");
    if (light) {
      const keep = saved ?? { bright: doc.light.bright, dim: doc.light.dim, color: doc.light.color, alpha: doc.light.alpha };
      await doc.update({ [`flags.${SYSTEM_ID}.spellLightSaved`]: keep, "light.bright": light.bright, "light.dim": light.dim, "light.color": light.color, "light.alpha": light.alpha ?? 0.4 });
    } else if (saved) {
      await doc.update({ "light.bright": saved.bright, "light.dim": saved.dim, "light.color": saved.color, "light.alpha": saved.alpha, [`flags.${SYSTEM_ID}.-=spellLightSaved`]: null });
    }
  });

  // A whisper to the owners of an actor (Pequeno Mensageiro)
  registerGMOp("whisperTo", async (actorUuid, content, flags) => {
    const actor = await fromUuid(actorUuid);
    const ids = game.users.filter(u => u.isGM || actor?.testUserPermission(u, "OWNER")).map(u => u.id);
    await ChatMessage.create({ content, whisper: ids, flags: { [SYSTEM_ID]: flags ?? {} } });
  });
}

/** Light on a token of an actor (null switches it off). */
export const setLight = (actor, light) => Promise.all(tokensOf(actor).map(t => gmOp("spellLight", t.uuid, light)));

/** Report helper re-exported for the spells. */
export { report };

/** "Aplicar dano" of a spell's result card: each target takes what was rolled for it (once). */
export async function applyPendingDamage(message) {
  const data = message.flags?.[SYSTEM_ID] ?? {};
  if ((data.used ?? []).includes("spellApplyDamage")) return ui.notifications.warn(L("GM.Spell.alreadyApplied"));
  const attacker = data.actorUuid ? fromUuidSync(data.actorUuid) : null;
  if (message.canUserModify(game.user, "update")) await message.update({ [`flags.${SYSTEM_ID}.used`]: [...(data.used ?? []), "spellApplyDamage"] });
  for (const p of data.pending ?? []) {
    const tok = p.tokenUuid ? fromUuidSync(p.tokenUuid) : null;
    const target = tok?.actor ?? fromUuidSync(p.uuid);
    if (!target) continue;
    const { attackerUuid, ...ctx } = p.ctx ?? {};
    const r = await applyDamage(target, p.amount, { ...ctx, attacker, token: tok ?? undefined });
    if (!r?.relayed) ui.notifications.info(F("GM.Apply.damaged", { name: tok?.name ?? target.name, n: r?.damage ?? 0, b: r?.fromBarrier ?? 0 }));
  }
}
