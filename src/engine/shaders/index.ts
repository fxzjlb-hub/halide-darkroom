import fullscreenVert from './fullscreen.vert.glsl?raw';
import pass0LinearizeFrag from './pass0_linearize.frag.glsl?raw';
import pass1aHalationExtractFrag from './pass1a_halation_extract.frag.glsl?raw';
import pass1bKawaseDownFrag from './pass1b_kawase_down.frag.glsl?raw';
import pass1cKawaseUpFrag from './pass1c_kawase_up.frag.glsl?raw';
import pass1dHalationMergeFrag from './pass1d_halation_merge.frag.glsl?raw';
import pass2EmulsionFrag from './pass2_emulsion.frag.glsl?raw';
import pass3GrainFrag from './pass3_grain.frag.glsl?raw';
import pass4OutputFrag from './pass4_output.frag.glsl?raw';

/**
 * Halide Darkroom — Pure GLSL ES 3.00 Shader Sources
 *
 * Drawing contract:
 * - Every fragment pass shares `SHADERS.fullscreenVert`, which emits a fullscreen triangle
 *   using `gl_VertexID` (no VBO required; bind an empty VAO and call `gl.drawArrays(gl.TRIANGLES, 0, 3)`).
 *
 * Global Coordinate Convention (strictly enforced across Pass 0, Pass 1b/1c, Pass 3, Pass 4):
 * - Input image buffers are uploaded top-down with `gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)`.
 * - All offscreen FBOs (Pass 0..3 and Pass 4 tile readback) therefore hold row 0 (top edge) at
 *   `gl_FragCoord.y = 0.5`.
 * - For every offscreen pass, full-image top-down pixel coordinates are:
 *     `fullPx = uTileOriginPx + gl_FragCoord.xy`
 *   where `uTileOriginPx = [tileSpec.paddedRect.left, tileSpec.paddedRect.top]`
 *   (or `[0, 0]` for full-frame rendering).
 * - Only when Pass 4 renders directly to the display canvas (default framebuffer), set `uFlipY = 1`
 *   so Pass 4 flips sampled UV Y and local `gl_FragCoord.y` for screen presentation.
 *
 * Dual Kawase Pyramid Sizing & Alignment Contract (K = 5, alignment = 32 px):
 * - Tile `paddedRect.left` and `paddedRect.top` are exact multiples of 32 (`2^5`).
 * - Level `k` (`1..5`) has exact integer dimensions `max(1, ceil(tileW / 2^k)) x max(1, ceil(tileH / 2^k))`
 *   (matching `computePyramidLevelDimensions()` in `src/shared/tiling.ts`).
 * - `pass1b_kawase_down` samples at exact `2.0 * gl_FragCoord.xy` in `uSrcResolution`.
 * - `pass1c_kawase_up` samples at exact `0.5 * gl_FragCoord.xy` in `uSrcResolution`.
 * - Recommended `uSpread`: `clamp((radiusNorm * min(W, H)) / 18.0, 0.5, 3.0)` so effective
 *   blur energy stays well inside `paddingPx = ceil(maxRadius * min(W, H) * 3.0) + 16`.
 */
export const SHADERS = {
  fullscreenVert,
  pass0LinearizeFrag,
  pass1aHalationExtractFrag,
  pass1bKawaseDownFrag,
  pass1cKawaseUpFrag,
  pass1dHalationMergeFrag,
  pass2EmulsionFrag,
  pass3GrainFrag,
  pass4OutputFrag,
} as const;

export type ShaderKey = keyof typeof SHADERS;

/**
 * Exact uniform name contract per pass (zero typos when wiring in WebGLFilmEngine).
 */
export const SHADER_UNIFORMS = {
  pass0: [
    'uInputTex',
    'uInputColorSpace',
    'uSrcToRec709',
    'uTileSizePx',
    'uTileOriginPx',
    'uFullResolution',
    'uMtfSoftness',
    'uEv',
    'uVignetteStrength',
  ],
  pass1a: ['uBaseTex', 'uThreshold', 'uKnee', 'uPower'],
  pass1b: ['uSrcTex', 'uSrcResolution', 'uSpread'],
  pass1c: ['uSrcTex', 'uSrcResolution', 'uDstResolution', 'uSpread'],
  pass1d: [
    'uBaseTex',
    'uHaloCoreTex',
    'uHaloWideTex',
    'uBloomTex',
    'uHalationColor',
    'uHalationIntensity',
    'uBloomIntensity',
  ],
  pass2: [
    'uInputTex',
    'uWbGain',
    'uEmulsionMatrix',
    'uIsMonochrome',
    'uBwSpectralWeights',
    'uPushPull',
    'uDMin',
    'uDMax',
    'uGamma',
    'uExposureBias',
    'uToeSoftness',
    'uShoulderHardness',
    'uPathToWhite',
    'uPrintGamma',
    'uPaperWhiteTint',
    'uTemperature',
    'uContrast',
    'uSaturation',
  ],
  pass3: [
    'uInputTex',
    'uTileOriginPx',
    'uFullResolution',
    'uFormatShortEdgeMm',
    'uGrainIntensity',
    'uGrainSizeMicrons',
    'uClumpiness',
    'uChromaNoise',
    'uIsMonochrome',
    'uGrainSeed',
  ],
  pass4: [
    'uInputTex',
    'uOriginalTex',
    'uRec709ToDst',
    'uOutputColorSpace',
    'uTileSizePx',
    'uTileOriginPx',
    'uFullResolution',
    'uQuantMax',
    'uFlipY',
    'uCompareMode',
    'uSplitPosition',
    'uBorderEnabled',
    'uBorderTopTex',
    'uBorderBottomTex',
    'uBorderMetrics',
    'uBorderNotchStyle',
  ],
} as const;
