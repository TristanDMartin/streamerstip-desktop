interface TippyMascotProps {
  mood?: "idle" | "thinking" | "done" | "error";
  size?: "sm" | "md" | "lg";
}

export function TippyMascot({ mood = "idle", size = "md" }: TippyMascotProps) {
  return (
    <span
      className={`tippy-mascot tippy-mascot-${size} tippy-mascot-${mood}`}
      aria-hidden="true"
      data-testid="tippy-mascot"
    >
      <svg viewBox="0 0 64 64" role="presentation">
        <defs>
          <linearGradient id="tippy-body" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#f7f4ff" />
            <stop offset="100%" stopColor="#d9e8ff" />
          </linearGradient>
        </defs>
        <circle cx="32" cy="34" r="22" fill="url(#tippy-body)" />
        <circle cx="24" cy="32" r="3.2" fill="#2b2440" />
        <circle cx="40" cy="32" r="3.2" fill="#2b2440" />
        <path d="M24 42c3.2 3 12.8 3 16 0" fill="none" stroke="#7b4dff" strokeWidth="2.4" strokeLinecap="round" />
        <circle className="tippy-mascot-glow" cx="32" cy="34" r="26" fill="none" stroke="rgba(123,77,255,0.35)" strokeWidth="2" />
      </svg>
    </span>
  );
}
