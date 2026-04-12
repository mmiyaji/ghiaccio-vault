import { expect, test } from '@playwright/test'

test('dashboard loads and shows seeded sections', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'Ghiaccio Vault' })).toBeVisible()
  await expect(page.locator('.summary-grid')).toBeVisible()
})

test('scan action imports a new inbox asset in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: /スキャン/ }).click()
  await expect(page.getByText('Scanned 1 files / imported 1 assets')).toBeVisible()
})

test('storage and preset forms add rows in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: '保管場所と取り込み設定' }).click()
  await page.getByLabel('storage-root-name').fill('Archive NAS')
  await page.getByLabel('storage-root-path').fill('C:/mock/archive-nas')
  await page.getByLabel('storage-root-type').selectOption('Network')
  await page.getByLabel('storage-root-role').selectOption('Archive')
  await page.getByRole('button', { name: '追加' }).first().click()
  await expect(page.getByText('Added storage root Archive NAS')).toBeVisible()

  await page.getByRole('button', { name: /整理ルール/ }).click()
  await page.getByLabel('preset-name').fill('カテゴリ整理')
  await page.getByLabel('preset-path-template').fill('{category}/{yyyy}/{mm}')
  await page.getByLabel('preset-tags').fill('archive, reviewed')
  await page.getByRole('button', { name: '追加' }).click()
  await expect(page.getByText('Added preset カテゴリ整理')).toBeVisible()
})

test('media tool paths can be saved in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: /保管場所/ }).click()
  await page.getByLabel('media-ffmpeg-path').fill('C:/Tools/ffmpeg/bin/ffmpeg.exe')
  await page.getByLabel('media-ffprobe-path').fill('C:/Tools/ffmpeg/bin/ffprobe.exe')
  await page.getByRole('button', { name: 'ツール設定を保存' }).click()

  await expect(page.getByText('Saved media tool configuration')).toBeVisible()
})

test('media tools can be auto-downloaded in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: /保管場所/ }).click()
  await page.getByRole('button', { name: 'FFmpeg を自動取得' }).click()

  await expect(page.getByText(/Downloaded FFmpeg tools/)).toBeVisible()
  await expect(page.getByLabel('media-ffmpeg-path')).toHaveValue(/ffmpeg\.exe$/)
  await expect(page.getByLabel('media-ffprobe-path')).toHaveValue(/ffprobe\.exe$/)
})

test('queue and run organization jobs from inbox workbench', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: '未整理一覧' }).click()
  await page.getByLabel('asset-asset-sample-001').click()
  await page.getByRole('button', { name: '撮影日で整理' }).click()
  await expect(page.getByText('Queued 1 job(s)')).toBeVisible()

  await page.getByRole('button', { name: /ジョブ/ }).click()
  await expect(page.getByText(/Processed 1 jobs/)).toBeVisible()
})

test('inbox can trigger media regeneration actions', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: '未整理一覧' }).click()
  await page.getByRole('button', { name: '未生成分を再取得' }).click()
  await expect(page.getByText(/Regenerated media info/)).toBeVisible()

  await page.getByLabel('asset-asset-sample-001').click()
  await page.getByRole('button', { name: '選択中を再取得' }).click()
  await expect(page.getByText(/asset-sample-001/)).toBeVisible()
})

test('inbox view controls switch layout and slider size', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: '未整理一覧' }).click()
  await page.getByLabel('inbox-view-list').click()
  await expect(page.locator('.asset-list')).toBeVisible()

  await page.getByLabel('inbox-sort-key').selectOption('duration')
  await page.getByLabel('inbox-thumbnail-size').fill('320')
  await page.getByLabel('inbox-view-grid').click()

  await expect(page.locator('.thumb-grid')).toBeVisible()
  await expect(page.locator('.thumb-grid')).toHaveAttribute('style', /320px/)
})

test('inbox loads more assets on demand', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: '未整理一覧' }).click()
  await expect(page.locator('.asset-tile')).toHaveCount(60)
  await page.getByRole('button', { name: 'さらに読み込む' }).click()
  await expect(page.locator('.asset-tile')).toHaveCount(120)
})

test('selected asset can switch primary thumbnail and add a custom thumbnail', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: '未整理一覧' }).click()
  await page.getByLabel('asset-asset-sample-001').click()
  await expect(page.locator('.scene-thumb-card')).toHaveCount(5)

  await page.locator('.scene-thumb-card').nth(1).click()
  await expect(page.locator('.scene-thumb-card.selected')).toHaveCount(1)

  await page.getByRole('spinbutton').fill('135')
  await page.getByRole('button', { name: 'この時間で追加' }).click()
  await expect(page.getByText('Generated thumbnail at 135s')).toBeVisible()
  await expect(page.locator('.scene-thumb-card')).toHaveCount(6)
})
