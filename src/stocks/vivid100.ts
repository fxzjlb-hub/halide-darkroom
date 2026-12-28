import type { FilmStock } from '../shared/types';

/**
 * Vivid 100 — 饱满微粒日光彩负 (inspired by classic ultra-fine ISO 100 high-saturation negative film)
 *
 * Character:
 * - Punchy sunlit contrast with rich, clean crimson reds and deep cobalt skies
 * - Tight, virtually grainless ISO 100 micro-structure for crisp architectural & travel frames
 * - Restrained halation keeping edges razor clean
 */
export const VIVID_100: FilmStock = {
  id: 'vivid-100',
  category: 'color-neg',
  name: 'Vivid 100',
  subtitle: '饱满微粒彩负 · Ektar 100',
  iso: 100,
  isMonochrome: false,
  canisterAccent: '#DC2626',
  // Clean warm-neutral daylight balance with rich blue sky fidelity
  whiteBalanceGain: [1.028, 0.996, 1.012],
  // Sculptural red & cobalt separation (row sums = 1.0)
  emulsionMatrix: [
    1.22, -0.14, -0.08,
    -0.07, 1.15, -0.08,
    -0.06, -0.10, 1.16,
  ],
  hdCurve: {
    // Firm, clean shadow floor with slight cool cyan-blue depth
    dMin: [0.086, 0.092, 0.108],
    dMax: [2.26, 2.22, 2.18],
    gamma: [0.79, 0.77, 0.75],
    exposureBias: [-0.74, -0.74, -0.74],
    toeSoftness: 0.32,
    shoulderHardness: 0.42,
    pathToWhite: 0.72,
    printGamma: 2.52,
    paperWhiteTint: [1.0, 0.994, 0.986],
  },
  halation: {
    enabled: true,
    threshold: 1.24,
    power: 1.22,
    intensity: 0.10,
    radiusNorm: 0.014,
    colorWeight: [1.0, 0.24, 0.04],
  },
  bloom: {
    intensity: 0.035,
    radiusNorm: 0.018,
  },
  grain: {
    intensity: 0.014,
    grainSizeMicrons: 5.2,
    clumpiness: 0.07,
    chromaNoise: 0.05,
  },
  optics: {
    mtfSoftness: 0.03,
    vignetteStrength: 0.24,
  },
  border: {
    topLeftCode: '24',
    topStockLabel: 'KODAK EKTAR 100',
    topRightCode: '25',
    emulsionCode: 'EK 100-7',
    bottomLeftMarker: '▶ 24A',
    bottomMidSymbol: 'notch',
    bottomRightMarker: '▶ 25A',
    textColor: '#F77F1D',
    railHeightRatio: 0.047,
    sideWidthRatio: 0.020,
    edgeRoughness: 0.24,
    notchStyle: 'single-v',
    cornerRadius: 0.002,
  },
};
