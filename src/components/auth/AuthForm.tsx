'use client';

import { Suspense, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Button from '@/components/ui/Button';
import GoogleSignInButton from '@/components/ui/GoogleSignInButton';
import RecaptchaNotice from '@/components/recaptcha/RecaptchaNotice';
import { useRecaptcha } from '@/hooks/useRecaptcha';
import { RECAPTCHA_ACTIONS } from '@/lib/recaptcha/actions';

type AuthReply = { error?: string; needsEmailVerification?: boolean; awaitingApproval?: boolean; user?: { organizationSetupComplete?: boolean } };

/** Sends a sign-in or sign-up, then takes the person wherever their account needs to go next. */
export function useAuthSubmit(action: 'login' | 'register') {
  const router = useRouter();
  const recaptcha = useRecaptcha();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const failed = action === 'login' ? 'Login failed' : 'Registration failed';

  const submit = async (body: { email: string } & Record<string, unknown>) => {
    setError('');
    setLoading(true);
    try {
      const recaptchaToken = await recaptcha.executeRecaptcha(RECAPTCHA_ACTIONS[action]);
      const response = await fetch(`/api/auth/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, recaptchaToken }),
      });
      const data = (await response.json().catch(() => null)) as AuthReply | null;
      if (!data) return setError(`${failed}. Please try again.`);
      if (data.awaitingApproval) return router.push('/pending-approval');
      if (data.needsEmailVerification) return router.push(`/verify-email?email=${encodeURIComponent(body.email)}`);
      if (!response.ok) return setError(data.error || failed);
      router.push(data.user?.organizationSetupComplete ? '/' : '/setup-organization');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return { submit, error, setError, loading, recaptcha };
}

interface AuthFormProps {
  auth: ReturnType<typeof useAuthSubmit>;
  title: string;
  /** Anything to say under the title. */
  intro?: ReactNode;
  onSubmit: () => void;
  submitLabel: string;
  loadingLabel: string;
  invitationToken?: string | null;
  /** The link to the other page. */
  other: { href: string; label: string };
  /** The input fields. */
  children: ReactNode;
}

/** The sign-in and sign-up page: title, errors, fields, security check, Google and the link to the other page. */
export function AuthForm({ auth, title, intro, onSubmit, submitLabel, loadingLabel, invitationToken, other, children }: AuthFormProps) {
  const { isEnabled, ready, loadError } = auth.recaptcha;
  const error = auth.error || loadError;
  const waiting = isEnabled && !ready;
  return (
    <div className="min-h-screen flex items-center justify-center bg-background py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full space-y-8">
        <div>
          <h2 className="mt-6 text-center text-3xl font-extrabold text-text-primary">{title}</h2>
          {intro}
        </div>
        <form className="mt-8 space-y-6" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
          {error && <div className="bg-error-light border border-error/30 text-error px-4 py-3 rounded-lg">{error}</div>}
          <div className="space-y-4">{children}</div>
          <div>
            <Button type="submit" className="w-full" disabled={auth.loading || Boolean(loadError) || waiting}>
              {auth.loading ? loadingLabel : loadError ? 'Security check unavailable' : waiting ? 'Loading security check…' : submitLabel}
            </Button>
            <RecaptchaNotice className="text-xs text-text-muted text-center" />
          </div>

          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border"></div>
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="px-2 bg-background text-text-secondary">Or continue with</span>
            </div>
          </div>

          <GoogleSignInButton invitationToken={invitationToken} />

          <div className="text-center">
            <Link href={other.href} className="text-sm text-primary hover:text-primary-hover transition-colors">{other.label}</Link>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Both pages read the address bar, so they render inside this while it loads. */
export function AuthPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<AuthLoading />}>{children}</Suspense>;
}

export function AuthLoading({ text = 'Loading...' }: { text?: string }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="text-center text-text-secondary">{text}</div>
    </div>
  );
}
