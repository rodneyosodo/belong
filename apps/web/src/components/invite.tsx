import { CopyIcon, SendIcon, Share2Icon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { errorText } from '@/hooks/use-tree';
import { linkApi, type InviteLink } from '@/lib/api';
import { authClient } from '@/lib/auth-client';
import { copyText } from '@/lib/device';

import { Field, inputClass, Modal, PrimaryButton, Segments, SoftButton } from './tree/ui';

type Role = InviteLink['role'];

const ROLES: { value: Role; label: string; can: string }[] = [
  {
    value: 'admin',
    label: 'Can contribute',
    can: 'They can add and edit people, photos, stories and homes.',
  },
  {
    value: 'member',
    label: 'Can only view',
    can: 'They can explore the tree and join the family chat, but not change anything.',
  },
];

const labelOf = (role: Role) => ROLES.find((r) => r.value === role)!.label;
const urlOf = (link: InviteLink) => `${window.location.origin}/join/${link.token}`;

export function InviteForm({
  treeId,
  treeName,
  onInvited,
}: {
  treeId: string;
  treeName: string;
  onInvited?: () => void;
}) {
  const [role, setRole] = useState<Role>('admin');
  const [links, setLinks] = useState<InviteLink[]>([]);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    linkApi
      .list(treeId)
      .then(setLinks)
      .catch((err) => toast.error(errorText(err)));
  }, [treeId]);

  const attempt = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  // One link serves the whole family, so the newest one is used again until it expires.
  const current = links.findLast((l) => l.role === role);
  const getLink = async () => {
    if (current) return current;
    const link = await linkApi.create(treeId, { role });
    setLinks((prev) => [...prev, link]);
    return link;
  };
  const copy = async (link: InviteLink) => {
    if (await copyText(urlOf(link))) toast.success('Invite link copied');
    else toast.info('Press and hold the link to copy it');
  };
  const share = async (link: InviteLink) => {
    try {
      await navigator.share({
        title: treeName,
        text: `Join our family tree, ${treeName}`,
        url: urlOf(link),
      });
    } catch (err) {
      // Closing the share sheet is not a failure.
      if ((err as Error).name !== 'AbortError') await copy(link);
    }
  };

  const invite = async () => {
    const address = email.trim();
    await authClient.organization.setActive({ organizationId: treeId });
    const { error } = await authClient.organization.inviteMember({
      email: address,
      role,
      organizationId: treeId,
    });
    if (error) throw new Error(error.message);
    toast.success(`${address} is invited`);
    setEmail('');
    onInvited?.();
  };

  const local = /^(localhost|127\.|\[::1\])/.test(window.location.hostname);
  return (
    <div className="flex flex-col gap-4">
      {local && (
        <p role="note" className="rounded-lg bg-[#F3E3D3] p-3 text-sm text-[#6B3A22]">
          Belong is running at “{window.location.hostname}”, which only this computer can open.
          Invitations won’t work for anyone else until it has an address they can reach.
        </p>
      )}
      <div>
        <Segments label="What they can do" value={role} options={ROLES} onChange={setRole} />
        <p className="mt-1.5 text-sm text-[#5E5954]">{ROLES.find((r) => r.value === role)!.can}</p>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          {'share' in navigator && (
            <PrimaryButton
              className="flex-1"
              disabled={busy}
              onClick={() => attempt(async () => share(await getLink()))}
            >
              <Share2Icon className="size-4" /> Send link
            </PrimaryButton>
          )}
          <SoftButton
            className="flex-1"
            disabled={busy}
            onClick={() => attempt(async () => copy(await getLink()))}
          >
            <CopyIcon className="size-4" /> Copy link
          </SoftButton>
        </div>
        <p className="text-xs text-[#5E5954]">
          Send it to the family group. Anyone who has it can join until it expires.
        </p>
        {links.map((link) => (
          <div
            key={link.token}
            className="flex flex-col gap-1 rounded-lg border border-[#D6D0BE] bg-white p-2"
          >
            <div className="flex items-center justify-between gap-2 pl-1 text-xs text-[#5E5954]">
              <span>
                <strong className="font-medium text-[#2D2926]">{labelOf(link.role)}</strong>, until{' '}
                {new Date(link.expires_at).toLocaleDateString()}
              </span>
              <button
                type="button"
                className="px-1 font-medium text-[#A65F46] hover:underline pointer-coarse:py-2.5"
                onClick={() =>
                  attempt(async () => {
                    await linkApi.delete(treeId, link.token);
                    setLinks((prev) => prev.filter((l) => l !== link));
                    toast.success('Link turned off');
                  })
                }
              >
                Turn off
              </button>
            </div>
            <input
              readOnly
              aria-label={`${labelOf(link.role)} link`}
              value={urlOf(link)}
              onFocus={(e) => e.target.select()}
              className={inputClass}
            />
          </div>
        ))}
      </div>

      <form
        className="flex items-end gap-2 border-t border-[#EDEAD8] pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          attempt(invite);
        }}
      >
        <div className="min-w-0 flex-1">
          <Field label="Or invite by email">
            {(id) => (
              <input
                id={id}
                type="email"
                required
                autoComplete="off"
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputClass}
              />
            )}
          </Field>
        </div>
        <SoftButton type="submit" disabled={busy || !email.trim()}>
          <SendIcon className="size-4" /> Invite
        </SoftButton>
      </form>
    </div>
  );
}

export function InviteDialog({
  treeId,
  treeName,
  onClose,
  children,
}: {
  treeId: string;
  treeName: string;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  return (
    <Modal open onClose={onClose} title="Invite family" description={`Build ${treeName} together.`}>
      <InviteForm treeId={treeId} treeName={treeName} />
      {children}
    </Modal>
  );
}
