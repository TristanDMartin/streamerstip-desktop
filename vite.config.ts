import { execSync } from "node:child_process";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

function gitShortCommit(): string {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

const tippyAppVersion = "0.1.0";
const tippyBuildCommit = gitShortCommit();
const tippyBuildTime = new Date().toISOString();

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  define: {
    __TIPPY_APP_VERSION__: JSON.stringify(tippyAppVersion),
    __TIPPY_BUILD_COMMIT__: JSON.stringify(tippyBuildCommit),
    __TIPPY_BUILD_TIME__: JSON.stringify(tippyBuildTime),
  },
  server: {
    port: 1420,
    strictPort: true,
    host: false,
  },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target: "es2022",
    minify: false,
    sourcemap: false,
  },
  test: {
    environment: "jsdom",
    include: [
      "src/**/*.{test,spec}.{ts,tsx}",
      "scripts/**/*.test.ts",
    ],
    exclude: ["node_modules/**", "src-tauri/**", "dist/**"],
  },
});
