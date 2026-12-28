/**
 * Halide Darkroom — Photoshop UXP Imaging API Wrapper
 *
 * Encapsulates all Photoshop 24.4+ `imaging` pixel I/O strictly inside
 * `core.executeAsModal(...)` with mandatory `.dispose()` in `finally` blocks
 * to guarantee zero native memory leaks on high-resolution documents.
 */

import {
  action,
  app,
  core,
  imaging,
  type ExecutionContext,
  type PhotoshopDocument,
  type PhotoshopImageData,
  type PhotoshopLayer,
} from 'photoshop';
import { detectColorSpaceFromProfileName } from '../shared/colorSpaces';
import type {
  BitDepth,
  ColorSpaceId,
  DocumentMeta,
  LayerSnapshotMetadata,
  PixelRect,
  SampleMax,
} from '../shared/types';

export const MODAL_COMMAND_NAME = 'Halide Darkroom Film Render';

export interface ProxyFetchResult {
  meta: DocumentMeta;
  width: number;
  height: number;
  fullWidth: number;
  fullHeight: number;
  bitDepth: BitDepth;
  sampleMax: SampleMax;
  colorSpace: ColorSpaceId;
  data: Uint8Array | Uint16Array;
}

export interface TileReadResult {
  width: number;
  height: number;
  bitDepth: BitDepth;
  sampleMax: SampleMax;
  data: Uint8Array | Uint16Array;
}

/**
 * Normalizes Photoshop `doc.bitsPerChannel` (numeric or enum string across PS versions)
 * into Halide Darkroom's supported 8-bit or 16-bit depth.
 */
export function resolveDocumentBitDepth(doc: PhotoshopDocument): BitDepth {
  const raw = doc.bitsPerChannel;
  if (typeof raw === 'number') {
    if (raw === 32) {
      throw new Error(
        '不支持 32 位文档，请先在 Photoshop 中将图像模式转换为 8 位/通道 或 16 位/通道 RGB。',
      );
    }
    return raw >= 16 ? 16 : 8;
  }

  const normalized = String(raw ?? '').toLowerCase();
  if (normalized.includes('32')) {
    throw new Error(
      '不支持 32 位文档，请先在 Photoshop 中将图像模式转换为 8 位/通道 或 16 位/通道 RGB。',
    );
  }
  if (normalized.includes('16') || normalized.includes('sixteen')) {
    return 16;
  }
  return 8;
}

export function getSampleMaxForBitDepth(bitDepth: BitDepth): SampleMax {
  return bitDepth === 16 ? 32768 : 255;
}

/**
 * Guards against non-RGB color modes (CMYK / Lab / Grayscale).
 */
export function assertRgbDocument(doc: PhotoshopDocument): void {
  const rawMode = String(doc.mode ?? '').toLowerCase();
  if (!rawMode) {
    return;
  }
  if (!rawMode.includes('rgb')) {
    throw new Error(
      `当前文档色彩模式为 "${doc.mode}"，请先在 Photoshop 菜单「图像 → 模式」中转换为 RGB 颜色。`,
    );
  }
}

/**
 * Returns true if the given layer is a pixel/normal layer (including Background layer)
 * whose pixels can be read via `imaging.getPixels({ layerID })`.
 */
export function isPixelLayer(layer: PhotoshopLayer | null | undefined): boolean {
  if (!layer) {
    return false;
  }
  const rawKind = layer.kind;
  if (typeof rawKind === 'number') {
    return rawKind === 1;
  }
  if (rawKind !== undefined) {
    const kindStr = String(rawKind).toLowerCase();
    return !kindStr || kindStr.includes('pixel') || kindStr.includes('normal');
  }
  return true;
}

/**
 * Validates that the active layer exists and is an unlocked editable pixel layer.
 */
export function assertEditablePixelLayer(doc: PhotoshopDocument): PhotoshopLayer {
  const layer = doc.activeLayers?.[0];
  if (!layer) {
    throw new Error('请先在图层面板中选中一个需要处理的像素图层。');
  }

  if (layer.isBackgroundLayer) {
    throw new Error('当前选中的是已锁定的背景图层，请先解锁图层（点击锁图标）后再点击应用。');
  }

  if (layer.allLocked || layer.pixelsLocked) {
    throw new Error(`图层「${layer.name}」已锁定像素，请先解锁后再点击应用。`);
  }

  if (!isPixelLayer(layer)) {
    throw new Error(
      `当前图层「${layer.name}」不是普通像素图层（如智能对象、调整图层或文字层），请先栅格化或选中像素图层后再应用。`,
    );
  }

  return layer;
}

export function getActiveDocument(): PhotoshopDocument | null {
  return app.activeDocument ?? null;
}

export function buildDocumentMeta(
  doc: PhotoshopDocument,
  savedSnapshot: LayerSnapshotMetadata | null = null,
): DocumentMeta {
  const bitDepth = resolveDocumentBitDepth(doc);
  const sampleMax = getSampleMaxForBitDepth(bitDepth);
  const colorSpace = detectColorSpaceFromProfileName(doc.colorProfileName);
  const activeLayer = doc.activeLayers?.[0];

  return {
    docId: doc.id,
    name: doc.title,
    width: Math.round(doc.width),
    height: Math.round(doc.height),
    bitDepth,
    sampleMax,
    colorSpace,
    activeLayerName: activeLayer?.name,
    savedSnapshot,
  };
}

/**
 * Ensures any PhotoshopImageData chunky buffer is strictly packed 4-channel RGBA
 * (`width * height * 4`), expanding 3-channel RGB safely with opaque alpha if needed.
 */
function normalizeToRgbaBuffer(
  raw: Uint8Array | Uint16Array | Float32Array,
  width: number,
  height: number,
  components: number,
  bitDepth: BitDepth,
): Uint8Array | Uint16Array {
  const pixelCount = width * height;
  const expectedRgba = pixelCount * 4;
  const sampleMax = getSampleMaxForBitDepth(bitDepth);

  if (components === 4 && raw.length === expectedRgba) {
    if (bitDepth === 8 && raw instanceof Uint8Array) {
      return raw.slice();
    }
    if (bitDepth === 16 && raw instanceof Uint16Array) {
      return raw.slice();
    }
  }

  if (bitDepth === 8) {
    const out = new Uint8Array(expectedRgba);
    const srcStride = Math.max(1, components);
    for (let i = 0; i < pixelCount; i++) {
      const s = i * srcStride;
      const d = i * 4;
      if (components === 1) {
        const g = raw[s] ?? 0;
        out[d] = g;
        out[d + 1] = g;
        out[d + 2] = g;
        out[d + 3] = 255;
      } else {
        out[d] = raw[s] ?? 0;
        out[d + 1] = raw[s + 1] ?? 0;
        out[d + 2] = raw[s + 2] ?? 0;
        out[d + 3] = components >= 4 ? (raw[s + 3] ?? 255) : 255;
      }
    }
    return out;
  }

  const out = new Uint16Array(expectedRgba);
  const srcStride = Math.max(1, components);
  for (let i = 0; i < pixelCount; i++) {
    const s = i * srcStride;
    const d = i * 4;
    if (components === 1) {
      const g = raw[s] ?? 0;
      out[d] = g;
      out[d + 1] = g;
      out[d + 2] = g;
      out[d + 3] = sampleMax;
    } else {
      out[d] = raw[s] ?? 0;
      out[d + 1] = raw[s + 1] ?? 0;
      out[d + 2] = raw[s + 2] ?? 0;
      out[d + 3] = components >= 4 ? (raw[s + 3] ?? sampleMax) : sampleMax;
    }
  }
  return out;
}

/**
 * Places a possibly cropped layer imageData buffer into an exact `targetRect`-sized RGBA canvas
 * (transparent outside returned `actualBounds` when a layer is smaller than the document).
 */
function fitIntoRectBuffer(
  src: Uint8Array | Uint16Array,
  srcWidth: number,
  srcHeight: number,
  actualBounds: { left: number; top: number },
  targetRect: PixelRect,
  bitDepth: BitDepth,
): Uint8Array | Uint16Array {
  if (
    srcWidth === targetRect.width &&
    srcHeight === targetRect.height &&
    actualBounds.left === targetRect.left &&
    actualBounds.top === targetRect.top
  ) {
    return src;
  }

  const out =
    bitDepth === 16
      ? new Uint16Array(targetRect.width * targetRect.height * 4)
      : new Uint8Array(targetRect.width * targetRect.height * 4);

  const offsetX = actualBounds.left - targetRect.left;
  const offsetY = actualBounds.top - targetRect.top;

  for (let sy = 0; sy < srcHeight; sy++) {
    const dy = sy + offsetY;
    if (dy < 0 || dy >= targetRect.height) continue;

    const copyStartX = Math.max(0, -offsetX);
    const copyEndX = Math.min(srcWidth, targetRect.width - offsetX);
    if (copyStartX >= copyEndX) continue;

    const srcRowStart = (sy * srcWidth + copyStartX) * 4;
    const srcRowEnd = (sy * srcWidth + copyEndX) * 4;
    const dstRowStart = (dy * targetRect.width + (copyStartX + offsetX)) * 4;
    out.set(src.subarray(srcRowStart, srcRowEnd), dstRowStart);
  }

  return out;
}

/**
 * Fetches a preview proxy of the active document (longest edge <= maxLongEdge)
 * inside `core.executeAsModal`, strictly disposing the native PhotoshopImageData handle.
 */
export async function fetchPreviewProxy(
  maxLongEdge = 1600,
  savedSnapshot: LayerSnapshotMetadata | null = null,
): Promise<ProxyFetchResult | null> {
  const doc = getActiveDocument();
  if (!doc) {
    return null;
  }

  assertRgbDocument(doc);
  const meta = buildDocumentMeta(doc, savedSnapshot);
  const fullWidth = meta.width;
  const fullHeight = meta.height;
  const bitDepth = meta.bitDepth;
  const sampleMax = meta.sampleMax;
  const colorSpace = meta.colorSpace;

  const longEdge = Math.max(fullWidth, fullHeight);
  const targetMax = Math.max(64, Math.round(maxLongEdge));
  const scale = longEdge > targetMax ? targetMax / longEdge : 1.0;
  const targetSize =
    fullWidth >= fullHeight
      ? { width: Math.max(1, Math.round(fullWidth * scale)) }
      : { height: Math.max(1, Math.round(fullHeight * scale)) };

  return core.executeAsModal(
    async (executionContext: ExecutionContext) => {
      executionContext.reportProgress({
        commandName: 'Halide Darkroom: 载入预览',
        value: 0.25,
      });

      let imageData: PhotoshopImageData | null = null;
      try {
        const activeLayer = doc.activeLayers?.[0];
        let result: { imageData: PhotoshopImageData } | null = null;

        if (activeLayer && isPixelLayer(activeLayer)) {
          try {
            result = await imaging.getPixels({
              documentID: doc.id,
              layerID: activeLayer.id,
              targetSize,
              componentSize: bitDepth,
              colorSpace: 'RGB',
              applyAlpha: true,
            });
          } catch {
            // Fall back to composite document if reading the active layer directly fails
            result = null;
          }
        }

        if (!result) {
          result = await imaging.getPixels({
            documentID: doc.id,
            targetSize,
            componentSize: bitDepth,
            colorSpace: 'RGB',
            applyAlpha: true,
          });
        }

        imageData = result.imageData;

        const raw = await imageData.getData({ chunky: true });
        const width = imageData.width;
        const height = imageData.height;
        const data = normalizeToRgbaBuffer(raw, width, height, imageData.components, bitDepth);

        executionContext.reportProgress({
          commandName: 'Halide Darkroom: 载入预览',
          value: 1.0,
        });

        return {
          meta,
          width,
          height,
          fullWidth,
          fullHeight,
          bitDepth,
          sampleMax,
          colorSpace,
          data,
        };
      } finally {
        if (imageData) {
          imageData.dispose();
        }
      }
    },
    { commandName: MODAL_COMMAND_NAME },
  );
}

/**
 * Creates a temporary hidden scratch pixel layer used to stage rendered tiles
 * before overwriting the active layer atomically tile-by-tile.
 * Must be called inside `core.executeAsModal`.
 */
export async function createTempScratchLayer(
  doc: PhotoshopDocument,
  layerName = '__HalideDarkroomTemp__',
): Promise<PhotoshopLayer> {
  const results = await action.batchPlay(
    [
      {
        _obj: 'make',
        _target: [{ _ref: 'layer' }],
        using: {
          _obj: 'layer',
          name: layerName,
        },
        _options: { dialogOptions: 'dontDisplay' },
      },
    ],
    { synchronousExecution: false, modalBehavior: 'execute' },
  );

  const layerId = Number(results?.[0]?.layerID ?? doc.activeLayers?.[0]?.id ?? 0);
  if (!layerId) {
    throw new Error('无法创建临时缓冲图层。');
  }

  // Hide scratch layer so canvas does not flicker while streaming tiles.
  try {
    await action.batchPlay(
      [
        {
          _obj: 'hide',
          null: [{ _ref: 'layer', _id: layerId }],
          _options: { dialogOptions: 'dontDisplay' },
        },
      ],
      { synchronousExecution: false, modalBehavior: 'execute' },
    );
  } catch {
    // Non-fatal
  }

  const found = doc.layers?.find((l) => l.id === layerId);
  if (found) {
    return found;
  }
  return {
    id: layerId,
    name: layerName,
    visible: false,
    opacity: 100,
  };
}

/**
 * Re-selects a layer by ID after removing temporary scratch layers.
 * Must be called inside `core.executeAsModal`.
 */
export async function selectLayerById(docId: number, layerId: number): Promise<void> {
  try {
    await action.batchPlay(
      [
        {
          _obj: 'select',
          _target: [
            { _ref: 'layer', _id: layerId },
            { _ref: 'document', _id: docId },
          ],
          makeVisible: false,
          _options: { dialogOptions: 'dontDisplay' },
        },
      ],
      { synchronousExecution: false, modalBehavior: 'execute' },
    );
  } catch {
    // Non-fatal
  }
}

/**
 * Deletes a layer by ID (used to remove the temporary scratch layer on finish/cancel/error).
 * Must be called inside `core.executeAsModal`.
 */
export async function deleteLayerById(docId: number, layerId: number): Promise<void> {
  try {
    await action.batchPlay(
      [
        {
          _obj: 'delete',
          _target: [
            { _ref: 'layer', _id: layerId },
            { _ref: 'document', _id: docId },
          ],
          _options: { dialogOptions: 'dontDisplay' },
        },
      ],
      { synchronousExecution: false, modalBehavior: 'execute' },
    );
  } catch {
    // Non-fatal cleanup
  }
}

/**
 * Reads a single rectangular tile from a specific layer (or composite document if `layerId` is omitted).
 * Guarantees the returned buffer has exact dimensions `rect.width x rect.height x 4` RGBA.
 * Must be called inside `core.executeAsModal`. Strictly calls `.dispose()` in `finally`.
 */
export async function readPaddedTile(
  doc: PhotoshopDocument,
  rect: PixelRect,
  bitDepth: BitDepth,
  layerId?: number,
): Promise<TileReadResult> {
  let imageData: PhotoshopImageData | null = null;
  try {
    const result = await imaging.getPixels({
      documentID: doc.id,
      ...(layerId !== undefined ? { layerID: layerId } : {}),
      sourceBounds: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      },
      componentSize: bitDepth,
      colorSpace: 'RGB',
      applyAlpha: true,
    });
    imageData = result.imageData;

    const raw = await imageData.getData({ chunky: true });
    const normalized = normalizeToRgbaBuffer(
      raw,
      imageData.width,
      imageData.height,
      imageData.components,
      bitDepth,
    );
    const data = fitIntoRectBuffer(
      normalized,
      imageData.width,
      imageData.height,
      {
        left: result.sourceBounds?.left ?? rect.left,
        top: result.sourceBounds?.top ?? rect.top,
      },
      rect,
      bitDepth,
    );

    return {
      width: rect.width,
      height: rect.height,
      bitDepth,
      sampleMax: getSampleMaxForBitDepth(bitDepth),
      data,
    };
  } finally {
    if (imageData) {
      imageData.dispose();
    }
  }
}

/**
 * Writes a single cropped inner tile into the target pixel layer.
 * Uses `replace: false` so sibling tiles outside `innerRect` are preserved.
 * Must be called inside `core.executeAsModal`. Strictly calls `.dispose()` in `finally`.
 */
export async function writeInnerTile(
  doc: PhotoshopDocument,
  layerId: number,
  innerRect: PixelRect,
  buffer: Uint8Array | Uint16Array,
  bitDepth: BitDepth,
): Promise<void> {
  const expectedLength = innerRect.width * innerRect.height * 4;
  if (buffer.length !== expectedLength) {
    throw new Error(
      `像素块尺寸不匹配: 期望 ${expectedLength} (${innerRect.width}x${innerRect.height}x4)，实际 ${buffer.length}`,
    );
  }

  let imageData: PhotoshopImageData | null = null;
  try {
    imageData = await imaging.createImageDataFromBuffer(buffer, {
      width: innerRect.width,
      height: innerRect.height,
      components: 4,
      colorSpace: 'RGB',
      componentSize: bitDepth,
      chunky: true,
    });

    await imaging.putPixels({
      documentID: doc.id,
      layerID: layerId,
      imageData,
      targetBounds: {
        left: innerRect.left,
        top: innerRect.top,
      },
      replace: false,
      commandName: MODAL_COMMAND_NAME,
    });
  } finally {
    if (imageData) {
      imageData.dispose();
    }
  }
}
