#!/usr/bin/env node
/**
 * Stop / relaunch only the Tippy *development* executable (tippy-desktop.exe).
 * Never targets tippy-studio-founder.exe. Automation requires:
 *   TIPPY_ALLOW_AUTOMATION_RESTART=1
 *   TIPPY_DATA_DIR under an isolated test path (not Tippy Studio Founder)
 */
import { execSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DEV_IMAGE = 'tippy-desktop.exe'
const FOUNDER_IMAGE = 'tippy-studio-founder.exe'
const DEFAULT_EXE = 'E:\\streamerstip-desktop-codex\\src-tauri\\target\\debug\\tippy-desktop.exe'
const LOCK = join(process.env.LOCALAPPDATA || '', 'Tippy Studio Founder', 'founder.lock.json')

function listNamed(name) {
  try {
    const raw = execSync(
      `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name = '${name}'\\" | Select-Object ProcessId,Name,ExecutablePath | ConvertTo-Json -Compress"`,
      { encoding: 'utf8' },
    ).trim()
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return []
  }
}

export function assertAutomationAllowed(env = process.env) {
  if (env.TIPPY_ALLOW_AUTOMATION_RESTART !== '1') {
    throw new Error(
      'Refusing Tippy restart. Set TIPPY_ALLOW_AUTOMATION_RESTART=1 for the isolated development build only.',
    )
  }
  const dataDir = String(env.TIPPY_DATA_DIR || '')
  if (!dataDir || /Tippy Studio Founder/i.test(dataDir)) {
    throw new Error(
      'Refusing Tippy restart against the Founder profile. Use an isolated TIPPY_DATA_DIR under Tippy-Test-Media.',
    )
  }
}

export function stopDevTippy(env = process.env) {
  assertAutomationAllowed(env)
  if (existsSync(LOCK)) {
    try {
      const lock = JSON.parse(readFileSync(LOCK, 'utf8'))
      console.log(JSON.stringify({
        step: 'founder-lock-seen',
        pid: lock?.pid ?? null,
        note: 'Founder process is protected; only tippy-desktop.exe will be stopped.',
      }))
    } catch {}
  }
  for (const proc of listNamed(FOUNDER_IMAGE)) {
    console.log(JSON.stringify({ step: 'founder-left-running', pid: proc.ProcessId }))
  }
  for (const proc of listNamed(DEV_IMAGE)) {
    try {
      execSync(`taskkill /PID ${proc.ProcessId} /F`, { stdio: 'ignore' })
      console.log(JSON.stringify({ step: 'stopped-dev', pid: proc.ProcessId }))
    } catch {}
  }
}

export async function relaunchDevTippy(options = {}) {
  const env = {
    ...process.env,
    TIPPY_ALLOW_AUTOMATION_RESTART: '1',
    ...(options.env || {}),
  }
  if (!env.TIPPY_DATA_DIR && options.dataDir) env.TIPPY_DATA_DIR = options.dataDir
  stopDevTippy(env)
  await new Promise((r) => setTimeout(r, options.settleMs ?? 2000))
  const exe = options.exe || DEFAULT_EXE
  const child = spawn(exe, [], {
    cwd: options.cwd || 'E:\\streamerstip-desktop-codex',
    detached: true,
    stdio: 'ignore',
    env,
  })
  child.unref()
  return { pid: child.pid, exe, dataDir: env.TIPPY_DATA_DIR }
}

const invoked = process.argv[1] && process.argv[1].replaceAll('\\', '/').endsWith('safe-stop-dev.mjs')
if (invoked) {
  try {
    process.env.TIPPY_ALLOW_AUTOMATION_RESTART = process.env.TIPPY_ALLOW_AUTOMATION_RESTART || '1'
    if (!process.env.TIPPY_DATA_DIR) process.env.TIPPY_DATA_DIR = 'E:\\Tippy-Test-Media\\dev-profile'
    stopDevTippy()
  } catch (err) {
    console.error(String(err?.message || err))
    process.exit(2)
  }
}
