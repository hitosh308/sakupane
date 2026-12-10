import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { breakWrite, card, confirm, controlledPolling, expect, fakeClock, fillTitle, ms, path, poll, put, refresh, stop, storage, test } from './browser-fixture'
import { manifest, publication } from './server.mjs'

const note = 'poc-note'

test('R01 C-04 preserves value and generation when lease expires after IDB put', async ({ page, local }) => {
  await fakeClock(page)
  await page.goto(local.url + path(note))
  await put(page, note, 'SAVED-BEFORE')
  const before = await storage(page)
  await fillTitle(page, note, 'NEW-DRAFT')
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      IDBObjectStore.prototype.put = put
      const request = put.apply(this, args)
      request.addEventListener('success', () => Reflect.set(window, 'pocTestTimeOffset', 60_001))
      return request
    }
  })
  await card(page, note).getByRole('button', { name: '明示保存' }).click()
  await expect(card(page, note).getByText(/expired/)).toBeVisible()
  expect(await storage(page)).toEqual(before)
  await expect(page.getByText('保存しました', { exact: true })).toHaveCount(0)
})

test('R02 C-04 authorized native Async Clipboard write completes before success', async ({ page, context, local }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript(() => {
    const calls = { copy: 0, write: 0 }
    Reflect.set(window, 'pocCopyProbe', calls)
    document.addEventListener('copy', () => calls.copy++)
    const writeText = navigator.clipboard.writeText.bind(navigator.clipboard)
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: (payload: string) => { calls.write++; return writeText(payload) },
    })
  })
  await page.goto(local.url + path('poc-count'))
  const count = card(page, 'poc-count')
  await count.getByRole('group', { name: '見出し' }).getByLabel('本文').fill('猫😀')
  await count.getByRole('button', { name: '計測' }).click()
  await count.getByRole('button', { name: 'コピー' }).click()
  await expect(count.getByText('コピーしました', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => Reflect.get(window, 'pocCopyProbe'))).toEqual({ copy: 0, write: 1 })
  const copied = await page.evaluate(async () => JSON.parse(await navigator.clipboard.readText()))
  expect(copied.rows[0].length).toBe(2)
})

test('R03 C-05 refuses a compatible candidate with stale static catalog and canonical', async ({ local, request }) => {
  await local.publish(publication(7, [note]))
  const candidate = resolve('dist')
  await expect(local.switchTo(candidate, await manifest(candidate))).rejects.toThrow(/publication projection/)
  expect((await request.get(local.url + '/')).status()).toBe(503)
  expect(JSON.parse((await local.state()).toString()).revision).toBe(7)
})

test('R04 D-04 cancel retains unsaved fields only in the same live page', async ({ page, local }) => {
  await page.goto(local.url + path(note))
  await put(page, note, 'STORED')
  await fillTitle(page, note, 'DRAFT-TITLE')
  await card(page, note).getByLabel('本文').fill('DRAFT-BODY')
  const erase = card(page, note).getByRole('button', { name: 'この面の保存内容を消去' })
  await erase.click()
  await local.publish(publication(2, [note]))
  await refresh(page)
  await expect(card(page, note).getByText(/stopped/)).toBeVisible()
  await expect(card(page, note).locator('input,textarea')).toHaveCount(0)
  await confirm(page).getByRole('button', { name: '取消' }).click()
  await local.publish(publication(3))
  await refresh(page)
  await expect(card(page, note).getByLabel('タイトル')).toHaveValue('DRAFT-TITLE')
  await expect(card(page, note).getByLabel('本文')).toHaveValue('DRAFT-BODY')
  await page.reload()
  await expect(card(page, note).getByLabel('タイトル')).toHaveValue('STORED')
  await fillTitle(page, note, 'LEAVING-PAGE')
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  })
  await expect(card(page, note).getByLabel('タイトル')).toHaveValue('STORED')
})

test('R05 D-03 scoped recovery preserves unrelated records and malformed null metadata', async ({ page, local }) => {
  await page.goto(local.url + path(note))
  await put(page, note, 'RECOVER-TARGET')
  const prior = await storage(page)
  const other = { version: 1, value: { title: 'OTHER', body: 'OTHER' } } as const
  await storage(page, { data: { ...prior.data, 'P/poc-note': other }, pending: ['I/poc-note', null] } as never)
  await page.reload()
  await card(page, note).getByRole('button', { name: 'この面の保存内容を消去' }).click()
  await confirm(page).getByRole('button', { name: '消去を確定' }).click()
  await expect(page.getByText('消去しました', { exact: true })).toBeVisible()
  await page.reload()
  await expect(card(page, note).getByLabel('タイトル')).toHaveValue('')
  const after = await storage(page)
  expect(after.data).toEqual({ 'P/poc-note': other })
  expect(after.pending).toEqual([null])
})

test('R06 E-02 deletion by keyboard leaves visible focus at the next placement', async ({ page, local }) => {
  await page.goto(local.url + '/panel/')
  await expect(page.getByText('初期配置を保存しました')).toBeVisible()
  await page.getByRole('button', { name: '配置を編集' }).click()
  const remove = card(page, 'poc-count').getByRole('button', { name: '配置を削除' })
  await remove.focus()
  await page.keyboard.press('Enter')
  await expect(confirm(page).getByRole('button', { name: '取消' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(confirm(page).getByRole('button', { name: '消去を確定' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(card(page, 'poc-count')).toHaveCount(0)
  await expect(card(page, note)).toBeFocused()
  expect(await card(page, note).evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe('none')
})

test('R07 E-04 successful B returns to fixture A on clear', async ({ page, local }) => {
  await page.goto(local.url + path('poc-blob'))
  const blob = card(page, 'poc-blob')
  await blob.getByLabel('合成入力').selectOption('B')
  await blob.getByRole('button', { name: '処理', exact: true }).click()
  await expect(blob.getByRole('link', { name: '結果の取得' })).toBeVisible()
  await blob.getByRole('button', { name: 'クリア' }).click()
  await expect(blob.getByLabel('合成入力')).toHaveValue('A')
  await expect(blob.getByRole('link', { name: '結果の取得' })).toHaveCount(0)
})

for (const surface of ['I', 'P'] as const) {
  for (const id of ['poc-note', 'poc-todo']) {
    for (const reason of ['停止判明', '期限切れ', '確認失敗'] as const) {
      const boundary = reason === '期限切れ' ? 'before put' : id === 'poc-note' ? 'get success' : 'put success'
      test('R01 C-04 ' + surface + ' ' + id + ' ' + reason + ' ' + boundary, async ({ page, local }) => {
        await fakeClock(page)
        await controlledPolling(page)
        await page.goto(local.url + (surface === 'P' ? '/panel/' : path(id)))
        if (surface === 'P') {
          await expect(page.getByText('初期配置を保存しました')).toBeVisible()
          if (id === 'poc-todo') await page.getByRole('button', { name: 'ToDoを追加', exact: true }).click()
        }
        await put(page, id, 'BEFORE-COMMIT')
        const before = await storage(page)
        await fillTitle(page, id, 'NEW-DRAFT')
        await page.evaluate(at => {
          const prototype = IDBObjectStore.prototype
          if (at === 'before put') {
            const put = prototype.put
            prototype.put = function (...args) {
              prototype.put = put
              Reflect.set(window, 'pocFixtureWriteStage', at)
              Reflect.set(window, 'pocTestTimeOffset', 60_001)
              return put.apply(this, args)
            }
            return
          }

          // Keep the real transaction alive across the ordinary HTTP poll. The app's request
          // has succeeded but its application callback is gated by the fixture, before commit().
          const getter = prototype.get
          const method = at === 'get success' ? 'get' : 'put'
          const native = prototype[method]
          prototype[method] = function (...args: [any, ...any[]]) {
            const tx = this.transaction
            const request = Reflect.apply(native, this, args) as IDBRequest
            if (tx.mode !== 'readwrite') return request
            prototype[method] = native
            tx.addEventListener('abort', () => Reflect.set(window, 'pocFixtureAborted', true))
            let callback: ((event: Event) => void) | null = null
            Object.defineProperty(request, 'onsuccess', {
              get: () => callback,
              set: handler => { callback = handler },
            })
            request.addEventListener('success', event => {
              Reflect.set(window, 'pocFixtureWriteStage', at)
              // Once the test removes the hold, allow the real callback if still active.
              const keepAlive = () => {
                if (Reflect.get(window, 'pocFixtureResumeWrite')) {
                  callback?.call(request, event)
                } else {
                  getter.call(this, 'synthetic-keep-alive').onsuccess = keepAlive
                }
              }
              keepAlive()
            })
            return request
          }
        }, boundary)
        await card(page, id).getByRole('button', { name: '明示保存' }).click()
        await page.waitForFunction(() => !!Reflect.get(window, 'pocFixtureWriteStage'))
        if (reason !== '期限切れ') {
          try {
            await stop(local, [page], reason, [id])
            await page.waitForFunction(() => Reflect.get(window, 'pocFixtureAborted') === true)
          } finally {
            await page.evaluate(() => Reflect.set(window, 'pocFixtureResumeWrite', true))
          }
        }
        const expected = { 停止判明: 'stopped', 期限切れ: 'expired', 確認失敗: 'failed' }[reason]
        await expect(card(page, id).getByText('利用不可（' + expected + '）')).toBeVisible()
        expect(await storage(page)).toEqual(before)
        await expect(page.getByText('保存しました', { exact: true })).toHaveCount(0)
      })
    }
  }

  test('R01 C-04 ' + surface + ' native commit can complete after expiry without a success notice', async ({ page, local }, info) => {
    await fakeClock(page)
    await controlledPolling(page)
    await page.goto(local.url + (surface === 'P' ? '/panel/' : path(note)))
    if (surface === 'P') await expect(page.getByText('初期配置を保存しました')).toBeVisible()
    await put(page, note, 'BEFORE')
    const before = await storage(page)
    await fillTitle(page, note, 'COMMITTED')
    await page.evaluate(() => {
      const native = IDBTransaction.prototype.commit
      IDBTransaction.prototype.commit = function () {
        IDBTransaction.prototype.commit = native
        const order: string[] = []
        Reflect.set(window, 'pocCommitOrder', order)
        this.addEventListener('complete', () => order.push('complete'))
        native.call(this)
        order.push('native commit returned')
        queueMicrotask(() => {
          Reflect.set(window, 'pocTestTimeOffset', 60_001)
          order.push('expired')
          try { this.abort() } catch (error) { order.push((error as DOMException).name) }
        })
      }
    })
    await card(page, note).getByRole('button', { name: '明示保存' }).click()
    await expect(card(page, note).getByText(/expired/)).toBeVisible()
    const after = await storage(page)
    expect(after.generation).toBe(before.generation + 1)
    expect(after.data[surface + '/poc-note'].value.title).toBe('COMMITTED')
    const order = await page.evaluate(() => Reflect.get(window, 'pocCommitOrder'))
    expect(order).toEqual(['native commit returned', 'expired', 'InvalidStateError', 'complete'])
    info.annotations.push({ type: 'native IndexedDB boundary', description: JSON.stringify(order) })
    await expect(page.getByText('保存しました', { exact: true })).toHaveCount(0)
    await expect(card(page, note).getByLabel('タイトル')).toHaveCount(0)
    await local.publish(publication(2))
    await ms(page, 0)
    await poll(page)
    await expect(card(page, note).getByLabel('タイトル')).toHaveValue('COMMITTED')
    await expect(card(page, note).getByText(/保存済み/)).toBeVisible()
    await expect(page.getByText('保存しました', { exact: true })).toHaveCount(0)
    expect(await storage(page)).toEqual(after)
  })
}

for (const surface of ['I', 'P']) {
  test('R02 C-04 ' + surface + ' expiry just before Clipboard call preserves the native clipboard', async ({ page, context, local }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await fakeClock(page)
    await page.goto(local.url + (surface === 'P' ? '/panel/' : path('poc-count')))
    await page.evaluate(() => navigator.clipboard.writeText('EXISTING-CLIPBOARD'))
    const count = card(page, 'poc-count')
    await count.getByRole('group', { name: '見出し' }).getByLabel('本文').fill('BOUNDARY')
    await count.getByRole('button', { name: '計測' }).click()
    await page.evaluate(() => {
      const native = navigator.clipboard.writeText
      Object.defineProperty(navigator.clipboard, 'writeText', { get() {
        Reflect.set(window, 'pocTestTimeOffset', 60_001)
        return (payload: string) => {
          Reflect.set(window, 'pocUnexpectedWrite', true)
          return native.call(navigator.clipboard, payload)
        }
      } })
    })
    await count.getByRole('button', { name: 'コピー' }).click()
    await expect(count.getByText(/expired/)).toBeVisible()
    expect(await page.evaluate(() => Reflect.get(window, 'pocUnexpectedWrite'))).toBeUndefined()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('EXISTING-CLIPBOARD')
    await expect(page.getByText('コピーしました', { exact: true })).toHaveCount(0)
  })
}

test('R05 D-03 ambiguous pending blocks scoped erase and reset, then correct scope can retry', async ({ page, local }) => {
  await page.goto(local.url + '/panel/')
  await expect(page.getByText('初期配置を保存しました')).toBeVisible()
  await put(page, note, 'TARGET')
  const original = await storage(page)
  const independent = { version: 1, value: { title: 'INDEPENDENT', body: 'INDEPENDENT' } } as const
  const corrupt = await storage(page, {
    data: { ...original.data, 'I/poc-note': independent }, pending: { unknown: 'opaque' },
  })
  await page.reload()
  await expect(page.getByText(/障害が解消してから再読込/)).toBeVisible()
  for (const opener of [card(page, note).getByRole('button', { name: 'この面の保存内容を消去' }),
    page.getByRole('button', { name: 'パネルを初期化' })]) {
    await opener.click()
    await confirm(page).getByRole('button', { name: '消去を確定' }).click()
    await expect(page.getByText(/残存不明/)).toBeVisible()
    expect(await storage(page)).toEqual(corrupt)
  }
  await storage(page, { pending: [] })
  await page.reload()
  await card(page, note).getByRole('button', { name: 'この面の保存内容を消去' }).click()
  await confirm(page).getByRole('button', { name: '消去を確定' }).click()
  await expect(page.getByText('消去しました', { exact: true })).toBeVisible()
  await page.reload()
  await expect(card(page, note).getByLabel('タイトル')).toHaveValue('')
  const after = await storage(page)
  expect(after.data).toEqual({ 'I/poc-note': independent })
  expect(after.layout).toEqual(original.layout)
})

for (const surface of ['I', 'P']) {
  for (const from of ['running', 'success', 'error']) {
    test('R07 E-04 ' + surface + ' clear from ' + from, async ({ page, local }) => {
      const releases = { urls: 0, revoked: 0, terminated: 0 }
      await page.addInitScript(({ initial, hold }) => {
        Reflect.set(window, 'pocReleases', initial)
        const create = URL.createObjectURL.bind(URL)
        const revoke = URL.revokeObjectURL.bind(URL)
        URL.createObjectURL = value => { initial.urls++; return create(value) }
        URL.revokeObjectURL = value => { initial.revoked++; revoke(value) }
        const Native = Worker
        window.Worker = class extends Native {
          terminate() { initial.terminated++; super.terminate() }
          set onmessage(handler) {
            if (!hold) super.onmessage = handler
          }
          postMessage(message: Blob) {
            Reflect.set(window, 'pocWorkerStarted', true)
            super.postMessage(message)
          }
        }
      }, { initial: releases, hold: from === 'running' })
      await page.goto(local.url + (surface === 'P' ? '/panel/' : path('poc-blob')))
      const blob = card(page, 'poc-blob')
      const source = blob.getByLabel('合成入力')
      await source.selectOption('B')
      await blob.getByRole('button', { name: from === 'error' ? '合成失敗を実行' : '処理', exact: true }).click()
      if (from === 'running') await page.waitForFunction(() => Reflect.get(window, 'pocWorkerStarted'))
      if (from === 'error') await expect(blob.getByText('処理失敗')).toBeVisible()
      if (from === 'success') {
        await expect(blob.getByText(createHash('sha256').update('POC_SOURCE_BETA').digest('hex'))).toBeVisible()
        const downloaded = page.waitForEvent('download')
        await blob.getByRole('link', { name: '結果の取得' }).click()
        await downloaded
      }
      await blob.evaluate(element => {
        const trigger = [...element.querySelectorAll('button')].find(button => button.textContent === 'クリア')!
        const staleLink = element.querySelector('a[href="#poc-blob"]') as HTMLAnchorElement | null
        trigger.click()
        staleLink?.click()
      })
      await expect(source).toHaveValue('A')
      await expect(blob.getByRole('link', { name: '結果の取得' })).toHaveCount(0)
      await expect(blob.getByText(/処理失敗|^処理中$/)).toHaveCount(0)
      const acquired = from === 'success' ? 1 : 0
      expect(await page.evaluate(() => Reflect.get(window, 'pocReleases')))
        .toEqual({ urls: acquired, revoked: acquired, terminated: 1 })
      expect((await storage(page)).data).toEqual({})
    })
  }
}

test('R06 E-02 focus and contrast across normal, edit, expansion, confirmation, error and stopped narrow UI', async ({ page, local }, info) => {
  await page.goto(local.url + '/panel/')
  await expect(page.getByText('初期配置を保存しました')).toBeVisible()
  const noteCard = card(page, note)
  const samples: { stage: string; text: number; nonText?: number }[] = []
  const inspect = async (stage: string, node, control = false) => {
    await expect(node).toBeVisible()
    const colors = await node.evaluate((element, border) => {
      const rgb = (css: string) => (css.match(/[\d.]+/g) ?? []).map(Number)
      const luminance = (css: string) => {
        const rgbLinear = rgb(css).slice(0, 3).map(value => value / 255)
          .map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
        return .2126 * rgbLinear[0] + .7152 * rgbLinear[1] + .0722 * rgbLinear[2]
      }
      const background = (entry: Element | null) => {
        for (let node = entry; node; node = node.parentElement) {
          const color = getComputedStyle(node).backgroundColor
          if (rgb(color).length === 3) return color
        }
        return 'rgb(255,255,255)'
      }
      const ratio = (a: string, b: string) => {
        const values = [luminance(a) + .05, luminance(b) + .05].sort((x, y) => x - y)
        return values[1] / values[0]
      }
      const styles = getComputedStyle(element)
      return { text: ratio(styles.color, background(element)),
        ring: border ? ratio(styles.outlineColor, background(element.parentElement)) : undefined,
        nonText: border ? ratio(styles.borderTopColor, background(element.parentElement)) : undefined,
        outline: styles.outlineStyle, large: parseFloat(styles.fontSize) >= 24 }
    }, control)
    expect(colors.text).toBeGreaterThanOrEqual(colors.large ? 3 : 4.5)
    if (control) {
      expect(colors.outline).toBe('solid')
      expect(colors.ring).toBeGreaterThanOrEqual(3)
      expect(colors.nonText).toBeGreaterThanOrEqual(3)
    }
    samples.push({ stage, text: +colors.text.toFixed(2), nonText: colors.nonText ? +colors.nonText.toFixed(2) : undefined })
  }
  await inspect('normal heading', page.getByRole('heading', { level: 1 }))
  const edit = page.getByRole('button', { name: '配置を編集' })
  await page.keyboard.press('Tab')
  await edit.focus()
  await expect(edit).toBeFocused()
  await inspect('edit toggle', edit, true)
  await page.keyboard.press('Enter')
  const expand = noteCard.getByRole('button', { name: '拡大', exact: true })
  await expand.focus()
  await page.keyboard.press('Enter')
  const collapse = noteCard.getByRole('button', { name: '元の配置に戻る' })
  await expect(collapse).toBeFocused()
  await inspect('expanded', collapse, true)
  await page.keyboard.press('Enter')
  await expect(expand).toBeFocused()
  const erase = noteCard.getByRole('button', { name: 'この面の保存内容を消去' })
  await erase.focus()
  await page.keyboard.press('Enter')
  const cancel = confirm(page).getByRole('button', { name: '取消' })
  await expect(cancel).toBeFocused()
  await inspect('confirmation', cancel, true)
  await page.keyboard.press('Enter')
  await expect(erase).toBeFocused()
  await breakWrite(page, 'abort')
  await page.keyboard.press('Enter')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(confirm(page).getByRole('button', { name: '消去を確定' })).toBeFocused()
  await page.keyboard.press('Enter')
  const retry = page.getByRole('button', { name: '消去を再試行' })
  await expect(retry).toBeFocused()
  await inspect('failure retry', retry, true)
  await retry.click()
  await confirm(page).getByRole('button', { name: '消去を確定' }).click()
  await expect(page.getByText('消去しました', { exact: true })).toBeVisible()
  await local.publish(publication(2, [note]))
  await refresh(page)
  await page.setViewportSize({ width: 320, height: 900 })
  await inspect('stopped narrow', noteCard.getByText(/利用不可/))
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  info.annotations.push({ type: 'WCAG 2.2 representative contrast', description: JSON.stringify(samples) })
})

test('R06 E-02 last placement removal returns focus to the edit control', async ({ page, local }) => {
  await page.goto(local.url + '/panel/')
  await expect(page.getByText('初期配置を保存しました')).toBeVisible()
  await storage(page, { layout: { version: 1, items: [{ id: note, size: 1 }] } })
  await page.reload()
  await page.getByRole('button', { name: '配置を編集' }).click()
  await card(page, note).getByRole('button', { name: '配置を削除' }).focus()
  await page.keyboard.press('Enter')
  await expect(confirm(page).getByRole('button', { name: '取消' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(confirm(page).getByRole('button', { name: '消去を確定' })).toBeFocused()
  await page.keyboard.press('Enter')
  const edit = page.getByRole('button', { name: '編集を終了' })
  await expect(edit).toBeFocused()
  await expect(page.getByText('配置はありません。')).toBeVisible()
  expect(await edit.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid')
})

test('R03 F-02 a failed atomic preparation leaves the prior state and static set together', async ({ local, request }) => {
  const old = await local.state()
  const wrong = resolve('dist')
  await expect(local.publishAndSwitch(publication(2, [note]), wrong, await manifest(wrong)))
    .rejects.toThrow(/publication projection/)
  expect(await local.state()).toEqual(old)
  expect((await request.get(local.url + '/')).status()).toBe(200)
  expect(await (await request.get(local.url + '/sitemap.xml')).text()).toContain(path(note))
})

for (const surface of ['I', 'P']) {
  test('R01 C-04 ' + surface + ' lease expires before IndexedDB get', async ({ page, local }) => {
    await fakeClock(page)
    await page.goto(local.url + (surface === 'P' ? '/panel/' : path(note)))
    if (surface === 'P') await expect(page.getByText('初期配置を保存しました')).toBeVisible()
    await put(page, note, 'ORIGINAL')
    const before = await storage(page)
    await fillTitle(page, note, 'UNCOMMITTED')
    await page.evaluate(() => {
      const native = IDBFactory.prototype.open
      IDBFactory.prototype.open = function (...args) {
        IDBFactory.prototype.open = native
        const request = native.apply(this, args)
        request.addEventListener('success', () => Reflect.set(window, 'pocTestTimeOffset', 60_001))
        return request
      }
    })
    await card(page, note).getByRole('button', { name: '明示保存' }).click()
    await expect(card(page, note).getByText(/expired/)).toBeVisible()
    expect(await storage(page)).toEqual(before)
    await expect(page.getByText('保存しました', { exact: true })).toHaveCount(0)
  })
}
