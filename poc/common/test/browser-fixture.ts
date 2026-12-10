import { expect, test as base, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { publication, sandbox } from './server.mjs'
import type { Snapshot } from '../src/lib/storage'

export const test = base.extend<{ local: Awaited<ReturnType<typeof sandbox>> }>({
  local: async ({}, use) => {
    const fixture = await sandbox(resolve('dist'))
    try { await use(fixture) } finally { await fixture.close() }
  },
})
export { expect }

export const path = (id: string) => '/tools/' + id + '/'
export const panel = (page: Page) => page.locator('.grid')
export const card = (page: Page, id: string) => page.locator('section#' + id)
export const confirm = (page: Page) => page.getByRole('alertdialog')
export const refresh = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')))
export const ms = (page: Page, offset: number) => page.evaluate(value => {
  Reflect.set(window, 'pocTestTimeOffset', value)
}, offset)
export async function fakeClock(page: Page) {
  await page.addInitScript(() => {
    const wall = Date.now.bind(Date)
    const monotonic = performance.now.bind(performance)
    const offset = () => Number(Reflect.get(window, 'pocTestTimeOffset') ?? 0)
    Date.now = () => wall() + offset()
    Object.defineProperty(performance, 'now', { value: () => monotonic() + offset() })
  })
}

// Invoke the actual periodic callback (including its real same-origin fetch) deterministically.
export async function controlledPolling(page: Page) {
  await page.addInitScript(() => {
    const schedule = window.setInterval.bind(window)
    window.setInterval = (handler, delay, ...args) => {
      if (delay === 15_000) {
        Reflect.set(window, 'pocTestPoll', handler)
        return 0
      }
      return schedule(handler, delay, ...args)
    }
  })
}
export const poll = (page: Page) => page.evaluate(() => Reflect.get(window, 'pocTestPoll')())

export async function storage(page: Page, patch?: Partial<Snapshot>) {
  return page.evaluate(async (change) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('sakupane-common-poc', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('local')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      return await new Promise<Snapshot>((resolve, reject) => {
        const tx = db.transaction('local', change ? 'readwrite' : 'readonly')
        const store = tx.objectStore('local')
        let state: Snapshot
        const req = store.get('snapshot')
        req.onsuccess = () => {
          state = req.result ?? { generation: 0, layout: null, pending: [], data: {} }
          if (change) {
            state = { ...state, ...change }
            store.put(state, 'snapshot')
          }
        }
        tx.oncomplete = () => resolve(state)
        tx.onabort = () => reject(tx.error)
      })
    } finally { db.close() }
  }, patch)
}

export async function breakWrite(page: Page, kind: 'abort' | 'quota') {
  await page.evaluate(mode => {
    const method = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      IDBObjectStore.prototype.put = method
      if (mode === 'quota') throw new DOMException('容量超過', 'QuotaExceededError')
      const request = method.apply(this, args)
      request.addEventListener('success', () => this.transaction.abort())
      return request
    }
  }, kind)
}

export async function fillTitle(page: Page, id: string, title: string) {
  await card(page, id).getByLabel('タイトル').fill(title)
}

export async function put(page: Page, id: string, title: string, due = '2026-12-10') {
  await fillTitle(page, id, title)
  if (id === 'poc-note') await card(page, id).getByLabel('本文').fill(title + ' body')
  else {
    await card(page, id).getByLabel('完了').check()
    await card(page, id).getByLabel('期限').fill(due)
  }
  await card(page, id).getByRole('button', { name: '明示保存' }).click()
  await expect(page.getByText('保存しました', { exact: true })).toBeVisible()
}

export async function seed(p: Page, i: Page, url: string, id = 'poc-note', individualDue?: string) {
  const other = id === 'poc-note' ? 'poc-todo' : 'poc-note'
  await p.goto(url + '/panel/')
  await expect(p.getByText('初期配置を保存しました')).toBeVisible()
  await p.getByRole('button', { name: 'ToDoを追加', exact: true }).click()
  await expect(card(p, 'poc-todo')).toBeVisible()
  await put(p, id, 'TARGET-P')
  await put(p, other, 'OTHER-O')
  await i.goto(url + path(id))
  await put(i, id, 'TARGET-I', individualDue)
  await p.reload()
  await expect(card(p, id).getByLabel('タイトル')).toHaveValue('TARGET-P')
  return other
}

export async function stop(local: Awaited<ReturnType<typeof sandbox>>, tabs: Page[],
  condition: '停止判明' | '期限切れ' | '確認失敗', ids: string[], revision = 2) {
  if (condition === '期限切れ') {
    for (const page of tabs) await ms(page, 60_001)
    return
  }
  if (condition === '停止判明') await local.publish(publication(revision, ids))
  else local.setResponder((_req, _res, send) => send(503, 'synthetic failure'))
  await Promise.all(tabs.map(poll))
}
