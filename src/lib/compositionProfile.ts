import type { AssemblyLayout, ProbeInfo } from "../types";

export interface CompositionProfile {
  geometry: string;
  settings: AssemblyLayout;
  cameraBorder?: number[];
}

export function sourceGeometry(probe: ProbeInfo | null | undefined): string | null {
  if (!probe || probe.width < 1 || probe.height < 1) return null;
  return `${probe.width}x${probe.height}`;
}

export function readCompositionProfiles(value: string | null): CompositionProfile[] {
  try {
    const parsed: unknown = JSON.parse(value ?? "null");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((profile): profile is CompositionProfile =>
      profile && typeof profile.geometry === "string" && /^[1-9]\d*x[1-9]\d*$/.test(profile.geometry) &&
      profile.settings && typeof profile.settings.layout === "string");
  } catch {
    return [];
  }
}

export function saveCompositionProfile(
  profiles: CompositionProfile[], geometry: string, settings: AssemblyLayout, cameraBorder?: number[],
): CompositionProfile[] {
  return [{ geometry, settings, cameraBorder }, ...profiles.filter((profile) => profile.geometry !== geometry)];
}

export function matchingCompositionProfile(
  profiles: CompositionProfile[], geometry: string | null,
): CompositionProfile | undefined {
  return geometry ? profiles.find((profile) => profile.geometry === geometry) : undefined;
}
