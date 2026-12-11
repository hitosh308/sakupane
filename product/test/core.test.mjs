import assert from 'node:assert/strict'
import test from 'node:test'
import { routeDecision } from '../deployment/guard.ts'
import { copyCurrent } from '../src/lib/clipboard.ts'
import { CountCapacityError, CountError, formatResult, measure, replaceTextRange, updateText } from '../src/lib/count.ts'
import {
  initialPlacement, movePlacement, nextPanel, PanelError, readPanel, resizePlacement,
} from '../src/lib/layout.ts'
import { application } from '../src/lib/release.ts'
import { LEASE, PublicationGate, TIMEOUT } from '../src/lib/state.ts'
import { matchesTool, tool, toolPath } from '../src/lib/tool.ts'

const entry = (text, limit = '', label = '') => ({ text, limit, label })
const revision = (generation, epoch = 'synthetic-store-A') => ({ epoch, generation })
const store = revision(0).epoch
const scalar = entries => measure(entries, 'unicode_scalar', true)
const publication = (revision, allowed = true, channel = 'preview', apps = [application]) =>
  JSON.stringify({ format: 1, channel, revision, apps, allow: { [tool.id]: allowed } })

test('E-01 / T01 counts each field, comparison at equality and ordered excess', () => {
  const result = scalar([entry('日本A', '3', '見出し'), entry('猫😀', '1', '説明')])
  assert.deepEqual(result.rows.map(row => [row.length, row.remaining, row.excess]), [[3, 0n, 0n], [2, -1n, 1n]])
  assert.deepEqual(result.exceeded.map(row => row.label), ['説明'])
  assert.match(formatResult(result), /^Unicodeスカラー値・改行を含める/)
})

test('E-01 / T02 counts UTF-8 and logical newlines without mutating raw input', () => {
  const raw = 'é\r\n😀\r '
  const entries = Object.freeze([Object.freeze(entry(raw, '12')), Object.freeze(entry('', '0'))])
  const included = measure(entries, 'utf8_bytes', true)
  assert.deepEqual(included.rows.map(row => [row.length, row.remaining, row.excess]), [[10, 2n, 0n], [0, 0n, 0n]])
  assert.equal(measure(entries, 'utf8_bytes', false).rows[0].length, 8)
  assert.equal(entries[0].text, raw)
  assert.equal(scalar([entry('\r\n\r\n\r\n')]).rows[0].length, 3)
  assert.equal(updateText('A\r\nB\rC', 'A\n改\nC'), 'A\r\n改\rC')
  assert.equal(replaceTextRange('A\r\n😀\rZ', 2, 4, 'B\r'), 'A\r\nB\r\rZ')
})

test('E-01 / T03 counts regional indicators and combining scalars separately', () => {
  assert.equal(scalar([entry('🇯🇵', '1')]).rows[0].excess, 1n)
  assert.equal(scalar([entry('é')]).rows[0].length, 2)
})

test('E-01 / T04 rejects invalid limits for the correct field', () => {
  for (const limit of ['-1', '1.5', '1e2']) {
    assert.throws(() => scalar([entry(''), entry('A', limit)]), error =>
      error instanceof CountError && error.code === 'E_LIMIT' && error.row === 1)
  }
})

test('E-01 / T05 rejects isolated surrogate before encoding', () => {
  for (const unit of ['unicode_scalar', 'utf8_bytes']) {
    assert.throws(() => measure([entry('\uD800')], unit, true), error =>
      error instanceof CountError && error.code === 'E_TEXT' && error.row === 0)
  }
})

test('E-01 absent limits and exact large integers preserve field order', () => {
  const result = scalar([entry('ABC', '0', '最初'), entry('X'), entry('YZ', '0', '最後'), entry('A', '9007199254740993')])
  assert.deepEqual(result.exceeded.map(row => row.label), ['最初', '最後'])
  assert.equal(result.rows[1].excess, null)
  assert.equal(result.rows[3].remaining, 9007199254740992n)
  assert.throws(() => scalar([]), /At least one entry/)
})

test('FIX01 R03 / NFR-04-AC01 bounds the number of input rows', () => {
  const rows = Array.from({ length: 20 }, () => entry('A'))
  assert.equal(scalar(rows).rows.length, 20)
  assert.throws(() => scalar([...rows, entry('A')]), error =>
    error instanceof CountCapacityError && error.area === 'rows')
})

test('FIX01 R03 / NFR-04-AC01 bounds total raw UTF-16 across rows before encoding', () => {
  const first = entry('猫'.repeat(49_999) + '\r\n')
  const second = entry('😀'.repeat(24_999) + 'a')
  const atLimit = measure([first, second], 'utf8_bytes', false)
  assert.deepEqual(atLimit.rows.map(row => row.length), [149_997, 99_997])
  assert.throws(() => measure([first, { ...second, text: second.text + 'X' }], 'utf8_bytes', false), error =>
    error instanceof CountCapacityError && error.area === 'text' && error.row === 1)
})

test('FIX01 R03 / NFR-04-AC01 rejects overlong limit inputs before BigInt', () => {
  const largest = '9'.repeat(32)
  assert.equal(scalar([entry('A', ' ' + largest + ' ')]).rows[0].remaining,
    99999999999999999999999999999998n)
  for (const raw of [largest + '0', ' '.repeat(64) + '9']) {
    assert.throws(() => scalar([entry('X'), entry('A', raw)]), error =>
      error instanceof CountCapacityError && error.area === 'limit' && error.row === 1)
  }
})

test('COM-02 matches the name, description and search terms', () => {
  for (const query of [tool.name, '掲載先ごと', '原稿チェック', '  ＵＴＦ－８  ']) {
    assert.equal(matchesTool(query), true)
  }
  assert.equal(matchesTool('該当しない語'), false)
})

test('D-01/D-02/E-02 layout validates width and keeps explicit empty after deletion', () => {
  const first = nextPanel(undefined, store, revision(0), [initialPlacement()])
  const moved = movePlacement(first.placements[0])
  assert.equal(moved.column, 2)
  assert.deepEqual(resizePlacement(moved), { id: tool.id, column: 1, width: 2 })
  assert.throws(() => nextPanel(first, store, revision(1), [moved, moved]), { code: 'scope' })
  assert.throws(() => nextPanel(first, store, revision(1), [{ ...moved, width: 2 }]), { code: 'scope' })
  const removed = nextPanel(first, store, revision(1), [])
  assert.equal(readPanel(removed).generation, 2)
  assert.deepEqual(readPanel(removed).placements, [])
  assert.throws(() => nextPanel(removed, store, revision(1), [moved]), { code: 'conflict' })
})

test('D-03/PNL-09 repairs only a known layout and checks generation during recovery', () => {
  const known = { version: 1, generation: 3, placements: 'damaged' }
  assert.throws(() => readPanel(known), { code: 'layout' })
  assert.equal(nextPanel(known, store, revision(3), [], true).generation, 4)
  assert.throws(() => nextPanel(known, store, revision(2), [], true), { code: 'conflict' })
  for (const unknown of [{ ...known, version: 2 }, { ...known, anotherArea: {} }, null]) {
    assert.throws(() => nextPanel(unknown, store, revision(3), [], true), error =>
      error instanceof PanelError && error.code === 'scope')
  }
})

test('FIX01 R02 / PNL-06-AC04 rejects the old store even at the same generation', () => {
  const replacement = 'synthetic-store-B'
  const old = nextPanel(undefined, store, revision(0), [initialPlacement()])
  const fresh = nextPanel(undefined, replacement, revision(0, replacement), [])
  assert.equal(old.generation, 1)
  assert.equal(fresh.generation, 1)
  assert.throws(() => nextPanel(undefined, replacement, revision(0), [initialPlacement()]), { code: 'conflict' })
  assert.throws(() => nextPanel(fresh, replacement, revision(1), old.placements), { code: 'conflict' })
  assert.throws(() => nextPanel({ ...fresh, placements: null }, replacement, revision(1), [], true), { code: 'conflict' })
  assert.deepEqual(nextPanel(fresh, replacement, revision(1, replacement), []).placements, [])
})

function fixture(fetchState) {
  const start = Date.UTC(2026, 11, 11, 0)
  let elapsed = 0
  const requests = []
  function response(body, headers = {}, status = 200) {
    return new Response(body, {
      status, headers: {
        'content-type': 'application/json', 'cache-control': 'no-store',
        date: new Date(start + elapsed).toUTCString(), ...headers,
      },
    })
  }
  const gate = new PublicationGate('preview', () => {}, (url, options) => {
    requests.push({ url, options })
    return fetchState(response)
  }, () => ({ wall: start + elapsed, elapsed }), () => String(requests.length + 1))
  return { gate, requests, advance: duration => { elapsed += duration } }
}

test('C-02 lease begins at request start and ends at 60,000 ms', async () => {
  let finish
  const { gate, requests, advance } = fixture(response => new Promise(resolve => {
    finish = () => resolve(response(publication(1)))
  }))
  const checking = gate.refresh()
  assert.equal(gate.status(), 'initial')
  advance(1000)
  finish()
  await checking
  advance(LEASE - 1001)
  assert.equal(gate.status(), 'allowed')
  advance(1)
  assert.equal(gate.status(), 'expired')
  assert.equal(requests[0].url, '/publication.json?request=1')
  assert.equal(requests[0].options.cache, 'no-store')
})

test('C-02 a late allow cannot override a newer stop or renew the lease', async () => {
  const responses = []
  const { gate } = fixture(response => new Promise(resolve => {
    responses.push(body => resolve(response(body)))
  }))
  const old = gate.refresh()
  const newer = gate.refresh()
  responses[1](publication(2, false))
  await newer
  responses[0](publication(1))
  await old
  assert.equal(gate.status(), 'stopped')
  const inconsistent = gate.refresh()
  responses[2](publication(2))
  await inconsistent
  assert.equal(gate.status(), 'failed')
  const explicitlyReopened = gate.refresh()
  responses[3](publication(3))
  await explicitlyReopened
  assert.equal(gate.status(), 'allowed')
})

test('C-02/C-03 stale headers, wrong channel or incompatible deployments fail closed', async () => {
  for (const makeResponse of [
    response => response(publication(1), { age: '1' }),
    response => response(publication(1), { date: 'Fri, 11 Dec 2026 00:00:11 GMT' }),
    response => response(publication(1, true, 'public')),
    response => response(publication(1, true, 'preview', ['incompatible'])),
    response => response('invalid JSON'),
    response => response('{}', {}, 503),
  ]) {
    const { gate } = fixture(makeResponse)
    await gate.refresh()
    assert.equal(gate.status(), 'failed')
  }
})

test('C-03 explicit invalidation and timeout reject a late response', async () => {
  let finish
  const { gate, advance, requests } = fixture(response => new Promise(resolve => {
    finish = () => resolve(response(publication(1)))
  }))
  let checking = gate.refresh()
  gate.invalidate()
  assert.equal(requests[0].options.signal.aborted, true)
  finish()
  await checking
  assert.equal(gate.status(), 'failed')
  checking = gate.refresh()
  advance(TIMEOUT)
  finish()
  await checking
  assert.equal(gate.status(), 'failed')
})

test('TCM-08 copy checks permission immediately before handoff and drops stale notices', async () => {
  let current = true
  let writes = 0
  const blocked = await copyCurrent('合成結果', () => current, () => ({
    get writeText() {
      current = false
      return async () => { writes++ }
    },
  }))
  assert.equal(blocked, 'stale')
  assert.equal(writes, 0)
  current = true
  const handedOff = await copyCurrent('合成結果', () => current, () => ({
    async writeText(text) {
      assert.equal(text, '合成結果')
      writes++
      current = false
    },
  }))
  assert.equal(handedOff, 'stale')
  assert.equal(writes, 1)
  assert.equal(await copyCurrent('', () => true, () => undefined), 'failed')
  assert.equal(await copyCurrent('合成', () => true, () => ({ async writeText() { throw Error() } })), 'failed')
  assert.equal(await copyCurrent('合成', () => true, () => ({ async writeText() {} })), 'copied')
})

test('A-02/C-05/F-02 delivery requires the matching state, version and access boundary', () => {
  const allowed = publication(1)
  assert.deepEqual(routeDecision(toolPath, 'preview', true, true, allowed), { status: 200, variant: 'enabled' })
  assert.equal(routeDecision(toolPath, 'preview', true, false, allowed).status, 403)
  assert.equal(routeDecision('/_astro/app.js', 'preview', false, true, allowed).status, 403)
  assert.equal(routeDecision(toolPath, 'public', true, false, publication(1, true, 'public')).status, 404)
  assert.equal(routeDecision('/tools/unknown/', 'preview', true, true, allowed).status, 404)
  assert.deepEqual(routeDecision('/sitemap.xml', 'preview', true, true, publication(2, false)), { status: 200, variant: 'closed' })
  assert.equal(routeDecision('/publication.json', 'preview', true, true, null).status, 503)
  assert.equal(routeDecision(toolPath, 'preview', true, true, publication(1, true, 'preview', ['incompatible'])).status, 404)
})
