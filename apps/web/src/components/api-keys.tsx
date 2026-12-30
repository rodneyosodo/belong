import { Button } from '@workspace/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@workspace/ui/components/card';
import { Input } from '@workspace/ui/components/input';
import { Label } from '@workspace/ui/components/label';
import { CopyIcon, Loader2, PlusIcon, ShieldIcon, Trash2Icon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import { authClient } from '@/lib/auth-client';
import { copyText } from '@/lib/device';

type DateValue = string | Date | null | undefined;

type ApiKeyRow = {
  id: string;
  name?: string | null;
  start?: string | null;
  prefix?: string | null;
  enabled?: boolean | null;
  createdAt?: DateValue;
  expiresAt?: DateValue;
  lastRequest?: DateValue;
};

type NewKey = { id: string; key: string; name: string; expiresAt?: DateValue };

const EXPIRY_OPTIONS = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
];

const dateText = (value?: DateValue) => {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

export function ApiKeysCard() {
  const [keys, setKeys] = useState<ApiKeyRow[] | null>(null);
  const [name, setName] = useState('');
  const [days, setDays] = useState('90');
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [newKey, setNewKey] = useState<NewKey | null>(null);

  const load = useCallback(async () => {
    try {
      const { data, error: listError } = await authClient.apiKey.list();
      if (listError) {
        toast.error(listError.message ?? 'Failed to load API keys');
        setKeys((previous) => previous ?? []);
        return;
      }
      setKeys(data?.apiKeys ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load API keys');
      setKeys((previous) => previous ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const label = name.trim();
    if (!label) return;
    setCreating(true);
    try {
      const { data, error: createError } = await authClient.apiKey.create({
        name: label,
        expiresIn: Number(days) * 86_400,
      });
      if (createError || !data?.key) {
        toast.error(createError?.message ?? 'Failed to create API key');
        return;
      }
      setNewKey({
        id: data.id,
        key: data.key,
        name: data.name ?? label,
        expiresAt: data.expiresAt ?? null,
      });
      setName('');
      await load();
      toast.success('API key created');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create API key');
    } finally {
      setCreating(false);
    }
  };

  const toggleKey = async (key: ApiKeyRow) => {
    setBusyId(key.id);
    try {
      const { error: updateError } = await authClient.apiKey.update({
        keyId: key.id,
        enabled: !key.enabled,
      });
      if (updateError) {
        toast.error(updateError.message ?? 'Failed to update API key');
        return;
      }
      await load();
      toast.success(key.enabled ? 'API key disabled' : 'API key enabled');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update API key');
    } finally {
      setBusyId(null);
    }
  };

  const deleteKey = async (key: ApiKeyRow) => {
    if (
      !confirm(`Revoke API key “${key.name || key.start || 'unnamed'}”? This cannot be undone.`)
    ) {
      return;
    }
    setBusyId(key.id);
    try {
      const { error: deleteError } = await authClient.apiKey.delete({ keyId: key.id });
      if (deleteError) {
        toast.error(deleteError.message ?? 'Failed to revoke API key');
        return;
      }
      if (newKey?.id === key.id) setNewKey(null);
      await load();
      toast.success('API key revoked');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to revoke API key');
    } finally {
      setBusyId(null);
    }
  };

  const copyKey = async () => {
    if (!newKey) return;
    if (await copyText(newKey.key)) toast.success('API key copied');
    else toast.error('Could not copy the key');
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldIcon className="size-4" /> API keys
        </CardTitle>
        <CardDescription>
          Create long-lived keys for MCP clients such as opencode. Use them as{' '}
          <code className="text-xs">Authorization: Bearer belong_…</code> or{' '}
          <code className="text-xs">x-api-key: belong_…</code>. Keys are stored hashed and can be
          revoked at any time.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {newKey && (
          <div className="rounded-xl border border-[#2F5D4A]/30 bg-[#F5F2E9] p-3">
            <p className="text-sm font-medium text-[#2D2926]">
              Copy “{newKey.name}” now — it won’t be shown again
            </p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <Input
                readOnly
                value={newKey.key}
                aria-label="New API key"
                onFocus={(e) => e.currentTarget.select()}
                className="font-mono text-xs"
              />
              <Button type="button" variant="outline" onClick={copyKey} className="shrink-0">
                <CopyIcon className="mr-2 size-4" /> Copy
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setNewKey(null)}
                className="shrink-0"
              >
                Dismiss
              </Button>
            </div>
            {newKey.expiresAt && (
              <p className="mt-1.5 text-xs text-[#5E5954]">
                Expires {dateText(newKey.expiresAt)} · MCP endpoint:{' '}
                <code className="text-[11px]">{window.location.origin}/mcp</code>
              </p>
            )}
          </div>
        )}

        <form
          onSubmit={handleCreate}
          className="flex flex-col gap-3 rounded-xl border border-[#D6D0BE] bg-[#FBFAF5] p-3 sm:flex-row sm:items-end"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Label htmlFor="api-key-name">Key name</Label>
            <Input
              id="api-key-name"
              value={name}
              maxLength={32}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Opencode MCP"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="api-key-expiry">Expires</Label>
            <select
              id="api-key-expiry"
              value={days}
              onChange={(e) => setDays(e.target.value)}
              className="border-input bg-background h-9 rounded-lg border px-3 text-sm outline-none"
            >
              {EXPIRY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" disabled={creating || !name.trim()} className="shrink-0">
            {creating ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : (
              <PlusIcon className="mr-2 size-4" />
            )}
            Create key
          </Button>
        </form>

        {keys === null ? (
          <p className="flex items-center gap-2 text-sm text-[#8C8782]">
            <Loader2 className="size-4 animate-spin" /> Loading API keys…
          </p>
        ) : keys.length === 0 ? (
          <p className="text-sm text-[#8C8782]">
            No API keys yet. Create one above to connect an MCP client.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {keys.map((key) => (
              <li
                key={key.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D6D0BE] bg-white px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-[#2D2926]">
                    <span className="truncate">{key.name || 'Unnamed key'}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        key.enabled ? 'bg-[#DCE8E1] text-[#2F5D4A]' : 'bg-[#ECEAE1] text-[#5E5954]'
                      }`}
                    >
                      {key.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-[#8C8782]">
                    {key.start ? `${key.start}…` : key.prefix ? `${key.prefix}…` : key.id}
                  </p>
                  <p className="mt-0.5 text-xs text-[#5E5954]">
                    {[
                      key.createdAt && `Created ${dateText(key.createdAt)}`,
                      key.expiresAt ? `Expires ${dateText(key.expiresAt)}` : 'No expiry',
                      key.lastRequest && `Last used ${dateText(key.lastRequest)}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyId === key.id}
                    onClick={() => void toggleKey(key)}
                  >
                    {busyId === key.id && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                    {key.enabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyId === key.id}
                    onClick={() => void deleteKey(key)}
                    aria-label={`Revoke ${key.name || 'API key'}`}
                    className="text-red-700 hover:text-red-800"
                  >
                    <Trash2Icon className="size-4" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
