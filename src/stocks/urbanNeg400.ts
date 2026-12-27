import type { FilmStock } from '../shared/types';

/**
 * Urban Neg 400 — 现代街头高反差反转负片感 (inspired by classic print-emulation negative film)
 *
 * Physical character:
 * - Pronounced cool cyan-green shadow floor (low red D-min, elevated green/blue D-min)
 * - Strong DIR coupler inter-image inhibition carves punchy crimson/amber reds against muted greens
 * - Hard midtone contrast and crisp darkroom print curve for architectural & street drama
 * - Dry, tight medium-speed organic grain with restrained halation
 */
export const URBAN_NEG_400: FilmStock = {
  id: 'urban-neg-400',
  category: 'color-neg',
  name: 'Urban Neg 400',
  subtitle: '现代街头高反差 · Classic Neg',
  iso: 400,
  isMonochrome: false,
  canisterAccent: '#10B981',
  whiteBalanceGain: [0.99, 1.015, 0.995],
  // Pronounced DIR separation: vivid sculptural reds/oranges and cooler restrained greens/blues
  emulsionMatrix: [
    1.18, -0.13, -0.05,
    -0.06, 1.12, -0.06,
    -0.04, -0.06, 1.10,
  ],
  hdCurve: {
    // Classic cool teal-green shadow cast via D-min offset
    dMin: [0.088, 0.128, 0.132],
    dMax: [2.22, 2.16, 2.14],
    gamma: [0.78, 0.74, 0.71],
    exposureBias: [-0.73, -0.74, -0.75],
    toeSoftness: 0.34,
    shoulderHardness: 0.44,
    pathToWhite: 0.76,
    printGamma: 2.58,
    // Subtle warm-amber highlight rolloff balancing the cool shadow base
    paperWhiteTint: [1.0, 0.990, 0.972],
  },
  halation: {
    enabled: true,
    threshold: 1.02,
    power: 1.18,
    intensity: 0.19,
    radiusNorm: 0.017,
    colorWeight: [1.0, 0.22, 0.03],
  },
  bloom: {
    intensity: 0.07,
    radiusNorm: 0.020,
  },
  grain: {
    intensity: 0.034,
    grainSizeMicrons: 13.0,
    clumpiness: 0.38,
    chromaNoise: 0.20,
  },
  optics: {
    mtfSoftness: 0.05,
    vignetteStrength: 0.32,
  },
};
