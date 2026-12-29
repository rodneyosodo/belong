import { redirect } from '@tanstack/react-router';

import { env } from './env';

const authRoutes = ['/login', '/signup', '/forgot-password', '/reset-password'];

export interface SessionData {
  user: {
    id: string;
    email: string;
    name: string;
    image?: string;
    isAnonymous?: boolean;
  } | null;
  session: {
    id: string;
    userId: string;
  } | null;
}

export async function getSession(): Promise<SessionData | null> {
  try {
    const res = await fetch(`${env.BELONG_BACKEND_URL}/api/auth/get-session`, {
      credentials: 'include',
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export function isAuthRoute(pathname: string): boolean {
  return authRoutes.includes(pathname);
}

export function isPubliclyAccessible(pathname: string): boolean {
  return authRoutes.includes(pathname) || /^\/(tree|person|join)\/[^/]+$/.test(pathname);
}

/** Where to go after signing in. Only paths on this site are followed. */
export function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get('next') ?? '/';
  return /^\/(?![/\\])/.test(next) ? next : '/';
}

export async function authGuard({ location }: { location: { pathname: string } }) {
  const session = await getSession();

  // Guests may still open the sign-up page: that is how they keep their tree.
  if (session?.user && !session.user.isAnonymous && isAuthRoute(location.pathname)) {
    throw redirect({ href: nextPath() });
  }

  if (!session && !isPubliclyAccessible(location.pathname)) {
    throw redirect({ href: `/login?next=${encodeURIComponent(location.pathname)}` });
  }
}
