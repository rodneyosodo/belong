/** S3-compatible object storage (HS5, MinIO, AWS S3, ...). Falls back to Postgres when unset. */

type S3Config = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  virtualHostedStyle: boolean;
};

function readConfig(): S3Config | null {
  const endpoint = Bun.env.BELONG_S3_ENDPOINT?.trim();
  const bucket = Bun.env.BELONG_S3_BUCKET?.trim();
  const accessKeyId = Bun.env.BELONG_S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = Bun.env.BELONG_S3_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    region: Bun.env.BELONG_S3_REGION?.trim() || 'us-east-1',
    virtualHostedStyle: /^(1|true|yes)$/i.test(Bun.env.BELONG_S3_VIRTUAL_HOSTED_STYLE ?? ''),
  };
}

let client: Bun.S3Client | null | undefined;

function getClient(): Bun.S3Client | null {
  if (client !== undefined) return client;
  const config = readConfig();
  client = config ? new Bun.S3Client(config) : null;
  return client;
}

/** True when object storage is configured; otherwise media/images stay in Postgres. */
export function storageEnabled() {
  return getClient() !== null;
}

function isMissing(err: unknown) {
  const e = err as { code?: string; status?: number; message?: string };
  return (
    e?.code === 'NoSuchKey' ||
    e?.code === 'NotFound' ||
    e?.status === 404 ||
    /NoSuchKey|not found/i.test(e?.message ?? '')
  );
}

export async function putObject(key: string, data: Uint8Array, contentType: string) {
  const s3 = getClient();
  if (!s3) throw new Error('Object storage is not configured');
  await s3.write(key, data, { type: contentType });
}

export async function getObject(key: string): Promise<Uint8Array | null> {
  const s3 = getClient();
  if (!s3) throw new Error('Object storage is not configured');
  try {
    return new Uint8Array(await s3.file(key).arrayBuffer());
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

export async function deleteObject(key: string) {
  const s3 = getClient();
  if (!s3) throw new Error('Object storage is not configured');
  try {
    await s3.delete(key);
  } catch (err) {
    // A missing object is already deleted; surface real failures so they can be retried.
    if (!isMissing(err)) throw err;
  }
}

export const mediaObjectKey = (treeId: string, mediaId: string) =>
  `trees/${treeId}/media/${mediaId}`;

export const imageObjectKey = (imageId: string) => `images/${imageId}`;
