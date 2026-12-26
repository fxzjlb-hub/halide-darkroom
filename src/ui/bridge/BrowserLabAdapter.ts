import { createTransferId } from '../../shared/protocol';
import { planTiles } from '../../shared/tiling';
import type {
  ColorSpaceId,
  DarkroomParams,
  DocumentMeta,
  EngineCapabilities,
  ImageBufferInput,
  PixelRect,
  ResolvedRenderParams,
} from '../../shared/types';
import { decodeImageFile, encodePngBlob } from './png16Decoder';
import { generateDarkroomSampleScene } from './sampleScene';
import type { TransportAdapter, TransportCallbacks } from './TransportAdapter';

export interface BrowserLabAdapterOptions {
  /** Resolves user DarkroomParams into physical render parameters for tile planning. */
  resolveParams: (params: DarkroomParams) => ResolvedRenderParams;
  /** Default input color space for newly dropped files without an embedded ICC chunk. */
  getDefaultColorSpace?: () => ColorSpaceId;
}

function downsampleRgbaBuffer(
  src: ImageBufferInput,
  maxLongEdge: number,
): ImageBufferInput {
  const longEdge = Math.max(src.width, src.height);
  if (longEdge <= maxLongEdge) {
    return src;
  }

  const scale = maxLongEdge / longEdge;
  const dstW = Math.max(1, Math.round(src.width * scale));
  const dstH = Math.max(1, Math.round(src.height * scale));
  const srcData = src.data;

  const createOut = (): Uint8Array | Uint16Array | Float32Array => {
    if (srcData instanceof Uint16Array) return new Uint16Array(dstW * dstH * 4);
    if (srcData instanceof Float32Array) return new Float32Array(dstW * dstH * 4);
    return new Uint8Array(dstW * dstH * 4);
  };

  const dstData = createOut();
  const invScaleX = src.width / dstW;
  const invScaleY = src.height / dstH;

  // Box-filtered area downsample preserving exact bit depth (including 16-bit Uint16Array)
  for (let y = 0; y < dstH; y++) {
    const sy0 = Math.floor(y * invScaleY);
    const sy1 = Math.min(src.height, Math.max(sy0 + 1, Math.ceil((y + 1) * invScaleY)));
    for (let x = 0; x < dstW; x++) {
      const sx0 = Math.floor(x * invScaleX);
      const sx1 = Math.min(src.width, Math.max(sx0 + 1, Math.ceil((x + 1) * invScaleX)));

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;

      for (let sy = sy0; sy < sy1; sy++) {
        const rowOff = sy * src.width * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          const idx = rowOff + sx * 4;
          r += srcData[idx];
          g += srcData[idx + 1];
          b += srcData[idx + 2];
          a += srcData[idx + 3];
          count++;
        }
      }

      const dIdx = (y * dstW + x) * 4;
      const inv = 1 / Math.max(1, count);
      if (dstData instanceof Float32Array) {
        dstData[dIdx] = r * inv;
        dstData[dIdx + 1] = g * inv;
        dstData[dIdx + 2] = b * inv;
        dstData[dIdx + 3] = a * inv;
      } else {
        dstData[dIdx] = Math.round(r * inv);
        dstData[dIdx + 1] = Math.round(g * inv);
        dstData[dIdx + 2] = Math.round(b * inv);
        dstData[dIdx + 3] = Math.round(a * inv);
      }
    }
  }

  return {
    width: dstW,
    height: dstH,
    bitDepth: src.bitDepth,
    sampleMax: src.sampleMax,
    colorSpace: src.colorSpace,
    channels: 4,
    data: dstData,
  };
}

function cropRgbaTile(full: ImageBufferInput, rect: PixelRect): ImageBufferInput {
  const { left, top, width, height } = rect;
  const src = full.data;
  const out =
    src instanceof Uint16Array
      ? new Uint16Array(width * height * 4)
      : src instanceof Float32Array
        ? new Float32Array(width * height * 4)
        : new Uint8Array(width * height * 4);

  const rowLen = width * 4;
  for (let y = 0; y < height; y++) {
    const srcStart = ((top + y) * full.width + left) * 4;
    const dstStart = y * rowLen;
    out.set(src.subarray(srcStart, srcStart + rowLen), dstStart);
  }

  return {
    width,
    height,
    bitDepth: full.bitDepth,
    sampleMax: full.sampleMax,
    colorSpace: full.colorSpace,
    channels: 4,
    data: out,
  };
}

function nextMacrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Standalone Browser Lab adapter.
 * - Starts with a rich procedural 16-bit Night Street Neon & Portrait test scene.
 * - Supports local file drag-and-drop & picker (JPEG, 8-bit PNG, true 16-bit PNG).
 * - Performs genuine overlap-padded tiled rendering and downloads a lossless PNG.
 */
export class BrowserLabAdapter implements TransportAdapter {
  readonly mode = 'lab' as const;
  readonly primaryActionLabel = '导出 PNG';

  private callbacks: TransportCallbacks | null = null;
  private capabilities: EngineCapabilities | null = null;
  private fullImage: ImageBufferInput | null = null;
  private docMeta: DocumentMeta | null = null;
  private cancelRequested = false;
  private docCounter = 1;
  private readonly resolveParams: (params: DarkroomParams) => ResolvedRenderParams;
  private readonly getDefaultColorSpace: () => ColorSpaceId;

  constructor(options: BrowserLabAdapterOptions) {
    this.resolveParams = options.resolveParams;
    this.getDefaultColorSpace = options.getDefaultColorSpace ?? (() => 'srgb');
  }

  connect(capabilities: EngineCapabilities, callbacks: TransportCallbacks): void {
    this.capabilities = capabilities;
    this.callbacks = callbacks;
    void this.loadSampleScene(1200, 800);
  }

  requestProxy(): void {
    if (!this.fullImage || !this.docMeta || !this.callbacks) return;
    const proxy = downsampleRgbaBuffer(this.fullImage, 1600);
    this.callbacks.onProxyImage(this.docMeta, proxy);
  }

  async loadSampleScene(width = 1200, height = 800): Promise<void> {
    if (!this.callbacks) return;
    const sample = generateDarkroomSampleScene(width, height);
    const fullImage: ImageBufferInput = {
      width: sample.width,
      height: sample.height,
      bitDepth: 16,
      sampleMax: 65535,
      colorSpace: 'srgb',
      channels: 4,
      data: sample.data,
    };
    const meta: DocumentMeta = {
      docId: this.docCounter++,
      name: '示例夜景人像',
      width: sample.width,
      height: sample.height,
      bitDepth: 16,
      sampleMax: 65535,
      colorSpace: 'srgb',
    };
    this.fullImage = fullImage;
    this.docMeta = meta;
    this.callbacks.onDocMeta(meta);
    this.callbacks.onProxyImage(meta, downsampleRgbaBuffer(fullImage, 1600));
    this.callbacks.onStatus('已载入示例图像', 'success');
  }

  async loadFile(file: File): Promise<void> {
    if (!this.callbacks) return;
    this.callbacks.onStatus(`正在打开 ${file.name}…`, 'info');
    try {
      const decoded = await decodeImageFile(file);
      const colorSpace = decoded.detectedColorSpace ?? this.getDefaultColorSpace();
      const fullImage: ImageBufferInput = {
        width: decoded.width,
        height: decoded.height,
        bitDepth: decoded.bitDepth,
        sampleMax: decoded.sampleMax,
        colorSpace,
        channels: 4,
        data: decoded.data,
      };
      const meta: DocumentMeta = {
        docId: this.docCounter++,
        name: decoded.fileName,
        width: decoded.width,
        height: decoded.height,
        bitDepth: decoded.bitDepth,
        sampleMax: decoded.sampleMax,
        colorSpace,
      };
      this.fullImage = fullImage;
      this.docMeta = meta;
      this.callbacks.onDocMeta(meta);
      this.callbacks.onProxyImage(meta, downsampleRgbaBuffer(fullImage, 1600));
      this.callbacks.onStatus(
        `已载入 ${decoded.fileName} (${decoded.width}×${decoded.height})`,
        'success',
      );
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      this.callbacks.onStatus(`图像载入失败: ${text}`, 'error');
    }
  }

  getFullImage(): ImageBufferInput | null {
    return this.fullImage;
  }

  getColorSpace(): ColorSpaceId {
    return this.docMeta?.colorSpace ?? 'srgb';
  }

  async startExport(params: DarkroomParams, _targetLayerName: string): Promise<void> {
    if (!this.callbacks || !this.fullImage || !this.docMeta) return;

    const jobId = createTransferId('lab-export');
    this.cancelRequested = false;
    const t0 = performance.now();

    const resolved = this.resolveParams(params);
    const maxTex = Math.min(this.capabilities?.maxTextureSize ?? 4096, 4096);
    const tiles = planTiles({
      fullWidth: this.fullImage.width,
      fullHeight: this.fullImage.height,
      halationRadiusNorm: resolved.halation.enabled ? resolved.halation.radiusNorm : 0,
      bloomRadiusNorm: resolved.bloom.intensity > 0 ? resolved.bloom.radiusNorm : 0,
      innerTileSize: 1024,
      maxTextureSize: maxTex,
    });

    const targetBitDepth = this.fullImage.bitDepth;
    const targetSampleMax = targetBitDepth === 16 ? 65535 : 255;
    const stitched =
      targetBitDepth === 16
        ? new Uint16Array(this.fullImage.width * this.fullImage.height * 4)
        : new Uint8Array(this.fullImage.width * this.fullImage.height * 4);

    this.callbacks.onProgress({
      jobId,
      completedTiles: 0,
      totalTiles: tiles.length,
      elapsedMs: 0,
      status: 'running',
      message: '正在导出…',
    });

    try {
      for (let i = 0; i < tiles.length; i++) {
        if (this.cancelRequested) {
          this.callbacks.onProgress({
            jobId,
            completedTiles: i,
            totalTiles: tiles.length,
            elapsedMs: Math.round(performance.now() - t0),
            status: 'cancelled',
            message: '已取消导出',
          });
          return;
        }

        const spec = tiles[i];
        const paddedInput = cropRgbaTile(this.fullImage, spec.paddedRect);
        const res = await this.callbacks.onRenderTile({
          jobId,
          tileIndex: i,
          totalTiles: tiles.length,
          tileSpec: spec,
          image: paddedInput,
          params,
          targetBitDepth,
          targetSampleMax,
        });

        // Stitch cropped innerRect seamlessly into destination buffer
        const dstStride = this.fullImage.width * 4;
        const rowLen = spec.innerRect.width * 4;
        for (let y = 0; y < spec.innerRect.height; y++) {
          const srcStart = y * rowLen;
          const dstStart = (spec.innerRect.top + y) * dstStride + spec.innerRect.left * 4;
          stitched.set(res.buffer.subarray(srcStart, srcStart + rowLen), dstStart);
        }

        this.callbacks.onProgress({
          jobId,
          completedTiles: i + 1,
          totalTiles: tiles.length,
          elapsedMs: Math.round(performance.now() - t0),
          status: 'running',
          message: `正在导出 (${i + 1} / ${tiles.length})`,
        });

        // Yield back to browser paint loop between tiles so progress bar stays smooth
        await nextMacrotask();
      }

      const blob = await encodePngBlob(
        this.fullImage.width,
        this.fullImage.height,
        stitched,
        targetBitDepth,
        targetSampleMax,
      );

      const baseName = this.docMeta.name.replace(/\.[^.]+$/, '');
      const fileName = `${baseName}_${params.stockId}_${targetBitDepth}bit.png`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      const elapsedMs = Math.round(performance.now() - t0);
      this.callbacks.onProgress({
        jobId,
        completedTiles: tiles.length,
        totalTiles: tiles.length,
        elapsedMs,
        status: 'completed',
        message: '导出完成',
      });
      this.callbacks.onStatus(`已导出 ${fileName}`, 'success');
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      this.callbacks.onProgress({
        jobId,
        completedTiles: 0,
        totalTiles: tiles.length,
        elapsedMs: Math.round(performance.now() - t0),
        status: 'error',
        message: text,
      });
      this.callbacks.onStatus(`导出失败: ${text}`, 'error');
    }
  }

  cancelExport(): void {
    this.cancelRequested = true;
  }

  dispose(): void {
    this.cancelRequested = true;
    this.fullImage = null;
    this.docMeta = null;
    this.callbacks = null;
  }
}
