import { ValetudoMapData, ValetudoMapLayer } from './types';

/**
 * Decodes raw MQTT payloads (JSON string, Base64, or raw Uint8Array zlib stream)
 * into a structured ValetudoMapData object using the native DecompressionStream API.
 */
export async function decodeValetudoMapPayload(rawPayload: unknown): Promise<ValetudoMapData | null> {
  try {
    let jsonString: string;

    if (typeof rawPayload === 'string') {
      const trimmed = rawPayload.trim();
      if (trimmed.startsWith('{')) {
        jsonString = trimmed;
      } else {
        // Base64 encoded zlib payload
        const binary = atob(trimmed);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        jsonString = await inflateBytes(bytes);
      }
    } else if (rawPayload instanceof Uint8Array || rawPayload instanceof ArrayBuffer) {
      const bytes = rawPayload instanceof Uint8Array ? rawPayload : new Uint8Array(rawPayload);
      // Check zlib magic header (0x78)
      if (bytes[0] === 0x78) {
        jsonString = await inflateBytes(bytes);
      } else {
        jsonString = new TextDecoder().decode(bytes);
      }
    } else if (typeof rawPayload === 'object' && rawPayload !== null) {
      return normalizeMapLayers(rawPayload as ValetudoMapData);
    } else {
      return null;
    }

    const parsed = JSON.parse(jsonString) as ValetudoMapData;
    return normalizeMapLayers(parsed);
  } catch (err) {
    console.warn('[valetudo-pro-card] Failed to decode map payload:', err);
    return null;
  }
}

async function inflateBytes(bytes: Uint8Array): Promise<string> {
  if ('DecompressionStream' in window) {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    writer.write(bytes as BufferSource);
    writer.close();
    const response = new Response(ds.readable);
    return await response.text();
  }
  throw new Error('Browser does not support DecompressionStream API');
}

/**
 * Expands Valetudo's RLE compressedPixels [xStart, y, count, ...] into flat [x, y, x, y...] arrays.
 */
function normalizeMapLayers(map: ValetudoMapData): ValetudoMapData {
  if (!map || !Array.isArray(map.layers)) return map;

  map.layers = map.layers.map((layer: ValetudoMapLayer) => {
    if ((!layer.pixels || layer.pixels.length === 0) && Array.isArray(layer.compressedPixels)) {
      const expanded: number[] = [];
      const cp = layer.compressedPixels;
      for (let i = 0; i < cp.length; i += 3) {
        const xStart = cp[i];
        const y = cp[i + 1];
        const count = cp[i + 2];
        for (let c = 0; c < count; c++) {
          expanded.push(xStart + c, y);
        }
      }
      return { ...layer, pixels: expanded };
    }
    return layer;
  });

  return map;
}
