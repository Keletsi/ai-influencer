import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider, useAuth } from "./AuthProvider";
import type { AuthUser } from "./types";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  loginWithGoogle: vi.fn(),
  logoutSession: vi.fn(),
  signInWithGooglePopup: vi.fn(),
  signInWithGoogleRedirect: vi.fn(),
  consumeGoogleRedirectResult: vi.fn(),
  prefersRedirectSignIn: vi.fn(),
  isEmbeddedBrowser: vi.fn(),
  shouldFallBackToRedirect: vi.fn(),
  getFirebaseIdToken: vi.fn(),
  firebaseSignOut: vi.fn(),
}));

vi.mock("./api", () => ({
  getCurrentUser: mocks.getCurrentUser,
  loginWithGoogle: mocks.loginWithGoogle,
  logoutSession: mocks.logoutSession,
}));

vi.mock("./firebase", () => ({
  signInWithGooglePopup: mocks.signInWithGooglePopup,
  signInWithGoogleRedirect: mocks.signInWithGoogleRedirect,
  consumeGoogleRedirectResult: mocks.consumeGoogleRedirectResult,
  prefersRedirectSignIn: mocks.prefersRedirectSignIn,
  isEmbeddedBrowser: mocks.isEmbeddedBrowser,
  shouldFallBackToRedirect: mocks.shouldFallBackToRedirect,
  EMBEDDED_BROWSER_SIGN_IN_MESSAGE: "Open this site in Safari or Chrome.",
  getFirebaseIdToken: mocks.getFirebaseIdToken,
  firebaseSignOut: mocks.firebaseSignOut,
}));

const user: AuthUser = {
  uid: "user-123",
  email: "creator@example.com",
  displayName: "Creative User",
  photoURL: null,
  role: "user",
  disabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  lastLoginAt: "2026-01-02T00:00:00.000Z",
};

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <span data-testid="loading">{String(auth.loading)}</span>
      <span data-testid="user">{auth.user?.email ?? "signed-out"}</span>
      <span data-testid="admin">{String(auth.isAdmin)}</span>
      <button type="button" onClick={() => void auth.signInWithGoogle()}>
        Sign in
      </button>
      <button type="button" onClick={() => void auth.signOut()}>
        Sign out
      </button>
      <button type="button" onClick={auth.clearError}>
        Clear error
      </button>
      {auth.error && <div role="alert">{auth.error}</div>}
    </div>
  );
}

function renderProvider() {
  return render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentUser.mockResolvedValue(null);
  mocks.signInWithGooglePopup.mockResolvedValue({ uid: "firebase-user" });
  mocks.signInWithGoogleRedirect.mockResolvedValue(undefined);
  mocks.consumeGoogleRedirectResult.mockResolvedValue(null);
  mocks.prefersRedirectSignIn.mockReturnValue(false);
  mocks.isEmbeddedBrowser.mockReturnValue(false);
  mocks.shouldFallBackToRedirect.mockReturnValue(false);
  mocks.getFirebaseIdToken.mockResolvedValue("short-lived-id-token");
  mocks.loginWithGoogle.mockResolvedValue(user);
  mocks.logoutSession.mockResolvedValue(undefined);
  mocks.firebaseSignOut.mockResolvedValue(undefined);
});

afterEach(cleanup);

describe("AuthProvider", () => {
  it("loads the cookie session on mount", async () => {
    mocks.getCurrentUser.mockResolvedValue(user);

    renderProvider();

    await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));
    expect(screen.getByTestId("user").textContent).toBe(user.email);
    expect(mocks.getCurrentUser).toHaveBeenCalledTimes(1);
  });

  it("exchanges a Firebase ID token for the backend user without persisting it", async () => {
    const storageSpy = vi.spyOn(Storage.prototype, "setItem");
    renderProvider();
    await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(screen.getByTestId("user").textContent).toBe(user.email));
    expect(mocks.loginWithGoogle).toHaveBeenCalledWith("short-lived-id-token");
    expect(storageSpy).not.toHaveBeenCalled();
    storageSpy.mockRestore();
  });

  it("uses the redirect flow where a popup cannot survive", async () => {
    mocks.prefersRedirectSignIn.mockReturnValue(true);
    renderProvider();
    await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(mocks.signInWithGoogleRedirect).toHaveBeenCalledTimes(1));
    expect(mocks.signInWithGooglePopup).not.toHaveBeenCalled();
    expect(mocks.loginWithGoogle).not.toHaveBeenCalled();
  });

  it("retries a blocked popup with the redirect flow", async () => {
    mocks.signInWithGooglePopup.mockRejectedValue({ code: "auth/popup-blocked" });
    mocks.shouldFallBackToRedirect.mockReturnValue(true);
    renderProvider();
    await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(mocks.signInWithGoogleRedirect).toHaveBeenCalledTimes(1));
    expect(mocks.loginWithGoogle).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks people to leave an app's built-in browser", async () => {
    mocks.isEmbeddedBrowser.mockReturnValue(true);
    renderProvider();
    await waitFor(() => expect(screen.getByTestId("loading").textContent).toBe("false"));

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Open this site in Safari or Chrome.");
    expect(mocks.signInWithGooglePopup).not.toHaveBeenCalled();
    expect(mocks.signInWithGoogleRedirect).not.toHaveBeenCalled();
  });

  it("finishes a redirect sign-in before reading the cookie session", async () => {
    mocks.consumeGoogleRedirectResult.mockResolvedValue({ uid: "firebase-user" });
    renderProvider();

    await waitFor(() => expect(screen.getByTestId("user").textContent).toBe(user.email));
    expect(mocks.loginWithGoogle).toHaveBeenCalledWith("short-lived-id-token");
    expect(mocks.getCurrentUser).not.toHaveBeenCalled();
  });

  it("shows a redirect failure instead of silently falling back", async () => {
    mocks.consumeGoogleRedirectResult.mockRejectedValue(new Error("Domain not authorized."));
    renderProvider();

    expect(await screen.findByRole("alert")).toHaveTextContent("Domain not authorized.");
  });

  it("clears the backend and Firebase sessions on sign out", async () => {
    mocks.getCurrentUser.mockResolvedValue(user);
    renderProvider();
    await waitFor(() => expect(screen.getByTestId("user").textContent).toBe(user.email));

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(screen.getByTestId("user").textContent).toBe("signed-out"));
    expect(mocks.logoutSession).toHaveBeenCalledTimes(1);
    expect(mocks.firebaseSignOut).toHaveBeenCalledTimes(1);
  });

  it("exposes admin status from the backend role", async () => {
    mocks.getCurrentUser.mockResolvedValue({ ...user, role: "admin" });
    renderProvider();

    await waitFor(() => expect(screen.getByTestId("admin").textContent).toBe("true"));
  });

  it("shows session errors and allows them to be cleared", async () => {
    mocks.getCurrentUser.mockRejectedValue(new Error("Could not reach the sign-in service."));
    renderProvider();

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the sign-in service.");
    fireEvent.click(screen.getByRole("button", { name: "Clear error" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
