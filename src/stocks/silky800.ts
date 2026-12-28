import type { FilmStock } from '../shared/types';

/**
 * Silky 800 — 炮塔800 高速暖润人像与低光负片 (inspired by classic high-speed portrait 800 film)
 *
 * Character:
 * - Richer color saturation & warmer golden-amber highlights than Silky 400
 * - Glowing, luminous skin tones with forgiving creamy highlight roll-off
 * - Subtle cool-teal shadow floor for natural dusk/mixed-light depth
 * - Gentle warm halation and authentic organic 800-speed film grain
 */
export const SILKY_800: FilmStock = {
  id: 'silky-800',
  category: 'color-neg',
  name: 'Silky 800',
  subtitle: '炮塔800 · Portra 800',
  iso: 800,
  isMonochrome: false,
  canisterAccent: '#F97316',
  // Warm golden-amber balance for glowing skin & dusk/evening versatility
  whiteBalanceGain: [1.048, 1.006, 0.946],
  // Slightly punchier color separation than Silky 400 while protecting warm skin hues (row sums = 1.0)
  emulsionMatrix: [
    1.09, -0.055, -0.035,
    0.015, 1.035, -0.05,
    -0.025, -0.03, 1.055,
  ],
  hdCurve: {
    // Subtle cool-teal shadow undertone paired with wide low-light latitude
    dMin: [0.118, 0.132, 0.146],
    dMax: [2.10, 2.07, 2.01],
    gamma: [0.63, 0.61, 0.59],
    exposureBias: [-0.76, -0.75, -0.73],
    toeSoftness: 0.56,
    shoulderHardness: 0.25,
    pathToWhite: 0.82,
    printGamma: 2.18,
    // Luminous warm golden-cream highlight white point
    paperWhiteTint: [1.0, 0.986, 0.958],
  },
  halation: {
    enabled: true,
    threshold: 1.04,
    power: 1.15,
    intensity: 0.20,
    radiusNorm: 0.020,
    colorWeight: [1.0, 0.24, 0.04],
  },
  bloom: {
    intensity: 0.045,
    radiusNorm: 0.026,
  },
  grain: {
    intensity: 0.031,
    grainSizeMicrons: 11.4,
    clumpiness: 0.16,
    chromaNoise: 0.10,
  },
  optics: {
    mtfSoftness: 0.11,
    vignetteStrength: 0.22,
  },
  border: {
    topLeftCode: '31A',
    topStockLabel: 'KODAK PORTRA 800',
    topRightCode: '32A',
    emulsionCode: 'PORTRA 800-1',
    bottomLeftMarker: '▶ 31',
    bottomMidSymbol: 'tri-down',
    bottomRightMarker: '▶ 32',
    textColor: '#F08A24',
    railHeightRatio: 0.053,
    sideWidthRatio: 0.024,
    edgeRoughness: 0.42,
    notchStyle: 'single-v',
    cornerRadius: 0.004,
  },
};
