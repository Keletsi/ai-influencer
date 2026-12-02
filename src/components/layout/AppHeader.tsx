import { Clapperboard, KeyRound } from "lucide-react";
import { Link } from "react-router-dom";

import { AccountMenu } from "@/auth/AccountMenu";
import "./app-header.css";

export type AppService = "studio" | "motion" | "sound" | "docs";

export interface AppHeaderProps {
  /** Which service the visitor is in; drives the active nav item. */
  active: AppService;
  /** Human label for the provider the app is running on, e.g. "OpenRouter". */
  provider?: string;
  /** A usable provider is configured. */
  providerReady?: boolean;
  /** Configured, but something is missing (e.g. PUBLIC_URL for drive clips). */
  providerWarn?: boolean;
  /** A generation is in flight; the lamp pulses. */
  busy?: boolean;
  /** Opens the current page's provider dialog. Omit on documentation pages. */
  onOpenProviders?: () => void;
}

/**
 * The one application header, shared by the studio and the motion-transfer
 * page. Styles live in `app-header.css` with explicit blue/white values so the
 * bar looks identical above the studio's canvas and the motion page's layout.
 */
export function AppHeader({
  active,
  provider,
  providerReady = false,
  providerWarn = false,
  busy = false,
  onOpenProviders,
}: AppHeaderProps) {
  const link = (id: "studio" | "motion" | "sound") => (
    <Link
      to={id === "studio" ? "/" : id === "sound" ? "/sound" : "/motion"}
      className="apphdr-link"
      aria-current={active === id ? "page" : undefined}
    >
      {id === "studio" ? "Studio" : id === "sound" ? "Sound Studio" : "Motion transfer"}
    </Link>
  );

  return (
    <header className="apphdr">
      <div className="apphdr-inner">
        <Link to="/" className="apphdr-brand" aria-label="OpenHiggsfield — Studio">
          <span className="apphdr-mark" aria-hidden>
            <Clapperboard size={17} strokeWidth={2.2} />
          </span>
          <span className="apphdr-word">OpenHiggsfield</span>
        </Link>

        <nav className="apphdr-nav" aria-label="Services">
          {link("studio")}
          {link("motion")}
          {link("sound")}
          <Link
            to="/how-it-works"
            className="apphdr-link"
            aria-current={active === "docs" ? "page" : undefined}
          >
            How it works
          </Link>
        </nav>

        <div className="apphdr-right">
          {provider && onOpenProviders ? (
            <>
              <span
                className="apphdr-status"
                data-ready={providerReady}
                data-warn={providerWarn}
                data-busy={busy}
                title={
                  providerReady
                    ? `${provider} is ready to generate`
                    : "No provider key yet — open Providers to add one"
                }
              >
                <span className="apphdr-lamp" aria-hidden />
                <span className="apphdr-status-text">{provider}</span>
              </span>

              <button
                type="button"
                className="apphdr-keys"
                onClick={onOpenProviders}
                aria-label="Providers"
                title="Providers — keys and connection"
              >
                <KeyRound size={14} strokeWidth={2.1} />
                <span className="apphdr-keys-text">Providers</span>
              </button>
            </>
          ) : null}

          <AccountMenu className="apphdr-account" />
        </div>
      </div>
    </header>
  );
}
