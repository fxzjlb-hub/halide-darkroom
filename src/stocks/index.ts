import {
  FILM_FORMAT_SHORT_EDGE_MM,
  type DarkroomParams,
  type FilmStock,
  type FilmStockId,
  type ResolvedRenderParams,
  type Vec3,
} from '../shared/types';
import { SILKY_400 } from './silky400';
import { STREET_400_BW } from './street400bw';
import { SUNBURST_200 } from './sunburst200';
import { TUNGSTEN_800T } from './tungsten800t';
import { URBAN_NEG_400 } from './urbanNeg400';

export {
  SUNBURST_200,
  SILKY_400,
  TUNGSTEN_800T,
  STREET_400_BW,
  URBAN_NEG_400,
};

export const FILM_STOCKS: Readonly<Record<FilmStockId, FilmStock>> = {
  'sunburst-200': SUNBURST_200,
  'silky-400': SILKY_400,
  'tungsten-800t': TUNGSTEN_800T,
  'street-400-bw': STREET_400_BW,
  'urban-neg-400': URBAN_NEG_400,
};

export const FILM_STOCK_LIST: readonly FilmStock[] = [
  SUNBURST_200,
  SILKY_400,
  TUNGSTEN_800T,
  STREET_400_BW,
  URBAN_NEG_400,
];

export const DEFAULT_STOCK_ID: FilmStockId = 'tungsten-800t';

export const DEFAULT_DARKROOM_PARAMS: Readonly<DarkroomParams> = {
  stockId: DEFAULT_STOCK_ID,
  exposureEv: 0.0,
  pushPull: 0.0,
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
  };
}
