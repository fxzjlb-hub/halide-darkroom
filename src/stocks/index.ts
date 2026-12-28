import {
  FILM_FORMAT_SHORT_EDGE_MM,
  type DarkroomParams,
  type FilmStock,
  type FilmStockCategory,
  type FilmStockId,
  type ResolvedRenderParams,
  type Vec3,
} from '../shared/types';
import { AMBERMAX_400 } from './ambermax400';
import { AZURE_100VS } from './azure100vs';
import { BREEZE_200 } from './breeze200';
import { CHROME_100 } from './chrome100';
import { CINEMA_250D } from './cinema250d';
import { EMERALD_400 } from './emerald400';
import { MONO_400_BW } from './mono400bw';
import { PASTEL_160 } from './pastel160';
import { RETRO_200 } from './retro200';
import { SILKY_400 } from './silky400';
import { SILKY_800 } from './silky800';
import { SILVER_100_BW } from './silver100bw';
import { STREET_400_BW } from './street400bw';
import { SUNBURST_200 } from './sunburst200';
import { TRUECHROME_100F } from './truechrome100f';
import { TUNGSTEN_800T } from './tungsten800t';
import { URBAN_NEG_400 } from './urbanNeg400';
import { VELVET_50 } from './velvet50';
import { VIVID_100 } from './vivid100';

export {
  SUNBURST_200,
  SILKY_400,
  SILKY_800,
  AMBERMAX_400,
  RETRO_200,
  BREEZE_200,
  PASTEL_160,
  VIVID_100,
  EMERALD_400,
  URBAN_NEG_400,
  CINEMA_250D,
  TUNGSTEN_800T,
  VELVET_50,
  AZURE_100VS,
  CHROME_100,
  TRUECHROME_100F,
  STREET_400_BW,
  MONO_400_BW,
  SILVER_100_BW,
};

export interface FilmStockCategoryMeta {
  id: FilmStockCategory;
  label: string;
}

export const FILM_STOCK_CATEGORIES: readonly FilmStockCategoryMeta[] = [
  { id: 'color-neg', label: '彩负' },
  { id: 'cinema', label: '电影' },
  { id: 'slide', label: '反转' },
  { id: 'bw', label: '黑白' },
];

export const FILM_STOCKS: Readonly<Record<FilmStockId, FilmStock>> = {
  'sunburst-200': SUNBURST_200,
  'silky-400': SILKY_400,
  'silky-800': SILKY_800,
  'ambermax-400': AMBERMAX_400,
  'retro-200': RETRO_200,
  'breeze-200': BREEZE_200,
  'pastel-160': PASTEL_160,
  'vivid-100': VIVID_100,
  'emerald-400': EMERALD_400,
  'urban-neg-400': URBAN_NEG_400,
  'cinema-250d': CINEMA_250D,
  'tungsten-800t': TUNGSTEN_800T,
  'velvet-50': VELVET_50,
  'azure-100vs': AZURE_100VS,
  'chrome-100': CHROME_100,
  'truechrome-100f': TRUECHROME_100F,
  'street-400-bw': STREET_400_BW,
  'mono-400-bw': MONO_400_BW,
  'silver-100-bw': SILVER_100_BW,
};

/**
 * Ordered catalog of all 19 film stocks grouped by photographic family:
 * Color Negative (10) -> Cinema (2) -> Slide (4) -> Black & White (3).
 */
export const FILM_STOCK_LIST: readonly FilmStock[] = [
  SUNBURST_200,
  SILKY_400,
  SILKY_800,
  AMBERMAX_400,
  RETRO_200,
  BREEZE_200,
  PASTEL_160,
  VIVID_100,
  EMERALD_400,
  URBAN_NEG_400,
  CINEMA_250D,
  TUNGSTEN_800T,
  VELVET_50,
  AZURE_100VS,
  CHROME_100,
  TRUECHROME_100F,
  STREET_400_BW,
  MONO_400_BW,
  SILVER_100_BW,
];

export const DEFAULT_STOCK_ID: FilmStockId = 'tungsten-800t';

export const DEFAULT_DARKROOM_PARAMS: Readonly<DarkroomParams> = {
  stockId: DEFAULT_STOCK_ID,
  exposureEv: 0.0,
  pushPull: 0.0,
  temperature: 0.0,
  contrast: 0.0,
  saturation: 0.0,
  shoulderOffset: 0.0,
  shadowDMinOffset: 0.0,
  inputColorSpace: 'srgb',
  outputColorSpace: 'srgb',
  halationEnabled: true,
  halationIntensityScale: 1.0,
  halationRadiusScale: 1.0,
  halationThresholdOffset: 0.0,
  bloomScale: 1.0,
  vignetteScale: 1.0,
  mtfSoftnessScale: 1.0,
  grainIntensityScale: 1.0,
  filmFormat: '135',
  grainSeed: 1337,
  filmBorderEnabled: false,
};

const DEFAULT_BW_WEIGHTS: Vec3 = [0.2126, 0.7152, 0.0722];

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

export function getFilmStock(stockId: FilmStockId): FilmStock {
  return FILM_STOCKS[stockId] ?? TUNGSTEN_800T;
}

export function createDefaultDarkroomParams(
  stockId: FilmStockId = DEFAULT_STOCK_ID,
): DarkroomParams {
  return {
    ...DEFAULT_DARKROOM_PARAMS,
    stockId,
  };
}

/**
 * Resolves a film stock's calibrated physical recipe together with user darkroom adjustments
 * into strictly clamped concrete uniforms ready for WebGLFilmEngine.
 */
export function resolveRenderParams(
  stock: FilmStock,
  userParams: DarkroomParams,
): ResolvedRenderParams {
  const exposureEv = clamp(userParams.exposureEv, -3.0, 3.0);
  const pushPull = clamp(userParams.pushPull, -2.0, 2.0);
  const temperature = clamp(userParams.temperature ?? 0.0, -1.0, 1.0);
  const contrast = clamp(userParams.contrast ?? 0.0, -1.0, 1.0);
  const saturation = clamp(userParams.saturation ?? 0.0, -1.0, 1.0);
  const shoulderHardness = clamp(
    stock.hdCurve.shoulderHardness + userParams.shoulderOffset,
    0.05,
    1.5,
  );
  const shadowOffset = clamp(userParams.shadowDMinOffset, -0.08, 0.12);
  const dMin: Vec3 = [
    clamp(stock.hdCurve.dMin[0] + shadowOffset, 0.0, 0.65),
    clamp(stock.hdCurve.dMin[1] + shadowOffset, 0.0, 0.65),
    clamp(stock.hdCurve.dMin[2] + shadowOffset, 0.0, 0.65),
  ];

  const halationThreshold = clamp(
    stock.halation.threshold + userParams.halationThresholdOffset,
    0.25,
    4.0,
  );
  const halationEnabled = Boolean(userParams.halationEnabled);
  const halationIntensity = halationEnabled
    ? clamp(stock.halation.intensity * userParams.halationIntensityScale, 0.0, 3.0)
    : 0.0;
  const halationRadiusNorm = clamp(
    stock.halation.radiusNorm * userParams.halationRadiusScale,
    0.002,
    0.12,
  );

  const bloomIntensity = clamp(stock.bloom.intensity * userParams.bloomScale, 0.0, 2.0);
  const bloomRadiusNorm = clamp(stock.bloom.radiusNorm, 0.002, 0.12);

  const mtfSoftness = clamp(
    stock.optics.mtfSoftness * userParams.mtfSoftnessScale,
    0.0,
    0.35,
  );
  const vignetteStrength = clamp(
    stock.optics.vignetteStrength * userParams.vignetteScale,
    0.0,
    1.0,
  );

  const grainIntensity = clamp(
    stock.grain.intensity * userParams.grainIntensityScale,
    0.0,
    0.25,
  );

  const formatShortEdgeMm = FILM_FORMAT_SHORT_EDGE_MM[userParams.filmFormat] ?? 24;

  return {
    stockId: stock.id,
    isMonochrome: stock.isMonochrome,
    inputColorSpace: userParams.inputColorSpace,
    outputColorSpace: userParams.outputColorSpace,
    exposureEv,
    pushPull,
    temperature,
    contrast,
    saturation,
    mtfSoftness,
    vignetteStrength,
    bwSpectralWeights: stock.bwSpectralWeights
      ? [stock.bwSpectralWeights[0], stock.bwSpectralWeights[1], stock.bwSpectralWeights[2]]
      : [DEFAULT_BW_WEIGHTS[0], DEFAULT_BW_WEIGHTS[1], DEFAULT_BW_WEIGHTS[2]],
    whiteBalanceGain: [
      stock.whiteBalanceGain[0],
      stock.whiteBalanceGain[1],
      stock.whiteBalanceGain[2],
    ],
    emulsionMatrix: [
      stock.emulsionMatrix[0], stock.emulsionMatrix[1], stock.emulsionMatrix[2],
      stock.emulsionMatrix[3], stock.emulsionMatrix[4], stock.emulsionMatrix[5],
      stock.emulsionMatrix[6], stock.emulsionMatrix[7], stock.emulsionMatrix[8],
    ],
    hdCurve: {
      dMin,
      dMax: [stock.hdCurve.dMax[0], stock.hdCurve.dMax[1], stock.hdCurve.dMax[2]],
      gamma: [stock.hdCurve.gamma[0], stock.hdCurve.gamma[1], stock.hdCurve.gamma[2]],
      exposureBias: [
        stock.hdCurve.exposureBias[0],
        stock.hdCurve.exposureBias[1],
        stock.hdCurve.exposureBias[2],
      ],
      toeSoftness: stock.hdCurve.toeSoftness,
      shoulderHardness,
      pathToWhite: stock.hdCurve.pathToWhite,
      printGamma: stock.hdCurve.printGamma,
      paperWhiteTint: [
        stock.hdCurve.paperWhiteTint[0],
        stock.hdCurve.paperWhiteTint[1],
        stock.hdCurve.paperWhiteTint[2],
      ],
    },
    halation: {
      enabled: halationEnabled,
      threshold: halationThreshold,
      knee: Math.max(0.08, halationThreshold * 0.22),
      power: stock.halation.power,
      intensity: halationIntensity,
      radiusNorm: halationRadiusNorm,
      colorWeight: [
        stock.halation.colorWeight[0],
        stock.halation.colorWeight[1],
        stock.halation.colorWeight[2],
      ],
    },
    bloom: {
      intensity: bloomIntensity,
      radiusNorm: bloomRadiusNorm,
    },
    grain: {
      intensity: grainIntensity,
      grainSizeMicrons: stock.grain.grainSizeMicrons,
      clumpiness: stock.grain.clumpiness,
      chromaNoise: stock.isMonochrome ? 0.0 : stock.grain.chromaNoise,
      formatShortEdgeMm,
      seed: Number.isFinite(userParams.grainSeed) ? userParams.grainSeed : 1337,
    },
    filmBorderEnabled: Boolean(userParams.filmBorderEnabled),
    border: { ...stock.border },
  };
}
