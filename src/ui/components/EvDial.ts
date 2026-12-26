export interface EvDialOptions {
  initialEv: number;
  minEv?: number;
  maxEv?: number;
  stepEv?: number;
  onChange: (ev: number) => void;
}

/**
 * Tactile mechanical EV exposure dial / sliding vernier ruler (-3.0 to +3.0 EV).
 * Features crisp 1/3 EV tick marks, pointer drag & wheel control, Shift fine-step,
 * keyboard arrows, double-click reset to 0.0 EV, and an amber LED readout.
 */
export class EvDial {
  readonly element: HTMLElement;
  private readonly readoutEl: HTMLButtonElement;
  private readonly rulerEl: HTMLDivElement;
  private readonly scaleCanvas: HTMLCanvasElement;
  private readonly scaleCtx: CanvasRenderingContext2D | null;
  private readonly minEv: number;
  private readonly maxEv: number;
  private readonly stepEv: number;
  private readonly onChange: (ev: number) => void;

  private value: number;
  private isDragging = false;
  private dragStartX = 0;
  private dragStartEv = 0;
  private resizeObserver: ResizeObserver | null = null;
  private readonly pixelsPerEv = 56;

  constructor(options: EvDialOptions) {
    this.minEv = options.minEv ?? -3.0;
    this.maxEv = options.maxEv ?? 3.0;
    this.stepEv = options.stepEv ?? 1 / 3;
    this.value = this.clamp(options.initialEv);
    this.onChange = options.onChange;

    this.element = document.createElement('section');
    this.element.className = 'dk-module';
    this.element.setAttribute('aria-label', 'Exposure Compensation EV Dial');

    const head = document.createElement('div');
    head.className = 'dk-module-head';

    const title = document.createElement('span');
    title.className = 'dk-module-title';
    title.textContent = 'EXPOSURE · 曝光补偿';

    const hint = document.createElement('span');
    hint.className = 'dk-ev-hint';
    hint.textContent = '1/3 EV · 双击归零';

    head.append(title, hint);

    const body = document.createElement('div');
    body.className = 'dk-ev-body';

    const readoutRow = document.createElement('div');
    readoutRow.className = 'dk-ev-readout-row';

    const subLabel = document.createElement('span');
    subLabel.className = 'dk-param-label';
    subLabel.textContent = '曝光档位';

    this.readoutEl = document.createElement('button');
    this.readoutEl.type = 'button';
    this.readoutEl.className = 'dk-ev-led';
    this.readoutEl.id = 'halide-ev-readout';
    this.readoutEl.title = 'Double-click to reset to 0.0 EV';

    readoutRow.append(subLabel, this.readoutEl);

    // Mechanical sliding ruler track with fixed red center index needle
    this.rulerEl = document.createElement('div');
    this.rulerEl.className = 'dk-ev-ruler';
    this.rulerEl.tabIndex = 0;
    this.rulerEl.setAttribute('role', 'slider');
    this.rulerEl.setAttribute('aria-label', 'EV exposure dial');
    this.rulerEl.setAttribute('aria-valuemin', String(this.minEv));
    this.rulerEl.setAttribute('aria-valuemax', String(this.maxEv));
    this.rulerEl.title = 'Drag or scroll to adjust EV (Shift for fine control, double-click to reset)';

    this.scaleCanvas = document.createElement('canvas');
    this.scaleCanvas.className = 'dk-ev-scale-canvas';
    this.scaleCtx = this.scaleCanvas.getContext('2d');

    const needle = document.createElement('div');
    needle.className = 'dk-ev-center-needle';

    this.rulerEl.append(this.scaleCanvas, needle);

    // Quick preset stops (-2, -1, 0, +1, +2)
    const quickRow = document.createElement('div');
    quickRow.className = 'dk-ev-quick-stops';
    for (const stop of [-2, -1, 0, 1, 2]) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'dk-stop-chip';
      chip.textContent = stop > 0 ? `+${stop}` : `${stop}`;
      chip.dataset.evStop = String(stop);
      chip.addEventListener('click', () => {
        this.emitValue(stop);
      });
      quickRow.appendChild(chip);
    }

    body.append(readoutRow, this.rulerEl, quickRow);
    this.element.append(head, body);

    this.bindEvents();
    this.syncReadout();
    this.drawScale();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.drawScale());
      this.resizeObserver.observe(this.rulerEl);
    }
  }

  getValue(): number {
    return this.value;
  }

  setValue(ev: number): void {
    const clamped = this.clamp(ev);
    if (Math.abs(clamped - this.value) < 1e-5) {
      return;
    }
    this.value = clamped;
    this.syncReadout();
    this.drawScale();
  }

  dispose(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  private clamp(ev: number): number {
    return Math.max(this.minEv, Math.min(this.maxEv, ev));
  }

  private snap(ev: number, fine: boolean): number {
    if (fine) {
      return this.clamp(Math.round(ev * 20) / 20);
    }
    const ticks = Math.round(ev / this.stepEv);
    return this.clamp(Math.round(ticks * this.stepEv * 100) / 100);
  }

  private emitValue(nextEv: number): void {
    const clamped = this.clamp(Math.round(nextEv * 100) / 100);
    this.value = clamped;
    this.syncReadout();
    this.drawScale();
    this.onChange(clamped);
  }

  private formatEv(ev: number): string {
    const rounded = Math.abs(ev) < 0.005 ? 0 : ev;
    const sign = rounded > 0 ? '+' : '';
    return `${sign}${rounded.toFixed(1)} EV`;
  }

  private syncReadout(): void {
    const text = this.formatEv(this.value);
    this.readoutEl.textContent = text;
    this.rulerEl.setAttribute('aria-valuenow', this.value.toFixed(2));
    this.rulerEl.setAttribute('aria-valuetext', text);
  }

  private bindEvents(): void {
    this.rulerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.isDragging = true;
      this.dragStartX = e.clientX;
      this.dragStartEv = this.value;
      this.rulerEl.setPointerCapture(e.pointerId);
      this.rulerEl.focus();
    });

    this.rulerEl.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      const dx = e.clientX - this.dragStartX;
      // Dragging ruler left reveals higher EV (matching mechanical sliding dial feel)
      const rawEv = this.dragStartEv - dx / this.pixelsPerEv;
      const next = this.snap(rawEv, e.shiftKey);
      if (Math.abs(next - this.value) > 1e-4) {
        this.emitValue(next);
      }
    });

    const endDrag = (e: PointerEvent) => {
      if (!this.isDragging) return;
      this.isDragging = false;
      try {
        this.rulerEl.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture was already released
      }
    };

    this.rulerEl.addEventListener('pointerup', endDrag);
    this.rulerEl.addEventListener('pointercancel', endDrag);

    this.rulerEl.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const direction = e.deltaY < 0 || e.deltaX > 0 ? 1 : -1;
        const delta = e.shiftKey ? 0.05 : this.stepEv;
        this.emitValue(this.snap(this.value + direction * delta, e.shiftKey));
      },
      { passive: false },
    );

    this.rulerEl.addEventListener('dblclick', () => {
      this.emitValue(0);
    });

    this.readoutEl.addEventListener('dblclick', () => {
      this.emitValue(0);
    });

    this.rulerEl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        this.emitValue(this.snap(this.value + (e.shiftKey ? 0.1 : this.stepEv), e.shiftKey));
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        this.emitValue(this.snap(this.value - (e.shiftKey ? 0.1 : this.stepEv), e.shiftKey));
      } else if (e.key === '0' || e.key === 'Home') {
        e.preventDefault();
        this.emitValue(0);
      }
    });
  }

  private drawScale(): void {
    const ctx = this.scaleCtx;
    if (!ctx) return;

    const cssW = Math.max(180, this.rulerEl.clientWidth || 292);
    const cssH = Math.max(40, this.rulerEl.clientHeight || 48);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (this.scaleCanvas.width !== targetW || this.scaleCanvas.height !== targetH) {
      this.scaleCanvas.width = targetW;
      this.scaleCanvas.height = targetH;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    // Subtle brushed metal center rail groove
    const midY = cssH * 0.56;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.fillRect(0, 0, cssW, 1);
    ctx.fillRect(0, cssH - 1, cssW, 1);

    const centerX = cssW * 0.5;
    const totalThirds = Math.round((this.maxEv - this.minEv) * 3);
    const startThird = Math.round(this.minEv * 3);

    ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    for (let i = 0; i <= totalThirds; i++) {
      const thirdIdx = startThird + i;
      const ev = thirdIdx / 3;
      const x = centerX + (ev - this.value) * this.pixelsPerEv;
      if (x < -20 || x > cssW + 20) continue;

      const isWhole = thirdIdx % 3 === 0;
      const isZero = thirdIdx === 0;
      const distFromCenter = Math.abs(x - centerX) / (cssW * 0.5);
      const edgeFade = Math.max(0.18, 1 - distFromCenter * 0.65);

      if (isWhole) {
        ctx.strokeStyle = isZero
          ? `rgba(245, 158, 11, ${Math.min(1, edgeFade + 0.15)})`
          : `rgba(232, 234, 237, ${edgeFade * 0.85})`;
        ctx.lineWidth = isZero ? 1.8 : 1.25;
        ctx.beginPath();
        ctx.moveTo(x, midY - 6);
        ctx.lineTo(x, cssH - 5);
        ctx.stroke();

        const label = ev > 0 ? `+${ev.toFixed(0)}` : ev === 0 ? '0' : `${ev.toFixed(0)}`;
        ctx.fillStyle = isZero
          ? `rgba(245, 158, 11, ${Math.min(1, edgeFade + 0.18)})`
          : `rgba(182, 188, 198, ${edgeFade * 0.9})`;
        ctx.fillText(label, x, 6);
      } else {
        ctx.strokeStyle = `rgba(154, 161, 172, ${edgeFade * 0.48})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, midY + 1);
        ctx.lineTo(x, cssH - 8);
        ctx.stroke();
      }
    }

    // Vignette edge fade on left/right of mechanical window
    const leftFade = ctx.createLinearGradient(0, 0, 26, 0);
    leftFade.addColorStop(0, 'rgba(9, 10, 11, 0.95)');
    leftFade.addColorStop(1, 'rgba(9, 10, 11, 0)');
    ctx.fillStyle = leftFade;
    ctx.fillRect(0, 0, 26, cssH);

    const rightFade = ctx.createLinearGradient(cssW - 26, 0, cssW, 0);
    rightFade.addColorStop(0, 'rgba(9, 10, 11, 0)');
    rightFade.addColorStop(1, 'rgba(9, 10, 11, 0.95)');
    ctx.fillStyle = rightFade;
    ctx.fillRect(cssW - 26, 0, 26, cssH);

    ctx.restore();
  }
}
