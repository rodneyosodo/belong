import { describe, expect, test } from 'bun:test';

import { isUploadImageMime, optimizeImage, prepareUploadImage, webpName } from '../src/lib/images';
import { imageObjectKey, mediaObjectKey } from '../src/lib/storage';

const fixture = new Uint8Array(
  await Bun.file(new URL('../../web/public/opengraph-image.png', import.meta.url)).arrayBuffer(),
);

describe('image optimization', () => {
  test('converts a PNG photo to a smaller WebP within the dimension cap', async () => {
    const result = await optimizeImage(fixture, 'image/png', {
      maxDimension: 640,
      quality: 80,
    });
    expect(result).not.toBeNull();
    expect(result!.mime).toBe('image/webp');
    expect(result!.data.length).toBeLessThan(fixture.length);

    const meta = await new Bun.Image(result!.data).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(640);
    expect(meta.height).toBe(336);
  });

  test('does not enlarge images smaller than the cap', async () => {
    const result = await optimizeImage(fixture, 'image/png', {
      maxDimension: 4000,
      quality: 80,
    });
    expect(result).not.toBeNull();
    const meta = await new Bun.Image(result!.data).metadata();
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(630);
  });

  test('leaves GIFs and non-images untouched', async () => {
    expect(
      await optimizeImage(new Uint8Array([0x47, 0x49, 0x46, 0x38]), 'image/gif', {
        maxDimension: 512,
      }),
    ).toBeNull();
    expect(
      await optimizeImage(new TextEncoder().encode('%PDF-1.7'), 'application/pdf', {
        maxDimension: 512,
      }),
    ).toBeNull();
  });

  test('returns null instead of throwing on unreadable image bytes', async () => {
    expect(
      await optimizeImage(new TextEncoder().encode('not a jpeg'), 'image/jpeg', {
        maxDimension: 512,
      }),
    ).toBeNull();
  });

  test('names converted files .webp', () => {
    expect(webpName('Summer at the lake.JPG')).toBe('Summer at the lake.webp');
    expect(webpName('photo')).toBe('photo.webp');
    expect(webpName('')).toBe('image.webp');
  });

  test('accepts raster upload formats including BMP and rejects SVG', () => {
    for (const mime of ['image/bmp', 'image/x-ms-bmp', 'image/tiff', 'image/heic', 'image/jpg']) {
      expect(isUploadImageMime(mime)).toBe(true);
    }
    expect(isUploadImageMime('image/svg+xml')).toBe(false);
    expect(isUploadImageMime('application/pdf')).toBe(false);
  });

  test('passes unsupported raster uploads through unchanged', async () => {
    const bmp = new Uint8Array([0x42, 0x4d, 0x00, 0x00, 0x00, 0x00]);
    const result = await prepareUploadImage(bmp, 'image/bmp', { maxDimension: 512 });
    expect(result.mime).toBe('image/bmp');
    expect(result.data).toEqual(bmp);

    const optimized = await prepareUploadImage(fixture, 'image/png', { maxDimension: 512 });
    expect(optimized.mime).toBe('image/webp');
    expect(optimized.data.length).toBeLessThan(fixture.length);
  });
});

describe('storage keys', () => {
  test('scopes media to its tree and images by id', () => {
    expect(mediaObjectKey('tree-1', 'media-2')).toBe('trees/tree-1/media/media-2');
    expect(imageObjectKey('image-3')).toBe('images/image-3');
  });
});
