/**
 * WebGLFilmEngine.ts
 * Hand-written native WebGL2 physical film simulation engine running strictly in
 * RGBA16F half-float linear framebuffers (zero Three.js, zero 3D LUTs, zero static grain).
 *
 * Pipeline:
 *   Pass 0  : Inverse EOTF + gamut matrix + optional 5x5 MTF + EV + cos^4 vignette
 *   Pass 1a : Nonlinear smooth-knee highlight extraction
 *   Pass 1b : 5-level integer-aligned Dual Kawase downsample pyramid
 *   Pass 1c : Dual-scale Dual Kawase 8-tap tent upsample (core L1-L2 + wide L3-L5)
 *   Pass 1d : Wavelength-weighted Halation backscatter + optical Bloom merge
 *   Pass 2  : WB gain + DIR 3x3 matrix + C-infinity H&D curves + Path-to-White + Print Paper
 *   Pass 3  : Format-normalized bell-coupled multi-scale organic dye-cloud grain
 *   Pass 4  : Inverse gamut matrix + forward OETF + deterministic TPDF dithering
 */

import { getColorSpaceInfo, mat3ToColumnMajorFloat32 } from '../shared/colorSpaces';
import { FilmBorderRenderer, notchStyleToFloat } from './FilmBorderRenderer';
import { KAWASE_LEVELS, FramebufferPool, type RenderTarget } from './FramebufferPool';
import { HistogramAnalyzer } from './HistogramAnalyzer';
import { SHADERS } from './shaders';
import type {
  BitDepth,
  EngineCapabilities,
  HistogramData,
  ImageBufferInput,
  ResolvedRenderParams,
  SampleMax,
  TileSpec,
} from '../shared/types';

export type CompareMode = 0 | 1 | 2;

export interface PreviewRenderOptions {
  /** 0 = film output, 1 = original bypass, 2 = vertical split-screen (left=orig, right=film). */
  compareMode?: CompareMode;
  /** Normalized split-screen divider position [0.0..1.0]. Defaults to 0.5. */
  splitPosition?: number;
  /** Resize canvas drawing buffer to match preview image dimensions when true. Defaults to true. */
  matchSourceSize?: boolean;
  /** Force histogram update immediately, ignoring throttle interval. */
  forceHistogram?: boolean;
  /** Skip histogram sampling for this frame. */
  skipHistogram?: boolean;
}

export interface EngineOptions {
  /** Existing WebGL2 context (optional; otherwise created from canvas). */
  gl?: WebGL2RenderingContext;
  /** Histogram analyzer options. */
  preserveDrawingBuffer?: boolean;
  /** Minimum ms between histogram updates during interactive preview. Defaults to 50. */
  histogramIntervalMs?: number;
}

interface CompiledProgram {
  readonly name: string;
  readonly program: WebGLProgram;
  readonly uniforms: Record<string, WebGLUniformLocation | null>;
}

interface UploadedTexture {
  texture: WebGLTexture;
  width: number;
  height: number;
  bitDepth: BitDepth;
  sampleMax: SampleMax;
}

const PASS_UNIFORM_LIST = {
  pass0: [
    'uInputTex',
    'uInputColorSpace',
    'uSrcToRec709',
    'uTileSizePx',
    'uTileOriginPx',
    'uFullResolution',
    'uMtfSoftness',
    'uEv',
    'uVignetteStrength',
  ],
  pass1a: ['uBaseTex', 'uThreshold', 'uKnee', 'uPower'],
  pass1b: ['uSrcTex', 'uSrcResolution', 'uSpread'],
  pass1c: ['uSrcTex', 'uSrcResolution', 'uDstResolution', 'uSpread'],
  pass1d: [
    'uBaseTex',
    'uHaloCoreTex',
    'uHaloWideTex',
    'uBloomTex',
    'uHalationColor',
    'uHalationIntensity',
    'uBloomIntensity',
  ],
  pass2: [
    'uInputTex',
    'uWbGain',
    'uTemperature',
    'uEmulsionMatrix',
    'uIsMonochrome',
    'uBwSpectralWeights',
    'uPushPull',
    'uContrast',
    'uSaturation',
    'uDMin',
    'uDMax',
    'uGamma',
    'uExposureBias',
    'uToeSoftness',
    'uShoulderHardness',
    'uPathToWhite',
    'uPrintGamma',
    'uPaperWhiteTint',
  ],
  pass3: [
    'uInputTex',
    'uTileOriginPx',
    'uFullResolution',
    'uFormatShortEdgeMm',
    'uGrainIntensity',
    'uGrainSizeMicrons',
    'uClumpiness',
    'uChromaNoise',
    'uIsMonochrome',
    'uGrainSeed',
  ],
  pass4: [
    'uInputTex',
    'uOriginalTex',
    'uRec709ToDst',
    'uOutputColorSpace',
    'uTileSizePx',
    'uTileOriginPx',
    'uFullResolution',
    'uQuantMax',
    'uFlipY',
    'uCompareMode',
    'uSplitPosition',
    'uBorderEnabled',
    'uBorderTopTex',
    'uBorderBottomTex',
    'uBorderMetrics',
    'uBorderNotchStyle',
  ],
} as const;

type PassName = keyof typeof PASS_UNIFORM_LIST;

export class WebGLFilmEngine {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;

  private readonly pool: FramebufferPool;
  private readonly borderRenderer: FilmBorderRenderer;
  private readonly histogram: HistogramAnalyzer;
  private readonly capabilities: EngineCapabilities;
  private readonly vao: WebGLVertexArrayObject;
  private readonly programs: Record<PassName, CompiledProgram>;

  private sourceTex: UploadedTexture | null = null;
  private tileInputTex: UploadedTexture | null = null;
  private float32UploadScratch: Float32Array | null = null;
  private float32ReadbackScratch: Float32Array | null = null;
  private uint16HalfReadScratch: Uint16Array | null = null;
  private uint8ReadbackScratch: Uint8Array | null = null;
  private readback32fTarget: {
    fbo: WebGLFramebuffer;
    tex: WebGLTexture;
    width: number;
    height: number;
  } | null = null;
  private readback8Target: {
    fbo: WebGLFramebuffer;
    tex: WebGLTexture;
    width: number;
    height: number;
  } | null = null;

  private disposed = false;

  constructor(canvas: HTMLCanvasElement, options: EngineOptions = {}) {
    this.canvas = canvas;

    const gl =
      options.gl ??
      canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: options.preserveDrawingBuffer ?? true,
        powerPreference: 'high-performance',
      });

    if (!gl) {
      throw new Error('WebGLFilmEngine: WebGL2 context is unavailable.');
    }
    this.gl = gl;

    // Detect floating-point framebuffer and linear filtering extensions
    const extColorBufferFloat = gl.getExtension('EXT_color_buffer_float');
    const extColorBufferHalfFloat = gl.getExtension('EXT_color_buffer_half_float');
    const extHalfFloatLinear = gl.getExtension('OES_texture_half_float_linear');
    const extFloatLinear = gl.getExtension('OES_texture_float_linear');

    const floatFbo = Boolean(extColorBufferFloat);
    const halfFloatFbo = Boolean(extColorBufferFloat || extColorBufferHalfFloat);
    // In WebGL2 core, RGBA16F textures are inherently linearly filterable.
    const halfFloatLinear = true || Boolean(extHalfFloatLinear);
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

    let renderer = 'unknown';
    let vendor = 'unknown';
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    if (debugInfo) {
      renderer = String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL));
      vendor = String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL));
    } else {
      renderer = String(gl.getParameter(gl.RENDERER));
      vendor = String(gl.getParameter(gl.VENDOR));
    }

    const shaderWarnings: string[] = [];

    this.capabilities = {
      webgl2: true,
      floatFbo,
      halfFloatFbo,
      halfFloatLinear,
      floatLinear: Boolean(extFloatLinear),
      maxTextureSize,
      renderer,
      vendor,
      shaderWarnings,
    };

    // Global pixel-unpack configuration (top-down row 0 convention matching shaders)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);

    // Empty VAO for gl_VertexID fullscreen triangle
    const vao = gl.createVertexArray();
    if (!vao) {
      throw new Error('WebGLFilmEngine: failed to create vertex array object.');
    }
    this.vao = vao;

    // Compile & validate all 8 fragment passes against the shared vertex shader
    const vertShader = this.compileShader(
      gl.VERTEX_SHADER,
      SHADERS.fullscreenVert,
      'fullscreen.vert',
      shaderWarnings,
    );

    try {
      this.programs = {
        pass0: this.createPassProgram('pass0', vertShader, SHADERS.pass0LinearizeFrag, shaderWarnings),
        pass1a: this.createPassProgram('pass1a', vertShader, SHADERS.pass1aHalationExtractFrag, shaderWarnings),
        pass1b: this.createPassProgram('pass1b', vertShader, SHADERS.pass1bKawaseDownFrag, shaderWarnings),
        pass1c: this.createPassProgram('pass1c', vertShader, SHADERS.pass1cKawaseUpFrag, shaderWarnings),
        pass1d: this.createPassProgram('pass1d', vertShader, SHADERS.pass1dHalationMergeFrag, shaderWarnings),
        pass2: this.createPassProgram('pass2', vertShader, SHADERS.pass2EmulsionFrag, shaderWarnings),
        pass3: this.createPassProgram('pass3', vertShader, SHADERS.pass3GrainFrag, shaderWarnings),
        pass4: this.createPassProgram('pass4', vertShader, SHADERS.pass4OutputFrag, shaderWarnings),
      };
    } finally {
      // Vertex shader is attached to programs and can be safely deleted after linking
      gl.deleteShader(vertShader);
    }

    this.pool = new FramebufferPool(gl, {
      useHalfFloat: halfFloatFbo,
      linearFilter: halfFloatLinear,
    });

    this.borderRenderer = new FilmBorderRenderer(gl, maxTextureSize);

    this.histogram = new HistogramAnalyzer({
      minIntervalMs: options.histogramIntervalMs ?? 50,
    });
  }

  getCapabilities(): EngineCapabilities {
    return {
      ...this.capabilities,
      shaderWarnings: [...this.capabilities.shaderWarnings],
    };
  }

  getSourceInfo(): { width: number; height: number; bitDepth: BitDepth; sampleMax: SampleMax } | null {
    if (!this.sourceTex) {
      return null;
    }
    return {
      width: this.sourceTex.width,
      height: this.sourceTex.height,
      bitDepth: this.sourceTex.bitDepth,
      sampleMax: this.sourceTex.sampleMax,
    };
  }

  getLastHistogram(): HistogramData | null {
    return this.histogram.getLastResult();
  }

  /**
   * Returns approximate GPU framebuffer pool memory footprint in bytes.
   */
  getPoolMemoryBytes(): number {
    return this.pool.getAllocatedBytes();
  }

  /**
   * Uploads the preview proxy image into a reusable GPU texture.
   * 16-bit Uint16Array / Float32Array buffers are normalized by sampleMax into RGBA16F
   * without ever crushing precision to 8-bit.
   */
  setSourceImage(image: ImageBufferInput): void {
    this.assertNotDisposed();
    this.sourceTex = this.uploadImageTexture(this.sourceTex, image);
  }

  /**
   * Executes the full physical pipeline (Pass 0..4) against the uploaded preview source
   * and presents directly to this engine's canvas (60fps interactive viewport).
   */
  renderPreviewToCanvas(
    params: ResolvedRenderParams,
    options: PreviewRenderOptions = {},
  ): HistogramData | null {
    this.assertNotDisposed();
    if (!this.sourceTex) {
      return null;
    }

    const src = this.sourceTex;
    const matchSource = options.matchSourceSize ?? true;
    if (matchSource && (this.canvas.width !== src.width || this.canvas.height !== src.height)) {
      this.canvas.width = src.width;
      this.canvas.height = src.height;
    }

    const compareMode = options.compareMode ?? 0;
    const splitPosition = clamp01(options.splitPosition ?? 0.5);

    this.pool.ensurePipeline(src.width, src.height);
    this.executeCorePasses(
      src.texture,
      src.width,
      src.height,
      0,
      0,
      src.width,
      src.height,
      params,
    );

    const pass3Target = this.pool.getTarget('pass3');
    this.executePass4(
      pass3Target.texture,
      src.texture,
      src.width,
      src.height,
      0,
      0,
      src.width,
      src.height,
      params,
      src.sampleMax,
      1, // uFlipY = 1 for direct screen presentation
      compareMode,
      splitPosition,
      null,
      this.canvas.width,
      this.canvas.height,
    );

    if (options.skipHistogram) {
      return this.histogram.getLastResult();
    }
    return this.histogram.analyzeFramebuffer(
      this.gl,
      null,
      this.canvas.width,
      this.canvas.height,
      options.forceHistogram ?? false,
    );
  }

  /**
   * Renders a single padded tile through Pass 0..4 in full-image global coordinates
   * and reads back ONLY innerRect pixels in the requested bit depth and quantization peak.
   *
   * 16-bit precision is strictly preserved via floating-point readback (RGBA32F/RGBA16F)
   * followed by exact rounding to [0..targetSampleMax] (32768 for PS, 65535 for PNG).
   */
  renderTileToBuffer(
    tileImage: ImageBufferInput,
    tileSpec: TileSpec,
    params: ResolvedRenderParams,
    targetBitDepth: BitDepth = tileImage.bitDepth,
    targetSampleMax?: SampleMax,
  ): Uint8Array | Uint16Array {
    this.assertNotDisposed();

    const sampleMax: SampleMax =
      targetSampleMax ??
      (targetBitDepth === 16 ? (tileImage.sampleMax === 32768 ? 32768 : 65535) : 255);

    const tileW = tileImage.width;
    const tileH = tileImage.height;

    if (tileW !== tileSpec.paddedRect.width || tileH !== tileSpec.paddedRect.height) {
      throw new Error(
        `WebGLFilmEngine: tileImage size (${tileW}x${tileH}) does not match tileSpec.paddedRect (${tileSpec.paddedRect.width}x${tileSpec.paddedRect.height}).`,
      );
    }

    this.tileInputTex = this.uploadImageTexture(this.tileInputTex, tileImage);

    this.pool.ensurePipeline(tileW, tileH);
    this.executeCorePasses(
      this.tileInputTex.texture,
      tileW,
      tileH,
      tileSpec.paddedRect.left,
      tileSpec.paddedRect.top,
      tileSpec.fullWidth,
      tileSpec.fullHeight,
      params,
    );

    const pass3Target = this.pool.getTarget('pass3');
    const cropX = tileSpec.cropOffset.x;
    const cropY = tileSpec.cropOffset.y;
    const innerW = tileSpec.innerRect.width;
    const innerH = tileSpec.innerRect.height;

    if (targetBitDepth === 16) {
      return this.readbackPass4Float16Bit(
        pass3Target.texture,
        this.tileInputTex.texture,
        tileW,
        tileH,
        tileSpec.paddedRect.left,
        tileSpec.paddedRect.top,
        tileSpec.fullWidth,
        tileSpec.fullHeight,
        params,
        sampleMax,
        cropX,
        cropY,
        innerW,
        innerH,
      );
    }

    const pass4Target8 = this.ensureReadback8Target(tileW, tileH);
    this.executePass4(
      pass3Target.texture,
      this.tileInputTex.texture,
      tileW,
      tileH,
      tileSpec.paddedRect.left,
      tileSpec.paddedRect.top,
      tileSpec.fullWidth,
      tileSpec.fullHeight,
      params,
      sampleMax,
      0, // uFlipY = 0 for top-down offscreen readback
      0,
      0.5,
      pass4Target8,
    );

    return this.readbackUint8(pass4Target8, cropX, cropY, innerW, innerH);
  }

  /**
   * Convenience wrapper to render an entire image in a single GPU pass (no tiling)
   * returning exact RGBA Uint8Array or Uint16Array output.
   */
  renderFullFrameToBuffer(
    source: ImageBufferInput,
    params: ResolvedRenderParams,
    targetBitDepth: BitDepth = source.bitDepth,
    targetSampleMax?: SampleMax,
  ): Uint8Array | Uint16Array {
    const fullRect = {
      left: 0,
      top: 0,
      right: source.width,
      bottom: source.height,
      width: source.width,
      height: source.height,
    };
    const spec: TileSpec = {
      index: 0,
      col: 0,
      row: 0,
      cols: 1,
      rows: 1,
      fullWidth: source.width,
      fullHeight: source.height,
      innerRect: fullRect,
      paddedRect: fullRect,
      cropOffset: { x: 0, y: 0 },
      paddingPx: 0,
      alignmentPx: 32,
    };
    return this.renderTileToBuffer(source, spec, params, targetBitDepth, targetSampleMax);
  }

  /**
   * Releases all GPU textures, framebuffers, shader programs, and VAOs.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    const gl = this.gl;

    if (this.sourceTex) {
      gl.deleteTexture(this.sourceTex.texture);
      this.sourceTex = null;
    }
    if (this.tileInputTex) {
      gl.deleteTexture(this.tileInputTex.texture);
      this.tileInputTex = null;
    }
    if (this.readback32fTarget) {
      gl.deleteFramebuffer(this.readback32fTarget.fbo);
      gl.deleteTexture(this.readback32fTarget.tex);
      this.readback32fTarget = null;
    }
    if (this.readback8Target) {
      gl.deleteFramebuffer(this.readback8Target.fbo);
      gl.deleteTexture(this.readback8Target.tex);
      this.readback8Target = null;
    }

    for (const key of Object.keys(this.programs) as PassName[]) {
      gl.deleteProgram(this.programs[key].program);
    }

    gl.deleteVertexArray(this.vao);
    this.borderRenderer.dispose();
    this.pool.dispose();
    this.histogram.dispose();

    this.float32UploadScratch = null;
    this.float32ReadbackScratch = null;
    this.uint16HalfReadScratch = null;
    this.uint8ReadbackScratch = null;
    this.disposed = true;
  }

  // ---------------------------------------------------------------------------
  // Internal pipeline execution
  // ---------------------------------------------------------------------------

  private executeCorePasses(
    inputTex: WebGLTexture,
    tileW: number,
    tileH: number,
    originX: number,
    originY: number,
    fullW: number,
    fullH: number,
    params: ResolvedRenderParams,
  ): void {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);

    // -------------------------------------------------------------------------
    // Pass 0: Linearization + gamut transform + MTF + EV + cos^4 vignette
    // -------------------------------------------------------------------------
    const srcCs = getColorSpaceInfo(params.inputColorSpace);
    const pass0 = this.pool.getTarget('pass0');
    this.pool.bind(pass0);
    {
      const p = this.programs.pass0;
      gl.useProgram(p.program);
      this.bindTextureUnit(0, inputTex, p.uniforms.uInputTex);
      gl.uniform1i(p.uniforms.uInputColorSpace, srcCs.numericId);
      gl.uniformMatrix3fv(
        p.uniforms.uSrcToRec709,
        false,
        mat3ToColumnMajorFloat32(srcCs.toRec709),
      );
      gl.uniform2f(p.uniforms.uTileSizePx, tileW, tileH);
      gl.uniform2f(p.uniforms.uTileOriginPx, originX, originY);
      gl.uniform2f(p.uniforms.uFullResolution, fullW, fullH);
      gl.uniform1f(p.uniforms.uMtfSoftness, params.mtfSoftness);
      gl.uniform1f(p.uniforms.uEv, params.exposureEv);
      gl.uniform1f(p.uniforms.uVignetteStrength, params.vignetteStrength);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // -------------------------------------------------------------------------
    // Pass 1: Dual-scale Halation & Optical Bloom (BEFORE H&D density curve)
    // -------------------------------------------------------------------------
    const needHalation = params.halation.enabled && params.halation.intensity > 1e-5;
    const needBloom = params.bloom.intensity > 1e-5;
    let pass1dInputTex = pass0.texture;

    if (needHalation || needBloom) {
      // Pass 1a: Smooth-knee nonlinear highlight extraction
      const pass1a = this.pool.getTarget('pass1a');
      this.pool.bind(pass1a);
      {
        const p = this.programs.pass1a;
        gl.useProgram(p.program);
        this.bindTextureUnit(0, pass0.texture, p.uniforms.uBaseTex);
        gl.uniform1f(p.uniforms.uThreshold, params.halation.threshold);
        gl.uniform1f(p.uniforms.uKnee, params.halation.knee);
        gl.uniform1f(p.uniforms.uPower, params.halation.power);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      const shortEdge = Math.min(fullW, fullH);
      const maxRadiusNorm = Math.max(
        needHalation ? params.halation.radiusNorm : 0,
        needBloom ? params.bloom.radiusNorm : 0,
      );
      const spread = clamp((maxRadiusNorm * shortEdge) / 18.0, 0.5, 3.0);

      // Pass 1b: 5-level integer-aligned Dual Kawase downsample pyramid
      const downTargets: RenderTarget[] = [];
      let prevTex = pass1a.texture;
      let prevW = pass1a.width;
      let prevH = pass1a.height;
      {
        const p = this.programs.pass1b;
        gl.useProgram(p.program);
        gl.uniform1f(p.uniforms.uSpread, spread);
        for (let k = 1; k <= KAWASE_LEVELS; k++) {
          const dst = this.pool.getTarget(`kawase_down_${k}`);
          this.pool.bind(dst);
          this.bindTextureUnit(0, prevTex, p.uniforms.uSrcTex);
          gl.uniform2f(p.uniforms.uSrcResolution, prevW, prevH);
          gl.drawArrays(gl.TRIANGLES, 0, 3);

          downTargets.push(dst);
          prevTex = dst.texture;
          prevW = dst.width;
          prevH = dst.height;
        }
      }

      // Pass 1c: Dual-scale tent upsample:
      //   - Core halation: levels 1-2 -> full resolution (`halo_core_0`)
      //   - Wide halation / optical bloom: levels 3-5 -> full resolution (`kawase_up_0`)
      const pUp = this.programs.pass1c;
      gl.useProgram(pUp.program);
      gl.uniform1f(pUp.uniforms.uSpread, spread);

      // Core path: down[1] (level 2) -> core_1 (level 1) -> core_0 (level 0)
      const down2 = downTargets[1];
      const core1 = this.pool.ensureTarget('kawase_core_1', downTargets[0].width, downTargets[0].height, true);
      const core0 = this.pool.ensureTarget('kawase_core_0', tileW, tileH, true);

      this.pool.bind(core1);
      this.bindTextureUnit(0, down2.texture, pUp.uniforms.uSrcTex);
      gl.uniform2f(pUp.uniforms.uSrcResolution, down2.width, down2.height);
      gl.uniform2f(pUp.uniforms.uDstResolution, core1.width, core1.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      this.pool.bind(core0);
      this.bindTextureUnit(0, core1.texture, pUp.uniforms.uSrcTex);
      gl.uniform2f(pUp.uniforms.uSrcResolution, core1.width, core1.height);
      gl.uniform2f(pUp.uniforms.uDstResolution, core0.width, core0.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Wide path: down[4] (level 5) -> up_4 -> up_3 -> up_2 -> up_1 -> up_0 (level 0)
      let upSrc: RenderTarget = downTargets[KAWASE_LEVELS - 1];
      for (let k = KAWASE_LEVELS - 1; k >= 0; k--) {
        const upDst = this.pool.getTarget(`kawase_up_${k}`);
        this.pool.bind(upDst);
        this.bindTextureUnit(0, upSrc.texture, pUp.uniforms.uSrcTex);
        gl.uniform2f(pUp.uniforms.uSrcResolution, upSrc.width, upSrc.height);
        gl.uniform2f(pUp.uniforms.uDstResolution, upDst.width, upDst.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        upSrc = upDst;
      }
      const wide0 = upSrc; // kawase_up_0

      // Pass 1d: Merge base + dual-scale halation + optical bloom
      const pass1d = this.pool.getTarget('pass1d');
      this.pool.bind(pass1d);
      {
        const p = this.programs.pass1d;
        gl.useProgram(p.program);
        this.bindTextureUnit(0, pass0.texture, p.uniforms.uBaseTex);
        this.bindTextureUnit(1, core0.texture, p.uniforms.uHaloCoreTex);
        this.bindTextureUnit(2, wide0.texture, p.uniforms.uHaloWideTex);
        this.bindTextureUnit(3, wide0.texture, p.uniforms.uBloomTex);
        gl.uniform3f(
          p.uniforms.uHalationColor,
          params.halation.colorWeight[0],
          params.halation.colorWeight[1],
          params.halation.colorWeight[2],
        );
        gl.uniform1f(
          p.uniforms.uHalationIntensity,
          needHalation ? params.halation.intensity : 0.0,
        );
        gl.uniform1f(
          p.uniforms.uBloomIntensity,
          needBloom ? params.bloom.intensity : 0.0,
        );
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      pass1dInputTex = pass1d.texture;
    }

    // -------------------------------------------------------------------------
    // Pass 2: Photochemical Emulsion (WB + DIR 3x3 + H&D + Path-to-White + Print)
    // -------------------------------------------------------------------------
    const pass2 = this.pool.getTarget('pass2');
    this.pool.bind(pass2);
    {
      const p = this.programs.pass2;
      const hd = params.hdCurve;
      gl.useProgram(p.program);
      this.bindTextureUnit(0, pass1dInputTex, p.uniforms.uInputTex);
      gl.uniform3f(
        p.uniforms.uWbGain,
        params.whiteBalanceGain[0],
        params.whiteBalanceGain[1],
        params.whiteBalanceGain[2],
      );
      gl.uniform1f(p.uniforms.uTemperature, params.temperature);
      gl.uniformMatrix3fv(
        p.uniforms.uEmulsionMatrix,
        false,
        mat3ToColumnMajorFloat32(params.emulsionMatrix),
      );
      gl.uniform1f(p.uniforms.uIsMonochrome, params.isMonochrome ? 1.0 : 0.0);
      gl.uniform3f(
        p.uniforms.uBwSpectralWeights,
        params.bwSpectralWeights[0],
        params.bwSpectralWeights[1],
        params.bwSpectralWeights[2],
      );
      gl.uniform1f(p.uniforms.uPushPull, params.pushPull);
      gl.uniform1f(p.uniforms.uContrast, params.contrast);
      gl.uniform1f(p.uniforms.uSaturation, params.saturation);
      gl.uniform3f(p.uniforms.uDMin, hd.dMin[0], hd.dMin[1], hd.dMin[2]);
      gl.uniform3f(p.uniforms.uDMax, hd.dMax[0], hd.dMax[1], hd.dMax[2]);
      gl.uniform3f(p.uniforms.uGamma, hd.gamma[0], hd.gamma[1], hd.gamma[2]);
      gl.uniform3f(
        p.uniforms.uExposureBias,
        hd.exposureBias[0],
        hd.exposureBias[1],
        hd.exposureBias[2],
      );
      gl.uniform1f(p.uniforms.uToeSoftness, hd.toeSoftness);
      gl.uniform1f(p.uniforms.uShoulderHardness, hd.shoulderHardness);
      gl.uniform1f(p.uniforms.uPathToWhite, hd.pathToWhite);
      gl.uniform1f(p.uniforms.uPrintGamma, hd.printGamma);
      gl.uniform3f(
        p.uniforms.uPaperWhiteTint,
        hd.paperWhiteTint[0],
        hd.paperWhiteTint[1],
        hd.paperWhiteTint[2],
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // -------------------------------------------------------------------------
    // Pass 3: Density-coupled organic multi-scale dye-cloud grain
    // -------------------------------------------------------------------------
    const pass3 = this.pool.getTarget('pass3');
    this.pool.bind(pass3);
    {
      const p = this.programs.pass3;
      const g = params.grain;
      gl.useProgram(p.program);
      this.bindTextureUnit(0, pass2.texture, p.uniforms.uInputTex);
      gl.uniform2f(p.uniforms.uTileOriginPx, originX, originY);
      gl.uniform2f(p.uniforms.uFullResolution, fullW, fullH);
      gl.uniform1f(p.uniforms.uFormatShortEdgeMm, g.formatShortEdgeMm);
      gl.uniform1f(p.uniforms.uGrainIntensity, g.intensity);
      gl.uniform1f(p.uniforms.uGrainSizeMicrons, g.grainSizeMicrons);
      gl.uniform1f(p.uniforms.uClumpiness, g.clumpiness);
      gl.uniform1f(p.uniforms.uChromaNoise, params.isMonochrome ? 0.0 : g.chromaNoise);
      gl.uniform1f(p.uniforms.uIsMonochrome, params.isMonochrome ? 1.0 : 0.0);
      gl.uniform1i(p.uniforms.uGrainSeed, Math.trunc(g.seed));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  private executePass4(
    filmTex: WebGLTexture,
    origTex: WebGLTexture,
    tileW: number,
    tileH: number,
    originX: number,
    originY: number,
    fullW: number,
    fullH: number,
    params: ResolvedRenderParams,
    quantMax: SampleMax,
    flipY: 0 | 1,
    compareMode: CompareMode,
    splitPosition: number,
    target: RenderTarget | null,
    viewportW?: number,
    viewportH?: number,
  ): void {
    const gl = this.gl;
    const dstCs = getColorSpaceInfo(params.outputColorSpace);
    const borderEnabled = Boolean(params.filmBorderEnabled);
    const border = params.border;

    const borderTex = borderEnabled
      ? this.borderRenderer.getTextures(border, fullW, fullH)
      : null;
    const fallbackTex = borderTex ? null : this.borderRenderer.getEmptyTexture();

    gl.bindVertexArray(this.vao);
    this.pool.bind(target, viewportW, viewportH);

    const p = this.programs.pass4;
    gl.useProgram(p.program);
    this.bindTextureUnit(0, filmTex, p.uniforms.uInputTex);
    this.bindTextureUnit(1, origTex, p.uniforms.uOriginalTex);
    this.bindTextureUnit(2, borderTex ? borderTex.topTex : fallbackTex!, p.uniforms.uBorderTopTex);
    this.bindTextureUnit(3, borderTex ? borderTex.bottomTex : fallbackTex!, p.uniforms.uBorderBottomTex);
    gl.uniformMatrix3fv(
      p.uniforms.uRec709ToDst,
      false,
      mat3ToColumnMajorFloat32(dstCs.fromRec709),
    );
    gl.uniform1i(p.uniforms.uOutputColorSpace, dstCs.numericId);
    gl.uniform2f(p.uniforms.uTileSizePx, tileW, tileH);
    gl.uniform2f(p.uniforms.uTileOriginPx, originX, originY);
    gl.uniform2f(p.uniforms.uFullResolution, fullW, fullH);
    gl.uniform1f(p.uniforms.uQuantMax, quantMax);
    gl.uniform1i(p.uniforms.uFlipY, flipY);
    gl.uniform1i(p.uniforms.uCompareMode, compareMode);
    gl.uniform1f(p.uniforms.uSplitPosition, splitPosition);
    gl.uniform1f(p.uniforms.uBorderEnabled, borderEnabled ? 1.0 : 0.0);
    gl.uniform4f(
      p.uniforms.uBorderMetrics,
      border.railHeightRatio,
      border.sideWidthRatio,
      border.edgeRoughness,
      border.cornerRadius,
    );
    gl.uniform1f(p.uniforms.uBorderNotchStyle, notchStyleToFloat(border.notchStyle));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---------------------------------------------------------------------------
  // High-precision texture upload & 8/16-bit readback
  // ---------------------------------------------------------------------------

  private uploadImageTexture(
    existing: UploadedTexture | null,
    image: ImageBufferInput,
  ): UploadedTexture {
    const gl = this.gl;
    const { width, height, bitDepth, sampleMax, data } = image;
    const expectedLen = width * height * 4;
    if (data.length < expectedLen) {
      throw new Error(
        `WebGLFilmEngine: pixel buffer length ${data.length} is smaller than expected ${expectedLen} (${width}x${height}x4).`,
      );
    }

    const needCreate = !existing || existing.width !== width || existing.height !== height;
    const texture = existing ? existing.texture : gl.createTexture();
    if (!texture) {
      throw new Error('WebGLFilmEngine: failed to create input image texture.');
    }

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    if (data instanceof Uint8Array && sampleMax === 255) {
      if (needCreate || existing?.bitDepth !== 8 || existing?.sampleMax !== 255) {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA8,
          width,
          height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          data,
        );
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
      }
    } else {
      // Preserve full 16-bit / float precision via RGBA16F texture upload
      let uploadFloat: Float32Array;
      if (data instanceof Float32Array) {
        uploadFloat = data.length === expectedLen ? data : data.subarray(0, expectedLen);
      } else {
        if (!this.float32UploadScratch || this.float32UploadScratch.length < expectedLen) {
          this.float32UploadScratch = new Float32Array(expectedLen);
        }
        uploadFloat = this.float32UploadScratch.subarray(0, expectedLen);
        const invMax = 1.0 / Math.max(1, sampleMax);
        for (let i = 0; i < expectedLen; i++) {
          const v = data[i] * invMax;
          uploadFloat[i] = v < 0 ? 0 : v > 1 ? 1 : v;
        }
      }

      if (needCreate || existing?.bitDepth === 8) {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA16F,
          width,
          height,
          0,
          gl.RGBA,
          gl.FLOAT,
          uploadFloat,
        );
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, uploadFloat);
      }
    }

    gl.bindTexture(gl.TEXTURE_2D, null);

    return {
      texture,
      width,
      height,
      bitDepth,
      sampleMax,
    };
  }

  private ensureReadback32fTarget(width: number, height: number): RenderTarget {
    const gl = this.gl;
    if (
      this.readback32fTarget &&
      this.readback32fTarget.width === width &&
      this.readback32fTarget.height === height
    ) {
      return {
        name: 'readback32f',
        fbo: this.readback32fTarget.fbo,
        texture: this.readback32fTarget.tex,
        width,
        height,
        internalFormat: gl.RGBA32F,
        format: gl.RGBA,
        type: gl.FLOAT,
        filter: gl.NEAREST,
      };
    }

    if (this.readback32fTarget) {
      gl.deleteFramebuffer(this.readback32fTarget.fbo);
      gl.deleteTexture(this.readback32fTarget.tex);
      this.readback32fTarget = null;
    }
    if (this.readback8Target) {
      gl.deleteFramebuffer(this.readback8Target.fbo);
      gl.deleteTexture(this.readback8Target.tex);
      this.readback8Target = null;
    }

    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) {
      if (tex) gl.deleteTexture(tex);
      if (fbo) gl.deleteFramebuffer(fbo);
      throw new Error('WebGLFilmEngine: failed to create RGBA32F readback target.');
    }

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      throw new Error(`WebGLFilmEngine: RGBA32F readback FBO incomplete: 0x${status.toString(16)}`);
    }

    this.readback32fTarget = { fbo, tex, width, height };
    return {
      name: 'readback32f',
      fbo,
      texture: tex,
      width,
      height,
      internalFormat: gl.RGBA32F,
      format: gl.RGBA,
      type: gl.FLOAT,
      filter: gl.NEAREST,
    };
  }

  private ensureReadback8Target(width: number, height: number): RenderTarget {
    const gl = this.gl;
    if (
      this.readback8Target &&
      this.readback8Target.width === width &&
      this.readback8Target.height === height
    ) {
      return {
        name: 'readback8',
        fbo: this.readback8Target.fbo,
        texture: this.readback8Target.tex,
        width,
        height,
        internalFormat: gl.RGBA8,
        format: gl.RGBA,
        type: gl.UNSIGNED_BYTE,
        filter: gl.NEAREST,
      };
    }

    if (this.readback8Target) {
      gl.deleteFramebuffer(this.readback8Target.fbo);
      gl.deleteTexture(this.readback8Target.tex);
      this.readback8Target = null;
    }

    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) {
      if (tex) gl.deleteTexture(tex);
      if (fbo) gl.deleteFramebuffer(fbo);
      throw new Error('WebGLFilmEngine: failed to create RGBA8 readback target.');
    }

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      throw new Error(`WebGLFilmEngine: RGBA8 readback FBO incomplete: 0x${status.toString(16)}`);
    }

    this.readback8Target = { fbo, tex, width, height };
    return {
      name: 'readback8',
      fbo,
      texture: tex,
      width,
      height,
      internalFormat: gl.RGBA8,
      format: gl.RGBA,
      type: gl.UNSIGNED_BYTE,
      filter: gl.NEAREST,
    };
  }

  private readbackPass4Float16Bit(
    filmTex: WebGLTexture,
    origTex: WebGLTexture,
    tileW: number,
    tileH: number,
    originX: number,
    originY: number,
    fullW: number,
    fullH: number,
    params: ResolvedRenderParams,
    sampleMax: SampleMax,
    cropX: number,
    cropY: number,
    innerW: number,
    innerH: number,
  ): Uint16Array {
    const gl = this.gl;
    const len = innerW * innerH * 4;
    const out = new Uint16Array(len);

    // Prefer RGBA32F target with gl.FLOAT readback when EXT_color_buffer_float is available
    // (guaranteed readable as gl.RGBA / gl.FLOAT across all WebGL2 drivers with zero quantization loss).
    if (this.capabilities.floatFbo) {
      const target = this.ensureReadback32fTarget(tileW, tileH);
      this.executePass4(
        filmTex,
        origTex,
        tileW,
        tileH,
        originX,
        originY,
        fullW,
        fullH,
        params,
        sampleMax,
        0,
        0,
        0.5,
        target,
      );

      if (!this.float32ReadbackScratch || this.float32ReadbackScratch.length < len) {
        this.float32ReadbackScratch = new Float32Array(len);
      }
      const fBuf = this.float32ReadbackScratch.subarray(0, len);

      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.readPixels(cropX, cropY, innerW, innerH, gl.RGBA, gl.FLOAT, fBuf);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      for (let i = 0; i < len; i++) {
        const v = fBuf[i];
        const c = v <= 0 ? 0 : v >= 1 ? 1 : v;
        out[i] = Math.round(c * sampleMax);
      }
      return out;
    }

    // Fallback 1: Read RGBA16F via gl.HALF_FLOAT and decode IEEE-754 half-float in JS
    const pass4Target = this.pool.getTarget('pass4');
    this.executePass4(
      filmTex,
      origTex,
      tileW,
      tileH,
      originX,
      originY,
      fullW,
      fullH,
      params,
      sampleMax,
      0,
      0,
      0.5,
      pass4Target,
    );

    if (this.capabilities.halfFloatFbo) {
      // Clear any stale GL error before probing HALF_FLOAT readback support
      while (gl.getError() !== gl.NO_ERROR) {
        // drain
      }
      if (!this.uint16HalfReadScratch || this.uint16HalfReadScratch.length < len) {
        this.uint16HalfReadScratch = new Uint16Array(len);
      }
      const hBuf = this.uint16HalfReadScratch.subarray(0, len);
      gl.bindFramebuffer(gl.FRAMEBUFFER, pass4Target.fbo);
      gl.readPixels(cropX, cropY, innerW, innerH, gl.RGBA, gl.HALF_FLOAT, hBuf);
      const err = gl.getError();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      if (err === gl.NO_ERROR) {
        for (let i = 0; i < len; i++) {
          const v = halfToFloat(hBuf[i]);
          const c = v <= 0 ? 0 : v >= 1 ? 1 : v;
          out[i] = Math.round(c * sampleMax);
        }
        return out;
      }
    }

    // Fallback 2 (last resort when neither float nor half-float readback exists):
    // render Pass 4 into RGBA8 target and quantize up to targetSampleMax.
    const target8 = this.ensureReadback8Target(tileW, tileH);
    this.executePass4(
      filmTex,
      origTex,
      tileW,
      tileH,
      originX,
      originY,
      fullW,
      fullH,
      params,
      sampleMax,
      0,
      0,
      0.5,
      target8,
    );
    const bytes = this.readbackUint8(target8, cropX, cropY, innerW, innerH);
    const scale = sampleMax / 255;
    for (let i = 0; i < len; i++) {
      out[i] = Math.round(bytes[i] * scale);
    }
    return out;
  }

  private readbackUint8(
    target: RenderTarget,
    cropX: number,
    cropY: number,
    innerW: number,
    innerH: number,
  ): Uint8Array {
    const gl = this.gl;
    const len = innerW * innerH * 4;
    if (!this.uint8ReadbackScratch || this.uint8ReadbackScratch.length < len) {
      this.uint8ReadbackScratch = new Uint8Array(len);
    }
    const dstView = this.uint8ReadbackScratch.subarray(0, len);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.readPixels(cropX, cropY, innerW, innerH, gl.RGBA, gl.UNSIGNED_BYTE, dstView);
    const err = gl.getError();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (err !== gl.NO_ERROR) {
      throw new Error(`WebGLFilmEngine: readbackUint8 failed with WebGL error 0x${err.toString(16)}.`);
    }

    // Return an owned copy so callers holding multiple tile results don't overwrite each other
    return dstView.slice();
  }

  // ---------------------------------------------------------------------------
  // Shader compilation & validation
  // ---------------------------------------------------------------------------

  private compileShader(
    type: number,
    source: string,
    label: string,
    warnings: string[],
  ): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) {
      throw new Error(`WebGLFilmEngine: failed to create shader "${label}".`);
    }

    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    const log = (gl.getShaderInfoLog(shader) ?? '').trim();
    const ok = gl.getShaderParameter(shader, gl.COMPILE_STATUS) as boolean;

    if (!ok) {
      gl.deleteShader(shader);
      throw new Error(`WebGLFilmEngine: shader "${label}" compile error:\n${log}`);
    }

    if (log.length > 0) {
      warnings.push(`[${label}] ${log}`);
    }

    return shader;
  }

  private createPassProgram<K extends PassName>(
    name: K,
    vertShader: WebGLShader,
    fragSource: string,
    warnings: string[],
  ): CompiledProgram {
    const gl = this.gl;
    const fragShader = this.compileShader(
      gl.FRAGMENT_SHADER,
      fragSource,
      `${name}.frag`,
      warnings,
    );

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(fragShader);
      throw new Error(`WebGLFilmEngine: failed to create program "${name}".`);
    }

    gl.attachShader(program, vertShader);
    gl.attachShader(program, fragShader);
    gl.linkProgram(program);
    gl.deleteShader(fragShader);

    const log = (gl.getProgramInfoLog(program) ?? '').trim();
    const ok = gl.getProgramParameter(program, gl.LINK_STATUS) as boolean;

    if (!ok) {
      gl.deleteProgram(program);
      throw new Error(`WebGLFilmEngine: program "${name}" link error:\n${log}`);
    }

    if (log.length > 0) {
      warnings.push(`[${name}.link] ${log}`);
    }

    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    for (const uName of PASS_UNIFORM_LIST[name]) {
      uniforms[uName] = gl.getUniformLocation(program, uName);
    }

    return { name, program, uniforms };
  }

  private bindTextureUnit(
    unit: number,
    texture: WebGLTexture,
    location: WebGLUniformLocation | null,
  ): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (location !== null) {
      gl.uniform1i(location, unit);
    }
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new Error('WebGLFilmEngine: instance has been disposed.');
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Exact IEEE-754 binary16 (half-float) to binary32 (float32) conversion.
 */
function halfToFloat(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;

  if (e === 0) {
    return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  }
  if (e === 31) {
    return f ? NaN : (s ? -1 : 1) * Infinity;
  }
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}
