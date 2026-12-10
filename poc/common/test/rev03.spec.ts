import { card, confirm, controlledPolling, expect, fillTitle, path, poll, put, storage, test } from './browser-fixture'
import { publication } from './server.mjs'

const note = 'poc-note'
const eraseName = 'この面の保存内容を消去'

test('N06 C-04 D-04 reauthorization refuses to restore a note erased in another tab', async ({ page, context, local }) => {
  await controlledPolling(page)
  await page.goto(local.url + path(note))
  await put(page, note, 'SAVED-IN-A')
  await fillTitle(page, note, 'DRAFT-IN-A')
  await local.publish(publication(2, [note]))
  await poll(page)
  await expect(card(page, note).getByText('利用不可（stopped）')).toBeVisible()

  const other = await context.newPage()
  await other.goto(local.url + '/erase/' + note + '/')
  const before = await storage(other)
  await other.getByRole('button', { name: eraseName }).click()
  await confirm(other).getByRole('button', { name: '消去を確定' }).click()
  await expect(other.getByText('消去しました', { exact: true })).toBeVisible()
  const erased = await storage(other)
  expect(erased.generation).toBe(before.generation + 1)
  expect(erased.data['I/' + note]).toBeUndefined()

  await local.publish(publication(3))
  await page.bringToFront()
  await poll(page)
  await expect(page.getByRole('alert')).toContainText(/別タブで変更済み.*再読込.*未保存入力/)
  await expect(card(page, note).locator('input, textarea')).toHaveCount(0)
  await expect(card(page, note).getByRole('button', { name: '明示保存' })).toHaveCount(0)
  await expect(card(page, note).getByText('保存済み。', { exact: false })).toHaveCount(0)
  await expect(card(page, note).getByRole('button', { name: eraseName })).toBeEnabled()
  expect(await storage(page)).toEqual(erased)
  await page.reload()
  await expect(card(page, note).getByLabel('タイトル')).toHaveValue('')
})

test('N06 C-04 a failed reauthorization read hides the old editor and keeps explicit erase', async ({ page, local }) => {
  await controlledPolling(page)
  await page.goto(local.url + path(note))
  await put(page, note, 'BEFORE-STOP')
  const before = await storage(page)
  await local.publish(publication(2, [note]))
  await poll(page)
  await expect(card(page, note).getByText('利用不可（stopped）')).toBeVisible()

  await page.evaluate(() => {
    const get = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (key) {
      if (this.transaction.mode === 'readonly') {
        IDBObjectStore.prototype.get = get
        throw new DOMException('synthetic read failure', 'InvalidStateError')
      }
      return get.call(this, key)
    }
  })
  await local.publish(publication(3))
  await poll(page)
  await expect(page.getByRole('alert')).toContainText(/保存状態を確認できません.*再読込/)
  await expect(card(page, note).locator('input, textarea')).toHaveCount(0)
  await expect(card(page, note).getByRole('button', { name: '明示保存' })).toHaveCount(0)
  expect(await storage(page)).toEqual(before)
  await card(page, note).getByRole('button', { name: eraseName }).click()
  await confirm(page).getByRole('button', { name: '消去を確定' }).click()
  await expect(page.getByText('消去しました', { exact: true })).toBeVisible()
  expect((await storage(page)).data['I/' + note]).toBeUndefined()
})

test('N07 D-03 unknown IndexedDB record container blocks scoped erase and reset', async ({ page, local }) => {
  await page.goto(local.url + '/panel/')
  await expect(page.getByText('初期配置を保存しました')).toBeVisible()
  const snapshot = (inject = false) => page.evaluate(async inject => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('sakupane-common-poc', 1)
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('local', inject ? 'readwrite' : 'readonly')
        const store = tx.objectStore('local')
        const get = store.get('snapshot')
        let observed: unknown
        get.onsuccess = () => {
          const state = get.result
          if (inject) {
            state.layout = { version: 1, items: [{ id: 'poc-note', size: 2 }] }
            state.data = new Map(['I/poc-note', 'P/poc-note'].map(key =>
              [key, { version: 1, value: { title: key, body: 'synthetic' } }]))
            store.put(state, 'snapshot')
          }
          observed = { ...state, data: [...state.data.entries()] }
        }
        tx.oncomplete = () => resolve(observed)
        tx.onabort = () => reject(tx.error)
      })
    } finally { db.close() }
  }, inject)

  const before = await snapshot(true)
  for (const [url, action] of [['/erase/' + note + '/', eraseName], ['/panel/', 'パネルを初期化']]) {
    await page.goto(local.url + url)
    await page.getByRole('button', { name: action }).click()
    await confirm(page).getByRole('button', { name: '消去を確定' }).click()
    await expect(page.getByText(/対象の保存内容が残っている可能性/)).toBeVisible()
    await expect(page.getByText(/サイトデータを削除すると.*他の保存内容や配置も失われます/).first()).toBeVisible()
    await expect(page.getByText('消去しました', { exact: true })).toHaveCount(0)
    expect(await snapshot()).toEqual(before)
  }
})

test('N08 C-04 native clipboard denial guides manual selection only while permitted', async ({ page, local }) => {
  const count = 'poc-count'
  await controlledPolling(page)
  await page.route('**' + path(count), async route => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'permissions-policy': 'clipboard-write=()' } })
  })
  await page.goto(local.url + path(count))
  expect(await page.evaluate(() => typeof navigator.clipboard.writeText)).toBe('function')
  const tool = card(page, count)
  await tool.getByRole('group', { name: '見出し' }).getByLabel('本文').fill('ABC')
  await tool.getByRole('button', { name: '計測' }).click()
  await tool.getByRole('button', { name: 'コピー' }).click()
  const instruction = tool.getByText(/コピーできません.*結果を選択してコピーしてください/)
  await expect(instruction).toBeVisible()
  await expect(tool.getByText(/見出し 3/)).toBeVisible()
  await expect(tool.getByText('コピーしました', { exact: true })).toHaveCount(0)
  await local.publish(publication(2, [count]))
  await poll(page)
  await expect(tool.getByText('利用不可（stopped）')).toBeVisible()
  await expect(instruction).toHaveCount(0)
  await expect(tool.getByText(/見出し 3/)).toHaveCount(0)
})
