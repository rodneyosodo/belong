import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { Button } from '@workspace/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@workspace/ui/components/card';
import { Loader2, XCircleIcon, MailIcon } from 'lucide-react';
import { useState, useEffect } from 'react';
import { toast } from 'sonner';

import { authClient } from '@/lib/auth-client';

export const Route = createFileRoute('/invitation/$id')({
  component: InvitationPage,
});

interface InvitationData {
  id: string;
  email: string;
  role: string;
  status: string;
  organizationId: string;
  organizationName: string;
  inviterEmail: string;
  expiresAt: Date;
}

function InvitationPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const [invitation, setInvitation] = useState<InvitationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [responding, setResponding] = useState(false);
  const [declined, setDeclined] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        const { data, error } = await authClient.organization.getInvitation({
          query: { id },
        });
        if (error || !data) {
          toast.error(error?.message ?? 'Invitation not found');
          navigate({ to: '/' });
          return;
        }
        setInvitation(data as unknown as InvitationData);
      } catch {
        toast.error('Failed to load invitation');
        navigate({ to: '/' });
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [id, navigate]);

  const handleAccept = async () => {
    setResponding(true);
    try {
      const { error } = await authClient.organization.acceptInvitation({
        invitationId: id,
      });
      if (error) throw new Error(error.message);
      toast.success(`Welcome to ${invitation!.organizationName}`);
      navigate({ to: '/tree/$id', params: { id: invitation!.organizationId } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to accept invitation');
    } finally {
      setResponding(false);
    }
  };

  const handleDecline = async () => {
    setResponding(true);
    try {
      const { error } = await authClient.organization.rejectInvitation({
        invitationId: id,
      });
      if (error) throw new Error(error.message);
      setDeclined(true);
      toast.success('Invitation declined');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to decline invitation');
    } finally {
      setResponding(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-paper-2 flex min-h-screen items-center justify-center">
        <Loader2 className="text-brand-ink size-8 animate-spin" />
      </div>
    );
  }

  if (declined) {
    return (
      <div className="bg-paper-2 flex min-h-screen items-center justify-center p-4">
        <Card className="border-line w-full max-w-md">
          <CardContent className="flex flex-col items-center gap-4 py-8">
            <XCircleIcon className="size-12 text-gray-400" />
            <h2 className="text-ink font-['Playfair_Display_Variable'] text-xl font-semibold">
              Invitation Declined
            </h2>
            <Button onClick={() => navigate({ to: '/' })}>Go to Dashboard</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="bg-paper-2 flex min-h-screen items-center justify-center p-4">
      <Card className="border-line w-full max-w-md">
        <CardHeader className="text-center">
          <div className="bg-surface-4 mx-auto mb-2 flex size-12 items-center justify-center rounded-full">
            <MailIcon className="text-brand-ink size-6" />
          </div>
          <CardTitle className="text-ink font-['Playfair_Display_Variable'] text-xl">
            Tree Invitation
          </CardTitle>
          <CardDescription>
            {invitation?.inviterEmail ?? 'Someone'} has invited you to join
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-4">
          <p className="text-ink text-lg font-semibold">
            {invitation?.organizationName ?? 'a family tree'}
          </p>
          <p className="text-ink-2 text-center text-sm">
            {invitation?.role === 'member'
              ? 'You can explore the tree and join the family chat.'
              : 'You can add people, photos and stories.'}
          </p>
          <div className="mt-4 flex gap-3">
            <Button variant="outline" onClick={handleDecline} disabled={responding}>
              {responding && <Loader2 className="mr-2 size-4 animate-spin" />}
              Decline
            </Button>
            <Button
              onClick={handleAccept}
              disabled={responding}
              className="bg-brand text-on-solid hover:bg-brand-hover"
            >
              {responding && <Loader2 className="mr-2 size-4 animate-spin" />}
              Accept
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
