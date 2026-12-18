import { ArrowLeftIcon, ArrowRightIcon } from "@radix-ui/react-icons";

export function TransferArrowsIcon() {
  return (
    <span className="transfer-arrows-icon" aria-hidden="true">
      <ArrowRightIcon />
      <ArrowLeftIcon />
    </span>
  );
}

export function CartIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="18" cy="20" r="1.5" />
      <path d="M2 3h3l2.4 11.2a1.5 1.5 0 0 0 1.5 1.2h8.8a1.5 1.5 0 0 0 1.45-1.15L21 7H6" />
    </svg>
  );
}

export function PeopleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="3.5" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a3.5 3.5 0 0 1 0 6.74" />
    </svg>
  );
}

export function ShopIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9l1.5-5h15L21 9" />
      <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
      <path d="M5 10v10h14V10" />
      <path d="M9.5 20v-5h5v5" />
    </svg>
  );
}

export function QrScanIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.2" />
      <rect x="14" y="3" width="7" height="7" rx="1.2" />
      <rect x="3" y="14" width="7" height="7" rx="1.2" />
      <path d="M14 14h3v3h-3zM19 14h2v2M14 20h3M19 19v2h2" />
    </svg>
  );
}

export function GaugeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 14l4-4" />
      <path d="M4.6 18a9 9 0 1 1 14.8 0" />
    </svg>
  );
}

export function TagPriceIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <circle cx="7.5" cy="7.5" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function FactoryIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 21V10l6 4V10l6 4V4h4v17H3z" />
      <path d="M7 18h2M12 18h2" />
    </svg>
  );
}

export function HomeHeroBuildingArt() {
  return (
    <svg className="home-summary-art" viewBox="0 0 240 130" preserveAspectRatio="xMinYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="nasqoTowerSky" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#8ed0ff" stopOpacity="0.92" />
          <stop offset="45%" stopColor="#3b82f6" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="nasqoGlassLeft" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#0e4a86" />
          <stop offset="100%" stopColor="#1e78c8" />
        </linearGradient>
        <linearGradient id="nasqoGlassRight" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#0b5ca8" stopOpacity="0.72" />
        </linearGradient>
      </defs>
      <rect width="240" height="130" fill="url(#nasqoTowerSky)" />
      <polygon points="10,130 10,36 74,8 74,130" fill="url(#nasqoGlassLeft)" />
      <polygon points="74,8 134,42 134,130 74,130" fill="url(#nasqoGlassRight)" />
      <g stroke="#bae6fd" strokeOpacity="0.45" strokeWidth="1.2">
        <line x1="26" y1="29" x2="26" y2="130" />
        <line x1="42" y1="22" x2="42" y2="130" />
        <line x1="58" y1="15" x2="58" y2="130" />
        <line x1="90" y1="17" x2="90" y2="130" />
        <line x1="106" y1="26" x2="106" y2="130" />
        <line x1="120" y1="34" x2="120" y2="130" />
        <line x1="10" y1="54" x2="74" y2="27" />
        <line x1="10" y1="74" x2="74" y2="48" />
        <line x1="10" y1="94" x2="74" y2="69" />
        <line x1="10" y1="114" x2="74" y2="90" />
        <line x1="74" y1="27" x2="134" y2="57" />
        <line x1="74" y1="48" x2="134" y2="75" />
        <line x1="74" y1="69" x2="134" y2="93" />
        <line x1="74" y1="90" x2="134" y2="112" />
      </g>
    </svg>
  );
}
