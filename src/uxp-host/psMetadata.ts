/**
 * Halide Darkroom — Layer Metadata Snapshot Persistence
 *
 * Stores and retrieves `LayerSnapshotMetadata` JSON inside each generated
 * Photoshop layer's persistent `generatorSettings` under the custom key
 * `halideDarkroomRecipe`. This survives PSD/PSB save & reload without touching
 * pixel data or polluting the layer name.
 */

import { action } from 'photoshop';
import type { DarkroomParams, LayerSnapshotMetadata } from '../shared/types';
import { getFilmStock } from '../stocks';

export const RECIPE_METADATA_KEY = 'halideDarkroomRecipe';
export const PLUGIN_ID = 'com.halidedarkroom.uxp' as const;
export const PLUGIN_VERSION = '1.0.0';

/**
 * Constructs a canonical LayerSnapshotMetadata payload for a rendered layer.
 */
export function createLayerSnapshot(params: DarkroomParams): LayerSnapshotMetadata {
  const stock = getFilmStock(params.stockId);
  return {
    schemaVersion: 1,
    pluginId: PLUGIN_ID,
    pluginVersion: PLUGIN_VERSION,
    stockId: stock.id,
    stockName: stock.name,
    params: { ...params },
    createdAt: new Date().toISOString(),
  };
}

function isValidSnapshot(value: unknown): value is LayerSnapshotMetadata {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    obj.schemaVersion === 1 &&
    obj.pluginId === PLUGIN_ID &&
    typeof obj.stockId === 'string' &&
    typeof obj.params === 'object' &&
    obj.params !== null
  );
}

/**
 * Writes serialized `LayerSnapshotMetadata` JSON to the target layer's persistent
 * Photoshop `generatorSettings`. Must be called inside `core.executeAsModal`.
 */
export async function writeLayerSnapshot(
  layerId: number,
  snapshot: LayerSnapshotMetadata,
): Promise<boolean> {
  const json = JSON.stringify(snapshot);
  try {
    await action.batchPlay(
      [
        {
          _obj: 'set',
          _target: [
            { _property: 'generatorSettings' },
            { _ref: 'layer', _id: layerId },
          ],
          to: {
            _obj: 'generatorSettings',
            [RECIPE_METADATA_KEY]: {
              _obj: RECIPE_METADATA_KEY,
              json,
            },
          },
          _options: { dialogOptions: 'dontDisplay' },
        },
      ],
      { synchronousExecution: false, modalBehavior: 'execute' },
    );
    return true;
  } catch (err) {
    console.warn('[HalideHost] Failed to write layer generatorSettings snapshot:', err);
    return false;
  }
}

/**
 * Reads back `LayerSnapshotMetadata` JSON from the specified layer ID.
 * Returns `null` if the layer was not created by Halide Darkroom or contains no valid recipe.
 */
export async function readLayerSnapshot(
  layerId: number,
): Promise<LayerSnapshotMetadata | null> {
  try {
    const results = await action.batchPlay(
      [
        {
          _obj: 'get',
          _target: [
            { _property: 'generatorSettings' },
            { _ref: 'layer', _id: layerId },
          ],
          _options: { dialogOptions: 'dontDisplay' },
        },
      ],
      { synchronousExecution: false, modalBehavior: 'execute' },
    );

    const settings = results?.[0]?.generatorSettings as Record<string, unknown> | undefined;
    if (!settings) {
      return null;
    }

    const entry = settings[RECIPE_METADATA_KEY] as Record<string, unknown> | string | undefined;
    let rawJson: string | null = null;

    if (typeof entry === 'string') {
      rawJson = entry;
    } else if (entry && typeof entry === 'object' && typeof entry.json === 'string') {
      rawJson = entry.json;
    }

    if (!rawJson) {
      return null;
    }

    const parsed: unknown = JSON.parse(rawJson);
    return isValidSnapshot(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
