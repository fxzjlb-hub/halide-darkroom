export type GuideMode = 'none' | 'thirds' | '3:2' | '6:7';

export interface ViewportCanvasOptions {
  enableFileDrop: boolean;
  initialFilmBorderEnabled?: boolean;
  onCompareChange: (compareOriginal: boolean) => void;
  onSplitChange: (enabled: boolean, position: number) => void;
  onBorderToggle?: (enabled: boolean) => void;
  onFileDrop?: (file: File) => void;
}

/**
 * Interactive WebGL2 viewport canvas host.
 *
 * HARD RULE: ZERO CSS filter properties are ever applied to `#halide-canvas`.
 * All film rendering, Before/After compare, and Split-Screen masking run strictly
 * inside native WebGL2 GLSL shaders.
 */
export class ViewportCanvas {
  readonly element: HTMLElement;
  readonly canvas: HTMLCanvasElement;

  private readonly viewportWrap: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly guidesSvg: SVGSVGElement;
  private readonly splitDivider: HTMLElement;
  private readonly splitLeftLabel: HTMLElement;
  private readonly splitRightLabel: HTMLElement;
  private readonly compareBadge: HTMLElement;
  private readonly compareBtn: HTMLButtonElement;
  private readonly splitBtn: HTMLButtonElement;
  private readonly borderBtn: HTMLButtonElement;
  private readonly zoomReadout: HTMLElement;
  private readonly dropOverlay: HTMLElement;
  private readonly guideBtns = new Map<GuideMode, HTMLButtonElement>();

  private imageWidth = 1200;
  private imageHeight = 800;
  private zoom = 1;
  private fitZoom = 1;
  private panX = 0;
  private panY = 0;
  private isPanning = false;
  private panStartX = 0;
  private panStartY = 0;
  private panOriginX = 0;
  private panOriginY = 0;

  private compareOriginal = false;
  private splitEnabled = false;
  private splitPos = 0.5;
  private filmBorderEnabled = false;
  private isDraggingSplit = false;
  private guideMode: GuideMode = 'none';
  private hotkeyActive = false;

  private readonly resizeObserver: ResizeObserver | null = null;
  private readonly onCompareChange: (compareOriginal: boolean) => void;
  private readonly onSplitChange: (enabled: boolean, position: number) => void;
  private readonly onBorderToggle?: (enabled: boolean) => void;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(options: ViewportCanvasOptions) {
    this.onCompareChange = options.onCompareChange;
    this.onSplitChange = options.onSplitChange;
    this.onBorderToggle = options.onBorderToggle;
    this.filmBorderEnabled = Boolean(options.initialFilmBorderEnabled);

    this.element = document.createElement('div');
    this.element.style.display = 'flex';
    this.element.style.flexDirection = 'column';
    this.element.style.flex = '1';
    this.element.style.minHeight = '0';

    // Viewport canvas wrapper
    this.viewportWrap = document.createElement('div');
    this.viewportWrap.className = 'dk-viewport-wrap';

    this.stage = document.createElement('div');
    this.stage.className = 'dk-viewport-stage';

    // Native WebGL2 output canvas — NO CSS filters ever!
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'halide-canvas';
    this.canvas.className = 'dk-gl-canvas';
    this.canvas.width = this.imageWidth;
    this.canvas.height = this.imageHeight;

    // SVG composition guides overlay locked to rendered image bounds
    this.guidesSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.guidesSvg.setAttribute('class', 'dk-guides-overlay');

    // Interactive vertical split-screen divider
    this.splitDivider = document.createElement('div');
    this.splitDivider.className = 'dk-split-divider';
    const handle = document.createElement('div');
    handle.className = 'dk-split-handle';
    handle.textContent = '‹›';
    this.splitDivider.appendChild(handle);

    this.splitLeftLabel = document.createElement('div');
    this.splitLeftLabel.className = 'dk-split-label left';
    this.splitLeftLabel.textContent = '原图';
    this.splitLeftLabel.style.display = 'none';

    this.splitRightLabel = document.createElement('div');
    this.splitRightLabel.className = 'dk-split-label right';
    this.splitRightLabel.textContent = '胶片';
    this.splitRightLabel.style.display = 'none';

    this.compareBadge = document.createElement('div');
    this.compareBadge.className = 'dk-compare-badge';
    this.compareBadge.textContent = '原图';

    // Drag & drop overlay for Lab mode
    this.dropOverlay = document.createElement('div');
    this.dropOverlay.className = 'dk-drop-overlay';
    const dropTitle = document.createElement('div');
    dropTitle.className = 'dk-drop-title';
    dropTitle.textContent = '松开以载入图像';
    const dropSub = document.createElement('div');
    dropSub.className = 'dk-drop-sub';
    dropSub.textContent = '支持 PNG、JPEG 与 WebP';
    this.dropOverlay.append(dropTitle, dropSub);

    this.stage.append(this.canvas, this.guidesSvg);
    this.viewportWrap.append(
      this.stage,
      this.splitDivider,
      this.splitLeftLabel,
      this.splitRightLabel,
      this.compareBadge,
      this.dropOverlay,
    );

    // Bottom viewport toolbar
    const bar = document.createElement('div');
    bar.className = 'dk-viewport-bar';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'dk-bar-group';

    const fitBtn = this.makeBtn('Fit', 'Fit image to viewport');
    fitBtn.addEventListener('click', () => this.fitToView());

    const oneToOneBtn = this.makeBtn('100%', 'Actual pixels (1:1)');
    oneToOneBtn.addEventListener('click', () => this.setZoom(1));

    const zoomOutBtn = this.makeBtn('−', 'Zoom out');
    zoomOutBtn.classList.add('dk-btn-icon');
    zoomOutBtn.addEventListener('click', () => this.setZoom(this.zoom / 1.25));

    this.zoomReadout = document.createElement('span');
    this.zoomReadout.className = 'dk-zoom-readout';
    this.zoomReadout.textContent = '100%';

    const zoomInBtn = this.makeBtn('+', 'Zoom in');
    zoomInBtn.classList.add('dk-btn-icon');
    zoomInBtn.addEventListener('click', () => this.setZoom(this.zoom * 1.25));

    leftGroup.append(fitBtn, oneToOneBtn, zoomOutBtn, this.zoomReadout, zoomInBtn);

    const midGroup = document.createElement('div');
    midGroup.className = 'dk-bar-group';

    this.compareBtn = this.makeBtn('按住原图', 'Press and hold (or hold Space / \\) to compare original');
    this.compareBtn.id = 'halide-compare-btn';

    this.splitBtn = this.makeBtn('分屏对比', 'Toggle interactive vertical split-screen comparison');
    this.splitBtn.id = 'halide-split-btn';

    this.borderBtn = this.makeBtn('胶片边框', '切换胶片扫描黑边与边码');
    this.borderBtn.id = 'halide-border-btn';
    this.borderBtn.setAttribute('aria-pressed', this.filmBorderEnabled ? 'true' : 'false');
    this.borderBtn.classList.toggle('active', this.filmBorderEnabled);

    midGroup.append(this.compareBtn, this.splitBtn, this.borderBtn);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'dk-bar-group';

    const guides: Array<{ mode: GuideMode; label: string; title: string }> = [
      { mode: 'none', label: '无', title: 'No guide lines' },
      { mode: 'thirds', label: '三分', title: 'Rule of Thirds' },
      { mode: '3:2', label: '3:2', title: '135 3:2 Frame Lines' },
      { mode: '6:7', label: '6:7', title: '120 6:7 Frame Lines' },
    ];
    for (const g of guides) {
      const btn = this.makeBtn(g.label, g.title);
      btn.style.padding = '0 7px';
      btn.dataset.guide = g.mode;
      btn.addEventListener('click', () => this.setGuideMode(g.mode));
      this.guideBtns.set(g.mode, btn);
      rightGroup.appendChild(btn);
    }

    bar.append(leftGroup, midGroup, rightGroup);
    this.element.append(this.viewportWrap, bar);

    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onBlurBound = () => {
      if (this.hotkeyActive) {
        this.hotkeyActive = false;
        this.setCompareOriginal(false);
      }
    };

    this.bindInteractions(options.enableFileDrop, options.onFileDrop);
    this.setGuideMode('none');

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.viewportWrap);
    }
    requestAnimationFrame(() => this.fitToView());
  }

  setImageDimensions(width: number, height: number): void {
    this.imageWidth = Math.max(1, width);
    this.imageHeight = Math.max(1, height);
    this.canvas.width = this.imageWidth;
    this.canvas.height = this.imageHeight;
    this.fitToView();
  }

  fitToView(): void {
    const wrapW = Math.max(120, this.viewportWrap.clientWidth - 28);
    const wrapH = Math.max(120, this.viewportWrap.clientHeight - 28);
    this.fitZoom = Math.min(wrapW / this.imageWidth, wrapH / this.imageHeight, 1.0);
    if (!Number.isFinite(this.fitZoom) || this.fitZoom <= 0) {
      this.fitZoom = 1;
    }
    this.zoom = this.fitZoom;
    this.panX = 0;
    this.panY = 0;
    this.applyTransform();
  }

  setZoom(nextZoom: number): void {
    this.zoom = Math.max(0.1, Math.min(8.0, nextZoom));
    this.applyTransform();
  }

  setCompareOriginal(active: boolean): void {
    if (this.compareOriginal === active) return;
    this.compareOriginal = active;
    this.compareBadge.classList.toggle('visible', active);
    this.compareBtn.classList.toggle('danger-active', active);
    this.onCompareChange(active);
  }

  setSplitScreen(enabled: boolean, pos = this.splitPos): void {
    this.splitEnabled = enabled;
    this.splitPos = Math.max(0.02, Math.min(0.98, pos));
    this.splitBtn.classList.toggle('active', enabled);
    this.splitDivider.classList.toggle('visible', enabled);
    this.splitLeftLabel.style.display = enabled ? 'block' : 'none';
    this.splitRightLabel.style.display = enabled ? 'block' : 'none';
    this.positionOverlays();
    this.onSplitChange(this.splitEnabled, this.splitPos);
  }

  setFilmBorderEnabled(enabled: boolean): void {
    this.filmBorderEnabled = enabled;
    this.borderBtn.classList.toggle('active', enabled);
    this.borderBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  }

  setGuideMode(mode: GuideMode): void {
    this.guideMode = mode;
    for (const [m, btn] of this.guideBtns.entries()) {
      btn.classList.toggle('active', m === mode);
    }
    this.renderGuides();
  }

  setRenderTimeMs(_ms: number): void {
    // Performance readout intentionally hidden from the photographer workspace.
  }

  dispose(): void {
    this.resizeObserver?.disconnect();
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
  }

  private makeBtn(label: string, title: string): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dk-btn';
    btn.textContent = label;
    btn.title = title;
    return btn;
  }

  private handleResize(): void {
    const wrapW = Math.max(120, this.viewportWrap.clientWidth - 28);
    const wrapH = Math.max(120, this.viewportWrap.clientHeight - 28);
    const prevFit = this.fitZoom;
    this.fitZoom = Math.min(wrapW / this.imageWidth, wrapH / this.imageHeight, 1.0);
    if (Math.abs(this.zoom - prevFit) < 0.02 && this.panX === 0 && this.panY === 0) {
      this.zoom = this.fitZoom;
    }
    this.applyTransform();
  }

  private applyTransform(): void {
    const dispW = this.imageWidth * this.zoom;
    const dispH = this.imageHeight * this.zoom;
    this.canvas.style.width = `${dispW}px`;
    this.canvas.style.height = `${dispH}px`;
    this.canvas.style.transform = `translate(${this.panX.toFixed(1)}px, ${this.panY.toFixed(1)}px)`;
    this.zoomReadout.textContent = `${Math.round(this.zoom * 100)}%`;
    this.positionOverlays();
  }

  private positionOverlays(): void {
    const wrapW = this.viewportWrap.clientWidth;
    const wrapH = this.viewportWrap.clientHeight;
    const dispW = this.imageWidth * this.zoom;
    const dispH = this.imageHeight * this.zoom;
    const left = (wrapW - dispW) * 0.5 + this.panX;
    const top = (wrapH - dispH) * 0.5 + this.panY;

    this.guidesSvg.style.left = `${left}px`;
    this.guidesSvg.style.top = `${top}px`;
    this.guidesSvg.style.width = `${dispW}px`;
    this.guidesSvg.style.height = `${dispH}px`;
    this.guidesSvg.setAttribute('viewBox', `0 0 ${Math.max(1, dispW)} ${Math.max(1, dispH)}`);

    if (this.splitEnabled) {
      const dividerX = left + dispW * this.splitPos;
      this.splitDivider.style.left = `${dividerX}px`;
    }

    this.renderGuides();
  }

  private renderGuides(): void {
    const svg = this.guidesSvg;
    svg.innerHTML = '';
    if (this.guideMode === 'none') return;

    const w = this.imageWidth * this.zoom;
    const h = this.imageHeight * this.zoom;
    if (w < 10 || h < 10) return;

    const NS = 'http://www.w3.org/2000/svg';
    const addLine = (x1: number, y1: number, x2: number, y2: number, dash = '') => {
      const line = document.createElementNS(NS, 'line');
      line.setAttribute('x1', x1.toFixed(1));
      line.setAttribute('y1', y1.toFixed(1));
      line.setAttribute('x2', x2.toFixed(1));
      line.setAttribute('y2', y2.toFixed(1));
      line.setAttribute('stroke', 'rgba(245, 158, 11, 0.58)');
      line.setAttribute('stroke-width', '1');
      if (dash) line.setAttribute('stroke-dasharray', dash);
      svg.appendChild(line);
    };

    if (this.guideMode === 'thirds') {
      addLine(w / 3, 0, w / 3, h);
      addLine((w * 2) / 3, 0, (w * 2) / 3, h);
      addLine(0, h / 3, w, h / 3);
      addLine(0, (h * 2) / 3, w, (h * 2) / 3);
      return;
    }

    const targetAspect = this.guideMode === '3:2' ? 3 / 2 : 7 / 6;
    const currentAspect = w / h;
    let cropW = w;
    let cropH = h;
    if (currentAspect > targetAspect) {
      cropW = h * targetAspect;
    } else {
      cropH = w / targetAspect;
    }
    const cx = (w - cropW) * 0.5;
    const cy = (h - cropH) * 0.5;

    // Dim masked outer regions softly with translucent black rects
    const maskFill = 'rgba(0, 0, 0, 0.42)';
    const addRect = (x: number, y: number, rw: number, rh: number) => {
      if (rw <= 0.5 || rh <= 0.5) return;
      const r = document.createElementNS(NS, 'rect');
      r.setAttribute('x', x.toFixed(1));
      r.setAttribute('y', y.toFixed(1));
      r.setAttribute('width', rw.toFixed(1));
      r.setAttribute('height', rh.toFixed(1));
      r.setAttribute('fill', maskFill);
      svg.appendChild(r);
    };

    addRect(0, 0, w, cy);
    addRect(0, cy + cropH, w, h - (cy + cropH));
    addRect(0, cy, cx, cropH);
    addRect(cx + cropW, cy, w - (cx + cropW), cropH);

    const frame = document.createElementNS(NS, 'rect');
    frame.setAttribute('x', cx.toFixed(1));
    frame.setAttribute('y', cy.toFixed(1));
    frame.setAttribute('width', cropW.toFixed(1));
    frame.setAttribute('height', cropH.toFixed(1));
    frame.setAttribute('fill', 'none');
    frame.setAttribute('stroke', 'rgba(245, 158, 11, 0.82)');
    frame.setAttribute('stroke-width', '1.25');
    frame.setAttribute('stroke-dasharray', '6 4');
    svg.appendChild(frame);
  }

  private bindInteractions(enableFileDrop: boolean, onFileDrop?: (file: File) => void): void {
    // Pan image with drag
    this.viewportWrap.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.isDraggingSplit) return;
      if ((e.target as HTMLElement).closest('.dk-split-divider')) return;
      this.isPanning = true;
      this.panStartX = e.clientX;
      this.panStartY = e.clientY;
      this.panOriginX = this.panX;
      this.panOriginY = this.panY;
      this.viewportWrap.classList.add('dragging');
      this.viewportWrap.setPointerCapture(e.pointerId);
    });

    this.viewportWrap.addEventListener('pointermove', (e) => {
      if (this.isDraggingSplit) {
        const rect = this.viewportWrap.getBoundingClientRect();
        const dispW = this.imageWidth * this.zoom;
        const left = (rect.width - dispW) * 0.5 + this.panX;
        const localX = e.clientX - rect.left - left;
        const nextPos = Math.max(0.02, Math.min(0.98, localX / Math.max(1, dispW)));
        this.setSplitScreen(true, nextPos);
        return;
      }
      if (!this.isPanning) return;
      this.panX = this.panOriginX + (e.clientX - this.panStartX);
      this.panY = this.panOriginY + (e.clientY - this.panStartY);
      this.applyTransform();
    });

    const endPan = (e: PointerEvent) => {
      if (this.isPanning) {
        this.isPanning = false;
        this.viewportWrap.classList.remove('dragging');
        try {
          this.viewportWrap.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }
      if (this.isDraggingSplit) {
        this.isDraggingSplit = false;
        try {
          this.splitDivider.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }
    };
    this.viewportWrap.addEventListener('pointerup', endPan);
    this.viewportWrap.addEventListener('pointercancel', endPan);

    // Split divider drag
    this.splitDivider.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      this.isDraggingSplit = true;
      this.splitDivider.setPointerCapture(e.pointerId);
    });
    this.splitDivider.addEventListener('pointerup', endPan);
    this.splitDivider.addEventListener('pointercancel', endPan);

    // Wheel zoom centered around cursor
    this.viewportWrap.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = this.viewportWrap.getBoundingClientRect();
        const mx = e.clientX - rect.left - rect.width * 0.5 - this.panX;
        const my = e.clientY - rect.top - rect.height * 0.5 - this.panY;
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        const nextZoom = Math.max(0.1, Math.min(8.0, this.zoom * factor));
        const ratio = nextZoom / this.zoom;
        this.panX -= mx * (ratio - 1);
        this.panY -= my * (ratio - 1);
        this.zoom = nextZoom;
        this.applyTransform();
      },
      { passive: false },
    );

    // Double-click resets fit view
    this.viewportWrap.addEventListener('dblclick', () => this.fitToView());

    // Press-and-hold compare button
    const startCompare = () => this.setCompareOriginal(true);
    const stopCompare = () => this.setCompareOriginal(false);
    this.compareBtn.addEventListener('pointerdown', startCompare);
    this.compareBtn.addEventListener('pointerup', stopCompare);
    this.compareBtn.addEventListener('pointerleave', stopCompare);
    this.compareBtn.addEventListener('pointercancel', stopCompare);

    // Split-screen toggle button
    this.splitBtn.addEventListener('click', () => {
      this.setSplitScreen(!this.splitEnabled, this.splitPos);
    });

    // Film scan border toggle button
    this.borderBtn.addEventListener('click', () => {
      const next = !this.filmBorderEnabled;
      this.setFilmBorderEnabled(next);
      this.onBorderToggle?.(next);
    });

    // Global hotkeys (Space or \ to hold Before/After)
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);

    // Optional file drag-and-drop (Standalone Browser Lab mode)
    if (enableFileDrop && onFileDrop) {
      let dragDepth = 0;
      this.viewportWrap.addEventListener('dragenter', (e) => {
        e.preventDefault();
        dragDepth++;
        this.dropOverlay.classList.add('visible');
      });
      this.viewportWrap.addEventListener('dragover', (e) => {
        e.preventDefault();
      });
      this.viewportWrap.addEventListener('dragleave', () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) {
          this.dropOverlay.classList.remove('visible');
        }
      });
      this.viewportWrap.addEventListener('drop', (e) => {
        e.preventDefault();
        dragDepth = 0;
        this.dropOverlay.classList.remove('visible');
        const file = e.dataTransfer?.files?.[0];
        if (file) onFileDrop(file);
      });
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }
    if ((e.code === 'Space' || e.key === '\\') && !e.repeat) {
      e.preventDefault();
      this.hotkeyActive = true;
      this.setCompareOriginal(true);
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    if (e.code === 'Space' || e.key === '\\') {
      if (this.hotkeyActive) {
        this.hotkeyActive = false;
        this.setCompareOriginal(false);
      }
    }
  }
}
