/** Shrinks a photo in the browser so uploads stay small. Files that aren't photos pass through. */
export async function shrinkPhoto(file: File, max = 2048): Promise<File> {
  if (!/^image\/(jpeg|png|webp|avif|heic|heif|bmp)$/.test(file.type)) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size < 1_000_000) return file;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvasFile(canvas, file.name);
}

export async function canvasFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/webp', 0.85);
  });
  if (!blob) throw new Error('This photo could not be processed');
  // Browsers without WebP encoding fall back to PNG, so use the type they produced.
  const type = blob.type || 'image/webp';
  const ext = type === 'image/webp' ? '.webp' : '.png';
  return new File([blob], name.replace(/\.\w+$/, '') + ext, { type });
}
