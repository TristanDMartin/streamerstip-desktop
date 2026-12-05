import { mkdirSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";

const PORT = Number(process.env.TIPPY_CDP_PORT || 9224);
const OUT = process.env.TIPPY_SHOT_DIR;
const REF = process.env.TIPPY_REF_PNG;

if (!OUT) {
  console.error("TIPPY_SHOT_DIR is required");
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });

const SIZES = [
  { name: "2560x1440", width: 2560, height: 1440, scale: 1 },
  { name: "1920x1080", width: 1920, height: 1080, scale: 1 },
  { name: "1536x960", width: 1536, height: 960, scale: 1 },
  { name: "1366x768", width: 1366, height: 768, scale: 1 },
  { name: "1280x720", width: 1280, height: 720, scale: 1 },
  { name: "1920x1080-125", width: 1536, height: 864, scale: 1.25 },
  { name: "1920x1080-150", width: 1280, height: 720, scale: 1.5 },
];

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

const wsUrl = await connect();
const session = openSession(wsUrl);
await session.send("Page.enable");
await session.send("Runtime.enable");
await session.send("Emulation.setFocusEmulationEnabled", { enabled: true });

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

async function setTheme(theme) {
  await evalInPage(`(() => {
    localStorage.setItem("tippy-onboarding-done", "1");
    localStorage.setItem("tippy-theme", ${JSON.stringify(theme)});
    document.documentElement.dataset.theme = ${JSON.stringify(theme)};
    const overlay = document.querySelector('[data-testid="onboarding-overlay"]');
    if (overlay) {
      const buttons = [...overlay.querySelectorAll("button")];
      const skip = buttons.find((b) => /skip|enter/i.test(b.textContent || "")) || buttons[0];
      skip?.click();
    }
    return document.documentElement.dataset.theme;
  })()`);
}

async function goEditClip() {
  await evalInPage(`(() => {
    const btn = document.querySelector('[data-testid="nav-studio"]');
    if (!btn) throw new Error("missing nav-studio");
    btn.click();
    return true;
  })()`);
  await sleep(600);
}

async function setViewport(size) {
  await session.send("Emulation.setDeviceMetricsOverride", {
    width: size.width,
    height: size.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await evalInPage(`(() => {
    document.documentElement.style.width = "${size.width}px";
    document.documentElement.style.height = "${size.height}px";
    document.body.style.width = "${size.width}px";
    document.body.style.height = "${size.height}px";
    return { w: window.innerWidth, h: window.innerHeight };
  })()`);
  await sleep(350);
}

async function shot(name) {
  const result = await session.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false,
  });
  const file = join(OUT, `${name}.png`);
  writeFileSync(file, Buffer.from(result.data, "base64"));
  console.log(file);
  return file;
}

const first = SIZES.find((s) => s.name === "1920x1080") || SIZES[1];

for (const theme of ["light", "dark"]) {
  await setTheme(theme);
  await goEditClip();
  await setViewport(first);
  await shot(`edit-clip-${first.name}-${theme}`);
}

if (REF && existsSync(REF)) {
  copyFileSync(REF, join(OUT, "approved-reference.png"));
  console.log("copied reference");
}

for (const theme of ["light", "dark"]) {
  await setTheme(theme);
  await goEditClip();
  for (const size of SIZES) {
    if (size.name === first.name) continue;
    await setViewport(size);
    await shot(`edit-clip-${size.name}-${theme}`);
  }
}

session.close();
console.log("done");
