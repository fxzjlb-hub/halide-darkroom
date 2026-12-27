import type { FilmStock } from '../shared/types';

/**
 * Velvet 50 — 浓郁风光反转正片 (inspired by classic ultra-vivid ISO 50 daylight slide film)
 *
 * Character:
 * - High chromatic saturation favoring lush emerald greens, deep cobalt blues, and rich magentas
 * - Firm, deep blacks with crisp slide contrast and luminous jewel-toned midtones
 * - Ultra-fine ISO 50 grain structure with minimal halation
 */
export const VELVET_50: FilmStock = {
  id: 'velvet-50',
  category: 'slide',
  name: 'Velvet 50',
  subtitle: '浓郁风光反转 · Velvia 50',
  iso: 50,
  isMonochrome: false,
  canisterAccent: '#16A34A',
  // Slight cool-magenta daylight bias characteristic of classic landscape slide emulsions
  whiteBalanceGain: [1.015, 0.985, 1.032],
  // Strong inter-image saturation push (row sums = 1.0 to preserve neutral gray axis)
  emulsionMatrix: [
    1.28, -0.17, -0.11,
    -0.11, 1.24, -0.13,
    -0.09, -0.15, 1.24,
  ],
  hdCurve: {
    // Deep, authoritative slide shadow floor with subtle cool-magenta undertone
    dMin: [0.068, 0.062, 0.078],
    dMax: [2.36, 2.34, 2.32],
    gamma: [0.88, 0.86, 0.84],
    exposureBias: [-0.73, -0.74, -0.75],
    toeSoftness: 0.24,
    shoulderHardness: 0.48,
    pathToWhite: 0.62,
    printGamma: 2.74,
    paperWhiteTint: [1.0, 0.996, 0.992],
  },
  halation: {
    enabled: true,
    threshold: 1.35,
    power: 1.28,
    intensity: 0.07,
    radiusNorm: 0.012,
    colorWeight: [1.0, 0.22, 0.05],
  },
  bloom: {
    intensity: 0.025,
    radiusNorm: 0.016,
  },
  grain: {
    intensity: 0.012,
    grainSizeMicrons: 7.4,
    clumpiness: 0.20,
    chromaNoise: 0.12,
  },
  optics: {
    mtfSoftness: 0.02,
    vignetteStrength: 0.30,
  },
};
