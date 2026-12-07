/**
 * The border of the tokens: Foundry's own dynamic token ring with the system's picture (assets/tokens), and the subject
 * (any picture, square or not) cut in a circle inside it. Its color is the token's ring color (Token HUD or token
 * configuration); without one, the main color of the picture. Bestiary creatures come with it (flag `criatura`). The
 * sheet keeps the whole picture. If the GM picks one of Foundry's rings in the settings, only the creatures are cut.
 */
import { SYSTEM_ID } from "./config.mjs";

/** States of the ring's shader that Foundry does not use: cut the subject; replace the border's beige by the color. */
const CUT = 0x40;
const DYE = 0x80;
/** The red channel of the border's flat beige: there the color shows as it is, and its shade darkens it. */
const BEIGE = "0.7176";
/** When a picture's color cannot be read. */
const FALLBACK = 0xb79a75;
/** The id of the system's ring in Foundry's settings. */
const OWN = "guerreirosmagicos";
/** The picture of Foundry's rings has an empty margin around it: this much of it is the ring, which then fills the square. */
const FILL = 0.79;
const DONE = "bordaBestiario";
const CUTS = "recortesTokens";
/** The pictures of the compendiums and their square cuts for the token (tools/tokens.py). */
const PICTURES = `systems/${SYSTEM_ID}/assets/imagens/`;
const CUT_PICTURES = `systems/${SYSTEM_ID}/assets/tokens/recortes/`;
/** What a creature's token gets. */
export const RING = { ring: { enabled: true }, texture: { fit: "cover" } };

const L = key => game.i18n.localize(`GM.Border.${key}`);
const isCreature = actor => !!actor?.getFlag?.(SYSTEM_ID, "criatura");
const ownRing = () => CONFIG.Token.ring.id === OWN;
const isCut = token => ownRing() || isCreature(token?.actor);

/** Call during the `init` hook: the ring and its shader are set when Foundry opens the registration. */
export function registerTokenBorder() {
  const { DynamicRingData, TokenRing } = foundry.canvas.placeables.tokens;
  const { TokenRingSamplerShader } = foundry.canvas.rendering.shaders;

  class CutRingShader extends TokenRingSamplerShader {
    static _batchFragmentShader = super._batchFragmentShader.replace(
      "vec4 processedColor = processTokenColor(alphaAdjustedColor);",
      `vec4 processedColor = processTokenColor(alphaAdjustedColor);
    if ( hasState(${CUT}U) ) processedColor = mix(processedColor, vec4(processedColor.a), smoothstep(0.88, 0.95, min(color.r, min(color.g, color.b)))); // off-white becomes white
    if ( hasState(${CUT}U) ) processedColor *= 1.0 - smoothstep(vRingColorBand.x - 0.012, vRingColorBand.x + 0.004, dist);`
    ).replace(
      // The same white ground for all: many pictures are transparent, others were drawn on white
      "vec4 blendedResult = blend(processedColor,",
      `if ( hasState(${CUT}U) ) {
      float inside = 1.0 - smoothstep(vRingColorBand.x - 0.012, vRingColorBand.x + 0.004, dist);
      backgroundColor = mix(backgroundColor, vec4(1.0), inside);
      ringColor *= 1.0 - inside; // the ring's inner shadow
    }
    vec4 blendedResult = blend(processedColor,`
    ).replace(
      "// Compute pulse factor,",
      `if ( hasState(${DYE}U) ) redChannel = min(redChannel / ${BEIGE}, 1.0);

      // Compute pulse factor,`
    );
  }

  // The picture fits the inner circle; one taller than wide is read from near its top (where the face is)
  CutRingShader._batchVertexShader = TokenRingSamplerShader._batchVertexShader.replace(
    "textureCoord = (aTextureCoord - 0.5) * aTextureScaleCorrection + 0.5;",
    `textureCoord = (aTextureCoord - 0.5) * aTextureScaleCorrection + 0.5;
      if ( (vStates & ${CUT}U) == ${CUT}U ) {
        if ( aRingColorBand.x > 0.0 ) textureCoord = (textureCoord - 0.5) * min(aScaleCorrection.x, aScaleCorrection.y) / aRingColorBand.x + 0.5;
        if ( aScaleCorrection.y > aScaleCorrection.x ) textureCoord.y -= 0.46 * (1.0 - (aScaleCorrection.x / aScaleCorrection.y));
      }`
  );

  class CutRing extends TokenRing {
    // These read private members of the core class: they must run on it
    static createAssetsUVs() { return TokenRing.createAssetsUVs(); }
    static getRingDataBySize(size) { return TokenRing.getRingDataBySize(size); }

    configureSize(options = {}) {
      // (In the grid fit mode Foundry already makes its ring fill the square, and the system's has no margin)
      const fill = !ownRing() && isCut(this.token) && !CONFIG.Token.ring.isGridFitMode;
      super.configureSize(fill ? { ...options, scaleMultiplier: (options.scaleMultiplier ?? 1) * FILL } : options);
      this.#useMainColor();
    }

    configureVisuals() {
      this.#useMainColor();
      super.configureVisuals();
      if (isCut(this.token)) this.effects |= CUT;
      if (!ownRing()) return;
      this.effects |= DYE;
      // White is a color as any other (Foundry reads it as none)
      const chosen = Color.from(this.token.getRingColors()?.ring ?? this.token.document.ring.colors.ring);
      if (chosen.valid) this.ringColorLittleEndian = chosen.littleEndian;
    }

    /** What the border is without a color chosen. */
    #useMainColor() {
      if (ownRing()) this.defaultRingColorLittleEndian = mainColor(this.token).littleEndian;
    }
  }

  Hooks.on("initializeDynamicTokenRingConfig", config => {
    config.addConfig(OWN, new DynamicRingData({ id: OWN, label: "GM.Border.ring", spritesheet: `systems/${SYSTEM_ID}/assets/tokens/border-token-base.json` }));
    // The ring of a world whose GM has not picked another
    game.settings.settings.get("core.dynamicTokenRing").default = OWN;
    for (const id of Object.keys(config.configLabels ?? {})) {
      const c = config.getConfig(id);
      if ((c?.framework?.shaderClass === TokenRingSamplerShader) && (c.framework.ringClass === TokenRing)) Object.assign(c.framework, { shaderClass: CutRingShader, ringClass: CutRing });
    }
  });

  game.settings.register(SYSTEM_ID, DONE, { scope: "world", config: false, type: Boolean, default: false });
  game.settings.register(SYSTEM_ID, CUTS, { scope: "world", config: false, type: Boolean, default: false });
  Hooks.once("ready", dressOldTokens);
  Hooks.once("ready", useCutPictures);
  Hooks.on("renderTokenHUD", addColorButton);
}

/** Once per world: the creatures already imported, and their tokens on the scenes, get the border too. */
async function dressOldTokens() {
  if ((game.users.activeGM?.isSelf !== true) || game.settings.get(SYSTEM_ID, DONE)) return;
  const actors = game.actors.filter(a => isCreature(a) && !a.prototypeToken.ring.enabled);
  if (actors.length) await Actor.updateDocuments(actors.map(a => ({ _id: a.id, prototypeToken: RING })));
  for (const scene of game.scenes) {
    const tokens = scene.tokens.filter(t => isCreature(t.baseActor) && !t.ring.enabled);
    if (tokens.length) await scene.updateEmbeddedDocuments("Token", tokens.map(t => ({ _id: t.id, ...RING })));
  }
  await game.settings.set(SYSTEM_ID, DONE, true);
}

/** Once per world: the actors and tokens imported before the cuts existed take the square cut of their picture. */
async function useCutPictures() {
  if ((game.users.activeGM?.isSelf !== true) || game.settings.get(SYSTEM_ID, CUTS)) return;
  const cutOf = src => (src?.startsWith(PICTURES) ? CUT_PICTURES + src.slice(PICTURES.length) : null);
  const all = [...game.actors.map(a => a.prototypeToken.texture.src), ...game.scenes.contents.flatMap(s => s.tokens.map(t => t.texture.src))];
  const exists = new Map();
  for (const src of new Set(all.map(cutOf).filter(Boolean))) {
    exists.set(src, await fetch(foundry.utils.getRoute(src), { method: "HEAD" }).then(r => r.ok).catch(() => false));
  }
  const swap = src => (exists.get(cutOf(src)) ? cutOf(src) : null);
  const actors = game.actors.filter(a => swap(a.prototypeToken.texture.src));
  if (actors.length) await Actor.updateDocuments(actors.map(a => ({ _id: a.id, "prototypeToken.texture.src": swap(a.prototypeToken.texture.src) })));
  for (const scene of game.scenes) {
    const tokens = scene.tokens.filter(t => swap(t.texture.src));
    if (tokens.length) await scene.updateEmbeddedDocuments("Token", tokens.map(t => ({ _id: t.id, "texture.src": swap(t.texture.src) })));
  }
  await game.settings.set(SYSTEM_ID, CUTS, true);
}

/* -------------------------------------------- */
/*  The color                                   */
/* -------------------------------------------- */

/** Main colors already read, by picture. */
const MAIN = new WeakMap();

/** The main color of a token's picture. */
function mainColor(token) {
  const base = (token?.mesh?.texture ?? token?.texture)?.baseTexture;
  const source = base?.resource?.source;
  if (!base?.valid || !source) return Color.from(FALLBACK);
  if (!MAIN.has(base)) MAIN.set(base, readColor(source) ?? Color.from(FALLBACK));
  return MAIN.get(base);
}

/** The most common color of what is drawn: the white (or empty) ground is left out, grays and black lines count less. */
function readColor(source) {
  const N = 64;
  const bins = new Map();
  try {
    const ctx = Object.assign(document.createElement("canvas"), { width: N, height: N }).getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, N, N);
    const { data } = ctx.getImageData(0, 0, N, N);
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b, a] = data.subarray(i, i + 4);
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if ((a < 128) || (min > 215)) continue;
      const weight = ((max < 48) ? 0.15 : 0.35) + ((max - min) / 255);
      const id = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      const bin = bins.get(id) ?? { w: 0, r: 0, g: 0, b: 0 };
      bin.w += weight;
      bin.r += r * weight;
      bin.g += g * weight;
      bin.b += b * weight;
      bins.set(id, bin);
    }
  } catch {
    return null; // its server does not let the pixels be read
  }
  const best = [...bins.values()].sort((x, y) => y.w - x.w)[0];
  return best ? Color.fromRGB([best.r, best.g, best.b].map(c => c / best.w / 255)) : null;
}

/** The button of the Token HUD. */
function addColorButton(hud, html) {
  const root = html instanceof HTMLElement ? html : html[0];
  const token = hud.object;
  if (!token?.document.ring.enabled || !token.document.isOwner || !ownRing() || root.querySelector(".gm-borda")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "control-icon gm-borda";
  button.dataset.tooltip = "";
  button.setAttribute("aria-label", L("color"));
  button.innerHTML = `<i class="fa-solid fa-palette" inert></i>`;
  button.addEventListener("click", () => chooseColor(token));
  root.querySelector(".col.left")?.append(button);
}

/** Choose the border's color of the token (and of the other ones selected). */
async function chooseColor(token) {
  const tokens = [...new Set([token, ...canvas.tokens.controlled])].filter(t => t.document.isOwner && t.document.ring.enabled);
  const now = Color.from(token.document.ring.colors.ring);
  const shown = now.valid ? now : mainColor(token);
  const read = button => ({ cor: button.form.elements.cor.value, ficha: button.form.elements.ficha.checked });
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: L("color") }, classes: ["guerreirosmagicos", "gm-dialog"], rejectClose: false,
    content: `<div class="form-group"><label>${L("color")}</label><div class="form-fields"><color-picker name="cor" value="${shown.css}"></color-picker></div></div>
      <p class="hint">${L("hint")}</p>
      <div class="form-group"><label>${L("sheet")}</label><div class="form-fields"><input type="checkbox" name="ficha"></div></div>`,
    buttons: [
      { action: "ok", label: L("use"), icon: "fa-solid fa-check", default: true, callback: (event, button) => read(button) },
      { action: "auto", label: L("auto"), icon: "fa-solid fa-image", callback: (event, button) => ({ ...read(button), cor: null }) }
    ]
  });
  if (!answer || (answer.cor && !Color.from(answer.cor).valid)) return;
  const ring = { colors: { ring: answer.cor || null } };
  await token.scene.updateEmbeddedDocuments("Token", tokens.map(t => ({ _id: t.id, ring: foundry.utils.deepClone(ring) })));
  if (!answer.ficha) return;
  for (const id of new Set(tokens.map(t => t.document.actorId))) {
    const actor = game.actors.get(id);
    if (actor?.isOwner) await actor.update({ prototypeToken: { ring: foundry.utils.deepClone(ring) } });
  }
}
