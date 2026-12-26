/**
 * TiledExporter.ts
 * High-level seamless tiled export orchestrator using planTiles() from src/shared/tiling.ts.
 *
 * Supports two workflows:
 * 1. Full-buffer stitch (Standalone Browser Lab): crops each tile's overlap padding and
 *    copies innerRect rows into a contiguous Uint8Array / Uint16Array full-resolution image.
 * 2. Streaming tile callback (Photoshop UXP Host): fetches padded tiles on demand and
 *    emits cropped inner tiles immediately without holding the entire full-res buffer in RAM.
 */

import { planTiles } from '../shared/tiling';
import type {
  BitDepth,
  ColorSpaceId,
  ExportProgress,
  ImageBufferInput,
  PixelRect,
  ResolvedRenderParams,
  SampleMax,
  TileSpec,
} from '../shared/types';
import type { WebGLFilmEngine } from './WebGLFilmEngine';

export interface TiledExportOptions {
  /** Override inner (non-overlapping) tile dimension in pixels. Defaults to 1024. */
  innerTileSize?: number;
  /** Target output bit depth. Defaults to source bitDepth. */
  targetBitDepth?: BitDepth;
  /** Target output quantization peak (255 | 32768 | 65535). Defaults to source sampleMax. */
  targetSampleMax?: SampleMax;
  /** Optional job identifier echoed in ExportProgress events. */
  jobId?: string;
  /** Optional progress callback fired before start, after each tile, and on completion/cancel. */
  onProgress?: (progress: ExportProgress) => void;
  /** Optional cooperative cancellation predicate checked between tiles. */
  isCancelled?: () => boolean;
  /** Optional AbortSignal for cancellation. */
  signal?: AbortSignal;
  /** Yield briefly to the browser event loop between tiles so UI progress bars stay smooth. */
  yieldBetweenTiles?: boolean;
}

export interface StitchedExportResult {
  width: number;
  height: number;
  bitDepth: BitDepth;
  sampleMax: SampleMax;
  colorSpace: ColorSpaceId;
  tileCount: number;
  elapsedMs: number;
  data: Uint8Array | Uint16Array;
}

export interface StreamedExportOptions {
  fullWidth: number;
  fullHeight: number;
  colorSpace: ColorSpaceId;
  targetBitDepth: BitDepth;
  targetSampleMax: SampleMax;
  innerTileSize?: number;
  jobId?: string;
  fetchPaddedTile: (
    tileSpec: TileSpec,
  ) => Promise<ImageBufferInput> | ImageBufferInput;
  onTileRendered: (
    tileSpec: TileSpec,
    innerBuffer: Uint8Array | Uint16Array,
    elapsedTileMs: number,
  ) => Promise<void> | void;
  onProgress?: (progress: ExportProgress) => void;
  isCancelled?: () => boolean;
  signal?: AbortSignal;
}

export interface StreamedExportSummary {
  jobId: string;
  tileCount: number;
  completedTiles: number;
  elapsedMs: number;
  status: 'completed' | 'cancelled';
}

export class ExportCancelledError extends Error {
  constructor(message = 'Tiled export was cancelled.') {
    super(message);
    this.name = 'ExportCancelledError';
  }
}

/**
 * Extracts a padded sub-rectangle from a full-resolution chunky RGBA buffer.
 */
export function extractSubBuffer(
  source: ImageBufferInput,
  rect: PixelRect,
): ImageBufferInput {
  const { width: srcW, data } = source;
  const { left, top, width: dstW, height: dstH } = rect;
  const dstLen = dstW * dstH * 4;

  let out: Uint8Array | Uint16Array | Float32Array;
  if (data instanceof Uint16Array) {
    out = new Uint16Array(dstLen);
  } else if (data instanceof Float32Array) {
    out = new Float32Array(dstLen);
  } else {
    out = new Uint8Array(dstLen);
  }

  const rowStride = dstW * 4;
  for (let y = 0; y < dstH; y++) {
    const srcStart = ((top + y) * srcW + left) * 4;
    const dstStart = y * rowStride;
    out.set(data.subarray(srcStart, srcStart + rowStride), dstStart);
  }

  return {
    width: dstW,
    height: dstH,
    bitDepth: source.bitDepth,
    sampleMax: source.sampleMax,
    colorSpace: source.colorSpace,
    channels: 4,
    data: out,
  };
}

function defaultSampleMax(bitDepth: BitDepth): SampleMax {
  return bitDepth === 16 ? 65535 : 255;
}

function checkCancelled(
  isCancelled?: () => boolean,
  signal?: AbortSignal,
): boolean {
  return Boolean(signal?.aborted || isCancelled?.());
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export class TiledExporter {
  private readonly engine: WebGLFilmEngine;

  constructor(engine: WebGLFilmEngine) {
    this.engine = engine;
  }

  /**
   * Plans tiles for the given image dimensions and resolved parameters using the
   * engine's reported MAX_TEXTURE_SIZE safety ceiling.
   */
  plan(
    fullWidth: number,
    fullHeight: number,
    params: ResolvedRenderParams,
    innerTileSize?: number,
  ): TileSpec[] {
    const caps = this.engine.getCapabilities();
    return planTiles({
      fullWidth,
      fullHeight,
      halationRadiusNorm: params.halation.enabled ? params.halation.radiusNorm : 0,
      bloomRadiusNorm: params.bloom.intensity > 0 ? params.bloom.radiusNorm : 0,
      innerTileSize,
      maxTextureSize: Math.min(caps.maxTextureSize, 4096),
    });
  }

  /**
   * Renders a full-resolution ImageBufferInput via seamless tiled passes with overlap
   * padding, cropping each overlap cleanly and stitching into a single output buffer.
   */
  async exportFullBuffer(
    source: ImageBufferInput,
    params: ResolvedRenderParams,
    options: TiledExportOptions = {},
  ): Promise<StitchedExportResult> {
    const startTime = nowMs();
    const jobId = options.jobId ?? `export-${Date.now()}`;
    const targetBitDepth = options.targetBitDepth ?? source.bitDepth;
    const targetSampleMax = options.targetSampleMax ?? (
      targetBitDepth === source.bitDepth
        ? source.sampleMax
        : defaultSampleMax(targetBitDepth)
    );

    const tiles = this.plan(
      source.width,
      source.height,
      params,
      options.innerTileSize,
    );

    const totalLen = source.width * source.height * 4;
    const stitched: Uint8Array | Uint16Array =
      targetBitDepth === 16 ? new Uint16Array(totalLen) : new Uint8Array(totalLen);

    options.onProgress?.({
      jobId,
      completedTiles: 0,
      totalTiles: tiles.length,
      elapsedMs: 0,
      status: 'running',
    });

    for (let i = 0; i < tiles.length; i++) {
      if (checkCancelled(options.isCancelled, options.signal)) {
        options.onProgress?.({
          jobId,
          completedTiles: i,
          totalTiles: tiles.length,
          elapsedMs: nowMs() - startTime,
          status: 'cancelled',
        });
        throw new ExportCancelledError();
      }

      const tile = tiles[i];
      const paddedTile =
        tile.paddedRect.width === source.width &&
        tile.paddedRect.height === source.height &&
        tile.paddedRect.left === 0 &&
        tile.paddedRect.top === 0
          ? source
          : extractSubBuffer(source, tile.paddedRect);

      const innerResult = this.engine.renderTileToBuffer(
        paddedTile,
        tile,
        params,
        targetBitDepth,
        targetSampleMax,
      );

      // Copy cropped innerRect rows directly into stitched destination buffer
      const dstW = source.width;
      const innerRowStride = tile.innerRect.width * 4;
      for (let y = 0; y < tile.innerRect.height; y++) {
        const srcStart = y * innerRowStride;
        const dstStart = ((tile.innerRect.top + y) * dstW + tile.innerRect.left) * 4;
        if (targetBitDepth === 16) {
          (stitched as Uint16Array).set(
            (innerResult as Uint16Array).subarray(srcStart, srcStart + innerRowStride),
            dstStart,
          );
        } else {
          (stitched as Uint8Array).set(
            (innerResult as Uint8Array).subarray(srcStart, srcStart + innerRowStride),
            dstStart,
          );
        }
      }

      options.onProgress?.({
        jobId,
        completedTiles: i + 1,
        totalTiles: tiles.length,
        elapsedMs: nowMs() - startTime,
        status: i + 1 === tiles.length ? 'completed' : 'running',
      });

      if (options.yieldBetweenTiles && i + 1 < tiles.length) {
        await yieldToEventLoop();
      }
    }

    return {
      width: source.width,
      height: source.height,
      bitDepth: targetBitDepth,
      sampleMax: targetSampleMax,
      colorSpace: params.outputColorSpace,
      tileCount: tiles.length,
      elapsedMs: nowMs() - startTime,
      data: stitched,
    };
  }

  /**
   * Synchronous helper for tests/benchmarks needing deterministic tiled stitching
   * without async event-loop yields.
   */
  exportFullBufferSync(
    source: ImageBufferInput,
    params: ResolvedRenderParams,
    options: Omit<TiledExportOptions, 'yieldBetweenTiles' | 'signal'> = {},
  ): StitchedExportResult {
    const startTime = nowMs();
    const jobId = options.jobId ?? `export-sync-${Date.now()}`;
    const targetBitDepth = options.targetBitDepth ?? source.bitDepth;
    const targetSampleMax = options.targetSampleMax ?? (
      targetBitDepth === source.bitDepth
        ? source.sampleMax
        : defaultSampleMax(targetBitDepth)
    );

    const tiles = this.plan(
      source.width,
      source.height,
      params,
      options.innerTileSize,
    );

    const totalLen = source.width * source.height * 4;
    const stitched: Uint8Array | Uint16Array =
      targetBitDepth === 16 ? new Uint16Array(totalLen) : new Uint8Array(totalLen);

    for (let i = 0; i < tiles.length; i++) {
      if (checkCancelled(options.isCancelled)) {
        options.onProgress?.({
          jobId,
          completedTiles: i,
          totalTiles: tiles.length,
          elapsedMs: nowMs() - startTime,
          status: 'cancelled',
        });
        throw new ExportCancelledError();
      }

      const tile = tiles[i];
      const paddedTile =
        tile.paddedRect.width === source.width &&
        tile.paddedRect.height === source.height &&
        tile.paddedRect.left === 0 &&
        tile.paddedRect.top === 0
          ? source
          : extractSubBuffer(source, tile.paddedRect);

      const innerResult = this.engine.renderTileToBuffer(
        paddedTile,
        tile,
        params,
        targetBitDepth,
        targetSampleMax,
      );

      const dstW = source.width;
      const innerRowStride = tile.innerRect.width * 4;
      for (let y = 0; y < tile.innerRect.height; y++) {
        const srcStart = y * innerRowStride;
        const dstStart = ((tile.innerRect.top + y) * dstW + tile.innerRect.left) * 4;
        if (targetBitDepth === 16) {
          (stitched as Uint16Array).set(
            (innerResult as Uint16Array).subarray(srcStart, srcStart + innerRowStride),
            dstStart,
          );
        } else {
          (stitched as Uint8Array).set(
            (innerResult as Uint8Array).subarray(srcStart, srcStart + innerRowStride),
            dstStart,
          );
        }
      }

      options.onProgress?.({
        jobId,
        completedTiles: i + 1,
        totalTiles: tiles.length,
        elapsedMs: nowMs() - startTime,
        status: i + 1 === tiles.length ? 'completed' : 'running',
      });
    }

    return {
      width: source.width,
      height: source.height,
      bitDepth: targetBitDepth,
      sampleMax: targetSampleMax,
      colorSpace: params.outputColorSpace,
      tileCount: tiles.length,
      elapsedMs: nowMs() - startTime,
      data: stitched,
    };
  }

  /**
   * Streams one tile at a time using external fetch/write callbacks so host memory
   * remains bounded even for 100MP+ 16-bit documents (Photoshop UXP workflow).
   */
  async exportStreamed(
    params: ResolvedRenderParams,
    options: StreamedExportOptions,
  ): Promise<StreamedExportSummary> {
    const startTime = nowMs();
    const jobId = options.jobId ?? `stream-${Date.now()}`;
    const tiles = this.plan(
      options.fullWidth,
      options.fullHeight,
      params,
      options.innerTileSize,
    );

    options.onProgress?.({
      jobId,
      completedTiles: 0,
      totalTiles: tiles.length,
      elapsedMs: 0,
      status: 'running',
    });

    for (let i = 0; i < tiles.length; i++) {
      if (checkCancelled(options.isCancelled, options.signal)) {
        const elapsedMs = nowMs() - startTime;
        options.onProgress?.({
          jobId,
          completedTiles: i,
          totalTiles: tiles.length,
          elapsedMs,
          status: 'cancelled',
        });
        return {
          jobId,
          tileCount: tiles.length,
          completedTiles: i,
          elapsedMs,
          status: 'cancelled',
        };
      }

      const tile = tiles[i];
      const tileStart = nowMs();
      const paddedTile = await options.fetchPaddedTile(tile);
      const innerBuffer = this.engine.renderTileToBuffer(
        paddedTile,
        tile,
        params,
        options.targetBitDepth,
        options.targetSampleMax,
      );
      await options.onTileRendered(tile, innerBuffer, nowMs() - tileStart);

      options.onProgress?.({
        jobId,
        completedTiles: i + 1,
        totalTiles: tiles.length,
        elapsedMs: nowMs() - startTime,
        status: i + 1 === tiles.length ? 'completed' : 'running',
      });
    }

    return {
      jobId,
      tileCount: tiles.length,
      completedTiles: tiles.length,
      elapsedMs: nowMs() - startTime,
      status: 'completed',
    };
  }
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
