/**
 * The bars and the name of every token (user's request, 2026-12-03): three bars stacked above the token, from the top
 * Barreira (only while it has points), Energia Vital and Mana; the name always shown, to everyone. Foundry only has two
 * bars and draws one under the token, so the Token class is replaced; bar1/bar2 stay energia/mana so Foundry still
 * animates them. Every new actor and token gets that setup, and the old ones get it once per world.
 */
import { SYSTEM_ID } from "./config.mjs";

const { TOKEN_DISPLAY_MODES: MODES } = CONST;
const DONE = "barrasTokens";
/** The token setup the system wants, for a prototype token or a token. */
export const TOKEN_DEFAULTS = { displayName: MODES.ALWAYS, bar1: { attribute: "energia" }, bar2: { attribute: "mana" } };
/** Colors of each bar, empty to full. */
const COLORS = { barreira: ["#7d8fd6", "#dff6ff"], vida: ["#c0262d", "#6fd36a"], mana: ["#3b2a8f", "#58b4ff"] };

/** A bar of the token: { value, max } read from the token's own bar when it tracks the same thing (it animates). */
function barData(doc, key, attribute) {
  const own = doc[key];
  if ((own?.attribute === attribute) && Number.isFinite(Number(own.max))) return own;
  return foundry.utils.getProperty(doc.actor?.system ?? {}, attribute) ?? {};
}

/** Call during the `init` hook. */
export function registerTokenBars() {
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
          this.#drawRow(graphics[key], COLORS[key], data, width, bh, y, s);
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
    const proto = data.prototypeToken ?? {};
    actor.updateSource({ prototypeToken: { ...TOKEN_DEFAULTS, displayBars: proto.displayBars || MODES.OWNER } });
  });
  Hooks.on("preCreateToken", token => token.updateSource({ ...TOKEN_DEFAULTS, displayBars: token._source.displayBars || MODES.OWNER }));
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
  if ((game.users.activeGM?.isSelf !== true) || (game.settings.get(SYSTEM_ID, DONE) >= 1)) return;
  const fix = t => ({ ...TOKEN_DEFAULTS, displayBars: t.displayBars || MODES.OWNER });
  await Actor.updateDocuments(game.actors.map(a => ({ _id: a.id, prototypeToken: fix(a.prototypeToken) })));
  for (const scene of game.scenes) {
    if (scene.tokens.size) await scene.updateEmbeddedDocuments("Token", scene.tokens.map(t => ({ _id: t.id, ...fix(t) })));
  }
  await game.settings.set(SYSTEM_ID, DONE, 1);
}
