import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";

const PORT = Number(process.env.TIPPY_CDP_PORT || 9223);
const OUT = process.env.TIPPY_SHOT_DIR;
const THEME = process.env.TIPPY_THEME === "light" ? "light" : "dark";

if (!OUT) {
  console.error("TIPPY_SHOT_DIR is required");
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });

async function connect() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
      const page = list.find((item) => item.type === "page" && item.webSocketDebuggerUrl) || list[0];
      if (page?.webSocketDebuggerUrl) {
        return page.webSocketDebuggerUrl;
      }
    } catch {
      // waiting for WebView2
    }
    await sleep(500);
  }
  throw new Error(`CDP not ready on ${PORT}`);
}

function openSession(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 0;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });
  ws.on("message", (raw) => {
    const msg = JSON.parse(String(raw));
    if (!msg.id || !pending.has(msg.id)) return;
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  });
  async function send(method, params = {}) {
    await ready;
    const id = ++nextId;
    return await new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  return {
    send,
    close: () => ws.close(),
  };
}

const wsUrl = await connect();
const session = openSession(wsUrl);
await session.send("Page.enable");
await session.send("Runtime.enable");

async function evalInPage(expression) {
  const result = await session.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(JSON.stringify(result.exceptionDetails));
  }
  return result.result?.value;
}

async function shot(name) {
  await sleep(500);
  const result = await session.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: true,
  });
  const file = join(OUT, `${name}-${THEME}.png`);
  writeFileSync(file, Buffer.from(result.data, "base64"));
  console.log(file);
}

await evalInPage(`(() => {
  localStorage.setItem("tippy-onboarding-done", "1");
  localStorage.setItem("tippy-theme", ${JSON.stringify(THEME)});
  document.documentElement.dataset.theme = ${JSON.stringify(THEME)};
  const overlay = document.querySelector('[data-testid="onboarding-overlay"]');
  if (overlay) {
    const buttons = [...overlay.querySelectorAll("button")];
    const skip = buttons.find((b) => /skip|enter/i.test(b.textContent || "")) || buttons[0];
    skip?.click();
  }
  return document.title;
})()`);
await sleep(400);
await shot("header-sidebar");

const pages = [
  ["home", "nav-home"],
  ["projects", "nav-projects"],
  ["streamready", "nav-integrations"],
  ["library", "nav-library"],
  ["ai-highlights", "nav-ai-tools"],
  ["edit-clip", "nav-studio"],
  ["planner", null],
  ["approvals", null],
  ["ask-tippy", "nav-tippy-ai"],
  ["settings", "nav-settings"],
];

for (const [name, testId] of pages) {
  if (name === "planner" || name === "approvals") {
    await evalInPage(`(() => {
      window.dispatchEvent(new CustomEvent("tippy-navigate", { detail: ${JSON.stringify(name === "planner" ? "planner" : "review")} }));
      return true;
    })()`);
  } else if (testId) {
    await evalInPage(`(() => {
      const btn = document.querySelector('[data-testid="${testId}"]');
      if (!btn) throw new Error("missing ${testId}");
      btn.click();
      return true;
    })()`);
  }
  await sleep(350);
  if (name === "ask-tippy") {
    await evalInPage(`(() => {
      const card = document.querySelector(".home-ask, [aria-label*='Ask Tippy'], .ask-tippy, .home-widget");
      card?.scrollIntoView({ block: "center" });
      return true;
    })()`);
  }
  await shot(name);
}

await evalInPage(`(() => {
  localStorage.removeItem("tippy-onboarding-done");
  location.reload();
  return true;
})()`);
await sleep(1500);
await shot("onboarding");
session.close();
console.log("done", THEME);
