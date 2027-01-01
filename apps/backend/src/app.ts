/* eslint-disable no-console */
import { cors } from '@elysiajs/cors';
import { Elysia, type Context } from 'elysia';

import { HttpError, requireTree, requireUser } from './lib/access';
import { auditFor, resolveActor } from './lib/audit';
import {
  auth,
  frontendUrl,
  getSessionCached,
  getSessionResponse,
  invalidateSessionCache,
} from './lib/auth';
import {
  assertCombinedCanPublish,
  privatizeDependentCombinedTrees,
  withVisibilityLock,
} from './lib/combined';
import { pool } from './lib/db';
import { deleteImageUrl, readImage, saveImage } from './lib/files';
import { optimizeResponse } from './lib/http';
import { isUploadImageMime, normalizeImageMime, prepareUploadImage } from './lib/images';
import { backupRoutes } from './routes/backup';
import { collabRoutes, joinRoutes } from './routes/collab';
import { combinedRoutes } from './routes/combined';
import { fieldRoutes, sourceRoutes } from './routes/extras';
import { familyRoutes, mediaRoutes } from './routes/family';
import { historyRoutes } from './routes/history';
import { mcpRoutes } from './routes/mcp';
import { mergeRoutes } from './routes/merge';
import { personRoutes, singletonPersonRoutes } from './routes/persons';
import { treeRoutes } from './routes/trees';

type AuthAuditBefore =
  | {
      kind: 'org';
      organizationId: string;
      name?: string;
      description?: string;
      coverImage?: string;
      isPublic?: boolean;
    }
  | { kind: 'org-delete'; organizationId: string; name: string }
  | { kind: 'leave'; organizationId: string; name: string }
  | { kind: 'invitation'; organizationId: string; email: string; role: string }
  | { kind: 'invite'; organizationId: string; email: string; role: string }
  | {
      kind: 'member';
      organizationId: string;
      name: string;
      email: string;
      role: string;
      memberId: string;
    }
  | null;

const effectiveOrganizationId = async (
  request: Request,
  payload: Record<string, any> | null,
): Promise<string> => {
  if (typeof payload?.organizationId === 'string' && payload.organizationId) {
    return payload.organizationId;
  }
  const session = await getSessionCached(request.headers);
  const active = (session?.session as { activeOrganizationId?: unknown } | undefined)
    ?.activeOrganizationId;
  return typeof active === 'string' ? active : '';
};

const auditBefore = async (
  pathname: string,
  payload: Record<string, any> | null,
  request: Request,
): Promise<AuthAuditBefore> => {
  if (!payload) return null;
  const orgId = await effectiveOrganizationId(request, payload);
  if (pathname === '/api/auth/organization/update' && orgId) {
    const { rows } = await pool.query(
      `SELECT name, description, "coverImage" AS "coverImage", "isPublic" AS "isPublic"
       FROM organization WHERE id = $1`,
      [orgId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      kind: 'org',
      organizationId: orgId,
      name: row.name,
      description: row.description ?? '',
      coverImage: row.coverImage ?? '',
      isPublic: !!row.isPublic,
    };
  }
  if (pathname === '/api/auth/organization/delete' && orgId) {
    const { rows } = await pool.query(`SELECT name FROM organization WHERE id = $1`, [orgId]);
    if (!rows[0]) return null;
    return { kind: 'org-delete', organizationId: orgId, name: rows[0].name };
  }
  if (pathname === '/api/auth/organization/leave' && orgId) {
    const { rows } = await pool.query(`SELECT name FROM organization WHERE id = $1`, [orgId]);
    return { kind: 'leave', organizationId: orgId, name: rows[0]?.name ?? 'a tree' };
  }
  if (pathname === '/api/auth/organization/invite-member' && orgId) {
    return {
      kind: 'invite',
      organizationId: orgId,
      email: typeof payload.email === 'string' ? payload.email : '',
      role: payload.role === 'admin' ? 'admin' : 'member',
    };
  }
  if (
    [
      '/api/auth/organization/cancel-invitation',
      '/api/auth/organization/accept-invitation',
      '/api/auth/organization/reject-invitation',
    ].includes(pathname) &&
    typeof payload.invitationId === 'string'
  ) {
    const { rows } = await pool.query(
      `SELECT "organizationId" AS organization_id, email, role FROM invitation WHERE id = $1`,
      [payload.invitationId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      kind: 'invitation',
      organizationId: row.organization_id,
      email: row.email,
      role: row.role ?? 'member',
    };
  }
  if (
    ['/api/auth/organization/update-member-role', '/api/auth/organization/remove-member'].includes(
      pathname,
    ) &&
    orgId
  ) {
    const { rows } = await pool.query(
      `SELECT m.id, m.role, u.name, u.email
       FROM member m JOIN "user" u ON u.id = m."userId"
       WHERE m."organizationId" = $1
         AND (m.id = $2 OR u.email = $2 OR u.id = $2)
       LIMIT 1`,
      [
        orgId,
        typeof payload.memberId === 'string'
          ? payload.memberId
          : typeof payload.memberIdOrEmail === 'string'
            ? payload.memberIdOrEmail
            : '',
      ],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      kind: 'member',
      organizationId: orgId,
      memberId: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
    };
  }
  return null;
};

const auditAfter = async (
  context: Context,
  pathname: string,
  payload: Record<string, any> | null,
  before: AuthAuditBefore,
  response: Response,
) => {
  if (!response.ok) return;
  const actor = await resolveActor(context.request);
  if (pathname === '/api/auth/organization/create') {
    const created = (await response
      .clone()
      .json()
      .catch(() => null)) as Record<string, any> | null;
    const orgId = typeof created?.id === 'string' ? created.id : '';
    if (orgId) {
      const name = typeof created?.name === 'string' ? created.name : (payload?.name ?? 'tree');
      const description = typeof payload?.description === 'string' ? payload.description : '';
      await auditFor(context, orgId, 'tree.create', {
        actor,
        entityType: 'tree',
        entityId: orgId,
        summary: `created tree “${name}”`,
        changes: { name: ['', name], description: ['', description], is_public: [false, false] },
      });
    }
    return;
  }
  if (!before) return;
  if (before.kind === 'org') {
    const data = (payload?.data ?? {}) as Record<string, any>;
    const changes: Record<string, unknown> = {};
    if (data.name !== undefined && data.name !== before.name)
      changes.name = [before.name ?? '', data.name];
    if (data.description !== undefined && data.description !== before.description)
      changes.description = [before.description ?? '', data.description];
    if (data.coverImage !== undefined && data.coverImage !== before.coverImage)
      changes.cover_image = [before.coverImage ?? '', data.coverImage];
    if (data.isPublic !== undefined && !!data.isPublic !== before.isPublic)
      changes.is_public = [before.isPublic, !!data.isPublic];
    if (Object.keys(changes).length > 0) {
      await auditFor(context, before.organizationId, 'tree.update', {
        actor,
        entityType: 'tree',
        entityId: before.organizationId,
        summary: 'updated tree settings',
        changes,
      });
    }
    return;
  }
  if (before.kind === 'org-delete') {
    await auditFor(context, before.organizationId, 'tree.delete', {
      actor,
      entityType: 'tree',
      entityId: before.organizationId,
      summary: `deleted tree “${before.name}”`,
      version: false,
      metadata: { name: before.name },
    });
    return;
  }
  if (before.kind === 'leave') {
    await auditFor(context, before.organizationId, 'member.leave', {
      actor,
      entityType: 'member',
      entityId: actor.userId,
      summary: `left the tree`,
      metadata: { name: before.name },
      version: false,
    });
    return;
  }
  if (before.kind === 'invite') {
    const invited = (await response
      .clone()
      .json()
      .catch(() => null)) as Record<string, any> | null;
    await auditFor(context, before.organizationId, 'member.invite', {
      actor,
      entityType: 'invitation',
      entityId: typeof invited?.id === 'string' ? invited.id : null,
      summary: `invited ${before.email || 'someone'} as ${before.role === 'admin' ? 'a contributor' : 'a viewer'}`,
      metadata: { email: before.email, role: before.role },
      version: false,
    });
    return;
  }
  if (before.kind === 'invitation') {
    if (pathname.endsWith('/cancel-invitation')) {
      await auditFor(context, before.organizationId, 'member.invite_cancel', {
        actor,
        entityType: 'invitation',
        entityId: payload?.invitationId ?? null,
        summary: `cancelled the invitation for ${before.email}`,
        metadata: { email: before.email, role: before.role },
        version: false,
      });
    } else if (pathname.endsWith('/accept-invitation')) {
      await auditFor(context, before.organizationId, 'member.join', {
        actor,
        entityType: 'member',
        entityId: actor.userId,
        summary: `accepted an invitation as ${before.role === 'admin' ? 'a contributor' : 'a viewer'}`,
        metadata: { email: before.email, role: before.role },
        version: false,
      });
    } else if (pathname.endsWith('/reject-invitation')) {
      await auditFor(context, before.organizationId, 'member.invite_reject', {
        actor,
        entityType: 'invitation',
        entityId: payload?.invitationId ?? null,
        summary: `declined the invitation for ${before.email}`,
        metadata: { email: before.email, role: before.role },
        version: false,
      });
    }
    return;
  }
  if (before.kind === 'member') {
    if (pathname.endsWith('/update-member-role')) {
      const nextRole = payload?.role ?? before.role;
      await auditFor(context, before.organizationId, 'member.role', {
        actor,
        entityType: 'member',
        entityId: before.memberId,
        summary: `changed ${before.name}'s role to ${nextRole === 'admin' ? 'contributor' : 'viewer'}`,
        changes: { role: [before.role, nextRole] },
        metadata: { email: before.email },
        version: false,
      });
    } else if (pathname.endsWith('/remove-member')) {
      await auditFor(context, before.organizationId, 'member.remove', {
        actor,
        entityType: 'member',
        entityId: before.memberId,
        summary: `removed ${before.name} from the tree`,
        metadata: { email: before.email, role: before.role },
        version: false,
      });
    }
  }
};

const safeAuditAfter = async (
  context: Context,
  pathname: string,
  payload: Record<string, any> | null,
  before: AuthAuditBefore,
  response: Response,
) => {
  try {
    await auditAfter(context, pathname, payload, before, response);
  } catch (err) {
    console.error(
      `Failed to audit ${pathname} for tree ${payload?.organizationId ?? before?.organizationId ?? 'unknown'}:`,
      err,
    );
  }
};

const betterAuthView = async (context: Context) => {
  const { request } = context;
  if (['POST', 'GET'].includes(request.method)) {
    const pathname = new URL(request.url).pathname;
    const isOrgAction = pathname.startsWith('/api/auth/organization/');
    if (request.method === 'POST') {
      // Signing in/out, changing a password or switching organizations can change the session.
      invalidateSessionCache();
      const payload = isOrgAction
        ? ((await request
            .clone()
            .json()
            .catch(() => null)) as Record<string, any> | null)
        : null;
      const before = await auditBefore(pathname, payload, request);
      try {
        if (pathname === '/api/auth/organization/update') {
          const organizationId =
            typeof payload?.organizationId === 'string' ? payload.organizationId : '';
          const isPublic =
            typeof payload?.data?.isPublic === 'boolean' ? payload.data.isPublic : undefined;
          if (organizationId && isPublic !== undefined) {
            return await withVisibilityLock(async () => {
              if (isPublic) await assertCombinedCanPublish(organizationId, false);
              const response = await auth.handler(request);
              if (response.ok && !isPublic) await privatizeDependentCombinedTrees(organizationId);
              await safeAuditAfter(context, pathname, payload, before, response);
              return response;
            });
          }
        }
        const response = await auth.handler(request);
        if (isOrgAction) await safeAuditAfter(context, pathname, payload, before, response);
        return response;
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
  .onAfterHandle({ as: 'global' }, async (context) => {
    const optimized = await optimizeResponse(context.request, context.response, context.set);
    if (optimized) return optimized;
  })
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
  .use(historyRoutes)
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
    const actor = await resolveActor(context.request);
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
    const previousCover = rows[0]?.coverImage;
    if (previousCover) {
      // Older revisions may still need this cover image when checked out.
      const referenced = await pool.query(
        `SELECT 1 FROM tree_revisions
         WHERE organization_id = $1 AND snapshot->'tree'->>'cover_image' = $2 LIMIT 1`,
        [treeId, previousCover],
      );
      if (referenced.rows.length === 0) {
        await deleteImageUrl(previousCover, owner).catch(() => {});
      }
    }
    await auditFor(context, treeId, 'tree.cover', {
      actor,
      entityType: 'tree',
      entityId: treeId,
      summary: 'updated the tree cover',
      changes: { cover_image: [rows[0]?.coverImage ?? '', saved.url] },
    });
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
