/**
 * Pure TypeScript 16-bit PNG Decoder & Lossless 8/16-bit PNG Encoder.
 *
 * Why custom PNG decoding?
 * Browser `createImageBitmap` and HTML5 Canvas 2D silently truncate 16-bit PNGs
 * down to 8-bit (`0..255`). This decoder parses PNG IHDR/IDAT chunks directly,
 * decompresses the zlib stream via `DecompressionStream('deflate')`, unfilters
 * PNG scanlines (None, Sub, Up, Average, Paeth, including Adam7 interlace),
 * and yields true `Uint16Array` RGBA samples (`sampleMax: 65535`).
 *
 * For non-16-bit PNGs or JPEG/WebP files, `decodeImageFile` falls back to fast
 * native browser decoding via `createImageBitmap`.
 */

export interface DecodedImageData {
  width: number;
  height: number;
  bitDepth: 8 | 16;
  sampleMax: 255 | 65535;
  data: Uint8Array | Uint16Array;
  fileName: string;
  detectedColorSpace?: 'srgb' | 'adobe-rgb' | 'display-p3' | 'prophoto-rgb';
}

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 33) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function writeU32BE(out: Uint8Array, offset: number, value: number): void {
  out[offset] = (value >>> 24) & 0xff;
  out[offset + 1] = (value >>> 16) & 0xff;
  out[offset + 2] = (value >>> 8) & 0xff;
  out[offset + 3] = value & 0xff;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

async function zlibDecompress(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is not available in this runtime.');
  }
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  void writer.write(copy).then(() => writer.close());

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

async function zlibCompress(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('CompressionStream is not available in this runtime.');
  }
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  void writer.write(copy).then(() => writer.close());

  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

function unfilterScanline(
  filterType: number,
  raw: Uint8Array,
  rawOffset: number,
  cur: Uint8Array,
  prev: Uint8Array,
  rowBytes: number,
  bpp: number,
): void {
  switch (filterType) {
    case 0: // None
      for (let i = 0; i < rowBytes; i++) {
        cur[i] = raw[rawOffset + i];
      }
      break;
    case 1: // Sub
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? cur[i - bpp] : 0;
        cur[i] = (raw[rawOffset + i] + left) & 0xff;
      }
      break;
    case 2: // Up
      for (let i = 0; i < rowBytes; i++) {
        cur[i] = (raw[rawOffset + i] + prev[i]) & 0xff;
      }
      break;
    case 3: // Average
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? cur[i - bpp] : 0;
        const up = prev[i];
        cur[i] = (raw[rawOffset + i] + ((left + up) >> 1)) & 0xff;
      }
      break;
    case 4: // Paeth
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? cur[i - bpp] : 0;
        const up = prev[i];
        const upLeft = i >= bpp ? prev[i - bpp] : 0;
        cur[i] = (raw[rawOffset + i] + paethPredictor(left, up, upLeft)) & 0xff;
      }
      break;
    default:
      throw new Error(`Unsupported PNG scanline filter type: ${filterType}`);
  }
}

function detectColorSpaceFromProfileName(
  name: string,
): 'srgb' | 'adobe-rgb' | 'display-p3' | 'prophoto-rgb' | undefined {
  const lower = name.toLowerCase();
  if (lower.includes('prophoto') || lower.includes('romm')) return 'prophoto-rgb';
  if (lower.includes('adobe')) return 'adobe-rgb';
  if (lower.includes('display p3') || lower.includes('p3')) return 'display-p3';
  if (lower.includes('srgb')) return 'srgb';
  return undefined;
}

/**
 * Attempts to decode a true 16-bit PNG directly from raw bytes.
 * Returns `null` if the file is not a 16-bit PNG so the caller can fall back
 * to standard browser decoding.
 */
export async function tryDecodePng16(
  bytes: Uint8Array,
  fileName: string,
): Promise<DecodedImageData | null> {
  if (!isPng(bytes)) return null;

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let detectedColorSpace: DecodedImageData['detectedColorSpace'];
  let trns: Uint8Array | null = null;
  const idatParts: Uint8Array[] = [];
  let totalIdat = 0;

  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const length = readU32BE(bytes, pos);
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7],
    );
    const dataStart = pos + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;

    if (type === 'IHDR') {
      width = readU32BE(bytes, dataStart);
      height = readU32BE(bytes, dataStart + 4);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      const compression = bytes[dataStart + 10];
      const filterMethod = bytes[dataStart + 11];
      interlace = bytes[dataStart + 12];
      if (compression !== 0 || filterMethod !== 0) return null;
      if (bitDepth !== 16) {
        // Not a 16-bit PNG; let native browser path handle 8-bit/indexed PNG quickly.
        return null;
      }
      // Valid 16-bit PNG color types: 0 (Gray), 2 (RGB), 4 (Gray+A), 6 (RGBA)
      if (colorType !== 0 && colorType !== 2 && colorType !== 4 && colorType !== 6) {
        return null;
      }
    } else if (type === 'IDAT') {
      const part = bytes.subarray(dataStart, dataEnd);
      idatParts.push(part);
      totalIdat += part.byteLength;
    } else if (type === 'tRNS') {
      trns = bytes.subarray(dataStart, dataEnd);
    } else if (type === 'sRGB') {
      detectedColorSpace = 'srgb';
    } else if (type === 'iCCP') {
      let nullIdx = dataStart;
      while (nullIdx < dataEnd && bytes[nullIdx] !== 0) nullIdx++;
      const profileName = new TextDecoder('latin1').decode(bytes.subarray(dataStart, nullIdx));
      detectedColorSpace = detectColorSpaceFromProfileName(profileName) ?? detectedColorSpace;
    } else if (type === 'cICP' && length >= 1) {
      // Coding-independent code points: color primaries
      const primaries = bytes[dataStart];
      if (primaries === 1) detectedColorSpace = 'srgb';
      else if (primaries === 12) detectedColorSpace = 'display-p3';
    } else if (type === 'IEND') {
      break;
    }

    pos = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || bitDepth !== 16 || totalIdat === 0) {
    return null;
  }

  const compressed = new Uint8Array(totalIdat);
  let offset = 0;
  for (const part of idatParts) {
    compressed.set(part, offset);
    offset += part.byteLength;
  }

  const inflated = await zlibDecompress(compressed);

  const channels =
    colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : 4;
  const bpp = channels * 2; // 16-bit = 2 bytes per channel
  const rgba16 = new Uint16Array(width * height * 4);

  const trnsGray = trns && trns.length >= 2 ? (trns[0] << 8) | trns[1] : -1;
  const trnsR = trns && trns.length >= 6 ? (trns[0] << 8) | trns[1] : -1;
  const trnsG = trns && trns.length >= 6 ? (trns[2] << 8) | trns[3] : -1;
  const trnsB = trns && trns.length >= 6 ? (trns[4] << 8) | trns[5] : -1;

  const writePixel = (dstPixelIndex: number, row: Uint8Array, byteIdx: number) => {
    const outIdx = dstPixelIndex * 4;
    if (colorType === 6) {
      rgba16[outIdx] = (row[byteIdx] << 8) | row[byteIdx + 1];
      rgba16[outIdx + 1] = (row[byteIdx + 2] << 8) | row[byteIdx + 3];
      rgba16[outIdx + 2] = (row[byteIdx + 4] << 8) | row[byteIdx + 5];
      rgba16[outIdx + 3] = (row[byteIdx + 6] << 8) | row[byteIdx + 7];
    } else if (colorType === 2) {
      const r = (row[byteIdx] << 8) | row[byteIdx + 1];
      const g = (row[byteIdx + 2] << 8) | row[byteIdx + 3];
      const b = (row[byteIdx + 4] << 8) | row[byteIdx + 5];
      rgba16[outIdx] = r;
      rgba16[outIdx + 1] = g;
      rgba16[outIdx + 2] = b;
      rgba16[outIdx + 3] = r === trnsR && g === trnsG && b === trnsB ? 0 : 65535;
    } else if (colorType === 4) {
      const gray = (row[byteIdx] << 8) | row[byteIdx + 1];
      const alpha = (row[byteIdx + 2] << 8) | row[byteIdx + 3];
      rgba16[outIdx] = gray;
      rgba16[outIdx + 1] = gray;
      rgba16[outIdx + 2] = gray;
      rgba16[outIdx + 3] = alpha;
    } else {
      const gray = (row[byteIdx] << 8) | row[byteIdx + 1];
      rgba16[outIdx] = gray;
      rgba16[outIdx + 1] = gray;
      rgba16[outIdx + 2] = gray;
      rgba16[outIdx + 3] = gray === trnsGray ? 0 : 65535;
    }
  };

  if (interlace === 0) {
    const rowBytes = width * bpp;
    let cur = new Uint8Array(rowBytes);
    let prev = new Uint8Array(rowBytes);
    let srcPos = 0;

    for (let y = 0; y < height; y++) {
      const filterType = inflated[srcPos++];
      unfilterScanline(filterType, inflated, srcPos, cur, prev, rowBytes, bpp);
      srcPos += rowBytes;

      const rowPixelStart = y * width;
      for (let x = 0; x < width; x++) {
        writePixel(rowPixelStart + x, cur, x * bpp);
      }

      const tmp = prev;
      prev = cur;
      cur = tmp;
    }
  } else if (interlace === 1) {
    // Adam7 interlacing
    const xStart = [0, 4, 0, 2, 0, 1, 0];
    const yStart = [0, 0, 4, 0, 2, 0, 1];
    const xStep = [8, 8, 4, 4, 2, 2, 1];
    const yStep = [8, 8, 8, 4, 4, 2, 2];
    let srcPos = 0;

    for (let pass = 0; pass < 7; pass++) {
      const passW = Math.ceil((width - xStart[pass]) / xStep[pass]);
      const passH = Math.ceil((height - yStart[pass]) / yStep[pass]);
      if (passW <= 0 || passH <= 0) continue;

      const rowBytes = passW * bpp;
      let cur = new Uint8Array(rowBytes);
      let prev = new Uint8Array(rowBytes);

      for (let py = 0; py < passH; py++) {
        const filterType = inflated[srcPos++];
        unfilterScanline(filterType, inflated, srcPos, cur, prev, rowBytes, bpp);
        srcPos += rowBytes;

        const dstY = yStart[pass] + py * yStep[pass];
        for (let px = 0; px < passW; px++) {
          const dstX = xStart[pass] + px * xStep[pass];
          writePixel(dstY * width + dstX, cur, px * bpp);
        }
        const tmp = prev;
        prev = cur;
        cur = tmp;
      }
    }
  } else {
    return null;
  }

  return {
    width,
    height,
    bitDepth: 16,
    sampleMax: 65535,
    data: rgba16,
    fileName,
    detectedColorSpace,
  };
}

/**
 * Decodes any user-supplied image file (true 16-bit PNG, 8-bit PNG, JPEG, WebP).
 * Preserves full 16-bit precision for 16-bit PNGs without 8-bit browser truncation.
 */
export async function decodeImageFile(file: File): Promise<DecodedImageData> {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);

  // Attempt true 16-bit PNG path first
  if (isPng(bytes)) {
    try {
      const png16 = await tryDecodePng16(bytes, file.name);
      if (png16) return png16;
    } catch (err) {
      console.warn('[Halide] 16-bit PNG decoder fallback to browser decode:', err);
    }
  }

  // Standard 8-bit browser decode (JPEG / 8-bit PNG / WebP)
  const blob = new Blob([bytes], { type: file.type || 'image/png' });
  const bitmap = await createImageBitmap(blob, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  try {
    const width = bitmap.width;
    const height = bitmap.height;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Failed to create 2D canvas context for image decode.');
    }
    ctx.drawImage(bitmap, 0, 0);
    const imgData = ctx.getImageData(0, 0, width, height);
    return {
      width,
      height,
      bitDepth: 8,
      sampleMax: 255,
      data: new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength),
      fileName: file.name,
    };
  } finally {
    bitmap.close();
  }
}

/* ==========================================================================
   Lossless PNG Encoder (supports both 8-bit Uint8Array & 16-bit Uint16Array)
   ========================================================================== */

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start: number, length: number): number {
  let crc = 0xffffffff;
  const end = start + length;
  for (let i = start; i < end; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, payload: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + payload.byteLength);
  writeU32BE(chunk, 0, payload.byteLength);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(payload, 8);
  const checksum = crc32(chunk, 4, 4 + payload.byteLength);
  writeU32BE(chunk, 8 + payload.byteLength, checksum);
  return chunk;
}

/**
 * Encodes an RGBA 8-bit (`Uint8Array`) or 16-bit (`Uint16Array`) buffer into a
 * valid lossless PNG Blob for Browser Lab tiled export.
 */
export async function encodePngBlob(
  width: number,
  height: number,
  data: Uint8Array | Uint16Array,
  bitDepth: 8 | 16,
  sampleMax: 255 | 32768 | 65535 = bitDepth === 16 ? 65535 : 255,
): Promise<Blob> {
  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = bitDepth;
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // Deflate
  ihdr[11] = 0; // Adaptive filtering
  ihdr[12] = 0; // No interlace

  const bytesPerChannel = bitDepth === 16 ? 2 : 1;
  const rowBytes = width * 4 * bytesPerChannel;
  const raw = new Uint8Array((rowBytes + 1) * height);

  if (bitDepth === 8 && data instanceof Uint8Array) {
    for (let y = 0; y < height; y++) {
      const dstRow = y * (rowBytes + 1);
      raw[dstRow] = 0; // Filter None
      const srcStart = y * rowBytes;
      raw.set(data.subarray(srcStart, srcStart + rowBytes), dstRow + 1);
    }
  } else {
    const scale = sampleMax === 65535 ? 1 : 65535 / sampleMax;
    const src16 = data as Uint16Array;
    for (let y = 0; y < height; y++) {
      const dstRow = y * (rowBytes + 1);
      raw[dstRow] = 0; // Filter None
      let dst = dstRow + 1;
      const srcRow = y * width * 4;
      for (let x = 0; x < width * 4; x++) {
        const v = Math.max(0, Math.min(65535, Math.round(src16[srcRow + x] * scale)));
        raw[dst++] = (v >>> 8) & 0xff;
        raw[dst++] = v & 0xff;
      }
    }
  }

  const compressed = await zlibCompress(raw);
  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', compressed);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const pngBytes = new Uint8Array(
    PNG_SIGNATURE.byteLength +
      ihdrChunk.byteLength +
      idatChunk.byteLength +
      iendChunk.byteLength,
  );
  let pos = 0;
  pngBytes.set(PNG_SIGNATURE, pos);
  pos += PNG_SIGNATURE.byteLength;
  pngBytes.set(ihdrChunk, pos);
  pos += ihdrChunk.byteLength;
  pngBytes.set(idatChunk, pos);
  pos += idatChunk.byteLength;
  pngBytes.set(iendChunk, pos);

  return new Blob([pngBytes], { type: 'image/png' });
}
