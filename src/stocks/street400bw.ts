import type { FilmStock } from '../shared/types';

/**
 * Street 400 BW — 经典硬朗全色银盐黑白胶片 (inspired by classic 400 ISO cubic-grain panchromatic film)
 *
 * Physical character:
 * - Authentic panchromatic spectral sensitivity [0.34, 0.54, 0.12] (rich sky separation & bright skin)
 * - Punchy straight-line contrast with firm blacks and crisp midtone bite
 * - Restrained monochrome silver-halide halation (equal RGB weights)
 * - Prominent tactile cubic silver grain with strictly ZERO chroma noise
 */
export const STREET_400_BW: FilmStock = {
  id: 'street-400-bw',
  category: 'bw',
  name: 'Street 400 BW',
  subtitle: '经典硬朗黑白 · Tri-X 400',
  iso: 400,
  isMonochrome: true,
  canisterAccent: '#9CA3AF',
  bwSpectralWeights: [0.34, 0.54, 0.12],
  whiteBalanceGain: [1.0, 1.0, 1.0],
  emulsionMatrix: [
    1.0, 0.0, 0.0,
    0.0, 1.0, 0.0,
    0.0, 0.0, 1.0,
  ],
  hdCurve: {
    // Deep, crisp silver-gelatin base floor
    dMin: [0.095, 0.095, 0.095],
    dMax: [2.28, 2.28, 2.28],
    gamma: [0.76, 0.76, 0.76],
    exposureBias: [-0.74, -0.74, -0.74],
    toeSoftness: 0.36,
    shoulderHardness: 0.42,
    pathToWhite: 1.0,
    printGamma: 2.68,
    // Pure neutral silver-gelatin paper white
    paperWhiteTint: [1.0, 1.0, 1.0],
  },
  halation: {
    enabled: true,
    threshold: 1.08,
    power: 1.18,
    intensity: 0.18,
    radiusNorm: 0.020,
    // Monochrome equal-weight backscatter
    colorWeight: [1.0, 1.0, 1.0],
  },
  bloom: {
    intensity: 0.10,
    radiusNorm: 0.026,
  },
  grain: {
    intensity: 0.040,
    grainSizeMicrons: 10.4,
    clumpiness: 0.19,
    chromaNoise: 0.0,
  },
  optics: {
    mtfSoftness: 0.06,
    vignetteStrength: 0.30,
  },
  border: {
    topLeftCode: '33',
    topStockLabel: 'KODAK TRI-X 400',
    topRightCode: '34',
    emulsionCode: '400TX 5063',
    bottomLeftMarker: '▶ 33',
    bottomMidSymbol: 'notch',
    bottomRightMarker: '▶ 34',
    textColor: '#D9B37C',
    railHeightRatio: 0.056,
    sideWidthRatio: 0.026,
    edgeRoughness: 0.76,
    notchStyle: 'twin-v',
    cornerRadius: 0.004,
  },
};
