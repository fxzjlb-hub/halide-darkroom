/**
 * HistogramAnalyzer.ts
 * Computes real-time 256-bin RGB + Luminance histogram and highlight shoulder
 * compression metrics from rendered WebGL2 preview output.
 *
 * Uses a reusable downsampled RGBA8 FBO (via gl.blitFramebuffer) + frame throttling
 * so interactive 60fps darkroom scrubbing never stalls the GPU pipeline.
 */

import type { HistogramData, SampleMax } from '../shared/types';

export interface HistogramAnalyzerOptions {
  /** Max width of the downsampled readback target. Defaults to 256. */
  sampleWidth?: number;
  /** Max height of the downsampled readback target. Defaults to 192. */
  sampleHeight?: number;
  /** Minimum interval between GPU readbacks in milliseconds. Defaults to 50ms (~20Hz). */
  minIntervalMs?: number;
  /** Luminance bin threshold [0..255] defining the highlight shoulder zone. Defaults to 218 (~85%). */
  shoulderBinThreshold?: number;
  /** Luminance bin threshold [0..255] defining deep D-min shadows. Defaults to 10 (~4%). */
  shadowBinThreshold?: number;
  /** Highlight ratio required to assert isShoulderCompressing LED. Defaults to 0.015 (1.5%). */
  shoulderActiveRatio?: number;
}

export class HistogramAnalyzer {
  private readonly sampleWidth: number;
  private readonly sampleHeight: number;
  private readonly minIntervalMs: number;
  private readonly shoulderBinThreshold: number;
  private readonly shadowBinThreshold: number;
  private readonly shoulderActiveRatio: number;

  private readonly rBins = new Uint32Array(256);
  private readonly gBins = new Uint32Array(256);
  private readonly bBins = new Uint32Array(256);
  private readonly lumaBins = new Uint32Array(256);

  private readbackBuf: Uint8Array | null = null;
  private downsampleFbo: WebGLFramebuffer | null = null;
  private downsampleTex: WebGLTexture | null = null;
  private downsampleW = 0;
  private downsampleH = 0;
  private glRef: WebGL2RenderingContext | null = null;

  private lastAnalysisTime = 0;
  private lastResult: HistogramData | null = null;

  constructor(options: HistogramAnalyzerOptions = {}) {
    this.sampleWidth = Math.max(32, Math.floor(options.sampleWidth ?? 256));
    this.sampleHeight = Math.max(32, Math.floor(options.sampleHeight ?? 192));
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? 50);
    this.shoulderBinThreshold = Math.min(254, Math.max(128, options.shoulderBinThreshold ?? 218));
    this.shadowBinThreshold = Math.min(64, Math.max(1, options.shadowBinThreshold ?? 10));
    this.shoulderActiveRatio = options.shoulderActiveRatio ?? 0.015;
  }

  /**
   * Returns the most recently computed histogram snapshot, if any.
   */
  getLastResult(): HistogramData | null {
    return this.lastResult;
  }

  /**
   * Samples the given WebGL2 framebuffer (or default canvas when sourceFbo is null).
   * Throttled by minIntervalMs unless force === true.
   */
  analyzeFramebuffer(
    gl: WebGL2RenderingContext,
    sourceFbo: WebGLFramebuffer | null,
    srcWidth: number,
    srcHeight: number,
    force = false,
  ): HistogramData | null {
    if (srcWidth <= 0 || srcHeight <= 0) {
      return this.lastResult;
    }

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && this.lastResult && now - this.lastAnalysisTime < this.minIntervalMs) {
      return this.lastResult;
    }

    // Preserve aspect ratio within [sampleWidth x sampleHeight]
    const scale = Math.min(1, this.sampleWidth / srcWidth, this.sampleHeight / srcHeight);
    const dstW = Math.max(1, Math.round(srcWidth * scale));
    const dstH = Math.max(1, Math.round(srcHeight * scale));

    this.ensureDownsampleTarget(gl, dstW, dstH);

    if (!this.downsampleFbo || !this.readbackBuf) {
      return this.lastResult;
    }

    const prevReadFbo = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const prevDrawFbo = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;

    let blitOk = false;
    try {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, sourceFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.downsampleFbo);
      gl.blitFramebuffer(
        0,
        0,
        srcWidth,
        srcHeight,
        0,
        0,
        dstW,
        dstH,
        gl.COLOR_BUFFER_BIT,
        gl.LINEAR,
      );
      blitOk = gl.getError() === gl.NO_ERROR;
    } catch {
      blitOk = false;
    }

    if (blitOk) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.downsampleFbo);
      gl.readPixels(0, 0, dstW, dstH, gl.RGBA, gl.UNSIGNED_BYTE, this.readbackBuf);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevReadFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDrawFbo);

      this.lastAnalysisTime = now;
      this.lastResult = this.computeFromUint8(this.readbackBuf, dstW * dstH, 1);
      return this.lastResult;
    }

    // Fallback when blitFramebuffer between incompatible formats fails:
    // read directly from sourceFbo (works for default RGBA8 canvas) with strided sampling.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, sourceFbo);
    const fullBytes = srcWidth * srcHeight * 4;
    const tmp =
      this.readbackBuf.length >= fullBytes ? this.readbackBuf : new Uint8Array(fullBytes);
    gl.readPixels(0, 0, srcWidth, srcHeight, gl.RGBA, gl.UNSIGNED_BYTE, tmp);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevReadFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDrawFbo);

    const pixelCount = srcWidth * srcHeight;
    const maxSamples = this.sampleWidth * this.sampleHeight;
    const stride = Math.max(1, Math.floor(pixelCount / maxSamples));

    this.lastAnalysisTime = now;
    this.lastResult = this.computeFromUint8(tmp, pixelCount, stride);
    return this.lastResult;
  }

  /**
   * Computes a histogram directly from a CPU RGBA buffer (8-bit, 16-bit, or float [0..1]).
   */
  analyzeBuffer(
    data: Uint8Array | Uint16Array | Float32Array,
    width: number,
    height: number,
    sampleMax: SampleMax = 255,
    maxSamples = 65536,
  ): HistogramData {
    const pixelCount = Math.max(0, Math.floor(width) * Math.floor(height));
    const stride = Math.max(1, Math.floor(pixelCount / Math.max(1, maxSamples)));

    if (data instanceof Uint8Array && sampleMax === 255) {
      this.lastResult = this.computeFromUint8(data, pixelCount, stride);
      return this.lastResult;
    }

    this.rBins.fill(0);
    this.gBins.fill(0);
    this.bBins.fill(0);
    this.lumaBins.fill(0);

    const isFloat = data instanceof Float32Array;
    const scale = isFloat ? 255 : 255 / Math.max(1, sampleMax);
    let sampled = 0;
    let shoulderCount = 0;
    let shadowCount = 0;

    for (let p = 0; p < pixelCount; p += stride) {
      const i = p * 4;
      const r = clampByte(data[i] * scale);
      const g = clampByte(data[i + 1] * scale);
      const b = clampByte(data[i + 2] * scale);
      const luma = clampByte(0.2126 * r + 0.7152 * g + 0.0722 * b);

      this.rBins[r] += 1;
      this.gBins[g] += 1;
      this.bBins[b] += 1;
      this.lumaBins[luma] += 1;

      if (luma >= this.shoulderBinThreshold) {
        shoulderCount += 1;
      }
      if (luma <= this.shadowBinThreshold) {
        shadowCount += 1;
      }
      sampled += 1;
    }

    this.lastResult = this.finalize(sampled, shoulderCount, shadowCount);
    return this.lastResult;
  }

  dispose(): void {
    if (this.glRef) {
      if (this.downsampleFbo) {
        this.glRef.deleteFramebuffer(this.downsampleFbo);
      }
      if (this.downsampleTex) {
        this.glRef.deleteTexture(this.downsampleTex);
      }
    }
    this.downsampleFbo = null;
    this.downsampleTex = null;
    this.downsampleW = 0;
    this.downsampleH = 0;
    this.readbackBuf = null;
    this.glRef = null;
  }

  private computeFromUint8(
    rgba: Uint8Array,
    pixelCount: number,
    stride: number,
  ): HistogramData {
    this.rBins.fill(0);
    this.gBins.fill(0);
    this.bBins.fill(0);
    this.lumaBins.fill(0);

    let sampled = 0;
    let shoulderCount = 0;
    let shadowCount = 0;

    const step = stride * 4;
    const limit = pixelCount * 4;

    for (let i = 0; i < limit; i += step) {
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      // Fast Rec.709 integer approximation (54*R + 183*G + 19*B + 128) >> 8
      const luma = (54 * r + 183 * g + 19 * b + 128) >> 8;

      this.rBins[r] += 1;
      this.gBins[g] += 1;
      this.bBins[b] += 1;
      this.lumaBins[luma] += 1;

      if (luma >= this.shoulderBinThreshold) {
        shoulderCount += 1;
      }
      if (luma <= this.shadowBinThreshold) {
        shadowCount += 1;
      }
      sampled += 1;
    }

    return this.finalize(sampled, shoulderCount, shadowCount);
  }

  private finalize(
    sampled: number,
    shoulderCount: number,
    shadowCount: number,
  ): HistogramData {
    let maxCount = 0;
    for (let i = 0; i < 256; i++) {
      if (this.rBins[i] > maxCount) maxCount = this.rBins[i];
      if (this.gBins[i] > maxCount) maxCount = this.gBins[i];
      if (this.bBins[i] > maxCount) maxCount = this.bBins[i];
      if (this.lumaBins[i] > maxCount) maxCount = this.lumaBins[i];
    }

    const denom = Math.max(1, sampled);
    const shoulderHighlightRatio = shoulderCount / denom;
    const shadowClipRatio = shadowCount / denom;

    return {
      r: new Uint32Array(this.rBins),
      g: new Uint32Array(this.gBins),
      b: new Uint32Array(this.bBins),
      luma: new Uint32Array(this.lumaBins),
      maxCount,
      pixelCount: sampled,
      shoulderHighlightRatio,
      shadowClipRatio,
      isShoulderCompressing: shoulderHighlightRatio >= this.shoulderActiveRatio,
    };
  }

  private ensureDownsampleTarget(
    gl: WebGL2RenderingContext,
    width: number,
    height: number,
  ): void {
    if (this.glRef && this.glRef !== gl) {
      this.dispose();
    }
    this.glRef = gl;

    if (
      this.downsampleFbo &&
      this.downsampleTex &&
      this.downsampleW === width &&
      this.downsampleH === height
    ) {
      return;
    }

    if (this.downsampleFbo) {
      gl.deleteFramebuffer(this.downsampleFbo);
      this.downsampleFbo = null;
    }
    if (this.downsampleTex) {
      gl.deleteTexture(this.downsampleTex);
      this.downsampleTex = null;
    }

    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) {
      if (tex) gl.deleteTexture(tex);
      if (fbo) gl.deleteFramebuffer(fbo);
      return;
    }

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      return;
    }

    this.downsampleTex = tex;
    this.downsampleFbo = fbo;
    this.downsampleW = width;
    this.downsampleH = height;
    this.readbackBuf = new Uint8Array(width * height * 4);
  }
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}
