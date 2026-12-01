import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  getCurrentUser,
  loginWithGoogle,
  logoutSession,
} from "./api";
import {
  CREDITS_EVENT_NAME,
  emitCreditsUpdate,
  isCreditEventDetail,
} from "./credits";
import {
  consumeGoogleRedirectResult,
  EMBEDDED_BROWSER_SIGN_IN_MESSAGE,
  firebaseSignOut,
  getFirebaseIdToken,
  isEmbeddedBrowser,
  prefersRedirectSignIn,
  shouldFallBackToRedirect,
  signInWithGooglePopup,
  signInWithGoogleRedirect,
} from "./firebase";
import type { AuthCreditFields, AuthUser } from "./types";

export interface AuthRefreshOptions {
  /** Refresh silently without changing the global busy spinner or auth errors. */
  background?: boolean;
}

export interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refresh: (options?: AuthRefreshOptions) => Promise<AuthUser | null>;
  clearError: () => void;
  isAdmin: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong with authentication. Please try again.";
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(false);
  const requestIdRef = useRef(0);
  const busyCountRef = useRef(0);

  const startBusy = useCallback(() => {
    busyCountRef.current += 1;
    if (mountedRef.current) setBusy(true);
  }, []);

  const finishBusy = useCallback(() => {
    busyCountRef.current = Math.max(0, busyCountRef.current - 1);
    if (mountedRef.current) setBusy(busyCountRef.current > 0);
  }, []);

  const clearError = useCallback(() => {
    if (mountedRef.current) setError(null);
  }, []);

  const refresh = useCallback(async (options: AuthRefreshOptions = {}): Promise<AuthUser | null> => {
    if (!mountedRef.current) return null;

    const background = options.background === true;
    const requestId = ++requestIdRef.current;
    if (!background) {
      startBusy();
      setError(null);
    }

    try {
      const nextUser = await getCurrentUser();
      if (!mountedRef.current || requestId !== requestIdRef.current) return null;
      setUser(nextUser);
      if (nextUser) emitCreditsUpdate(nextUser);
      return nextUser;
    } catch (refreshError) {
      if (!background && mountedRef.current && requestId === requestIdRef.current) {
        setError(errorMessage(refreshError));
      }
      return null;
    } finally {
      if (!background) finishBusy();
    }
  }, [finishBusy, startBusy]);

  const completeRedirectSignIn = useCallback(async (): Promise<{
    user: AuthUser | null;
    error: string | null;
  }> => {
    let firebaseUser;
    try {
      firebaseUser = await consumeGoogleRedirectResult();
    } catch (redirectError) {
      return { user: null, error: errorMessage(redirectError) };
    }
    if (!firebaseUser) return { user: null, error: null };

    try {
      const idToken = await getFirebaseIdToken(firebaseUser);
      return { user: await loginWithGoogle(idToken), error: null };
    } catch (redirectError) {
      return { user: null, error: errorMessage(redirectError) };
    }
  }, []);

  const signInWithGoogle = useCallback(async () => {
    if (!mountedRef.current) return;

    const requestId = ++requestIdRef.current;
    startBusy();
    setError(null);

    try {
      if (isEmbeddedBrowser()) {
        setError(EMBEDDED_BROWSER_SIGN_IN_MESSAGE);
        return;
      }

      // iOS and home-screen apps cannot hold a popup; go straight to redirect.
      if (prefersRedirectSignIn()) {
        await signInWithGoogleRedirect();
        return;
      }

      let firebaseUser;
      try {
        firebaseUser = await signInWithGooglePopup();
      } catch (popupError) {
        // A blocked or unsupported popup still has a path: the redirect flow.
        if (!shouldFallBackToRedirect(popupError)) throw popupError;
        await signInWithGoogleRedirect();
        return;
      }

      const idToken = await getFirebaseIdToken(firebaseUser);
      const authenticatedUser = await loginWithGoogle(idToken);

      // Invalidate any session read that started before the cookie was created.
      ++requestIdRef.current;
      if (!mountedRef.current) return;
      setUser(authenticatedUser);
      emitCreditsUpdate(authenticatedUser);
    } catch (signInError) {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setError(errorMessage(signInError));
      }
    } finally {
      finishBusy();
    }
  }, [finishBusy, startBusy]);

  const signOut = useCallback(async () => {
    if (!mountedRef.current) return;

    const requestId = ++requestIdRef.current;
    startBusy();
    setError(null);

    try {
      await logoutSession();
      ++requestIdRef.current;

      let firebaseWarning: string | null = null;
      try {
        await firebaseSignOut();
      } catch (signOutError) {
        firebaseWarning = errorMessage(signOutError);
      }

      if (!mountedRef.current) return;
      setUser(null);
      if (firebaseWarning) setError(firebaseWarning);
    } catch (signOutError) {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setError(errorMessage(signOutError));
      }
    } finally {
      finishBusy();
    }
  }, [finishBusy, startBusy]);

  const signedIn = user !== null;

  useEffect(() => {
    const handleCreditsUpdate = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (!isCreditEventDetail(detail)) return;

      setUser((current) => {
        if (!current) return current;
        const update = detail as unknown as Record<string, unknown>;
        if ("uid" in update && update.uid !== current.uid) return current;

        const keys: (keyof AuthCreditFields)[] = [
          "balanceCents",
          "reservedCents",
          "lifetimeGrantedCents",
          "lifetimeSpentCents",
          "creditUpdatedAt",
        ];
        const patch: Partial<AuthCreditFields> = {};
        for (const key of keys) {
          const value = update[key];
          if (typeof value === "number" && Number.isFinite(value)) patch[key] = value;
        }

        const changed = keys.some(
          (key) => patch[key] !== undefined && patch[key] !== current[key],
        );
        return changed ? { ...current, ...patch } : current;
      });
    };

    window.addEventListener(CREDITS_EVENT_NAME, handleCreditsUpdate);
    return () => window.removeEventListener(CREDITS_EVENT_NAME, handleCreditsUpdate);
  }, []);

  useEffect(() => {
    if (!signedIn) return;

    const refreshInBackground = () => void refresh({ background: true });
    window.addEventListener("focus", refreshInBackground);
    const intervalId = window.setInterval(refreshInBackground, 30_000);

    return () => {
      window.removeEventListener("focus", refreshInBackground);
      window.clearInterval(intervalId);
    };
  }, [refresh, signedIn]);

  useEffect(() => {
    let active = true;
    mountedRef.current = true;
    setLoading(true);

    void (async () => {
      // Finish a redirect sign-in before reading the cookie, otherwise a phone
      // that has just returned from Google would flash the sign-in gate.
      const redirect = await completeRedirectSignIn();
      if (!active) return;

      if (redirect.user) {
        ++requestIdRef.current;
        setUser(redirect.user);
        emitCreditsUpdate(redirect.user);
      } else if (redirect.error) {
        setError(redirect.error);
      } else {
        await refresh();
      }

      if (active) setLoading(false);
    })();

    return () => {
      active = false;
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, [completeRedirectSignIn, refresh]);

  const isAdmin = user?.role.toLowerCase() === "admin";

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      busy,
      error,
      signInWithGoogle,
      signOut,
      refresh,
      clearError,
      isAdmin,
    }),
    [
      user,
      loading,
      busy,
      error,
      signInWithGoogle,
      signOut,
      refresh,
      clearError,
      isAdmin,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// Colocated with the provider so consumers have one auth entry point.
// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside an AuthProvider.");
  }
  return context;
}

export default AuthProvider;
