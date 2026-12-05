import { useState } from "react";

const STEPS = [
  {
    title: "Welcome to Tippy Studio",
    body: "Soft glass panels, warm atmosphere, and StreamersTip cyan/purple — built for a calmer edit on this machine.",
  },
  {
    title: "Create and Capture",
    body: "Start a project from Home, or open StreamReady when you are live. Ask Tippy floats as a companion, not a permanent rail.",
  },
  {
    title: "Edit Clip",
    body: "Open Edit Clip for dual previews, a multitrack timeline, and the same Director, playback, and export contracts you already use.",
  },
] as const;

interface OnboardingOverlayProps {
  onDone: () => void;
}

export function OnboardingOverlay({ onDone }: OnboardingOverlayProps) {
  const [step, setStep] = useState(0);
  const current = STEPS[step];
  const isLast = step === STEPS.length - 1;

  return (
    <div className="onboarding-scrim" data-testid="onboarding-overlay" role="dialog" aria-modal="true">
      <div className="onboarding-card panel">
        <p className="eyebrow">First run</p>
        <h2>{current.title}</h2>
        <p className="lede">{current.body}</p>
        <div className="onboarding-dots" aria-hidden="true">
          {STEPS.map((item, index) => (
            <span key={item.title} className={index === step ? "on" : ""} />
          ))}
        </div>
        <div className="onboarding-actions">
          <button type="button" className="ghost" onClick={onDone}>
            Skip
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => {
              if (isLast) {
                onDone();
                return;
              }
              setStep((value) => value + 1);
            }}
          >
            {isLast ? "Enter Studio" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
