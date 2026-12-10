import { readFile } from 'node:fs/promises'
import { breakWrite, card, confirm, controlledPolling, expect, fakeClock, fillTitle, ms, panel, path, poll, put, refresh, seed,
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

const draftIn = async (tab, id, surface) => {
  const editor = card(tab, id)
  await editor.getByLabel('タイトル').fill('UNSAVED-' + surface)
  if (id === 'poc-note') await editor.getByLabel('本文').fill('DRAFT-BODY-' + surface)
  else {
    await editor.getByLabel('完了').uncheck()
    await editor.getByLabel('期限').fill(surface === 'I' ? '2026-12-21' : '2026-12-22')
  }
}
const expectDraft = async (tab, id, surface) => {
  const editor = card(tab, id)
  await expect(editor.getByLabel('タイトル')).toHaveValue('UNSAVED-' + surface)
  if (id === 'poc-note') await expect(editor.getByLabel('本文')).toHaveValue('DRAFT-BODY-' + surface)
  else {
    await expect(editor.getByLabel('完了')).not.toBeChecked()
    await expect(editor.getByLabel('期限')).toHaveValue(surface === 'I' ? '2026-12-21' : '2026-12-22')
  }
}

for (const [id, distinctDue] of [['poc-note', false], ['poc-todo', false], ['poc-todo', true]] as const) {
  for (const condition of ['停止判明', '期限切れ', '確認失敗'] as const) {
    for (const action of ['I erase', 'P erase', 'P remove'] as const) {
      test('D-04 R04 ' + id + ' / ' + condition + ' / ' + action +
        (distinctDue ? ' / different saved due dates in I and P' : ''), async ({ page, context, local }, info) => {
        test.setTimeout(55_000)
        const individual = await context.newPage()
        for (const tab of [page, individual]) {
          await fakeClock(tab)
          await controlledPolling(tab)
        }
        const other = await seed(page, individual, local.url, id, distinctDue ? '2026-12-11' : undefined)
        const actor = action === 'I erase' ? individual : page
        const surface = action === 'I erase' ? 'I' : 'P'
        const target = surface + '/' + id
        const actorPath = surface === 'P' ? '/panel/' : path(id)
        const stale = await context.newPage()
        await controlledPolling(stale)
        await stale.goto(local.url + actorPath)
        await expect(card(stale, id).getByLabel('タイトル')).toHaveValue('TARGET-' + surface)
        await draftIn(stale, id, surface)
        await draftIn(page, id, 'P')
        await draftIn(individual, id, 'I')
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
        if (distinctDue) {
          expect(before.data['I/' + id].value).toMatchObject({ due: '2026-12-11' })
          expect(before.data['P/' + id].value).toMatchObject({ due: '2026-12-10' })
        }
        const reason = { 停止判明: 'stopped', 期限切れ: 'expired', 確認失敗: 'failed' }[condition]
        const assertHidden = async () => {
          for (const tab of [page, individual]) {
            await expect(card(tab, id).getByText('利用不可（' + reason + '）')).toBeVisible()
            await expect(card(tab, id).locator('input,textarea')).toHaveCount(0)
            await expect(card(tab, id).getByRole('button', { name: '明示保存' })).toHaveCount(0)
            await expect(card(tab, id)).not.toContainText(/TARGET|UNSAVED|DRAFT-BODY/)
            expect(await card(tab, id).evaluate(el => el.outerHTML)).not.toMatch(/TARGET|UNSAVED|DRAFT-BODY/)
          }
        }

        await operation.click()
        await expect(confirm(actor)).toBeVisible()
        await stop(local, [page, individual], condition, [id])
        await assertHidden()
        await expect(confirm(actor)).not.toContainText(/TARGET|UNSAVED|DRAFT-BODY|OTHER/)
        await confirm(actor).getByRole('button', { name: '取消' }).click()
        expect(await storage(actor)).toEqual(before)
        if (condition === '停止判明') {
          await expect(card(page, other).getByLabel('タイトル')).toHaveValue('OTHER-O')
          await fillTitle(page, other, 'OTHER-SESSION-DRAFT')
          await expect(card(page, other).getByLabel('タイトル')).toHaveValue('OTHER-SESSION-DRAFT')
        } else await expect(card(page, other).getByLabel('タイトル')).toHaveCount(0)

        local.setResponder(undefined)
        await local.publish(publication(3))
        await Promise.all([page, individual].map(tab => ms(tab, 0)))
        await Promise.all([page, individual].map(poll))
        await expectDraft(page, id, 'P')
        await expectDraft(individual, id, 'I')

        await stop(local, [page, individual], condition, [id], 4)
        await assertHidden()
        await breakWrite(actor, 'abort')
        await operation.click()
        await expect(confirm(actor)).not.toContainText(/TARGET|UNSAVED|DRAFT-BODY|OTHER/)
        await confirm(actor).getByRole('button', { name: '消去を確定' }).click()
        await expect(actor.getByText(/残存不明/)).toBeVisible()
        expect(await storage(actor)).toEqual(before)

        // Retry the atomic failure on the same page and under the same reason.
        await expect(card(actor, id).getByText('利用不可（' + reason + '）')).toBeVisible()
        await actor.getByRole('button', { name: '消去を再試行', exact: true }).click()
        await expect(confirm(actor)).not.toContainText(/TARGET|UNSAVED|DRAFT-BODY|OTHER/)
        await confirm(actor).getByRole('button', { name: '消去を確定' }).click()
        await expect(actor.getByText('消去しました', { exact: true })).toBeVisible()
        const after = await storage(actor)
        expect(after.data[target]).toBeUndefined()
        expect(after.pending).toEqual([])
        const independent = surface === 'I' ? 'P/' + id : 'I/' + id
        expect(after.data[independent]).toEqual(before.data[independent])
        expect(after.data['P/' + other]).toEqual(before.data['P/' + other])

        // A fresh visit has no previous lease. For expiry, keep the first request in flight.
        if (condition === '期限切れ') local.setResponder(() => {})
        if (action === 'P remove') {
          // Independent synthetic partial failure: only the placement is missing.
          await storage(actor, { data: { ...after.data, [target]: before.data[target] }, pending: [target] })
        }
        const visitor = await context.newPage()
        await controlledPolling(visitor)
        await visitor.goto(local.url + actorPath)
        const revisitReason = condition === '期限切れ' ? 'initial' : reason
        if (action === 'P remove') {
          await expect(card(visitor, id)).toHaveCount(0)
          const responses = () => visitor.evaluate(() => performance
            .getEntriesByType('resource').filter(entry => entry.name.includes('/publication.json')).length)
          if (condition === '期限切れ') expect(await responses()).toBe(0)
          else await expect.poll(responses).toBeGreaterThan(0)
          await visitor.getByRole('button', { name: '残存消去を再試行' }).click()
          await expect(confirm(visitor)).not.toContainText(/TARGET|UNSAVED|DRAFT-BODY|OTHER/)
          await confirm(visitor).getByRole('button', { name: '消去を確定' }).click()
          await expect(visitor.getByText('消去しました', { exact: true })).toBeVisible()
        } else {
          await expect(card(visitor, id).getByText('利用不可（' + revisitReason + '）')).toBeVisible()
          await expect(card(visitor, id).locator('input,textarea')).toHaveCount(0)
          await expect(card(visitor, id).getByRole('button', { name: 'この面の保存内容を消去' })).toBeEnabled()
        }
        await visitor.reload()
        expect((await storage(visitor)).data[target]).toBeUndefined()
        expect((await storage(visitor)).data[independent]).toEqual(before.data[independent])
        expect((await storage(visitor)).data['P/' + other]).toEqual(before.data['P/' + other])

        local.setResponder(undefined)
        await local.publish(publication(5))
        await Promise.all([page, individual].map(tab => ms(tab, 0)))
        await Promise.all([actor, stale].map(poll))
        if (action !== 'P remove') {
          await expect(card(actor, id).getByLabel('タイトル')).toHaveValue('')
        } else {
          await expect(card(actor, id)).toHaveCount(0)
        }
        await card(stale, id).getByRole('button', { name: '明示保存' }).click()
        await expect(stale.getByText(/別タブで変更済みです/)).toBeVisible()
        expect((await storage(actor)).data[target]).toBeUndefined()
        expect(await readFile((await download.path())!, 'utf8')).toBe('poc:poc_source_alpha')
        info.annotations.push({ type: '停止理由 / 再訪', description: reason + ' / ' + revisitReason })
      })
    }
  }
}
