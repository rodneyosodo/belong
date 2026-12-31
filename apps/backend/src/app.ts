/* eslint-disable no-console */
import { cors } from '@elysiajs/cors';
import { Elysia, type Context } from 'elysia';

import { HttpError, requireTree, requireUser } from './lib/access';
import { auth, frontendUrl, getSessionResponse, invalidateSessionCache } from './lib/auth';
import {
  assertCombinedCanPublish,
  privatizeDependentCombinedTrees,
  withVisibilityLock,
} from './lib/combined';
import { pool } from './lib/db';
import { deleteImageUrl, readImage, saveImage } from './lib/files';
import { isUploadImageMime, normalizeImageMime, prepareUploadImage } from './lib/images';
import { backupRoutes } from './routes/backup';
import { collabRoutes, joinRoutes } from './routes/collab';
import { combinedRoutes } from './routes/combined';
import { fieldRoutes, sourceRoutes } from './routes/extras';
import { familyRoutes, mediaRoutes } from './routes/family';
import { mcpRoutes } from './routes/mcp';
import { mergeRoutes } from './routes/merge';
import { personRoutes, singletonPersonRoutes } from './routes/persons';
import { treeRoutes } from './routes/trees';

const betterAuthView = async (context: Context) => {
  const { request } = context;
  if (['POST', 'GET'].includes(request.method)) {
    const pathname = new URL(request.url).pathname;
    if (request.method === 'POST') {
      // Signing in/out, changing a password or switching organizations can change the session.
      invalidateSessionCache();
      try {
        if (pathname === '/api/auth/organization/update') {
          const payload = (await request
            .clone()
            .json()
            .catch(() => null)) as {
            organizationId?: unknown;
            data?: { isPublic?: unknown };
          } | null;
          const organizationId =
            typeof payload?.organizationId === 'string' ? payload.organizationId : '';
          const isPublic =
            typeof payload?.data?.isPublic === 'boolean' ? payload.data.isPublic : undefined;
          if (organizationId && isPublic !== undefined) {
            return await withVisibilityLock(async () => {
              if (isPublic) await assertCombinedCanPublish(organizationId, false);
              const response = await auth.handler(request);
              if (response.ok && !isPublic) await privatizeDependentCombinedTrees(organizationId);
              return response;
            });
          }
        }
        return await auth.handler(request);
      } finally {
        invalidateSessionCache();
      }
    }
    if (pathname === '/api/auth/get-session') {
      return getSessionResponse(request);
    }
    return auth.handler(request);
  }
  context.set.status = 405;
  return 'Method Not Allowed';
};

/** Reads an avatar/cover upload, resizes it and converts it to WebP for the web. */
async function processedImage(body: unknown, maxDimension: number, quality: number) {
  const file = (body as { file?: unknown } | undefined)?.file;
  if (!(file instanceof File)) throw new HttpError(400, 'No file provided');
  if (!isUploadImageMime(file.type)) throw new HttpError(400, 'File must be an image');
  if (file.size > 5 * 1024 * 1024) throw new HttpError(400, 'File must be under 5MB');
  const original = new Uint8Array(await file.arrayBuffer());
  return prepareUploadImage(original, normalizeImageMime(file.type), { maxDimension, quality });
}

const api = new Elysia({ serve: { maxRequestBodySize: 512 * 1024 * 1024 } })
  .onError({ as: 'global' }, ({ error, code, set }) => {
    const { status, statusCode } = error as { status?: unknown; statusCode?: number };
    // better-auth's APIError carries its numeric code in statusCode.
    const httpStatus =
      statusCode ??
      (typeof status === 'number'
        ? status
        : code === 'NOT_FOUND'
          ? 404
          : code === 'PARSE'
            ? 400
            : 500);
    set.status = httpStatus;
    if (httpStatus >= 500) {
      console.error(error);
      return { error: 'Something went wrong' };
    }
    return { error: (error as Error).message || 'Request failed' };
  })
  .use(
    cors({
      origin: new URL(frontendUrl).origin,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      credentials: true,
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'x-api-key',
        'Mcp-Session-Id',
        'mcp-protocol-version',
      ],
      // Let browsers reuse the preflight result instead of paying a round trip before every write.
      maxAge: 86_400,
    }),
  )
  .all('/api/auth/*', betterAuthView, { parse: 'none' })
  .use(backupRoutes)
  .use(treeRoutes)
  .use(combinedRoutes)
  .use(personRoutes)
  .use(singletonPersonRoutes)
  .use(familyRoutes)
  .use(fieldRoutes)
  .use(sourceRoutes)
  .use(mergeRoutes)
  .use(mediaRoutes)
  .use(collabRoutes)
  .use(joinRoutes)
  .post('/api/upload/avatar', async (context) => {
    const user = await requireUser(context);
    const image = await processedImage(context.body, 512, 82);
    const owner = { type: 'user' as const, id: user.id };
    const saved = await saveImage(image.data, image.mime, owner);
    try {
      await auth.api.updateUser({
        body: { image: saved.url },
        headers: context.request.headers,
      });
    } catch (err) {
      await deleteImageUrl(saved.url, owner).catch(() => {});
      throw err;
    }
    invalidateSessionCache();
    await deleteImageUrl(user.image, owner).catch(() => {});
    return { success: true, image: saved.url };
  })
  .post('/api/upload/cover', async (context) => {
    const treeId = String((context.body as { treeId?: string })?.treeId ?? '');
    await requireTree(context, treeId, 'owner');
    const image = await processedImage(context.body, 1600, 80);
    const { rows } = await pool.query(`SELECT "coverImage" FROM organization WHERE id = $1`, [
      treeId,
    ]);
    const owner = { type: 'tree' as const, id: treeId };
    const saved = await saveImage(image.data, image.mime, owner);
    try {
      await auth.api.updateOrganization({
        body: { organizationId: treeId, data: { coverImage: saved.url } },
        headers: context.request.headers,
      });
    } catch (err) {
      await deleteImageUrl(saved.url, owner).catch(() => {});
      throw err;
    }
    await deleteImageUrl(rows[0]?.coverImage, owner).catch(() => {});
    return { success: true, cover_image: saved.url, image: saved.url };
  })
  .get('/api/images/:imageId', async (context) => {
    const image = await readImage(context.params.imageId);
    if (!image) throw new HttpError(404, 'Not found');
    // Tree covers follow the tree's read policy; avatars are visible to signed-in users.
    if (image.ownerType === 'tree' && image.ownerId) {
      await requireTree(context, image.ownerId, 'read');
    } else {
      await requireUser(context);
    }
    context.set.headers['content-type'] = image.mime;
    context.set.headers['content-length'] = String(image.data.length);
    context.set.headers['x-content-type-options'] = 'nosniff';
    context.set.headers['cache-control'] = 'private, max-age=31536000, immutable';
    return image.data;
  })
  .get('/', () => 'Belong API');

export const app = api.use(mcpRoutes((request) => api.handle(request)));
