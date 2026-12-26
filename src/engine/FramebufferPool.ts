/**
 * FramebufferPool.ts
 * Manages reusable native WebGL2 RGBA16F (half-float linear) framebuffers and textures
 * for Pass 0..4 and the 5-level Dual Kawase pyramid.
 *
 * All level dimensions strictly follow ceil(w / 2^k) x ceil(h / 2^k) to preserve
 * exact pixel alignment across 32px-aligned tiled rendering.
 */

export const KAWASE_LEVELS = 5;

export interface RenderTarget {
  readonly name: string;
  readonly fbo: WebGLFramebuffer;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
  readonly internalFormat: number;
  readonly format: number;
  readonly type: number;
  readonly filter: number;
}

export interface FramebufferFormatConfig {
  /** Whether RGBA16F render targets are supported (EXT_color_buffer_float / half_float) */
  readonly useHalfFloat: boolean;
  /** Whether linear texture filtering is supported for RGBA16F */
  readonly linearFilter: boolean;
}

export function computePyramidLevelSize(
  baseWidth: number,
  baseHeight: number,
  level: number
): { width: number; height: number } {
  const scale = 1 << level;
  return {
    width: Math.max(1, Math.ceil(baseWidth / scale)),
    height: Math.max(1, Math.ceil(baseHeight / scale)),
  };
}

export class FramebufferPool {
  private readonly gl: WebGL2RenderingContext;
  private readonly targets = new Map<string, RenderTarget>();
  private readonly config: FramebufferFormatConfig;

  private currentWidth = 0;
  private currentHeight = 0;
  private disposed = false;

  constructor(gl: WebGL2RenderingContext, config: FramebufferFormatConfig) {
    this.gl = gl;
    this.config = config;
  }

  get width(): number {
    return this.currentWidth;
  }

  get height(): number {
    return this.currentHeight;
  }

  get isHalfFloat(): boolean {
    return this.config.useHalfFloat;
  }

  /**
   * Ensures a named render target exists with the exact requested dimensions.
   * Reuses the existing target without reallocation if width/height match.
   */
  ensureTarget(
    name: string,
    width: number,
    height: number,
    forceLinear?: boolean
  ): RenderTarget {
    this.assertNotDisposed();

    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));

    const existing = this.targets.get(name);
    if (existing && existing.width === safeW && existing.height === safeH) {
      return existing;
    }

    if (existing) {
      this.destroyTarget(existing);
      this.targets.delete(name);
    }

    const created = this.createTarget(name, safeW, safeH, forceLinear);
    this.targets.set(name, created);
    return created;
  }

  /**
   * Ensures all standard pipeline targets (Pass 0..4 and 5-level Dual Kawase pyramid)
   * are allocated for the given tile/frame dimensions.
   */
  ensurePipeline(width: number, height: number): void {
    this.assertNotDisposed();

    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));

    if (this.currentWidth === safeW && this.currentHeight === safeH) {
      return;
    }

    this.ensureTarget('pass0', safeW, safeH);
    this.ensureTarget('pass1a', safeW, safeH);
    this.ensureTarget('pass1d', safeW, safeH);
    this.ensureTarget('pass2', safeW, safeH);
    this.ensureTarget('pass3', safeW, safeH);
    this.ensureTarget('pass4', safeW, safeH);

    // 5-level Dual Kawase downsample pyramid: levels 1..5
    for (let k = 1; k <= KAWASE_LEVELS; k++) {
      const size = computePyramidLevelSize(safeW, safeH, k);
      this.ensureTarget(`kawase_down_${k}`, size.width, size.height, true);
    }

    // Dual Kawase upsample pyramid: levels 4..0 (reading down[k+1] + up[k+1] without feedback)
    for (let k = KAWASE_LEVELS - 1; k >= 0; k--) {
      const size = computePyramidLevelSize(safeW, safeH, k);
      this.ensureTarget(`kawase_up_${k}`, size.width, size.height, true);
    }

    this.currentWidth = safeW;
    this.currentHeight = safeH;
  }

  getTarget(name: string): RenderTarget {
    this.assertNotDisposed();
    const target = this.targets.get(name);
    if (!target) {
      throw new Error(`FramebufferPool: target "${name}" has not been allocated.`);
    }
    return target;
  }

  /**
   * Binds a target framebuffer and sets the viewport to its exact dimensions.
   * Pass null to bind the default canvas framebuffer.
   */
  bind(target: RenderTarget | null, viewportWidth?: number, viewportHeight?: number): void {
    const gl = this.gl;
    if (target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.width, target.height);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (viewportWidth !== undefined && viewportHeight !== undefined) {
        gl.viewport(0, 0, viewportWidth, viewportHeight);
      }
    }
  }

  /**
   * Approximate GPU memory footprint in bytes across all allocated targets.
   */
  getAllocatedBytes(): number {
    const bytesPerPixel = this.config.useHalfFloat ? 8 : 4; // RGBA16F = 8 B/px, RGBA8 = 4 B/px
    let total = 0;
    for (const t of this.targets.values()) {
      total += t.width * t.height * bytesPerPixel;
    }
    return total;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    for (const target of this.targets.values()) {
      this.destroyTarget(target);
    }
    this.targets.clear();
    this.currentWidth = 0;
    this.currentHeight = 0;
    this.disposed = true;
  }

  private createTarget(
    name: string,
    width: number,
    height: number,
    forceLinear?: boolean
  ): RenderTarget {
    const gl = this.gl;

    const internalFormat = this.config.useHalfFloat ? gl.RGBA16F : gl.RGBA8;
    const format = gl.RGBA;
    const type = this.config.useHalfFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const wantLinear = forceLinear ?? true;
    const canLinear = this.config.useHalfFloat ? this.config.linearFilter : true;
    const filter = wantLinear && canLinear ? gl.LINEAR : gl.NEAREST;

    const texture = gl.createTexture();
    if (!texture) {
      throw new Error(`FramebufferPool: failed to create texture for "${name}".`);
    }

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, null);

    const fbo = gl.createFramebuffer();
    if (!fbo) {
      gl.deleteTexture(texture);
      throw new Error(`FramebufferPool: failed to create framebuffer for "${name}".`);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0
    );

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(texture);
      throw new Error(
        `FramebufferPool: framebuffer "${name}" (${width}x${height}, fmt=${this.config.useHalfFloat ? 'RGBA16F' : 'RGBA8'}) incomplete: 0x${status.toString(16)}`
      );
    }

    return {
      name,
      fbo,
      texture,
      width,
      height,
      internalFormat,
      format,
      type,
      filter,
    };
  }

  private destroyTarget(target: RenderTarget): void {
    const gl = this.gl;
    gl.deleteFramebuffer(target.fbo);
    gl.deleteTexture(target.texture);
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new Error('FramebufferPool: instance has been disposed.');
    }
  }
}
