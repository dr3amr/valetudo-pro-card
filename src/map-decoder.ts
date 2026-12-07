import { ValetudoMapData, ValetudoMapLayer } from './types';

export async function decodeValetudoMapPayload(rawPayload: unknown): Promise<ValetudoMapData | null> {
  if (!rawPayload) return null;

  try {
    if (typeof rawPayload === 'object' && !(rawPayload instanceof Uint8Array) && !(rawPayload instanceof ArrayBuffer)) {
      const obj = rawPayload as any;
      if (Array.isArray(obj.layers)) {
        return normalizeMapLayers(obj as ValetudoMapData);
      }
      if (typeof obj.payload === 'string' || obj.payload instanceof Uint8Array) {
        return decodeValetudoMapPayload(obj.payload);
      }
      return null;
    }

    let bytes: Uint8Array;

    if (rawPayload instanceof Uint8Array) {
      bytes = rawPayload;
    } else if (rawPayload instanceof ArrayBuffer) {
      bytes = new Uint8Array(rawPayload);
    } else if (typeof rawPayload === 'string') {
      const trimmed = rawPayload.trim();
      if (trimmed.startsWith('{')) {
        return normalizeMapLayers(JSON.parse(trimmed) as ValetudoMapData);
      }

      // Detect binary string (raw bytes mapped 1:1 to charCodes) vs Base64
      const hasHighBytes = Array.from(trimmed).some((ch) => ch.charCodeAt(0) > 127);
      if (hasHighBytes) {
        bytes = new Uint8Array(trimmed.length);
        for (let i = 0; i < trimmed.length; i++) {
          bytes[i] = trimmed.charCodeAt(i) & 0xff;
        }
      } else {
        const binary = atob(trimmed);
        bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
      }
    } else {
      return null;
    }

    const inflated = await inflateWithFallback(bytes);
    const parsed = JSON.parse(inflated) as ValetudoMapData;
    return normalizeMapLayers(parsed);
  } catch (err) {
    console.warn('[valetudo-pro-card] Failed to decode map payload:', err);
    return null;
  }
}

async function inflateWithFallback(bytes: Uint8Array): Promise<string> {
  if (!('DecompressionStream' in window)) {
    return new TextDecoder().decode(bytes);
  }

  const formats: CompressionFormat[] = ['deflate', 'deflate-raw'];
  for (const fmt of formats) {
    try {
      const ds = new DecompressionStream(fmt);
      const writer = ds.writable.getWriter();
      await writer.write(bytes as BufferSource);
      await writer.close();
      const text = await new Response(ds.readable).text();
      if (text.trim().startsWith('{')) {
        return text;
      }
    } catch {
      // Try next format
    }
  }

  // Last resort: plain UTF-8 text
  return new TextDecoder().decode(bytes);
}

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
