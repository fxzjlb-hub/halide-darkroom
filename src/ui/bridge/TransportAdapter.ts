import type {
  BitDepth,
  ColorSpaceId,
  DarkroomParams,
  DocumentMeta,
  EngineCapabilities,
  ExportProgress,
  ImageBufferInput,
  SampleMax,
  TileSpec,
} from '../../shared/types';

export type TransportMode = 'lab' | 'uxp';

export interface TileRenderRequest {
  jobId: string;
  tileIndex: number;
  totalTiles: number;
  tileSpec: TileSpec;
  image: ImageBufferInput;
  params: DarkroomParams;
  targetBitDepth: BitDepth;
  targetSampleMax: SampleMax;
}

export interface TileRenderResult {
  buffer: Uint8Array | Uint16Array;
  innerWidth: number;
  innerHeight: number;
  bitDepth: BitDepth;
  sampleMax: SampleMax;
  elapsedMs: number;
}

export interface TransportCallbacks {
  onDocMeta: (meta: DocumentMeta | null) => void;
  onProxyImage: (meta: DocumentMeta, image: ImageBufferInput) => void;
  onRenderTile: (req: TileRenderRequest) => Promise<TileRenderResult>;
  onProgress: (progress: ExportProgress) => void;
  onStatus: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

/**
 * Dual-mode transport abstraction unifying Standalone Browser Lab and Photoshop
 * UXP `<webview>` host communication behind a single UI contract.
 */
export interface TransportAdapter {
  readonly mode: TransportMode;
  readonly primaryActionLabel: string;
  connect(capabilities: EngineCapabilities, callbacks: TransportCallbacks): void;
  requestProxy(): void;
  loadFile?(file: File): Promise<void>;
  loadSampleScene?(width?: number, height?: number): Promise<void>;
  startExport(params: DarkroomParams, targetLayerName: string): Promise<void>;
  cancelExport(): void;
  getFullImage?(): ImageBufferInput | null;
  getColorSpace?(): ColorSpaceId;
  dispose(): void;
}
