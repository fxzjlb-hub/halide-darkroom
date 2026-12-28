import './styles/darkroom.css';

import {
  HistogramAnalyzer,
  TiledExporter,
  WebGLFilmEngine,
  type StitchedExportResult,
} from '../engine/index';
import {
  DEFAULT_DARKROOM_PARAMS,
  FILM_STOCK_LIST,
  createDefaultDarkroomParams,
  getFilmStock,
  resolveRenderParams,
} from '../stocks/index';
import type {
  BitDepth,
  DarkroomParams,
  DocumentMeta,
  EngineCapabilities,
  ExportProgress,
  FilmStockId,
  HistogramData,
  ImageBufferInput,
  ResolvedRenderParams,
  SampleMax,
  TileSpec,
} from '../shared/types';
import { BrowserLabAdapter } from './bridge/BrowserLabAdapter';
import type { TileRenderRequest, TileRenderResult, TransportAdapter } from './bridge/TransportAdapter';
import { UxpWebViewAdapter, isUxpWebViewEnvironment } from './bridge/UxpWebViewAdapter';
import { DarkroomDrawer } from './components/DarkroomDrawer';
import { EvDial } from './components/EvDial';
import { FilmCanisterBar } from './components/FilmCanisterBar';
import { HistogramPanel } from './components/HistogramPanel';
import { ViewportCanvas, type GuideMode } from './components/ViewportCanvas';

export interface HalideLabHook {
  mode: 'lab' | 'uxp';
  getCapabilities: () => EngineCapabilities;
  getState: () => {
    docMeta: DocumentMeta | null;
    params: DarkroomParams;
    resolved: ResolvedRenderParams;
    compareOriginal: boolean;
    splitEnabled: boolean;
    splitPosition: number;
    lastRenderMs: number;
    poolMemoryBytes: number;
    sourceInfo: { width: number; height: number; bitDepth: BitDepth; sampleMax: SampleMax } | null;
    histogram: {
      maxCount: number;
      pixelCount: number;
      shoulderHighlightRatio: number;
      shadowClipRatio: number;
      isShoulderCompressing: boolean;
    } | null;
  };
  getParams: () => DarkroomParams;
  setParams: (patch: Partial<DarkroomParams>) => void;
  setStock: (stockId: FilmStockId) => void;
  resetParams: () => void;
  setCompareOriginal: (active: boolean) => void;
  setSplitScreen: (enabled: boolean, position?: number) => void;
  setFilmBorderEnabled: (enabled: boolean) => void;
  setGuideMode: (mode: GuideMode) => void;
  setDrawerSectionOpen: (section: 'development' | 'optics' | 'grain', open: boolean) => void;
  setAllDrawerSectionsOpen: (open: boolean) => void;
  renderNow: () => HistogramData | null;
  loadSampleScene: (width?: number, height?: number) => Promise<void>;
  resolveParams: (overrideParams?: Partial<DarkroomParams>) => ResolvedRenderParams;
  getEngine: () => WebGLFilmEngine;
  getTiledExporter: () => TiledExporter;
  getHistogramAnalyzer: () => HistogramAnalyzer;
  getFullImage: () => ImageBufferInput | null;
  getStocks: () => typeof FILM_STOCK_LIST;
  planTiles: (
    fullWidth: number,
    fullHeight: number,
    overrideParams?: Partial<DarkroomParams>,
    innerTileSize?: number,
  ) => TileSpec[];
  renderFullFrameToBuffer: (
    source: ImageBufferInput,
    overrideParams?: Partial<DarkroomParams>,
    targetBitDepth?: BitDepth,
    targetSampleMax?: SampleMax,
  ) => Uint8Array | Uint16Array;
  renderTileToBuffer: (
    tileImage: ImageBufferInput,
    tileSpec: TileSpec,
    overrideParams?: Partial<DarkroomParams>,
    targetBitDepth?: BitDepth,
    targetSampleMax?: SampleMax,
  ) => Uint8Array | Uint16Array;
  exportFullBufferSync: (
    source: ImageBufferInput,
    overrideParams?: Partial<DarkroomParams>,
    innerTileSize?: number,
    targetBitDepth?: BitDepth,
    targetSampleMax?: SampleMax,
  ) => StitchedExportResult;
  runTileComparisonTest: (
    source: ImageBufferInput,
    overrideParams?: Partial<DarkroomParams>,
    innerTileSize?: number,
  ) => {
    width: number;
    height: number;
    tileCount: number;
    maxAbsDiff: number;
    meanAbsDiff: number;
    seamBoundaryMaxDiff: number;
    seamBoundaryMeanDiff: number;
    interiorMeanDiff: number;
  };
}

declare global {
  interface Window {
    __HALIDE_LAB__?: HalideLabHook;
  }
}

class HalideDarkroomApp {
  private readonly root: HTMLElement;
  private readonly viewport: ViewportCanvas;
  private readonly canisterBar: FilmCanisterBar;
  private readonly evDial: EvDial;
  private readonly drawer: DarkroomDrawer;
  private readonly histogramPanel: HistogramPanel;
  private readonly engine: WebGLFilmEngine;
  private readonly exporter: TiledExporter;
  private readonly standaloneHistogram = new HistogramAnalyzer({ minIntervalMs: 0 });
  private readonly adapter: TransportAdapter;

  private readonly brandLedEl: HTMLElement;
  private readonly docReadoutEl: HTMLElement;
  private readonly primaryBtn: HTMLButtonElement;
  private readonly cancelBtn: HTMLButtonElement;
  private readonly progressBox: HTMLElement;
  private readonly progressLabel: HTMLElement;
  private readonly progressMeta: HTMLElement;
  private readonly progressFill: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly fileInput: HTMLInputElement | null = null;

  private params: DarkroomParams = createDefaultDarkroomParams();
  private docMeta: DocumentMeta | null = null;
  private proxyImage: ImageBufferInput | null = null;
  private compareOriginal = false;
  private splitEnabled = false;
  private splitPosition = 0.5;
  private lastRenderMs = 0;
  private lastHistogram: HistogramData | null = null;
  private rafPending = false;
  private isExporting = false;

  constructor(root: HTMLElement) {
    this.root = root;
    const isUxp = isUxpWebViewEnvironment();

    // Build top header
    const header = document.createElement('header');
    header.className = 'dk-header';

    const brand = document.createElement('div');
    brand.className = 'dk-brand';

    this.brandLedEl = document.createElement('span');
    this.brandLedEl.className = 'dk-brand-led active';

    const brandTitle = document.createElement('span');
    brandTitle.className = 'dk-brand-title';
    brandTitle.textContent = 'HALIDE DARKROOM';

    const badge = document.createElement('span');
    badge.className = 'dk-brand-badge';
    badge.textContent = isUxp ? 'PHOTOSHOP' : 'LAB';

    brand.append(this.brandLedEl, brandTitle, badge);

    const headerMeta = document.createElement('div');
    headerMeta.className = 'dk-header-meta';
    this.docReadoutEl = document.createElement('div');
    this.docReadoutEl.className = 'dk-doc-readout';
    this.docReadoutEl.textContent = '正在准备画布…';
    headerMeta.appendChild(this.docReadoutEl);

    const headerActions = document.createElement('div');
    headerActions.className = 'dk-header-actions';

    if (!isUxp) {
      this.fileInput = document.createElement('input');
      this.fileInput.type = 'file';
      this.fileInput.accept = 'image/png,image/jpeg,image/webp';
      this.fileInput.style.display = 'none';
      this.fileInput.addEventListener('change', () => {
        const file = this.fileInput?.files?.[0];
        if (file) {
          void this.adapter.loadFile?.(file);
        }
        if (this.fileInput) this.fileInput.value = '';
      });
      headerActions.appendChild(this.fileInput);

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'dk-btn';
      openBtn.textContent = '打开图像';
      openBtn.title = '打开本地 PNG、JPEG 或 WebP 图像';
      openBtn.addEventListener('click', () => this.fileInput?.click());
      headerActions.appendChild(openBtn);

      const sampleBtn = document.createElement('button');
      sampleBtn.type = 'button';
      sampleBtn.className = 'dk-btn dk-btn-ghost';
      sampleBtn.textContent = '示例图';
      sampleBtn.title = '重新载入示例夜景人像';
      sampleBtn.addEventListener('click', () => {
        void this.adapter.loadSampleScene?.(1200, 800);
      });
      headerActions.appendChild(sampleBtn);
    } else {
      const refreshBtn = document.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'dk-btn dk-btn-ghost';
      refreshBtn.textContent = '刷新';
      refreshBtn.title = '重新载入当前 Photoshop 文档';
      refreshBtn.addEventListener('click', () => this.adapter.requestProxy());
      headerActions.appendChild(refreshBtn);
    }

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'dk-btn dk-btn-ghost';
    resetBtn.textContent = '重置';
    resetBtn.title = '重置为当前胶卷默认参数';
    resetBtn.addEventListener('click', () => this.resetParams());
    headerActions.appendChild(resetBtn);

    header.append(brand, headerMeta, headerActions);

    // Main workspace split
    const workspace = document.createElement('main');
    workspace.className = 'dk-workspace';

    const stageCol = document.createElement('div');
    stageCol.className = 'dk-stage-col';

    this.viewport = new ViewportCanvas({
      enableFileDrop: !isUxp,
      initialFilmBorderEnabled: this.params.filmBorderEnabled,
      onCompareChange: (active) => {
        this.compareOriginal = active;
        this.scheduleRender(true);
      },
      onSplitChange: (enabled, pos) => {
        this.splitEnabled = enabled;
        this.splitPosition = pos;
        this.scheduleRender(false);
      },
      onBorderToggle: (enabled) => {
        this.params = { ...this.params, filmBorderEnabled: enabled };
        this.drawer.update(this.params);
        this.scheduleRender(true);
      },
      onFileDrop: (file) => {
        void this.adapter.loadFile?.(file);
      },
    });

    this.canisterBar = new FilmCanisterBar({
      stocks: FILM_STOCK_LIST,
      selectedId: this.params.stockId,
      onSelect: (stockId) => this.setStock(stockId),
    });

    stageCol.append(this.viewport.element, this.canisterBar.element);

    // Right control panel
    const panelCol = document.createElement('aside');
    panelCol.className = 'dk-panel-col';

    const panelScroll = document.createElement('div');
    panelScroll.className = 'dk-panel-scroll';

    this.histogramPanel = new HistogramPanel();
    this.evDial = new EvDial({
      initialEv: this.params.exposureEv,
      onChange: (ev) => {
        this.params.exposureEv = ev;
        this.scheduleRender(true);
      },
    });
    this.drawer = new DarkroomDrawer({
      initialParams: this.params,
      onChange: (patch) => {
        this.params = { ...this.params, ...patch };
        if (typeof patch.filmBorderEnabled === 'boolean') {
          this.viewport.setFilmBorderEnabled(patch.filmBorderEnabled);
        }
        this.scheduleRender(true);
      },
    });

    panelScroll.append(
      this.histogramPanel.element,
      this.evDial.element,
      this.drawer.element,
    );

    // Footer with primary export / apply action and progress bar
    const footer = document.createElement('div');
    footer.className = 'dk-panel-footer';

    this.progressBox = document.createElement('div');
    this.progressBox.className = 'dk-progress-box';

    const progressMetaRow = document.createElement('div');
    progressMetaRow.className = 'dk-progress-meta';
    this.progressLabel = document.createElement('span');
    this.progressLabel.textContent = '0%';
    this.progressMeta = document.createElement('span');
    this.progressMeta.className = 'led';
    this.progressMeta.textContent = '';
    progressMetaRow.append(this.progressLabel, this.progressMeta);

    const progressTrack = document.createElement('div');
    progressTrack.className = 'dk-progress-track';
    this.progressFill = document.createElement('div');
    this.progressFill.className = 'dk-progress-fill';
    progressTrack.appendChild(this.progressFill);

    this.progressBox.append(progressMetaRow, progressTrack);

    const footerActions = document.createElement('div');
    footerActions.className = 'dk-footer-actions';

    this.adapter = isUxp
      ? new UxpWebViewAdapter()
      : new BrowserLabAdapter({
          resolveParams: (p) => resolveRenderParams(getFilmStock(p.stockId), p),
          getDefaultColorSpace: () => this.params.inputColorSpace,
        });

    this.primaryBtn = document.createElement('button');
    this.primaryBtn.type = 'button';
    this.primaryBtn.className = 'dk-btn-primary';
    this.primaryBtn.id = 'halide-primary-btn';
    this.primaryBtn.textContent = this.adapter.primaryActionLabel;
    this.primaryBtn.addEventListener('click', () => this.handlePrimaryAction());

    this.cancelBtn = document.createElement('button');
    this.cancelBtn.type = 'button';
    this.cancelBtn.className = 'dk-btn';
    this.cancelBtn.textContent = '取消';
    this.cancelBtn.style.display = 'none';
    this.cancelBtn.addEventListener('click', () => this.adapter.cancelExport());

    footerActions.append(this.primaryBtn, this.cancelBtn);

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'dk-status-toast';
    this.toastEl.textContent = isUxp ? '将覆盖当前选中的像素图层' : '就绪';

    footer.append(this.progressBox, footerActions, this.toastEl);
    panelCol.append(panelScroll, footer);

    workspace.append(stageCol, panelCol);
    this.root.innerHTML = '';
    this.root.append(header, workspace);

    // Initialize native WebGL2 physical film engine
    this.engine = new WebGLFilmEngine(this.viewport.canvas, {
      preserveDrawingBuffer: true,
      histogramIntervalMs: 40,
    });
    this.exporter = new TiledExporter(this.engine);

    const caps = this.engine.getCapabilities();
    if (!caps.halfFloatFbo) {
      this.setToast('当前环境不支持高精度渲染，预览效果可能受限', 'error');
    } else if (caps.shaderWarnings.length > 0) {
      console.warn('[Halide] Shader warnings:', caps.shaderWarnings);
    }

    // Connect dual-mode transport adapter
    this.adapter.connect(caps, {
      onDocMeta: (meta) => this.handleDocMeta(meta),
      onProxyImage: (meta, image) => this.handleProxyImage(meta, image),
      onRenderTile: (req) => this.handleRenderTile(req),
      onProgress: (progress) => this.handleProgress(progress),
      onStatus: (message, kind) => this.setToast(message, kind),
    });

    // Expose verification & automation debug hook
    this.installDebugHook();
  }

  private updateDocReadout(meta: DocumentMeta): void {
    this.primaryBtn.disabled = false;
    const bitNote = meta.bitDepth === 16 ? '16-bit' : '8-bit';
    this.docReadoutEl.innerHTML =
      `<span>${escapeHtml(meta.name)}</span>` +
      `<span class="accent">${meta.width}×${meta.height}</span>` +
      `<span>${bitNote}</span>` +
      `<span>${meta.colorSpace}</span>`;
  }

  private handleDocMeta(meta: DocumentMeta | null): void {
    this.docMeta = meta;
    if (!meta) {
      this.docReadoutEl.textContent = '未检测到打开的 RGB 文档';
      this.primaryBtn.disabled = true;
      return;
    }

    this.updateDocReadout(meta);

    // Sync input/output color space with document profile when opening a new document
    const nextPatch: Partial<DarkroomParams> = {
      inputColorSpace: meta.colorSpace,
      outputColorSpace: meta.colorSpace,
    };

    // Restore persisted layer metadata snapshot when re-selecting a Halide layer in PS
    if (meta.savedSnapshot?.params) {
      const saved = meta.savedSnapshot.params;
      this.applyParams({
        ...saved,
        temperature: saved.temperature ?? 0,
        contrast: saved.contrast ?? 0,
        saturation: saved.saturation ?? 0,
        filmBorderEnabled: saved.filmBorderEnabled ?? false,
      });
      this.setToast(`已恢复上次参数: ${meta.savedSnapshot.stockName}`, 'info');
    } else {
      this.params = { ...this.params, ...nextPatch };
      this.drawer.update(this.params);
    }
  }

  private handleProxyImage(meta: DocumentMeta, image: ImageBufferInput): void {
    const prevMeta = this.docMeta;
    const isNewTarget =
      !prevMeta ||
      prevMeta.docId !== meta.docId ||
      prevMeta.activeLayerName !== meta.activeLayerName;

    if (isNewTarget) {
      this.handleDocMeta(meta);
    } else {
      this.docMeta = meta;
      this.updateDocReadout(meta);
    }

    this.proxyImage = image;
    this.engine.setSourceImage(image);
    this.viewport.setImageDimensions(image.width, image.height);
    this.renderNow();
  }

  private async handleRenderTile(req: TileRenderRequest): Promise<TileRenderResult> {
    const t0 = performance.now();
    const resolved = resolveRenderParams(getFilmStock(req.params.stockId), req.params);
    const buffer = this.engine.renderTileToBuffer(
      req.image,
      req.tileSpec,
      resolved,
      req.targetBitDepth,
      req.targetSampleMax,
    );
    const elapsedMs = Math.round(performance.now() - t0);

    // Re-bind proxy image after full-res tile export completes if single-shot,
    // or ensure preview stays valid once export stops.
    return {
      buffer,
      innerWidth: req.tileSpec.innerRect.width,
      innerHeight: req.tileSpec.innerRect.height,
      bitDepth: req.targetBitDepth,
      sampleMax: req.targetSampleMax,
      elapsedMs,
    };
  }

  private handleProgress(progress: ExportProgress): void {
    const running = progress.status === 'running';
    this.isExporting = running;
    this.primaryBtn.disabled = running;
    this.cancelBtn.style.display = running ? 'inline-flex' : 'none';
    this.brandLedEl.classList.toggle('active', !running);

    if (running || progress.status === 'completed') {
      this.progressBox.classList.add('visible');
      const pct =
        progress.totalTiles > 0
          ? Math.round((progress.completedTiles / progress.totalTiles) * 100)
          : 0;
      this.progressFill.style.width = `${pct}%`;
      if (progress.status === 'completed') {
        const doneMsg =
          this.adapter.mode === 'uxp' ? '已覆盖当前图层' : '导出完成';
        this.progressLabel.textContent = doneMsg;
        this.progressMeta.textContent = '100%';
        if (this.adapter.mode === 'uxp') {
          this.setToast(doneMsg, 'success');
        }
      } else {
        this.progressLabel.textContent =
          this.adapter.mode === 'uxp' ? '正在应用到当前图层…' : '正在导出…';
        this.progressMeta.textContent = `${pct}%`;
      }
    } else if (progress.status === 'cancelled') {
      this.progressBox.classList.remove('visible');
      this.setToast('已取消', 'info');
    } else if (progress.status === 'error') {
      this.progressBox.classList.remove('visible');
      this.setToast(progress.message || '处理出错', 'error');
    }

    // Restore live preview source texture in WebGLFilmEngine after tile export finishes
    if (!running && this.proxyImage) {
      this.engine.setSourceImage(this.proxyImage);
      this.renderNow();
    }
  }

  private handlePrimaryAction(): void {
    if (this.isExporting || !this.docMeta) return;
    const stock = getFilmStock(this.params.stockId);
    const layerName = this.docMeta.activeLayerName || `Halide · ${stock.name}`;
    void this.adapter.startExport({ ...this.params }, layerName);
  }

  private setStock(stockId: FilmStockId): void {
    this.params = { ...this.params, stockId };
    this.canisterBar.setSelected(stockId);
    this.drawer.update(this.params);
    this.scheduleRender(true);
  }

  private applyParams(next: Partial<DarkroomParams>): void {
    this.params = { ...this.params, ...next };
    this.canisterBar.setSelected(this.params.stockId);
    this.evDial.setValue(this.params.exposureEv);
    this.viewport.setFilmBorderEnabled(Boolean(this.params.filmBorderEnabled));
    this.drawer.update(this.params);
    this.scheduleRender(true);
  }

  private resetParams(): void {
    const keepInput = this.docMeta?.colorSpace ?? DEFAULT_DARKROOM_PARAMS.inputColorSpace;
    this.applyParams({
      ...createDefaultDarkroomParams(this.params.stockId),
      inputColorSpace: keepInput,
      outputColorSpace: keepInput,
    });
    this.setToast('已重置当前胶卷参数', 'info');
  }

  private setToast(message: string, kind: 'info' | 'success' | 'error' = 'info'): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.toggle('success', kind === 'success');
    this.toastEl.classList.toggle('error', kind === 'error');
  }

  private scheduleRender(forceHistogram = false): void {
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      this.renderFrame(forceHistogram);
    });
  }

  private renderNow(): HistogramData | null {
    return this.renderFrame(true);
  }

  private renderFrame(forceHistogram: boolean): HistogramData | null {
    if (!this.proxyImage) return null;

    const stock = getFilmStock(this.params.stockId);
    const resolved = resolveRenderParams(stock, this.params);
    const compareMode: 0 | 1 | 2 = this.compareOriginal ? 1 : this.splitEnabled ? 2 : 0;

    const t0 = performance.now();
    const hist = this.engine.renderPreviewToCanvas(resolved, {
      compareMode,
      splitPosition: this.splitPosition,
      matchSourceSize: true,
      forceHistogram,
    });
    this.lastRenderMs = performance.now() - t0;
    this.viewport.setRenderTimeMs(this.lastRenderMs);

    if (hist) {
      this.lastHistogram = hist;
      this.histogramPanel.update(hist);
    }
    return hist;
  }

  private resolveWithOverride(overrideParams?: Partial<DarkroomParams>): ResolvedRenderParams {
    const merged: DarkroomParams = { ...this.params, ...(overrideParams ?? {}) };
    return resolveRenderParams(getFilmStock(merged.stockId), merged);
  }

  private installDebugHook(): void {
    const restoreProxy = () => {
      if (this.proxyImage) {
        this.engine.setSourceImage(this.proxyImage);
      }
    };

    window.__HALIDE_LAB__ = {
      mode: this.adapter.mode,
      getCapabilities: () => this.engine.getCapabilities(),
      getState: () => ({
        docMeta: this.docMeta,
        params: { ...this.params },
        resolved: this.resolveWithOverride(),
        compareOriginal: this.compareOriginal,
        splitEnabled: this.splitEnabled,
        splitPosition: this.splitPosition,
        lastRenderMs: this.lastRenderMs,
        poolMemoryBytes: this.engine.getPoolMemoryBytes(),
        sourceInfo: this.engine.getSourceInfo(),
        histogram: this.lastHistogram
          ? {
              maxCount: this.lastHistogram.maxCount,
              pixelCount: this.lastHistogram.pixelCount,
              shoulderHighlightRatio: this.lastHistogram.shoulderHighlightRatio,
              shadowClipRatio: this.lastHistogram.shadowClipRatio,
              isShoulderCompressing: this.lastHistogram.isShoulderCompressing,
            }
          : null,
      }),
      getParams: () => ({ ...this.params }),
      setParams: (patch) => {
        this.applyParams(patch);
        this.renderNow();
      },
      setStock: (stockId) => {
        this.setStock(stockId);
        this.renderNow();
      },
      resetParams: () => {
        this.resetParams();
        this.renderNow();
      },
      setCompareOriginal: (active) => {
        this.viewport.setCompareOriginal(active);
        this.renderNow();
      },
      setSplitScreen: (enabled, position) => {
        this.viewport.setSplitScreen(enabled, position);
        this.renderNow();
      },
      setFilmBorderEnabled: (enabled) => {
        this.applyParams({ filmBorderEnabled: Boolean(enabled) });
        this.renderNow();
      },
      setGuideMode: (mode) => this.viewport.setGuideMode(mode),
      setDrawerSectionOpen: (section, open) => this.drawer.setSectionOpen(section, open),
      setAllDrawerSectionsOpen: (open) => this.drawer.setAllOpen(open),
      renderNow: () => this.renderNow(),
      loadSampleScene: async (width, height) => {
        await this.adapter.loadSampleScene?.(width, height);
      },
      resolveParams: (overrideParams) => this.resolveWithOverride(overrideParams),
      getEngine: () => this.engine,
      getTiledExporter: () => this.exporter,
      getHistogramAnalyzer: () => this.standaloneHistogram,
      getFullImage: () => this.adapter.getFullImage?.() ?? this.proxyImage,
      getStocks: () => FILM_STOCK_LIST,
      planTiles: (fullWidth, fullHeight, overrideParams, innerTileSize) =>
        this.exporter.plan(
          fullWidth,
          fullHeight,
          this.resolveWithOverride(overrideParams),
          innerTileSize,
        ),
      renderFullFrameToBuffer: (source, overrideParams, targetBitDepth, targetSampleMax) => {
        const out = this.engine.renderFullFrameToBuffer(
          source,
          this.resolveWithOverride(overrideParams),
          targetBitDepth,
          targetSampleMax,
        );
        restoreProxy();
        return out;
      },
      renderTileToBuffer: (tileImage, tileSpec, overrideParams, targetBitDepth, targetSampleMax) => {
        const out = this.engine.renderTileToBuffer(
          tileImage,
          tileSpec,
          this.resolveWithOverride(overrideParams),
          targetBitDepth,
          targetSampleMax,
        );
        restoreProxy();
        return out;
      },
      exportFullBufferSync: (
        source,
        overrideParams,
        innerTileSize,
        targetBitDepth,
        targetSampleMax,
      ) => {
        const result = this.exporter.exportFullBufferSync(
          source,
          this.resolveWithOverride(overrideParams),
          { innerTileSize, targetBitDepth, targetSampleMax },
        );
        restoreProxy();
        return result;
      },
      runTileComparisonTest: (source, overrideParams, innerTileSize = 192) => {
        const resolved = this.resolveWithOverride(overrideParams);
        const tiles = this.exporter.plan(source.width, source.height, resolved, innerTileSize);
        const fullBuf = this.engine.renderFullFrameToBuffer(source, resolved, 8, 255) as Uint8Array;
        const tiled = this.exporter.exportFullBufferSync(source, resolved, {
          innerTileSize,
          targetBitDepth: 8,
          targetSampleMax: 255,
        });
        const tiledBuf = tiled.data as Uint8Array;
        restoreProxy();

        const w = source.width;
        const h = source.height;

        // Collect all interior tile boundary coordinates
        const vBounds = new Set<number>();
        const hBounds = new Set<number>();
        for (const t of tiles) {
          if (t.innerRect.left > 0) vBounds.add(t.innerRect.left);
          if (t.innerRect.top > 0) hBounds.add(t.innerRect.top);
        }

        let maxAbsDiff = 0;
        let sumAbsDiff = 0;
        let totalSamples = 0;

        let seamMax = 0;
        let seamSum = 0;
        let seamCount = 0;
        let interiorSum = 0;
        let interiorCount = 0;

        for (let y = 0; y < h; y++) {
          let nearH = false;
          for (const hb of hBounds) {
            if (Math.abs(y - hb) <= 2) {
              nearH = true;
              break;
            }
          }
          for (let x = 0; x < w; x++) {
            let nearV = false;
            for (const vb of vBounds) {
              if (Math.abs(x - vb) <= 2) {
                nearV = true;
                break;
              }
            }
            const isSeam = nearH || nearV;
            const idx = (y * w + x) * 4;
            for (let c = 0; c < 3; c++) {
              const d = Math.abs(fullBuf[idx + c] - tiledBuf[idx + c]);
              if (d > maxAbsDiff) maxAbsDiff = d;
              sumAbsDiff += d;
              totalSamples++;
              if (isSeam) {
                if (d > seamMax) seamMax = d;
                seamSum += d;
                seamCount++;
              } else {
                interiorSum += d;
                interiorCount++;
              }
            }
          }
        }

        return {
          width: w,
          height: h,
          tileCount: tiled.tileCount,
          maxAbsDiff,
          meanAbsDiff: sumAbsDiff / Math.max(1, totalSamples),
          seamBoundaryMaxDiff: seamMax,
          seamBoundaryMeanDiff: seamSum / Math.max(1, seamCount),
          interiorMeanDiff: interiorSum / Math.max(1, interiorCount),
        };
      },
    };
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const mount = document.getElementById('app');
if (mount) {
  new HalideDarkroomApp(mount);
} else {
  console.error('[Halide Darkroom] Missing #app root element.');
}
