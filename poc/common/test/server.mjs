import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile, cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const sha = content => createHash('sha256').update(content).digest('hex')
const mime = {
  '.html': 'text/html; charset=utf-8', '.xml': 'application/xml',
  '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
}
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
  "worker-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

export async function manifest(root) {
  if (await realpath(root) !== resolve(root)) throw new Error('non-canonical root')
  const files = {}
  async function visit(directory, prefix = '') {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = prefix + entry.name
      const path = join(directory, entry.name)
      if (entry.isDirectory()) await visit(path, relative + '/')
      else if (entry.isFile()) files[relative] = sha(await readFile(path))
      else throw new Error('unexpected filesystem entry: ' + relative)
    }
  }
  await visit(root)
  return files
}

export function publication(revision = 1, deny = [], apps = ['v1', 'v2']) {
  const ids = ['poc-count', 'poc-note', 'poc-todo', 'poc-blob', 'poc-individual',
    ...Array.from({ length: 30 }, (_, i) => 'poc-dummy-' + (i + 1))]
  return { format: 1, revision, apps, allow: Object.fromEntries(ids.map(id => [id, !deny.includes(id)])) }
}

export async function sandbox(dist) {
  const root = await mkdtemp(join(tmpdir(), 'sakupane-l-'))
  const live = join(root, 'live')
  const fixtures = join(root, 'fixtures')
  const siblings = join(root, 'sibling')
  const guard = join(fixtures, 'guard')
  const state = join(fixtures, 'publication.json')
  await mkdir(fixtures)
  await mkdir(siblings)
  await writeFile(join(siblings, 'untouched'), 'independent')
  await writeFile(guard, 'open')
  await writeFile(state, JSON.stringify(publication()))
  await cp(dist, live, { recursive: true })
  let allowedPaths = await manifest(live)
  let respondState

  async function publish(value, { interrupt = false } = {}) {
    const temp = join(fixtures, 'publication.next.json')
    await writeFile(temp, typeof value === 'string' ? value : JSON.stringify(value))
    if (!interrupt) await rename(temp, state)
  }

  async function switchTo(candidate, expected, { interrupt = false } = {}) {
    // L fixture only. Check both the staged files and the independent guard/state boundary.
    const source = resolve(candidate)
    if (source === root || source.startsWith(root + '/') || dirname(source) === source ||
        !(await lstat(source)).isDirectory()) throw new Error('candidate path')
    const actual = await manifest(source)
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('candidate hashes')
    await writeFile(guard, 'closed')
    const html = await readFile(join(source, 'index.html'), 'utf8')
    const version = html.match(/data-version="(v[12])"/)?.[1]
    const current = JSON.parse(await readFile(state, 'utf8'))
    if (!version || current.format !== 1 || !Array.isArray(current.apps) || !current.apps.includes(version)) {
      throw new Error('incompatible app')
    }
    const staged = await mkdtemp(join(root, 'staged-'))
    await cp(source, staged, { recursive: true })
    if (JSON.stringify(await manifest(staged)) !== JSON.stringify(expected)) throw new Error('staged hashes')
    await rm(live, { recursive: true, force: true })
    if (interrupt) return
    await rename(staged, live)
    allowedPaths = actual
    await writeFile(guard, 'open')
  }

  const server = createServer(async (req, res) => {
    const headers = { 'Cache-Control': 'no-store', 'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
    try {
      const { pathname } = new URL(req.url, 'http://127.0.0.1')
      const send = (status, body, extra) => {
        res.writeHead(status, { ...headers, ...extra })
        res.end(body)
      }
      if (req.method !== 'GET') return send(405, 'method')
      if (await readFile(guard, 'utf8') !== 'open') return send(503, 'closed')
      if (pathname === '/publication.json') {
        // Hold a complete snapshot to model an in-flight read during rename.
        const body = await readFile(state)
        if (respondState) return respondState(req, res, send, body)
        return send(200, body, { 'Content-Type': mime['.json'] })
      }
      const relative = pathname.slice(1) + (pathname.endsWith('/') ? 'index.html' : '')
      if (!Object.hasOwn(allowedPaths, relative)) return send(404, 'not found')
      return send(200, await readFile(join(live, relative)), { 'Content-Type': mime[extname(relative)] })
    } catch {
      if (!res.headersSent) res.writeHead(503, headers)
      res.end('closed')
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const url = 'http://127.0.0.1:' + server.address().port
  return {
    url, root, fixtures, siblings, guard,
    state: () => readFile(state),
    publish, switchTo, setResponder: value => { respondState = value },
    close: async () => {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
      await rm(root, { recursive: true, force: true })
    },
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const fixture = await sandbox(resolve('dist'))
  console.log(fixture.url)
  process.once('SIGINT', async () => { await fixture.close() })
}
