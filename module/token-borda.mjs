/**
 * The border of the bestiary's tokens: Foundry's own dynamic token ring, with the picture (any picture, square or not)
 * cut in a circle inside it. Only creatures (flag `criatura`) are cut; every other ringed token stays as Foundry draws
 * it. The sheet keeps the whole picture.
 */
import { SYSTEM_ID } from "./config.mjs";

/** A state of the ring's shader that Foundry does not use: cut the subject. */
const CUT = 0x40;
/** The ring's picture has an empty margin around it: this much of it is the ring, which then fills the square. */
const FILL = 0.79;
const DONE = "bordaBestiario";
/** What a creature's token gets. */
export const RING = { ring: { enabled: true }, texture: { fit: "cover" } };

const isCreature = actor => !!actor?.getFlag?.(SYSTEM_ID, "criatura");

/** Call during the `init` hook: the ring and its shader are set when Foundry opens the registration. */
export function registerTokenBorder() {
  const { TokenRing } = foundry.canvas.placeables.tokens;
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
      // (In the grid fit mode Foundry already makes the ring fill the square)
      const fill = isCreature(this.token?.actor) && !CONFIG.Token.ring.isGridFitMode;
      super.configureSize(fill ? { ...options, scaleMultiplier: (options.scaleMultiplier ?? 1) * FILL } : options);
    }

    configureVisuals() {
      super.configureVisuals();
      if (isCreature(this.token?.actor)) this.effects |= CUT;
    }
  }

  Hooks.on("initializeDynamicTokenRingConfig", config => {
    for (const id of Object.keys(config.configLabels ?? {})) {
      const c = config.getConfig(id);
      if ((c?.framework?.shaderClass === TokenRingSamplerShader) && (c.framework.ringClass === TokenRing)) Object.assign(c.framework, { shaderClass: CutRingShader, ringClass: CutRing });
    }
  });

  game.settings.register(SYSTEM_ID, DONE, { scope: "world", config: false, type: Boolean, default: false });
  Hooks.once("ready", dressOldTokens);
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
