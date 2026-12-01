import { Clapperboard, LoaderCircle, LogOut, RefreshCw, ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";

import { useAuth } from "./AuthProvider";
import { GoogleSignInButton } from "./GoogleSignInButton";
import "./auth.css";

export interface RequireAuthProps {
  children: ReactNode;
}

function AuthPageShell({ children }: { children: ReactNode }) {
  return (
    <main className="auth-gate">
      <div className="auth-gate-background" aria-hidden="true" />
      <section className="auth-gate-card">{children}</section>
    </main>
  );
}

function AuthError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="auth-gate-error" role="alert">
      <ShieldAlert size={18} aria-hidden="true" />
      <div>
        <p>{message}</p>
        {onRetry && (
          <button type="button" className="auth-text-button" onClick={onRetry}>
            <RefreshCw size={14} aria-hidden="true" />
            Try again
          </button>
        )}
      </div>
    </div>
  );
}

export function RequireAuth({ children }: RequireAuthProps) {
  const { user, loading, busy, error, refresh, signOut } = useAuth();

  if (loading) {
    return (
      <AuthPageShell>
        <div className="auth-gate-loading" role="status" aria-live="polite">
          <LoaderCircle className="auth-spinner auth-spinner-large" size={28} aria-hidden="true" />
          <h1>Checking your session…</h1>
          <p>Securely connecting to OpenHiggsfield.</p>
        </div>
      </AuthPageShell>
    );
  }

  if (!user) {
    return (
      <AuthPageShell>
        <div className="auth-gate-brand" aria-hidden="true">
          <Clapperboard size={25} strokeWidth={2.1} />
        </div>
        <p className="auth-gate-eyebrow">OpenHiggsfield</p>
        <h1>Sign in to start creating</h1>
        <p className="auth-gate-description">
          Use your Google account to access the studio, create AI videos, transfer motion,
          and bring silent footage to life with sound.
        </p>

        <div className="auth-gate-benefits" aria-label="What you can do after signing in">
          <span>AI video studio</span>
          <span>Motion transfer</span>
          <span>Sound scenes</span>
        </div>

        {error && <AuthError message={error} onRetry={() => void refresh()} />}

        <GoogleSignInButton className="auth-gate-google" />
        <p className="auth-gate-footnote">
          We use Google only to sign you in. Your app session is secured with an HTTP-only cookie.
        </p>
      </AuthPageShell>
    );
  }

  if (user.disabled) {
    return (
      <AuthPageShell>
        <div className="auth-gate-brand auth-gate-brand-warning" aria-hidden="true">
          <ShieldAlert size={25} />
        </div>
        <p className="auth-gate-eyebrow">Access paused</p>
        <h1>This account is suspended</h1>
        <p className="auth-gate-description">
          Your Google sign-in worked, but access to OpenHiggsfield is currently disabled.
          Contact support if you believe this is a mistake.
        </p>
        {error && <AuthError message={error} />}
        <button
          type="button"
          className="auth-secondary-button"
          onClick={() => void signOut()}
          disabled={busy}
        >
          {busy ? (
            <LoaderCircle className="auth-spinner" size={16} aria-hidden="true" />
          ) : (
            <LogOut size={16} aria-hidden="true" />
          )}
          {busy ? "Signing out…" : "Sign out"}
        </button>
      </AuthPageShell>
    );
  }

  return <>{children}</>;
}

export default RequireAuth;
