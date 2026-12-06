/** Persisted OBS connection flag for Home (set only by StreamReady CaptureView). */
export const OBS_CONNECTED_KEY = "tippy.obsConnected";

export function persistObsConnected(connected: boolean): void {
  try {
    localStorage.setItem(OBS_CONNECTED_KEY, connected ? "1" : "0");
  } catch {
    // ignore quota / private mode
  }
}

export function readObsConnected(): boolean {
  try {
    return localStorage.getItem(OBS_CONNECTED_KEY) === "1";
  } catch {
    return false;
  }
}
