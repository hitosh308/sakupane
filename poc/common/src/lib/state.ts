export const POLL = 15_000
export const TIMEOUT = 5_000
export const LEASE = 60_000
const HTTP_DATE_TOLERANCE = 10_000
export type Availability = 'initial' | 'allowed' | 'stopped' | 'expired' | 'failed'
export interface Publication {
  format: 1
  revision: number
  apps: string[]
  allow: Record<string, boolean>
}

function parse(body: string, app: string): Publication {
  const value = JSON.parse(body)
  if (
    !value || value.format !== 1 || !Number.isSafeInteger(value.revision) || value.revision < 1 ||
    !Array.isArray(value.apps) || !value.apps.every((entry: unknown) => typeof entry === 'string') ||
    !value.apps.includes(app) || !value.allow || typeof value.allow !== 'object' ||
    Array.isArray(value.allow) || !Object.values(value.allow).every(flag => typeof flag === 'boolean')
  ) throw new Error('state')
  return value
}

interface Clock { wall: number; elapsed: number }
const now = () => ({ wall: Date.now(), elapsed: performance.now() })
function duration(start: Clock, end: Clock) {
  const wall = end.wall - start.wall
  const elapsed = end.elapsed - start.elapsed
  return wall >= 0 && elapsed >= 0 && Math.abs(wall - elapsed) <= 2_000
    ? Math.max(wall, elapsed) : Infinity
}

export class PublicationGate {
  private revision = 0
  private body = ''
  private current?: Publication
  private lease?: Clock
  private reason: Availability = 'initial'
  private request = 0
  private active?: AbortController

  constructor(
    private app: string,
    private changed: () => void,
    private get = globalThis.fetch.bind(globalThis),
    private clock = now,
  ) {}

  status(id: string): Availability {
    this.check()
    if (!this.current) return this.reason
    return Object.hasOwn(this.current.allow, id) && this.current.allow[id] ? 'allowed' : 'stopped'
  }

  check() {
    if (this.lease && duration(this.lease, this.clock()) >= LEASE) this.invalidate('expired')
  }

  invalidate(reason: Availability = 'failed') {
    this.request++
    this.active?.abort()
    this.active = undefined
    const changed = !!this.current || this.reason !== reason
    this.current = undefined
    this.lease = undefined
    this.reason = reason
    if (changed) this.changed()
  }

  async refresh() {
    this.check()
    const id = ++this.request
    this.active?.abort()
    const controller = new AbortController()
    this.active = controller
    const start = this.clock()
    const timer = setTimeout(() => {
      if (id === this.request) this.invalidate()
    }, TIMEOUT)
    try {
      const response = await this.get('/publication.json?request=' + crypto.randomUUID(), {
        cache: 'no-store', redirect: 'error', signal: controller.signal,
      })
      const date = Date.parse(response.headers.get('date') ?? '')
      const age = response.headers.get('age')
      if (!response.ok || response.redirected ||
          !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '') ||
          !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(response.headers.get('cache-control') ?? '') ||
          (age !== null && age !== '0') || !Number.isFinite(date) ||
          date < start.wall - HTTP_DATE_TOLERANCE ||
          date > this.clock().wall + HTTP_DATE_TOLERANCE) throw new Error('freshness')
      const body = await response.text()
      if (id !== this.request) return
      if (duration(start, this.clock()) >= TIMEOUT ||
          (this.lease && duration(this.lease, this.clock()) >= LEASE)) throw new Error('clock')
      const value = parse(body, this.app)
      if (value.revision < this.revision || (value.revision === this.revision && body !== this.body)) {
        throw new Error('revision')
      }
      this.body = body
      this.revision = value.revision
      this.lease = start
      this.current = value
      this.changed()
    } catch {
      if (id === this.request) this.invalidate()
    } finally {
      clearTimeout(timer)
      if (id === this.request) this.active = undefined
    }
  }

  watch() {
    const suspend = () => this.invalidate()
    const resume = () => {
      suspend()
      if (document.visibilityState === 'visible' && navigator.onLine) void this.refresh()
    }
    const refresh = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void this.refresh()
    }
    const tick = setInterval(() => this.check(), 250)
    const poll = setInterval(refresh, POLL)
    window.addEventListener('offline', suspend)
    window.addEventListener('online', resume)
    window.addEventListener('pagehide', suspend)
    window.addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', resume)
    document.addEventListener('freeze', suspend)
    document.addEventListener('resume', resume)
    refresh()
    return () => {
      clearInterval(tick)
      clearInterval(poll)
      window.removeEventListener('offline', suspend)
      window.removeEventListener('online', resume)
      window.removeEventListener('pagehide', suspend)
      window.removeEventListener('pageshow', resume)
      document.removeEventListener('visibilitychange', resume)
      document.removeEventListener('freeze', suspend)
      document.removeEventListener('resume', resume)
      suspend()
    }
  }
}
