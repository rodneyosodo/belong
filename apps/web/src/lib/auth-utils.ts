import { redirect } from '@tanstack/react-router';

import { getSession } from './session';

export { getSession };
export type { SessionData } from './session';

const authRoutes = ['/login', '/signup', '/forgot-password', '/reset-password'];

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
