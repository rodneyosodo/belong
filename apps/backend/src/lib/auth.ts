/* eslint-disable no-console */
import { apiKey } from '@better-auth/api-key';
import { betterAuth } from 'better-auth';
import { username } from 'better-auth/plugins';
import { anonymous } from 'better-auth/plugins';
import { bearer } from 'better-auth/plugins';
import { organization } from 'better-auth/plugins';
import nodemailer from 'nodemailer';

import { pool } from './db';

const smtpHost = Bun.env.BELONG_SMTP_HOST as string;
const smtpUser = Bun.env.BELONG_SMTP_USER as string;
const smtpPass = Bun.env.BELONG_SMTP_PASS as string;
const hasSmtpConfig = !!(smtpHost && smtpUser && smtpPass);

const transporter = hasSmtpConfig
  ? nodemailer.createTransport({
      host: smtpHost,
      port: parseInt(Bun.env.BELONG_SMTP_PORT as string) || 465,
      secure: (Bun.env.BELONG_SMTP_PORT || '465') === '465',
      auth: { user: smtpUser, pass: smtpPass },
    })
  : null;

const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {};

const googleId = Bun.env.BELONG_GOOGLE_CLIENT_ID as string;
const googleSecret = Bun.env.BELONG_GOOGLE_CLIENT_SECRET as string;
if (googleId && googleSecret) {
  socialProviders.google = { clientId: googleId, clientSecret: googleSecret };
}

const githubId = Bun.env.BELONG_GITHUB_CLIENT_ID as string;
const githubSecret = Bun.env.BELONG_GITHUB_CLIENT_SECRET as string;
if (githubId && githubSecret) {
  socialProviders.github = { clientId: githubId, clientSecret: githubSecret };
}

export const frontendUrl = (Bun.env.BELONG_FRONTEND_URL as string) || 'http://localhost:5091';

export const auth = betterAuth({
  baseURL: (Bun.env.BETTER_AUTH_URL as string) || 'http://localhost:5090',
  trustedOrigins: [frontendUrl],
  database: pool,
  emailAndPassword: {
    enabled: true,
    sendResetPassword: async ({ user, url }) => {
      if (!transporter) {
        console.log('SMTP not configured. Password reset requested for:', {
          email: user.email,
          url,
        });
        return;
      }
      try {
        await transporter.sendMail({
          from: Bun.env.BELONG_SMTP_FROM as string,
          to: user.email,
          subject: 'Reset your Belong password',
          text: `Reset your password here: ${url}`,
          html: `
            <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
              <h1 style="color: #2D2926;">Belong</h1>
              <p>Click the button below to reset your password. This link expires in 1 hour.</p>
              <a href="${url}"
                 style="display: inline-block; padding: 12px 24px; background: #2D2926; color: white;
                        text-decoration: none; border-radius: 6px; margin: 16px 0;">
                Reset password
              </a>
              <p style="color: #5E5954; font-size: 14px;">
                If you didn't request this, you can safely ignore this email.
              </p>
            </div>
          `,
        });
        console.log(`Password reset email sent to ${user.email}`);
      } catch (err) {
        console.error(`Failed to send password reset email to ${user.email}:`, err);
      }
    },
  },
  plugins: [
    username(),
    anonymous({
      // A guest who signs up keeps the trees they started. The guest user is deleted afterwards.
      onLinkAccount: async ({ anonymousUser, newUser }) => {
        const ids = [newUser.user.id, anonymousUser.user.id];
        await pool.query(`UPDATE member SET "userId" = $1 WHERE "userId" = $2`, ids);
        for (const table of [
          'memories',
          'persons',
          'places',
          'media',
          'person_history',
          'person_merges',
          'sources',
          'tree_revisions',
        ]) {
          await pool.query(`UPDATE ${table} SET created_by = $1 WHERE created_by = $2`, ids);
        }
        await pool.query(`UPDATE messages SET user_id = $1 WHERE user_id = $2`, ids);
        await pool.query(`UPDATE audit_log SET actor_user_id = $1 WHERE actor_user_id = $2`, ids);
        // Snapshots keep author ids inline, so a revision saved before signup needs the
        // replacement account too or restoring it would lose the author.
        const remap = (value: unknown): unknown => {
          if (typeof value === 'string')
            return value === anonymousUser.user.id ? newUser.user.id : value;
          if (Array.isArray(value)) return value.map(remap);
          if (value && typeof value === 'object') {
            return Object.fromEntries(
              Object.entries(value as Record<string, unknown>).map(([key, item]) => [
                key,
                remap(item),
              ]),
            );
          }
          return value;
        };
        const revisions = await pool.query(
          `SELECT id, snapshot FROM tree_revisions WHERE snapshot::text LIKE '%' || $1 || '%'`,
          [anonymousUser.user.id],
        );
        for (const row of revisions.rows as { id: string; snapshot: unknown }[]) {
          await pool.query(`UPDATE tree_revisions SET snapshot = $2::jsonb WHERE id = $1`, [
            row.id,
            JSON.stringify(remap(row.snapshot)),
          ]);
        }
      },
    }),
    bearer(),
    organization({
      schema: {
        organization: {
          additionalFields: {
            description: {
              type: 'string',
              defaultValue: '',
              input: true,
              required: false,
            },
            coverImage: {
              type: 'string',
              defaultValue: '',
              input: true,
              required: false,
            },
            isPublic: {
              type: 'boolean',
              defaultValue: false,
              input: true,
              required: false,
            },
          },
        },
      },
      async sendInvitationEmail(data) {
        if (!transporter) {
          console.log('SMTP not configured. Invitation for:', {
            email: data.email,
            org: data.organization.name,
            id: data.id,
          });
          return;
        }
        const inviteLink = `${frontendUrl}/invitation/${data.id}`;
        try {
          await transporter.sendMail({
            from: Bun.env.BELONG_SMTP_FROM as string,
            to: data.email,
            subject: `You're invited to join "${data.organization.name}" on Belong`,
            html: `
              <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
                <h1 style="color: #2D2926;">Belong</h1>
                <p><strong>${data.inviter.user.name}</strong> has invited you to join the family tree <strong>${data.organization.name}</strong>.</p>
                <a href="${inviteLink}"
                   style="display: inline-block; padding: 12px 24px; background: #2F5D4A; color: white;
                          text-decoration: none; border-radius: 6px; margin: 16px 0;">
                  Accept invitation
                </a>
                <p style="color: #5E5954; font-size: 14px;">
                  If you didn't expect this invitation, you can safely ignore this email.
                </p>
              </div>
            `,
          });
        } catch (err) {
          console.error(`Failed to send invitation email to ${data.email}:`, err);
        }
      },
    }),
    apiKey({
      apiKeyHeaders: ['x-api-key'],
      customAPIKeyGetter: (ctx) => {
        const headers = ctx.headers ?? ctx.request?.headers;
        const dedicated = headers?.get('x-api-key');
        if (dedicated) return dedicated;
        const authorization = headers?.get('authorization');
        if (authorization?.toLowerCase().startsWith('bearer ')) {
          const token = authorization.slice(7).trim();
          if (token.startsWith('belong_')) return token;
        }
        return null;
      },
      defaultPrefix: 'belong_',
      requireName: true,
      enableMetadata: true,
      enableSessionForAPIKeys: true,
      rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 600 },
      keyExpiration: {
        defaultExpiresIn: 60 * 60 * 24 * 90,
        minExpiresIn: 1,
        maxExpiresIn: 365,
      },
    }),
  ],
  socialProviders: Object.keys(socialProviders).length > 0 ? socialProviders : undefined,
});

export type Session = Awaited<ReturnType<typeof auth.api.getSession>>;

/**
 * The session already looked up for a request. Access checks store it here so audit
 * attribution does not validate an API key a second time (which would also consume quota).
 */
const requestSessions = new WeakMap<Request, Session>();

export function rememberRequestSession(request: Request, session: Session) {
  requestSessions.set(request, session);
  return session;
}

export function rememberedRequestSession(request: Request): { known: boolean; session: Session } {
  return { known: requestSessions.has(request), session: requestSessions.get(request) ?? null };
}

const SESSION_CACHE_TTL_MS = 15_000;
const sessionCache = new Map<string, { session: Session; expires: number }>();
const sessionResponseCache = new Map<
  string,
  { body: string; status: number; headers: Headers; expires: number }
>();
let cacheGeneration = 0;

/**
 * API keys are validated per request (so quota and revocation always apply); keep them out of
 * both session caches.
 */
function usesApiKey(headers: Headers) {
  if (headers.get('x-api-key')) return true;
  const authorization = headers.get('authorization');
  return (
    !!authorization?.toLowerCase().startsWith('bearer ') &&
    authorization.slice(7).trim().startsWith('belong_')
  );
}

/**
 * Key by every credential better-auth could authenticate, so unrelated cookies (analytics,
 * CDN) don't split the cache and a shared header can't reuse another user's session.
 */
export function sessionCacheKey(headers: Headers) {
  if (usesApiKey(headers)) return '';
  const parts: string[] = [];
  const cookie = headers.get('cookie');
  if (cookie) {
    for (const pair of cookie.split(';')) {
      const index = pair.indexOf('=');
      if (index === -1) continue;
      const name = pair.slice(0, index).trim();
      if (
        name === 'better-auth.session_token' ||
        name === '__Secure-better-auth.session_token' ||
        name === '__Host-better-auth.session_token'
      ) {
        parts.push(`${name}=${pair.slice(index + 1).trim()}`);
      }
    }
  }
  const authorization = headers.get('authorization');
  if (authorization) parts.push(`authorization:${authorization}`);
  return parts.join('\n');
}

/** Drop cached sessions after anything that can change or revoke the current session. */
export function invalidateSessionCache() {
  cacheGeneration++;
  sessionCache.clear();
  sessionResponseCache.clear();
}

/** Cached raw response for GET /get-session, keeping better-auth's headers and refresh behavior. */
export async function getSessionResponse(request: Request) {
  const key = sessionCacheKey(request.headers);
  if (!key || new URL(request.url).searchParams.has('disableRefresh')) {
    return auth.handler(request);
  }

  const now = Date.now();
  const cached = sessionResponseCache.get(key);
  if (cached && cached.expires > now) {
    return new Response(cached.body, { status: cached.status, headers: cached.headers });
  }

  const generation = cacheGeneration;
  const response = await auth.handler(request);
  const body = await response.text();
  let expires = now + SESSION_CACHE_TTL_MS;
  try {
    const parsed = JSON.parse(body);
    if (!parsed?.session?.expiresAt) expires = now + 2_000;
    else {
      const sessionExpiry = new Date(parsed.session.expiresAt).getTime();
      if (Number.isFinite(sessionExpiry)) expires = Math.min(expires, sessionExpiry);
    }
  } catch {
    expires = now;
  }
  if (response.status === 200 && expires > now && generation === cacheGeneration) {
    const headers = new Headers(response.headers);
    headers.delete('set-cookie');
    headers.delete('content-length');
    if (sessionResponseCache.size >= 10_000) sessionResponseCache.clear();
    sessionResponseCache.set(key, {
      body,
      status: response.status,
      headers,
      expires,
    });
  }
  return new Response(body, { status: response.status, headers: response.headers });
}

/** Session lookup for API handlers; repeated calls within a burst avoid another auth query. */
export async function getSessionCached(headers: Headers) {
  const key = sessionCacheKey(headers);
  if (!key) return auth.api.getSession({ headers });

  const now = Date.now();
  const cached = sessionCache.get(key);
  if (cached && cached.expires > now) return cached.session;

  const generation = cacheGeneration;
  const session = await auth.api.getSession({ headers });
  let expires = now + SESSION_CACHE_TTL_MS;
  if (!session) {
    expires = now + 2_000;
  } else {
    const sessionExpiry = new Date(session.session.expiresAt).getTime();
    if (Number.isFinite(sessionExpiry)) expires = Math.min(expires, sessionExpiry);
  }

  if (expires > now && generation === cacheGeneration) {
    if (sessionCache.size >= 10_000) sessionCache.clear();
    sessionCache.set(key, { session, expires });
  }
  return session;
}
