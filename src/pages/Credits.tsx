import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  Coins,
  LoaderCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link } from "react-router-dom";

import { useAuth } from "@/auth/AuthProvider";
import {
  DEFAULT_GRANT_AMOUNT_CENTS,
  createCreditsRequestId,
  creditsErrorMessage,
  emitCreditsUpdate,
  formatCreditDate,
  formatCreditDelta,
  formatCredits,
  getAdminTransactions,
  getAvailableCents,
  grantAdminCredits,
  parseGrantAmountRand,
  searchAdminUsers,
  setAdminAccess,
  type CreditTransaction,
  type CreditUser,
} from "@/auth/credits";
import "@/auth/auth.css";

type Confirmation =
  | {
      kind: "grant";
      user: CreditUser;
      amountCents: number;
      note: string;
      requestId: string;
    }
  | {
      kind: "access";
      user: CreditUser;
      disabled: boolean;
      note: string;
    };

function initials(user: CreditUser): string {
  const source = user.displayName?.trim() || user.email?.trim() || "Account";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "A";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function userLabel(user: CreditUser): string {
  return user.displayName?.trim() || user.email?.trim() || user.uid;
}

function userTarget(user: CreditUser): string {
  return user.email?.trim() || user.uid;
}

function UserAvatar({ user }: { user: CreditUser }) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => setImageFailed(false), [user.photoURL]);

  if (user.photoURL && !imageFailed) {
    return (
      <img
        className="credits-user-avatar"
        src={user.photoURL}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setImageFailed(true)}
      />
    );
  }

  return (
    <span className="credits-user-avatar credits-user-avatar-fallback" aria-hidden="true">
      {initials(user)}
    </span>
  );
}

function RoleBadge({ role }: { role: string }) {
  if (role.toLowerCase() !== "admin") return null;
  return (
    <span className="credits-role-badge">
      <ShieldCheck size={11} aria-hidden="true" />
      Admin
    </span>
  );
}

function StatusBadge({ disabled }: { disabled: boolean }) {
  return (
    <span className="credits-status-badge" data-suspended={disabled}>
      <span aria-hidden="true" />
      {disabled ? "Suspended" : "Active"}
    </span>
  );
}

function transactionTypeLabel(type: string): string {
  const label = type.replace(/[_-]+/g, " ").trim();
  return label ? label.charAt(0).toUpperCase() + label.slice(1) : "Transaction";
}

export default function Credits() {
  const { user, loading, isAdmin, refresh } = useAuth();
  const [users, setUsers] = useState<CreditUser[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [usersLoading, setUsersLoading] = useState(true);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [selectedUser, setSelectedUser] = useState<CreditUser | null>(null);
  const [transactions, setTransactions] = useState<CreditTransaction[]>([]);
  const [transactionsLoading, setTransactionsLoading] = useState(false);
  const [transactionsError, setTransactionsError] = useState<string | null>(null);
  const [grantAmount, setGrantAmount] = useState("");
  const [grantNote, setGrantNote] = useState("");
  const [grantError, setGrantError] = useState<string | null>(null);
  const [accessNote, setAccessNote] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const mountedRef = useRef(false);
  const usersRequestRef = useRef(0);
  const transactionsRequestRef = useRef(0);
  const grantAmountRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const grantAmountId = useId();
  const grantNoteId = useId();
  const accessNoteId = useId();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      usersRequestRef.current += 1;
      transactionsRequestRef.current += 1;
    };
  }, []);

  const loadUsers = useCallback(async (query: string) => {
    const requestId = ++usersRequestRef.current;
    setActiveQuery(query);
    setUsersLoading(true);
    setUsersError(null);

    try {
      const nextUsers = await searchAdminUsers(query);
      if (!mountedRef.current || requestId !== usersRequestRef.current) return;
      setUsers(nextUsers);
    } catch (error) {
      if (mountedRef.current && requestId === usersRequestRef.current) {
        setUsersError(creditsErrorMessage(error));
      }
    } finally {
      if (mountedRef.current && requestId === usersRequestRef.current) {
        setUsersLoading(false);
      }
    }
  }, []);

  const loadTransactions = useCallback(async (userId: string, background = false) => {
    const requestId = ++transactionsRequestRef.current;
    if (!background) setTransactionsLoading(true);
    setTransactionsError(null);

    try {
      const nextTransactions = await getAdminTransactions(userId);
      if (!mountedRef.current || requestId !== transactionsRequestRef.current) return;
      setTransactions(nextTransactions);
    } catch (error) {
      if (mountedRef.current && requestId === transactionsRequestRef.current) {
        setTransactionsError(creditsErrorMessage(error));
      }
    } finally {
      if (mountedRef.current && requestId === transactionsRequestRef.current) {
        setTransactionsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) {
      usersRequestRef.current += 1;
      transactionsRequestRef.current += 1;
      setUsers([]);
      setSelectedUser(null);
      setConfirmation(null);
      return;
    }
    void loadUsers("");
  }, [isAdmin, loadUsers]);

  const upsertUser = useCallback((nextUser: CreditUser) => {
    setUsers((current) =>
      current.map((item) => (item.uid === nextUser.uid ? nextUser : item)),
    );
    setSelectedUser((current) => (current?.uid === nextUser.uid ? nextUser : current));
  }, []);

  const selectUser = useCallback(
    (nextUser: CreditUser) => {
      if (actionBusy) return;
      setSelectedUser(nextUser);
      setTransactions([]);
      setTransactionsError(null);
      setGrantError(null);
      setSuccessMessage(null);
      void loadTransactions(nextUser.uid);
    },
    [actionBusy, loadTransactions],
  );

  const openGrant = useCallback(
    (target: CreditUser, amountCents: number, note: string) => {
      if (actionBusy) return;
      try {
        const requestId = createCreditsRequestId();
        setActionError(null);
        setDialogError(null);
        setSuccessMessage(null);
        setConfirmation({ kind: "grant", user: target, amountCents, note, requestId });
      } catch (error) {
        setActionError(creditsErrorMessage(error));
      }
    },
    [actionBusy],
  );

  const openAccess = useCallback(
    (target: CreditUser, disabled: boolean, note: string) => {
      if (actionBusy) return;
      setActionError(null);
      setDialogError(null);
      setSuccessMessage(null);
      setConfirmation({ kind: "access", user: target, disabled, note });
    },
    [actionBusy],
  );

  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (usersLoading) return;
    void loadUsers(searchQuery);
  };

  const handleCustomGrant = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedUser || actionBusy) return;

    const validation = parseGrantAmountRand(grantAmount);
    if (!validation.ok) {
      setGrantError(validation.error ?? "Enter a valid grant amount.");
      grantAmountRef.current?.focus();
      return;
    }

    setGrantError(null);
    openGrant(selectedUser, validation.amountCents, grantNote.trim());
  };

  const handleAccess = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedUser || actionBusy) return;
    openAccess(selectedUser, !selectedUser.disabled, accessNote.trim());
  };

  const handleConfirm = async () => {
    if (!confirmation || actionBusy) return;
    setActionBusy(true);
    setDialogError(null);
    setSuccessMessage(null);

    try {
      if (confirmation.kind === "grant") {
        const updatedUser = await grantAdminCredits({
          emailOrUid: userTarget(confirmation.user),
          amountCents: confirmation.amountCents,
          note: confirmation.note,
          requestId: confirmation.requestId,
        });
        if (!mountedRef.current) return;

        upsertUser(updatedUser);
        emitCreditsUpdate(updatedUser);
        setSelectedUser(updatedUser);
        setGrantAmount("");
        setGrantNote("");
        setGrantError(null);
        setSuccessMessage(
          `Granted ${formatCredits(confirmation.amountCents)} to ${userLabel(updatedUser)}.`,
        );
        if (user?.uid === updatedUser.uid) void refresh({ background: true });
        void loadTransactions(updatedUser.uid, true);
      } else {
        const updatedUser = await setAdminAccess({
          emailOrUid: userTarget(confirmation.user),
          disabled: confirmation.disabled,
          note: confirmation.note,
        });
        if (!mountedRef.current) return;

        upsertUser(updatedUser);
        emitCreditsUpdate(updatedUser);
        setSelectedUser(updatedUser);
        setAccessNote("");
        setSuccessMessage(
          confirmation.disabled
            ? `Access suspended for ${userLabel(updatedUser)}.`
            : `Access restored for ${userLabel(updatedUser)}.`,
        );
        if (user?.uid === updatedUser.uid) void refresh({ background: true });
      }
      setConfirmation(null);
    } catch (error) {
      if (mountedRef.current) setDialogError(creditsErrorMessage(error));
    } finally {
      if (mountedRef.current) setActionBusy(false);
    }
  };

  if (loading) {
    return (
      <main className="credits-page credits-state-page">
        <div className="credits-state-card" role="status" aria-live="polite">
          <LoaderCircle className="auth-spinner credits-state-spinner" size={30} aria-hidden="true" />
          <h1>Loading credits dashboard…</h1>
          <p>Checking your administrator access.</p>
        </div>
      </main>
    );
  }

  if (!user || !isAdmin) {
    return (
      <main className="credits-page credits-state-page">
        <section className="credits-state-card credits-denied" aria-labelledby="credits-denied-title">
          <span className="credits-state-icon" aria-hidden="true">
            <ShieldAlert size={29} />
          </span>
          <p className="credits-eyebrow">Administrator access required</p>
          <h1 id="credits-denied-title">Access denied</h1>
          <p>This dashboard is only available to OpenHiggsfield administrators.</p>
          <Link to="/" className="credits-button credits-button-primary">
            <ArrowLeft size={16} aria-hidden="true" />
            Return home
          </Link>
        </section>
      </main>
    );
  }

  const selectedAvailable = selectedUser ? getAvailableCents(selectedUser) : 0;
  const grantAmountDescription = grantError
    ? `${grantAmountId}-help ${grantAmountId}-error`
    : `${grantAmountId}-help`;

  return (
    <main className="credits-page">
      <div className="credits-page-glow" aria-hidden="true" />
      <div className="credits-container">
        <header className="credits-page-header">
          <div>
            <p className="credits-eyebrow">Administration</p>
            <h1>Credits dashboard</h1>
            <p className="credits-page-subtitle">
              Grant ZAR credits, manage account access, and review the latest ledger activity.
            </p>
          </div>
          <Link to="/" className="credits-back-link">
            <ArrowLeft size={15} aria-hidden="true" />
            Back to studio
          </Link>
        </header>

        {(successMessage || actionError) && (
          <div
            className={`credits-notice ${actionError ? "credits-notice-error" : "credits-notice-success"}`}
            role={actionError ? "alert" : "status"}
            aria-live="polite"
          >
            {actionError ? (
              <ShieldAlert size={17} aria-hidden="true" />
            ) : (
              <CheckCircle2 size={17} aria-hidden="true" />
            )}
            <span>{actionError || successMessage}</span>
            <button
              type="button"
              className="credits-notice-dismiss"
              aria-label="Dismiss message"
              onClick={() => {
                setActionError(null);
                setSuccessMessage(null);
              }}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        )}

        <section className="credits-panel credits-users-panel" aria-labelledby="credits-users-title">
          <div className="credits-panel-heading">
            <div>
              <h2 id="credits-users-title">Users</h2>
              <p>Search by Google email, display name, or user ID.</p>
            </div>
            <span className="credits-count-badge">
              {usersLoading ? "Searching…" : `${users.length} ${users.length === 1 ? "user" : "users"}`}
            </span>
          </div>

          <form className="credits-search-form" role="search" onSubmit={handleSearch}>
            <label className="auth-sr-only" htmlFor={searchId}>
              Search users by email, name, or UID
            </label>
            <div className="credits-search-input-wrap">
              <Search size={17} aria-hidden="true" />
              <input
                id={searchId}
                className="credits-input"
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Email, name, or UID"
                autoComplete="off"
                spellCheck={false}
                disabled={usersLoading}
              />
            </div>
            <button
              type="submit"
              className="credits-button credits-button-primary"
              disabled={usersLoading}
            >
              {usersLoading ? (
                <LoaderCircle className="auth-spinner" size={16} aria-hidden="true" />
              ) : (
                <Search size={16} aria-hidden="true" />
              )}
              Search
            </button>
            {searchQuery && (
              <button
                type="button"
                className="credits-button credits-button-secondary"
                disabled={usersLoading}
                onClick={() => {
                  setSearchQuery("");
                  void loadUsers("");
                }}
              >
                Clear
              </button>
            )}
          </form>
          <p className="auth-sr-only" role="status" aria-live="polite">
            {usersLoading
              ? "Searching users."
              : usersError
                ? "Users could not be loaded."
                : `${users.length} users found.`}
          </p>

          {usersLoading ? (
            <div className="credits-loading-state" role="status">
              <LoaderCircle className="auth-spinner" size={22} aria-hidden="true" />
              <span>Loading users…</span>
            </div>
          ) : usersError ? (
            <div className="credits-error-state" role="alert">
              <ShieldAlert size={20} aria-hidden="true" />
              <div>
                <strong>Could not load users</strong>
                <p>{usersError}</p>
              </div>
              <button
                type="button"
                className="credits-button credits-button-secondary"
                onClick={() => void loadUsers(activeQuery)}
              >
                <RefreshCw size={15} aria-hidden="true" />
                Try again
              </button>
            </div>
          ) : users.length === 0 ? (
            <div className="credits-empty-state">
              <Search size={24} aria-hidden="true" />
              <strong>No users found</strong>
              <p>
                {activeQuery
                  ? `No accounts match “${activeQuery}”. Try another email, name, or UID.`
                  : "No user accounts are available yet."}
              </p>
              {activeQuery && (
                <button
                  type="button"
                  className="credits-button credits-button-secondary"
                  onClick={() => {
                    setSearchQuery("");
                    void loadUsers("");
                  }}
                >
                  Clear search
                </button>
              )}
            </div>
          ) : (
            <div className="credits-table-wrap">
              <table className="credits-table credits-users-table" aria-busy={usersLoading}>
                <caption className="auth-sr-only">
                  User credit balances and account access controls
                </caption>
                <thead>
                  <tr>
                    <th scope="col">User</th>
                    <th scope="col">Available</th>
                    <th scope="col">Reserved</th>
                    <th scope="col">Granted</th>
                    <th scope="col">Spent</th>
                    <th scope="col">Status</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((item) => {
                    const label = userLabel(item);
                    const selected = selectedUser?.uid === item.uid;
                    return (
                      <tr key={item.uid} data-selected={selected}>
                        <td data-label="User">
                          <button
                            type="button"
                            className="credits-user-select"
                            aria-label={`View credit details for ${label}`}
                            aria-pressed={selected}
                            disabled={actionBusy}
                            onClick={() => selectUser(item)}
                          >
                            <UserAvatar user={item} />
                            <span className="credits-user-select-copy">
                              <span className="credits-user-select-name">
                                <strong>{label}</strong>
                                <RoleBadge role={item.role} />
                              </span>
                              <span className="credits-user-select-email">
                                {item.email || "No Google email"}
                              </span>
                              <code className="credits-user-select-uid">{item.uid}</code>
                            </span>
                          </button>
                        </td>
                        <td data-label="Available" className="credits-number-cell">
                          {formatCredits(getAvailableCents(item))}
                        </td>
                        <td data-label="Reserved" className="credits-number-cell">
                          {formatCredits(item.reservedCents)}
                        </td>
                        <td data-label="Granted" className="credits-number-cell">
                          {formatCredits(item.lifetimeGrantedCents)}
                        </td>
                        <td data-label="Spent" className="credits-number-cell">
                          {formatCredits(item.lifetimeSpentCents)}
                        </td>
                        <td data-label="Status">
                          <StatusBadge disabled={item.disabled} />
                        </td>
                        <td data-label="Actions">
                          <div className="credits-row-actions">
                            <button
                              type="button"
                              className="credits-button credits-button-primary credits-button-small"
                              aria-label={`Grant ${formatCredits(DEFAULT_GRANT_AMOUNT_CENTS)} to ${label}`}
                              disabled={actionBusy}
                              onClick={() =>
                                openGrant(item, DEFAULT_GRANT_AMOUNT_CENTS, "")
                              }
                            >
                              <Plus size={14} aria-hidden="true" />
                              Grant {formatCredits(DEFAULT_GRANT_AMOUNT_CENTS)}
                            </button>
                            <button
                              type="button"
                              className={`credits-button credits-button-small ${
                                item.disabled
                                  ? "credits-button-secondary"
                                  : "credits-button-danger"
                              }`}
                              aria-label={`${item.disabled ? "Restore" : "Suspend"} access for ${label}`}
                              disabled={actionBusy}
                              onClick={() =>
                                openAccess(item, !item.disabled, "")
                              }
                            >
                              {item.disabled ? (
                                <RotateCcw size={14} aria-hidden="true" />
                              ) : (
                                <Ban size={14} aria-hidden="true" />
                              )}
                              {item.disabled ? "Restore" : "Suspend"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="credits-panel credits-detail-panel" aria-labelledby="credits-detail-title">
          {!selectedUser ? (
            <div className="credits-empty-state credits-detail-empty">
              <Wallet size={26} aria-hidden="true" />
              <strong>Select a user to manage credits</strong>
              <p>Choose an account above to grant credits, change access, and view transactions.</p>
            </div>
          ) : (
            <>
              <div className="credits-selected-heading">
                <UserAvatar user={selectedUser} />
                <div className="credits-selected-copy">
                  <div className="credits-selected-name-row">
                    <h2 id="credits-detail-title">{userLabel(selectedUser)}</h2>
                    <RoleBadge role={selectedUser.role} />
                    <StatusBadge disabled={selectedUser.disabled} />
                  </div>
                  <p>{selectedUser.email || "No Google email"}</p>
                  <code>{selectedUser.uid}</code>
                </div>
              </div>

              <div className="credits-stats" aria-label="Selected user credit summary">
                <div className="credits-stat credits-stat-primary">
                  <span>Available</span>
                  <strong>{formatCredits(selectedAvailable)}</strong>
                  <small>Ready to spend</small>
                </div>
                <div className="credits-stat">
                  <span>Reserved</span>
                  <strong>{formatCredits(selectedUser.reservedCents)}</strong>
                  <small>Held for pending work</small>
                </div>
                <div className="credits-stat">
                  <span>Lifetime granted</span>
                  <strong>{formatCredits(selectedUser.lifetimeGrantedCents)}</strong>
                  <small>All credit grants</small>
                </div>
                <div className="credits-stat">
                  <span>Lifetime spent</span>
                  <strong>{formatCredits(selectedUser.lifetimeSpentCents)}</strong>
                  <small>Completed usage</small>
                </div>
              </div>

              <div className="credits-management-grid">
                <form className="credits-form-card" onSubmit={handleCustomGrant}>
                  <div className="credits-form-card-heading">
                    <span className="credits-form-icon" aria-hidden="true">
                      <Coins size={18} />
                    </span>
                    <div>
                      <h3>Grant credits</h3>
                      <p>Add a new ledger entry. Balances cannot be edited directly.</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="credits-button credits-button-quick"
                    disabled={actionBusy}
                    onClick={() =>
                      openGrant(selectedUser, DEFAULT_GRANT_AMOUNT_CENTS, grantNote.trim())
                    }
                  >
                    <Plus size={16} aria-hidden="true" />
                    Grant {formatCredits(DEFAULT_GRANT_AMOUNT_CENTS)}
                  </button>

                  <div className="credits-field">
                    <label htmlFor={grantAmountId}>Custom amount (ZAR)</label>
                    <div className="credits-amount-input">
                      <span aria-hidden="true">R</span>
                      <input
                        ref={grantAmountRef}
                        id={grantAmountId}
                        type="text"
                        inputMode="decimal"
                        value={grantAmount}
                        onChange={(event) => {
                          setGrantAmount(event.target.value);
                          if (grantError) setGrantError(null);
                        }}
                        placeholder="10.00"
                        autoComplete="off"
                        disabled={actionBusy}
                        aria-invalid={Boolean(grantError)}
                        aria-describedby={grantAmountDescription}
                      />
                    </div>
                    <small id={`${grantAmountId}-help`}>
                      Leave blank for {formatCredits(DEFAULT_GRANT_AMOUNT_CENTS)}. Maximum R1,000.00.
                    </small>
                    {grantError && (
                      <span id={`${grantAmountId}-error`} className="credits-field-error" role="alert">
                        {grantError}
                      </span>
                    )}
                  </div>

                  <div className="credits-field">
                    <label htmlFor={grantNoteId}>Note (optional)</label>
                    <textarea
                      id={grantNoteId}
                      className="credits-input credits-textarea"
                      value={grantNote}
                      onChange={(event) => setGrantNote(event.target.value)}
                      placeholder="Reason for this grant"
                      rows={2}
                      maxLength={500}
                      disabled={actionBusy}
                    />
                  </div>

                  <button
                    type="submit"
                    className="credits-button credits-button-primary credits-button-full"
                    disabled={actionBusy}
                  >
                    Review custom grant
                  </button>
                </form>

                <form className="credits-form-card credits-access-card" onSubmit={handleAccess}>
                  <div className="credits-form-card-heading">
                    <span className="credits-form-icon" aria-hidden="true">
                      {selectedUser.disabled ? <RotateCcw size={18} /> : <Ban size={18} />}
                    </span>
                    <div>
                      <h3>Account access</h3>
                      <p>
                        {selectedUser.disabled
                          ? "Restore sign-in and studio access for this account."
                          : "Suspend sign-in and studio access without deleting the account."}
                      </p>
                    </div>
                  </div>

                  <div className="credits-access-status">
                    <span>Current status</span>
                    <StatusBadge disabled={selectedUser.disabled} />
                  </div>

                  <div className="credits-field">
                    <label htmlFor={accessNoteId}>Access note (optional)</label>
                    <textarea
                      id={accessNoteId}
                      className="credits-input credits-textarea"
                      value={accessNote}
                      onChange={(event) => setAccessNote(event.target.value)}
                      placeholder="Reason for this access change"
                      rows={3}
                      maxLength={500}
                      disabled={actionBusy}
                    />
                  </div>

                  <button
                    type="submit"
                    className={`credits-button credits-button-full ${
                      selectedUser.disabled
                        ? "credits-button-primary"
                        : "credits-button-danger"
                    }`}
                    disabled={actionBusy}
                  >
                    {selectedUser.disabled ? (
                      <RotateCcw size={16} aria-hidden="true" />
                    ) : (
                      <Ban size={16} aria-hidden="true" />
                    )}
                    {selectedUser.disabled ? "Review access restore" : "Review suspension"}
                  </button>
                </form>
              </div>

              <section className="credits-transactions" aria-labelledby="credits-transactions-title">
                <div className="credits-transactions-heading">
                  <div>
                    <h3 id="credits-transactions-title">Recent transactions</h3>
                    <p>The latest 50 ledger entries for this account.</p>
                  </div>
                  <button
                    type="button"
                    className="credits-button credits-button-secondary credits-button-small"
                    aria-label={`Refresh transactions for ${userLabel(selectedUser)}`}
                    disabled={transactionsLoading || actionBusy}
                    onClick={() => void loadTransactions(selectedUser.uid)}
                  >
                    <RefreshCw
                      className={transactionsLoading ? "auth-spinner" : undefined}
                      size={14}
                      aria-hidden="true"
                    />
                    Refresh
                  </button>
                </div>

                {transactionsLoading ? (
                  <div className="credits-loading-state" role="status">
                    <LoaderCircle className="auth-spinner" size={20} aria-hidden="true" />
                    <span>Loading transactions…</span>
                  </div>
                ) : transactionsError ? (
                  <div className="credits-error-state" role="alert">
                    <ShieldAlert size={19} aria-hidden="true" />
                    <div>
                      <strong>Could not load transactions</strong>
                      <p>{transactionsError}</p>
                    </div>
                    <button
                      type="button"
                      className="credits-button credits-button-secondary credits-button-small"
                      onClick={() => void loadTransactions(selectedUser.uid)}
                    >
                      Try again
                    </button>
                  </div>
                ) : transactions.length === 0 ? (
                  <div className="credits-empty-state credits-transactions-empty">
                    <Coins size={22} aria-hidden="true" />
                    <strong>No credit activity yet</strong>
                    <p>Grants and credit usage will appear here.</p>
                  </div>
                ) : (
                  <div className="credits-table-wrap">
                    <table className="credits-table credits-transactions-table">
                      <caption className="auth-sr-only">
                        Recent credit transactions for {userLabel(selectedUser)}
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Date</th>
                          <th scope="col">Type</th>
                          <th scope="col">Amount</th>
                          <th scope="col">Balance after</th>
                          <th scope="col">Reserved after</th>
                          <th scope="col">Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {transactions.map((transaction) => (
                          <tr key={transaction.id}>
                            <td data-label="Date">
                              <time dateTime={transaction.createdAt}>
                                {formatCreditDate(transaction.createdAt)}
                              </time>
                            </td>
                            <td data-label="Type">
                              <span className="credits-transaction-type">
                                {transactionTypeLabel(transaction.type)}
                              </span>
                            </td>
                            <td data-label="Amount" className="credits-number-cell">
                              <span
                                className="credits-transaction-amount"
                                data-direction={
                                  transaction.amountCents > 0
                                    ? "credit"
                                    : transaction.amountCents < 0
                                      ? "debit"
                                      : "neutral"
                                }
                              >
                                {formatCreditDelta(transaction.amountCents)}
                              </span>
                            </td>
                            <td data-label="Balance after" className="credits-number-cell">
                              {formatCredits(transaction.balanceAfterCents)}
                            </td>
                            <td data-label="Reserved after" className="credits-number-cell">
                              {formatCredits(transaction.reservedAfterCents)}
                            </td>
                            <td data-label="Reason">
                              <span className="credits-transaction-reason">
                                {transaction.reason || "No note"}
                                {transaction.requestId && (
                                  <code title={transaction.requestId}>
                                    {transaction.requestId.slice(0, 8)}
                                  </code>
                                )}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </section>
      </div>

      <AlertDialog
        open={confirmation !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !actionBusy) setConfirmation(null);
        }}
      >
        <AlertDialogPortal>
          <AlertDialogOverlay className="credits-dialog-overlay" />
          <AlertDialogContent className="credits-dialog">
            <AlertDialogHeader>
              <span
                className="credits-dialog-icon"
                data-danger={confirmation?.kind === "access" && confirmation.disabled}
                aria-hidden="true"
              >
                {confirmation?.kind === "grant" ? (
                  <Coins size={23} />
                ) : confirmation?.disabled ? (
                  <Ban size={23} />
                ) : (
                  <RotateCcw size={23} />
                )}
              </span>
              <AlertDialogTitle className="credits-dialog-title">
                {confirmation?.kind === "grant"
                  ? "Confirm credit grant"
                  : confirmation?.disabled
                    ? "Confirm account suspension"
                    : "Confirm account restore"}
              </AlertDialogTitle>
              <AlertDialogDescription className="credits-dialog-description">
                {confirmation?.kind === "grant"
                  ? "This adds a new credit grant to the account ledger."
                  : confirmation?.disabled
                    ? "This account will be unable to sign in or use the studio until restored."
                    : "This account will regain sign-in and studio access."}
              </AlertDialogDescription>
            </AlertDialogHeader>

            {confirmation && (
              <dl className="credits-dialog-summary">
                <div>
                  <dt>Account</dt>
                  <dd>
                    <strong>{userLabel(confirmation.user)}</strong>
                    <span>{confirmation.user.email || confirmation.user.uid}</span>
                  </dd>
                </div>
                {confirmation.kind === "grant" ? (
                  <div>
                    <dt>Grant amount</dt>
                    <dd className="credits-dialog-amount">
                      {formatCredits(confirmation.amountCents)}
                    </dd>
                  </div>
                ) : (
                  <div>
                    <dt>New status</dt>
                    <dd>{confirmation.disabled ? "Suspended" : "Active"}</dd>
                  </div>
                )}
                {confirmation.note && (
                  <div>
                    <dt>Note</dt>
                    <dd>{confirmation.note}</dd>
                  </div>
                )}
              </dl>
            )}

            {dialogError && (
              <div className="credits-dialog-error" role="alert">
                <ShieldAlert size={16} aria-hidden="true" />
                <span>{dialogError}</span>
              </div>
            )}

            <AlertDialogFooter>
              <AlertDialogCancel
                className="credits-button credits-button-secondary"
                disabled={actionBusy}
              >
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                className={`credits-button ${
                  confirmation?.kind === "access" && confirmation.disabled
                    ? "credits-button-danger"
                    : "credits-button-primary"
                }`}
                disabled={actionBusy || !confirmation}
                onClick={(event) => {
                  event.preventDefault();
                  void handleConfirm();
                }}
              >
                {actionBusy ? (
                  <LoaderCircle className="auth-spinner" size={16} aria-hidden="true" />
                ) : confirmation?.kind === "grant" ? (
                  <Plus size={16} aria-hidden="true" />
                ) : confirmation?.disabled ? (
                  <Ban size={16} aria-hidden="true" />
                ) : (
                  <RotateCcw size={16} aria-hidden="true" />
                )}
                {actionBusy
                  ? "Working…"
                  : confirmation?.kind === "grant"
                    ? `Grant ${confirmation ? formatCredits(confirmation.amountCents) : ""}`
                    : confirmation?.disabled
                      ? "Suspend account"
                      : "Restore account"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialogPortal>
      </AlertDialog>
    </main>
  );
}
