import type { FilmStock } from '../shared/types';

/**
 * Breeze 200 — 日系通透清新日光负片 (inspired by clean everyday Japanese ISO 200 daylight film)
 *
 * Character:
 * - Fresh, airy cyan-green daylight tones with crisp bright highlights
 * - Natural, clean skin rendering without heavy orange cast
 * - Balanced fine-to-medium ISO 200 organic grain
 */
export const BREEZE_200: FilmStock = {
  id: 'breeze-200',
  category: 'color-neg',
  name: 'Breeze 200',
  subtitle: '日系通透 · Fuji C200',
  iso: 200,
  isMonochrome: false,
  canisterAccent: '#14B8A6',
  // Clean airy daylight balance with gentle cool cyan-green lift
  whiteBalanceGain: [0.982, 1.022, 1.018],
  // Fresh, natural daylight separation (row sums = 1.0)
  emulsionMatrix: [
    1.07, -0.045, -0.025,
    -0.025, 1.08, -0.055,
    -0.02, -0.04, 1.06,
  ],
  hdCurve: {
    // Clean, slightly cool open shadow floor
    dMin: [0.118, 0.128, 0.138],
    dMax: [2.12, 2.13, 2.10],
    gamma: [0.65, 0.65, 0.64],
    exposureBias: [-0.74, -0.75, -0.74],
    toeSoftness: 0.46,
    shoulderHardness: 0.32,
    pathToWhite: 0.80,
    printGamma: 2.28,
    // Crisp neutral-cool daylight highlight white
    paperWhiteTint: [0.988, 0.999, 1.0],
  },
  halation: {
    enabled: true,
    threshold: 1.18,
    power: 1.18,
    intensity: 0.11,
    radiusNorm: 0.015,
    colorWeight: [1.0, 0.28, 0.07],
  },
  bloom: {
    intensity: 0.05,
    radiusNorm: 0.022,
  },
  grain: {
    intensity: 0.026,
    grainSizeMicrons: 10.2,
    clumpiness: 0.30,
    chromaNoise: 0.20,
  },
  optics: {
    mtfSoftness: 0.06,
    vignetteStrength: 0.18,
  },
};
