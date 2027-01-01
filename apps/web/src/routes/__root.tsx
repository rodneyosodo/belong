import { createRootRoute, Outlet } from '@tanstack/react-router';
import { Toaster } from '@workspace/ui/components/sonner';
import { lazy, Suspense } from 'react';

import { authGuard } from '@/lib/auth-utils';

// The devtools bundle is only downloaded by developers running `vite dev`.
const RouterDevtools = import.meta.env.DEV
  ? lazy(() =>
      import('@tanstack/react-router-devtools').then((m) => ({
        default: m.TanStackRouterDevtools,
      })),
    )
  : null;

const RootLayout = () => (
  <>
    <Outlet />
    <Toaster mobileOffset={{ bottom: 72 }} />
    {RouterDevtools && (
      <div className="hidden md:block">
        <Suspense fallback={null}>
          <RouterDevtools initialIsOpen={false} position="bottom-right" />
        </Suspense>
      </div>
    )}
  </>
);

export const Route = createRootRoute({
  beforeLoad: authGuard,
  component: RootLayout,
});
