import type { FilmStock } from '../shared/types';

/**
 * Pastel 160 — 空气感日系低反差粉彩负片 (inspired by airy pastel portrait stocks like Pro 400H / Portra 160)
 *
 * Character:
 * - Ethereal low contrast with lifted, whisper-soft shadows and airy cyan-white highlights
 * - Gentle desaturated pastel color palette that flatters bright daylight portraits
 * - Ultra-smooth fine grain and delicate soft optical veil
 */
export const PASTEL_160: FilmStock = {
  id: 'pastel-160',
  category: 'color-neg',
  name: 'Pastel 160',
  subtitle: '空气感粉彩 · Pro 400H',
  iso: 160,
  isMonochrome: false,
  canisterAccent: '#38BDF8',
  // Cool-airy pastel daylight balance
  whiteBalanceGain: [0.992, 1.012, 1.028],
  // Mild cross-channel softening creates pastel, low-saturation harmony (row sums = 1.0)
  emulsionMatrix: [
    0.94, 0.04, 0.02,
    0.03, 0.94, 0.03,
    0.02, 0.04, 0.94,
  ],
  hdCurve: {
    // Airy lifted shadow floor with soft cool-blue veil
    dMin: [0.152, 0.158, 0.168],
    dMax: [1.96, 1.98, 2.00],
    gamma: [0.54, 0.53, 0.52],
    exposureBias: [-0.76, -0.76, -0.75],
    toeSoftness: 0.72,
    shoulderHardness: 0.20,
    pathToWhite: 0.90,
    printGamma: 1.92,
    // Luminous cyan-tinted airy paper white
    paperWhiteTint: [0.986, 0.998, 1.0],
  },
  halation: {
    enabled: true,
    threshold: 1.26,
    power: 1.20,
    intensity: 0.08,
    radiusNorm: 0.016,
    colorWeight: [1.0, 0.34, 0.12],
  },
  bloom: {
    intensity: 0.055,
    radiusNorm: 0.026,
  },
  grain: {
    intensity: 0.016,
    grainSizeMicrons: 6.5,
    clumpiness: 0.08,
    chromaNoise: 0.05,
  },
  optics: {
    mtfSoftness: 0.12,
    vignetteStrength: 0.12,
  },
  border: {
    topLeftCode: '05',
    topStockLabel: 'FUJI PRO 400H',
    topRightCode: '06',
    emulsionCode: 'PH 160-S',
    bottomLeftMarker: '▸ 5',
    bottomMidSymbol: 'diamond',
    bottomRightMarker: '▸ 6',
    textColor: '#E8B254',
    railHeightRatio: 0.055,
    sideWidthRatio: 0.024,
    edgeRoughness: 0.22,
    notchStyle: 'round',
    cornerRadius: 0.006,
  },
};
