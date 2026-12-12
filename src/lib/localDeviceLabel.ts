/** Device copy for local-first storage (no cloud sync). */
export function savedOnDeviceLabel(platform: string | undefined): string {
  if (platform === "macos") {
    return "Saved on this Mac";
  }
  if (platform === "linux") {
    return "Saved on this device";
  }
  return "Saved on this PC";
}

export function signedInDeviceLabel(platform: string | undefined): string {
  if (platform === "macos") {
    return "Signed in on this Mac";
  }
  if (platform === "linux") {
    return "Signed in on this device";
  }
  return "Signed in on this PC";
}

export function normalizeLegacyDeviceLabel(
  label: string,
  platform: string | undefined,
): string {
  const trimmed = label.trim();
  if (!trimmed || /identity contract|waiting for the shared/i.test(trimmed)) {
    return signedInDeviceLabel(platform);
  }
  if (platform === "macos" && trimmed === "Signed in on this PC") {
    return "Signed in on this Mac";
  }
  if (platform === "macos" && trimmed === "Saved on this PC") {
    return "Saved on this Mac";
  }
  return trimmed;
}