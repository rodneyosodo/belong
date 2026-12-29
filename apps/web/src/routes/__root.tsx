import { createRootRoute, Outlet } from '@tanstack/react-router';
import { TanStackRouterDevtools } from '@tanstack/react-router-devtools';
import { Toaster } from '@workspace/ui/components/sonner';

import { authGuard } from '@/lib/auth-utils';

const RootLayout = () => (
  <>
    <Outlet />
    <Toaster mobileOffset={{ bottom: 72 }} />
    <div className="hidden md:block">
      <TanStackRouterDevtools initialIsOpen={false} position="bottom-right" />
    </div>
  </>
);

export const Route = createRootRoute({
  beforeLoad: authGuard,
  component: RootLayout,
});
