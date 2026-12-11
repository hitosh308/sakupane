import { expect, test, type Page } from '@playwright/test'
import { application } from '../src/lib/release.ts'
import { tool, toolPath } from '../src/lib/tool.ts'

test.use({ baseURL: process.env.SAKUPANE_TEST_URL })

function publication(page: Page, state = { allow: true, revision: 1 }) {
  return page.route('**/publication.json?*', route => route.fulfill({
    headers: { date: new Date().toUTCString(), 'cache-control': 'no-store' },
    json: {
      format: 1, channel: 'preview', apps: [application], revision: state.revision,
      allow: { [tool.id]: state.allow },
    },
  }))
}

function field(page: Page, number = 1) {
  return page.getByRole('group', { name: `原稿欄 ${number}`, exact: true })
}

const result = (page: Page) => page.getByRole('region', { name: '計測結果' })
const calculate = (page: Page) => page.getByRole('button', { name: '計測', exact: true }).click()

for (const [surface, url] of [['個別', toolPath], ['ウィジェット', '/panel/']] as const) {
  test(`E-01 T01–T05 ${surface}の値・エラーと旧出力の失効`, async ({ page }) => {
    await publication(page)
    await page.goto(url)
    await field(page).getByLabel('ラベル（任意）').fill('見出し')
    await field(page).getByLabel('本文', { exact: true }).fill('日本A')
    await field(page).getByLabel('上限（任意）').fill('3')
    await page.getByRole('button', { name: '原稿欄を追加' }).click()
    await field(page, 2).getByLabel('ラベル（任意）').fill('説明')
    await field(page, 2).getByLabel('本文', { exact: true }).fill('猫😀')
    await field(page, 2).getByLabel('上限（任意）').fill('1')
    await calculate(page)
    await expect(result(page)).toContainText('見出し：3 ／ 残り 0 ／ 超過 0')
    await expect(result(page)).toContainText('説明：2 ／ 残り -1 ／ 超過 1')
    await expect(result(page)).toContainText('上限を超えた欄：説明')

    await page.getByRole('button', { name: 'クリア' }).click()
    await page.getByLabel('数え方').selectOption('utf8_bytes')
    await field(page).getByLabel('本文', { exact: true }).evaluate(node => {
      const element = node as HTMLTextAreaElement
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', 'é\r\n😀\r ')
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    })
    await field(page).getByLabel('上限（任意）').fill('12')
    await page.getByRole('button', { name: '原稿欄を追加' }).click()
    await field(page, 2).getByLabel('上限（任意）').fill('0')
    await calculate(page)
    await expect(result(page)).toContainText('原稿欄 1：10 ／ 残り 2')
    await expect(result(page)).toContainText('原稿欄 2：0 ／ 残り 0')
    await page.getByRole('checkbox', { name: '改行を数える' }).uncheck()
    await expect(result(page)).toHaveCount(0)
    await calculate(page)
    await expect(result(page)).toContainText('原稿欄 1：8')
    await expect(field(page).getByLabel('本文', { exact: true })).toHaveValue('é\n😀\n ')

    await page.getByLabel('数え方').selectOption('unicode_scalar')
    await field(page).getByLabel('本文', { exact: true }).fill('🇯🇵')
    await field(page).getByLabel('上限（任意）').fill('1')
    await calculate(page)
    await expect(result(page)).toContainText('原稿欄 1：2 ／ 残り -1 ／ 超過 1')
    await field(page).getByLabel('上限（任意）').fill('-1')
    await calculate(page)
    await expect(page.getByText('E_LIMIT', { exact: true })).toBeVisible()
    await expect(field(page).getByLabel('上限（任意）')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByRole('button', { name: '結果をコピー' })).toBeDisabled()

    await field(page).getByLabel('上限（任意）').fill('')
    await field(page).getByLabel('本文', { exact: true }).evaluate(node => {
      const element = node as HTMLTextAreaElement
      element.value = String.fromCharCode(0xd800)
      element.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await calculate(page)
    await expect(page.getByText('E_TEXT', { exact: true })).toBeVisible()
    await expect(result(page)).toHaveCount(0)
  })
}

test('COM-01/02 PNL-03 四画面・検索・3経路の追加と面の分離', async ({ page }) => {
  await publication(page)
  await page.goto('/')
  await page.getByRole('link', { name: 'ツールを探す' }).click()
  for (const query of ['掲載先ごと', '原稿チェック', tool.name]) {
    await page.getByRole('searchbox').fill(query)
    await expect(page.getByText('1件のツール', { exact: true })).toBeVisible()
  }
  await page.getByRole('searchbox').fill('該当しない語')
  await expect(page.getByText('0件のツール', { exact: true })).toBeVisible()
  await page.getByRole('searchbox').clear()
  await page.getByRole('button', { name: 'マイパネルに追加' }).click()
  await expect(page.getByText('パネルの配置を保存しました。')).toBeVisible()
  await page.getByRole('link', { name: tool.name }).click()
  await field(page).getByLabel('本文', { exact: true }).fill('INDIVIDUAL_SYNTHETIC')
  await page.getByRole('button', { name: 'マイパネルに追加' }).click()
  await expect(page.getByText('このツールはすでにマイパネルにあります。')).toBeVisible()
  await page.getByRole('link', { name: 'マイパネルの配置を開く' }).click()
  await expect(field(page).getByLabel('本文', { exact: true })).toHaveValue('')
  await page.getByRole('button', { name: '配置を編集' }).click()
  await page.getByRole('button', { name: '配置を削除' }).click()
  await page.getByRole('button', { name: '削除を確定' }).click()
  await expect(page.getByText('配置は空です。', { exact: false })).toBeVisible()
  await page.reload()
  await expect(page.getByText('配置は空です。', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: `${tool.name}を追加` }).click()
  await expect(field(page).getByLabel('本文', { exact: true })).toHaveValue('')
})

test('E-02/03 取消・キーボード移動・ドラッグ・拡大復帰・狭幅・再訪', async ({ page }) => {
  await publication(page)
  await page.setViewportSize({ width: 1100, height: 850 })
  await page.goto('/panel/')
  const input = field(page).getByLabel('本文', { exact: true })
  await input.fill('PANEL_SYNTHETIC')
  await calculate(page)
  await page.getByRole('button', { name: '配置を編集' }).click()
  await page.getByRole('button', { name: '配置を削除' }).click()
  await expect(page.getByRole('dialog')).toContainText('ウィジェット内の入力と結果も消去されます。')
  await page.getByRole('button', { name: '取消' }).click()
  await expect(input).toHaveValue('PANEL_SYNTHETIC')
  await page.getByRole('button', { name: '右へ移動' }).press('Enter')
  await expect(page.locator('#text-length')).toHaveClass(/right/)
  const resize = page.getByRole('button', { name: '全幅にする' })
  await resize.dragTo(page.getByText('ドロップして全幅に変更'))
  await expect(page.locator('#text-length')).toHaveClass(/wide/)
  await page.getByRole('button', { name: '拡大', exact: true }).click()
  await page.getByRole('button', { name: '元の表示に戻す' }).click()
  await expect(input).toHaveValue('PANEL_SYNTHETIC')
  await expect(result(page)).toBeVisible()
  await page.setViewportSize({ width: 320, height: 750 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1100, height: 850 })
  await page.reload()
  await expect(page.locator('#text-length')).toHaveClass(/wide/)
  await expect(input).toHaveValue('')
})

test('PNL-06/09 古いタブの更新拒否と配置の非復活', async ({ page, context }) => {
  await publication(page)
  await page.goto('/panel/')
  await expect(field(page)).toBeVisible()
  const other = await context.newPage()
  await publication(other)
  await other.goto('/panel/')
  await expect(field(other)).toBeVisible()
  await page.getByRole('button', { name: '配置を編集' }).click()
  await page.getByRole('button', { name: '配置を削除' }).click()
  await page.getByRole('button', { name: '削除を確定' }).click()
  await expect(page.getByText('パネルの配置を保存しました。')).toBeVisible()
  await other.getByRole('button', { name: '配置を編集' }).click()
  await other.getByRole('button', { name: '右へ移動' }).click()
  await expect(other.getByText(/別のタブで配置が更新されました/)).toBeVisible()
  await other.reload()
  await expect(other.getByText('配置は空です。', { exact: false })).toBeVisible()
})

test('C-03/C-04/COM-04 休止復帰・停止で旧入力と結果が再表示されず非送信', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => { requests.push(request.url() + (request.postData() ?? '')) })
  const state = { allow: true, revision: 1 }
  await publication(page, state)
  await page.goto(toolPath)
  await field(page).getByLabel('本文', { exact: true }).fill('UNSENT_SYNTHETIC')
  await calculate(page)
  await expect(result(page)).toBeVisible()
  state.allow = false
  state.revision++
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByText('このツールの提供を停止しています。')).toBeVisible()
  await expect(field(page)).toHaveCount(0)
  await expect(result(page)).toHaveCount(0)
  state.allow = true
  state.revision++
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(field(page).getByLabel('本文', { exact: true })).toHaveValue('')
  await expect(result(page)).toHaveCount(0)
  expect(requests.some(value => value.includes('UNSENT_SYNTHETIC'))).toBe(false)
  expect(requests.every(value => value.startsWith(new URL(page.url()).origin + '/'))).toBe(true)
})

test('TCM-08 コピーを拒否された場合は手動選択の案内を表示する', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => { throw new DOMException('Denied', 'NotAllowedError') } },
    })
  })
  await publication(page)
  await page.goto(toolPath)
  await field(page).getByLabel('本文', { exact: true }).fill('COPY_SYNTHETIC')
  await calculate(page)
  await page.getByRole('button', { name: '結果をコピー' }).click()
  await expect(page.getByText(/手動でコピーしてください/)).toBeVisible()
  await expect(result(page)).toBeVisible()
})

test('A-02/F-02 未知のURLは操作不可、プレビューは検索対象外', async ({ page }) => {
  expect((await page.goto('/tools/unknown/'))?.status()).toBe(404)
  await page.goto(toolPath)
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex, nofollow')
  expect(await (await page.request.get('/sitemap.xml')).text()).not.toContain(toolPath)
})
