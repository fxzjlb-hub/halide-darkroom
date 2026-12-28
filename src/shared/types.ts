export type ColorSpaceId = 'srgb' | 'adobe-rgb' | 'display-p3' | 'prophoto-rgb';

/**
 * Numeric color space identifier matching GLSL shader uniforms:
 * 0 = sRGB / Rec.709, 1 = Adobe RGB (1998), 2 = Display P3, 3 = ProPhoto RGB (ROMM)
 */
export type ColorSpaceNumericId = 0 | 1 | 2 | 3;

export type FilmFormat = '135' | 'half-frame' | '120';

export const FILM_FORMAT_SHORT_EDGE_MM: Readonly<Record<FilmFormat, number>> = {
  '135': 24,
  'half-frame': 18,
  '120': 56,
};

export type FilmStockCategory = 'color-neg' | 'cinema' | 'slide' | 'bw';

export type FilmStockId =
  | 'sunburst-200'
  | 'silky-400'
  | 'silky-800'
  | 'ambermax-400'
  | 'retro-200'
  | 'breeze-200'
  | 'pastel-160'
  | 'vivid-100'
  | 'emerald-400'
  | 'urban-neg-400'
  | 'cinema-250d'
  | 'tungsten-800t'
  | 'velvet-50'
  | 'azure-100vs'
  | 'chrome-100'
  | 'truechrome-100f'
  | 'street-400-bw'
  | 'mono-400-bw'
  | 'silver-100-bw';

export type BitDepth = 8 | 16;

/**
 * Pixel integer peak range:
 * - 255   : standard 8-bit unsigned
 * - 32768 : Adobe Photoshop 16-bit internal fixed-point scale (imaging API)
 * - 65535 : standard 16-bit unsigned PNG / TIFF
 */
export type SampleMax = 255 | 32768 | 65535;

export type Vec3 = [number, number, number];

/**
 * Row-major 3x3 matrix:
 * [ m00, m01, m02,
 *   m10, m11, m12,
 *   m20, m21, m22 ]
 * Use mat3ToColumnMajorFloat32() before passing to gl.uniformMatrix3fv(..., false, ...).
 */
export type Mat3 = [
  number, number, number,
  number, number, number,
  number, number, number,
];

export interface HDCurveParams {
  /** Base + fog minimum negative density per channel (controls shadow floor & shadow color cast). */
  dMin: Vec3;
  /** Maximum negative density per channel (controls highlight shoulder ceiling). */
  dMax: Vec3;
  /** Characteristic curve slope (gamma) per channel in log10 exposure domain. */
  gamma: Vec3;
  /** Midpoint log10 exposure bias H0 per channel (typically around -0.74 for 18% middle gray). */
  exposureBias: Vec3;
  /** Toe softness parameter controlling shadow roll-off transition. */
  toeSoftness: number;
  /** Shoulder roll-off hardness controlling high-exposure asymptotic compression. */
  shoulderHardness: number;
  /** Highlight chromaticity desaturation strength ("Path to White") in [0, 1]. */
  pathToWhite: number;
  /** Darkroom print paper contrast slope (negative-to-positive inversion stage). */
  printGamma: number;
  /** Paper base white reflectance tint multiplier (e.g., warm cream or neutral white). */
  paperWhiteTint: Vec3;
}

export interface HalationStockParams {
  enabled: boolean;
  /** Linear luminance threshold where halation onset begins. */
  threshold: number;
  /** Nonlinear exponent amplifying specular peaks above threshold. */
  power: number;
  /** Overall halation bleed intensity. */
  intensity: number;
  /** Scattering radius normalized against full-image short edge min(W, H). */
  radiusNorm: number;
  /** Spectral backscatter channel weights (R, G, B), e.g. [1.0, 0.18, 0.02] for red-orange bleed. */
  colorWeight: Vec3;
}

export interface BloomStockParams {
  /** Full-spectrum optical halation/veiling glare bloom intensity. */
  intensity: number;
  /** Bloom radius normalized against full-image short edge min(W, H). */
  radiusNorm: number;
}

export interface GrainStockParams {
  /** Base organic grain amplitude in density/log-luminance space. */
  intensity: number;
  /** Physical silver-halide/dye-cloud characteristic size in microns. */
  grainSizeMicrons: number;
  /** Weight of low-frequency dye-cloud clumping vs fine silver halide grain in [0, 1]. */
  clumpiness: number;
  /** Chroma separation factor across RGB channels in [0, 1] (0 for monochrome). */
  chromaNoise: number;
}

export interface OpticsStockParams {
  /** Gentle pre-emulsion MTF high-frequency roll-off blend in [0, 0.35]. */
  mtfSoftness: number;
  /** Natural cos^4(theta) lens falloff strength in [0, 1]. */
  vignetteStrength: number;
}

export type FilmBorderMidSymbol = 'tri-down' | 'diamond' | 'dot' | 'notch' | 'bar';

export type FilmBorderNotchStyle = 'none' | 'single-v' | 'twin-v' | 'round';

export interface FilmBorderSpec {
  /** Top-left frame counter code, e.g. "41" or "17A". */
  topLeftCode: string;
  /** Top rebate film stock label, e.g. "KODAK PORTRA 400". */
  topStockLabel: string;
  /** Top-right frame counter code, e.g. "42" or "18A". */
  topRightCode: string;
  /** Emulsion edge code, e.g. "400NC-2", "5219 800T", "RVP 50". */
  emulsionCode: string;
  /** Bottom-left frame marker, e.g. "▶ 1". */
  bottomLeftMarker: string;
  /** Bottom-center geometric film-edge marker symbol. */
  bottomMidSymbol: FilmBorderMidSymbol;
  /** Bottom-right frame marker, e.g. "▶ 2". */
  bottomRightMarker: string;
  /** Stock-tailored orange-amber rebate lettering color (CSS hex). */
  textColor: string;
  /** Top and bottom black border height as ratio of short edge (~0.046–0.056). */
  railHeightRatio: number;
  /** Left and right black border width as ratio of short edge (~0.020–0.026). */
  sideWidthRatio: number;
  /** Subtle organic film-gate edge irregularity (0.2–0.8). */
  edgeRoughness: number;
  /** Unique camera film-gate notch profile per stock. */
  notchStyle: FilmBorderNotchStyle;
  /** Subtle rounded corner radius for the inner film-gate window (0.002–0.006). */
  cornerRadius: number;
}

export interface FilmStock {
  id: FilmStockId;
  category: FilmStockCategory;
  name: string;
  subtitle: string;
  iso: number;
  isMonochrome: boolean;
  /** Hex accent color used on the film canister selector card. */
  canisterAccent: string;
  /** Panchromatic spectral sensitivity weights for monochrome stocks. */
  bwSpectralWeights?: Vec3;
  /** Nominal film color-temperature balance multipliers (e.g. 3200K tungsten vs 5500K daylight). */
  whiteBalanceGain: Vec3;
  /** Row-major 3x3 DIR coupler spectral sensitivity / inter-image inhibition matrix. */
  emulsionMatrix: Mat3;
  hdCurve: HDCurveParams;
  halation: HalationStockParams;
  bloom: BloomStockParams;
  grain: GrainStockParams;
  optics: OpticsStockParams;
  /** Authentic scanned film-gate border & stock-specific orange rebate markings. */
  border: FilmBorderSpec;
}

/**
 * User-controlled darkroom parameters stored in UI state and layer metadata snapshots.
 * Stock-relative controls use scale multipliers (default 1.0) or additive offsets (default 0.0)
 * so switching film stocks immediately adopts each stock's calibrated physics.
 */
export interface DarkroomParams {
  stockId: FilmStockId;
  /** Physical exposure compensation in stops (-3.0 to +3.0 EV). */
  exposureEv: number;
  /** Development Push/Pull in stops (-2.0 to +2.0); shifts speed and effective gamma. */
  pushPull: number;
  /** Warm/cool color temperature shift (-1.0 cool to +1.0 warm, default 0.0). */
  temperature: number;
  /** Print-grade contrast adjustment (-1.0 softer to +1.0 punchier, default 0.0). */
  contrast: number;
  /** Output chroma saturation adjustment (-1.0 monochrome to +1.0 vivid, default 0.0). */
  saturation: number;
  /** Additive adjustment to stock shoulderHardness (-0.5 to +0.5). */
  shoulderOffset: number;
  /** Additive adjustment to stock shadow D-min floor (-0.08 to +0.12). */
  shadowDMinOffset: number;
  inputColorSpace: ColorSpaceId;
  outputColorSpace: ColorSpaceId;
  /** Master halation enable toggle. */
  halationEnabled: boolean;
  /** Multiplier applied to stock halation intensity (0.0 to 2.5). */
  halationIntensityScale: number;
  /** Multiplier applied to stock halation radiusNorm (0.25 to 2.5). */
  halationRadiusScale: number;
  /** Additive offset applied to stock halation threshold (-0.4 to +0.8). */
  halationThresholdOffset: number;
  /** Multiplier applied to stock optical bloom intensity (0.0 to 2.5). */
  bloomScale: number;
  /** Multiplier applied to stock cos^4 vignette strength (0.0 to 2.0). */
  vignetteScale: number;
  /** Multiplier applied to stock MTF softening (0.0 to 2.0). */
  mtfSoftnessScale: number;
  /** Multiplier applied to stock grain intensity (0.0 to 2.5). */
  grainIntensityScale: number;
  /** Film format determining physical frame short edge for scale-invariant grain. */
  filmFormat: FilmFormat;
  /** Deterministic grain hash seed (kept constant across tiles for seamless export). */
  grainSeed: number;
  /** Toggle scanned black film border with per-stock orange rebate markings. */
  filmBorderEnabled: boolean;
}

/**
 * Fully resolved concrete physical parameters consumed directly by WebGLFilmEngine.
 */
export interface ResolvedRenderParams {
  stockId: FilmStockId;
  isMonochrome: boolean;
  inputColorSpace: ColorSpaceId;
  outputColorSpace: ColorSpaceId;
  exposureEv: number;
  pushPull: number;
  temperature: number;
  contrast: number;
  saturation: number;
  mtfSoftness: number;
  vignetteStrength: number;
  bwSpectralWeights: Vec3;
  whiteBalanceGain: Vec3;
  emulsionMatrix: Mat3;
  hdCurve: HDCurveParams;
  halation: {
    enabled: boolean;
    threshold: number;
    knee: number;
    power: number;
    intensity: number;
    radiusNorm: number;
    colorWeight: Vec3;
  };
  bloom: {
    intensity: number;
    radiusNorm: number;
  };
  grain: {
    intensity: number;
    grainSizeMicrons: number;
    clumpiness: number;
    chromaNoise: number;
    formatShortEdgeMm: number;
    seed: number;
  };
  filmBorderEnabled: boolean;
  border: FilmBorderSpec;
}

export interface PixelRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface TileSpec {
  index: number;
  col: number;
  row: number;
  cols: number;
  rows: number;
  fullWidth: number;
  fullHeight: number;
  /** Target non-overlapping output region in full-image top-left pixel coordinates. */
  innerRect: PixelRect;
  /** Expanded input region including overlap padding, with (left, top) aligned to alignmentPx (32px). */
  paddedRect: PixelRect;
  /** Offset of innerRect relative to paddedRect top-left: { x: innerRect.left - paddedRect.left, y: innerRect.top - paddedRect.top }. */
  cropOffset: {
    x: number;
    y: number;
  };
  paddingPx: number;
  alignmentPx: number;
}

export interface ImageBufferInput {
  width: number;
  height: number;
  bitDepth: BitDepth;
  sampleMax: SampleMax;
  colorSpace: ColorSpaceId;
  channels: 4;
  /** Chunky RGBA pixel buffer (length = width * height * 4). */
  data: Uint8Array | Uint16Array | Float32Array;
}

export interface EngineCapabilities {
  webgl2: boolean;
  floatFbo: boolean;
  halfFloatFbo: boolean;
  halfFloatLinear: boolean;
  floatLinear: boolean;
  maxTextureSize: number;
  renderer: string;
  vendor: string;
  shaderWarnings: string[];
}

export interface HistogramData {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  maxCount: number;
  pixelCount: number;
  /** Fraction [0..1] of pixels in the upper highlight shoulder compression zone. */
  shoulderHighlightRatio: number;
  /** Fraction [0..1] of pixels near deep D-min shadows. */
  shadowClipRatio: number;
  /** True when meaningful highlight energy is actively engaging H&D shoulder compression. */
  isShoulderCompressing: boolean;
}

export type ExportStatus = 'idle' | 'running' | 'completed' | 'cancelled' | 'error';

export interface ExportProgress {
  jobId: string;
  completedTiles: number;
  totalTiles: number;
  elapsedMs: number;
  status: ExportStatus;
  message?: string;
}

export interface LayerSnapshotMetadata {
  schemaVersion: 1;
  pluginId: 'com.halidedarkroom.uxp';
  pluginVersion: string;
  stockId: FilmStockId;
  stockName: string;
  params: DarkroomParams;
  createdAt: string;
}

export interface DocumentMeta {
  docId: number;
  name: string;
  width: number;
  height: number;
  bitDepth: BitDepth;
  sampleMax: SampleMax;
  colorSpace: ColorSpaceId;
  activeLayerName?: string;
  savedSnapshot?: LayerSnapshotMetadata | null;
}
