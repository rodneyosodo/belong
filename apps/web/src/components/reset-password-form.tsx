import { Link, useNavigate } from '@tanstack/react-router';
import { Button } from '@workspace/ui/components/button';
import { Input } from '@workspace/ui/components/input';
import { Label } from '@workspace/ui/components/label';
import { cn } from '@workspace/ui/lib/utils';
import { Eye, EyeOff, Loader2, LucideGitBranch, LucideUpload, LucideUsers } from 'lucide-react';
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
            Set a new password.
          </h1>
          <p className="text-ink-3 text-base leading-relaxed">
            Choose a strong password you haven&apos;t used before.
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

export function ResetPasswordForm({
  token,
  className,
  ...props
}: React.ComponentProps<'div'> & { token: string }) {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);

    const formData = new FormData(e.currentTarget);
    const newPassword = formData.get('password') as string;
    const confirmPassword = formData.get('confirm-password') as string;

    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match');
      setLoading(false);
      return;
    }

    const { error } = await authClient.resetPassword({
      newPassword,
      token,
    });

    setLoading(false);

    if (error) {
      toast.error(error.message ?? 'Failed to reset password');
      return;
    }

    toast.success('Password reset successfully');
    navigate({ to: '/login' });
  };

  return (
    <div className={cn('flex min-h-svh', className)} {...props}>
      <LeftPanel />
      <div className="bg-paper-2 flex flex-1 items-center justify-center p-6 md:p-16">
        <div className="flex w-full max-w-[400px] flex-col gap-8">
          <div className="flex flex-col gap-2">
            <h2 className="text-ink font-['Playfair_Display_Variable'] text-[28px] font-semibold">
              Set new password
            </h2>
            <p className="text-ink-2 text-sm">Must be at least 8 characters.</p>
          </div>

          <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="password" className="text-ink text-[13px] font-medium">
                New password
              </Label>
              <div className="relative">
                <Input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  className="border-line bg-surface text-ink placeholder:text-ink-3 h-11 rounded-lg px-3 pr-10 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="text-ink-3 hover:text-ink absolute top-1/2 right-0 -translate-y-1/2 p-3"
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="confirm-password" className="text-ink text-[13px] font-medium">
                Confirm new password
              </Label>
              <div className="relative">
                <Input
                  id="confirm-password"
                  name="confirm-password"
                  type={showConfirm ? 'text' : 'password'}
                  required
                  minLength={8}
                  className="border-line bg-surface text-ink placeholder:text-ink-3 h-11 rounded-lg px-3 pr-10 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((s) => !s)}
                  className="text-ink-3 hover:text-ink absolute top-1/2 right-0 -translate-y-1/2 p-3"
                >
                  {showConfirm ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
            <Button
              type="submit"
              disabled={loading}
              className="bg-brand text-on-solid hover:bg-brand-hover h-11 rounded-lg text-sm font-semibold"
            >
              {loading && <Loader2 className="mr-2 size-4 animate-spin" />}
              Reset password
            </Button>
          </form>

          <p className="text-ink-2 text-center text-[13px]">
            <Link to="/login" className="text-brand-ink font-semibold hover:underline">
              Back to sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
