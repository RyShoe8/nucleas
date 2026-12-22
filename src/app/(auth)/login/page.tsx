'use client';

import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AuthForm, AuthPage, useAuthSubmit } from '@/components/auth/AuthForm';
import Input from '@/components/ui/Input';

const errorMessages: Record<string, string> = {
  oauth_not_configured: 'Google OAuth is not configured. Please contact support or use email/password to sign in.',
  oauth_error: 'An error occurred during Google sign-in. Please try again.',
  token_exchange_failed: 'Failed to authenticate with Google. Please try again.',
  failed_to_get_user_info: 'Failed to retrieve user information from Google. Please try again.',
  no_email: 'No email address found in your Google account.',
  email_mismatch: 'The email address associated with your Google account does not match the invitation.',
  invitation_already_accepted: 'This invitation has already been accepted. Sign in instead.',
  no_code: 'No authorization code received from Google.',
  registration_rejected: 'This registration was not approved. Contact Nucleas support if you believe this is an error.',
};

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const auth = useAuthSubmit('login');
  const { setError } = auth;

  // Show an error Google sign-in sent back, then clear it from the address bar.
  useEffect(() => {
    const urlError = searchParams.get('error');
    if (urlError) {
      setError(errorMessages[urlError] || 'An error occurred. Please try again.');
      router.replace('/login', { scroll: false });
    }
  }, [searchParams, router, setError]);

  return (
    <AuthForm
      auth={auth}
      title="Sign in to Nucleas"
      onSubmit={() => void auth.submit({ email, password })}
      submitLabel="Sign in"
      loadingLabel="Signing in..."
      other={{ href: '/register', label: "Don't have an account? Register" }}
    >
      <Input label="Email address" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
      <Input label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
    </AuthForm>
  );
}

export default function LoginPage() {
  return <AuthPage><LoginForm /></AuthPage>;
}
