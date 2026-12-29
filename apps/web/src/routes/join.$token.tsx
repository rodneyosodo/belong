import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { PrimaryButton } from '@/components/tree/ui';
import { errorText } from '@/hooks/use-tree';
import { joinApi } from '@/lib/api';
import { authClient } from '@/lib/auth-client';

export const Route = createFileRoute('/join/$token')({ component: JoinPage });

function JoinPage() {
  const { token } = Route.useParams();
  const navigate = useNavigate();
  const { data: session, isPending } = authClient.useSession();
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
    <main className="flex min-h-svh items-center justify-center bg-[#F5F2E9] p-6">
      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-[#DAD6C9] bg-[#FBFAF5] p-8 text-center">
        {error ? (
          <>
            <h1 className="font-['Playfair_Display_Variable'] text-2xl font-semibold">
              This link doesn’t work
            </h1>
            <p className="text-[#5E5954]">{error}. Ask whoever sent it for a new one.</p>
          </>
        ) : (
          <>
            <h1 className="max-w-full font-['Playfair_Display_Variable'] text-2xl font-semibold text-balance">
              {invite ? `You’re invited to ${invite.tree_name}` : 'Opening your invitation…'}
            </h1>
            {invite && (
              <p className="text-[#5E5954]">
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
                  className="inline-flex h-9 items-center rounded-lg bg-[#2F5D4A] px-4 text-sm font-semibold text-[#F5F2E9]"
                >
                  Create an account
                </Link>
                <Link
                  to="/login"
                  search={next}
                  className="inline-flex h-9 items-center rounded-lg border border-[#DAD6C9] bg-white px-4 text-sm font-medium"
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
