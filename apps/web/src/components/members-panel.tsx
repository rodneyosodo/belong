import { Avatar, AvatarFallback, AvatarImage } from '@workspace/ui/components/avatar';
import { Button } from '@workspace/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@workspace/ui/components/card';
import { Loader2, XIcon, CrownIcon } from 'lucide-react';
import { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';

import { mediaUrl } from '@/lib/api';
import { authClient } from '@/lib/auth-client';

import { InviteForm } from './invite';

interface Member {
  id: string;
  userId: string;
  role: string;
  createdAt: Date;
  user: {
    id: string;
    name: string;
    email: string;
    image?: string;
  };
}

interface Invitation {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: Date;
  inviter: {
    user: {
      name: string;
    };
  };
}

interface MembersPanelProps {
  treeId: string;
}

export function MembersPanel({ treeId }: MembersPanelProps) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [treeName, setTreeName] = useState('');
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const { data: org } = await authClient.organization.getFullOrganization({
        query: { organizationId: treeId },
      });
      if (org) setTreeName(org.name);
      if (org?.members) setMembers(org.members as unknown as Member[]);
      if (org?.invitations) {
        const pending = (org.invitations as unknown as Invitation[]).filter(
          (i) => i.status === 'pending',
        );
        setInvitations(pending);
      }
    } catch {
      toast.error('Failed to load members');
    } finally {
      setLoading(false);
    }
  }, [treeId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRemoveMember = async (_memberId: string, memberEmail: string) => {
    if (!confirm(`Remove ${memberEmail} from this tree?`)) return;
    try {
      await authClient.organization.setActive({ organizationId: treeId });
      const { error } = await authClient.organization.removeMember({
        memberIdOrEmail: memberEmail,
      });
      if (error) throw new Error(error.message);
      toast.success('Member removed');
      loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to remove member');
    }
  };

  const handleUpdateRole = async (memberId: string, newRole: string) => {
    try {
      await authClient.organization.setActive({ organizationId: treeId });
      const { error } = await authClient.organization.updateMemberRole({
        memberId,
        role: newRole,
      });
      if (error) throw new Error(error.message);
      toast.success('Role updated');
      loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update role');
    }
  };

  const handleCancelInvitation = async (invitationId: string) => {
    try {
      await authClient.organization.setActive({ organizationId: treeId });
      const { error } = await authClient.organization.cancelInvitation({
        invitationId,
      });
      if (error) throw new Error(error.message);
      toast.success('Invitation cancelled');
      loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to cancel invitation');
    }
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-12">
          <Loader2 className="text-brand-ink size-6 animate-spin" />
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Invite family</CardTitle>
          <CardDescription>Let relatives help build this tree.</CardDescription>
        </CardHeader>
        <CardContent>
          <InviteForm treeId={treeId} treeName={treeName} onInvited={loadData} />
        </CardContent>
      </Card>

      {invitations.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Pending Invitations</CardTitle>
            <CardDescription>
              People who have been invited but haven't accepted yet.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-2">
              {invitations.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center justify-between gap-2 rounded-lg border px-4 py-3"
                >
                  <div className="min-w-0">
                    <p title={inv.email} className="truncate text-sm font-medium">
                      {inv.email}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {inv.role === 'member' ? 'Can only view' : 'Can contribute'}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Cancel the invitation to ${inv.email}`}
                    onClick={() => handleCancelInvitation(inv.id)}
                  >
                    <XIcon className="size-4" />
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
          <CardDescription>People who have access to this tree.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-2">
            {members.map((member) => {
              return (
                <div
                  key={member.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar className="size-8">
                      <AvatarImage src={mediaUrl(member.user.image ?? '') || undefined} />
                      <AvatarFallback className="text-xs">
                        {member.user.name.charAt(0).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p title={member.user.name} className="truncate text-sm font-medium">
                        {member.user.name}
                      </p>
                      <p
                        title={member.user.email}
                        className="text-muted-foreground truncate text-xs"
                      >
                        {member.user.email}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {member.role === 'owner' ? (
                      <span className="flex items-center gap-1 text-xs font-medium text-amber-600">
                        <CrownIcon className="size-3" /> Owner
                      </span>
                    ) : (
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={`What ${member.user.name} can do`}
                          value={member.role}
                          onChange={(e) => handleUpdateRole(member.id, e.target.value)}
                          className="border-input bg-background h-8 rounded border px-2 text-xs"
                        >
                          <option value="admin">Can contribute</option>
                          <option value="member">Can only view</option>
                        </select>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove ${member.user.name}`}
                          onClick={() => handleRemoveMember(member.id, member.user.email)}
                        >
                          <XIcon className="text-muted-foreground size-4" />
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
