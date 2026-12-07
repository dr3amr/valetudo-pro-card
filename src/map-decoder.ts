import { ValetudoMapData, ValetudoMapLayer } from './types';

export async function decodeValetudoMapPayload(rawPayload: unknown): Promise<ValetudoMapData | null> {
  if (!rawPayload) return null;

  try {
    if (
      typeof rawPayload === 'object' &&
      !(rawPayload instanceof Uint8Array) &&
      !(rawPayload instanceof ArrayBuffer)
    ) {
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

      // Handle Python-style b'...\x..' byte literal strings
      if (/^b(['"])/.test(trimmed) && trimmed.endsWith(trimmed[1])) {
        bytes = parsePythonByteLiteral(trimmed.slice(2, -1));
      } else {
        const hasHighBytes = Array.from(trimmed).some((ch) => ch.charCodeAt(0) > 127);
        if (hasHighBytes) {
          bytes = new Uint8Array(trimmed.length);
          for (let i = 0; i < trimmed.length; i++) {
            bytes[i] = trimmed.charCodeAt(i) & 0xff;
          }
        } else {
          bytes = base64ToBytes(trimmed);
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

function parsePythonByteLiteral(inner: string): Uint8Array {
  const out: number[] = [];
  let i = 0;

  while (i < inner.length) {
    if (inner[i] === '\\' && i + 1 < inner.length) {
      const next = inner[i + 1];
      if (next === 'x' && i + 3 < inner.length) {
        const hex = inner.slice(i + 2, i + 4);
        const byteVal = parseInt(hex, 16);
        if (!Number.isNaN(byteVal)) {
          out.push(byteVal);
          i += 4;
          continue;
        }
      }
      if (next === 'n') {
        out.push(0x0a);
        i += 2;
        continue;
      }
      if (next === 'r') {
        out.push(0x0d);
        i += 2;
        continue;
      }
      if (next === 't') {
        out.push(0x09);
        i += 2;
        continue;
      }
      if (next === '\\' || next === "'" || next === '"') {
        out.push(next.charCodeAt(0));
        i += 2;
        continue;
      }
    }

    out.push(inner.charCodeAt(i) & 0xff);
    i += 1;
  }

  return new Uint8Array(out);
}

function base64ToBytes(b64: string): Uint8Array {
  const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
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
