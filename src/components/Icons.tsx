import type { ReactNode } from "react";

type IconProps = { className?: string };

function Stroke({
  className,
  children,
}: IconProps & { children: ReactNode }) {
  return (
    <svg className={className ?? "icon"} viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  );
}

export function IconHome(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5.2v-6.2H10.2V21H5a1 1 0 0 1-1-1z" />
    </Stroke>
  );
}

export function IconProjects(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M3.5 7.5h6l1.6 2H20.5V19a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3.5 19z" />
      <path d="M3.5 7.5V6A1.5 1.5 0 0 1 5 4.5h4.2L11 6" />
    </Stroke>
  );
}

export function IconPlus(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M12 5v14M5 12h14" />
    </Stroke>
  );
}

export function IconReview(props: IconProps) {
  return (
    <Stroke {...props}>
      <circle cx="12" cy="12" r="8" />
      <path d="m8.5 12.2 2.3 2.3 4.7-5" />
    </Stroke>
  );
}

export function IconPlanner(props: IconProps) {
  return (
    <Stroke {...props}>
      <rect x="4" y="5.5" width="16" height="14" rx="2" />
      <path d="M8 3.5v4M16 3.5v4M4 10h16" />
    </Stroke>
  );
}

export function IconAnalytics(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M4 19h16" />
      <path d="M7 16V11M12 16V7M17 16v-5" />
    </Stroke>
  );
}

export function IconLibrary(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M6 5h9.5A2.5 2.5 0 0 1 18 7.5V19H8.5A2.5 2.5 0 0 1 6 16.5z" />
      <path d="M6 5.5A2.5 2.5 0 0 0 3.5 8V18" />
    </Stroke>
  );
}

export function IconBrand(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M12 3.5 14.2 9H20l-4.6 3.4L17.2 18 12 14.8 6.8 18l1.8-5.6L4 9h5.8z" />
    </Stroke>
  );
}

export function IconCapture(props: IconProps) {
  return (
    <Stroke {...props}>
      <circle cx="12" cy="12" r="7.5" />
      <circle cx="12" cy="12" r="2.5" />
    </Stroke>
  );
}

export function IconUser(props: IconProps) {
  return (
    <Stroke {...props}>
      <circle cx="12" cy="8.5" r="3" />
      <path d="M5.5 19.2c1.2-2.8 3.4-4.2 6.5-4.2s5.3 1.4 6.5 4.2" />
    </Stroke>
  );
}

export function IconSettings(props: IconProps) {
  return (
    <Stroke {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" />
    </Stroke>
  );
}

export function IconBell(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M6.5 16.5h11l-1.1-1.2V11a4.4 4.4 0 0 0-8.8 0v4.3z" />
      <path d="M10 16.5a2 2 0 0 0 4 0" />
      <path d="M12 4.5v1.2" />
    </Stroke>
  );
}

export function IconSun(props: IconProps) {
  return (
    <Stroke {...props}>
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M17 7l1.4-1.4M5.6 18.4l1.4-1.4" />
    </Stroke>
  );
}

export function IconMoon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M16.5 13.8A6.2 6.2 0 0 1 10.2 7.5 5.8 5.8 0 1 0 16.5 13.8z" />
    </Stroke>
  );
}

export function IconUpload(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M12 15.5V6.5" />
      <path d="m8.5 9.5 3.5-3.5 3.5 3.5" />
      <path d="M5.5 17.5h13" />
    </Stroke>
  );
}

export function IconVideo(props: IconProps) {
  return (
    <Stroke {...props}>
      <rect x="3.5" y="6.5" width="12" height="11" rx="2" />
      <path d="m15.5 10.5 5-2.5v8l-5-2.5z" />
    </Stroke>
  );
}

export function IconSparkles(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M12 3.5 13.2 8.2 18 9.5 13.2 10.8 12 15.5 10.8 10.8 6 9.5 10.8 8.2z" />
      <path d="M18.5 14.5 19.1 16.4 21 17 19.1 17.6 18.5 19.5 17.9 17.6 16 17 17.9 16.4z" />
    </Stroke>
  );
}

export function IconShield(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M12 3.5 19 6.5v5.2c0 4.2-2.8 7.2-7 8.8-4.2-1.6-7-4.6-7-8.8V6.5z" />
      <path d="m9.2 12 1.9 1.9 3.7-3.8" />
    </Stroke>
  );
}

export function IconChat(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M5 6.5h14a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H10l-4 3v-3H5A1.5 1.5 0 0 1 3.5 15V8A1.5 1.5 0 0 1 5 6.5z" />
    </Stroke>
  );
}

export function IconSidebarCollapse(props: IconProps) {
  return (
    <Stroke {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M9.5 4.5v15" />
      <path d="m14.5 9 2.5 3-2.5 3" />
    </Stroke>
  );
}

export function IconSidebarExpand(props: IconProps) {
  return (
    <Stroke {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M9.5 4.5v15" />
      <path d="m16.5 9-2.5 3 2.5 3" />
    </Stroke>
  );
}
