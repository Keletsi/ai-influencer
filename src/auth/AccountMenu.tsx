import { ChevronDown, LoaderCircle, LogOut, ShieldCheck, Wallet, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { useAuth } from "./AuthProvider";
import { formatCredits, getAvailableCents } from "./credits";
import type { AuthUser } from "./types";
import "./auth.css";

function initials(user: AuthUser): string {
  const source = user.displayName?.trim() || user.email?.trim() || "Account";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "A";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function AccountAvatar({ user, small = false }: { user: AuthUser; small?: boolean }) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => setImageFailed(false), [user.photoURL]);

  if (user.photoURL && !imageFailed) {
    return (
      <img
        className={`auth-avatar ${small ? "auth-avatar-small" : ""}`.trim()}
        src={user.photoURL}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setImageFailed(true)}
      />
    );
  }

  return (
    <span
      className={`auth-avatar auth-avatar-fallback ${small ? "auth-avatar-small" : ""}`.trim()}
      aria-hidden="true"
    >
      {initials(user)}
    </span>
  );
}

export interface AccountMenuProps {
  className?: string;
}

export function AccountMenu({ className = "" }: AccountMenuProps) {
  const { user, busy, error, signOut, clearError, isAdmin } = useAuth();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const creditsLinkRef = useRef<HTMLAnchorElement>(null);
  const signOutRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    panelRef.current?.focus();

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  if (!user) return null;

  const name = user.displayName?.trim() || user.email || "Signed-in account";
  const availableCents = getAvailableCents(user);
  const reservedCents = Number.isFinite(user.reservedCents) ? Number(user.reservedCents) : 0;

  const handleSignOut = () => {
    // Keep the panel open while the request runs so a failure remains visible.
    // On success the user becomes null and this component unmounts its menu.
    void signOut();
  };

  return (
    <div
      ref={rootRef}
      className={`auth-account ${className}`.trim()}
      onKeyDown={(event) => {
        if (open && event.key === "ArrowDown") {
          event.preventDefault();
          if (isAdmin) creditsLinkRef.current?.focus();
          else signOutRef.current?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="auth-account-trigger"
        aria-label={`Open account menu for ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        <AccountAvatar user={user} small />
        <span className="auth-account-trigger-name">{name}</span>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={open ? "auth-account-chevron auth-account-chevron-open" : "auth-account-chevron"}
        />
      </button>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          className="auth-account-panel"
          role="menu"
          aria-label="Account"
          tabIndex={-1}
        >
          <div className="auth-account-identity">
            <AccountAvatar user={user} />
            <div className="auth-account-identity-copy">
              <div className="auth-account-name-row">
                <strong className="auth-account-name">{name}</strong>
                {isAdmin && (
                  <span className="auth-admin-badge">
                    <ShieldCheck size={12} aria-hidden="true" />
                    Admin
                  </span>
                )}
              </div>
              {user.email && <span className="auth-account-email">{user.email}</span>}
            </div>
          </div>

          <div
            className="auth-account-balance"
            role="group"
            aria-label={
              isAdmin
                ? "Credit access: Unlimited"
                : `Available balance: ${formatCredits(availableCents)}`
            }
          >
            <span className="auth-account-balance-label">
              <Wallet size={14} aria-hidden="true" />
              {isAdmin ? "Credit access" : "Available balance"}
            </span>
            {isAdmin ? (
              <strong className="auth-account-balance-unlimited">Unlimited</strong>
            ) : (
              <>
                <strong className="auth-account-balance-value">{formatCredits(availableCents)}</strong>
                {reservedCents > 0 && (
                  <span className="auth-account-balance-reserved">
                    {formatCredits(reservedCents)} reserved
                  </span>
                )}
              </>
            )}
          </div>

          {error && (
            <div className="auth-inline-error" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="auth-icon-button"
                onClick={clearError}
                aria-label="Dismiss account error"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="auth-account-actions">
            {isAdmin && (
              <a
                ref={creditsLinkRef}
                href="/credits"
                role="menuitem"
                className="auth-account-menu-link"
                onClick={() => setOpen(false)}
              >
                <Wallet size={16} aria-hidden="true" />
                Credits dashboard
              </a>
            )}
            <button
              ref={signOutRef}
              type="button"
              role="menuitem"
              className="auth-account-signout"
              onClick={handleSignOut}
              disabled={busy}
            >
              {busy ? (
                <LoaderCircle className="auth-spinner" size={16} aria-hidden="true" />
              ) : (
                <LogOut size={16} aria-hidden="true" />
              )}
              {busy ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default AccountMenu;
