import { chromium } from 'playwright-core'
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')
const { stopDevTippy } = await import(pathToFileURL(join(HERE, 'safe-stop-dev.mjs')).href)

const ARTIFACTS = process.env.TIPPY_PHASE3_ARTIFACTS
  || join(process.env.LOCALAPPDATA || REPO_ROOT, 'Tippy-Test-Media', 'jobs', 'phase3-desktop-gui', 'artifacts')
const APPDATA = process.env.TIPPY_PHASE3_APPDATA
  || join(process.env.LOCALAPPDATA || REPO_ROOT, 'Tippy-Test-Media', 'jobs', 'phase3-desktop-gui', 'appdata')
const EXE = process.env.TIPPY_EXE
  || join(REPO_ROOT, 'src-tauri', 'target', 'debug', 'tippy-desktop.exe')
const CDP = 'http://127.0.0.1:9223'
mkdirSync(ARTIFACTS, { recursive: true })

const report = {
  startedAt: new Date().toISOString(),
  steps: [],
  highlightCards: [],
  clocks: [],
  seek: null,
  versions: [],
  restart: null,
  gates: {},
  errors: [],
}

function note(step, detail = {}) {
  report.steps.push({ at: new Date().toISOString(), step, ...detail })
  console.log(JSON.stringify({ step, ...detail }))
}

async function shot(page, name) {
  const path = join(ARTIFACTS, `p0-${name}.png`)
  await page.screenshot({ path, fullPage: true })
  note('screenshot', { name, path })
  return path
}

function envForLaunch() {
  const parent = resolve(REPO_ROOT, '..')
  return {
    ...process.env,
    TIPPY_DATA_DIR: APPDATA,
    TIPPY_ALLOW_AUTOMATION_RESTART: '1',
    TIPPY_PROFILE: 'development',
    TIPPY_STREAMERSTIP_REACT_ROOT:
      process.env.TIPPY_STREAMERSTIP_REACT_ROOT
      || join(parent, 'tippy-vod-codex-integration'),
    TIPPY_FASTER_WHISPER_PYTHON:
      process.env.TIPPY_FASTER_WHISPER_PYTHON
      || join(parent, 'tippy-vod-tools', '.venv', 'Scripts', 'python.exe'),
    TIPPY_OCR_PYTHON:
      process.env.TIPPY_OCR_PYTHON
      || join(parent, 'tippy-vod-tools', 'ocr-cpu', 'Scripts', 'python.exe'),
    TIPPY_VISION_PYTHON:
      process.env.TIPPY_VISION_PYTHON
      || join(parent, 'tippy-vod-tools', 'vision', 'Scripts', 'python.exe'),
    WEBVIEW2_USER_DATA_FOLDER: join(APPDATA, 'webview'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9223 --remote-allow-origins=*',
    HF_HUB_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1',
  }
}

async function waitForCdp(timeoutSec = 45) {
  for (let i = 0; i < timeoutSec; i += 1) {
    await new Promise((r) => setTimeout(r, 1000))
    try {
      if ((await fetch(`${CDP}/json/list`)).ok) return true
    } catch {}
  }
  return false
}

async function launchTippy() {
  stopDevTippy(envForLaunch())
  await new Promise((r) => setTimeout(r, 1500))
  const child = spawn(EXE, [], {
    cwd: REPO_ROOT,
    detached: true,
    stdio: 'ignore',
    env: envForLaunch(),
  })
  child.unref()
  note('launched', { pid: child.pid, exe: EXE, dataDir: APPDATA, profile: 'development' })
  if (!(await waitForCdp())) throw new Error('Tippy Studio CDP did not become ready')
}

async function connectPage() {
  const browser = await chromium.connectOverCDP(CDP)
  const context = browser.contexts()[0]
  const page = context.pages().find((p) => /localhost:1420|tauri|index\.html|asset/i.test(p.url()))
    ?? context.pages()[0]
  await page.waitForLoadState('domcontentloaded')
  note('connected', { url: page.url() })
  return { browser, page }
}

async function openNav(page, testId, label) {
  const nav = page.locator(`[data-testid="nav-${testId}"]`).first()
  if (await nav.count()) await nav.click()
  else await page.getByRole('button', { name: label }).first().click()
  await page.waitForTimeout(900)
}

function parseClock(text) {
  const match = String(text || '').match(/(\d+):(\d{2})\s*\/\s*(\d+):(\d{2})/)
  if (!match) return null
  return {
    currentSec: Number(match[1]) * 60 + Number(match[2]),
    totalSec: Number(match[3]) * 60 + Number(match[4]),
    raw: match[0],
  }
}

async function main() {
  await launchTippy()
  let { page } = await connectPage()
  try {
    const beforeLib = JSON.parse(readFileSync(join(APPDATA, 'library.json'), 'utf8'))
    const beforeCounts = {
      items: beforeLib.items?.length ?? 0,
      encounters: beforeLib.items?.filter((i) => i.kind === 'encounter').length ?? 0,
      exports: beforeLib.items?.filter((i) => i.kind === 'export').length ?? 0,
    }
    note('library-before', beforeCounts)

    await openNav(page, 'ai-highlights', 'AI Highlights')
    await page.waitForSelector('[data-testid="ai-highlights-view"]', { timeout: 45000 })
    await page.waitForFunction(
      () => !/Loading highlights/i.test(document.querySelector('[data-testid="ai-highlights-view"]')?.textContent ?? ''),
      undefined,
      { timeout: 60000 },
    )
    await shot(page, '01-highlights')

    const cards = page.locator('[data-testid^="library-item-encounter"]')
    const cardCount = await cards.count()
    note('highlight-cards', { cardCount })
    for (let i = 0; i < cardCount; i += 1) {
      const card = cards.nth(i)
      const title = ((await card.locator('strong').first().textContent()) || '').trim()
      const text = (await card.innerText()).slice(0, 700)
      const clock = ((await card.locator('[data-testid="clip-range-clock"]').first().textContent().catch(() => '')) || '').trim()
      report.highlightCards.push({ title, clock, text })
    }
    report.gates.dedupedCards = cardCount > 0 && cardCount <= 3
    if (cardCount > 3) report.errors.push(`Expected <=3 unique highlight cards, got ${cardCount}`)

    // Prefer a ~10s clip (Why is it black / 10.00 style duration label)
    let tenSecIndex = report.highlightCards.findIndex((card) => /0:10|10\.00|1\.50–11\.50|1\.5–11\.5/i.test(`${card.clock} ${card.text}`))
    if (tenSecIndex < 0) tenSecIndex = report.highlightCards.findIndex((card) => /black/i.test(card.title))
    if (tenSecIndex < 0) tenSecIndex = 0
    const tenCard = cards.nth(tenSecIndex)
    await tenCard.scrollIntoViewIfNeeded()

    const clockEl = tenCard.locator('[data-testid="clip-range-clock"]').first()
    if (!(await clockEl.count())) throw new Error('clip-range-clock missing on highlight card')
    let clockText = (await clockEl.textContent())?.trim() || ''
    let parsed = parseClock(clockText)
    note('initial-clock', { index: tenSecIndex, clockText, parsed, title: report.highlightCards[tenSecIndex]?.title })
    report.clocks.push({ when: 'initial', clockText, parsed })

    // Play briefly and confirm clock stays clip-relative (denominator not ~45)
    const playBtn = tenCard.getByRole('button', { name: /^Play$/i }).first()
    if (await playBtn.count()) await playBtn.click()
    await page.waitForTimeout(1800)
    clockText = (await clockEl.textContent())?.trim() || ''
    parsed = parseClock(clockText)
    report.clocks.push({ when: 'playing', clockText, parsed })
    note('playing-clock', { clockText, parsed })
    const videoMeta = await tenCard.locator('video').first().evaluate((el) => ({
      currentTime: el.currentTime,
      duration: el.duration,
      paused: el.paused,
      readyState: el.readyState,
    }))
    note('source-video-meta', videoMeta)
    report.gates.clipRelativeClock = Boolean(parsed && parsed.totalSec > 0 && parsed.totalSec <= 12 && parsed.totalSec !== 45)
    if (!report.gates.clipRelativeClock) {
      report.errors.push(`Clip clock not relative: ${clockText} (source duration was ${videoMeta.duration})`)
    }

    // Seek via range input to mid-clip and near end; ensure bounds
    const slider = tenCard.locator('input[aria-label="Clip progress"]').first()
    if (await slider.count()) {
      const max = Number(await slider.getAttribute('max'))
      await slider.fill(String(Math.max(0.5, max * 0.5)))
      await page.waitForTimeout(400)
      const midClock = parseClock((await clockEl.textContent())?.trim() || '')
      const midVideo = await tenCard.locator('video').first().evaluate((el) => el.currentTime)
      await slider.fill(String(max))
      await page.waitForTimeout(400)
      const endClock = parseClock((await clockEl.textContent())?.trim() || '')
      const endVideo = await tenCard.locator('video').first().evaluate((el) => ({ currentTime: el.currentTime, paused: el.paused }))
      // Pause/resume
      const pauseBtn = tenCard.getByRole('button', { name: /^Pause$/i }).first()
      if (await pauseBtn.count()) await pauseBtn.click()
      await page.waitForTimeout(200)
      const playAgain = tenCard.getByRole('button', { name: /^Play$/i }).first()
      if (await playAgain.count()) await playAgain.click()
      await page.waitForTimeout(600)
      const afterResume = await tenCard.locator('video').first().evaluate((el) => ({ currentTime: el.currentTime, paused: el.paused }))
      report.seek = { max, midClock, midVideo, endClock, endVideo, afterResume }
      note('seek-pause-resume', report.seek)
      report.gates.seekInBounds = midVideo >= 1 && midVideo <= 45 && endVideo.currentTime <= midVideo + max + 2
    } else {
      report.errors.push('Clip progress slider missing')
      report.gates.seekInBounds = false
    }
    await shot(page, '02-ten-sec-clock')

    // Version switching if Quick/Social/Full buttons exist (visible only)
    const versionLabels = ['Quick Cut', 'Social Cut', 'Full Moment', 'Custom boundaries']
    for (const label of versionLabels) {
      const button = tenCard.getByRole('button', { name: label }).first()
      if (!(await button.count()) || !(await button.isVisible().catch(() => false))) continue
      await button.click()
      await page.waitForTimeout(500)
      const vClock = (await clockEl.textContent())?.trim() || ''
      const head = ((await tenCard.locator('p').first().textContent()) || '').trim()
      report.versions.push({ label, clock: vClock, head })
      note('version', { label, clock: vClock, head })
    }
    report.gates.versionSwitch = report.versions.length === 0
      || report.versions.some((v) => /Quick|Social|Full/i.test(v.label) && parseClock(v.clock)?.totalSec > 0)
    await shot(page, '03-versions')

    // Approvals queue card count
    await openNav(page, 'review', 'Review')
    await page.waitForTimeout(800)
    const queueSelect = page.locator('select').first()
    if (await queueSelect.count()) await queueSelect.selectOption('pending')
    await page.waitForTimeout(600)
    const approvalTitles = await page.locator('article.approval-card h3, .approval-card h3, h3').allTextContents()
    const approvalClock = ((await page.locator('[data-testid="clip-range-clock"]').first().textContent().catch(() => '')) || '').trim()
    const approvalDuration = ((await page.locator('[data-testid="approval-clip-duration"]').first().textContent().catch(() => '')) || '').trim()
    note('approvals', { titles: approvalTitles.slice(0, 8), approvalClock, approvalDuration })
    await shot(page, '04-approvals')

    // Restart without reanalysis; library must not grow
    note('restarting')
    await launchTippy()
    ;({ page } = await connectPage())
    await openNav(page, 'ai-highlights', 'AI Highlights')
    await page.waitForSelector('[data-testid="ai-highlights-view"]', { timeout: 45000 })
    await page.waitForFunction(
      () => !/Loading highlights/i.test(document.querySelector('[data-testid="ai-highlights-view"]')?.textContent ?? ''),
      undefined,
      { timeout: 60000 },
    )
    const afterCards = await page.locator('[data-testid^="library-item-encounter"]').count()
    const afterLib = JSON.parse(readFileSync(join(APPDATA, 'library.json'), 'utf8'))
    const afterCounts = {
      items: afterLib.items?.length ?? 0,
      encounters: afterLib.items?.filter((i) => i.kind === 'encounter').length ?? 0,
      exports: afterLib.items?.filter((i) => i.kind === 'export').length ?? 0,
      highlightCards: afterCards,
    }
    report.restart = { beforeCounts, afterCounts }
    note('restart', report.restart)
    report.gates.noGrowthOnRestart = afterCounts.items <= beforeCounts.items
      && afterCounts.encounters <= beforeCounts.encounters
      && afterCards <= Math.max(cardCount, 3)
    if (!report.gates.noGrowthOnRestart) {
      report.errors.push(`Library grew on restart: before=${JSON.stringify(beforeCounts)} after=${JSON.stringify(afterCounts)}`)
    }
    await shot(page, '05-after-restart')

    report.gates.allPass = Object.values(report.gates).every(Boolean) && report.errors.length === 0
    report.finishedAt = new Date().toISOString()
    writeFileSync(join(ARTIFACTS, 'p0-native-verify-report.json'), JSON.stringify(report, null, 2))
    note('done', { gates: report.gates, errors: report.errors })
    if (!report.gates.allPass) process.exitCode = 2
  } catch (error) {
    report.errors.push(String(error?.stack || error))
    try { await shot(page, 'error') } catch {}
    report.finishedAt = new Date().toISOString()
    writeFileSync(join(ARTIFACTS, 'p0-native-verify-report.json'), JSON.stringify(report, null, 2))
    throw error
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
