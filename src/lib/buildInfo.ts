declare const __TIPPY_APP_VERSION__: string;
declare const __TIPPY_BUILD_COMMIT__: string;
declare const __TIPPY_BUILD_TIME__: string;

export const BUILD_INFO = {
  version: typeof __TIPPY_APP_VERSION__ === "string" ? __TIPPY_APP_VERSION__ : "0.1.0",
  commit: typeof __TIPPY_BUILD_COMMIT__ === "string" ? __TIPPY_BUILD_COMMIT__ : "unknown",
  builtAt: typeof __TIPPY_BUILD_TIME__ === "string" ? __TIPPY_BUILD_TIME__ : "unknown",
} as const;
