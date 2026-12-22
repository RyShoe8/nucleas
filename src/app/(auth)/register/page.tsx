'use client';

import { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthForm, AuthLoading, AuthPage, useAuthSubmit } from '@/components/auth/AuthForm';
import Input from '@/components/ui/Input';
import { persistSelectedPlanId } from '@/lib/billing/selectedPlanStorage';
import {
  getPasswordRuleStatus,
  PASSWORD_REQUIREMENTS_MESSAGE,
  validatePasswordStrength,
} from '@/lib/auth/passwordPolicy';

interface InvitationData {
  email: string;
  role: string;
  invitedBy: {
    name?: string;
    email: string;
  };
}

function RegisterForm() {
  const searchParams = useSearchParams();
  const invitationToken = searchParams.get('token');
  const planId = searchParams.get('plan');
  const billingInterval = searchParams.get('interval') === 'year' ? 'year' : 'month';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loadingInvitation, setLoadingInvitation] = useState(Boolean(invitationToken));
  const [invitation, setInvitation] = useState<InvitationData | null>(null);
  const auth = useAuthSubmit('register');
  const { setError } = auth;

  useEffect(() => {
    if (planId) {
      persistSelectedPlanId(planId, billingInterval);
    }
  }, [planId, billingInterval]);

  // Load invitation details if token is present
  useEffect(() => {
    if (invitationToken) {
      fetch(`/api/invitations/${invitationToken}`)
        .then((res) => res.json())
        .then((data) => {
          if (data.error) {
            setError(data.error);
          } else {
            setInvitation({
              email: data.email,
              role: data.role,
              invitedBy: data.invitedBy,
            });
            setEmail(data.email); // Pre-fill email
          }
        })
        .catch(() => {
          // Error loading invitation
          setError('Failed to load invitation details');
        })
        .finally(() => {
          setLoadingInvitation(false);
        });
    }
  }, [invitationToken, setError]);

  const submit = () => {
    const problem = password !== confirmPassword ? 'Passwords do not match' : validatePasswordStrength(password);
    if (problem) return setError(problem);
    void auth.submit({ name, email, password, invitationToken: invitationToken || undefined });
  };

  const passwordRules = getPasswordRuleStatus(password);

  if (loadingInvitation) return <AuthLoading text="Loading invitation..." />;

  return (
    <AuthForm
      auth={auth}
      title={invitation ? 'Accept Invitation' : 'Create your account'}
      intro={
        <>
          {!invitation && (
            <p className="mt-3 text-center text-sm text-text-secondary">
              New registrations require approval from a Nucleas platform administrator before sign-in.
            </p>
          )}
          {invitation && (
            <div className="mt-4 bg-primary-light border border-primary/20 rounded-lg p-4">
              <p className="text-sm text-primary-dark">
                <strong>{invitation.invitedBy.name || invitation.invitedBy.email}</strong> has invited you to join as a{' '}
                <strong>{invitation.role}</strong>.
              </p>
            </div>
          )}
        </>
      }
      onSubmit={submit}
      submitLabel="Create account"
      loadingLabel="Creating account..."
      invitationToken={invitationToken}
      other={{ href: '/login', label: 'Already have an account? Sign in' }}
    >
      <Input
        label="Name (optional)"
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoComplete="name"
      />
      <Input
        label="Email address"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        autoComplete="email"
        disabled={!!invitation} // Disable email if from invitation
      />
      <div>
        <Input
          label="Password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoComplete="new-password"
        />
        <p className="mt-1.5 text-xs text-text-muted">{PASSWORD_REQUIREMENTS_MESSAGE}</p>
        {password.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs text-text-muted">
            <li className={passwordRules.minLength ? 'text-success' : undefined}>
              {passwordRules.minLength ? '✓' : '○'} 8–128 characters
            </li>
            <li className={passwordRules.hasDigit ? 'text-success' : undefined}>
              {passwordRules.hasDigit ? '✓' : '○'} Includes a number
            </li>
            <li className={passwordRules.hasSpecial ? 'text-success' : undefined}>
              {passwordRules.hasSpecial ? '✓' : '○'} Includes a special character
            </li>
          </ul>
        )}
      </div>
      <Input
        label="Confirm Password"
        type="password"
        value={confirmPassword}
        onChange={(e) => setConfirmPassword(e.target.value)}
        required
        autoComplete="new-password"
      />
    </AuthForm>
  );
}

export default function RegisterPage() {
  return <AuthPage><RegisterForm /></AuthPage>;
}
