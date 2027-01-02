import { Link, useNavigate } from '@tanstack/react-router';
import { Button } from '@workspace/ui/components/button';
import { Input } from '@workspace/ui/components/input';
import { Label } from '@workspace/ui/components/label';
import { Separator } from '@workspace/ui/components/separator';
import { cn } from '@workspace/ui/lib/utils';
import { Eye, EyeOff, Loader2, LucideGitBranch, LucideUpload, LucideUsers } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { signIn, signUp } from '@/lib/auth-client';
import { nextPath } from '@/lib/auth-utils';
import { env } from '@/lib/env';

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
            Start your family tree.
          </h1>
          <p className="text-ink-3 text-base leading-relaxed">
            Join Belong to build, visualize, and share your family tree. Collaborate with relatives
            and preserve your heritage for generations to come.
          </p>
        </div>
        <div className="flex flex-col gap-4">
          <Feature icon={LucideGitBranch} text="Interactive tree visualization with React Flow" />
          <Feature icon={LucideUpload} text="Import and export GEDCOM 5.5.1 and 7.0" />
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

function SsoSection() {
  const hasGoogle = !!env.BELONG_GOOGLE_CLIENT_ID;
  const hasGithub = !!env.BELONG_GITHUB_CLIENT_ID;
  if (!hasGoogle && !hasGithub) return null;

  return (
    <>
      <div className="flex flex-col gap-2.5">
        {hasGoogle && (
          <button
            type="button"
            onClick={() =>
              signIn.social({
                provider: 'google',
                callbackURL: window.location.origin + nextPath(),
              })
            }
            className="border-line bg-surface text-ink hover:bg-surface-3 flex h-11 w-full items-center justify-center gap-2.5 rounded-lg border text-sm font-medium transition-colors"
          >
            <span className="text-base font-bold text-[#4285F4]">G</span>
            Continue with Google
          </button>
        )}
        {hasGithub && (
          <button
            type="button"
            onClick={() =>
              signIn.social({
                provider: 'github',
                callbackURL: window.location.origin + nextPath(),
              })
            }
            className="border-line bg-surface text-ink hover:bg-surface-3 flex h-11 w-full items-center justify-center gap-2.5 rounded-lg border text-sm font-medium transition-colors"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" className="size-[18px]">
              <path
                d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
                fill="currentColor"
              />
            </svg>
            Continue with GitHub
          </button>
        )}
      </div>
      <div className="flex items-center gap-4">
        <Separator className="bg-line flex-1" />
        <span className="text-ink-3 text-xs">or</span>
        <Separator className="bg-line flex-1" />
      </div>
    </>
  );
}

export function SignupForm({ className, ...props }: React.ComponentProps<'div'>) {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);

    const formData = new FormData(e.currentTarget);
    const firstName = formData.get('first-name') as string;
    const lastName = formData.get('last-name') as string;
    const email = formData.get('email') as string;
    const password = formData.get('password') as string;
    const confirmPassword = formData.get('confirm-password') as string;

    if (password !== confirmPassword) {
      toast.error('Passwords do not match');
      setLoading(false);
      return;
    }

    const { error: authError } = await signUp.email({
      email,
      password,
      name: `${firstName} ${lastName}`,
    });

    setLoading(false);

    if (authError) {
      toast.error(authError.message ?? 'Failed to create account');
      return;
    }

    navigate({ href: nextPath() });
  };

  return (
    <div className={cn('flex min-h-svh', className)} {...props}>
      <LeftPanel />
      <div className="bg-paper-2 flex flex-1 items-center justify-center p-6 md:p-16">
        <div className="flex w-full max-w-[400px] flex-col gap-8">
          <div className="flex flex-col gap-2">
            <h2 className="text-ink font-['Playfair_Display_Variable'] text-[28px] font-semibold">
              Create an account
            </h2>
            <p className="text-ink-2 text-sm">Get started with Belong for free</p>
          </div>

          <SsoSection />

          <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="first-name" className="text-ink text-[13px] font-medium">
                  First name
                </Label>
                <Input
                  id="first-name"
                  name="first-name"
                  placeholder="John"
                  required
                  className="border-line bg-surface text-ink placeholder:text-ink-3 h-11 rounded-lg px-3 text-sm"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="last-name" className="text-ink text-[13px] font-medium">
                  Last name
                </Label>
                <Input
                  id="last-name"
                  name="last-name"
                  placeholder="Doe"
                  required
                  className="border-line bg-surface text-ink placeholder:text-ink-3 h-11 rounded-lg px-3 text-sm"
                />
              </div>
            </div>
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
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="password" className="text-ink text-[13px] font-medium">
                Password
              </Label>
              <div className="relative">
                <Input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required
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
                Confirm password
              </Label>
              <div className="relative">
                <Input
                  id="confirm-password"
                  name="confirm-password"
                  type={showConfirmPassword ? 'text' : 'password'}
                  required
                  className="border-line bg-surface text-ink placeholder:text-ink-3 h-11 rounded-lg px-3 pr-10 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((s) => !s)}
                  className="text-ink-3 hover:text-ink absolute top-1/2 right-0 -translate-y-1/2 p-3"
                >
                  {showConfirmPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
            <Button
              type="submit"
              disabled={loading}
              className="bg-brand text-on-solid hover:bg-brand-hover h-11 rounded-lg text-sm font-semibold"
            >
              {loading && <Loader2 className="mr-2 size-4 animate-spin" />}
              Create account
            </Button>
          </form>

          <p className="text-ink-2 text-center text-[13px]">
            Already have an account?{' '}
            <button type="button" className="text-brand-ink font-semibold hover:underline">
              <Link to="/login" search={(prev) => prev}>
                Sign in
              </Link>
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}
