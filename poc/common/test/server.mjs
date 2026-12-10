import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile, cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { parse } = createRequire(import.meta.resolve('vite-prerender-plugin'))('node-html-parser')
const site = 'https://poc.example.invalid'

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

async function verifyProjection(candidate, files, state) {
  const html = async path => parse(await readFile(join(candidate, path), 'utf8'), {
    blockTextElements: { script: true, style: true, pre: true },
  })
  const root = await html('index.html')
  const version = root.querySelector('body')?.getAttribute('data-version')
  if (!['v1', 'v2'].includes(version) || state?.format !== 1 ||
      !Number.isSafeInteger(state.revision) || state.revision < 1 ||
      !Array.isArray(state.apps) || !state.apps.every(app => typeof app === 'string') || !state.apps.includes(version) ||
      !state.allow || typeof state.allow !== 'object' || Array.isArray(state.allow) ||
      Object.values(state.allow).some(flag => typeof flag !== 'boolean')) {
    throw new Error('incompatible app')
  }
  const ids = Object.keys(publication().allow)
  const toolPaths = ids.filter(id => state.allow[id] === true).map(id => '/tools/' + id + '/')
  const registered = new Set(toolPaths)
  const rejected = reason => { throw new Error('publication projection: ' + reason) }
  const equalSet = (actual, expected) =>
    actual.length === expected.length && new Set(actual).size === expected.length &&
    actual.every(value => expected.includes(value))
  const hasNoIndex = document => (document.querySelector('meta[name="robots"]')
    ?.getAttribute('content') ?? '').toLowerCase().split(/[\s,]+/).includes('noindex')
  const clearable = ['poc-note', 'poc-todo']
  const toolFiles = [...toolPaths, ...clearable.map(id => '/tools/' + id + '/').filter(path => !registered.has(path))]
    .map(path => path.slice(1) + 'index.html')
  const eraseFiles = clearable.map(id => 'erase/' + id + '/index.html')
  if (!equalSet(Object.keys(files).filter(path => path.endsWith('.html')),
    ['index.html', 'catalog/index.html', 'panel/index.html', ...toolFiles, ...eraseFiles])) rejected('HTML routes')
  const catalog = await html('catalog/index.html')
  const sources = document => document.querySelectorAll('script').map(script => script.getAttribute('src'))
  const mountScripts = sources(catalog)
  const links = (document, selector) => document.querySelectorAll(selector).map(a => a.getAttribute('href'))
  const assetExists = (url, type) => typeof url === 'string' && url.startsWith('/_astro/') &&
    extname(url) === type && Object.hasOwn(files, url.slice(1))
  function verifyPage(document, path, { page, id, canonical, mainLinks }) {
    const canonicals = document.querySelectorAll('link[rel="canonical"]').map(link => link.getAttribute('href'))
    const mounts = document.querySelectorAll('[data-poc-app]')
    const mount = mounts[0]
    const styles = document.querySelectorAll('link[rel="stylesheet"]').map(link => link.getAttribute('href'))
    if (document.querySelector('body')?.getAttribute('data-version') !== version ||
      !equalSet(canonicals, canonical ? [site + path] : []) || hasNoIndex(document) === canonical ||
      !equalSet(links(document, 'nav a'), ['/', '/catalog/', '/panel/']) ||
      !equalSet(links(document, 'main a'), mainLinks) ||
      !styles.length || !styles.every(url => assetExists(url, '.css')) ||
      !equalSet(sources(document), page ? mountScripts : []) ||
      (page ? mounts.length !== 1 || mount.getAttribute('data-page') !== page ||
        mount.getAttribute('data-id') !== id || mount.getAttribute('data-version') !== version
        : mounts.length !== 0)) rejected('HTML ' + path)
  }
  if (mountScripts.length !== 1 || !mountScripts.every(url => assetExists(url, '.js'))) rejected('app asset')
  verifyPage(root, '/', { canonical: true, mainLinks: ['/catalog/', '/panel/'] })
  verifyPage(catalog, '/catalog/', { page: 'catalog', canonical: true, mainLinks: toolPaths })
  if (!equalSet(links(catalog, 'noscript a'), toolPaths)) rejected('catalog')
  verifyPage(await html('panel/index.html'), '/panel/', { page: 'panel', canonical: false, mainLinks: [] })
  const sitemap = await html('sitemap.xml')
  if (!equalSet(sitemap.querySelectorAll('url > loc').map(loc => loc.text),
    ['/', '/catalog/', ...toolPaths].map(path => site + path))) rejected('sitemap')
  for (const file of toolFiles) {
    const document = await html(file)
    const path = '/' + file.slice(0, -'index.html'.length)
    if (registered.has(path)) {
      verifyPage(document, path, { page: 'tool', id: path.split('/')[2], canonical: true, mainLinks: [] })
    } else {
      verifyPage(document, path, { canonical: false, mainLinks: [path.replace('/tools/', '/erase/')] })
    }
  }
  for (const id of clearable) {
    const document = await html('erase/' + id + '/index.html')
    const tool = '/tools/' + id + '/'
    verifyPage(document, '/erase/' + id + '/', { page: 'erase', id, canonical: false,
      mainLinks: registered.has(tool) ? [tool] : [] })
  }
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
  let active = { directory: live, files: await manifest(live) }
  let respondState
  let mutations = Promise.resolve()

  function serialize(operation) {
    const result = mutations.then(operation)
    mutations = result.catch(() => {})
    return result
  }

  async function stageState(value, apply) {
    const temp = join(fixtures, 'publication-' + randomUUID() + '.json')
    try {
      await writeFile(temp, typeof value === 'string' ? value : JSON.stringify(value), { flag: 'wx' })
      await apply(temp)
    } finally {
      await rm(temp, { force: true })
    }
  }

  // Separate state-only fixture for deliberately inconsistent or faulted responses.
  function publish(value, { interrupt = false } = {}) {
    return serialize(() => stageState(value, async temp => {
      if (!interrupt) await rename(temp, state)
    }))
  }

  async function validatedSource(candidate, expected) {
    const source = resolve(candidate)
    if (source === root || source.startsWith(root + '/') || dirname(source) === source ||
        !(await lstat(source)).isDirectory()) throw new Error('candidate path')
    const actual = await manifest(source)
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('candidate hashes')
    return source
  }

  async function stage(source, expected) {
    const directory = await mkdtemp(join(root, 'staged-'))
    await cp(source, directory, { recursive: true })
    const files = await manifest(directory)
    if (JSON.stringify(files) !== JSON.stringify(expected)) throw new Error('staged hashes')
    return { directory, files }
  }

  function switchTo(candidate, expected, { interrupt = false, beforeCommit } = {}) {
    return serialize(async () => {
      const source = await validatedSource(candidate, expected)
      writeFileSync(guard, 'closed')
      const next = await stage(source, expected)
      const current = await readFile(state)
      await verifyProjection(next.directory, next.files, JSON.parse(current.toString()))
      await beforeCommit?.()
      if (interrupt) return
      if (!current.equals(readFileSync(state)) || readFileSync(guard, 'utf8') !== 'closed') {
        throw new Error('publication changed during switch')
      }
      writeFileSync(guard, 'open')
      active = next
    })
  }

  function publishAndSwitch(value, candidate, expected, { interrupt = false, beforeCommit } = {}) {
    const nextState = JSON.stringify(value)
    return serialize(async () => {
      const source = await validatedSource(candidate, expected)
      const next = await stage(source, expected)
      const current = await readFile(state)
      const proposed = JSON.parse(nextState)
      if (proposed.revision <= JSON.parse(current.toString()).revision) throw new Error('publication revision')
      await verifyProjection(next.directory, next.files, proposed)
      await stageState(nextState, async temp => {
        await beforeCommit?.()
        if (interrupt) return
        if (!current.equals(readFileSync(state)) || readFileSync(guard, 'utf8') !== 'open') {
          throw new Error('publication changed during update')
        }
        // Requests observe these operations as one switch in this L server.
        renameSync(temp, state)
        active = next
      })
    })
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
      if (readFileSync(guard, 'utf8') !== 'open') return send(503, 'closed')
      if (pathname === '/publication.json') {
        // Hold a complete snapshot to model an in-flight read during rename.
        const body = readFileSync(state)
        if (respondState) return respondState(req, res, send, body)
        return send(200, body, { 'Content-Type': mime['.json'] })
      }
      const relative = pathname.slice(1) + (pathname.endsWith('/') ? 'index.html' : '')
      const { directory, files } = active
      if (!Object.hasOwn(files, relative)) return send(404, 'not found')
      return send(200, await readFile(join(directory, relative)), { 'Content-Type': mime[extname(relative)] })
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
    publish, publishAndSwitch, switchTo, setResponder: value => { respondState = value },
    close: async () => {
      await mutations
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
