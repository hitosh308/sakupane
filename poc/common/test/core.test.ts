import { afterEach, describe, expect, test, vi } from 'vitest'
import { measure } from '../src/lib/count'
import { BlobJob, type Completion } from '../src/lib/job'
import { LEASE, PublicationGate } from '../src/lib/state'
import { empty, erase, fields, keyFor, save, savedValue, validLayout } from '../src/lib/storage'
import { publication } from './server.mjs'

const epoch = Date.UTC(2026, 11, 10, 12)
function reply(value: unknown, options: { offset?: number; status?: number; headers?: Record<string, string> } = {}) {
  return new Response(JSON.stringify(value), {
    status: options.status ?? 200,
    headers: { date: new Date(epoch + (options.offset ?? 0)).toUTCString(),
      'cache-control': 'no-store', 'content-type': 'application/json', ...options.headers },
  })
}

function gateFixture() {
  let time = { wall: epoch, elapsed: 0 }
  const network = vi.fn<typeof fetch>()
  const gate = new PublicationGate('v2', () => {}, network, () => time)
  function at(offset: number, elapsed = offset) { time = { wall: epoch + offset, elapsed } }
  return { network, gate, at }
}

afterEach(() => vi.useRealTimers())

describe('C-02 / C-03 publication lease', () => {
  test('C-02.01 idle rejection; lease is based on request start, 59,999 ms vs 60,000 ms', async () => {
    const { network, gate, at } = gateFixture()
    expect(gate.status('poc-note')).toBe('initial')
    network.mockImplementationOnce(async () => {
      at(4_999)
      return reply(publication())
    })
    await gate.refresh()
    at(LEASE - 1)
    expect(gate.status('poc-note')).toBe('allowed')
    at(LEASE)
    expect(gate.status('poc-note')).toBe('expired')
    expect(network.mock.calls[0][0]).toMatch(/^\/publication\.json\?request=[\w-]+$/)
    expect(network.mock.calls[0][1]).toMatchObject({ cache: 'no-store', redirect: 'error' })
  })

  test('C-02.02 out-of-order older allow after newer stop is ignored, new revision reopens', async () => {
    const { network, gate } = gateFixture()
    let deliver!: (r: Response) => void
    network.mockImplementationOnce(() => new Promise(resolve => { deliver = resolve }))
      .mockResolvedValueOnce(reply(publication(2, ['poc-note'])))
      .mockResolvedValueOnce(reply(publication(3)))
    const old = gate.refresh()
    await gate.refresh()
    expect(gate.status('poc-note')).toBe('stopped')
    expect(gate.status('poc-todo')).toBe('allowed')
    deliver(reply(publication(1)))
    await old
    expect(gate.status('poc-note')).toBe('stopped')
    await gate.refresh()
    expect(gate.status('poc-note')).toBe('allowed')
  })

  test('C-02.03 identical body renews only on a distinct new request', async () => {
    const { network, gate, at } = gateFixture()
    network.mockResolvedValueOnce(reply(publication(4))).mockResolvedValueOnce(reply(publication(4), { offset: 15_000 }))
    await gate.refresh()
    at(15_000)
    await gate.refresh()
    at(60_000)
    expect(gate.status('poc-note')).toBe('allowed')
    at(75_000)
    expect(gate.status('poc-note')).toBe('expired')
    expect(network.mock.calls[0][0]).not.toEqual(network.mock.calls[1][0])
  })

  test.each([
    ['old revision', () => reply(publication(1))],
    ['same revision changed', () => reply(publication(2, ['poc-note']))],
    ['old date', () => reply(publication(2), { offset: -60_001 })],
    ['cached age', () => reply(publication(2), { headers: { age: '1' } })],
    ['no no-store', () => reply(publication(2), { headers: { 'cache-control': 'public' } })],
    ['format mismatch', () => reply({ ...publication(3), format: 99 })],
    ['application mismatch', () => reply(publication(3, [], ['v1']))],
    ['boolean type mismatch', () => reply({ ...publication(3), allow: { 'poc-note': 'true' } })],
  ])('C-02.04 reject %s without replacing observed revision', async (_, makeResponse) => {
    const { network, gate } = gateFixture()
    network.mockResolvedValueOnce(reply(publication(2))).mockResolvedValueOnce(makeResponse())
      .mockResolvedValueOnce(reply(publication(1)))
    await gate.refresh()
    expect(gate.status('poc-note')).toBe('allowed')
    await gate.refresh()
    expect(gate.status('poc-note')).toBe('failed')
    await gate.refresh()
    expect(gate.status('poc-note')).toBe('failed')
  })

  test('C-02.05 response at 5,000 ms is rejected even if the timeout callback was delayed', async () => {
    const { network, gate, at } = gateFixture()
    network.mockImplementationOnce(async () => {
      at(5_000)
      return reply(publication())
    })
    await gate.refresh()
    expect(gate.status('poc-note')).toBe('failed')
  })

  test('C-02.06 response from a request spanning an expired lease cannot extend it', async () => {
    const { network, gate, at } = gateFixture()
    network.mockResolvedValueOnce(reply(publication()))
    await gate.refresh()
    at(59_000)
    network.mockImplementationOnce(async () => {
      at(60_001)
      return reply(publication(), { offset: 59_000 })
    })
    await gate.refresh()
    expect(gate.status('poc-note')).toBe('failed')
  })

  // HTTP Date has whole-second precision. Move both browser clocks together.
  test.each([
    ['observed -2,268 ms', 2_268, 2_268, 0, 'allowed'],
    ['past boundary -10,000 ms', 10_000, 13_000, 0, 'allowed'],
    ['too far past -10,001 ms', 10_001, 13_001, 0, 'failed'],
    ['future within +9,000 ms', 0, 3_000, 12_000, 'allowed'],
    ['future boundary +10,000 ms', 0, 3_000, 13_000, 'allowed'],
    ['too far future +10,001 ms', 0, 2_999, 13_000, 'failed'],
  ] as const)('C-02.07 HTTP Date %s', async (_, requestAt, responseAt, dateAt, expected) => {
    const { network, gate, at } = gateFixture()
    at(requestAt)
    network.mockImplementationOnce(async () => {
      at(responseAt)
      return reply(publication(), { offset: dateAt })
    })
    await gate.refresh()
    expect(gate.status('poc-note')).toBe(expected)
  })

  test.each([401, 404, 503])('C-03.01 HTTP %s revokes an existing grant immediately', async code => {
    const { network, gate } = gateFixture()
    network.mockResolvedValueOnce(reply(publication())).mockResolvedValueOnce(reply({}, { status: code }))
      .mockResolvedValueOnce(reply(publication()))
    await gate.refresh()
    expect(gate.status('poc-note')).toBe('allowed')
    await gate.refresh()
    expect(gate.status('poc-note')).toBe('failed')
    await gate.refresh()
    expect(gate.status('poc-note')).toBe('allowed')
  })

  test.each([
    ['offline', () => Promise.reject(new Error('offline'))],
    ['broken JSON', () => Promise.resolve(new Response('{', { headers: {
      date: new Date(epoch).toUTCString(), 'content-type': 'application/json', 'cache-control': 'no-store',
    } }))],
  ])('C-03.02 %s denies every tool', async (_, fail) => {
    const { network, gate } = gateFixture()
    network.mockResolvedValueOnce(reply(publication())).mockImplementationOnce(fail)
    await gate.refresh()
    await gate.refresh()
    expect(gate.status('poc-note')).toBe('failed')
    expect(gate.status('poc-todo')).toBe('failed')
  })

  test('C-03.03 timeout aborts a pending request; its late response cannot grant', async () => {
    vi.useFakeTimers()
    const { network, gate, at } = gateFixture()
    network.mockResolvedValueOnce(reply(publication()))
    await gate.refresh()
    let deliver!: (r: Response) => void
    network.mockImplementationOnce(() => new Promise(resolve => { deliver = resolve }))
    const pending = gate.refresh()
    at(4_999)
    await vi.advanceTimersByTimeAsync(4_999)
    expect(gate.status('poc-note')).toBe('allowed')
    at(5_000)
    await vi.advanceTimersByTimeAsync(1)
    expect(network.mock.calls[1][1]?.signal?.aborted).toBe(true)
    expect(gate.status('poc-note')).toBe('failed')
    deliver(reply(publication()))
    await pending
    expect(gate.status('poc-note')).toBe('failed')
  })

  test.each([[-1, 100], [2_101, 100], [100, 2_101]])('C-03.04 clock mismatch (%i, %i) expires', async (wall, elapsed) => {
    const { network, gate, at } = gateFixture()
    network.mockResolvedValueOnce(reply(publication()))
    await gate.refresh()
    at(wall, elapsed)
    expect(gate.status('poc-note')).toBe('expired')
  })
})

test('E-01.S raw CR/CRLF and blank input remain intact; expected UTF-8 10 / 8', () => {
  const entries = [{ label: 'one', text: 'e\u0301\r\n😀\r ', limit: '12' }, { label: 'two', text: '', limit: '0' }]
  expect(measure(entries, true).rows.map(row => [row.length, row.remaining])).toEqual([[10, 2], [0, 0]])
  expect(measure(entries, true, false).rows[0].length).toBe(8)
  expect(entries[0].text).toBe('e\u0301\r\n😀\r ')
  expect(() => measure([{ label: 'one', text: '\uD800', limit: '1' }])).toThrow('E_TEXT')
})

test('D-01.S approved fields, distinct area keys and explicit erase', () => {
  const state = empty()
  expect(fields('poc-note', { title: 'N', body: 'body', dontSave: 'extra' } as never)).toEqual({ title: 'N', body: 'body' })
  expect(fields('poc-todo', { title: 'T', done: false, due: '2026-12-10', dontSave: 'extra' } as never))
    .toEqual({ title: 'T', done: false, due: '2026-12-10' })
  save(state, 'I', 'poc-note', { title: 'I', body: 'I' })
  save(state, 'P', 'poc-note', { title: 'P', body: 'P' })
  erase(state, 'I', 'poc-note')
  expect(savedValue(state, 'P', 'poc-note')).toEqual({ title: 'P', body: 'P' })
  expect(savedValue(state, 'I', 'poc-note')).toBeUndefined()
  expect(keyFor('P', 'poc-note')).toBe('P/poc-note')
  expect(() => save(state, 'P', 'poc-blob', { title: 'x', body: 'x' })).toThrow()
})

test.each([0, 3])('E-02.S reject out-of-bounds width %s and duplicate placement', size => {
  expect(validLayout({ version: 1, items: [{ id: 'poc-count', size: size as never }] })).toBe(false)
  expect(validLayout({ version: 1, items: [{ id: 'poc-count', size: 1 }, { id: 'poc-count', size: 2 }] })).toBe(false)
})

test.each(['before B', 'during B'])('E-04.S delayed completion from A %s leaves output empty then only B', async scenario => {
  const workers: { onmessage?: (e: { data: Completion }) => void; terminate: ReturnType<typeof vi.fn> }[] = []
  const outputs: Completion[] = []
  const active: boolean[] = []
  const job = new BlobJob(async () => {
    const worker = { terminate: vi.fn(), postMessage: vi.fn() }
    workers.push(worker)
    return worker as unknown as Worker
  }, () => true, (running, output) => { active.push(running); outputs.push(output) })
  await job.run('A')
  await job.run('A')
  expect(workers).toHaveLength(1)
  const stale = workers[0].onmessage!
  job.clear()
  expect(workers[0].terminate).toHaveBeenCalledTimes(1)
  if (scenario === 'during B') await job.run('B')
  stale({ data: { output: 'A', inputHash: 'A', outputHash: 'A' } })
  expect(outputs.filter(Boolean)).toEqual([])
  expect(active.at(-1)).toBe(scenario === 'during B')
  if (scenario === 'during B') expect(workers[1].terminate).not.toHaveBeenCalled()
  if (scenario === 'before B') await job.run('B')
  const result = { output: 'B', inputHash: 'B', outputHash: 'B' }
  workers[1].onmessage!({ data: result })
  expect(outputs.filter(Boolean)).toEqual([result])
  expect(active.at(-1)).toBe(false)
})
