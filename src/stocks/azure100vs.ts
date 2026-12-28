import type { FilmStock } from '../shared/types';

/**
 * Azure 100VS — 高饱和蓝绿风光反转正片 (inspired by Kodak Ektachrome E100VS Vivid Saturation)
 *
 * Character:
 * - Deep, electric cerulean/azure blue skies with clean cyan separation (never muddy or purple)
 * - Luminous, vibrant sunlit yellow-green meadows anchored by crisp dark evergreen shadows
 * - Pure, bright cloud whites with smooth shoulder roll-off and zero harsh cyan cast
 * - Ultra-fine ISO 100 crystalline micro-grain and minimal optical flare
 */
export const AZURE_100VS: FilmStock = {
  id: 'azure-100vs',
  category: 'slide',
  name: 'Azure 100VS',
  subtitle: '高饱和蓝绿风光 · E100VS',
  iso: 100,
  isMonochrome: false,
  canisterAccent: '#0EA5E9',
  // Bright clean alpine daylight balance giving skies extra cerulean brilliance
  whiteBalanceGain: [1.012, 1.006, 1.038],
  // Strong vivid blue-sky & sunlit yellow-green separation (row sums = 1.0)
  emulsionMatrix: [
    1.26, -0.14, -0.12,
    -0.10, 1.24, -0.14,
    -0.14, -0.12, 1.26,
  ],
  hdCurve: {
    // Deep crisp spruce/evergreen shadows with subtle cool depth
    dMin: [0.068, 0.072, 0.078],
    dMax: [2.34, 2.34, 2.33],
    gamma: [0.84, 0.85, 0.84],
    exposureBias: [-0.73, -0.74, -0.75],
    toeSoftness: 0.26,
    shoulderHardness: 0.40,
    pathToWhite: 0.78,
    printGamma: 2.62,
    // Crisp neutral-warm pure cloud white point
    paperWhiteTint: [1.0, 0.998, 0.995],
  },
  halation: {
    enabled: true,
    threshold: 1.32,
    power: 1.26,
    intensity: 0.06,
    radiusNorm: 0.012,
    colorWeight: [1.0, 0.24, 0.06],
  },
  bloom: {
    intensity: 0.02,
    radiusNorm: 0.015,
  },
  grain: {
    intensity: 0.014,
    grainSizeMicrons: 5.0,
    clumpiness: 0.08,
    chromaNoise: 0.05,
  },
  optics: {
    mtfSoftness: 0.02,
    vignetteStrength: 0.26,
  },
  border: {
    topLeftCode: '36A',
    topStockLabel: 'KODAK E100VS',
    topRightCode: '37A',
    emulsionCode: 'E100VS-3',
    bottomLeftMarker: '▶ 1',
    bottomMidSymbol: 'tri-down',
    bottomRightMarker: '▶ 2',
    textColor: '#F59326',
    railHeightRatio: 0.048,
    sideWidthRatio: 0.020,
    edgeRoughness: 0.24,
    notchStyle: 'single-v',
    cornerRadius: 0.002,
  },
};
