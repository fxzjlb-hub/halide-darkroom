import type { FilmStock } from '../shared/types';

/**
 * AmberMax 400 — 活泼暖彩日光街拍负片 (inspired by classic punchy everyday 400 film)
 *
 * Character:
 * - Lively warm oranges and ambers paired with punchy cobalt blue skies
 * - Energetic medium-high contrast for sunny street and travel photography
 * - Subtle warm-green shadow undertone with crisp 400-speed organic grain
 */
export const AMBERMAX_400: FilmStock = {
  id: 'ambermax-400',
  category: 'color-neg',
  name: 'AmberMax 400',
  subtitle: '活泼暖彩 · UltraMax 400',
  iso: 400,
  isMonochrome: false,
  canisterAccent: '#F59E0B',
  // Energetic warm daylight balance with clean blue sky presence
  whiteBalanceGain: [1.042, 1.004, 0.976],
  // Punchy orange/amber & cobalt separation (row sums = 1.0)
  emulsionMatrix: [
    1.14, -0.08, -0.06,
    0.01, 1.06, -0.07,
    -0.05, -0.06, 1.11,
  ],
  hdCurve: {
    // Subtle warm-green shadow undertone characteristic of punchy 400 consumer stock
    dMin: [0.104, 0.116, 0.108],
    dMax: [2.18, 2.15, 2.10],
    gamma: [0.73, 0.71, 0.69],
    exposureBias: [-0.74, -0.74, -0.73],
    toeSoftness: 0.38,
    shoulderHardness: 0.38,
    pathToWhite: 0.74,
    printGamma: 2.44,
    paperWhiteTint: [1.0, 0.992, 0.970],
  },
  halation: {
    enabled: true,
    threshold: 1.08,
    power: 1.16,
    intensity: 0.15,
    radiusNorm: 0.017,
    colorWeight: [1.0, 0.25, 0.04],
  },
  bloom: {
    intensity: 0.05,
    radiusNorm: 0.022,
  },
  grain: {
    intensity: 0.029,
    grainSizeMicrons: 9.6,
    clumpiness: 0.15,
    chromaNoise: 0.10,
  },
  optics: {
    mtfSoftness: 0.06,
    vignetteStrength: 0.24,
  },
  border: {
    topLeftCode: '12',
    topStockLabel: 'KODAK ULTRAMAX 400',
    topRightCode: '13',
    emulsionCode: 'GC 400-8',
    bottomLeftMarker: '▸ 12',
    bottomMidSymbol: 'bar',
    bottomRightMarker: '▸ 13',
    textColor: '#FF8C1A',
    railHeightRatio: 0.049,
    sideWidthRatio: 0.021,
    edgeRoughness: 0.50,
    notchStyle: 'twin-v',
    cornerRadius: 0.003,
  },
};
