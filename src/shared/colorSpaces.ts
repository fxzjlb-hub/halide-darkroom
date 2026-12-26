import type { ColorSpaceId, ColorSpaceNumericId, Mat3 } from './types';

export interface ColorSpaceInfo {
  id: ColorSpaceId;
  numericId: ColorSpaceNumericId;
  label: string;
  shortLabel: string;
  whitePoint: 'D65' | 'D50';
  /** Row-major 3x3 linear matrix transforming source linear RGB -> Linear Rec.709 / sRGB (D65). */
  toRec709: Mat3;
  /** Row-major 3x3 linear matrix transforming Linear Rec.709 / sRGB (D65) -> target linear RGB. */
  fromRec709: Mat3;
}

/**
 * Exact 3x3 linear gamut conversion matrices verified to white-point invariance M * [1,1,1] = [1,1,1]
 * and exact invertibility M * M^-1 = I.
 *
 * Primaries & White Points:
 * - sRGB / Rec.709: R(0.64, 0.33), G(0.30, 0.60), B(0.15, 0.06), D65(0.3127, 0.3290)
 * - Adobe RGB 1998: R(0.64, 0.33), G(0.21, 0.71), B(0.15, 0.06), D65(0.3127, 0.3290)
 * - Display P3    : R(0.680, 0.320), G(0.265, 0.690), B(0.150, 0.060), D65(0.3127, 0.3290)
 * - ProPhoto RGB  : R(0.7347, 0.2653), G(0.1596, 0.8404), B(0.0366, 0.0001), D50(0.3457, 0.3585)
 *                   chromatically adapted D50 <-> D65 via Bradford cone-response matrix.
 */
export const COLOR_SPACES: Readonly<Record<ColorSpaceId, ColorSpaceInfo>> = {
  srgb: {
    id: 'srgb',
    numericId: 0,
    label: 'sRGB / Rec.709',
    shortLabel: 'sRGB',
    whitePoint: 'D65',
    toRec709: [
      1.0, 0.0, 0.0,
      0.0, 1.0, 0.0,
      0.0, 0.0, 1.0,
    ],
    fromRec709: [
      1.0, 0.0, 0.0,
      0.0, 1.0, 0.0,
      0.0, 0.0, 1.0,
    ],
  },
  'adobe-rgb': {
    id: 'adobe-rgb',
    numericId: 1,
    label: 'Adobe RGB (1998)',
    shortLabel: 'Adobe RGB',
    whitePoint: 'D65',
    toRec709: [
      1.3983557, -0.3983557, 0.0,
      0.0, 1.0, 0.0,
      0.0, -0.042929, 1.042929,
    ],
    fromRec709: [
      0.7151256, 0.2848744, 0.0,
      0.0, 1.0, 0.0,
      0.0, 0.0411619, 0.9588381,
    ],
  },
  'display-p3': {
    id: 'display-p3',
    numericId: 2,
    label: 'Display P3',
    shortLabel: 'Display P3',
    whitePoint: 'D65',
    toRec709: [
      1.2249402, -0.2249402, 0.0,
      -0.042057, 1.042057, 0.0,
      -0.0196376, -0.078636, 1.0982736,
    ],
    fromRec709: [
      0.822462, 0.177538, 0.0,
      0.0331942, 0.9668058, 0.0,
      0.0170826, 0.0723974, 0.9105199,
    ],
  },
  'prophoto-rgb': {
    id: 'prophoto-rgb',
    numericId: 3,
    label: 'ProPhoto RGB (ROMM)',
    shortLabel: 'ProPhoto',
    whitePoint: 'D50',
    toRec709: [
      2.0343675, -0.7276345, -0.3067331,
      -0.2288268, 1.2317534, -0.0029266,
      -0.0085584, -0.1532682, 1.1618266,
    ],
    fromRec709: [
      0.5292804, 0.330153, 0.1405666,
      0.0983662, 0.873464, 0.0281698,
      0.0168753, 0.1176594, 0.8654652,
    ],
  },
};

export const COLOR_SPACE_LIST: readonly ColorSpaceInfo[] = [
  COLOR_SPACES.srgb,
  COLOR_SPACES['adobe-rgb'],
  COLOR_SPACES['display-p3'],
  COLOR_SPACES['prophoto-rgb'],
];

export function getColorSpaceInfo(id: ColorSpaceId): ColorSpaceInfo {
  return COLOR_SPACES[id] ?? COLOR_SPACES.srgb;
}

export function getColorSpaceNumericId(id: ColorSpaceId): ColorSpaceNumericId {
  return getColorSpaceInfo(id).numericId;
}

/**
 * Converts a row-major Mat3 into a column-major Float32Array(9) ready for
 * WebGL2 `gl.uniformMatrix3fv(location, false, matrix)`.
 */
export function mat3ToColumnMajorFloat32(m: Mat3): Float32Array {
  return new Float32Array([
    m[0], m[3], m[6],
    m[1], m[4], m[7],
    m[2], m[5], m[8],
  ]);
}

/**
 * Maps a Photoshop / ICC color profile description string to a supported ColorSpaceId.
 */
export function detectColorSpaceFromProfileName(
  profileName: string | null | undefined,
): ColorSpaceId {
  if (!profileName) {
    return 'srgb';
  }
  const normalized = profileName.toLowerCase();
  if (normalized.includes('prophoto') || normalized.includes('romm')) {
    return 'prophoto-rgb';
  }
  if (normalized.includes('display p3') || normalized.includes('dci-p3') || normalized.includes('p3')) {
    return 'display-p3';
  }
  if (normalized.includes('adobe rgb') || normalized.includes('adobergb')) {
    return 'adobe-rgb';
  }
  return 'srgb';
}
