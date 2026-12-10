import { readFile } from 'node:fs/promises'
import { breakWrite, card, confirm, expect, fakeClock, fillTitle, panel, path, put, refresh, seed,
  stop, storage, test } from './browser-fixture'
import { publication } from './server.mjs'

test('D-01.01 initial six filtered, explicit empty and no automatic addition', async ({ page, local }) => {
  await local.publish(publication(1, ['poc-dummy-2']))
  await page.goto(local.url + '/panel/')
  await expect(panel(page).locator('.card')).toHaveCount(5)
  await expect(page.getByText('初期配置を保存しました')).toBeVisible()
  await local.publish(publication(2))
  await refresh(page)
  await expect(page.getByRole('button', { name: '配置ダミー 2を追加', exact: true })).toBeVisible()
  await expect(panel(page).locator('.card')).toHaveCount(5)
  await page.getByRole('button', { name: '配置を編集' }).click()
  for (let n = 0; n < 5; n++) {
    await panel(page).getByRole('button', { name: '配置を削除' }).first().click()
    await confirm(page).getByRole('button', { name: '消去を確定' }).click()
    await expect(panel(page).locator('.card')).toHaveCount(4 - n)
  }
  await page.reload()
  await expect(page.getByText('配置はありません。')).toBeVisible()
  expect((await storage(page)).layout?.items).toEqual([])
})

test('D-01.02 zero eligible initial placements; later approval does not auto-seed', async ({ page, local }) => {
  await local.publish(publication(1, ['poc-count', 'poc-note', 'poc-blob', 'poc-dummy-1', 'poc-dummy-2', 'poc-dummy-3']))
  await page.goto(local.url + '/panel/')
  await expect(page.getByText('初期配置を保存しました')).toBeVisible()
  await expect(panel(page).locator('.card')).toHaveCount(0)
  await local.publish(publication(2))
  await refresh(page)
  await expect(page.getByRole('button', { name: 'メモを追加' })).toBeVisible()
  await expect(panel(page).locator('.card')).toHaveCount(0)
})

test('D-01.03 I/P/O, whitelist, unsaved and separate profile', async ({ page, context, browser, local }) => {
  const individual = await context.newPage()
  await seed(page, individual, local.url)
  const count = card(page, 'poc-count')
  await count.getByRole('group', { name: '見出し' }).getByLabel('本文').fill('UNSAVED-COUNT')
  await count.getByRole('button', { name: '計測' }).click()
  await fillTitle(page, 'poc-note', 'UNSAVED-P')
  await fillTitle(individual, 'poc-note', 'UNSAVED-I')
  const before = await storage(page)
  expect(before.data).toEqual({
    'I/poc-note': { version: 1, value: { title: 'TARGET-I', body: 'TARGET-I body' } },
    'P/poc-note': { version: 1, value: { title: 'TARGET-P', body: 'TARGET-P body' } },
    'P/poc-todo': { version: 1, value: { title: 'OTHER-O', done: true, due: '2026-12-10' } },
  })
  expect(JSON.stringify(before.layout)).not.toMatch(/TARGET|UNSAVED|OTHER/)
  await page.reload()
  await individual.reload()
  await expect(card(page, 'poc-note').getByLabel('タイトル')).toHaveValue('TARGET-P')
  await expect(card(individual, 'poc-note').getByLabel('タイトル')).toHaveValue('TARGET-I')
  await expect(count.getByRole('group', { name: '見出し' }).getByLabel('本文')).toHaveValue('')
  const profile = await browser.newContext()
  try {
    const separate = await profile.newPage()
    await separate.goto(local.url + path('poc-note'))
    await expect(card(separate, 'poc-note').getByLabel('タイトル')).toHaveValue('')
    expect((await storage(separate)).data).toEqual({})
  } finally { await profile.close() }
})

for (const action of ['layout', 'I erase', 'P erase', 'remove', 'reset']) {
  test('D-02.' + action + ' cancel preserves generation; success rejects stale tab write', async ({ page, context, local }) => {
    const individual = await context.newPage()
    await seed(page, individual, local.url)
    const actor = action === 'I erase' ? individual : page
    const stale = await context.newPage()
    await stale.goto(local.url + (action === 'I erase' ? path('poc-note') : '/panel/'))
    await expect(card(stale, 'poc-note').getByLabel('タイトル')).toHaveValue(action === 'I erase' ? 'TARGET-I' : 'TARGET-P')
    await fillTitle(stale, 'poc-note', 'STALE-WRITE')
    if (action === 'reset') {
      await local.publish(publication(2, ['poc-dummy-2']))
      await refresh(actor)
      await expect(card(actor, 'poc-dummy-2').getByText(/stopped/)).toBeVisible()
    }
    const start = await storage(actor)
    if (action === 'layout' || action === 'remove') await actor.getByRole('button', { name: '配置を編集' }).click()
    const operation = action === 'layout' ? card(actor, 'poc-note').getByRole('button', { name: '幅を変更' })
      : action === 'reset' ? actor.getByRole('button', { name: 'パネルを初期化' })
      : card(actor, 'poc-note').getByRole('button', { name: action === 'remove' ? '配置を削除' : 'この面の保存内容を消去' })
    if (action !== 'layout') {
      await operation.click()
      await confirm(actor).getByRole('button', { name: '取消' }).click()
      expect(await storage(actor)).toEqual(start)
      await expect(operation).toBeFocused()
    }
    await operation.click()
    if (action !== 'layout') await confirm(actor).getByRole('button', { name: '消去を確定' }).click()
    await expect(actor.getByText(action === 'layout' ? '配置を保存しました' : '消去しました', { exact: true })).toBeVisible()
    if (action === 'layout') {
      await stale.getByRole('button', { name: '配置を編集' }).click()
      await card(stale, 'poc-note').getByRole('button', { name: '後へ' }).click()
      await expect(stale.getByText(/別タブで変更済みです/)).toBeVisible()
    }
    await card(stale, 'poc-note').getByRole('button', { name: '明示保存' }).click()
    await expect(stale.getByText(/別タブで変更済みです/)).toBeVisible()
    const after = await storage(actor)
    expect(after.generation).toBe(start.generation + 1)
    expect(JSON.stringify(after)).not.toContain('STALE-WRITE')
    if (action !== 'I erase') expect(after.data['I/poc-note']).toEqual(start.data['I/poc-note'])
    if (action !== 'reset') expect(after.data['P/poc-todo']).toEqual(start.data['P/poc-todo'])
    if (action === 'reset') {
      expect(Object.keys(after.data)).toEqual(['I/poc-note'])
      expect(after.layout?.items.map(item => item.id)).toEqual(['poc-count', 'poc-note', 'poc-blob', 'poc-dummy-1', 'poc-dummy-3'])
    }
    if (action === 'remove') {
      await actor.getByRole('button', { name: 'メモを追加' }).click()
      await expect(card(actor, 'poc-note').getByLabel('タイトル')).toHaveValue('')
    }
    await stale.reload()
    await expect(card(stale, 'poc-note').getByLabel('タイトル')).toHaveValue(
      action === 'layout' ? 'TARGET-P' : '',
    )
  })
}

test('D-03.01 storage unavailable and quota leave usable browser UI and no false success', async ({ page, local, context }) => {
  const blocked = await context.newPage()
  await blocked.addInitScript(() => Object.defineProperty(indexedDB, 'open', {
    value: () => { throw new DOMException('synthetic unavailable', 'SecurityError') },
  }))
  await blocked.goto(local.url + path('poc-note'))
  await expect(blocked.getByText('保存領域を利用できません')).toBeVisible()
  await fillTitle(blocked, 'poc-note', 'SESSION-ONLY')
  await card(blocked, 'poc-note').getByRole('button', { name: '明示保存' }).click()
  await expect(blocked.getByText(/未保存です/)).toBeVisible()
  await page.goto(local.url + path('poc-note'))
  await fillTitle(page, 'poc-note', 'QUOTA')
  await breakWrite(page, 'quota')
  await card(page, 'poc-note').getByRole('button', { name: '明示保存' }).click()
  await expect(page.getByText(/容量超過.*未保存/)).toBeVisible()
  expect((await storage(page)).data).toEqual({})
})

for (const fault of ['unknown version', 'corrupt layout', 'unknown entry', 'corrupt entry']) {
  test('D-03.02 ' + fault + ' is read-only until explicit recovery', async ({ page, local }) => {
    await page.goto(local.url + path('poc-note'))
    await put(page, 'poc-note', 'FORMAT')
    const before = await storage(page)
    const layout = fault === 'unknown version' || fault === 'corrupt layout'
    const patch = layout ? { layout: fault === 'unknown version' ? { version: 99, items: [] } : { version: 1, items: 'broken' } }
      : { data: { 'I/poc-note': fault === 'unknown entry' ? { version: 99, value: {} } : { version: 1, value: { title: 3 } } } }
    const injected = await storage(page, patch as never)
    await page.goto(local.url + (layout ? '/panel/' : path('poc-note')))
    await expect(page.getByRole('alert')).toContainText(layout ? '配置の保存形式' : '保存形式が破損')
    expect(await storage(page)).toEqual(injected)
    if (layout) await page.getByRole('button', { name: 'パネルを初期化' }).click()
    else await card(page, 'poc-note').getByRole('button', { name: 'この面の保存内容を消去' }).click()
    await confirm(page).getByRole('button', { name: '消去を確定' }).click()
    await expect(page.getByText('消去しました', { exact: true })).toBeVisible()
    expect((await storage(page)).data['I/poc-note']).toEqual(layout ? before.data['I/poc-note'] : undefined)
  })
}

test('D-03.03 real abort at reset rolls back the entire snapshot and permits retry', async ({ page, context, local }) => {
  const individual = await context.newPage()
  await seed(page, individual, local.url)
  const before = await storage(page)
  await breakWrite(page, 'abort')
  await page.getByRole('button', { name: 'パネルを初期化' }).click()
  await confirm(page).getByRole('button', { name: '消去を確定' }).click()
  await expect(page.getByText(/残存不明/)).toBeVisible()
  expect(await storage(page)).toEqual(before)
  await page.getByRole('button', { name: '消去を再試行' }).click()
  await confirm(page).getByRole('button', { name: '消去を確定' }).click()
  await expect(page.getByText('消去しました', { exact: true })).toBeVisible()
  expect(Object.keys((await storage(page)).data)).toEqual(['I/poc-note'])
})

for (const id of ['poc-note', 'poc-todo']) {
  for (const condition of ['停止判明', '期限切れ', '確認失敗'] as const) {
    for (const action of ['I erase', 'P erase', 'P remove'] as const) {
      test('D-04 ' + id + ' / ' + condition + ' / ' + action, async ({ page, context, local }) => {
        const individual = await context.newPage()
        await fakeClock(page)
        await fakeClock(individual)
        const other = await seed(page, individual, local.url, id)
        const actor = action === 'I erase' ? individual : page
        const surface = action === 'I erase' ? 'I' : 'P'
        const target = surface + '/' + id
        await fillTitle(page, id, 'UNSAVED-P')
        await fillTitle(individual, id, 'UNSAVED-I')
        const blob = card(page, 'poc-blob')
        await blob.getByRole('button', { name: '処理', exact: true }).click()
        const done = page.waitForEvent('download')
        await blob.getByRole('link', { name: '結果の取得' }).click()
        const download = await done
        if (action === 'P remove') await actor.getByRole('button', { name: '配置を編集' }).click()
        const operation = card(actor, id).getByRole('button', {
          name: action === 'P remove' ? '配置を削除' : 'この面の保存内容を消去',
        })
        const before = await storage(actor)
        await operation.click()
        await expect(confirm(actor)).toBeVisible()
        await stop(local, [page, individual], condition, [id])
        for (const tab of [page, individual]) {
          await expect(card(tab, id).getByText(/利用不可/)).toBeVisible()
          await expect(card(tab, id).getByLabel('タイトル')).toHaveCount(0)
          await expect(card(tab, id).getByRole('button', { name: '明示保存' })).toHaveCount(0)
        }
        await expect(confirm(actor)).not.toContainText(/TARGET|UNSAVED|OTHER/)
        await confirm(actor).getByRole('button', { name: '取消' }).click()
        expect(await storage(actor)).toEqual(before)
        if (condition === '停止判明') {
          await expect(card(page, other).getByLabel('タイトル')).toHaveValue('OTHER-O')
          await fillTitle(page, other, 'OTHER-SESSION-DRAFT')
          await expect(card(page, other).getByLabel('タイトル')).toHaveValue('OTHER-SESSION-DRAFT')
        } else await expect(card(page, other).getByLabel('タイトル')).toHaveCount(0)

        // Keep the original atomic operation, then use a separate injected residual for removal.
        await breakWrite(actor, 'abort')
        await operation.click()
        await confirm(actor).getByRole('button', { name: '消去を確定' }).click()
        await expect(actor.getByText(/残存不明/)).toBeVisible()
        expect(await storage(actor)).toEqual(before)
        local.setResponder(undefined)
        await local.publish(publication(3, [id]))
        if (action === 'P remove') {
          await storage(actor, { layout: { version: 1, items: before.layout!.items.filter(item => item.id !== id) },
            pending: [target] })
        }
        await actor.reload()
        if (action === 'P remove') {
          await expect(card(actor, id)).toHaveCount(0)
          await actor.getByRole('button', { name: '残存消去を再試行' }).click()
        } else {
          await expect(card(actor, id).getByText(/利用不可/)).toBeVisible()
          await operation.click()
        }
        await expect(confirm(actor)).not.toContainText(/TARGET|UNSAVED|OTHER/)
        await confirm(actor).getByRole('button', { name: '消去を確定' }).click()
        await expect(actor.getByText('消去しました', { exact: true })).toBeVisible()
        await actor.reload()
        const after = await storage(actor)
        expect(after.data[target]).toBeUndefined()
        expect(after.pending).toEqual([])
        const independent = surface === 'I' ? 'P/' + id : 'I/' + id
        expect(after.data[independent]).toEqual(before.data[independent])
        expect(after.data['P/' + other]).toEqual(before.data['P/' + other])
        expect(await readFile((await download.path())!, 'utf8')).toBe('poc:poc_source_alpha')
      })
    }
  }
}
