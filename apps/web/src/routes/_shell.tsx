import { createFileRoute, Link, Outlet, useLocation } from '@tanstack/react-router';
import { SidebarInset, SidebarProvider } from '@workspace/ui/components/sidebar';
import { useState } from 'react';

import { AppSidebar } from '@/components/app-sidebar';
import { authClient } from '@/lib/auth-client';

export const Route = createFileRoute('/_shell')({
  component: ShellLayout,
});

function ShellLayout() {
  const { data: session } = authClient.useSession();
  const guest = (session?.user as { isAnonymous?: boolean } | undefined)?.isAnonymous;
  // A tree gets the room; everywhere else the sidebar is open. Each remembers its own choice.
  const kind = useLocation({
    select: (l) => (/^\/tree\/[^/]+$/.test(l.pathname) ? 'tree' : 'page'),
  });
  const [open, setOpen] = useState({ tree: false, page: true });
  return (
    <SidebarProvider
      open={open[kind]}
      onOpenChange={(next) => setOpen((prev) => ({ ...prev, [kind]: next }))}
    >
      {/* Visitors to a public or embedded tree have no trees of their own to list. */}
      {session && <AppSidebar collapsible={kind === 'tree' ? 'offcanvas' : 'icon'} />}
      <SidebarInset className="h-svh min-w-0 overflow-y-auto">
        {guest && (
          <p className="flex shrink-0 flex-wrap justify-center gap-x-2 bg-[#2D2926] px-4 py-2 text-center text-sm text-[#F5F2E9]">
            You’re a guest, so this tree is only reachable from this browser.
            <Link to="/signup" className="font-semibold underline">
              Create an account to keep it
            </Link>
          </p>
        )}
        <Outlet />
      </SidebarInset>
    </SidebarProvider>
  );
}
