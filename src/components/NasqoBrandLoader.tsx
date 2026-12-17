import { useEffect, useState } from "react";
import { APP_ICON_URL } from "../utils/appBrand";
import { getActiveBrandLoaderLabel, subscribeBrandLoader } from "../utils/brandLoaderBus";

const LOADER_SHOW_DELAY_MS = 150;

export interface NasqoBrandLoaderProps {
  /** Render as a full-screen floating overlay (for heavy async operations) */
  overlay?: boolean;
  /** Controls visibility when overlay=true */
  open?: boolean;
  /** Optional Arabic status label shown beneath the animated NASQO emblem */
  label?: string;
  /** Size preset for the emblem */
  size?: "sm" | "md" | "lg";
  /** Optional custom logo override if the user configured one */
  logoUrl?: string;
  testId?: string;
}

function NasqoEmblem({
  size = "md",
  logoUrl,
}: {
  size: "sm" | "md" | "lg";
  logoUrl?: string;
}) {
  return (
    <div className={`nasqo-loader-emblem size-${size}`} aria-hidden="true">
      <span className="nasqo-loader-glow" />
      <svg className="nasqo-loader-ring" viewBox="0 0 100 100">
        <circle className="nasqo-loader-ring-track" cx="50" cy="50" r="44" />
        <circle className="nasqo-loader-ring-arc primary" cx="50" cy="50" r="44" />
        <circle className="nasqo-loader-ring-arc secondary" cx="50" cy="50" r="44" />
      </svg>
      <span className="nasqo-loader-icon-wrap">
        <img
          src={logoUrl || APP_ICON_URL}
          alt=""
          className="nasqo-loader-icon"
          draggable={false}
        />
      </span>
    </div>
  );
}

export function NasqoBrandLoader({
  overlay = false,
  open = true,
  label = "جارٍ التحميل...",
  size = "md",
  logoUrl,
  testId,
}: NasqoBrandLoaderProps) {
  if (overlay) {
    if (!open) return null;
    return (
      <div
        className="nasqo-loader-overlay"
        role="status"
        aria-live="polite"
        aria-busy="true"
        data-testid={testId ?? "nasqo-global-loader"}
      >
        <div className="nasqo-loader-stage">
          <NasqoEmblem size={size === "sm" ? "md" : "lg"} logoUrl={logoUrl} />
          {label ? <span className="nasqo-loader-label">{label}</span> : null}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`nasqo-loader-inline size-${size}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
      data-testid={testId ?? "nasqo-inline-loader"}
    >
      <NasqoEmblem size={size} logoUrl={logoUrl} />
      {label ? <span className="nasqo-loader-inline-label">{label}</span> : null}
    </div>
  );
}

export function GlobalNasqoBrandLoader({ logoUrl }: { logoUrl?: string }) {
  const [activeLabel, setActiveLabel] = useState<string | null>(() =>
    getActiveBrandLoaderLabel(),
  );
  const [visible, setVisible] = useState(false);

  useEffect(() => subscribeBrandLoader(setActiveLabel), []);

  useEffect(() => {
    if (!activeLabel) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), LOADER_SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [activeLabel]);

  return (
    <NasqoBrandLoader
      overlay
      open={Boolean(activeLabel) && visible}
      label={activeLabel ?? "جارٍ التحميل..."}
      logoUrl={logoUrl}
    />
  );
}

