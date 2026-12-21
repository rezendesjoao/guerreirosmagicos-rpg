/**
 * The bars and the name of every token (user's request, 2026-12-03): three bars stacked above the token, from the top
 * Barreira (only while it has points), Energia Vital and Mana; the name always shown, to everyone. Foundry only has two
 * bars and draws one under the token, so the Token class is replaced; bar1/bar2 stay energia/mana so Foundry still
 * animates them. Every new actor and token gets that setup, and the old ones get it once per world.
 */
import { SYSTEM_ID } from "./config.mjs";
import { EFFECTS } from "./effects.mjs";

const { TOKEN_DISPLAY_MODES: MODES } = CONST;
const DONE = "barrasTokens";
/** The token setup the system wants, for a prototype token or a token. */
export const TOKEN_DEFAULTS = { displayName: MODES.ALWAYS, displayBars: MODES.ALWAYS, bar1: { attribute: "energia" }, bar2: { attribute: "mana" } };
/** A player's character: its token is linked to the sheet, so damage and rest land on the same sheet. */
const isHero = data => (data.type === "character") && !foundry.utils.getProperty(data, `flags.${SYSTEM_ID}.criatura`) && !foundry.utils.getProperty(data, `flags.${SYSTEM_ID}.summon`);
/** Colors of each bar, empty to full. */
const COLORS = { barreira: ["#7d8fd6", "#dff6ff"], vida: ["#c0262d", "#6fd36a"], mana: ["#3b2a8f", "#58b4ff"] };

/** A bar of the token: { value, max } read from the token's own bar when it tracks the same thing (it animates). */
function barData(doc, key, attribute) {
  const own = doc[key];
  if ((own?.attribute === attribute) && Number.isFinite(Number(own.max))) return own;
  return foundry.utils.getProperty(doc.actor?.system ?? {}, attribute) ?? {};
}

/* -------------------------------------------- */
/*  The effects on hover                        */
/* -------------------------------------------- */

/** States that help (the others are harm): green like the positive effects. */
const GOOD_STATES = new Set(["gaia", "oculto", "veu", "graca", "invisivel", "subterraneo", "submergido", "coral", "voador", "montado", "primavera", "transformado", "elite", "boss"]);
const sideOf = id => {
  const k = EFFECTS[id]?.kind;
  if (k === "pos") return "good";
  if (k === "neg") return "bad";
  return GOOD_STATES.has(id) ? "good" : "bad";
};
let fxBox = null;
/** The icons of the effects over a hovered token (user's request, 2026-12-08): red for harm, green for help. */
function showEffects(token, hovered) {
  fxBox ??= Object.assign(document.createElement("div"), { id: "gm-token-fx" });
  if (!fxBox.isConnected) document.body.append(fxBox);
  const actor = token?.actor;
  const list = [];
  for (const effect of actor?.effects ?? []) {
    if (effect.disabled) continue;
    const id = [...(effect.statuses ?? [])].find(s => EFFECTS[s]);
    if (!id) continue;
    list.push({ id, name: EFFECTS[id].name, img: effect.img || EFFECTS[id].icon, n: Math.max(1, effect.getFlag(SYSTEM_ID, "stacks") ?? 1), side: sideOf(id) });
  }
  if (!hovered || !list.length || !token.visible || token.document.isSecret) {
    fxBox.hidden = true;
    return;
  }
  list.sort((a, b) => (a.side === b.side) ? a.name.localeCompare(b.name) : (a.side === "bad" ? -1 : 1));
  const esc = v => foundry.utils.escapeHTML(String(v));
  fxBox.innerHTML = list.map(e => `<span class="gm-fx gm-fx--${e.side}" title="${esc(e.name)}"><img src="${esc(e.img)}" alt=""><b>${EFFECTS[e.id].stackable === false ? "" : e.n}</b><small>${esc(e.name)}</small></span>`).join("");
  fxBox.hidden = false;
  // Just under the token's name (or the token), centered, in screen coordinates
  const { x, y, width, height } = token.bounds;
  const p = canvas.clientCoordinatesFromCanvas({ x: x + (width / 2), y: y + height });
  let top = p.y + 6;
  if (token.nameplate?.visible) {
    const view = canvas.app.view.getBoundingClientRect();
    const b = token.nameplate.getBounds();
    top = Math.max(top, view.top + ((b.y + b.height) * (view.height / canvas.app.renderer.screen.height)) + 4);
  }
  fxBox.style.left = `${p.x}px`;
  fxBox.style.top = `${top}px`;
}

/** Turn the selected tokens to face the other side (mirror the picture left / right). */
export async function flipTokens(tokens = canvas?.tokens?.controlled ?? []) {
  const docs = tokens.map(t => t.document ?? t).filter(d => d?.isOwner);
  if (!docs.length) return false;
  const byScene = new Map();
  for (const d of docs) {
    const list = byScene.get(d.parent) ?? [];
    list.push({ _id: d.id, "texture.scaleX": -(d.texture.scaleX || 1) });
    byScene.set(d.parent, list);
  }
  for (const [scene, updates] of byScene) await scene.updateEmbeddedDocuments("Token", updates, { gmForced: true, animate: false });
  return true;
}

/** Call during the `init` hook. */
export function registerTokenBars() {
  // Turning the token left / right (user's request, 2026-12-08): a key (H) and a button on the Token HUD
  game.keybindings.register(SYSTEM_ID, "flipToken", {
    name: "GM.TokenFlip.key", hint: "GM.TokenFlip.hint", editable: [{ key: "KeyH" }],
    onDown: () => { flipTokens(); return true; },
    precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL
  });
  Hooks.on("hoverToken", (token, hovered) => showEffects(token, hovered));
  for (const hook of ["canvasPan", "canvasTearDown", "deleteToken"]) Hooks.on(hook, () => { if (fxBox) fxBox.hidden = true; });
  Hooks.on("renderTokenHUD", (hud, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!root || !hud.object?.document.isOwner || root.querySelector(".gm-flip")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-icon gm-flip";
    button.dataset.tooltip = game.i18n.localize("GM.TokenFlip.button");
    button.innerHTML = `<i class="fa-solid fa-arrow-right-arrow-left" inert></i>`;
    button.addEventListener("click", () => flipTokens([...new Set([hud.object, ...canvas.tokens.controlled])]));
    root.querySelector(".col.left")?.append(button);
  });
  const Base = CONFIG.Token.objectClass;

  class GuerreirosToken extends Base {
    /** How tall the stack of bars is now (to lift the elevation tooltip above it). */
    #barsHeight = 0;

    /** @override: the three bars, all above the token */
    drawBars() {
      const bars = this.bars;
      if (!bars) return;
      bars.barreira ??= bars.addChildAt(new PIXI.Graphics(), 0);
      const graphics = { barreira: bars.barreira, vida: bars.bar1, mana: bars.bar2 };
      for (const g of Object.values(graphics)) g.visible = false;
      this.#barsHeight = 0;
      if (this.actor && (this.document.displayBars !== MODES.NONE)) {
        const doc = this.document;
        const barrier = foundry.utils.getProperty(this.actor.system, "barreira") ?? {};
        const rows = [];
        if (Number(barrier.value) > 0) rows.push(["barreira", { value: barrier.value, max: Math.max(Number(barrier.max) || 0, Number(barrier.value)) }]);
        const life = barData(doc, "bar1", "energia");
        if (Number(life.max) > 0) rows.push(["vida", life]);
        const mana = barData(doc, "bar2", "mana");
        if (Number(mana.max) > 0) rows.push(["mana", mana]);

        const { width } = doc.getSize();
        const s = canvas.dimensions.uiScale;
        const bh = 8 * (doc.height >= 2 ? 1.5 : 1) * s;
        const gap = 2 * s;
        // The bottom bar sits just above the token; the first of the list is the highest
        rows.forEach(([key, data], k) => {
          const y = -(rows.length - k) * (bh + gap);
          // A Cimélio or Mímico has Durabilidade, not Energia Vital: its bar is gray like the barrier's (esquadrao.mjs)
          const objectUnit = ["cimelio", "mimico"].includes(this.actor.getFlag?.("guerreirosmagicos", "unidade"));
          this.#drawRow(graphics[key], (objectUnit && (key === "vida")) ? ["#5b6270", "#c9ced6"] : COLORS[key], data, width, bh, y, s);
        });
        this.#barsHeight = rows.length * (bh + gap);
      }
      this.#placeTooltip();
    }

    #drawRow(bar, colors, data, width, bh, y, s) {
      const max = Number(data.max) || 1;
      const pct = Math.clamp(Number(data.value) || 0, 0, max) / max;
      bar.clear();
      bar.lineStyle(s, 0x000000, 1.0);
      bar.beginFill(0x000000, 0.5).drawRoundedRect(0, 0, width, bh, 3 * s);
      const { Color } = foundry.utils;
      if (pct > 0) bar.beginFill(Color.mix(Color.from(colors[0]), Color.from(colors[1]), pct), 1.0).drawRoundedRect(0, 0, pct * width, bh, 2 * s);
      bar.position.set(0, y);
      bar.visible = true;
    }

    /** The elevation tooltip goes above the bars instead of under them. */
    #placeTooltip() {
      if (!this.tooltip) return;
      const offset = CONFIG.Canvas.objectBorderThickness * 0.75 * canvas.dimensions.uiScale;
      const shown = this.bars?.visible !== false;
      this.tooltip.y = -offset - (shown ? this.#barsHeight : 0);
      if (this.levelIndicator) this.levelIndicator.y = this.tooltip.y - (this.tooltip.text ? this.tooltip.height : 0);
    }

    /** @override */
    _refreshSize() {
      super._refreshSize();
      this.#placeTooltip();
    }

    /** @override: the name is always shown, to everyone (a secret token stays secret) */
    _refreshState() {
      super._refreshState();
      this.nameplate.visible = !this.document.isSecret;
      this.#placeTooltip();
    }
  }
  CONFIG.Token.objectClass = GuerreirosToken;

  game.settings.register(SYSTEM_ID, DONE, { scope: "world", config: false, type: Number, default: 0 });
  Hooks.on("preCreateActor", (actor, data) => {
    actor.updateSource({ prototypeToken: { ...TOKEN_DEFAULTS, ...(isHero(data) ? { actorLink: true } : {}) } });
  });
  // Everyone sees every bar (user's request, 2026-12-08: the players see the enemies' life)
  Hooks.on("preCreateToken", token => token.updateSource({ ...TOKEN_DEFAULTS }));
  // The Barreira is not one of Foundry's bars: its changes redraw the bars by hand
  Hooks.on("updateActor", (actor, changes) => {
    if (foundry.utils.hasProperty(changes, "system.barreira") || foundry.utils.hasProperty(changes, "system.energia")) {
      for (const t of actor.getActiveTokens()) t.renderFlags.set({ refreshBars: true });
    }
  });
  Hooks.on("updateToken", (token, changes) => {
    if (foundry.utils.hasProperty(changes, "delta.system")) token.object?.renderFlags.set({ refreshBars: true });
  });
  Hooks.once("ready", setOldTokens);
}

/** Once per world: the actors and the tokens already there get the bars and the name. */
async function setOldTokens() {
  if ((game.users.activeGM?.isSelf !== true) || (game.settings.get(SYSTEM_ID, DONE) >= 2)) return;
  const fix = () => ({ ...TOKEN_DEFAULTS });
  // Version 2: bars for everyone, and the players' characters linked from now on (tokens already placed keep theirs)
  const owned = a => game.users.some(u => !u.isGM && a.testUserPermission(u, "OWNER"));
  await Actor.updateDocuments(game.actors.map(a => ({ _id: a.id, prototypeToken: { ...fix(), ...((isHero(a) && owned(a)) ? { actorLink: true } : {}) } })));
  for (const scene of game.scenes) {
    if (scene.tokens.size) await scene.updateEmbeddedDocuments("Token", scene.tokens.map(t => ({ _id: t.id, ...fix(t) })));
  }
  await game.settings.set(SYSTEM_ID, DONE, 2);
}
