import type { FilmStock } from '../shared/types';

/**
 * Tungsten 800T — 3200K 电影夜景无炭背层负片 (inspired by remjet-removed cinema 800T stock)
 *
 * Physical character:
 * - Balanced for 3200K tungsten light: cool cyan-blue shift in daylight & shadows
 * - Elevated red D-min suppression & higher green/blue D-min yields iconic teal-cyan shadows
 * - Strong red-orange spectral backscatter Halation (remjet removed) at [1.0, 0.18, 0.02]
 * - Moderate optical Bloom for sodium/neon night haloes + expressive 800 ISO dye clouds
 */
export const TUNGSTEN_800T: FilmStock = {
  id: 'tungsten-800t',
  category: 'cinema',
  name: 'Tungsten 800T',
  subtitle: '3200K 电影夜景 · 800T',
  iso: 800,
  isMonochrome: false,
  canisterAccent: '#EF4444',
  // Strong 3200K tungsten balance: pulls down red, boosts blue for cool cinematic night ambience
  whiteBalanceGain: [0.84, 0.99, 1.24],
  // Cinema DIR matrix enhancing cyan-red separation under mixed street lighting
  emulsionMatrix: [
    1.12, -0.07, -0.05,
    -0.02, 1.05, -0.03,
    -0.05, -0.04, 1.09,
  ],
  hdCurve: {
    // Lower red D-min + slightly higher green/blue D-min creates signature cool cyan-green shadow floor
    dMin: [0.095, 0.132, 0.148],
    dMax: [2.18, 2.15, 2.10],
    gamma: [0.69, 0.67, 0.65],
    exposureBias: [-0.77, -0.75, -0.73],
    toeSoftness: 0.44,
    shoulderHardness: 0.36,
    pathToWhite: 0.68,
    printGamma: 2.38,
    // Crisp neutral-cool silver-screen white point
    paperWhiteTint: [0.992, 0.998, 1.0],
  },
  halation: {
    enabled: true,
    // Tuned so neon/streetlights/specular peaks bloom fiercely while skin & walls stay clean
    threshold: 0.82,
    power: 1.08,
    intensity: 0.82,
    radiusNorm: 0.032,
    // Iconic deep red-orange remjet-free backscatter (calibrated for post-WB/H&D/sRGB response)
    colorWeight: [1.0, 0.045, 0.004],
  },
  bloom: {
    // Kept subtle so full-spectrum optical veil never washes out the crimson 800T halation ring
    intensity: 0.015,
    radiusNorm: 0.038,
  },
  grain: {
    intensity: 0.035,
    grainSizeMicrons: 12.2,
    clumpiness: 0.18,
    chromaNoise: 0.12,
  },
  optics: {
    mtfSoftness: 0.12,
    vignetteStrength: 0.28,
  },
  border: {
    topLeftCode: '35',
    topStockLabel: 'CINESTILL 800T',
    topRightCode: '36',
    emulsionCode: '5219 800T',
    bottomLeftMarker: '► 35A',
    bottomMidSymbol: 'tri-down',
    bottomRightMarker: '► 36A',
    textColor: '#FF5E2B',
    railHeightRatio: 0.054,
    sideWidthRatio: 0.024,
    edgeRoughness: 0.52,
    notchStyle: 'twin-v',
    cornerRadius: 0.003,
  },
};
