import type { FilmStock } from '../shared/types';

/**
 * Retro 200 — 复古暖金怀旧负片 (inspired by classic warm amber ISO 200 daylight film)
 *
 * Character:
 * - Nostalgic warm amber-gold cast wrapping midtones and sunlit highlights
 * - Slightly softer contrast with creamy vintage highlight transitions
 * - Charming, tactile ISO 200 grain ideal for golden-hour memories
 */
export const RETRO_200: FilmStock = {
  id: 'retro-200',
  category: 'color-neg',
  name: 'Retro 200',
  subtitle: '复古暖金 · ColorPlus 200',
  iso: 200,
  isMonochrome: false,
  canisterAccent: '#CA8A04',
  // Pronounced nostalgic amber-gold warmth
  whiteBalanceGain: [1.062, 1.012, 0.908],
  // Gentle vintage golden coupling (row sums = 1.0)
  emulsionMatrix: [
    1.05, -0.025, -0.025,
    0.045, 0.99, -0.035,
    -0.015, -0.02, 1.035,
  ],
  hdCurve: {
    // Softly lifted warm-brown shadow floor
    dMin: [0.122, 0.130, 0.156],
    dMax: [2.08, 2.04, 1.94],
    gamma: [0.64, 0.61, 0.58],
    exposureBias: [-0.75, -0.74, -0.70],
    toeSoftness: 0.54,
    shoulderHardness: 0.30,
    pathToWhite: 0.70,
    printGamma: 2.22,
    // Creamy vintage amber paper white
    paperWhiteTint: [1.0, 0.980, 0.938],
  },
  halation: {
    enabled: true,
    threshold: 1.06,
    power: 1.14,
    intensity: 0.17,
    radiusNorm: 0.019,
    colorWeight: [1.0, 0.30, 0.05],
  },
  bloom: {
    intensity: 0.075,
    radiusNorm: 0.028,
  },
  grain: {
    intensity: 0.026,
    grainSizeMicrons: 7.9,
    clumpiness: 0.14,
    chromaNoise: 0.09,
  },
  optics: {
    mtfSoftness: 0.10,
    vignetteStrength: 0.26,
  },
  border: {
    topLeftCode: '08',
    topStockLabel: 'KODAK COLORPLUS 200',
    topRightCode: '09',
    emulsionCode: 'CP 200-3',
    bottomLeftMarker: '▶ 8',
    bottomMidSymbol: 'dot',
    bottomRightMarker: '▶ 9',
    textColor: '#EAA93C',
    railHeightRatio: 0.054,
    sideWidthRatio: 0.025,
    edgeRoughness: 0.62,
    notchStyle: 'round',
    cornerRadius: 0.005,
  },
};
