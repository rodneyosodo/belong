/** Server-side image optimization: resize and re-encode raster photos as WebP. */

export type ImageOptions = {
  /** Longest side of the output in pixels. Smaller images are never enlarged. */
  maxDimension: number;
  /** WebP quality (0-100). */
  quality?: number;
};

export type OptimizedImage = {
  data: Uint8Array;
  mime: 'image/webp';
};

// GIF is left untouched so animated GIFs keep moving. AVIF/HEIC decoding depends on
// OS codecs and is unavailable on Linux; those uploads also pass through unchanged.
const CONVERTIBLE = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Returns WebP bytes for a supported raster image, or null when it can't be optimized. */
export async function optimizeImage(
  input: Uint8Array,
  mime: string,
  options: ImageOptions,
): Promise<OptimizedImage | null> {
  if (!CONVERTIBLE.has(mime)) return null;
  try {
    const image = new Bun.Image(input, {
      autoOrient: true,
      maxPixels: 64 * 1024 * 1024,
    }).resize(options.maxDimension, options.maxDimension, {
      fit: 'inside',
      withoutEnlargement: true,
    });
    const output = await image.webp({ quality: options.quality ?? 80 }).buffer();
    return { data: new Uint8Array(output), mime: 'image/webp' };
  } catch {
    // Some real-world files have odd formats or are truncated; store the original.
    return null;
  }
}

export function webpName(name: string) {
  const base = name.replace(/\.[^./\\]+$/, '').trim();
  return `${base || 'image'}.webp`;
}
