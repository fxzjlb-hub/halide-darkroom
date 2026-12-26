import type { HistogramData } from '../../shared/types';

/**
 * Real-time RGB + Luminance Histogram panel with H&D Shoulder Highlight
 * Compression LED indicator.
 */
export class HistogramPanel {
  readonly element: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly ledDot: HTMLElement;
  private readonly ledText: HTMLElement;
  private readonly shadowValEl: HTMLElement;
  private readonly shoulderValEl: HTMLElement;
  private lastData: HistogramData | null = null;
  private readonly resizeObserver: ResizeObserver | null = null;

  constructor() {
    this.element = document.createElement('section');
    this.element.className = 'dk-module';
    this.element.setAttribute('aria-label', 'RGB and Luminance Histogram');

    const head = document.createElement('div');
    head.className = 'dk-module-head';

    const title = document.createElement('span');
    title.className = 'dk-module-title';
    title.textContent = 'HISTOGRAM · 直方图';

    const ledWrap = document.createElement('div');
    ledWrap.className = 'dk-shoulder-led';
    ledWrap.title = '高光柔化保护指示';

    this.ledDot = document.createElement('span');
    this.ledDot.className = 'dk-led-dot';

    this.ledText = document.createElement('span');
    this.ledText.className = 'dk-section-kicker';
    this.ledText.textContent = '高光';

    ledWrap.append(this.ledDot, this.ledText);
    head.append(title, ledWrap);

    const body = document.createElement('div');
    body.className = 'dk-hist-body';

    const wrap = document.createElement('div');
    wrap.className = 'dk-hist-canvas-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'dk-hist-canvas';
    this.ctx = this.canvas.getContext('2d');

    const lblDmin = document.createElement('span');
    lblDmin.className = 'dk-hist-grid-label dmin';
    lblDmin.textContent = '暗部';

    const lblMid = document.createElement('span');
    lblMid.className = 'dk-hist-grid-label mid';
    lblMid.textContent = '中灰';

    const lblShld = document.createElement('span');
    lblShld.className = 'dk-hist-grid-label shld';
    lblShld.textContent = '高光';

    wrap.append(this.canvas, lblDmin, lblMid, lblShld);

    const status = document.createElement('div');
    status.className = 'dk-hist-status';

    const shadowWrap = document.createElement('span');
    shadowWrap.innerHTML = '暗部 <span class="dk-led-value">0.0%</span>';
    this.shadowValEl = shadowWrap.querySelector('.dk-led-value') as HTMLElement;

    const shoulderWrap = document.createElement('span');
    shoulderWrap.innerHTML = '高光 <span class="dk-led-value">0.0%</span>';
    this.shoulderValEl = shoulderWrap.querySelector('.dk-led-value') as HTMLElement;

    status.append(shadowWrap, shoulderWrap);
    body.append(wrap, status);
    this.element.append(head, body);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.lastData) this.draw(this.lastData);
      });
      this.resizeObserver.observe(wrap);
    }
  }

  update(data: HistogramData): void {
    this.lastData = data;
    this.draw(data);

    const shadowPct = data.shadowClipRatio * 100;
    const shoulderPct = data.shoulderHighlightRatio * 100;
    this.shadowValEl.textContent = `${shadowPct.toFixed(1)}%`;
    this.shoulderValEl.textContent = `${shoulderPct.toFixed(1)}%`;

    const isHot = shoulderPct >= 8.0;
    const isActive = data.isShoulderCompressing || shoulderPct >= 1.2;

    this.ledDot.classList.toggle('red', isHot);
    this.ledDot.classList.toggle('amber', !isHot && isActive);
    this.shoulderValEl.classList.toggle('hot', isHot);
    this.ledText.style.color = isHot
      ? 'var(--led-red)'
      : isActive
        ? 'var(--led-amber)'
        : 'var(--text-muted)';
  }

  dispose(): void {
    this.resizeObserver?.disconnect();
  }

  private draw(data: HistogramData): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const cssW = Math.max(180, this.canvas.clientWidth || 292);
    const cssH = Math.max(60, this.canvas.clientHeight || 82);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(cssW * dpr);
    const h = Math.round(cssH * dpr);

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    // Subtle enlarger zone gridlines (25%, 50%, 75%)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    for (const frac of [0.25, 0.5, 0.75]) {
      const gx = Math.round(cssW * frac) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, cssH);
      ctx.stroke();
    }

    // Highlight shoulder compression zone background (top 15%)
    const shldX = cssW * 0.85;
    ctx.fillStyle = data.isShoulderCompressing
      ? 'rgba(245, 158, 11, 0.08)'
      : 'rgba(255, 255, 255, 0.02)';
    ctx.fillRect(shldX, 0, cssW - shldX, cssH);

    const maxCount = Math.max(1, data.maxCount);
    // Gentle sqrt compression so low-density shadow tails & highlight spikes remain readable
    const norm = (v: number) => Math.min(1, Math.pow(v / maxCount, 0.65));

    const padTop = 6;
    const drawH = cssH - padTop;

    const drawChannel = (
      bins: Uint32Array,
      fill: string,
      stroke: string,
    ) => {
      ctx.beginPath();
      ctx.moveTo(0, cssH);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * cssW;
        const y = cssH - norm(bins[i]) * drawH;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(cssW, cssH);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * cssW;
        const y = cssH - norm(bins[i]) * drawH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    ctx.globalCompositeOperation = 'screen';
    drawChannel(data.r, 'rgba(239, 68, 68, 0.24)', 'rgba(248, 113, 113, 0.72)');
    drawChannel(data.g, 'rgba(34, 197, 94, 0.22)', 'rgba(74, 222, 128, 0.68)');
    drawChannel(data.b, 'rgba(56, 189, 248, 0.24)', 'rgba(96, 165, 250, 0.74)');

    ctx.globalCompositeOperation = 'source-over';
    drawChannel(data.luma, 'rgba(232, 234, 237, 0.14)', 'rgba(232, 234, 237, 0.72)');

    ctx.restore();
  }
}
