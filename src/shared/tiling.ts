import type { PixelRect, ResolvedRenderParams, TileSpec } from './types';

/** Number of Dual Kawase pyramid levels (K = 5 => step alignment S = 2^5 = 32 px). */
export const PYRAMID_LEVELS = 5;

/** Required origin & padding alignment in pixels for zero sub-pixel phase drift in 5-level pyramids. */
export const TILE_ALIGNMENT_PX = 1 << PYRAMID_LEVELS; // 32

/** Default inner tile dimension in pixels before overlap padding. */
export const DEFAULT_INNER_TILE_SIZE = 1024;

export interface TilePlanOptions {
  fullWidth: number;
  fullHeight: number;
  /** Halation scattering radius normalized to min(fullWidth, fullHeight). */
  halationRadiusNorm: number;
  /** Bloom scattering radius normalized to min(fullWidth, fullHeight). */
  bloomRadiusNorm: number;
  /** Desired inner (non-overlapping) tile width/height in pixels. Defaults to 1024. */
  innerTileSize?: number;
  /** GPU MAX_TEXTURE_SIZE safety ceiling for padded tile dimensions. Defaults to 4096. */
  maxTextureSize?: number;
  /** Origin/padding alignment step in pixels. Defaults to 32 (2^5). */
  alignmentPx?: number;
}

function makeRect(left: number, top: number, right: number, bottom: number): PixelRect {
  return {
    left,
    top,
    right,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

/**
 * Computes physical overlap padding in pixels:
 *   R_raw = ceil(max(halationRadiusNorm, bloomRadiusNorm) * min(W, H) * 3.0) + 16
 *   paddingPx = ceil(R_raw / alignmentPx) * alignmentPx
 *
 * This guarantees Dual Kawase scattering truncation error < 1e-4 at tile seams while
 * aligning overlap boundaries to 32px (2^5) for zero phase drift.
 */
export function computeBlurPaddingPx(
  fullWidth: number,
  fullHeight: number,
  halationRadiusNorm: number,
  bloomRadiusNorm: number,
  alignmentPx = TILE_ALIGNMENT_PX,
): number {
  const shortEdge = Math.min(fullWidth, fullHeight);
  const maxRadiusNorm = Math.max(0, halationRadiusNorm, bloomRadiusNorm);
  const rawPadding = Math.ceil(maxRadiusNorm * shortEdge * 3.0) + 16;
  const align = Math.max(1, alignmentPx);
  return Math.ceil(rawPadding / align) * align;
}

/**
 * Shared exact integer pyramid dimension formula for 5-level Dual Kawase passes:
 * level k (1..levels) has dimensions max(1, ceil(baseW / 2^k)) x max(1, ceil(baseH / 2^k)).
 */
export function computePyramidLevelDimensions(
  baseWidth: number,
  baseHeight: number,
  levels = PYRAMID_LEVELS,
): Array<{ level: number; width: number; height: number }> {
  const dims: Array<{ level: number; width: number; height: number }> = [];
  for (let k = 1; k <= levels; k++) {
    const scale = 1 << k;
    dims.push({
      level: k,
      width: Math.max(1, Math.ceil(baseWidth / scale)),
      height: Math.max(1, Math.ceil(baseHeight / scale)),
    });
  }
  return dims;
}

/**
 * Deterministic tile planner for seamless high-resolution film rendering.
 *
 * Guarantees:
 * 1. Every padded origin (paddedRect.left, paddedRect.top) is an exact multiple of alignmentPx (32px).
 * 2. Overlap padding covers >= ceil(max(halationRadius, bloomRadius) * min(W, H) * 3.0) + 16,
 *    clamped only if required to stay within GPU maxTextureSize.
 * 3. Every tile stays within maxTextureSize in both dimensions.
 * 4. Inner rects partition [0, fullWidth) x [0, fullHeight) cleanly with zero gaps or overlaps.
 */
export function planTiles(options: TilePlanOptions): TileSpec[] {
  const {
    fullWidth,
    fullHeight,
    halationRadiusNorm,
    bloomRadiusNorm,
    innerTileSize = DEFAULT_INNER_TILE_SIZE,
    maxTextureSize = 4096,
    alignmentPx = TILE_ALIGNMENT_PX,
  } = options;

  if (fullWidth <= 0 || fullHeight <= 0) {
    throw new Error(`Invalid image dimensions: ${fullWidth}x${fullHeight}`);
  }

  const align = Math.max(1, Math.floor(alignmentPx));
  const safeMaxTex = Math.max(256, Math.floor(maxTextureSize));

  let paddingPx = computeBlurPaddingPx(
    fullWidth,
    fullHeight,
    halationRadiusNorm,
    bloomRadiusNorm,
    align,
  );

  // Reserve room for alignment rounding (+ 2 * align) and at least 128px inner tile.
  const maxAllowedPadding = Math.max(
    align,
    Math.floor((safeMaxTex - 128 - 2 * align) / (2 * align)) * align,
  );
  if (paddingPx > maxAllowedPadding) {
    paddingPx = maxAllowedPadding;
  }

  const maxAllowedInner = Math.max(64, safeMaxTex - 2 * paddingPx - 2 * align);
  const requestedInner = Math.max(64, Math.floor(innerTileSize));
  const effectiveInner = Math.min(requestedInner, maxAllowedInner);

  const cols = Math.ceil(fullWidth / effectiveInner);
  const rows = Math.ceil(fullHeight / effectiveInner);
  const tiles: TileSpec[] = [];

  let index = 0;
  for (let row = 0; row < rows; row++) {
    const innerTop = row * effectiveInner;
    const innerBottom = Math.min(fullHeight, innerTop + effectiveInner);

    // Align padded top down to exact multiple of alignmentPx (32px) for pyramid phase lock.
    const padTop = Math.floor(Math.max(0, innerTop - paddingPx) / align) * align;
    // Align interior padded bottom up to alignmentPx (clamped to fullHeight at image edge).
    const rawPadBottom = Math.min(fullHeight, innerBottom + paddingPx);
    const padBottom =
      rawPadBottom >= fullHeight
        ? fullHeight
        : Math.min(fullHeight, Math.ceil(rawPadBottom / align) * align);

    for (let col = 0; col < cols; col++) {
      const innerLeft = col * effectiveInner;
      const innerRight = Math.min(fullWidth, innerLeft + effectiveInner);

      // Align padded left down to exact multiple of alignmentPx (32px) for pyramid phase lock.
      const padLeft = Math.floor(Math.max(0, innerLeft - paddingPx) / align) * align;
      const rawPadRight = Math.min(fullWidth, innerRight + paddingPx);
      const padRight =
        rawPadRight >= fullWidth
          ? fullWidth
          : Math.min(fullWidth, Math.ceil(rawPadRight / align) * align);

      const innerRect = makeRect(innerLeft, innerTop, innerRight, innerBottom);
      const paddedRect = makeRect(padLeft, padTop, padRight, padBottom);

      tiles.push({
        index,
        col,
        row,
        cols,
        rows,
        fullWidth,
        fullHeight,
        innerRect,
        paddedRect,
        cropOffset: {
          x: innerLeft - padLeft,
          y: innerTop - padTop,
        },
        paddingPx,
        alignmentPx: align,
      });

      index += 1;
    }
  }

  return tiles;
}

/**
 * Convenience helper planning tiles directly from ResolvedRenderParams.
 */
export function planTilesForParams(
  fullWidth: number,
  fullHeight: number,
  params: Pick<ResolvedRenderParams, 'halation' | 'bloom'>,
  overrides?: {
    innerTileSize?: number;
    maxTextureSize?: number;
    alignmentPx?: number;
  },
): TileSpec[] {
  return planTiles({
    fullWidth,
    fullHeight,
    halationRadiusNorm: params.halation.enabled ? params.halation.radiusNorm : 0,
    bloomRadiusNorm: params.bloom.intensity > 0 ? params.bloom.radiusNorm : 0,
    innerTileSize: overrides?.innerTileSize,
    maxTextureSize: overrides?.maxTextureSize,
    alignmentPx: overrides?.alignmentPx,
  });
}
