import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";

const PORT = Number(process.env.TIPPY_CDP_PORT || 9224);
const OUT = process.env.TIPPY_SHOT_DIR;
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
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      // waiting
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
  return { send, close: () => ws.close() };
}

const session = openSession(await connect());
await session.send("Page.enable");
await session.send("Runtime.enable");

async function evalInPage(expression) {
  const result = await session.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result?.value;
}

async function shot(name) {
  await sleep(400);
  const result = await session.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
  });
  const file = join(OUT, `${name}.png`);
  writeFileSync(file, Buffer.from(result.data, "base64"));
  console.log(file);
}

for (const theme of ["light", "dark"]) {
  await evalInPage(`(() => {
    localStorage.setItem("tippy-onboarding-done", "1");
    localStorage.setItem("tippy-nav-collapsed", "0");
    localStorage.setItem("tippy-theme", ${JSON.stringify(theme)});
    document.documentElement.dataset.theme = ${JSON.stringify(theme)};
    const overlay = document.querySelector('[data-testid="onboarding-overlay"]');
    if (overlay) {
      const buttons = [...overlay.querySelectorAll("button")];
      const skip = buttons.find((b) => /skip|enter/i.test(b.textContent || "")) || buttons[0];
      skip?.click();
    }
    return true;
  })()`);
  await sleep(300);
  await evalInPage(`(() => {
    document.querySelector('[data-testid="nav-home"]')?.click();
    return true;
  })()`);
  await sleep(350);
  await shot(`sidebar-home-${theme}`);
  await evalInPage(`(() => {
    document.querySelector('[data-testid="nav-collapse"]')?.click();
    return true;
  })()`);
  await sleep(300);
  await shot(`sidebar-collapsed-${theme}`);
  await evalInPage(`(() => {
    document.querySelector('[data-testid="nav-collapse"]')?.click();
    return true;
  })()`);
}

session.close();
console.log("done");
