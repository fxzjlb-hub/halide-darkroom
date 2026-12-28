import type { FilmStock } from '../shared/types';

/**
 * Sunburst 200 — 温暖日光街拍负片 (inspired by classic consumer daylight gold 200 film)
 *
 * Physical character:
 * - Balanced slightly warm for 5500K daylight with golden-amber skin & highlight warmth
 * - Gentle positive red-to-yellow emulsion coupling for luminous sunlit warmth
 * - Slight cool-teal to neutral-amber shadow transition with moderate contrast
 * - Restrained warm halation and fine-to-medium 200 ISO dye-cloud structure
 */
export const SUNBURST_200: FilmStock = {
  id: 'sunburst-200',
  category: 'color-neg',
  name: 'Sunburst 200',
  subtitle: '温暖日光街拍 · Gold 200',
  iso: 200,
  isMonochrome: false,
  canisterAccent: '#EAB308',
  whiteBalanceGain: [1.045, 1.008, 0.942],
  // Row-major 3x3 DIR coupler matrix (row sums ~1.0 to preserve neutral gray axis)
  emulsionMatrix: [
    1.07, -0.04, -0.03,
    0.03, 1.02, -0.05,
    -0.02, -0.03, 1.05,
  ],
  hdCurve: {
    // Slightly elevated blue D-min yields soft golden shadows under daylight
    dMin: [0.115, 0.125, 0.145],
    dMax: [2.12, 2.08, 1.98],
    gamma: [0.68, 0.65, 0.62],
    exposureBias: [-0.75, -0.74, -0.71],
    toeSoftness: 0.48,
    shoulderHardness: 0.34,
    pathToWhite: 0.72,
    printGamma: 2.32,
    // Subtle golden-cream fiber paper highlight tint
    paperWhiteTint: [1.0, 0.988, 0.962],
  },
  halation: {
    enabled: true,
    threshold: 1.05,
    power: 1.15,
    intensity: 0.16,
    radiusNorm: 0.018,
    colorWeight: [1.0, 0.28, 0.05],
  },
  bloom: {
    intensity: 0.09,
    radiusNorm: 0.026,
  },
  grain: {
    intensity: 0.024,
    grainSizeMicrons: 7.2,
    clumpiness: 0.12,
    chromaNoise: 0.08,
  },
  optics: {
    mtfSoftness: 0.08,
    vignetteStrength: 0.22,
  },
  border: {
    topLeftCode: '21',
    topStockLabel: 'KODAK GOLD 200',
    topRightCode: '22',
    emulsionCode: 'GB 200-5',
    bottomLeftMarker: '▶ 21',
    bottomMidSymbol: 'tri-down',
    bottomRightMarker: '▶ 22',
    textColor: '#F5A623',
    railHeightRatio: 0.050,
    sideWidthRatio: 0.022,
    edgeRoughness: 0.38,
    notchStyle: 'single-v',
    cornerRadius: 0.003,
  },
};
