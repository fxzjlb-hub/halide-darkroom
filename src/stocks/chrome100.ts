import type { FilmStock } from '../shared/types';

/**
 * Chrome 100 — 纪实厚重经典反转片 (inspired by iconic documentary slide chrome emulsions)
 *
 * Character:
 * - Rich, painterly reds and warm amber yellows anchored by cool neutral cyan-blue highlights
 * - Crisp documentary contrast with clean midtone bite and controlled highlight ceiling
 * - Fine, tight ISO 100 grain with minimal flare and disciplined halation
 */
export const CHROME_100: FilmStock = {
  id: 'chrome-100',
  category: 'slide',
  name: 'Chrome 100',
  subtitle: '纪实厚重反转 · Chrome 100',
  iso: 100,
  isMonochrome: false,
  canisterAccent: '#D97706',
  // Balanced warm-red richness against cool neutral cyan-blue skies
  whiteBalanceGain: [1.035, 0.995, 0.992],
  // Rich painterly reds/yellows with restrained blues (row sums = 1.0)
  emulsionMatrix: [
    1.19, -0.10, -0.09,
    -0.02, 1.09, -0.07,
    -0.07, -0.05, 1.12,
  ],
  hdCurve: {
    // Firm documentary black floor with subtle cool neutrality
    dMin: [0.082, 0.086, 0.096],
    dMax: [2.28, 2.24, 2.20],
    gamma: [0.80, 0.77, 0.74],
    exposureBias: [-0.75, -0.74, -0.72],
    toeSoftness: 0.28,
    shoulderHardness: 0.44,
    pathToWhite: 0.68,
    printGamma: 2.58,
    // Subtle cool-neutral chrome highlight finish
    paperWhiteTint: [0.994, 0.996, 1.0],
  },
  halation: {
    enabled: true,
    threshold: 1.28,
    power: 1.25,
    intensity: 0.08,
    radiusNorm: 0.013,
    colorWeight: [1.0, 0.20, 0.03],
  },
  bloom: {
    intensity: 0.03,
    radiusNorm: 0.018,
  },
  grain: {
    intensity: 0.016,
    grainSizeMicrons: 5.8,
    clumpiness: 0.08,
    chromaNoise: 0.05,
  },
  optics: {
    mtfSoftness: 0.04,
    vignetteStrength: 0.28,
  },
  border: {
    topLeftCode: '16',
    topStockLabel: 'KODACHROME 64/100',
    topRightCode: '17',
    emulsionCode: 'K14 100-C',
    bottomLeftMarker: '◆ 16',
    bottomMidSymbol: 'bar',
    bottomRightMarker: '◆ 17',
    textColor: '#E39C38',
    railHeightRatio: 0.049,
    sideWidthRatio: 0.021,
    edgeRoughness: 0.36,
    notchStyle: 'round',
    cornerRadius: 0.003,
  },
};
