import type {
  BitDepth,
  ColorSpaceId,
  DarkroomParams,
  DocumentMeta,
  EngineCapabilities,
  ExportProgress,
  SampleMax,
  TileSpec,
} from './types';

/**
 * 768 KiB raw bytes -> 1,048,576 Base64 characters (<= 1.2 MB safe UXP postMessage ceiling).
 */
export const CHUNK_RAW_BYTES = 768 * 1024;
export const MAX_BASE64_CHUNK_CHARS = 1_200_000;

export interface BinaryChunkMessage {
  type: 'BINARY_CHUNK';
  transferId: string;
  chunkIndex: number;
  totalChunks: number;
  totalBytes: number;
  encoding: 'base64';
  data: string;
}

export type WebViewToHostMessage =
  | {
      type: 'READY';
      capabilities: EngineCapabilities;
    }
  | {
      type: 'REQUEST_PROXY';
      maxLongEdge: number;
    }
  | {
      type: 'START_RENDER_EXPORT';
      jobId: string;
      params: DarkroomParams;
      targetLayerName: string;
    }
  | {
      type: 'CANCEL_EXPORT';
      jobId: string;
    }
  | {
      type: 'RENDER_TILE_RES';
      jobId: string;
      tileIndex: number;
      innerWidth: number;
      innerHeight: number;
      bitDepth: BitDepth;
      sampleMax: SampleMax;
      transferId: string;
      elapsedMs: number;
    }
  | {
      type: 'RENDER_TILE_ERR';
      jobId: string;
      tileIndex: number;
      error: string;
    }
  | BinaryChunkMessage;

export type HostToWebViewMessage =
  | {
      type: 'DOC_META';
      meta: DocumentMeta | null;
    }
  | {
      type: 'PROXY_IMAGE';
      meta: DocumentMeta;
      proxyWidth: number;
      proxyHeight: number;
      bitDepth: BitDepth;
      sampleMax: SampleMax;
      transferId: string;
    }
  | {
      type: 'RENDER_TILE_REQ';
      jobId: string;
      tileIndex: number;
      totalTiles: number;
      tileSpec: TileSpec;
      bitDepth: BitDepth;
      sampleMax: SampleMax;
      colorSpace: ColorSpaceId;
      params: DarkroomParams;
      transferId: string;
    }
  | {
      type: 'EXPORT_PROGRESS';
      progress: ExportProgress;
    }
  | {
      type: 'HOST_ERROR';
      message: string;
      jobId?: string;
    }
  | BinaryChunkMessage;

export type ProtocolMessage = WebViewToHostMessage | HostToWebViewMessage;

const B64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const B64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_ALPHABET.length; i++) {
  B64_LOOKUP[B64_ALPHABET.charCodeAt(i)] = i;
}

/**
 * Pure-JS Base64 encoder that works identically in Browser WebView and Photoshop UXP JS runtime
 * without relying on Node Buffer or risking call-stack overflow on large buffers.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len === 0) {
    return '';
  }

  const fullTriplets = len - (len % 3);
  const parts: string[] = [];
  const blockSize = 16384 * 3; // 48 KiB per joined string slice

  for (let offset = 0; offset < fullTriplets; offset += blockSize) {
    const end = Math.min(offset + blockSize, fullTriplets);
    let chunk = '';
    for (let i = offset; i < end; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      chunk +=
        B64_ALPHABET[(n >> 18) & 63] +
        B64_ALPHABET[(n >> 12) & 63] +
        B64_ALPHABET[(n >> 6) & 63] +
        B64_ALPHABET[n & 63];
    }
    parts.push(chunk);
  }

  const rem = len - fullTriplets;
  if (rem === 1) {
    const n = bytes[fullTriplets];
    parts.push(
      B64_ALPHABET[(n >> 2) & 63] +
        B64_ALPHABET[(n << 4) & 63] +
        '==',
    );
  } else if (rem === 2) {
    const n = (bytes[fullTriplets] << 8) | bytes[fullTriplets + 1];
    parts.push(
      B64_ALPHABET[(n >> 10) & 63] +
        B64_ALPHABET[(n >> 4) & 63] +
        B64_ALPHABET[(n << 2) & 63] +
        '=',
    );
  }

  return parts.join('');
}

/**
 * Pure-JS Base64 decoder that works identically in Browser WebView and Photoshop UXP JS runtime.
 */
export function base64ToBytes(base64: string): Uint8Array {
  const len = base64.length;
  if (len === 0) {
    return new Uint8Array(0);
  }

  let padding = 0;
  if (base64.charCodeAt(len - 1) === 61 /* '=' */) {
    padding++;
    if (len >= 2 && base64.charCodeAt(len - 2) === 61) {
      padding++;
    }
  }

  const outLen = ((len * 3) >> 2) - padding;
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < len; i += 4) {
    const c0 = base64.charCodeAt(i);
    const c1 = base64.charCodeAt(i + 1);
    const c2 = base64.charCodeAt(i + 2);
    const c3 = base64.charCodeAt(i + 3);

    const v0 = c0 < 128 ? B64_LOOKUP[c0] : -1;
    const v1 = c1 < 128 ? B64_LOOKUP[c1] : -1;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? B64_LOOKUP[c2] : -1;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? B64_LOOKUP[c3] : -1;

    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new Error(`Invalid Base64 character at index ${i}`);
    }

    const n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx < outLen) out[outIdx++] = (n >> 16) & 255;
    if (outIdx < outLen) out[outIdx++] = (n >> 8) & 255;
    if (outIdx < outLen) out[outIdx++] = n & 255;
  }

  return out;
}

/**
 * Splits a Uint8Array / Uint16Array / Float32Array into Base64 chunks (<= 1.2 MB each)
 * for safe UXP <-> WebView postMessage transfer.
 */
export function encodeBinaryChunks(
  transferId: string,
  buffer: Uint8Array | Uint16Array | Float32Array,
  rawChunkBytes = CHUNK_RAW_BYTES,
): BinaryChunkMessage[] {
  const safeChunkSize = Math.max(
    3,
    Math.floor(Math.min(rawChunkBytes, Math.floor((MAX_BASE64_CHUNK_CHARS * 3) / 4)) / 3) * 3,
  );
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const totalBytes = bytes.byteLength;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / safeChunkSize));
  const messages: BinaryChunkMessage[] = [];

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const start = chunkIndex * safeChunkSize;
    const end = Math.min(totalBytes, start + safeChunkSize);
    const slice = bytes.subarray(start, end);
    messages.push({
      type: 'BINARY_CHUNK',
      transferId,
      chunkIndex,
      totalChunks,
      totalBytes,
      encoding: 'base64',
      data: bytesToBase64(slice),
    });
  }

  return messages;
}

/**
 * Converts an assembled byte buffer into a Uint8Array (8-bit) or aligned Uint16Array (16-bit).
 */
export function bytesToPixelBuffer(
  bytes: Uint8Array,
  bitDepth: BitDepth,
): Uint8Array | Uint16Array {
  if (bitDepth === 8) {
    return bytes;
  }
  if (bytes.byteLength % 2 !== 0) {
    throw new Error(`16-bit pixel buffer byteLength (${bytes.byteLength}) must be even`);
  }
  if (bytes.byteOffset % 2 === 0) {
    return new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
  }
  const aligned = new Uint8Array(bytes.byteLength);
  aligned.set(bytes);
  return new Uint16Array(aligned.buffer);
}

interface PendingTransfer {
  totalChunks: number;
  totalBytes: number;
  receivedCount: number;
  chunks: Array<Uint8Array | undefined>;
}

/**
 * Stateful reassembler for incoming BINARY_CHUNK messages.
 * Returns the complete Uint8Array once all chunks for a transferId arrive, or null while pending.
 */
export class BinaryChunkAssembler {
  private readonly pending = new Map<string, PendingTransfer>();

  push(msg: BinaryChunkMessage): Uint8Array | null {
    const { transferId, chunkIndex, totalChunks, totalBytes, data } = msg;
    if (chunkIndex < 0 || chunkIndex >= totalChunks || totalChunks <= 0) {
      throw new Error(
        `Invalid BINARY_CHUNK index ${chunkIndex}/${totalChunks} for transfer ${transferId}`,
      );
    }

    let entry = this.pending.get(transferId);
    if (!entry) {
      entry = {
        totalChunks,
        totalBytes,
        receivedCount: 0,
        chunks: new Array<Uint8Array | undefined>(totalChunks),
      };
      this.pending.set(transferId, entry);
    }

    if (entry.chunks[chunkIndex] === undefined) {
      entry.chunks[chunkIndex] = base64ToBytes(data);
      entry.receivedCount++;
    }

    if (entry.receivedCount < entry.totalChunks) {
      return null;
    }

    this.pending.delete(transferId);
    const assembled = new Uint8Array(entry.totalBytes);
    let offset = 0;
    for (let i = 0; i < entry.totalChunks; i++) {
      const part = entry.chunks[i];
      if (!part) {
        throw new Error(`Missing chunk ${i} while finalizing transfer ${transferId}`);
      }
      assembled.set(part, offset);
      offset += part.byteLength;
    }
    return assembled;
  }

  has(transferId: string): boolean {
    return this.pending.has(transferId);
  }

  cancel(transferId: string): void {
    this.pending.delete(transferId);
  }

  clear(): void {
    this.pending.clear();
  }
}

let transferSeq = 0;

export function createTransferId(prefix = 'tx'): string {
  transferSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${transferSeq.toString(36)}`;
}

export function isProtocolMessage(value: unknown): value is ProtocolMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof (value as { type: unknown }).type === 'string'
  );
}
