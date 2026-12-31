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

async function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });
}

export async function canvasFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  let blob = await canvasBlob(canvas, 'image/webp', 0.85);
  // Browsers without WebP encoding fall back to PNG; prefer a smaller JPEG instead.
  if (blob && blob.type !== 'image/webp') {
    blob = (await canvasBlob(canvas, 'image/jpeg', 0.88)) ?? blob;
  }
  if (!blob) throw new Error('This photo could not be processed');
  const type = blob.type || 'image/png';
  const ext = type === 'image/webp' ? '.webp' : type === 'image/jpeg' ? '.jpg' : '.png';
  return new File([blob], name.replace(/\.\w+$/, '') + ext, { type });
}
