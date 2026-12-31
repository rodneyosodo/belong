import { createFileRoute, useNavigate } from '@tanstack/react-router';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@workspace/ui/components/breadcrumb';
import { Separator } from '@workspace/ui/components/separator';
import { SidebarTrigger } from '@workspace/ui/components/sidebar';
import { Skeleton } from '@workspace/ui/components/skeleton';
import {
  UsersIcon,
  GitBranchIcon,
  UserPlusIcon,
  SearchIcon,
  PlusIcon,
  Trash2Icon,
  CombineIcon,
} from 'lucide-react';
import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';

import { NewTreeDialog } from '@/components/new-tree-dialog';
import { backupApi, mediaUrl, treeApi, type Tree } from '@/lib/api';

export const Route = createFileRoute('/_shell/')({
  component: HomePage,
});

function CombinedBadge() {
  return (
    <span className="absolute top-2 left-2 z-10 inline-flex items-center gap-1 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-semibold text-[#2F5D4A] shadow-sm">
      <CombineIcon className="size-3" /> Combined
    </span>
  );
}

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Updated just now';
  if (mins < 60) return `Updated ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Updated ${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `Updated ${days}d ago`;
  return `Updated ${Math.floor(days / 7)}w ago`;
}

function HomePage() {
  const [newTreeOpen, setNewTreeOpen] = useState(false);
  const [ownedTrees, setOwnedTrees] = useState<Tree[]>([]);
  const [sharedTrees, setSharedTrees] = useState<Tree[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const restoreInput = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const loadTrees = useCallback(async () => {
    try {
      const data = await treeApi.list();
      setOwnedTrees(data.owned);
      setSharedTrees(data.shared);
    } catch {
      toast.error('Failed to load trees');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTrees();
  }, [loadTrees]);

  const handleDeleteTree = async (id: string) => {
    try {
      await treeApi.delete(id);
      setOwnedTrees((prev) => prev.filter((t) => t.id !== id));
      setSharedTrees((prev) => prev.filter((t) => t.id !== id));
      window.dispatchEvent(new Event('trees-changed'));
      toast.success('Tree deleted');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete tree');
    }
  };

  const handleRestore = async (file: File) => {
    try {
      const tree = await backupApi.restore(await file.text());
      window.dispatchEvent(new Event('trees-changed'));
      toast.success(`"${tree.name}" restored`);
      navigate({ to: '/tree/$id', params: { id: tree.id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to restore the backup');
    }
  };

  const allTrees = [...ownedTrees, ...sharedTrees];
  const totalPeople = allTrees.reduce((sum, t) => sum + (t.person_count ?? 0), 0);
  const matches = (t: Tree) =>
    `${t.name} ${t.description}`.toLowerCase().includes(query.trim().toLowerCase());

  const stats = [
    { value: String(allTrees.length), label: 'Family trees', icon: GitBranchIcon },
    { value: String(totalPeople), label: 'People', icon: UsersIcon },
    { value: String(sharedTrees.length), label: 'Shared with me', icon: UserPlusIcon },
  ];

  return (
    <>
      <header className="flex h-16 shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
        <div className="flex min-w-0 items-center gap-2 px-3 md:px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator
            orientation="vertical"
            className="mr-2 hidden data-[orientation=vertical]:h-4 sm:block"
          />
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem className="hidden md:block">
                <BreadcrumbLink href="/">Belong</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator className="hidden md:block" />
              <BreadcrumbItem>
                <BreadcrumbPage>Dashboard</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2 px-3 md:gap-4 md:px-4">
          <div className="relative hidden items-center md:flex">
            <SearchIcon className="absolute left-3 size-4 text-[#8C8782]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search trees"
              aria-label="Search trees"
              className="h-9 rounded-lg border border-[#DAD6C9] bg-[#F5F2E9] pr-4 pl-9 text-sm text-[#2D2926] outline-none placeholder:text-[#8C8782]"
            />
          </div>
          <button
            onClick={() => restoreInput.current?.click()}
            className="rounded-lg border border-[#DAD6C9] bg-white px-3 py-2 text-sm font-medium text-[#2D2926] hover:bg-[#F5F2E9]"
          >
            Restore<span className="max-sm:sr-only"> backup</span>
          </button>
          <input
            ref={restoreInput}
            type="file"
            accept=".json,application/json"
            aria-label="Choose a backup file"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleRestore(file);
              e.target.value = '';
            }}
          />
          <button
            onClick={() => setNewTreeOpen(true)}
            className="flex items-center gap-2 rounded-lg bg-[#2F5D4A] px-4 py-2 text-sm font-medium text-[#F5F2E9] hover:bg-[#264C3C]"
          >
            <PlusIcon className="size-4" />
            <span className="max-sm:sr-only">New Tree</span>
          </button>
        </div>
      </header>
      <div className="flex flex-1 flex-col gap-6 p-6 max-md:gap-4 max-md:p-4">
        <div className="grid grid-cols-3 gap-2 md:gap-4">
          {stats.map((stat) => {
            const Icon = stat.icon;
            return (
              <div
                key={stat.label}
                className="rounded-2xl border border-[#DAD6C9] bg-[#E8E4D8] p-3 shadow-sm md:p-5"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-mono text-2xl font-semibold text-[#2D2926] md:text-3xl">
                      {loading ? '—' : stat.value}
                    </p>
                    <p className="mt-1 text-xs text-[#5E5954] md:text-sm">{stat.label}</p>
                  </div>
                  <Icon className="size-5 text-[#2F5D4A]/60 max-md:hidden" />
                </div>
              </div>
            );
          })}
        </div>

        {loading ? (
          <div className="space-y-6">
            <div className="grid gap-4 md:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="rounded-2xl border border-[#DAD6C9] bg-[#E8E4D8] p-5 shadow-sm"
                >
                  <Skeleton className="mb-2 h-8 w-16" />
                  <Skeleton className="h-4 w-28" />
                </div>
              ))}
            </div>
            <div className="grid gap-5 md:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="overflow-hidden rounded-2xl border border-[#DAD6C9] bg-white shadow-sm"
                >
                  <Skeleton className="h-28 w-full rounded-none" />
                  <div className="space-y-3 p-4">
                    <Skeleton className="h-5 w-3/4" />
                    <Skeleton className="h-4 w-full" />
                    <div className="flex justify-between">
                      <Skeleton className="h-3 w-20" />
                      <Skeleton className="h-3 w-16" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : allTrees.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 py-20 text-[#8C8782]">
            <GitBranchIcon className="size-12 text-[#DAD6C9]" />
            <p className="text-lg font-medium text-[#5E5954]">No family trees yet</p>
            <p className="text-sm">Create your first tree to get started</p>
            <button
              onClick={() => setNewTreeOpen(true)}
              className="flex items-center gap-2 rounded-lg bg-[#2F5D4A] px-4 py-2 text-sm font-medium text-[#F5F2E9] hover:bg-[#264C3C]"
            >
              <PlusIcon className="size-4" />
              New Tree
            </button>
          </div>
        ) : (
          <div className="grid gap-5 md:grid-cols-3">
            {ownedTrees.filter(matches).map((tree) => (
              <div
                key={tree.id}
                className="group relative overflow-hidden rounded-2xl border border-[#DAD6C9] bg-white shadow-sm"
              >
                {tree.kind === 'combined' && <CombinedBadge />}
                <a href={`/tree/${tree.id}`} className="block">
                  <div
                    className="flex h-28 items-center justify-center bg-[#E8E4D8]"
                    style={
                      tree.cover_image
                        ? {
                            backgroundImage: `url("${mediaUrl(tree.cover_image)}")`,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                          }
                        : undefined
                    }
                  >
                    {!tree.cover_image && <GitBranchIcon className="size-10 text-[#2F5D4A]" />}
                  </div>
                  <div className="space-y-3 p-4">
                    <h3
                      title={tree.name}
                      className="line-clamp-2 font-['Playfair_Display_Variable'] text-lg font-semibold text-[#2D2926]"
                    >
                      {tree.name}
                    </h3>
                    {tree.description && (
                      <p className="line-clamp-2 text-sm leading-relaxed text-[#5E5954]">
                        {tree.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="flex items-center gap-1.5 text-xs text-[#8C8782]">
                        <UsersIcon className="size-3 text-[#2F5D4A]" />
                        <span>{tree.person_count ?? 0} people</span>
                      </div>
                      <span className="text-xs text-[#8C8782]">{timeAgo(tree.updated_at)}</span>
                    </div>
                  </div>
                </a>
                <button
                  aria-label={`Delete ${tree.name}`}
                  onClick={(e) => {
                    e.preventDefault();
                    if (confirm(`Delete "${tree.name}"? This cannot be undone.`)) {
                      handleDeleteTree(tree.id);
                    }
                  }}
                  className="absolute top-2 right-2 flex items-center justify-center rounded-lg bg-white/90 p-1.5 text-[#5E5954] transition-opacity hover:text-red-600 focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100 pointer-coarse:p-3"
                >
                  <Trash2Icon className="size-4" />
                </button>
              </div>
            ))}
            {sharedTrees.filter(matches).map((tree) => (
              <div
                key={tree.id}
                className="relative overflow-hidden rounded-2xl border border-[#DAD6C9] bg-white shadow-sm"
              >
                {tree.kind === 'combined' && <CombinedBadge />}
                <a href={`/tree/${tree.id}`} className="block">
                  <div
                    className="flex h-28 items-center justify-center bg-[#C4B896]"
                    style={
                      tree.cover_image
                        ? {
                            backgroundImage: `url("${mediaUrl(tree.cover_image)}")`,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                          }
                        : undefined
                    }
                  >
                    {!tree.cover_image && <GitBranchIcon className="size-10 text-[#2F5D4A]" />}
                  </div>
                  <div className="space-y-3 p-4">
                    <h3
                      title={tree.name}
                      className="line-clamp-2 font-['Playfair_Display_Variable'] text-lg font-semibold text-[#2D2926]"
                    >
                      {tree.name}
                    </h3>
                    {tree.description && (
                      <p className="line-clamp-2 text-sm leading-relaxed text-[#5E5954]">
                        {tree.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="flex items-center gap-1.5 text-xs text-[#8C8782]">
                        <UsersIcon className="size-3 text-[#2F5D4A]" />
                        <span>{tree.person_count ?? 0} people</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-[#E8E4D8] px-2 py-0.5 text-[10px] font-medium text-[#2F5D4A]">
                          Shared
                        </span>
                        <span className="text-xs text-[#8C8782]">{timeAgo(tree.updated_at)}</span>
                      </div>
                    </div>
                  </div>
                </a>
              </div>
            ))}
          </div>
        )}
      </div>
      <NewTreeDialog open={newTreeOpen} onOpenChange={setNewTreeOpen} onCreated={loadTrees} />
    </>
  );
}
