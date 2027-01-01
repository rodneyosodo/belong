import { Link } from '@tanstack/react-router';
import { Button } from '@workspace/ui/components/button';
import { Input } from '@workspace/ui/components/input';
import { Label } from '@workspace/ui/components/label';
import { cn } from '@workspace/ui/lib/utils';
import {
  ArrowLeft,
  Loader2,
  LucideGitBranch,
  LucideUpload,
  LucideUsers,
  MailCheck,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { authClient } from '@/lib/auth-client';

function LeftPanel() {
  return (
    <div className="bg-ink-solid relative hidden w-1/2 flex-col items-center justify-center p-16 lg:flex">
      <div className="flex w-full max-w-[480px] flex-col gap-10">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2.5">
            <div className="bg-brand flex h-11 w-11 items-center justify-center rounded-xl">
              <LucideGitBranch className="text-on-solid size-6" />
            </div>
            <span className="text-on-solid font-['Playfair_Display_Variable'] text-[28px] font-semibold">
              Belong
            </span>
          </div>
          <h1 className="text-on-solid font-['Playfair_Display_Variable'] text-4xl leading-tight font-semibold">
            Reset your password.
          </h1>
          <p className="text-ink-3 text-base leading-relaxed">
            Enter your email and we&apos;ll send you a link to reset your password.
          </p>
        </div>
        <div className="flex flex-col gap-4">
          <Feature icon={LucideGitBranch} text="Interactive tree visualization with React Flow" />
          <Feature icon={LucideUpload} text="Import & export GEDCOM 5.5.1 files" />
          <Feature icon={LucideUsers} text="Collaborate with family members in real-time" />
        </div>
      </div>
    </div>
  );
}

function Feature({ icon: Icon, text }: { icon: React.ElementType; text: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className="bg-ink-solid-2 flex size-9 items-center justify-center rounded-lg">
        <Icon className="text-brand-ink size-[18px]" />
      </div>
      <span className="text-on-solid-muted text-sm">{text}</span>
    </div>
  );
}

export function ForgotPasswordForm({ className, ...props }: React.ComponentProps<'div'>) {
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);

    const formData = new FormData(e.currentTarget);
    const email = formData.get('email') as string;

    const redirectTo = `${window.location.origin}/reset-password`;

    const { error } = await authClient.requestPasswordReset({
      email,
      redirectTo,
    });

    setLoading(false);

    if (error) {
      toast.error(error.message ?? 'Something went wrong');
      return;
    }

    setSent(true);
  };

  if (sent) {
    return (
      <div className={cn('flex min-h-svh', className)} {...props}>
        <LeftPanel />
        <div className="bg-paper-2 flex flex-1 items-center justify-center p-6 md:p-16">
          <div className="flex w-full max-w-[400px] flex-col items-center gap-6 text-center">
            <div className="bg-brand/10 flex size-14 items-center justify-center rounded-full">
              <MailCheck className="text-brand-ink size-7" />
            </div>
            <div className="flex flex-col gap-2">
              <h2 className="text-ink font-['Playfair_Display_Variable'] text-[28px] font-semibold">
                Check your email
              </h2>
              <p className="text-ink-2 text-sm">
                If an account with that email exists, we&apos;ve sent a password reset link.
              </p>
            </div>
            <Link
              to="/login"
              className="text-brand-ink flex items-center gap-1.5 text-[13px] font-medium hover:underline"
            >
              <ArrowLeft className="size-3.5" />
              Back to sign in
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={cn('flex min-h-svh', className)} {...props}>
      <LeftPanel />
      <div className="bg-paper-2 flex flex-1 items-center justify-center p-6 md:p-16">
        <div className="flex w-full max-w-[400px] flex-col gap-8">
          <div className="flex flex-col gap-2">
            <h2 className="text-ink font-['Playfair_Display_Variable'] text-[28px] font-semibold">
              Forgot password?
            </h2>
            <p className="text-ink-2 text-sm">No worries, we&apos;ll send you a reset link.</p>
          </div>

          <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="email" className="text-ink text-[13px] font-medium">
                Email
              </Label>
              <Input
                id="email"
                name="email"
                type="email"
                placeholder="m@example.com"
                required
                className="border-line bg-surface text-ink placeholder:text-ink-3 h-11 rounded-lg px-3 text-sm"
              />
            </div>
            <Button
              type="submit"
              disabled={loading}
              className="bg-brand text-on-solid hover:bg-brand-hover h-11 rounded-lg text-sm font-semibold"
            >
              {loading && <Loader2 className="mr-2 size-4 animate-spin" />}
              Send reset link
            </Button>
          </form>

          <p className="text-ink-2 text-center text-[13px]">
            Remember your password?{' '}
            <button type="button" className="text-brand-ink font-semibold hover:underline">
              <Link to="/login">Sign in</Link>
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}
