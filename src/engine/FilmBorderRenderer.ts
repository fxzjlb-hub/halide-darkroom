/**
 * FilmBorderRenderer.ts
 * Procedurally rasterizes authentic scanned-film orange rebate edge strips
 * (top & bottom transparent RGBA WebGL2 textures) from each stock's FilmBorderSpec.
 *
 * Uses offscreen HTMLCanvasElement strictly for typography/arrow glyphs (zero image
 * grading or filters). Vector triangles/symbols are drawn manually so Windows/macOS
 * font differences never substitute emoji glyphs.
 *
 * Textures are cached by (borderSpec signature + rail aspect dimensions) for zero
 * per-frame overhead at 60fps and released cleanly on dispose().
 */

import type { FilmBorderMidSymbol, FilmBorderNotchStyle, FilmBorderSpec } from '../shared/types';

export interface FilmBorderTextures {
  readonly topTex: WebGLTexture;
  readonly bottomTex: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

const MAX_CACHE_ENTRIES = 6;

const CONDENSED_FONT =
  '"Bahnschrift", "DIN Alternate", "Arial Narrow", "Franklin Gothic Medium", "Helvetica Neue", Arial, sans-serif';
const MONO_FONT =
  '"JetBrains Mono", "Cascadia Mono", "Consolas", "SFMono-Regular", Menlo, monospace';

export function notchStyleToFloat(style: FilmBorderNotchStyle): number {
  switch (style) {
    case 'single-v':
      return 1.0;
    case 'twin-v':
      return 2.0;
    case 'round':
      return 3.0;
    case 'none':
    default:
      return 0.0;
  }
}

function borderSignature(spec: FilmBorderSpec): string {
  return [
    'v2',
    spec.topLeftCode,
    spec.topStockLabel,
    spec.topRightCode,
    spec.emulsionCode,
    spec.bottomLeftMarker,
    spec.bottomMidSymbol,
    spec.bottomRightMarker,
    spec.textColor,
    spec.railHeightRatio.toFixed(4),
    spec.sideWidthRatio.toFixed(4),
    spec.notchStyle,
  ].join('|');
}

/**
 * Scales a hex color down to produce understated, authentic exposed film-base
 * amber/ochre luminance instead of bright neon LED lettering.
 */
function muteHex(hex: string, scale = 0.68): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) {
    return hex;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return hex;
  }
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${clampByte(r * scale)}, ${clampByte(g * scale)}, ${clampByte(b * scale)})`;
}

export class FilmBorderRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly maxTextureSize: number;
  private readonly cache = new Map<string, FilmBorderTextures>();
  private emptyTex: WebGLTexture | null = null;
  private disposed = false;

  constructor(gl: WebGL2RenderingContext, maxTextureSize = 4096) {
    this.gl = gl;
    this.maxTextureSize = Math.max(512, maxTextureSize);
  }

  /**
   * Returns a cached 1x1 transparent RGBA texture used when borders are disabled
   * so Pass 4 samplers remain safely bound with zero WebGL warnings.
   */
  getEmptyTexture(): WebGLTexture {
    this.assertNotDisposed();
    if (this.emptyTex) {
      return this.emptyTex;
    }

    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) {
      throw new Error('FilmBorderRenderer: failed to create fallback texture.');
    }

    const prevFlip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL) as boolean;
    const prevPremult = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) as boolean;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 0]),
    );
    gl.bindTexture(gl.TEXTURE_2D, null);

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, prevFlip);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, prevPremult);

    this.emptyTex = tex;
    return tex;
  }

  /**
   * Returns aspect-matched top & bottom rebate strip textures for the given stock border spec
   * and full-image dimensions. Reuses cached textures whenever the signature matches.
   */
  getTextures(
    spec: FilmBorderSpec,
    fullWidth: number,
    fullHeight: number,
  ): FilmBorderTextures {
    this.assertNotDisposed();

    const safeW = Math.max(1, fullWidth);
    const safeH = Math.max(1, fullHeight);
    const shortEdge = Math.min(safeW, safeH);
    const railRatio = Math.min(0.14, Math.max(0.015, spec.railHeightRatio));
    const railAspect = Math.max(6, Math.min(56, safeW / Math.max(1, railRatio * shortEdge)));

    // Bucket aspect slightly to keep cache hits high across small resizes while preventing glyph stretch
    const aspectBucket = Math.round(railAspect * 2) / 2;
    const stripH = 96;
    const maxW = Math.min(this.maxTextureSize, 3584);
    const stripW = Math.max(1024, Math.min(maxW, Math.round(stripH * aspectBucket)));

    const key = `${borderSignature(spec)}@${stripW}x${stripH}`;
    const existing = this.cache.get(key);
    if (existing) {
      // Refresh LRU insertion order
      this.cache.delete(key);
      this.cache.set(key, existing);
      return existing;
    }

    // Evict oldest entry when cache exceeds bound
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        const old = this.cache.get(oldestKey);
        if (old) {
          this.gl.deleteTexture(old.topTex);
          this.gl.deleteTexture(old.bottomTex);
        }
        this.cache.delete(oldestKey);
      }
    }

    const topCanvas = this.createStripCanvas(stripW, stripH);
    const botCanvas = this.createStripCanvas(stripW, stripH);

    this.drawTopRail(topCanvas, spec);
    this.drawBottomRail(botCanvas, spec);

    const textures: FilmBorderTextures = {
      topTex: this.uploadCanvasTexture(topCanvas),
      bottomTex: this.uploadCanvasTexture(botCanvas),
      width: stripW,
      height: stripH,
    };

    this.cache.set(key, textures);
    return textures;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    const gl = this.gl;
    for (const entry of this.cache.values()) {
      gl.deleteTexture(entry.topTex);
      gl.deleteTexture(entry.bottomTex);
    }
    this.cache.clear();
    if (this.emptyTex) {
      gl.deleteTexture(this.emptyTex);
      this.emptyTex = null;
    }
    this.disposed = true;
  }

  // ---------------------------------------------------------------------------
  // Strip Canvas Drawing (typography & vector markings only)
  // ---------------------------------------------------------------------------

  private createStripCanvas(width: number, height: number): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  private drawTopRail(canvas: HTMLCanvasElement, spec: FilmBorderSpec): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subdued film-base amber luminance (Pass 4 applies ~1.10x composite gain)
    const coreColor = muteHex(spec.textColor, 0.68);
    const glowColor = muteHex(spec.textColor, 0.56);
    // Hug the top outer edge of the film strip
    const cy = h * 0.38;
    const mainPx = Math.round(h * 0.40);
    const codePx = Math.round(h * 0.43);
    const subPx = Math.round(h * 0.28);
    const edgeMargin = w * 0.025;

    // Whisper-subtle registration ticks along the very top margin
    ctx.save();
    ctx.strokeStyle = glowColor;
    ctx.globalAlpha = 0.14;
    ctx.lineWidth = Math.max(1.2, h * 0.016);
    const tickCount = 24;
    for (let i = 1; i < tickCount; i++) {
      if (i % 4 !== 0) continue;
      const tx = (w * i) / tickCount;
      ctx.beginPath();
      ctx.moveTo(tx, h * 0.02);
      ctx.lineTo(tx, h * 0.09);
      ctx.stroke();
    }
    ctx.restore();

    const drawMutedText = (
      text: string,
      x: number,
      y: number,
      font: string,
      align: CanvasTextAlign = 'left',
      alpha = 0.90,
    ) => {
      if (!text) return;
      ctx.save();
      ctx.font = font;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';

      // Subtle restrained emulsion bleed glow
      ctx.globalAlpha = alpha * 0.20;
      ctx.fillStyle = glowColor;
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = h * 0.12;
      ctx.fillText(text, x, y);

      // Crisp muted amber core lettering
      ctx.globalAlpha = alpha;
      ctx.fillStyle = coreColor;
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = h * 0.025;
      ctx.fillText(text, x, y);
      ctx.restore();
    };

    const codeFont = `700 ${codePx}px ${CONDENSED_FONT}`;
    const labelFont = `600 ${mainPx}px ${CONDENSED_FONT}`;
    const emFont = `500 ${subPx}px ${MONO_FONT}`;

    // Left outer group hugging left edge (~2.5%)
    let leftX = edgeMargin;
    if (spec.topLeftCode) {
      drawMutedText(spec.topLeftCode, leftX, cy, codeFont, 'left', 0.92);
      ctx.font = codeFont;
      leftX += ctx.measureText(spec.topLeftCode).width + h * 0.44;
    }
    drawMutedText(spec.topStockLabel, leftX, cy, labelFont, 'left', 0.88);

    // Right outer group hugging right edge (~97.5%)
    let rightX = w - edgeMargin;
    if (spec.emulsionCode) {
      drawMutedText(spec.emulsionCode, rightX, cy + h * 0.015, emFont, 'right', 0.72);
      ctx.font = emFont;
      rightX -= ctx.measureText(spec.emulsionCode).width + h * 0.56;
    }
    if (spec.topStockLabel) {
      drawMutedText(spec.topStockLabel, rightX, cy, labelFont, 'right', 0.88);
      ctx.font = labelFont;
      rightX -= ctx.measureText(spec.topStockLabel).width + h * 0.44;
    }
    if (spec.topRightCode) {
      drawMutedText(spec.topRightCode, rightX, cy, codeFont, 'right', 0.92);
    }
  }

  private drawBottomRail(canvas: HTMLCanvasElement, spec: FilmBorderSpec): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subdued film-base amber luminance (Pass 4 applies ~1.10x composite gain)
    const coreColor = muteHex(spec.textColor, 0.68);
    const glowColor = muteHex(spec.textColor, 0.56);
    // Hug the bottom outer edge of the film strip
    const cy = h * 0.62;
    const markerPx = Math.round(h * 0.38);
    const subPx = Math.round(h * 0.28);
    const edgeMargin = w * 0.025;

    // Whisper-subtle registration ticks along the very bottom margin
    ctx.save();
    ctx.strokeStyle = glowColor;
    ctx.globalAlpha = 0.12;
    ctx.lineWidth = Math.max(1.2, h * 0.016);
    for (let i = 1; i < 16; i++) {
      if (i % 2 !== 0) continue;
      const tx = (w * i) / 16;
      ctx.beginPath();
      ctx.moveTo(tx, h * 0.91);
      ctx.lineTo(tx, h * 0.98);
      ctx.stroke();
    }
    ctx.restore();

    const measureMarkerWidth = (raw: string): number => {
      const text = raw.trim();
      if (!text) return 0;
      const hasArrow = text.includes('▶') || text.includes('►') || text.includes('▸');
      const cleaned = text.replace(/[▶►▸]/g, '').trim();
      let total = 0;
      if (hasArrow) {
        const triH = h * 0.29;
        total += triH * 0.88;
        if (cleaned.length > 0) total += h * 0.18;
      }
      if (cleaned.length > 0) {
        ctx.font = `700 ${markerPx}px ${CONDENSED_FONT}`;
        total += ctx.measureText(cleaned).width;
      }
      return total;
    };

    const drawMarkerWithTriangle = (
      raw: string,
      x: number,
      y: number,
      alpha = 0.90,
    ) => {
      const text = raw.trim();
      if (!text) return;

      const hasArrow = text.includes('▶') || text.includes('►') || text.includes('▸');
      const cleaned = text.replace(/[▶►▸]/g, '').trim();

      ctx.save();
      let cursorX = x;
      if (hasArrow) {
        const triH = h * 0.29;
        const triW = triH * 0.88;
        const drawTri = () => {
          ctx.beginPath();
          ctx.moveTo(cursorX, y - triH * 0.5);
          ctx.lineTo(cursorX + triW, y);
          ctx.lineTo(cursorX, y + triH * 0.5);
          ctx.closePath();
          ctx.fill();
        };

        ctx.globalAlpha = alpha * 0.20;
        ctx.fillStyle = glowColor;
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = h * 0.11;
        drawTri();

        ctx.globalAlpha = alpha;
        ctx.fillStyle = coreColor;
        ctx.shadowBlur = h * 0.025;
        drawTri();

        cursorX += triW + h * 0.18;
      }

      if (cleaned.length > 0) {
        ctx.font = `700 ${markerPx}px ${CONDENSED_FONT}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';

        ctx.globalAlpha = alpha * 0.20;
        ctx.fillStyle = glowColor;
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = h * 0.11;
        ctx.fillText(cleaned, cursorX, y + h * 0.01);

        ctx.globalAlpha = alpha;
        ctx.fillStyle = coreColor;
        ctx.shadowBlur = h * 0.025;
        ctx.fillText(cleaned, cursorX, y + h * 0.01);
      }
      ctx.restore();
    };

    // Left frame marker hugging left outer edge (~2.5%)
    drawMarkerWithTriangle(spec.bottomLeftMarker, edgeMargin, cy, 0.90);

    // Center unique vector symbol anchored cleanly at strip midpoint (50%)
    this.drawMidSymbol(ctx, spec.bottomMidSymbol, w * 0.50, cy, h, glowColor, coreColor);

    // Right outer group: emulsion code flush to right edge (~97.5%) + right frame marker right beside it
    let rightX = w - edgeMargin;
    if (spec.emulsionCode) {
      ctx.save();
      ctx.font = `500 ${subPx}px ${MONO_FONT}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      ctx.globalAlpha = 0.16;
      ctx.fillStyle = glowColor;
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = h * 0.10;
      ctx.fillText(spec.emulsionCode, rightX, cy + h * 0.01);

      ctx.globalAlpha = 0.72;
      ctx.fillStyle = coreColor;
      ctx.shadowBlur = h * 0.025;
      ctx.fillText(spec.emulsionCode, rightX, cy + h * 0.01);
      ctx.restore();

      ctx.font = `500 ${subPx}px ${MONO_FONT}`;
      rightX -= ctx.measureText(spec.emulsionCode).width + h * 0.72;
    }

    const rightMarkerW = measureMarkerWidth(spec.bottomRightMarker);
    if (rightMarkerW > 0) {
      drawMarkerWithTriangle(spec.bottomRightMarker, rightX - rightMarkerW, cy, 0.90);
    }
  }

  private drawMidSymbol(
    ctx: CanvasRenderingContext2D,
    symbol: FilmBorderMidSymbol,
    cx: number,
    cy: number,
    h: number,
    glowColor: string,
    coreColor: string,
  ): void {
    const r = h * 0.14;
    const drawShape = () => {
      ctx.beginPath();
      switch (symbol) {
        case 'tri-down':
          ctx.moveTo(cx - r * 1.15, cy - r * 0.85);
          ctx.lineTo(cx + r * 1.15, cy - r * 0.85);
          ctx.lineTo(cx, cy + r * 0.95);
          ctx.closePath();
          break;
        case 'diamond':
          ctx.moveTo(cx, cy - r * 1.05);
          ctx.lineTo(cx + r * 1.05, cy);
          ctx.lineTo(cx, cy + r * 1.05);
          ctx.lineTo(cx - r * 1.05, cy);
          ctx.closePath();
          break;
        case 'dot':
          ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
          break;
        case 'notch':
          ctx.moveTo(cx - r * 1.1, cy - r * 0.65);
          ctx.lineTo(cx + r * 1.1, cy - r * 0.65);
          ctx.lineTo(cx + r * 1.1, cy + r * 0.15);
          ctx.lineTo(cx, cy + r * 0.95);
          ctx.lineTo(cx - r * 1.1, cy + r * 0.15);
          ctx.closePath();
          break;
        case 'bar':
        default:
          ctx.rect(cx - r * 1.5, cy - r * 0.38, r * 3.0, r * 0.76);
          break;
      }
      ctx.fill();
    };

    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = glowColor;
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = h * 0.11;
    drawShape();

    ctx.globalAlpha = 0.82;
    ctx.fillStyle = coreColor;
    ctx.shadowBlur = h * 0.025;
    drawShape();
    ctx.restore();
  }

  private uploadCanvasTexture(canvas: HTMLCanvasElement): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) {
      throw new Error('FilmBorderRenderer: failed to create rebate strip texture.');
    }

    const prevFlip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL) as boolean;
    const prevPremult = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) as boolean;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.bindTexture(gl.TEXTURE_2D, null);

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, prevFlip);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, prevPremult);

    return tex;
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new Error('FilmBorderRenderer: instance has been disposed.');
    }
  }
}
