import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { breakWrite, card, confirm, controlledPolling, expect, fakeClock, fillTitle, ms, path, poll, put, stop, storage, test } from './browser-fixture'
import { manifest, publication, sha } from './server.mjs'

const note = 'poc-note'
const count = 'poc-count'
const todo = 'poc-todo'
const open = resolve('dist')
const stopped = resolve('evidence/v2-stop')
const rollback = resolve('evidence/v1-stop')
const stopReasons = { 停止判明: 'stopped', 期限切れ: 'expired', 確認失敗: 'failed' } as const
const saved = (title: string) => ({ version: 1 as const, value: { title, body: title + ' body' } })

for (const surface of ['I', 'P'] as const) {
  test('R01 C-04 ' + surface + ' synthetic commit failure after handoff rolls back without replay', async ({ page, local }, info) => {
    await fakeClock(page)
    await controlledPolling(page)
    await page.goto(local.url + (surface === 'I' ? path(note) : '/panel/'))
    if (surface === 'P') await expect(page.getByText('初期配置を保存しました')).toBeVisible()
    await put(page, note, 'OLD')
    const before = await storage(page)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await fillTitle(page, note, 'DRAFT')
    await page.evaluate(() => {
      const commit = IDBTransaction.prototype.commit
      IDBTransaction.prototype.commit = function () {
        IDBTransaction.prototype.commit = commit
        const order = ['synthetic handoff']
        Reflect.set(window, 'pocCommitFailure', order)
        this.addEventListener('abort', () => order.push('native abort'))
        // Keep real IndexedDB open for an injected terminal failure. JS cannot abort
        // a transaction in native committing state, so this case uses a commit shim.
        this.objectStore('local').get('synthetic-keep-alive')
        queueMicrotask(() => {
          Reflect.set(window, 'pocTestTimeOffset', 60_001)
          order.push('expired')
          this.abort()
        })
      }
    })
    await card(page, note).getByRole('button', { name: '明示保存' }).click()
    await expect(card(page, note).getByText(/expired/)).toBeVisible()
    const order = ['synthetic handoff', 'expired', 'native abort']
    await expect.poll(() => page.evaluate(() => Reflect.get(window, 'pocCommitFailure'))).toEqual(order)
    info.annotations.push({ type: 'synthetic IndexedDB terminal failure', description: JSON.stringify(order) })
    expect(await storage(page)).toEqual(before)
    await expect(card(page, note).getByLabel('タイトル')).toHaveCount(0)
    await expect(page.getByText('保存しました', { exact: true })).toHaveCount(0)
    await local.publish(publication(2))
    await ms(page, 0)
    await poll(page)
    await expect(card(page, note).getByLabel('タイトル')).toHaveValue('DRAFT')
    await expect(card(page, note).getByText(/現在の入力は未保存/)).toBeVisible()
    await expect(page.getByText('保存しました', { exact: true })).toHaveCount(0)
    expect(await storage(page)).toEqual(before)
    expect(errors).toEqual([])
    await put(page, note, 'EXPLICIT-RETRY')
    const after = await storage(page)
    expect(after.generation).toBe(before.generation + 1)
    expect(after.data[surface + '/' + note].value.title).toBe('EXPLICIT-RETRY')
  })

  test('R01 N01 D-03 ' + surface + ' external abort at put success is handled once', async ({ page, local }) => {
    await page.goto(local.url + (surface === 'I' ? path(note) : '/panel/'))
    if (surface === 'P') await expect(page.getByText('初期配置を保存しました')).toBeVisible()
    await put(page, note, 'OLD')
    const before = await storage(page)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await fillTitle(page, note, 'DRAFT')
    await breakWrite(page, 'abort')
    await card(page, note).getByRole('button', { name: '明示保存' }).click()
    await expect(page.getByText('保存処理が中断されました。未保存です。', { exact: true })).toHaveCount(1)
    await expect(page.getByText('保存しました', { exact: true })).toHaveCount(0)
    expect(await storage(page)).toEqual(before)
    await put(page, note, 'EXPLICIT-RETRY')
    expect((await storage(page)).generation).toBe(before.generation + 1)
    expect(errors).toEqual([])
  })

  for (const [condition, reason] of Object.entries(stopReasons) as [keyof typeof stopReasons, string][]) {
    for (const outcome of ['resolve', 'reject']) {
      test('R02 C-04 ' + surface + ' ' + reason + ' after Clipboard handoff / ' + outcome, async ({ page, local }) => {
        await fakeClock(page)
        await controlledPolling(page)
        await page.addInitScript(() => {
          const calls: string[] = []
          Reflect.set(window, 'pocAsyncClipboard', calls)
          Object.defineProperty(navigator.clipboard, 'writeText', { value: (payload: string) => {
            calls.push(payload)
            if (calls.length !== 1) return Promise.resolve()
            return new Promise<void>((resolve, reject) => {
              Reflect.set(window, 'pocFinishClipboard', (ok: boolean) => {
                if (ok) resolve()
                else reject(new DOMException('synthetic refusal', 'NotAllowedError'))
              })
            })
          } })
        })
        await page.goto(local.url + (surface === 'I' ? path(count) : '/panel/'))
        const tool = card(page, count)
        const field = tool.getByRole('group', { name: '見出し' }).getByLabel('本文')
        const copy = tool.getByRole('button', { name: 'コピー' })
        const calls = () => page.evaluate(() => Reflect.get(window, 'pocAsyncClipboard') as string[])
        await field.fill('猫😀')
        await tool.getByRole('button', { name: '計測' }).click()
        await copy.click()
        await copy.click()
        expect((await calls()).map(payload => JSON.parse(payload).rows[0].length)).toEqual([2])
        await expect(tool.getByText('コピーしました', { exact: true })).toHaveCount(0)
        await stop(local, [page], condition, [count])
        await expect(tool.getByText('利用不可（' + reason + '）')).toBeVisible()
        await expect(copy).toHaveCount(0)

        // Exercise both settling on the stopped screen and clearing an old completion
        // after a new result becomes available in a new permission epoch.
        if (outcome === 'resolve') {
          await page.evaluate(() => Reflect.get(window, 'pocFinishClipboard')(true))
          await expect(tool.getByText(/コピーしました|コピーできません/)).toHaveCount(0)
        }
        local.setResponder(undefined)
        await local.publish(publication(3))
        await ms(page, 0)
        await poll(page)
        await expect(copy).toBeDisabled()
        await expect(tool.getByText(/コピーしました|コピーできません/)).toHaveCount(0)
        expect(await calls()).toHaveLength(1)
        await field.fill('ABC')
        await tool.getByRole('button', { name: '計測' }).click()
        if (outcome === 'reject') {
          await copy.click()
          expect(await calls()).toHaveLength(1)
          await page.evaluate(() => Reflect.get(window, 'pocFinishClipboard')(false))
          await expect(tool.getByText(/コピーしました|コピーできません/)).toHaveCount(0)
        }
        await copy.click()
        await expect(tool.getByText('コピーしました', { exact: true })).toBeVisible()
        expect((await calls()).map(payload => JSON.parse(payload).rows[0].length)).toEqual([2, 3])
      })
    }
  }

  test('R02 C-04 ' + surface + ' expiry after Blob URL creation revokes before download', async ({ page, local }) => {
    await fakeClock(page)
    await page.addInitScript(() => {
      const create = URL.createObjectURL.bind(URL)
      const revoke = URL.revokeObjectURL.bind(URL)
      const resources = { created: 0, revoked: 0 }
      Reflect.set(window, 'pocDownloadBoundary', resources)
      URL.createObjectURL = value => {
        const url = create(value)
        resources.created++
        Reflect.set(window, 'pocTestTimeOffset', 60_001)
        return url
      }
      URL.revokeObjectURL = url => { resources.revoked++; revoke(url) }
    })
    const downloads: string[] = []
    page.on('download', download => downloads.push(download.suggestedFilename()))
    await page.goto(local.url + (surface === 'I' ? path('poc-blob') : '/panel/'))
    const tool = card(page, 'poc-blob')
    await tool.getByRole('button', { name: '処理', exact: true }).click()
    await tool.getByRole('link', { name: '結果の取得' }).click()
    await expect(tool.getByText(/expired/)).toBeVisible()
    await expect.poll(() => page.evaluate(() => Reflect.get(window, 'pocDownloadBoundary')))
      .toEqual({ created: 1, revoked: 1 })
    await expect(tool.getByRole('link', { name: '結果の取得' })).toHaveCount(0)
    expect(downloads).toEqual([])
  })
}

for (const mode of ['unavailable', 'denied']) {
  test('R02 C-04 Async Clipboard ' + mode + ' is a safe failure without fallback', async ({ page, local }) => {
    await page.addInitScript(mode => {
      const calls = { legacy: 0, denied: 0 }
      Reflect.set(window, 'pocCopyFailure', calls)
      document.execCommand = () => { calls.legacy++; return true }
      Object.defineProperty(navigator.clipboard, 'writeText', { value: mode === 'denied' ? async () => {
        calls.denied++
        throw new DOMException('synthetic refusal', 'NotAllowedError')
      } : undefined })
    }, mode)
    await page.goto(local.url + path(count))
    const tool = card(page, count)
    await tool.getByRole('group', { name: '見出し' }).getByLabel('本文').fill('ABC')
    await tool.getByRole('button', { name: '計測' }).click()
    await tool.getByRole('button', { name: 'コピー' }).click()
    await expect(tool.getByText(/コピーできません.*結果を選択してコピーしてください/)).toBeVisible()
    await expect(tool.getByText('コピーしました', { exact: true })).toHaveCount(0)
    await expect(tool.getByText(/見出し 3/)).toBeVisible()
    expect(await page.evaluate(() => Reflect.get(window, 'pocCopyFailure')))
      .toEqual({ legacy: 0, denied: mode === 'denied' ? 1 : 0 })
  })
}

test('R02 C-04 a native download handed off before expiry may finish once', async ({ page, local }) => {
  await fakeClock(page)
  await page.addInitScript(() => {
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      click.call(this)
      if (this.download) Reflect.set(window, 'pocTestTimeOffset', 60_001)
    }
  })
  const downloads: string[] = []
  page.on('download', download => downloads.push(download.suggestedFilename()))
  await page.goto(local.url + path('poc-blob'))
  const tool = card(page, 'poc-blob')
  await tool.getByRole('button', { name: '処理', exact: true }).click()
  const received = page.waitForEvent('download')
  await tool.getByRole('link', { name: '結果の取得' }).click()
  const download = await received
  await expect(tool.getByText(/expired/)).toBeVisible()
  await expect(tool.getByRole('link', { name: '結果の取得' })).toHaveCount(0)
  expect(await readFile((await download.path())!, 'utf8')).toBe('poc:poc_source_alpha')
  expect(downloads).toEqual(['poc-result.txt'])
})

test('R03 N02 C-05 F-02 serialized updates publish a matching state and projection at each revision', async ({ local, request }, info) => {
  const firstReady = Promise.withResolvers<void>()
  const firstResume = Promise.withResolvers<void>()
  const secondReady = Promise.withResolvers<void>()
  const secondResume = Promise.withResolvers<void>()
  const old = await local.state()
  const sibling = await readFile(join(local.siblings, 'untouched'))
  const [stopHashes, openHashes] = await Promise.all([manifest(stopped), manifest(open)])
  const firstState = publication(7, [note])
  const secondState = publication(8)
  const first = local.publishAndSwitch(firstState, stopped, stopHashes, {
    beforeCommit: () => { firstReady.resolve(); return firstResume.promise },
  })
  const assertProjection = async (state: object, stopped: boolean, hashes) => {
    expect(sha(await local.state())).toBe(sha(JSON.stringify(state)))
    expect(await readFile(local.guard, 'utf8')).toBe('open')
    const results = await Promise.all(['/', '/catalog/', '/sitemap.xml', path(note), '/erase/poc-note/']
      .map(url => request.get(local.url + url)))
    expect(results.map(response => response.status())).toEqual([200, 200, 200, 200, 200])
    expect(sha(await results[0].body())).toBe(hashes['index.html'])
    expect((await results[1].text()).includes(path(note))).toBe(!stopped)
    expect((await results[2].text()).includes(path(note))).toBe(!stopped)
    expect((await results[3].text()).includes('name="robots" content="noindex"')).toBe(stopped)
    expect((await results[3].text()).includes('href="/erase/poc-note/"')).toBe(stopped)
    expect(await results[4].text()).toContain('data-id="poc-note" data-page="erase"')
  }
  try {
    await firstReady.promise
    const second = local.publishAndSwitch(secondState, open, openHashes, {
      beforeCommit: () => { secondReady.resolve(); return secondResume.promise },
    })
    // A staged state file is not live or served, and the second mutation is queued.
    const temps = (await readdir(local.fixtures)).filter(file => /^publication-/.test(file))
    expect(temps).toHaveLength(1)
    expect(await local.state()).toEqual(old)
    expect((await request.get(local.url + '/' + temps[0])).status()).toBe(404)
    firstResume.resolve()
    await first
    await secondReady.promise
    const laterTemp = (await readdir(local.fixtures)).find(file => /^publication-/.test(file))
    expect(laterTemp).toBeTruthy()
    expect(laterTemp).not.toBe(temps[0])
    await assertProjection(firstState, true, stopHashes)
    secondResume.resolve()
    await second
    await assertProjection(secondState, false, openHashes)
    await expect(local.publishAndSwitch(firstState, stopped, stopHashes)).rejects.toThrow('publication revision')
    await assertProjection(secondState, false, openHashes)
    expect(await readFile(join(local.siblings, 'untouched'))).toEqual(sibling)
    info.annotations.push({ type: 'successive publication SHA-256', description:
      [firstState, secondState].map(value => sha(JSON.stringify(value))).join(' / ') })
  } finally {
    firstResume.resolve()
    secondResume.resolve()
  }
})

test('R03 N02 C-05 F-02 recovery excludes concurrent update and interruption retains the prior pair', async ({ local, request }) => {
  const stopHashes = await manifest(stopped)
  const rollbackHashes = await manifest(rollback)
  const openHashes = await manifest(open)
  await local.publishAndSwitch(publication(7, [note]), stopped, stopHashes)
  const prior = await local.state()
  await local.publishAndSwitch(publication(8), open, openHashes, { interrupt: true })
  expect(await local.state()).toEqual(prior)
  expect(sha(await (await request.get(local.url + '/')).body())).toBe(stopHashes['index.html'])
  const staged = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const recover = local.switchTo(rollback, rollbackHashes, { interrupt: true, beforeCommit: () => {
    staged.resolve()
    return release.promise
  } })
  try {
    await staged.promise
    const update = expect(local.publishAndSwitch(publication(8), open, openHashes))
      .rejects.toThrow('publication changed during update')
    expect((await request.get(local.url + '/')).status()).toBe(503)
    expect((await request.get(local.url + '/publication.json')).status()).toBe(503)
    release.resolve()
    await Promise.all([recover, update])
    expect(await local.state()).toEqual(prior)
    expect(await readFile(local.guard, 'utf8')).toBe('closed')
    await local.switchTo(rollback, rollbackHashes)
    expect(await local.state()).toEqual(prior)
    expect(sha(await (await request.get(local.url + '/')).body())).toBe(rollbackHashes['index.html'])
    expect(await (await request.get(local.url + '/sitemap.xml')).text()).not.toContain(path(note))
    expect(await readFile(join(local.siblings, 'untouched'), 'utf8')).toBe('independent')
  } finally {
    release.resolve()
  }
})

for (const fault of ['tool ID', 'mount version', 'screen type', 'erase link', 'app asset']) {
  test('R03 N03 C-05 D-04 F-02 rejects an incorrect ' + fault + ' before use', async ({ page, local, request }) => {
    await page.goto(local.url + path(note))
    await put(page, note, 'INDIVIDUAL-NOTE')
    const before = await storage(page, { data: {
      'I/poc-note': saved('INDIVIDUAL-NOTE'),
      'P/poc-note': saved('PANEL-NOTE'),
      'I/poc-todo': { version: 1, value: { title: 'OTHER-TODO', done: false, due: '' } },
    } })
    const dir = await mkdtemp(join(tmpdir(), 'poc-invalid-projection-'))
    try {
      await cp(rollback, dir, { recursive: true })
      const file = join(dir, fault === 'erase link' ? 'tools/poc-note/index.html' : 'erase/poc-note/index.html')
      const original = await readFile(file, 'utf8')
      const changed = fault === 'tool ID' ? original.replace('data-id="poc-note"', 'data-id="poc-todo"')
        : fault === 'mount version' ? original.replace('data-page="erase" data-version="v1"', 'data-page="erase" data-version="v2"')
        : fault === 'screen type' ? original.replace('data-page="erase"', 'data-page="tool"')
        : fault === 'erase link' ? original.replace('href="/erase/poc-note/"', 'href="/erase/poc-todo/"')
        : original.replace(/(<script[^>]+src=")[^"]+/, '$1/_astro/missing.js')
      expect(changed).not.toBe(original)
      await writeFile(file, changed)
      const state = await local.state()
      await expect(local.publishAndSwitch(publication(7, [note]), dir, await manifest(dir)))
        .rejects.toThrow(/publication projection/)
      expect(await local.state()).toEqual(state)
      expect(await storage(page)).toEqual(before)
      expect((await request.get(local.url + '/')).status()).toBe(200)
      await local.publishAndSwitch(publication(7, [note]), rollback, await manifest(rollback))
      await page.goto(local.url + path(note))
      await page.getByRole('link', { name: '消去専用ページ' }).click()
      await card(page, note).getByRole('button', { name: 'この面の保存内容を消去' }).click()
      await confirm(page).getByRole('button', { name: '消去を確定' }).click()
      await expect(page.getByText('消去しました', { exact: true })).toBeVisible()
      const after = await storage(page)
      expect(after.generation).toBe(before.generation + 1)
      expect(after.data).toEqual({
        'P/poc-note': before.data['P/poc-note'],
        'I/poc-todo': before.data['I/poc-todo'],
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
}

for (const invalidKey of ['poc-note', 'Q/poc-note', 'I/', 'I/poc-unknown', 'I/poc-note/extra']) {
  test('R05 N04 D-03 malformed key cannot give a scoped success / ' + invalidKey, async ({ page, local }) => {
    await page.goto(local.url + path(note))
    await put(page, note, 'TARGET')
    const before = await storage(page, {
      data: { 'I/poc-note': saved('TARGET'), 'P/poc-note': saved('OTHER-SURFACE') },
      pending: [null, 'I/poc-note', invalidKey],
    })
    await page.reload()
    await card(page, note).getByRole('button', { name: 'この面の保存内容を消去' }).click()
    await confirm(page).getByRole('button', { name: '消去を確定' }).click()
    await expect(page.getByText(/対象の保存内容が残っている可能性があります/)).toBeVisible()
    await expect(page.getByText('消去しました', { exact: true })).toHaveCount(0)
    expect(await storage(page)).toEqual(before)
    await storage(page, { pending: [null, 'I/poc-note'] })
    await page.reload()
    await card(page, note).getByRole('button', { name: 'この面の保存内容を消去' }).click()
    await confirm(page).getByRole('button', { name: '消去を確定' }).click()
    await expect(page.getByText('消去しました', { exact: true })).toBeVisible()
    expect(await storage(page)).toEqual({ ...before, generation: before.generation + 1,
      data: { 'P/poc-note': before.data['P/poc-note'] }, pending: [null] })
    await page.reload()
    await expect(card(page, note).getByLabel('タイトル')).toHaveValue('')
  })
}

for (const route of [path(note), '/panel/', '/erase/poc-note/']) {
  test('R06 N05 E-02 keyboard erase retry returns to the retained erase control / ' + route, async ({ page, local }) => {
    await page.goto(local.url + route)
    const remove = card(page, note).getByRole('button', { name: 'この面の保存内容を消去' })
    await expect(remove).toBeEnabled()
    await remove.focus()
    await page.keyboard.press('Enter')
    await expect(confirm(page).getByRole('button', { name: '取消' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(remove).toBeFocused()
    await breakWrite(page, 'abort')
    await page.keyboard.press('Enter')
    await expect(confirm(page).getByRole('button', { name: '取消' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(confirm(page).getByRole('button', { name: '消去を確定' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: '消去を再試行' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(confirm(page).getByRole('button', { name: '取消' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(confirm(page).getByRole('button', { name: '消去を確定' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByText('消去しました', { exact: true })).toBeVisible()
    await expect(remove).toBeFocused()
    expect(await remove.evaluate(node => getComputedStyle(node).outlineStyle)).toBe('solid')
  })
}
