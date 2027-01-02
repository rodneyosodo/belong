import { describe, expect, test } from 'bun:test';
import { gunzipSync } from 'node:zlib';

import {
  acceptsGzip,
  isCompressibleType,
  MAX_COMPRESS_BYTES,
  matchesEtag,
  optimizeResponse,
} from '../src/lib/http';

const request = (path: string, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${path}`, { headers });

describe('response compression helpers', () => {
  test('detects compressible content types', () => {
    expect(isCompressibleType('application/json; charset=utf-8')).toBe(true);
    expect(isCompressibleType('text/html')).toBe(true);
    expect(isCompressibleType('image/svg+xml')).toBe(true);
    expect(isCompressibleType('image/webp')).toBe(false);
    expect(isCompressibleType('video/mp4')).toBe(false);
    expect(isCompressibleType(null)).toBe(false);
  });

  test('parses Accept-Encoding with q values and wildcards', () => {
    expect(acceptsGzip('gzip, deflate, br')).toBe(true);
    expect(acceptsGzip('br, gzip;q=0.8')).toBe(true);
    expect(acceptsGzip('br, *;q=0.5')).toBe(true);
    expect(acceptsGzip('gzip;q=0')).toBe(false);
    expect(acceptsGzip('gzip;q=0, *;q=1')).toBe(false);
    expect(acceptsGzip('deflate')).toBe(false);
    expect(acceptsGzip(null)).toBe(false);
  });

  test('matches weak ETags from If-None-Match', () => {
    expect(matchesEtag('W/"abc"', 'W/"abc"')).toBe(true);
    expect(matchesEtag('"abc"', 'W/"abc"')).toBe(true);
    expect(matchesEtag('W/"other", W/"abc"', 'W/"abc"')).toBe(true);
    expect(matchesEtag('*', 'W/"abc"')).toBe(true);
    expect(matchesEtag('W/"other"', 'W/"abc"')).toBe(false);
  });
});

describe('optimizeResponse', () => {
  const large = { people: Array.from({ length: 100 }, (_, i) => ({ id: i, name: `Person ${i}` })) };

  test('gzips large JSON and adds caching headers', async () => {
    const response = await optimizeResponse(
      request('/api/trees/1/bootstrap', { 'accept-encoding': 'gzip' }),
      large,
    );
    expect(response).toBeDefined();
    expect(response!.status).toBe(200);
    expect(response!.headers.get('content-encoding')).toBe('gzip');
    expect(response!.headers.get('cache-control')).toBe('private, no-cache');
    expect(response!.headers.get('vary')).toContain('Accept-Encoding');
    expect(response!.headers.get('etag')).toStartWith('W/"');
    const raw = new Uint8Array(await response!.arrayBuffer());
    expect(raw.length).toBeLessThan(JSON.stringify(large).length / 2);
    const parsed = JSON.parse(gunzipSync(raw).toString('utf8'));
    expect(parsed.people).toHaveLength(100);
  });

  test('returns 304 when the client has the same version', async () => {
    const first = await optimizeResponse(
      request('/api/trees/1/persons', { 'accept-encoding': 'gzip' }),
      large,
    );
    const etag = first!.headers.get('etag')!;
    const second = await optimizeResponse(
      request('/api/trees/1/persons', {
        'accept-encoding': 'gzip',
        'if-none-match': etag,
      }),
      large,
    );
    expect(second!.status).toBe(304);
    expect(await second!.text()).toBe('');
    expect(second!.headers.get('etag')).toBe(etag);
    expect(second!.headers.get('content-encoding')).toBeNull();
  });

  test('does not compress when the client declines gzip', async () => {
    const response = await optimizeResponse(request('/api/trees'), large);
    expect(response).toBeDefined();
    expect(response!.headers.get('content-encoding')).toBeNull();
    expect(await response!.json()).toEqual(large);
  });

  test('leaves small write responses and binary bodies alone', async () => {
    expect(
      await optimizeResponse(new Request('http://localhost/api/trees', { method: 'POST' }), {
        ok: true,
      }),
    ).toBeUndefined();
    const binary = new Response(new Uint8Array(4096), {
      headers: { 'content-type': 'image/webp' },
    });
    expect(await optimizeResponse(request('/api/images/1'), binary)).toBeUndefined();
  });

  test('keeps the body of an untouched MCP response usable', async () => {
    const response = new Response(JSON.stringify({ ok: true }), {
      headers: { 'content-type': 'application/json' },
    });
    expect(
      await optimizeResponse(new Request('http://localhost/mcp', { method: 'POST' }), response),
    ).toBeUndefined();
    expect(await response.json()).toEqual({ ok: true });
  });

  test('never reads or compresses oversized response streams', async () => {
    let pulls = 0;
    const body = () =>
      new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            pulls++;
            controller.enqueue(new Uint8Array(64 * 1024));
          },
        },
        { highWaterMark: 0 },
      );
    const declaredLarge = new Response(body(), {
      headers: {
        'content-type': 'application/json',
        'content-length': String(9 * 1024 * 1024),
      },
    });
    const unknownLength = new Response(body(), {
      headers: { 'content-type': 'application/json' },
    });
    expect(
      await optimizeResponse(
        request('/api/trees/1/backup', { 'accept-encoding': 'gzip' }),
        declaredLarge,
      ),
    ).toBeUndefined();
    expect(
      await optimizeResponse(
        request('/api/trees/1/backup', { 'accept-encoding': 'gzip' }),
        unknownLength,
      ),
    ).toBeUndefined();
    expect(pulls).toBe(0);
    expect(declaredLarge.bodyUsed).toBe(false);
    expect(unknownLength.bodyUsed).toBe(false);
  });

  test('skips serializing oversized plain responses', async () => {
    const huge = { data: 'x'.repeat(MAX_COMPRESS_BYTES + 1) };
    expect(
      await optimizeResponse(request('/api/trees/1/backup', { 'accept-encoding': 'gzip' }), huge),
    ).toBeUndefined();
  });

  test('compresses a Response when its known length is within the limit', async () => {
    const payload = JSON.stringify(large);
    const response = new Response(payload, {
      headers: {
        'content-type': 'application/json',
        'content-length': String(new TextEncoder().encode(payload).length),
      },
    });
    const result = await optimizeResponse(
      request('/api/trees/1/bootstrap', { 'accept-encoding': 'gzip' }),
      response,
    );
    expect(result!.headers.get('content-encoding')).toBe('gzip');
    expect(result!.status).toBe(200);
  });
});
