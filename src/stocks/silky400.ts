import type { FilmStock } from '../shared/types';

/**
 * Silky 400 — 柔和肤色人像与宽容度负片 (inspired by classic daylight portrait 400 film)
 *
 * Physical character:
 * - Wide overexposure latitude with velvety toe and very gradual shoulder roll-off
 * - High Path-to-White convergence keeps bright skin, clouds, and dresses pastel & clean
 * - Protects orange-red skin tones via gentle DIR inhibition without yellow cast
 * - Fine 400 ISO tabular-grain-like structure with delicate halation
 */
export const SILKY_400: FilmStock = {
  id: 'silky-400',
  category: 'color-neg',
  name: 'Silky 400',
  subtitle: '柔和肤色宽容度 · Portra 400',
  iso: 400,
  isMonochrome: false,
  canisterAccent: '#F59E0B',
  whiteBalanceGain: [1.022, 1.005, 0.974],
  // Restrained DIR inter-image inhibition preserving natural peach/orange skin hues
  emulsionMatrix: [
    1.035, -0.02, -0.015,
    0.01, 1.015, -0.025,
    -0.015, -0.01, 1.025,
  ],
  hdCurve: {
    // Open, lifted neutral-warm shadow floor
    dMin: [0.132, 0.136, 0.146],
    dMax: [2.04, 2.02, 1.98],
    gamma: [0.58, 0.56, 0.545],
    exposureBias: [-0.74, -0.74, -0.73],
    toeSoftness: 0.62,
    shoulderHardness: 0.24,
    pathToWhite: 0.86,
    printGamma: 2.08,
    paperWhiteTint: [1.0, 0.994, 0.982],
  },
  halation: {
    enabled: true,
    threshold: 1.18,
    power: 1.2,
    intensity: 0.11,
    radiusNorm: 0.015,
    colorWeight: [1.0, 0.30, 0.06],
  },
  bloom: {
    intensity: 0.08,
    radiusNorm: 0.024,
  },
  grain: {
    intensity: 0.021,
    grainSizeMicrons: 8.8,
    clumpiness: 0.10,
    chromaNoise: 0.06,
  },
  optics: {
    mtfSoftness: 0.10,
    vignetteStrength: 0.18,
  },
  border: {
    topLeftCode: '17A',
    topStockLabel: 'KODAK PORTRA 400',
    topRightCode: '18A',
    emulsionCode: '400NC-2',
    bottomLeftMarker: '▶ 17',
    bottomMidSymbol: 'diamond',
    bottomRightMarker: '▶ 18',
    textColor: '#F29A2E',
    railHeightRatio: 0.052,
    sideWidthRatio: 0.023,
    edgeRoughness: 0.30,
    notchStyle: 'none',
    cornerRadius: 0.004,
  },
};
