import { useNavigate } from '@tanstack/react-router';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@workspace/ui/components/sidebar';
import { GitBranchIcon, TreesIcon, Share2Icon, UploadIcon, UserRoundIcon } from 'lucide-react';
import * as React from 'react';
import { useState } from 'react';

import { NavMain } from '@/components/nav-main';
import { NavUser } from '@/components/nav-user';
import { mediaUrl, treeApi, type Tree } from '@/lib/api';
import { useSession } from '@/lib/auth-client';

interface AppSidebarProps extends React.ComponentProps<typeof Sidebar> {
  onTreesChanged?: () => void;
}

export function AppSidebar({ onTreesChanged: _onTreesChanged, ...props }: AppSidebarProps) {
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const go = (to: '/' | '/import' | '/profile') => {
    if (isMobile) setOpenMobile(false);
    if (to === '/import') navigate({ to, search: { treeId: '' } });
    else navigate({ to });
  };
  const { data: session } = useSession();
  const user = session?.user;

  const [ownedTrees, setOwnedTrees] = useState<Tree[]>([]);
  const [sharedTrees, setSharedTrees] = useState<Tree[]>([]);
  const [loaded, setLoaded] = useState(false);

  const loadTrees = React.useCallback(async () => {
    try {
      const data = await treeApi.list();
      setOwnedTrees(data.owned);
      setSharedTrees(data.shared);
    } catch {}
    setLoaded(true);
  }, []);

  React.useEffect(() => {
    if (session?.user) loadTrees();
  }, [session?.user, loadTrees]);

  React.useEffect(() => {
    const handler = () => loadTrees();
    window.addEventListener('trees-changed', handler);
    return () => window.removeEventListener('trees-changed', handler);
  }, [loadTrees]);

  const navMain = [
    {
      title: 'My Trees',
      url: '/',
      icon: <TreesIcon />,
      isActive: true,
      items: ownedTrees.map((t) => ({
        title: t.name,
        url: `/tree/${t.id}`,
        count: Number(t.person_count ?? 0),
        badge: t.kind === 'combined' ? 'Combined' : undefined,
      })),
    },
    {
      title: 'Shared with Me',
      url: '#',
      icon: <Share2Icon />,
      items: sharedTrees.map((t) => ({
        title: t.name,
        url: `/tree/${t.id}`,
        count: Number(t.person_count ?? 0),
        badge: t.kind === 'combined' ? 'Combined' : undefined,
      })),
    },
  ];

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" onClick={() => go('/')} tooltip="Belong">
              <div className="bg-sidebar-primary text-sidebar-primary-foreground flex aspect-square size-8 items-center justify-center rounded-lg">
                <GitBranchIcon className="size-4" />
              </div>
              <div className="grid flex-1 text-start leading-tight">
                <span className="truncate text-lg font-semibold">Belong</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {loaded && <NavMain items={navMain} />}
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={() => go('/import')}>
                <UploadIcon />
                <span>Import GEDCOM</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={() => go('/profile')}>
                <UserRoundIcon />
                <span>Profile</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <NavUser
          user={{
            name: user?.name ?? 'User',
            email: user?.email ?? '',
            avatar: mediaUrl(user?.image ?? ''),
          }}
        />
      </SidebarFooter>
      {props.collapsible !== 'offcanvas' && <SidebarRail />}
    </Sidebar>
  );
}
