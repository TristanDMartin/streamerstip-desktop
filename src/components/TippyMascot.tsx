interface TippyMascotProps {
  mood?: "idle" | "thinking" | "done" | "error";
  size?: "sm" | "md" | "lg" | "hero";
  variant?: "head" | "body";
}

/** Temporary placeholder until a clean transparent Tippy robot asset is provided. */
export function TippyMascot({
  mood = "idle",
  size = "md",
}: TippyMascotProps) {
  return (
    <span
      className={`tippy-mascot tippy-mascot-${size} tippy-mascot-${mood} tippy-mascot-placeholder`}
      aria-hidden="true"
      data-testid="tippy-mascot"
      title="Tippy mascot placeholder"
    >
      <svg viewBox="0 0 64 64" width="100%" height="100%" role="presentation">
        <defs>
          <linearGradient id="tippyEar" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#9248d2" />
            <stop offset="100%" stopColor="#4897d2" />
          </linearGradient>
        </defs>
        <circle cx="32" cy="34" r="18" fill="#f7f4ff" stroke="#cbb6f2" strokeWidth="2" />
        <rect x="22" y="28" width="20" height="12" rx="4" fill="#2a2140" />
        <path d="M26 34c2-3 4-3 6 0" stroke="#d6b4ff" strokeWidth="2" fill="none" strokeLinecap="round" />
        <path d="M34 34c2-3 4-3 6 0" stroke="#d6b4ff" strokeWidth="2" fill="none" strokeLinecap="round" />
        <circle cx="14" cy="34" r="6" fill="url(#tippyEar)" />
        <circle cx="50" cy="34" r="6" fill="url(#tippyEar)" />
        <circle cx="14" cy="34" r="2.5" fill="#7fd0ff" />
        <circle cx="50" cy="34" r="2.5" fill="#7fd0ff" />
      </svg>
    </span>
  );
}
