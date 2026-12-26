/**
 * Halide Darkroom — Adobe Photoshop UXP Host Entrypoint
 *
 * Bridges the Photoshop document/imaging runtime with the embedded WebGL2 `<webview>`
 * darkroom panel using the strongly typed chunked protocol in `src/shared/protocol.ts`.
 *
 * Responsibilities:
 * 1. Register UXP panel lifecycle (`entrypoints.setup`).
 * 2. Route WebView <-> Host control messages and chunked Base64 binary transfers.
 * 3. Listen to Photoshop document/layer notifications (`select`, `open`, `close`, `make`)
 *    to refresh preview proxies and restore saved `LayerSnapshotMetadata`.
 * 4. Orchestrate streaming tile-by-tile full-resolution export inside a single
 *    `core.executeAsModal` transaction with progress updates, history suspension,
 *    and clean cancellation/cleanup.
 */

import { action, core, type ExecutionContext } from 'photoshop';
import { entrypoints } from 'uxp';
import {
  BinaryChunkAssembler,
  bytesToPixelBuffer,
  createTransferId,
  encodeBinaryChunks,
  isProtocolMessage,
  type HostToWebViewMessage,
  type WebViewToHostMessage,
} from '../shared/protocol';
import { planTilesForParams } from '../shared/tiling';
import type {
  DarkroomParams,
  EngineCapabilities,
  ExportProgress,
  LayerSnapshotMetadata,
  TileSpec,
} from '../shared/types';
import { getFilmStock, resolveRenderParams } from '../stocks';
import {
  assertEditablePixelLayer,
  assertRgbDocument,
  buildDocumentMeta,
  createTempScratchLayer,
  deleteLayerById,
  fetchPreviewProxy,
  getActiveDocument,
  MODAL_COMMAND_NAME,
  readPaddedTile,
  resolveDocumentBitDepth,
  selectLayerById,
  writeInnerTile,
} from './psImaging';
import { createLayerSnapshot, readLayerSnapshot, writeLayerSnapshot } from './psMetadata';

const WATCHED_PS_EVENTS = ['select', 'open', 'close', 'make'];
const DEFAULT_PROXY_MAX_EDGE = 1600;

interface PendingTileRequest {
  jobId: string;
  tileIndex: number;
  transferId?: string;
  resolve: (buffer: Uint8Array | Uint16Array) => void;
  reject: (err: Error) => void;
}

interface ExportJobState {
  jobId: string;
  cancelled: boolean;
  startMs: number;
}

// ---- Runtime State ----------------------------------------------------------

let webviewEl: UxpWebViewElement | null = null;
let loadingOverlayEl: HTMLElement | null = null;
let loadingStatusEl: HTMLElement | null = null;
let webviewReady = false;
let engineCapabilities: EngineCapabilities | null = null;
let lastDocId: number | null = null;
let lastActiveLayerId: number | null = null;
let lastProxyMaxEdge = DEFAULT_PROXY_MAX_EDGE;
let notificationDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let listenersAttached = false;
let activeJob: ExportJobState | null = null;
let pendingTile: PendingTileRequest | null = null;

const chunkAssembler = new BinaryChunkAssembler();

// ---- UI Fallback Helpers ----------------------------------------------------

function setOverlayStatus(text: string, isError = false): void {
  if (loadingStatusEl) {
    loadingStatusEl.textContent = text;
    if (isError) {
      loadingStatusEl.classList.add('is-error');
    } else {
      loadingStatusEl.classList.remove('is-error');
    }
  }
}

function hideOverlay(): void {
  if (loadingOverlayEl) {
    loadingOverlayEl.classList.add('is-hidden');
  }
}

// ---- WebView Messaging Helpers ----------------------------------------------

function postToWebView(message: HostToWebViewMessage): void {
  if (!webviewEl) {
    return;
  }
  try {
    webviewEl.postMessage(message);
  } catch (err) {
    console.error('[HalideHost] postMessage failed:', err);
  }
}

function emitExportProgress(progress: ExportProgress): void {
  postToWebView({
    type: 'EXPORT_PROGRESS',
    progress,
  });
}

function emitHostError(message: string, jobId?: string): void {
  postToWebView({
    type: 'HOST_ERROR',
    message,
    jobId,
  });
}

function sendBinaryChunks(
  transferId: string,
  buffer: Uint8Array | Uint16Array | Float32Array,
): void {
  const chunks = encodeBinaryChunks(transferId, buffer);
  for (let i = 0; i < chunks.length; i++) {
    postToWebView(chunks[i]);
  }
}

// ---- Document & Snapshot Sync -----------------------------------------------

async function readActiveLayerSnapshot(): Promise<LayerSnapshotMetadata | null> {
  const doc = getActiveDocument();
  const activeLayer = doc?.activeLayers?.[0];
  if (!activeLayer) {
    return null;
  }
  return readLayerSnapshot(activeLayer.id);
}

async function sendProxyForActiveDocument(maxLongEdge = lastProxyMaxEdge): Promise<void> {
  lastProxyMaxEdge = maxLongEdge;

  const doc = getActiveDocument();
  if (!doc) {
    lastDocId = null;
    lastActiveLayerId = null;
    postToWebView({ type: 'DOC_META', meta: null });
    return;
  }

  try {
    const savedSnapshot = await readActiveLayerSnapshot();
    const proxy = await fetchPreviewProxy(maxLongEdge, savedSnapshot);
    if (!proxy) {
      postToWebView({ type: 'DOC_META', meta: null });
      return;
    }

    lastDocId = proxy.meta.docId;
    lastActiveLayerId = doc.activeLayers?.[0]?.id ?? null;

    const transferId = createTransferId('proxy');
    sendBinaryChunks(transferId, proxy.data);

    postToWebView({
      type: 'PROXY_IMAGE',
      meta: proxy.meta,
      proxyWidth: proxy.width,
      proxyHeight: proxy.height,
      bitDepth: proxy.bitDepth,
      sampleMax: proxy.sampleMax,
      transferId,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[HalideHost] Proxy fetch failed:', msg);
    emitHostError(msg);
  }
}

async function syncMetadataOnSelectionChange(): Promise<void> {
  if (!webviewReady || activeJob) {
    return;
  }

  const doc = getActiveDocument();
  if (!doc) {
    if (lastDocId !== null) {
      lastDocId = null;
      lastActiveLayerId = null;
      postToWebView({ type: 'DOC_META', meta: null });
    }
    return;
  }

  const currentLayerId = doc.activeLayers?.[0]?.id ?? null;
  if (doc.id !== lastDocId) {
    await sendProxyForActiveDocument(lastProxyMaxEdge);
    return;
  }

  if (currentLayerId !== lastActiveLayerId) {
    lastActiveLayerId = currentLayerId;
    try {
      const savedSnapshot = await readActiveLayerSnapshot();
      const meta = buildDocumentMeta(doc, savedSnapshot);
      postToWebView({ type: 'DOC_META', meta });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      emitHostError(msg);
    }
  }
}

function handlePsNotification(event: string): void {
  if (!webviewReady || activeJob) {
    return;
  }
  if (
    event !== 'select' &&
    event !== 'open' &&
    event !== 'close' &&
    event !== 'make'
  ) {
    return;
  }

  if (notificationDebounceTimer !== null) {
    clearTimeout(notificationDebounceTimer);
  }
  notificationDebounceTimer = setTimeout(() => {
    notificationDebounceTimer = null;
    void syncMetadataOnSelectionChange();
  }, 180);
}

async function attachPsListeners(): Promise<void> {
  if (listenersAttached) {
    return;
  }
  try {
    await action.addNotificationListener(WATCHED_PS_EVENTS, handlePsNotification);
    listenersAttached = true;
  } catch (err) {
    console.warn('[HalideHost] Failed to attach PS notification listeners:', err);
  }
}

async function detachPsListeners(): Promise<void> {
  if (!listenersAttached) {
    return;
  }
  try {
    await action.removeNotificationListener(WATCHED_PS_EVENTS, handlePsNotification);
  } catch {
    // Non-fatal during teardown
  } finally {
    listenersAttached = false;
  }
}

// ---- Streaming Tiled Export -------------------------------------------------

function requestRenderedTileFromWebView(
  jobId: string,
  tileIndex: number,
  totalTiles: number,
  tileSpec: TileSpec,
  tileData: Uint8Array | Uint16Array,
  bitDepth: 8 | 16,
  sampleMax: 255 | 32768 | 65535,
  colorSpace: DarkroomParams['inputColorSpace'],
  params: DarkroomParams,
): Promise<Uint8Array | Uint16Array> {
  const transferId = createTransferId(`tile-req-${tileIndex}`);

  return new Promise<Uint8Array | Uint16Array>((resolve, reject) => {
    if (pendingTile) {
      pendingTile.reject(new Error('Previous tile request was superseded.'));
      pendingTile = null;
    }

    pendingTile = {
      jobId,
      tileIndex,
      resolve,
      reject,
    };

    try {
      sendBinaryChunks(transferId, tileData);
      postToWebView({
        type: 'RENDER_TILE_REQ',
        jobId,
        tileIndex,
        totalTiles,
        tileSpec,
        bitDepth,
        sampleMax,
        colorSpace,
        params,
        transferId,
      });
    } catch (err) {
      pendingTile = null;
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function cancelActiveExport(jobId?: string): void {
  if (!activeJob) {
    return;
  }
  if (jobId && activeJob.jobId !== jobId) {
    return;
  }
  activeJob.cancelled = true;
  if (pendingTile && pendingTile.jobId === activeJob.jobId) {
    const req = pendingTile;
    pendingTile = null;
    req.reject(new Error('EXPORT_CANCELLED'));
  }
  chunkAssembler.clear();
}

async function runStreamingTiledExport(
  jobId: string,
  params: DarkroomParams,
  _targetLayerName: string,
): Promise<void> {
  if (activeJob) {
    emitHostError('已有正在进行的渲染任务，请等待完成或先取消。', jobId);
    return;
  }

  const doc = getActiveDocument();
  if (!doc) {
    emitHostError('请先在 Photoshop 中打开一张 RGB 图像文档。', jobId);
    emitExportProgress({
      jobId,
      completedTiles: 0,
      totalTiles: 0,
      elapsedMs: 0,
      status: 'error',
      message: '未找到活动文档',
    });
    return;
  }

  let targetLayerId: number;
  let targetLayerName: string;
  try {
    assertRgbDocument(doc);
    resolveDocumentBitDepth(doc);
    const activeLayer = assertEditablePixelLayer(doc);
    targetLayerId = activeLayer.id;
    targetLayerName = activeLayer.name;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emitHostError(msg, jobId);
    emitExportProgress({
      jobId,
      completedTiles: 0,
      totalTiles: 0,
      elapsedMs: 0,
      status: 'error',
      message: msg,
    });
    return;
  }

  const meta = buildDocumentMeta(doc);
  const stock = getFilmStock(params.stockId);
  const resolved = resolveRenderParams(stock, {
    ...params,
    inputColorSpace: meta.colorSpace,
  });

  const maxTexSize = Math.min(
    4096,
    engineCapabilities?.maxTextureSize && engineCapabilities.maxTextureSize > 0
      ? engineCapabilities.maxTextureSize
      : 4096,
  );

  const tiles = planTilesForParams(meta.width, meta.height, resolved, {
    innerTileSize: 1024,
    maxTextureSize: maxTexSize,
  });

  const job: ExportJobState = {
    jobId,
    cancelled: false,
    startMs: Date.now(),
  };
  activeJob = job;

  emitExportProgress({
    jobId,
    completedTiles: 0,
    totalTiles: tiles.length,
    elapsedMs: 0,
    status: 'running',
    message: `正在处理当前图层「${targetLayerName}」...`,
  });

  try {
    await core.executeAsModal(
      async (executionContext: ExecutionContext) => {
        let suspensionId: unknown = null;
        let tempLayerId: number | null = null;
        let committed = false;

        executionContext.onCancel = () => {
          cancelActiveExport(jobId);
        };

        try {
          suspensionId = await executionContext.hostControl.suspendHistory({
            documentID: doc.id,
            name: `${MODAL_COMMAND_NAME} (${stock.name})`,
          });

          // Stage all rendered output into a hidden temporary scratch layer so that
          // every padded read from `targetLayerId` sees 100% untouched original pixels.
          const tempLayer = await createTempScratchLayer(doc);
          tempLayerId = tempLayer.id;

          const effectiveParams: DarkroomParams = {
            ...params,
            inputColorSpace: meta.colorSpace,
          };

          // Phase 1: Render padded tiles from activeLayer -> write inner tiles to tempLayer
          for (let i = 0; i < tiles.length; i++) {
            if (executionContext.isCancelled || job.cancelled) {
              throw new Error('EXPORT_CANCELLED');
            }

            const tile = tiles[i];
            executionContext.reportProgress({
              commandName: `Halide Darkroom: 正在渲染 ${i + 1}/${tiles.length}`,
              value: (i / tiles.length) * 0.85,
            });

            const sourceTile = await readPaddedTile(
              doc,
              tile.paddedRect,
              meta.bitDepth,
              targetLayerId,
            );

            if (executionContext.isCancelled || job.cancelled) {
              throw new Error('EXPORT_CANCELLED');
            }

            const renderedInner = await requestRenderedTileFromWebView(
              jobId,
              tile.index,
              tiles.length,
              tile,
              sourceTile.data,
              meta.bitDepth,
              meta.sampleMax,
              meta.colorSpace,
              effectiveParams,
            );

            if (executionContext.isCancelled || job.cancelled) {
              throw new Error('EXPORT_CANCELLED');
            }

            await writeInnerTile(doc, tempLayerId, tile.innerRect, renderedInner, meta.bitDepth);

            const completed = i + 1;
            const elapsedMs = Date.now() - job.startMs;
            executionContext.reportProgress({
              commandName: `Halide Darkroom: 正在渲染 ${completed}/${tiles.length}`,
              value: (completed / tiles.length) * 0.85,
            });

            if (completed < tiles.length) {
              emitExportProgress({
                jobId,
                completedTiles: completed,
                totalTiles: tiles.length,
                elapsedMs,
                status: 'running',
              });
            }
          }

          // Phase 2: All tiles succeeded — atomically overwrite targetLayerId tile-by-tile
          // from tempLayerId using exact innerRect bounds (zero overlap padding).
          for (let i = 0; i < tiles.length; i++) {
            if (executionContext.isCancelled || job.cancelled) {
              throw new Error('EXPORT_CANCELLED');
            }
            const tile = tiles[i];
            executionContext.reportProgress({
              commandName: `Halide Darkroom: 正在写入当前图层 ${i + 1}/${tiles.length}`,
              value: 0.85 + (i / tiles.length) * 0.15,
            });
            const staged = await readPaddedTile(
              doc,
              tile.innerRect,
              meta.bitDepth,
              tempLayerId,
            );
            await writeInnerTile(doc, targetLayerId, tile.innerRect, staged.data, meta.bitDepth);
          }

          // Phase 3: Remove scratch layer, keep targetLayer selected, save recipe snapshot
          await deleteLayerById(doc.id, tempLayerId);
          tempLayerId = null;
          await selectLayerById(doc.id, targetLayerId);

          const snapshot = createLayerSnapshot({
            ...params,
            inputColorSpace: meta.colorSpace,
          });
          await writeLayerSnapshot(targetLayerId, snapshot);

          committed = true;
          lastActiveLayerId = targetLayerId;

          emitExportProgress({
            jobId,
            completedTiles: tiles.length,
            totalTiles: tiles.length,
            elapsedMs: Date.now() - job.startMs,
            status: 'completed',
            message: `已应用到当前图层「${targetLayerName}」`,
          });
        } catch (err) {
          const isCancelled =
            job.cancelled ||
            executionContext.isCancelled ||
            (err instanceof Error && err.message === 'EXPORT_CANCELLED');

          if (tempLayerId !== null) {
            await deleteLayerById(doc.id, tempLayerId);
            tempLayerId = null;
          }
          await selectLayerById(doc.id, targetLayerId);

          if (isCancelled) {
            throw new Error('EXPORT_CANCELLED');
          }
          throw err;
        } finally {
          if (suspensionId !== null) {
            try {
              await executionContext.hostControl.resumeHistory(suspensionId, committed);
            } catch {
              // Ignore history resume error on forced close
            }
          }
        }
      },
      { commandName: MODAL_COMMAND_NAME },
    );
  } catch (err) {
    const elapsedMs = Date.now() - job.startMs;
    const isCancelled =
      job.cancelled || (err instanceof Error && err.message === 'EXPORT_CANCELLED');

    if (isCancelled) {
      emitExportProgress({
        jobId,
        completedTiles: 0,
        totalTiles: tiles.length,
        elapsedMs,
        status: 'cancelled',
        message: '已取消应用，当前图层未修改',
      });
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[HalideHost] Export failed:', msg);
      emitExportProgress({
        jobId,
        completedTiles: 0,
        totalTiles: tiles.length,
        elapsedMs,
        status: 'error',
        message: msg,
      });
      emitHostError(msg, jobId);
    }
  } finally {
    if (activeJob?.jobId === jobId) {
      activeJob = null;
    }
    if (pendingTile?.jobId === jobId) {
      pendingTile = null;
    }
    chunkAssembler.clear();
  }
}

// ---- Incoming WebView Message Router ----------------------------------------

const completedTransfers = new Map<string, Uint8Array>();

function handleWebViewMessage(raw: unknown): void {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
  }

  if (!isProtocolMessage(parsed)) {
    return;
  }

  const msg = parsed as WebViewToHostMessage;

  switch (msg.type) {
    case 'READY': {
      webviewReady = true;
      engineCapabilities = msg.capabilities;
      hideOverlay();
      void attachPsListeners();
      if (!msg.capabilities.webgl2) {
        emitHostError('当前环境不支持图形加速，无法启动 Halide Darkroom。');
        return;
      }
      void sendProxyForActiveDocument(lastProxyMaxEdge);
      break;
    }

    case 'REQUEST_PROXY': {
      void sendProxyForActiveDocument(msg.maxLongEdge || DEFAULT_PROXY_MAX_EDGE);
      break;
    }

    case 'START_RENDER_EXPORT': {
      void runStreamingTiledExport(msg.jobId, msg.params, msg.targetLayerName);
      break;
    }

    case 'CANCEL_EXPORT': {
      cancelActiveExport(msg.jobId);
      break;
    }

    case 'BINARY_CHUNK': {
      try {
        const assembled = chunkAssembler.push(msg);
        if (assembled !== null) {
          completedTransfers.set(msg.transferId, assembled);
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (pendingTile) {
          const req = pendingTile;
          pendingTile = null;
          req.reject(new Error(errMsg));
        }
      }
      break;
    }

    case 'RENDER_TILE_RES': {
      if (!pendingTile || pendingTile.jobId !== msg.jobId || pendingTile.tileIndex !== msg.tileIndex) {
        completedTransfers.delete(msg.transferId);
        return;
      }

      const rawBytes = completedTransfers.get(msg.transferId);
      completedTransfers.delete(msg.transferId);

      const req = pendingTile;
      pendingTile = null;

      if (!rawBytes) {
        req.reject(new Error(`Missing pixel payload for tile #${msg.tileIndex} (${msg.transferId})`));
        return;
      }

      try {
        const typed = bytesToPixelBuffer(rawBytes, msg.bitDepth);
        req.resolve(typed);
      } catch (err) {
        req.reject(err instanceof Error ? err : new Error(String(err)));
      }
      break;
    }

    case 'RENDER_TILE_ERR': {
      if (pendingTile && pendingTile.jobId === msg.jobId && pendingTile.tileIndex === msg.tileIndex) {
        const req = pendingTile;
        pendingTile = null;
        req.reject(new Error(msg.error || `Tile #${msg.tileIndex} failed in WebView`));
      }
      break;
    }

    default:
      break;
  }
}

// ---- WebView Binding & UXP Lifecycle ----------------------------------------

function bindWebView(): void {
  webviewEl = document.getElementById('darkroom-webview') as UxpWebViewElement | null;
  loadingOverlayEl = document.getElementById('uxp-loading-overlay');
  loadingStatusEl = document.getElementById('uxp-loading-status');

  if (!webviewEl) {
    setOverlayStatus('ERROR: #darkroom-webview NOT FOUND IN PANEL HTML', true);
    return;
  }

  webviewEl.addEventListener('message', (ev: UxpWebViewMessageEvent) => {
    handleWebViewMessage(ev.message);
  });

  webviewEl.addEventListener('loaderror', (ev) => {
    const detail = ev.message || 'Unable to load webview/index.html';
    setOverlayStatus(`WEBVIEW LOAD ERROR: ${detail}`, true);
    console.error('[HalideHost] WebView loaderror:', ev);
  });

  // Safety note: keep overlay visible until WebView posts READY
  webviewEl.addEventListener('loadstop', () => {
    if (!webviewReady) {
      setOverlayStatus('正在加载暗房界面...');
    }
  });
}

function init(): void {
  bindWebView();

  entrypoints.setup({
    panels: {
      halideDarkroomPanel: {
        show() {
          if (webviewReady) {
            void syncMetadataOnSelectionChange();
          }
        },
        hide() {
          // Keep state warm while docked/hidden
        },
        destroy() {
          cancelActiveExport();
          if (notificationDebounceTimer !== null) {
            clearTimeout(notificationDebounceTimer);
            notificationDebounceTimer = null;
          }
          void detachPsListeners();
          completedTransfers.clear();
          chunkAssembler.clear();
        },
      },
    },
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
