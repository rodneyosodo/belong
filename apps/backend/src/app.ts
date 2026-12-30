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

/** Avatars and covers are small enough to live inline on the row as data URLs. */
async function imageDataUrl(body: unknown) {
  const file = (body as { file?: unknown } | undefined)?.file;
  if (!(file instanceof File)) throw new HttpError(400, 'No file provided');
  if (!file.type.startsWith('image/')) throw new HttpError(400, 'File must be an image');
  if (file.size > 5 * 1024 * 1024) throw new HttpError(400, 'File must be under 5MB');
  return `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`;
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
    await requireUser(context);
    await auth.api.updateUser({
      body: { image: await imageDataUrl(context.body) },
      headers: context.request.headers,
    });
    invalidateSessionCache();
    return { success: true };
  })
  .post('/api/upload/cover', async (context) => {
    const treeId = String((context.body as { treeId?: string })?.treeId ?? '');
    await requireTree(context, treeId, 'owner');
    const coverImage = await imageDataUrl(context.body);
    await auth.api.updateOrganization({
      body: { organizationId: treeId, data: { coverImage } },
      headers: context.request.headers,
    });
    return { success: true, cover_image: coverImage };
  })
  .get('/', () => 'Belong API');

export const app = api.use(mcpRoutes((request) => api.handle(request)));
