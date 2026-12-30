import { apiKeyClient } from '@better-auth/api-key/client';
import { anonymousClient, usernameClient } from 'better-auth/client/plugins';
import { organizationClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

import { env } from './env';
import { clearSession, invalidateSession, useSession } from './session';

export const authClient = createAuthClient({
  baseURL: env.BELONG_BACKEND_URL,
  plugins: [usernameClient(), anonymousClient(), organizationClient(), apiKeyClient()],
  fetchOptions: {
    onSuccess(context) {
      if (String(context.request.method).toUpperCase() === 'GET') return;
      const url =
        typeof context.request.url === 'string'
          ? context.request.url
          : context.request.url.toString();
      if (url.includes('/sign-out')) clearSession();
      else invalidateSession();
    },
  },
});

export const { signIn, signUp } = authClient;
export { useSession };
