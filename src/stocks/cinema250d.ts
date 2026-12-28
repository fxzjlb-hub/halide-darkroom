import type { FilmStock } from '../shared/types';

/**
 * Cinema 250D — 日光电影负片 (inspired by classic 250D daylight motion-picture negative)
 *
 * Character:
 * - Exceptionally wide highlight latitude with creamy shoulder roll-off
 * - Natural warm-neutral skin tones and cinematic teal-neutral shadow balance
 * - Distinct warm red-orange motion-picture halation around bright speculars & sky breaks
 * - Silky, well-behaved fine cinema grain
 */
export const CINEMA_250D: FilmStock = {
  id: 'cinema-250d',
  category: 'cinema',
  name: 'Cinema 250D',
  subtitle: '日光电影负片 · 250D',
  iso: 250,
  isMonochrome: false,
  canisterAccent: '#EA580C',
  // Warm-neutral 5500K daylight cinema balance
  whiteBalanceGain: [1.032, 1.004, 0.968],
  // Subtle cinematic red/cyan depth keeping skin natural (row sums = 1.0)
  emulsionMatrix: [
    1.08, -0.045, -0.035,
    -0.01, 1.04, -0.03,
    -0.03, -0.03, 1.06,
  ],
  hdCurve: {
    // Open cinema shadow floor with delicate cool-teal hint
    dMin: [0.122, 0.132, 0.144],
    dMax: [2.06, 2.04, 2.00],
    gamma: [0.60, 0.58, 0.56],
    exposureBias: [-0.75, -0.74, -0.73],
    toeSoftness: 0.58,
    shoulderHardness: 0.26,
    pathToWhite: 0.80,
    printGamma: 2.16,
    // Subtle warm-neutral cinema print white
    paperWhiteTint: [1.0, 0.992, 0.978],
  },
  halation: {
    enabled: true,
    threshold: 0.95,
    power: 1.12,
    intensity: 0.42,
    radiusNorm: 0.025,
    // Distinct warm red-orange motion-picture backscatter
    colorWeight: [1.0, 0.08, 0.01],
  },
  bloom: {
    intensity: 0.022,
    radiusNorm: 0.030,
  },
  grain: {
    intensity: 0.020,
    grainSizeMicrons: 7.6,
    clumpiness: 0.11,
    chromaNoise: 0.07,
  },
  optics: {
    mtfSoftness: 0.09,
    vignetteStrength: 0.24,
  },
  border: {
    topLeftCode: '41',
    topStockLabel: 'VISION3 250D',
    topRightCode: '42',
    emulsionCode: '5207 250D',
    bottomLeftMarker: '► 41',
    bottomMidSymbol: 'tri-down',
    bottomRightMarker: '► 42',
    textColor: '#FF6D2A',
    railHeightRatio: 0.052,
    sideWidthRatio: 0.022,
    edgeRoughness: 0.44,
    notchStyle: 'single-v',
    cornerRadius: 0.003,
  },
};
