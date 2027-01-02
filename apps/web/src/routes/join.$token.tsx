import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { PrimaryButton } from '@/components/tree/ui';
import { errorText } from '@/hooks/use-tree';
import { joinApi } from '@/lib/api';
import { useSession } from '@/lib/auth-client';

export const Route = createFileRoute('/join/$token')({ component: JoinPage });

function JoinPage() {
  const { token } = Route.useParams();
  const navigate = useNavigate();
  const { data: session, isPending } = useSession();
  const [invite, setInvite] = useState<{ tree_name: string; role: string } | null>(null);
  const [error, setError] = useState('');
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    joinApi
      .get(token)
      .then(setInvite)
      .catch((err) => setError(errorText(err)));
  }, [token]);

  const join = async () => {
    setJoining(true);
    try {
      const { tree_id } = await joinApi.accept(token);
      navigate({ to: '/tree/$id', params: { id: tree_id } });
    } catch (err) {
      toast.error(errorText(err));
      setJoining(false);
    }
  };

  const next = { next: `/join/${token}` };
  return (
    <main className="bg-paper-2 flex min-h-svh items-center justify-center p-6">
      <div className="border-line bg-paper-3 flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border p-8 text-center">
        {error ? (
          <>
            <h1 className="font-['Playfair_Display_Variable'] text-2xl font-semibold">
              This link doesn’t work
            </h1>
            <p className="text-ink-2">{error}. Ask whoever sent it for a new one.</p>
          </>
        ) : (
          <>
            <h1 className="max-w-full font-['Playfair_Display_Variable'] text-2xl font-semibold text-balance">
              {invite ? `You’re invited to ${invite.tree_name}` : 'Opening your invitation…'}
            </h1>
            {invite && (
              <p className="text-ink-2">
                {invite.role === 'admin'
                  ? 'You can add people, photos and stories.'
                  : 'You can explore the tree and join the family chat.'}
              </p>
            )}
            {invite && !isPending && session && (
              <PrimaryButton
                disabled={joining}
                onClick={join}
                className="h-auto min-h-9 max-w-full py-2 [overflow-wrap:anywhere] pointer-coarse:h-auto pointer-coarse:min-h-11"
              >
                Join as {session.user.name}
              </PrimaryButton>
            )}
            {invite && !isPending && !session && (
              <div className="flex gap-2">
                <Link
                  to="/signup"
                  search={next}
                  className="bg-brand text-on-solid inline-flex h-9 items-center rounded-lg px-4 text-sm font-semibold"
                >
                  Create an account
                </Link>
                <Link
                  to="/login"
                  search={next}
                  className="border-line bg-surface inline-flex h-9 items-center rounded-lg border px-4 text-sm font-medium"
                >
                  Sign in
                </Link>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
