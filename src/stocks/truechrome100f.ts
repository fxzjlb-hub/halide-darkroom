import type { FilmStock } from '../shared/types';

/**
 * TrueChrome 100F — 中性专业反转正片 (inspired by classic neutral ISO 100 daylight slide film)
 *
 * Character:
 * - Faithful, balanced color reproduction with cool-clean sky blues and accurate skin tones
 * - Crisp slide micro-contrast without Velvet 50's hyper-saturation
 * - Ultra-fine ISO 100 grain with clean edges and minimal halation
 */
export const TRUECHROME_100F: FilmStock = {
  id: 'truechrome-100f',
  category: 'slide',
  name: 'TrueChrome 100F',
  subtitle: '中性专业反转 · Provia 100F',
  iso: 100,
  isMonochrome: false,
  canisterAccent: '#6366F1',
  // Cool-neutral daylight slide precision
  whiteBalanceGain: [0.996, 1.002, 1.022],
  // Moderate crisp slide separation keeping skin & neutrals true (row sums = 1.0)
  emulsionMatrix: [
    1.13, -0.075, -0.055,
    -0.05, 1.11, -0.06,
    -0.04, -0.07, 1.11,
  ],
  hdCurve: {
    // Clean, firm professional slide black point
    dMin: [0.076, 0.078, 0.088],
    dMax: [2.30, 2.30, 2.28],
    gamma: [0.80, 0.79, 0.78],
    exposureBias: [-0.74, -0.74, -0.74],
    toeSoftness: 0.28,
    shoulderHardness: 0.44,
    pathToWhite: 0.74,
    printGamma: 2.54,
    // Pure crisp neutral-cool slide white
    paperWhiteTint: [0.992, 0.996, 1.0],
  },
  halation: {
    enabled: true,
    threshold: 1.32,
    power: 1.26,
    intensity: 0.07,
    radiusNorm: 0.012,
    colorWeight: [1.0, 0.26, 0.08],
  },
  bloom: {
    intensity: 0.025,
    radiusNorm: 0.016,
  },
  grain: {
    intensity: 0.012,
    grainSizeMicrons: 5.0,
    clumpiness: 0.06,
    chromaNoise: 0.04,
  },
  optics: {
    mtfSoftness: 0.02,
    vignetteStrength: 0.24,
  },
  border: {
    topLeftCode: '27',
    topStockLabel: 'FUJICHROME PROVIA 100F',
    topRightCode: '28',
    emulsionCode: 'RDP III',
    bottomLeftMarker: '▸ 27',
    bottomMidSymbol: 'dot',
    bottomRightMarker: '▸ 28',
    textColor: '#E5AE52',
    railHeightRatio: 0.047,
    sideWidthRatio: 0.020,
    edgeRoughness: 0.20,
    notchStyle: 'none',
    cornerRadius: 0.002,
  },
};
