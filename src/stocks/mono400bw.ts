import type { FilmStock } from '../shared/types';

/**
 * Mono 400 BW — 宽容纪实黑白胶片 (inspired by classic British ISO 400 documentary B&W stock)
 *
 * Character:
 * - Wide, forgiving midtone latitude with rich open shadow detail
 * - Balanced panchromatic response [0.30, 0.56, 0.14] bridging Street 400 BW and Silver 100 BW
 * - Authentic documentary 400-speed silver grain with strictly zero chroma noise
 */
export const MONO_400_BW: FilmStock = {
  id: 'mono-400-bw',
  category: 'bw',
  name: 'Mono 400 BW',
  subtitle: '宽容纪实黑白 · HP5 Plus',
  iso: 400,
  isMonochrome: true,
  canisterAccent: '#64748B',
  bwSpectralWeights: [0.30, 0.56, 0.14],
  whiteBalanceGain: [1.0, 1.0, 1.0],
  emulsionMatrix: [
    1.0, 0.0, 0.0,
    0.0, 1.0, 0.0,
    0.0, 0.0, 1.0,
  ],
  hdCurve: {
    // Rich, open documentary shadow floor (softer than Street 400 BW)
    dMin: [0.116, 0.116, 0.116],
    dMax: [2.14, 2.14, 2.14],
    gamma: [0.64, 0.64, 0.64],
    exposureBias: [-0.74, -0.74, -0.74],
    toeSoftness: 0.52,
    shoulderHardness: 0.30,
    pathToWhite: 1.0,
    printGamma: 2.34,
    paperWhiteTint: [1.0, 1.0, 1.0],
  },
  halation: {
    enabled: true,
    threshold: 1.14,
    power: 1.20,
    intensity: 0.14,
    radiusNorm: 0.018,
    colorWeight: [1.0, 1.0, 1.0],
  },
  bloom: {
    intensity: 0.06,
    radiusNorm: 0.024,
  },
  grain: {
    intensity: 0.034,
    grainSizeMicrons: 9.8,
    clumpiness: 0.16,
    chromaNoise: 0.0,
  },
  optics: {
    mtfSoftness: 0.06,
    vignetteStrength: 0.24,
  },
  border: {
    topLeftCode: '22',
    topStockLabel: 'ILFORD HP5 PLUS 400',
    topRightCode: '23',
    emulsionCode: 'HP5+ 400',
    bottomLeftMarker: '▸ 22',
    bottomMidSymbol: 'bar',
    bottomRightMarker: '▸ 23',
    textColor: '#CFA974',
    railHeightRatio: 0.053,
    sideWidthRatio: 0.025,
    edgeRoughness: 0.64,
    notchStyle: 'single-v',
    cornerRadius: 0.004,
  },
};
