import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { optimize } from 'svgo'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { manifest, sha } from './server.mjs'

const env = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }
delete env.POC_STOP
delete env.POC_VERSION
const execute = (binary, args, cwd = process.cwd(), options = {}) => {
  const result = spawnSync(binary, args, { cwd, env: { ...env, ...options }, encoding: 'utf8' })
  if (result.error) throw result.error
  return result
}
function run(binary, args, cwd, options) {
  const result = execute(binary, args, cwd, options)
  if (result.status !== 0) throw new Error(result.stdout + result.stderr)
  return result.stdout.trim()
}
const npm = (args, cwd, options) => run('npm', args, cwd, options)

await mkdir('evidence', { recursive: true })
const checkout = run('git', ['rev-parse', 'HEAD'])
run('git', ['diff', '--exit-code', 'HEAD', '--', '.'])
const baseline = 'b1538428ea54a8061c6beac4e5ca798f19d5dc9e'
const node = process.versions.node
const npmVersion = npm(['--version'])
assert.equal(node, '24.24.0')
assert.equal(npmVersion, '11.21.3')
const recipe = ['package.json', 'package-lock.json', '.npmrc', 'astro.config.mjs', 'tsconfig.json', 'src']
const first = await mkdtemp(join(tmpdir(), 'tec003-build-a-'))
const second = await mkdtemp(join(tmpdir(), 'tec003-build-b-'))
let a, b, lockRejection
try {
  for (const directory of [first, second]) {
    await Promise.all(recipe.map(path => cp(path, join(directory, path), { recursive: true })))
    npm(['ci', '--no-audit', '--no-fund'], directory)
    npm(['run', 'build'], directory)
  }
  a = await manifest(join(first, 'dist'))
  b = await manifest(join(second, 'dist'))
  assert.deepEqual(a, b)
  const file = join(second, 'package.json')
  const mismatch = JSON.parse(await readFile(file, 'utf8'))
  mismatch.dependencies.astro = '7.0.0'
  await writeFile(file, JSON.stringify(mismatch))
  const rejection = execute('npm', ['ci', '--no-audit', '--no-fund'], second)
  assert.notEqual(rejection.status, 0)
  assert.match(rejection.stdout + rejection.stderr, /npm ci.*package-lock|package.json and package-lock.json.*sync/is)
  lockRejection = rejection.stderr.split('\n').filter(line => /sync|Invalid: lock/.test(line))
} finally {
  await Promise.all([first, second].map(directory => rm(directory, { recursive: true, force: true })))
}
const check = npm(['run', 'check'])
assert.match(check, /0 errors/)
const auditResult = execute('npm', ['audit', '--audit-level=low', '--json'])
const audit = JSON.parse(auditResult.stdout)
await writeFile('evidence/audit.json', JSON.stringify(audit, null, 2))
assert.equal(auditResult.status, 0, 'audit must complete and contain no known vulnerabilities')
// Exercise both consumers of the security override with harmless selector fixtures.
const fromPrerender = createRequire(import.meta.resolve('vite-prerender-plugin'))
const { parse } = fromPrerender('node-html-parser')
const html = parse('<main><p class="note" data-kind="draft">対象</p><p class="note" data-kind="saved">対象外</p></main>')
assert.deepEqual(html.querySelectorAll('main > .note[data-kind="draft"]').map(node => node.text), ['対象'])
assert.deepEqual(html.querySelectorAll('main > .note:not([data-kind="draft"])').map(node => node.text), ['対象外'])
assert.equal(html.querySelectorAll('main > .note[data-kind="missing"]').length, 0)

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2">' +
  '<style>.mark { fill: black; }</style><path id="target" class="mark" d="M0 0h2v2z"/>' +
  '<path id="other" d="M0 0h1v1z"/></svg>'
const svgIsTransformed = source => {
  const output = parse(source)
  return output.querySelector('path#target')?.getAttribute('style') === 'fill:black' &&
    !!output.querySelector('path#other') && !output.querySelector('path#other').getAttribute('style') &&
    !output.querySelector('style')
}
assert.equal(svgIsTransformed(svg), false, 'unchanged SVG must fail the structural assertions')
assert.equal(svgIsTransformed(optimize(svg, { plugins: ['inlineStyles'] }).data), true)

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const candidate = await mkdtemp(join(tmpdir(), 'tec003-override-candidate-'))
const upstreamPackages = ['astro', '@astrojs/preact', '@preact/preset-vite', 'vite-prerender-plugin',
  'node-html-parser', 'css-select', 'svgo', 'css-what']
const upstream = {}
for (const name of upstreamPackages) {
  upstream[name] = JSON.parse(npm(['view', name, 'version', 'dependencies.css-what',
    'dependencies.css-select', 'dependencies.node-html-parser', 'dependencies.svgo',
    'dependencies.vite-prerender-plugin', 'dependencies.@preact/preset-vite', 'engines', 'peerDependencies',
    'repository.url', '--json']))
}
try {
  const { overrides, ...unpinned } = pkg
  await writeFile(join(candidate, 'package.json'), JSON.stringify(unpinned))
  npm(['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], candidate)
  const candidateAudit = execute('npm', ['audit', '--audit-level=low', '--json'], candidate)
  const candidateReport = JSON.parse(candidateAudit.stdout)
  assert.ok(candidateReport.metadata?.vulnerabilities, 'override-free audit must return an actual report')
  const lock = JSON.parse(await readFile(join(candidate, 'package-lock.json'), 'utf8'))
  const relevant = lock => Object.fromEntries(Object.entries(lock.packages)
    .filter(([path]) => /node_modules\/(css-select|css-what|node-html-parser|svgo|vite-prerender-plugin)$/.test(path))
    .map(([path, meta]) => [path, { version: meta.version, declared: meta.dependencies?.['css-what'] }]))
  const installed = JSON.parse(await readFile('package-lock.json', 'utf8'))
  const advisories = [...new Set((candidateReport.vulnerabilities?.['css-what']?.via ?? []).filter(item => typeof item === 'object').map(item => item.url))]
  await writeFile('evidence/dependency-review.json', JSON.stringify({
    installed: relevant(installed), candidateWithoutOverride: relevant(lock), dependencies: upstream,
    candidateAdvisories: advisories, candidateAudit: candidateReport.metadata.vulnerabilities,
    overrideCompatibility: {
      htmlTarget: ['対象'], htmlExcluded: ['対象外'], unmatched: 0,
      svgTargetStyle: 'fill:black', svgOtherStyle: null, sourceStyleElementRemoved: true, unchangedRejected: true,
    },
  }, null, 2))
  assert.ok(candidateAudit.status !== 0 && advisories.length, 'safe override-free resolution now available; reassess the override')
} finally {
  await rm(candidate, { force: true, recursive: true })
}
await cp('test/review-before.json', 'evidence/review-before.json')
const dependencies = {}
for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.overrides })) {
  dependencies[name] = JSON.parse(npm(['view', name + '@' + version,
    'version', 'engines', 'peerDependencies', 'license', 'repository.url', '--json']))
}
const workflow = await readFile('../../.github/workflows/common-poc.yml', 'utf8')
const actionRefs = [...workflow.matchAll(/^\s*-?\s*uses:\s+([\w/-]+)@([^\s#]+)/gm)].map(([, action, hash]) => ({ action, hash }))
assert.deepEqual(actionRefs.map(ref => ref.action), ['actions/checkout', 'actions/setup-node', 'actions/upload-artifact'])
assert.ok(actionRefs.every(ref => /^[a-f0-9]{40}$/.test(ref.hash)))
assert.match(workflow, /permissions:\s*\n\s*contents: read\s*\n\s*\nconcurrency:/)
assert.match(workflow, /fetch-depth: 0/)
assert.match(workflow, /persist-credentials: false/)
assert.match(workflow, /cancel-in-progress: true/)
assert.match(workflow, /timeout-minutes: 15/)
assert.doesNotMatch(workflow, /pull_request_target|secrets\.|:\s*write\b|upload-pages|deploy-pages/)
const diff = run('git', ['diff', '--name-only', baseline, 'HEAD'])
const approvedRev02 = new Set([
  'docs/architecture/common-poc-plan.md',
  'docs/architecture/technology-selection.md',
  'docs/decisions.md',
  'docs/project/context.md',
  'docs/requirements/common.md',
  'docs/requirements/my-panel.md',
  'docs/requirements/non-functional.md',
  'docs/requirements/tool-common.md',
  'docs/requirements/tools/TOOL-IMAGE-RESIZE.json',
  'docs/requirements/tools/TOOL-QUICK-TODO.json',
  'docs/requirements/tools/TOOL-SCRATCH-NOTE.json',
  'docs/requirements/tools/TOOL-TEXT-LENGTH.json',
])
for (const file of diff.split('\n')) {
  assert.ok(!file || file === '.github/workflows/common-poc.yml' || file.startsWith('poc/common/') ||
    approvedRev02.has(file) || file === 'docs/lessons.md', 'unapproved path: ' + file)
}
const inspect = async (root, hashes) => {
  for (const path of Object.keys(hashes)) {
    assert.match(path, /^(?:[a-z0-9/-]*index\.html|sitemap\.xml|_astro\/[\w.-]+\.(?:css|js))$/)
    const content = await readFile(join(root, path), 'utf8')
    assert.doesNotMatch(content,
      /BEGIN (?:RSA |OPENSSH )?PRIVATE KEY|gh[pousr]_[A-Za-z0-9]{25,}|sourceMappingURL=|publication\.next\.json|test\/server\.mjs|\/workspace\//)
  }
}
npm(['run', 'build'])
const current = await manifest(resolve('dist'))
assert.deepEqual(current, a)
await inspect('dist', current)
const artifacts = { v2: { hash: sha(JSON.stringify(current)), files: current, stateRevision: 1 } }
for (const [name, version, stop] of [['v1-open', 'v1', ''], ['v1-stop', 'v1', 'poc-note'], ['v2-stop', 'v2', 'poc-note']]) {
  const outDir = resolve('evidence', name)
  npm(['run', 'build', '--', '--outDir', outDir], process.cwd(), { POC_VERSION: version, POC_STOP: stop })
  const files = await manifest(outDir)
  await inspect(outDir, files)
  artifacts[name] = { hash: sha(JSON.stringify(files)), files, stateRevision: stop ? 7 : 1 }
}
await writeFile('evidence/build.json', JSON.stringify({
  ids: ['A-01', 'A-02'], utc: new Date().toISOString(), baseline, checkout,
  node, npm: npmVersion, platform: process.platform, arch: process.arch,
  reproducibleFiles: Object.keys(a).length, lockRejection, actionRefs, dependencies, artifacts,
  overrideCompatibility: ['node-html-parser: HTML selector', 'svgo: inlineStyles'],
}, null, 2))
console.log('A-01/A-02 evidence:', JSON.stringify({
  checkout, node, npm: npmVersion,
  fileCount: Object.keys(a).length, mixedLockRejected: true, audit: audit.metadata.vulnerabilities,
  sha256: Object.fromEntries(Object.entries(artifacts).map(([name, artifact]) => [name, artifact.hash])),
}))
