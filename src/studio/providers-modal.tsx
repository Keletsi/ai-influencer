"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { loadCredentials, saveCredentials, type Credentials } from "@/generation/credentials";
import { useAuth } from "@/auth/AuthProvider";

import { CloseIcon } from "./icons";

/* Health as the app sees it: whether OpenRouter is usable right now. */
export type ProviderHealth = {
  openrouter: { configured: boolean; source: string };
  publicUrl: string | null;
  canHostVideo: boolean;
};

export function toHealth(data: Record<string, unknown>): ProviderHealth {
  const or = (data.openrouter ?? {}) as { configured?: boolean; source?: string };
  return {
    openrouter: { configured: Boolean(or.configured), source: or.source ?? "none" },
    publicUrl: typeof data.publicUrl === "string" ? data.publicUrl : null,
    canHostVideo: data.canHostVideo === true,
  };
}

export function ProvidersModal({
  health,
  onClose,
  onSaved,
  onCleared,
}: {
  health: ProviderHealth | null;
  onClose: () => void;
  onSaved: () => void;
  onCleared: () => void;
}) {
  const { isAdmin } = useAuth();
  const [creds, setCreds] = useState<Credentials>(() => loadCredentials());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const ref = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);
  const after = useRef(onClose);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const leave = useCallback(
    (action: () => void) => {
      if (closing) return;
      after.current = action;
      setClosing(true);
    },
    [closing],
  );

  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => after.current(), 420);
    return () => clearTimeout(timer);
  }, [closing]);

  useEffect(() => {
    if (!testResult) return;
    const timer = setTimeout(() => setTestResult(null), 10_000);
    return () => clearTimeout(timer);
  }, [testResult]);

  async function saveKey() {
    setBusy(true);
    setError("");
    try {
      saveCredentials({ openrouterKey: creds.openrouterKey });
      setCreds(loadCredentials());
      leave(onSaved);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function clearKey() {
    setBusy(true);
    try {
      saveCredentials({ openrouterKey: "" });
      leave(onCleared);
    } finally {
      setBusy(false);
    }
  }

  async function testProvider() {
    setBusy(true);
    setError("");
    setTestResult(null);
    try {
      const headers: Record<string, string> = {};
      if (creds.openrouterKey) headers["x-openrouter-key"] = creds.openrouterKey;
      const response = await fetch("/api/providers/health", { headers });
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const configured = Boolean((data.openrouter as { configured?: boolean })?.configured);
      setTestResult(
        configured
          ? { ok: true, message: "Connected: OpenRouter" }
          : { ok: false, message: "OpenRouter is not set up yet. Save a key first." },
      );
    } catch (caught) {
      setTestResult({
        ok: false,
        message: caught instanceof Error ? caught.message : "Connection failed",
      });
    } finally {
      setBusy(false);
    }
  }

  const configured = health?.openrouter.configured ?? (isAdmin ? Boolean(creds.openrouterKey) : false);
  const source =
    health?.openrouter.source ?? (isAdmin ? (creds.openrouterKey ? "byok" : "none") : "server");

  return (
    <dialog
      ref={ref}
      aria-label="Providers"
      data-closing={closing || undefined}
      onCancel={(event) => {
        event.preventDefault();
        leave(onClose);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) leave(onClose);
      }}
    >
      <div
        className="ohf-dialog-panel ohf-keys-panel"
        onAnimationEnd={(event) => {
          if (closing && event.target === event.currentTarget) after.current();
        }}
      >
        <div className="ohf-keys-head">
          <div>
            <div className="ohf-keys-title">Providers</div>
            <p className="ohf-keys-copy">
              {isAdmin
                ? "The key stays in this browser and is sent only to OpenRouter. A server-side key in .env is used when the field is empty — a pasted key always wins."
                : "The provider key is managed by the admin during testing. You do not need your own key; generation costs are deducted from your ZAR balance."}
            </p>
          </div>
          <button
            type="button"
            className="ohf-icon-btn"
            aria-label="Close"
            onClick={() => leave(onClose)}
          >
            <CloseIcon size={13} />
          </button>
        </div>

        <div className="ohf-prov-cards">
          <div className="ohf-prov-card ohf-prov-card--ready" data-provider="openrouter">
            <div className="ohf-prov-card-head">
              <span className="ohf-prov-card-lamp" data-state={configured ? "ready" : "off"} aria-hidden />
              <div>
                <div className="ohf-prov-card-name">OpenRouter</div>
                <p className="ohf-prov-card-note">
                  The only provider — images, video, motion and editing, billed in USD.
                </p>
              </div>
            </div>
            <div className="ohf-prov-card-line">
              <span className="ohf-prov-card-status">
                {source === "byok"
                  ? "Key from this browser"
                  : source === "server"
                    ? "Key from the server .env"
                    : "Not configured"}
              </span>
            </div>
          </div>
        </div>

        <div className="ohf-keys-form">
          {isAdmin ? (
            <>
              <label className="ohf-field">
                <div className="ohf-field-label">API key</div>
                <input
                  className="ohf-input ohf-input--mono"
                  type="password"
                  value={creds.openrouterKey}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="sk-or-v1-…"
                  onChange={(event) => {
                    setError("");
                    setCreds((prev) => ({ ...prev, openrouterKey: event.target.value }));
                  }}
                />
                <p className="ohf-prov-help">
                  Paste from openrouter.ai/keys. Leave it empty to use the server key in .env.
                </p>
              </label>
              <div className="ohf-keys-actions">
                {health?.openrouter.configured && (
                  <button
                    type="button"
                    className="ohf-btn-quiet"
                    disabled={busy}
                    onClick={() => void clearKey()}
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  className="ohf-keys-save"
                  disabled={busy || !creds.openrouterKey}
                  onClick={() => void saveKey()}
                >
                  Save
                </button>
              </div>
            </>
          ) : (
            <div className="ohf-prov-test ohf-prov-test--ok" role="status">
              Admin-managed key is active. Your ZAR balance is charged for each generation.
            </div>
          )}

          {error && (
            <div className="ohf-alert" role="alert">
              <span className="ohf-alert-text">{error}</span>
            </div>
          )}
          {testResult && (
            <div
              className={`ohf-prov-test ${testResult.ok ? "ohf-prov-test--ok" : "ohf-prov-test--bad"}`}
              role="status"
            >
              {testResult.message}
            </div>
          )}
          <div className="ohf-keys-actions">
            <button
              type="button"
              className="ohf-btn-accent"
              disabled={busy || !creds.openrouterKey}
              onClick={() => void testProvider()}
            >
              Test connection
            </button>
          </div>
        </div>

        {!health?.canHostVideo && (
          <p className="ohf-prov-warn">
            No public URL is set here. Generated clips and absolute https URLs work without it;
            uploaded clips need PUBLIC_URL.
          </p>
        )}
      </div>
    </dialog>
  );
}
