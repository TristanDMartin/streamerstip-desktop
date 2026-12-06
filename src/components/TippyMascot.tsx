import tippyIdle from "../assets/tippy-idle.webp";
import tippyThinking from "../assets/tippy-thinking.webp";
import tippyDone from "../assets/tippy-done.webp";
import tippyError from "../assets/tippy-error.webp";

interface TippyMascotProps {
  mood?: "idle" | "thinking" | "done" | "error";
  size?: "sm" | "md" | "lg" | "hero";
}

const MOOD_SRC = {
  idle: tippyIdle,
  thinking: tippyThinking,
  done: tippyDone,
  error: tippyError,
} as const;

export function TippyMascot({ mood = "idle", size = "md" }: TippyMascotProps) {
  return (
    <span
      className={`tippy-mascot tippy-mascot-${size} tippy-mascot-${mood}`}
      aria-hidden="true"
      data-testid="tippy-mascot"
    >
      <img src={MOOD_SRC[mood]} alt="" draggable={false} />
    </span>
  );
}
