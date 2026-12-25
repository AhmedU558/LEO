/**
 * Login Page
 *
 * Simple password-only login page. Rendered outside Layout (no sidebar).
 * The constellation Leo draws itself once; its heart, LEO, lights up last.
 */

import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { Constellation } from '../components/leo/Constellation';

export function LoginPage() {
  const { isAuthenticated, passwordConfigured, isLoading, login } = useAuth();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // If already authenticated or no password configured, redirect to home
  if (!isLoading && (isAuthenticated || !passwordConfigured)) {
    return <Navigate to="/" replace />;
  }

  if (isLoading) {
    return (
      <div className="leo sky flex items-center justify-center min-h-screen">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || isSubmitting) return;

    setError(null);
    setIsSubmitting(true);

    try {
      await login(password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="leo sky flex min-h-screen flex-col items-center justify-center gap-10 px-6 py-10">
      <Constellation drawIn stars className="w-full max-w-2xl" />

      <div className="w-full max-w-sm">
        <h1 className="text-4xl font-bold text-text-primary">LEO</h1>
        <p className="mt-2 text-text-secondary">Enter your password to continue.</p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-3">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            aria-label="Password"
            autoFocus
            autoComplete="current-password"
            className="w-full rounded-xl border border-border bg-bg-primary/70 px-4 py-3 text-text-primary placeholder:text-text-muted"
          />

          {error && (
            <p className="text-sm text-error" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={!password || isSubmitting}
            className="w-full rounded-xl bg-primary px-4 py-3 font-semibold hover:bg-primary-dark disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSubmitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
