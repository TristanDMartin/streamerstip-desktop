import tippyHead from "../assets/tippy-robot-official-head.png";
import tippyBody from "../assets/tippy-robot-official-body.png";

interface TippyMascotProps {
  mood?: "idle" | "thinking" | "done" | "error";
  size?: "sm" | "md" | "lg" | "hero";
  variant?: "head" | "body";
}

export function TippyMascot({
  mood = "idle",
  size = "md",
  variant = "head",
}: TippyMascotProps) {
  const src = variant === "body" || mood === "done" ? tippyBody : tippyHead;
  return (
    <span
      className={`tippy-mascot tippy-mascot-${size} tippy-mascot-${mood}`}
      aria-hidden="true"
      data-testid="tippy-mascot"
    >
      <img src={src} alt="" draggable={false} />
    </span>
  );
}
