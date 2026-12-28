import {
  BinaryChunkAssembler,
  bytesToPixelBuffer,
  createTransferId,
  encodeBinaryChunks,
  isProtocolMessage,
  type HostToWebViewMessage,
  type WebViewToHostMessage,
} from '../../shared/protocol';
import type {
  DarkroomParams,
  EngineCapabilities,
  ImageBufferInput,
} from '../../shared/types';
import type { TransportAdapter, TransportCallbacks } from './TransportAdapter';

interface UxpHostGlobal {
  postMessage: (message: unknown) => void;
}

declare global {
  interface Window {
    uxpHost?: UxpHostGlobal;
  }
}

type PendingProxyMeta = Extract<HostToWebViewMessage, { type: 'PROXY_IMAGE' }>;
type PendingTileMeta = Extract<HostToWebViewMessage, { type: 'RENDER_TILE_REQ' }>;

export function isUxpWebViewEnvironment(): boolean {
  if (typeof window !== 'undefined' && typeof window.uxpHost?.postMessage === 'function') {
    return true;
  }
  if (typeof document !== 'undefined') {
    return document.documentElement?.getAttribute('data-halide-mode') === 'uxp';
  }
  return false;
}

/**
 * Bridge adapter for Adobe Photoshop UXP `<webview>` panels.
 * Speaks chunked Base64 binary transfers + typed control signals over
 * `window.uxpHost.postMessage` and `window.addEventListener('message')`.
 */
export class UxpWebViewAdapter implements TransportAdapter {
  readonly mode = 'uxp' as const;
  readonly primaryActionLabel = '应用到当前图层';

  private callbacks: TransportCallbacks | null = null;
  private readonly assembler = new BinaryChunkAssembler();
  private readonly completedBuffers = new Map<string, Uint8Array>();
  private readonly pendingProxy = new Map<string, PendingProxyMeta>();
  private readonly pendingTiles = new Map<string, PendingTileMeta>();
  private activeJobId: string | null = null;
  private activeExportParams: DarkroomParams | null = null;
  private readonly onMessageBound: (event: MessageEvent) => void;
  private disposed = false;

  constructor() {
    this.onMessageBound = (event) => this.handleMessageEvent(event);
  }

  connect(capabilities: EngineCapabilities, callbacks: TransportCallbacks): void {
    this.callbacks = callbacks;
    window.addEventListener('message', this.onMessageBound);

    this.postToHost({ type: 'READY', capabilities });
    this.callbacks.onStatus('已连接 Photoshop，等待打开图像…', 'info');
    this.requestProxy();
  }

  requestProxy(): void {
    this.postToHost({ type: 'REQUEST_PROXY', maxLongEdge: 1600 });
  }

  async startExport(params: DarkroomParams, targetLayerName: string): Promise<void> {
    const jobId = createTransferId('export');
    this.activeJobId = jobId;
    this.activeExportParams = { ...params };
    this.callbacks?.onProgress({
      jobId,
      completedTiles: 0,
      totalTiles: 1,
      elapsedMs: 0,
      status: 'running',
      message: '正在应用到当前图层…',
    });
    this.postToHost({
      type: 'START_RENDER_EXPORT',
      jobId,
      params: { ...params },
      targetLayerName,
    });
  }

  cancelExport(): void {
    if (!this.activeJobId) return;
    this.postToHost({ type: 'CANCEL_EXPORT', jobId: this.activeJobId });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('message', this.onMessageBound);
    this.assembler.clear();
    this.completedBuffers.clear();
    this.pendingProxy.clear();
    this.pendingTiles.clear();
    this.activeJobId = null;
    this.activeExportParams = null;
    this.callbacks = null;
  }

  private postToHost(message: WebViewToHostMessage): void {
    const host = window.uxpHost;
    if (host && typeof host.postMessage === 'function') {
      host.postMessage(message);
    } else if (window.parent && window.parent !== window) {
      window.parent.postMessage(message, '*');
    } else {
      console.warn('[Halide UXP WebView] uxpHost.postMessage unavailable for:', message.type);
    }
  }

  private handleMessageEvent(event: MessageEvent): void {
    if (this.disposed) return;
    const raw = event.data;
    if (!isProtocolMessage(raw)) return;
    const msg = raw as HostToWebViewMessage;

    switch (msg.type) {
      case 'BINARY_CHUNK': {
        try {
          const assembled = this.assembler.push(msg);
          if (assembled) {
            this.completedBuffers.set(msg.transferId, assembled);
            this.tryDispatchTransfer(msg.transferId);
          }
        } catch (err) {
          const text = err instanceof Error ? err.message : String(err);
          this.callbacks?.onStatus(`图像传输失败: ${text}`, 'error');
        }
        break;
      }

      case 'DOC_META': {
        this.callbacks?.onDocMeta(msg.meta);
        if (!msg.meta) {
          this.callbacks?.onStatus('未检测到打开的 RGB 文档', 'info');
        }
        break;
      }

      case 'PROXY_IMAGE': {
        this.pendingProxy.set(msg.transferId, msg);
        this.tryDispatchTransfer(msg.transferId);
        break;
      }

      case 'RENDER_TILE_REQ': {
        this.pendingTiles.set(msg.transferId, msg);
        this.tryDispatchTransfer(msg.transferId);
        break;
      }

      case 'EXPORT_PROGRESS': {
        if (
          msg.progress.status === 'completed' ||
          msg.progress.status === 'cancelled' ||
          msg.progress.status === 'error'
        ) {
          this.activeJobId = null;
          this.activeExportParams = null;
        }
        this.callbacks?.onProgress(msg.progress);
        break;
      }

      case 'HOST_ERROR': {
        if (msg.jobId && msg.jobId === this.activeJobId) {
          this.activeJobId = null;
          this.activeExportParams = null;
        }
        this.callbacks?.onStatus(msg.message, 'error');
        break;
      }

      default:
        break;
    }
  }

  private tryDispatchTransfer(transferId: string): void {
    const buffer = this.completedBuffers.get(transferId);
    if (!buffer) return;

    const proxyMeta = this.pendingProxy.get(transferId);
    if (proxyMeta) {
      this.completedBuffers.delete(transferId);
      this.pendingProxy.delete(transferId);
      try {
        const pixelData = bytesToPixelBuffer(buffer, proxyMeta.bitDepth);
        const image: ImageBufferInput = {
          width: proxyMeta.proxyWidth,
          height: proxyMeta.proxyHeight,
          bitDepth: proxyMeta.bitDepth,
          sampleMax: proxyMeta.sampleMax,
          colorSpace: proxyMeta.meta.colorSpace,
          channels: 4,
          data: pixelData,
        };
        this.callbacks?.onProxyImage(proxyMeta.meta, image);
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        this.callbacks?.onStatus(`图像载入失败: ${text}`, 'error');
      }
      return;
    }

    const tileMeta = this.pendingTiles.get(transferId);
    if (tileMeta) {
      this.completedBuffers.delete(transferId);
      this.pendingTiles.delete(transferId);
      void this.processTileRequest(tileMeta, buffer);
    }
  }

  private async processTileRequest(
    tileMeta: PendingTileMeta,
    rawBytes: Uint8Array,
  ): Promise<void> {
    if (!this.callbacks) return;
    try {
      const pixelData = bytesToPixelBuffer(rawBytes, tileMeta.bitDepth);
      const image: ImageBufferInput = {
        width: tileMeta.tileSpec.paddedRect.width,
        height: tileMeta.tileSpec.paddedRect.height,
        bitDepth: tileMeta.bitDepth,
        sampleMax: tileMeta.sampleMax,
        colorSpace: tileMeta.colorSpace,
        channels: 4,
        data: pixelData,
      };

      const effectiveParams: DarkroomParams = {
        ...tileMeta.params,
        ...(this.activeExportParams ?? {}),
      };

      const result = await this.callbacks.onRenderTile({
        jobId: tileMeta.jobId,
        tileIndex: tileMeta.tileIndex,
        totalTiles: tileMeta.totalTiles,
        tileSpec: tileMeta.tileSpec,
        image,
        params: effectiveParams,
        targetBitDepth: tileMeta.bitDepth,
        targetSampleMax: tileMeta.sampleMax,
      });

      const outTransferId = createTransferId(`tile-${tileMeta.tileIndex}`);
      const chunks = encodeBinaryChunks(outTransferId, result.buffer);
      for (const chunk of chunks) {
        this.postToHost(chunk);
      }

      this.postToHost({
        type: 'RENDER_TILE_RES',
        jobId: tileMeta.jobId,
        tileIndex: tileMeta.tileIndex,
        innerWidth: result.innerWidth,
        innerHeight: result.innerHeight,
        bitDepth: result.bitDepth,
        sampleMax: result.sampleMax,
        transferId: outTransferId,
        elapsedMs: result.elapsedMs,
      });
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      this.postToHost({
        type: 'RENDER_TILE_ERR',
        jobId: tileMeta.jobId,
        tileIndex: tileMeta.tileIndex,
        error: errorMsg,
      });
      this.callbacks.onStatus(`处理失败: ${errorMsg}`, 'error');
    }
  }
}
