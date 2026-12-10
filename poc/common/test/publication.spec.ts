import { readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { card, expect, fakeClock, fillTitle, ms, path, put, refresh, stop, storage, test } from './browser-fixture'
import { manifest, publication, sha } from './server.mjs'

const variant = (name: string) => resolve('evidence', name)
const original = resolve('dist')
const note = 'poc-note'

test('A-02.2 independent same-origin status, direct entry and blocked work paths', async ({ page, request, local }) => {
  for (const url of ['/', '/catalog/', '/panel/', path('poc-count'), path(note), path('poc-todo'), path('poc-blob')]) {
    const response = await request.get(local.url + url)
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toContain('text/html')
  }
  await page.goto(local.url)
  await page.getByRole('link', { name: 'ツールを探す' }).click()
  await page.getByRole('link', { name: '文字数計測' }).click()
  await expect(card(page, 'poc-count').getByRole('button', { name: '計測' })).toBeVisible()
  const state = await request.get(local.url + '/publication.json')
  expect(state.status()).toBe(200)
  expect(state.headers()['cache-control']).toBe('no-store')
  expect(state.headers()['content-type']).toBe('application/json')
  expect(await state.json()).toEqual(publication(1))
  for (const url of ['/fixtures/guard', '/guard', '/publication.next.json', '/test/server.mjs', '/.git/config']) {
    expect((await request.get(local.url + url)).status()).toBe(404)
  }
})

test('A-03.1 refuse bad path and manifest before closing; interruption stays closed until rollback', async ({ request, local }, info) => {
  const v1 = variant('v1-stop')
  const v2 = variant('v2-stop')
  const expected = await manifest(v2)
  const stateHash = sha(await local.state())
  const other = await readFile(join(local.siblings, 'untouched'), 'utf8')
  await expect(local.switchTo(join(local.root, 'live'), expected)).rejects.toThrow('candidate path')
  await expect(local.switchTo(v2, { ...expected, 'index.html': 'invalid' })).rejects.toThrow('candidate hashes')
  expect(await readFile(local.guard, 'utf8')).toBe('open')
  await local.switchTo(v2, expected, { interrupt: true })
  for (const url of ['/', '/catalog/', '/sitemap.xml', '/publication.json', ...Object.keys(expected).filter(s => s.endsWith('.js')).map(s => '/' + s)]) {
    expect((await request.get(local.url + url)).status()).toBe(503)
  }
  const baseline = await manifest(v1)
  await local.switchTo(v1, baseline)
  const restored = await request.get(local.url + '/')
  expect(restored.status()).toBe(200)
  expect(sha(await restored.body())).toBe(baseline['index.html'])
  await local.switchTo(v2, expected)
  expect(sha(await (await request.get(local.url + '/')).body())).toBe(expected['index.html'])
  expect(sha(await local.state())).toBe(stateHash)
  expect(await readFile(join(local.siblings, 'untouched'), 'utf8')).toBe(other)
  info.annotations.push({ type: 'state SHA-256', description: stateHash })
  info.annotations.push({ type: 'HTML V1 / V2 SHA-256', description: baseline['index.html'] + ' / ' + expected['index.html'] })
})

test('C-01.1 concurrent old/new complete body, interrupted rename, separate fresh browser session', async ({ request, page, browser, local }, info) => {
  const old = await local.state()
  const newer = publication(2, [note])
  let started!: () => void
  let resume!: () => void
  const readStarted = new Promise<void>(resolve => { started = resolve })
  const ready = new Promise<void>(resolve => { resume = resolve })
  local.setResponder((_req, _res, send, body) => {
    started()
    void ready.then(() => send(200, body, { 'Content-Type': 'application/json' }))
  })
  const oldRequest = request.get(local.url + '/publication.json?inflight')
  await readStarted
  await local.publish(newer, { interrupt: true })
  expect(await local.state()).toEqual(old)
  expect((await request.get(local.url + '/publication.next.json')).status()).toBe(404)
  await local.publish(newer)
  local.setResponder(undefined)
  const response = await request.get(local.url + '/publication.json')
  const current = await response.body()
  expect(JSON.parse(current.toString())).toEqual(newer)
  resume()
  expect(await (await oldRequest).body()).toEqual(old)
  expect(response.headers()['cache-control']).toBe('no-store')
  await page.goto(local.url + path(note))
  await expect(card(page, note).getByText(/stopped/)).toBeVisible()
  const fresh = await browser.newContext()
  try {
    const newPage = await fresh.newPage()
    await newPage.goto(local.url + path(note))
    await expect(card(newPage, note).getByText(/stopped/)).toBeVisible()
  } finally { await fresh.close() }
  info.annotations.push({ type: 'rev 1 / rev 2 SHA-256', description: sha(old) + ' / ' + sha(current) })
})

test('C-03.05 history restoration, hidden resume and online require a new valid response', async ({ page, context, local }) => {
  await page.goto(local.url + path(note))
  await expect(card(page, note).getByLabel('タイトル')).toBeVisible()
  await fillTitle(page, note, 'RESUME-PROBE')
  await context.setOffline(true)
  await expect(card(page, note).getByText(/failed/)).toBeVisible()
  await context.setOffline(false)
  await expect(card(page, note).getByLabel('タイトル')).toHaveValue('')
  await page.getByRole('link', { name: 'トップ' }).click()
  local.setResponder((_req, _res, send) => send(401, 'synthetic'))
  await page.goBack()
  await expect(card(page, note).getByText(/failed/)).toBeVisible()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  local.setResponder((_req, _res, send, body) => {
    void pending.then(() => send(200, body, { 'Content-Type': 'application/json' }))
  })
  await page.evaluate(() => {
    let visible = false
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible ? 'visible' : 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    visible = true
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(card(page, note).getByLabel('タイトル')).toHaveCount(0)
  release()
  await expect(card(page, note).getByLabel('タイトル')).toHaveValue('')
})

test('C-03.06 real initial request in flight denies operations and clock jump revokes current permit', async ({ page, local }) => {
  await fakeClock(page)
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  local.setResponder((_req, _res, send, body) => {
    void pending.then(() => send(200, body, { 'Content-Type': 'application/json' }))
  })
  await page.goto(local.url + path(note))
  await expect(card(page, note).getByText(/initial/)).toBeVisible()
  await expect(card(page, note).getByRole('button', { name: '明示保存' })).toHaveCount(0)
  release()
  await expect(card(page, note).getByLabel('タイトル')).toBeVisible()
  await ms(page, -6000)
  await expect(card(page, note).getByText(/expired/)).toBeVisible()
})

test('C-03.07 visible tab starts its next poll at about 15 seconds', async ({ page, local }, info) => {
  const times: number[] = []
  local.setResponder((_req, _res, send, body) => {
    times.push(performance.now())
    send(200, body, { 'Content-Type': 'application/json' })
  })
  await page.goto(local.url + path(note))
  await expect(card(page, note).getByLabel('タイトル')).toBeVisible()
  const last = times.at(-1)!
  const initial = times.length
  await local.publish(publication(2, [note]))
  await expect(card(page, note).getByText(/stopped/)).toBeVisible({ timeout: 18_000 })
  expect(times).toHaveLength(initial + 1)
  const interval = Math.round(times.at(-1)! - last)
  expect(interval).toBeGreaterThanOrEqual(14_900)
  expect(interval).toBeLessThan(18_000)
  info.annotations.push({ type: 'poll interval (ms)', description: String(interval) })
})

const boundaries = ['edit/save', 'automatic', 'in progress', 'before completion', 'before copy', 'before download'] as const
for (const surface of ['I', 'P'] as const) {
  for (const condition of ['停止判明', '期限切れ', '確認失敗'] as const) {
    for (const boundary of boundaries) {
      test('C-04 ' + surface + ' / ' + condition + ' / ' + boundary, async ({ page, local }) => {
        const id = boundary === 'edit/save' ? note : (boundary === 'automatic' || boundary === 'before copy') ? 'poc-count' : 'poc-blob'
        await fakeClock(page)
        if (boundary === 'before completion') {
          await page.addInitScript(() => {
            const NativeWorker = Worker
            window.Worker = class extends NativeWorker {
              set onmessage(handler) {
                super.onmessage = event => {
                  Reflect.set(window, 'pocTestDeliver', () => handler?.call(this, event))
                }
              }
            }
          })
        }
        await page.goto(local.url + (surface === 'P' ? '/panel/' : path(id)))
        const target = card(page, id)
        if (boundary === 'edit/save') {
          await put(page, id, 'C04-STORED')
          await fillTitle(page, id, 'C04-DRAFT')
        } else if (boundary === 'automatic' || boundary === 'before copy') {
          if (boundary === 'automatic') await target.getByLabel('自動計算').check()
          await target.getByRole('group', { name: '見出し' }).getByLabel('本文').fill('猫😀')
          if (boundary === 'before copy') {
            await target.getByRole('button', { name: '計測' }).click()
            await expect(target.getByRole('button', { name: 'コピー' })).toBeEnabled()
          }
          await expect(target.getByText(/見出し 2/)).toBeVisible()
        } else {
          await target.getByRole('button', { name: '処理', exact: true }).click()
          if (boundary === 'before completion') {
            await page.waitForFunction(() => typeof Reflect.get(window, 'pocTestDeliver') === 'function')
          }
          if (boundary === 'before download') await expect(target.getByRole('link', { name: '結果の取得' })).toBeVisible()
          else await expect(target.getByText('処理中', { exact: true })).toBeVisible()
        }
        const before = await storage(page)
        await stop(local, [page], condition, [id])
        await expect(target.getByText(/利用不可/)).toBeVisible()
        if (boundary === 'before completion') {
          await page.evaluate(() => Reflect.get(window, 'pocTestDeliver')())
        }
        await expect(target.getByLabel('タイトル')).toHaveCount(0)
        await expect(target.getByRole('button', { name: /明示保存|計測|コピー|^処理$/ })).toHaveCount(0)
        await expect(target.getByRole('link', { name: '結果の取得' })).toHaveCount(0)
        await expect(target).not.toContainText(/C04-|SHA-256|見出し 2/)
        expect(await storage(page)).toEqual(before)
      })
    }
  }
}

test('C-05 / F-02 actual compatible V2 to V1 reversal preserves rev, stopped tabs, whitelist and SEO', async ({ page, context, request, local }, info) => {
  await page.goto(local.url + path(note))
  await put(page, note, 'PRE-ROLLBACK')
  const saved = await storage(page)
  const oldAssets = (await page.locator('script[src]').evaluateAll(tags => tags.map(tag => tag.getAttribute('src')))).filter(Boolean)
  await local.publish(publication(7, [note]))
  await refresh(page)
  await expect(card(page, note).getByText(/stopped/)).toBeVisible()
  const v2 = variant('v2-stop')
  const v1 = variant('v1-stop')
  const stateHash = sha(await local.state())
  await local.switchTo(v2, await manifest(v2))
  const v2Body = await (await request.get(local.url + '/')).body()
  await local.switchTo(v1, await manifest(v1))
  const v1Body = await (await request.get(local.url + '/')).body()
  expect(sha(v1Body)).not.toBe(sha(v2Body))
  expect(v1Body.toString()).toContain('data-version="v1"')
  expect(sha(await local.state())).toBe(stateHash)
  expect((await request.get(local.url + '/')).status()).toBe(200)
  expect(oldAssets.length).toBeGreaterThan(0)
  for (const asset of oldAssets) expect((await request.get(local.url + asset)).status()).toBe(404)
  // Replay V2's cached HTML against the recovered V1 asset tree.
  const cold = await context.newPage()
  await cold.route(local.url + path(note), async route => route.fulfill({
    status: 200, contentType: 'text/html',
    body: await readFile(resolve('dist/tools/poc-note/index.html'), 'utf8'),
  }))
  await cold.goto(local.url + path(note))
  await expect(cold.getByRole('button', { name: '明示保存' })).toHaveCount(0)
  await cold.close()
  const fresh = await context.newPage()
  await fresh.goto(local.url + path(note))
  await expect(fresh.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex')
  await expect(fresh.getByRole('link', { name: '消去専用ページ' })).toBeVisible()
  await refresh(page)
  await expect(card(page, note).getByText(/stopped/)).toBeVisible()
  await expect(card(page, note).getByLabel('タイトル')).toHaveCount(0)
  expect(await storage(page)).toEqual(saved)
  await fresh.getByRole('link', { name: '消去専用ページ' }).click()
  await expect(card(fresh, note).getByRole('button', { name: 'この面の保存内容を消去' })).toBeVisible()
  expect((await (await request.get(local.url + '/sitemap.xml')).text())).not.toContain(path(note))
  expect((await (await request.get(local.url + '/catalog/')).text())).not.toContain(path(note))
  const incompatible = publication(8, [note], ['v2'])
  await local.publish(incompatible)
  const beforeRefusal = sha(await local.state())
  await expect(local.switchTo(v1, await manifest(v1))).rejects.toThrow('incompatible')
  expect((await request.get(local.url + '/')).status()).toBe(503)
  expect(await readFile(local.guard, 'utf8')).toBe('closed')
  expect(sha(await local.state())).toBe(beforeRefusal)
  info.annotations.push({ type: 'rev 7 state SHA-256', description: stateHash })
  info.annotations.push({ type: 'HTML V2 / V1 SHA-256', description: sha(v2Body) + ' / ' + sha(v1Body) })
})

test('C-05.2 old and unknown saved format stay in place after actual recovery until explicitly erased', async ({ page, local }) => {
  const v1 = variant('v1-stop')
  await page.goto(local.url + path('poc-todo'))
  await put(page, 'poc-todo', 'KNOWN')
  const known = await storage(page)
  const unknown = await storage(page, { data: { ...known.data, 'I/poc-todo': { version: 99, value: {} } } } as never)
  await local.publish(publication(7, [note]))
  await local.switchTo(v1, await manifest(v1))
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('未対応')
  expect(await storage(page)).toEqual(unknown)
  expect(await manifest(original)).toBeTruthy()
})
