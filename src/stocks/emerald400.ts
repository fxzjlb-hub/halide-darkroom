import type { FilmStock } from '../shared/types';

/**
 * Emerald 400 — 日系清新绿调生活负片 (inspired by classic Japanese consumer 400 daylight film)
 *
 * Character:
 * - Signature fresh emerald-cyan greens in foliage and midtones
 * - Gentle cool cyan-magenta shadow undertone with airy, translucent skin highlights
 * - Lively everyday 400 ISO organic grain with restrained halation
 */
export const EMERALD_400: FilmStock = {
  id: 'emerald-400',
  category: 'color-neg',
  name: 'Emerald 400',
  subtitle: '清新日系绿调 · Superia 400',
  iso: 400,
  isMonochrome: false,
  canisterAccent: '#059669',
  // Slight green-cool lift typical of classic Japanese everyday daylight stock
  whiteBalanceGain: [0.975, 1.032, 1.014],
  // Fresh green separation paired with clean rosy-magenta reds (row sums = 1.0)
  emulsionMatrix: [
    1.10, -0.07, -0.03,
    -0.04, 1.11, -0.07,
    -0.02, -0.06, 1.08,
  ],
  hdCurve: {
    // Cool green-magenta lifted shadow floor (subtle cyan/violet depth)
    dMin: [0.112, 0.128, 0.138],
    dMax: [2.14, 2.16, 2.10],
    gamma: [0.68, 0.67, 0.65],
    exposureBias: [-0.74, -0.75, -0.73],
    toeSoftness: 0.44,
    shoulderHardness: 0.34,
    pathToWhite: 0.78,
    printGamma: 2.34,
    // Crisp, airy white with delicate mint-neutral balance
    paperWhiteTint: [0.990, 1.0, 0.994],
  },
  halation: {
    enabled: true,
    threshold: 1.12,
    power: 1.16,
    intensity: 0.13,
    radiusNorm: 0.017,
    colorWeight: [1.0, 0.28, 0.06],
  },
  bloom: {
    intensity: 0.06,
    radiusNorm: 0.022,
  },
  grain: {
    intensity: 0.027,
    grainSizeMicrons: 9.2,
    clumpiness: 0.13,
    chromaNoise: 0.09,
  },
  optics: {
    mtfSoftness: 0.07,
    vignetteStrength: 0.22,
  },
  border: {
    topLeftCode: '19',
    topStockLabel: 'FUJI SUPERIA X-TRA 400',
    topRightCode: '20',
    emulsionCode: 'CH 400-11',
    bottomLeftMarker: '▶ 19',
    bottomMidSymbol: 'bar',
    bottomRightMarker: '▶ 20',
    textColor: '#EE9D32',
    railHeightRatio: 0.051,
    sideWidthRatio: 0.022,
    edgeRoughness: 0.40,
    notchStyle: 'twin-v',
    cornerRadius: 0.004,
  },
};
