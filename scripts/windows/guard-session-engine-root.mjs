import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const LOCAL_PIN = 'E:\\streamerstipReact-longform-resume-pin-fc63404b'
const GUARD_FILE = join('services', 'tippy-vod-scanner', 'src', 'intensiveGuard.ts')

export function engineGuardPath(root) {
  return join(root, GUARD_FILE)
}

export function resolveEngineRoot() {
  const fromEnv = (process.env.TIPPY_STREAMERSTIP_REACT_ROOT || '').trim()
  if (fromEnv) {
    const root = resolve(fromEnv)
    return existsSync(engineGuardPath(root)) ? root : null
  }
  return existsSync(engineGuardPath(LOCAL_PIN)) ? LOCAL_PIN : null
}
