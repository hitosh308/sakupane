import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { card, confirm, expect, panel, path, put, refresh, storage, test } from './browser-fixture'
import { publication } from './server.mjs'

const tool = 'poc-count'
const sha = (input: string) => createHash('sha256').update(input).digest('hex')

for (const surface of ['I', 'P']) {
  test('E-01 ' + surface + ' T01–T05; output invalidation and surface separation', async ({ page, local, context }) => {
    await page.goto(local.url + (surface === 'I' ? path(tool) : '/panel/'))
    const counter = card(page, tool)
    const first = counter.getByRole('group', { name: '見出し' })
    const second = counter.getByRole('group', { name: '説明' })
    const firstText = first.getByLabel('本文')
    const secondText = second.getByLabel('本文')
    const run = counter.getByRole('button', { name: '計測' })
    const copy = counter.getByRole('button', { name: 'コピー' })
    await firstText.fill('日本A')
    await first.getByLabel('上限').fill('3')
    await secondText.fill('猫😀')
    await second.getByLabel('上限').fill('1')
    await run.click()
    await expect(counter.getByRole('listitem')).toHaveText(['見出し 3 / 残り 0 / 超過 0', '説明 2 / 残り -1 / 超過 1'])
    await expect(counter.getByText('超過欄 説明')).toBeVisible()
    await expect(copy).toBeEnabled()

    await firstText.fill('')
    await firstText.evaluate(field => {
      const payload = new DataTransfer()
      payload.setData('text/plain', 'e\u0301\r\n😀\r ')
      field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: payload, bubbles: true, cancelable: true }))
    })
    await first.getByLabel('上限').fill('12')
    await secondText.fill('')
    await second.getByLabel('上限').fill('0')
    await counter.getByLabel('単位').selectOption('bytes')
    await run.click()
    await expect(counter.getByRole('listitem')).toHaveText(['見出し 10 / 残り 2 / 超過 0', '説明 0 / 残り 0 / 超過 0'])
    await counter.getByLabel('改行を数える').uncheck()
    await expect(copy).toBeDisabled()
    await run.click()
    await expect(counter.getByText('見出し 8 / 残り 4 / 超過 0')).toBeVisible()
    await expect(firstText).toHaveValue('e\u0301\n😀\n ')

    await counter.getByLabel('単位').selectOption('scalar')
    await firstText.fill('🇯🇵')
    await first.getByLabel('上限').fill('1')
    await run.click()
    await expect(counter.getByText('見出し 2 / 残り -1 / 超過 1')).toBeVisible()
    await first.getByLabel('上限').fill('-1')
    await run.click()
    await expect(counter.getByText('E_LIMIT')).toBeVisible()
    await expect(copy).toBeDisabled()
    await expect(counter.getByRole('listitem')).toHaveCount(0)
    await first.getByLabel('上限').fill('1')
    await firstText.evaluate(field => {
      (field as HTMLTextAreaElement).value = String.fromCharCode(0xd800)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await run.click()
    await expect(counter.getByText('E_TEXT')).toBeVisible()
    await expect(copy).toBeDisabled()
    const other = await context.newPage()
    await other.goto(local.url + (surface === 'P' ? path(tool) : '/panel/'))
    await expect(card(other, tool).getByRole('group', { name: '見出し' }).getByLabel('本文')).toHaveValue('')
  })
}

for (const mode of ['drag', 'keyboard', 'click', 'tap'] as const) {
  test('E-02 ' + mode + ' move and resize with fixed order, size, focus and expanded state', async ({ browser, local }) => {
    const context = await browser.newContext({ hasTouch: mode === 'tap', viewport: { width: 1366, height: 900 } })
    try {
      const page = await context.newPage()
      const activate = async (button: ReturnType<typeof page.getByRole>) => {
        if (mode === 'keyboard') {
          // Traverse the native tab order, without focusing elements through the DOM.
          const count = await page.locator('button, a, input, select, textarea').count()
          for (let step = 0; step <= count; step++) {
            if (await button.evaluate(node => node === document.activeElement)) break
            await page.keyboard.press('Tab')
          }
          await expect(button).toBeFocused()
          await page.keyboard.press('Enter')
        } else if (mode === 'tap') await button.tap()
        else await button.click()
      }
      await page.goto(local.url + '/panel/')
      const count = card(page, tool)
      const note = card(page, 'poc-note')
      await expect(page.getByText('初期配置を保存しました')).toBeVisible()
      await expect(panel(page).getByRole('button', { name: '配置を削除' })).toHaveCount(0)
      if (mode !== 'keyboard') {
        await count.getByRole('group', { name: '見出し' }).getByLabel('本文').fill('KEEP')
        await activate(count.getByRole('button', { name: '計測' }))
      }
      await activate(page.getByRole('button', { name: '配置を編集' }))
      await expect(count).toHaveAttribute('data-position', '0')
      const width = count.getByRole('button', { name: '幅を変更' })
      const behind = count.getByRole('button', { name: '後へ' })
      async function drag(from: typeof width, to: typeof width) {
        await from.scrollIntoViewIfNeeded()
        const source = (await from.boundingBox())!
        const target = (await to.boundingBox())!
        const x = source.x + source.width / 2
        const y = source.y + source.height / 2
        const tx = target.x + target.width / 2
        const ty = target.y + target.height / 2
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + 12, y, { steps: 3 })
        await page.mouse.move(tx, ty, { steps: 8 })
        await page.mouse.move(tx + 1, ty)
        await page.mouse.up()
      }
      if (mode === 'drag') {
        await drag(count.getByRole('button', { name: '移動ハンドル、前へ' }), note.getByRole('heading'))
      } else await activate(behind)
      await expect(count).toHaveAttribute('data-position', '1')
      if (mode === 'drag') await drag(width, count.getByText('幅変更のドロップ先'))
      else await activate(width)
      await expect(count).toHaveAttribute('data-size', '2')
      const box = await count.boundingBox()
      const other = await note.boundingBox()
      expect(box!.width).toBeGreaterThan(other!.width)
      expect(box!.x >= other!.x + other!.width || box!.y >= other!.y + other!.height).toBe(true)
      const contrast = await count.getByRole('button', { name: '拡大', exact: true }).evaluate(element => {
        const luminance = (color: string) => {
          const channels = color.match(/\d+/g)!.slice(0, 3).map(Number).map(value => value / 255)
          const linear = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
          return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
        }
        const style = getComputedStyle(element)
        const bg = luminance(style.backgroundColor)
        const ratio = (color: string) => (bg + .05) / (luminance(color) + .05)
        return { text: ratio(style.color), border: ratio(style.borderTopColor) }
      })
      expect(contrast.text).toBeGreaterThanOrEqual(4.5)
      expect(contrast.border).toBeGreaterThanOrEqual(3)
      await activate(count.getByRole('button', { name: '拡大', exact: true }))
      await expect(count).toHaveClass(/expanded/)
      await activate(count.getByRole('button', { name: '元の配置に戻る' }))
      await expect(count).not.toHaveClass(/expanded/)
      if (mode !== 'keyboard') await expect(count.getByText(/見出し 4/)).toBeVisible()
      await activate(page.getByRole('button', { name: '編集を終了' }))
      await expect(page.getByText('配置を保存しました', { exact: true })).toBeVisible()
      await page.reload()
      await expect(count).toHaveAttribute('data-size', '2')
      await expect(count).toHaveAttribute('data-position', '1')
    } finally { await context.close() }
  })
}

test('E-03 30 placements at 320/390/768/1366/1920 CSS px, reflow and feature boundaries', async ({ page, local }) => {
  await page.setViewportSize({ width: 1366, height: 900 })
  await page.goto(local.url + '/panel/')
  await expect(panel(page).locator('.card')).toHaveCount(6)
  await expect(page.getByText('初期配置を保存しました')).toBeVisible()
  await page.getByRole('button', { name: 'メモを追加', exact: true }).click()
  await expect(page.getByText('配置済みです')).toBeVisible()
  await expect(card(page, 'poc-note')).toBeFocused()
  for (let n = 4; n <= 27; n++) {
    await page.getByRole('button', { name: '配置ダミー ' + n + 'を追加', exact: true }).click()
    await expect(card(page, 'poc-dummy-' + n)).toBeVisible()
  }
  await expect(panel(page).locator('.card')).toHaveCount(30)
  await page.getByRole('button', { name: '配置ダミー 28を追加', exact: true }).click()
  await expect(page.getByText('最大30件です')).toBeVisible()
  await expect(panel(page).locator('.card')).toHaveCount(30)
  const snapshot = await storage(page)
  const count = card(page, tool)
  await count.getByRole('group', { name: '見出し' }).getByLabel('本文').fill('KEEP-WIDTH')
  await count.getByRole('button', { name: '計測' }).click()
  for (const width of [1920, 1366, 768, 390, 320, 1366]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(count.getByText(/見出し 10/)).toBeVisible()
    const geometry = await panel(page).evaluate(node => ({
      columns: getComputedStyle(node).gridTemplateColumns.split(' ').length,
      scroll: document.documentElement.scrollWidth,
    }))
    expect(geometry).toEqual({ columns: width <= 390 ? 1 : 3, scroll: width })
    expect(await storage(page)).toEqual(snapshot)
  }
  await page.setViewportSize({ width: 320, height: 900 })
  await page.getByRole('button', { name: '配置を編集' }).click()
  await card(page, 'poc-dummy-27').getByRole('button', { name: '配置を削除' }).click()
  await confirm(page).getByRole('button', { name: '消去を確定' }).click()
  await expect(panel(page).locator('.card')).toHaveCount(29)
  await page.getByRole('button', { name: 'ToDoを追加', exact: true }).click()
  await expect(panel(page).locator('.card')).toHaveCount(30)
  await expect(card(page, 'poc-todo').getByLabel('タイトル')).toBeVisible()
})

test('E-04.B real Worker, output replacement, termination, busy controls, original hashes and URL release', async ({ page, local }, info) => {
  await page.addInitScript(() => {
    const NativeWorker = Worker
    const record = { created: 0, terminated: 0, urls: 0, revoked: 0 }
    Reflect.set(window, 'pocWorkerEvidence', record)
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) { super(url, options); record.created++ }
      terminate() { record.terminated++; super.terminate() }
    }
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = value => { record.urls++; return create(value) }
    URL.revokeObjectURL = value => { record.revoked++; revoke(value) }
  })
  await page.goto(local.url + '/panel/')
  const blob = card(page, 'poc-blob')
  const run = blob.getByRole('button', { name: '処理', exact: true })
  const output = blob.getByRole('link', { name: '結果の取得' })
  const source = blob.getByLabel('合成入力')
  await expect(page.getByText('初期配置を保存しました')).toBeVisible()
  await blob.getByRole('button', { name: '拡大', exact: true }).click()
  await run.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click() })
  await expect(blob.getByText('処理中', { exact: true })).toBeVisible()
  await expect(blob.getByRole('button', { name: '元の配置に戻る' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'パネルを初期化' })).toBeDisabled()
  await blob.getByRole('button', { name: '中断' }).click()
  await expect(output).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'pocWorkerEvidence').terminated)).toBe(1)
  await blob.getByRole('button', { name: '元の配置に戻る' }).click()
  await run.click()
  const inputA = sha('POC_SOURCE_ALPHA')
  const inputB = sha('POC_SOURCE_BETA')
  await expect(blob.getByText(inputA)).toBeVisible()
  await expect(blob.getByText(sha('poc:poc_source_alpha'))).toBeVisible()
  await run.click()
  await expect(output).toHaveCount(0)
  await expect(blob.getByText(inputA)).toBeVisible()
  await source.selectOption('B')
  await expect(output).toHaveCount(0)
  await blob.getByRole('button', { name: '合成失敗を実行' }).click()
  await expect(blob.getByText('処理失敗')).toBeVisible()
  await expect(output).toHaveCount(0)
  await run.click()
  await expect(blob.getByText(inputB)).toBeVisible()
  const download = page.waitForEvent('download')
  await output.click()
  const file = await download
  expect(await readFile((await file.path())!, 'utf8')).toBe('poc:poc_source_beta')
  expect(await file.suggestedFilename()).toBe('poc-result.txt')
  await blob.getByRole('button', { name: 'クリア' }).click()
  await expect(output).toHaveCount(0)
  const resources = await page.evaluate(() => Reflect.get(window, 'pocWorkerEvidence'))
  expect(resources).toEqual({ created: 5, terminated: 5, urls: 1, revoked: 1 })
  info.annotations.push({ type: 'worker and Blob URLs', description: JSON.stringify(resources) })
  expect((await storage(page)).data).toEqual({})
  await page.goto(local.url + path('poc-blob'))
  await expect(blob.getByRole('button', { name: '拡大', exact: true })).toHaveCount(0)
  await expect(source).toHaveValue('A')
  await expect(output).toHaveCount(0)
})

test('F-01 distinct data markers stay in memory/whitelisted storage and CSP renders safe input', async ({ page, local }) => {
  const observed: string[] = []
  const console: string[] = []
  page.on('request', request => observed.push(JSON.stringify({
    url: request.url(), ref: request.headers().referer, data: request.postData(), method: request.method(),
  })))
  page.on('console', entry => console.push(entry.text()))
  await page.addInitScript(() => {
    const violations: string[] = []
    Reflect.set(window, 'pocCsp', violations)
    document.addEventListener('securitypolicyviolation', e => violations.push(e.violatedDirective))
  })
  const response = await page.goto(local.url + '/panel/')
  expect(response!.headers()['content-security-policy']).toContain("default-src 'none'")
  expect(response!.headers()['referrer-policy']).toBe('no-referrer')
  expect(response!.headers()['x-content-type-options']).toBe('nosniff')
  const count = card(page, tool)
  await count.getByRole('group', { name: '見出し' }).getByLabel('本文').fill('<b>F01-MARKER-INPUT</b>')
  await count.getByRole('button', { name: '計測' }).click()
  await expect(count.getByText(/見出し 23/)).toBeVisible()
  await expect(count.locator('b')).toHaveCount(0)
  await card(page, 'poc-blob').getByRole('button', { name: '処理', exact: true }).click()
  await expect(card(page, 'poc-blob').getByRole('link', { name: '結果の取得' })).toBeVisible()
  await put(page, 'poc-note', 'F01-MARKER-SAVED')
  await refresh(page)
  const persistence = JSON.stringify(await storage(page))
  expect(persistence).toContain('F01-MARKER-SAVED')
  expect(persistence).not.toMatch(/F01-MARKER-INPUT|poc-result\.txt|POC_SOURCE|poc_source/)
  expect(await page.evaluate(() => [sessionStorage.length, localStorage.length])).toEqual([0, 0])
  for (const entry of observed.map(event => JSON.parse(event))) {
    const url = new URL(entry.url)
    expect(url.origin).toBe(local.url)
    expect(url.pathname).toMatch(/^\/(?:panel\/|publication\.json|_astro\/[\w.-]+)$/)
    expect(entry.method).toBe('GET')
    expect(entry.data).toBeNull()
    expect(entry.ref ?? '').toBe('')
  }
  expect(JSON.stringify(observed) + console.join(' ')).not.toMatch(/F01-MARKER|poc-result\.txt|POC_SOURCE|poc_source/)
  expect(await page.evaluate(() => Reflect.get(window, 'pocCsp'))).toEqual([])
})

test('F-02 no-JS SEO, catalog search/filters, forbidden direct URLs and panel addition', async ({ page, browser, local, request }) => {
  const noJs = await browser.newContext({ javaScriptEnabled: false })
  try {
    const staticPage = await noJs.newPage()
    await staticPage.goto(local.url + '/catalog/')
    await staticPage.getByRole('link', { name: '文字数計測' }).click()
    await expect(staticPage).toHaveTitle('文字数計測 | 共通基盤PoC')
    await expect(staticPage.getByText('文字数計測のブラウザ内操作を合成データで確認するページです。')).toBeVisible()
    await expect(staticPage.locator('meta[name="description"]')).toHaveAttribute('content', /文字数計測/)
    await expect(staticPage.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://poc.example.invalid/tools/poc-count/')
    const xml = await (await request.get(local.url + '/sitemap.xml')).text()
    expect(xml).toContain('<loc>https://poc.example.invalid/tools/poc-count/</loc>')
    expect(xml).not.toMatch(/poc-unpublished|poc-gated|\/erase\//)
  } finally { await noJs.close() }
  await page.goto(local.url + '/catalog/')
  await page.getByLabel('カテゴリ').selectOption('常設')
  await page.getByLabel('検索').fill('ToDo')
  await expect(page.locator('.listing li')).toHaveCount(1)
  await page.getByRole('button', { name: 'ToDoを追加' }).click()
  await expect(page.getByText('配置を保存しました', { exact: true })).toBeVisible()
  await page.getByLabel('検索').fill('存在しない')
  await expect(page.getByText('該当するツールはありません。')).toBeVisible()
  await page.goto(local.url + path('poc-individual'))
  await expect(page.getByRole('button', { name: 'マイパネルに追加' })).toHaveCount(0)
  for (const id of ['poc-unpublished', 'poc-gated', 'poc-nonexistent']) {
    expect((await request.get(local.url + path(id))).status()).toBe(404)
  }
  await local.publish(publication(2, ['poc-blob']))
  await page.goto(local.url + '/catalog/')
  await expect(page.getByRole('link', { name: 'メモ', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '疑似ファイル処理' })).toHaveCount(0)
  await page.goto(local.url + path('poc-blob'))
  await expect(card(page, 'poc-blob').getByText(/stopped/)).toBeVisible()
  await expect(card(page, 'poc-blob').getByRole('button', { name: 'マイパネルに追加' })).toHaveCount(0)
  await page.goto(local.url + '/panel/')
  await expect(card(page, 'poc-todo')).toBeVisible()
})
