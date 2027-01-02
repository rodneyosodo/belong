/**
 * Response compression and revalidation for slow links (3G and worse).
 *
 * JSON API responses shrink by roughly 70-95% with gzip and repeat requests can be answered
 * with an empty 304 when the browser already has the same version cached. Compression skips
 * binary bodies, tiny responses and very large exports so the server does not buffer or
 * crunch media/backups in memory.
 */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export const MIN_COMPRESS_BYTES = 1024;
export const MAX_COMPRESS_BYTES = 8 * 1024 * 1024;
export const MAX_ETAG_BYTES = 2 * 1024 * 1024;
const MAX_OPTIMIZE_BYTES = Math.max(MAX_COMPRESS_BYTES, MAX_ETAG_BYTES);

const COMPRESSIBLE_TYPES = new Set([
  'application/json',
  'application/javascript',
  'application/ecmascript',
  'application/xml',
  'application/x-www-form-urlencoded',
  'application/graphql-response+json',
  'image/svg+xml',
]);

export function isCompressibleType(contentType: string | null | undefined) {
  if (!contentType) return false;
  const type = contentType.split(';')[0].trim().toLowerCase();
  if (!type) return false;
  if (COMPRESSIBLE_TYPES.has(type)) return true;
  if (type.startsWith('text/')) return true;
  return type.endsWith('+json') || type.endsWith('+xml');
}

/** Parses Accept-Encoding, including quality values and the `*` wildcard. */
export function acceptsGzip(header: string | null | undefined) {
  if (!header) return false;
  let gzipQuality: number | null = null;
  let wildcardQuality: number | null = null;
  for (const part of header.split(',')) {
    const [rawName, ...params] = part.trim().split(';');
    const name = rawName.trim().toLowerCase();
    if (!name) continue;
    let quality = 1;
    for (const param of params) {
      const [key, value] = param.trim().split('=');
      if (key?.trim().toLowerCase() === 'q') {
        const parsed = Number(value);
        quality = Number.isFinite(parsed) ? parsed : 0;
      }
    }
    if (name === 'gzip' || name === 'x-gzip') {
      gzipQuality = Math.max(gzipQuality ?? 0, quality);
    } else if (name === '*') {
      wildcardQuality = Math.max(wildcardQuality ?? 0, quality);
    }
  }
  if (gzipQuality !== null) return gzipQuality > 0;
  return wildcardQuality !== null && wildcardQuality > 0;
}

export function etagFor(body: Uint8Array) {
  const digest = createHash('sha1').update(body).digest('base64url');
  return `W/"${digest}"`;
}

type IfNoneMatch = string | null | undefined;

export function matchesEtag(header: IfNoneMatch, etag: string) {
  if (!header) return false;
  const target = etag.replace(/^W\//, '');
  return header.split(',').some((candidate) => {
    const value = candidate.trim();
    if (value === '*') return true;
    return value.replace(/^W\//, '') === target;
  });
}

type HeaderBag = Headers | Record<string, unknown> | undefined;

export function readHeader(bag: HeaderBag, name: string) {
  if (!bag) return null;
  if (bag instanceof Headers) return bag.get(name);
  const key = Object.keys(bag).find((k) => k.toLowerCase() === name.toLowerCase());
  if (!key) return null;
  const value = bag[key];
  if (Array.isArray(value)) return value.join(', ');
  return typeof value === 'string' ? value : value == null ? null : String(value);
}

function applySetHeaders(headers: Headers, setHeaders: HeaderBag) {
  if (!setHeaders) return headers;
  if (setHeaders instanceof Headers) {
    for (const key of setHeaders.keys()) {
      if (key === 'set-cookie') {
        if (!headers.has('set-cookie')) {
          for (const cookie of setHeaders.getSetCookie()) headers.append('set-cookie', cookie);
        }
      } else if (!headers.has(key)) {
        headers.set(key, setHeaders.get(key) ?? '');
      }
    }
    return headers;
  }
  for (const [key, raw] of Object.entries(setHeaders)) {
    if (raw === undefined || raw === null) continue;
    const value = Array.isArray(raw) ? raw.join(', ') : typeof raw === 'string' ? raw : String(raw);
    if (key.toLowerCase() === 'set-cookie') headers.append('set-cookie', value);
    else if (!headers.has(key)) headers.set(key, value);
  }
  return headers;
}

function appendVary(headers: Headers, value: string) {
  const current = headers.get('vary');
  if (!current) {
    headers.set('vary', value);
    return;
  }
  const values = current.split(',').map((item) => item.trim().toLowerCase());
  if (!values.includes('*') && !values.includes(value.toLowerCase())) {
    headers.set('vary', `${current}, ${value}`);
  }
}

type SetLike = { status?: number | string; headers?: HeaderBag };

function normalizeStatus(status: number | string | undefined): number {
  if (typeof status === 'number') return status;
  if (typeof status === 'string') {
    const parsed = Number(status);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 200;
}

class OversizeBody extends Error {}

/** Exact UTF-8 byte length of a JSON-encoded string, or null if it exceeds the budget. */
function jsonStringBytesLimited(value: string, limit: number): number | null {
  let bytes = 2;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x22 || code === 0x5c) bytes += 2;
    else if (code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d)
      bytes += 2;
    else if (code < 0x20) bytes += 6;
    else if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 6;
    } else if (code >= 0xdc00 && code <= 0xdfff) bytes += 6;
    else bytes += 3;
    if (bytes > limit) return null;
  }
  return bytes;
}

/** Serializes a plain handler result only while it fits in the optimization budget. */
function serializeBody(response: unknown, maxBytes: number) {
  if (typeof response === 'string') {
    return Buffer.byteLength(response, 'utf8') > maxBytes ? null : response;
  }
  if (response && typeof response === 'object') {
    const prototype = Object.getPrototypeOf(response);
    if (prototype !== Object.prototype && prototype !== null && !Array.isArray(response)) {
      return null;
    }
    let remaining = maxBytes;
    try {
      const text = JSON.stringify(response, function (key, value) {
        if (key) {
          remaining -= Buffer.byteLength(key, 'utf8') + 4;
          if (remaining < 0) throw new OversizeBody();
        }
        if (typeof value === 'string') {
          const bytes = jsonStringBytesLimited(value, remaining);
          if (bytes === null) throw new OversizeBody();
          remaining -= bytes;
        } else if (value === null || typeof value === 'boolean') {
          remaining -= 5;
        } else if (typeof value === 'number') {
          remaining -= 24;
        } else if (typeof value === 'object') {
          remaining -= 2;
        }
        if (remaining < 0) throw new OversizeBody();
        return value;
      });
      if (text === undefined || Buffer.byteLength(text, 'utf8') > maxBytes) return null;
      return text;
    } catch (err) {
      if (err instanceof OversizeBody) return null;
      throw err;
    }
  }
  return null;
}

type BoundedRead = { bytes: Uint8Array } | { response: Response };

/** Reads a response body up to `maxBytes`; if it grows larger, rebuilds a replayable stream. */
async function readResponseBodyLimited(response: Response, maxBytes: number): Promise<BoundedRead> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array() };
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.length === 0) continue;
    if (total + value.length > maxBytes) {
      const replay = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.enqueue(value);
        },
        async pull(controller) {
          const next = await reader.read();
          if (next.done) controller.close();
          else if (next.value) controller.enqueue(next.value);
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
      const headers = new Headers(response.headers);
      headers.delete('content-length');
      return {
        response: new Response(replay, {
          status: response.status,
          statusText: response.statusText,
          headers,
        }),
      };
    }
    chunks.push(value);
    total += value.length;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return { bytes };
}

/**
 * Optionally returns a new compressed/cached Response. Returning `undefined` leaves Elysia's
 * normal response handling untouched.
 */
export async function optimizeResponse(
  request: Request,
  response: unknown,
  set: SetLike = {},
): Promise<Response | undefined> {
  if (response == null) return;
  if (response instanceof ReadableStream) return;
  if (typeof response === 'function') return;

  const method = request.method.toUpperCase();
  const canRevalidate = method === 'GET' || method === 'HEAD';
  const path = new URL(request.url).pathname;
  const cacheable = canRevalidate && path.startsWith('/api/') && !path.startsWith('/api/auth/');
  const wantsGzip = acceptsGzip(request.headers.get('accept-encoding'));
  const headers = new Headers();
  let status = 200;
  let bytes: Uint8Array;
  let contentType: string | null = null;
  let fromResponse = false;

  if (response instanceof Response) {
    if (response.status !== 200) return;
    status = response.status;
    for (const [key, value] of response.headers.entries()) headers.set(key, value);
    contentType = headers.get('content-type') ?? readHeader(set.headers, 'content-type');
    if (!isCompressibleType(contentType)) return;
    if (!response.body) return;
    if (headers.has('content-encoding')) return;
    // Unknown-length streams and oversized bodies are left untouched without being read.
    const lengthHeader = headers.get('content-length');
    if (lengthHeader === null) return;
    const knownLength = Number(lengthHeader);
    if (!Number.isFinite(knownLength) || knownLength <= 0 || knownLength > MAX_OPTIMIZE_BYTES) {
      return;
    }
    if (!cacheable && (!wantsGzip || knownLength < MIN_COMPRESS_BYTES)) return;
    const read = await readResponseBodyLimited(response, MAX_OPTIMIZE_BYTES);
    if ('response' in read) return read.response;
    bytes = read.bytes;
    fromResponse = true;
    if (contentType) headers.set('content-type', contentType);
  } else {
    const text = serializeBody(response, MAX_OPTIMIZE_BYTES);
    if (text === null) return;
    status = normalizeStatus(set.status);
    if (status !== 200) return;
    contentType =
      readHeader(set.headers, 'content-type') ??
      (typeof response === 'string' ? 'text/plain; charset=utf-8' : 'application/json');
    if (!isCompressibleType(contentType)) return;
    if (Buffer.byteLength(text, 'utf8') > MAX_OPTIMIZE_BYTES) return;
    headers.set('content-type', contentType);
    bytes = new TextEncoder().encode(text);
  }

  if (bytes.length === 0) {
    if (fromResponse)
      return new Response(bytes as unknown as BodyInit, {
        status,
        headers: applySetHeaders(headers, set.headers),
      });
    return;
  }

  if (cacheable && !headers.has('cache-control') && !readHeader(set.headers, 'cache-control')) {
    headers.set('cache-control', 'private, no-cache');
  }
  appendVary(headers, 'Accept-Encoding');

  let etag: string | null = null;
  if (cacheable && bytes.length <= MAX_ETAG_BYTES) {
    etag = etagFor(bytes);
    headers.set('etag', etag);
    if (matchesEtag(request.headers.get('if-none-match'), etag)) {
      const notModified = applySetHeaders(headers, set.headers);
      notModified.delete('content-length');
      notModified.delete('content-encoding');
      return new Response(null, { status: 304, headers: notModified });
    }
  }

  if (wantsGzip && bytes.length >= MIN_COMPRESS_BYTES && bytes.length <= MAX_COMPRESS_BYTES) {
    const compressed = gzipSync(bytes, { level: 6 });
    if (compressed.length < bytes.length) {
      headers.set('content-encoding', 'gzip');
      headers.set('content-length', String(compressed.length));
      const out = applySetHeaders(headers, set.headers);
      return new Response(
        method === 'HEAD' ? null : (new Uint8Array(compressed) as unknown as BodyInit),
        {
          status,
          headers: out,
        },
      );
    }
  }

  // Rebuild a consumed Response (or a GET with cache headers); otherwise keep Elysia's response.
  if (!fromResponse && !cacheable) return;
  headers.set('content-length', String(bytes.length));
  return new Response(method === 'HEAD' ? null : (bytes as unknown as BodyInit), {
    status,
    headers: applySetHeaders(headers, set.headers),
  });
}
