import type { FilmStock } from '../shared/types';

/**
 * Silver 100 BW — 细腻长灰阶风光人像黑白 (inspired by modern tabular-grain ISO 100 B&W film)
 *
 * Character:
 * - Refined panchromatic sensitivity [0.28, 0.56, 0.16] for luminous skies and gentle skin separation
 * - Expansive midtone grayscale with velvet shadow detail and smooth highlight taper
 * - Ultra-fine silver-halide micro-grain with strictly zero chroma noise (complements punchy Street 400 BW)
 */
export const SILVER_100_BW: FilmStock = {
  id: 'silver-100-bw',
  category: 'bw',
  name: 'Silver 100 BW',
  subtitle: '细腻长灰阶黑白 · Delta 100',
  iso: 100,
  isMonochrome: true,
  canisterAccent: '#CBD5E1',
  // Slightly stronger blue sensitivity gives smooth, luminous skies and open shadow transition
  bwSpectralWeights: [0.28, 0.56, 0.16],
  whiteBalanceGain: [1.0, 1.0, 1.0],
  emulsionMatrix: [
    1.0, 0.0, 0.0,
    0.0, 1.0, 0.0,
    0.0, 0.0, 1.0,
  ],
  hdCurve: {
    // Open, silky shadow floor preserving delicate shadow texture
    dMin: [0.122, 0.122, 0.122],
    dMax: [2.10, 2.10, 2.10],
    gamma: [0.60, 0.60, 0.60],
    exposureBias: [-0.74, -0.74, -0.74],
    toeSoftness: 0.56,
    shoulderHardness: 0.28,
    pathToWhite: 1.0,
    printGamma: 2.22,
    // Clean neutral archival fiber paper white
    paperWhiteTint: [1.0, 1.0, 1.0],
  },
  halation: {
    enabled: true,
    threshold: 1.25,
    power: 1.24,
    intensity: 0.09,
    radiusNorm: 0.015,
    colorWeight: [1.0, 1.0, 1.0],
  },
  bloom: {
    intensity: 0.04,
    radiusNorm: 0.022,
  },
  grain: {
    intensity: 0.016,
    grainSizeMicrons: 5.6,
    clumpiness: 0.08,
    chromaNoise: 0.0,
  },
  optics: {
    mtfSoftness: 0.05,
    vignetteStrength: 0.18,
  },
  border: {
    topLeftCode: '11',
    topStockLabel: 'ILFORD DELTA 100',
    topRightCode: '12',
    emulsionCode: 'D100 PRO',
    bottomLeftMarker: '◆ 11',
    bottomMidSymbol: 'diamond',
    bottomRightMarker: '◆ 12',
    textColor: '#CBB084',
    railHeightRatio: 0.048,
    sideWidthRatio: 0.022,
    edgeRoughness: 0.26,
    notchStyle: 'round',
    cornerRadius: 0.003,
  },
};
