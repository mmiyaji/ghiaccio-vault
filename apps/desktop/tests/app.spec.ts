import { expect, test } from '@playwright/test'

test('dashboard loads and shows seeded sections', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'Ghiaccio Vault' })).toBeVisible()
  await expect(page.locator('.summary-grid')).toBeVisible()
})

test('scan action imports a new inbox asset in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: /スキャン|蜿悶ｊ霎ｼ/ }).click()
  await expect(page.getByText('Scanned 1 files / imported 1 assets')).toBeVisible()
})

test('storage and preset forms add rows in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: /險ｭ螳|取り込み設定|保管場所/ }).click()
  await page.getByLabel('storage-root-name').fill('Archive NAS')
  await page.getByLabel('storage-root-path').fill('C:/mock/archive-nas')
  await page.getByLabel('storage-root-type').selectOption('Network')
  await page.getByLabel('storage-root-role').selectOption('Archive')
  await page.getByRole('button', { name: /追加|霑ｽ蜉/ }).first().click()

  await expect(page.getByText('Added storage root Archive NAS')).toBeVisible()

  await page.getByRole('button', { name: /謨ｴ逅・Ν繝ｼ繝ｫ|整理ルール/ }).click()
  await page.getByLabel('preset-name').fill('カテゴリ整理')
  await page.getByLabel('preset-path-template').fill('{category}/{yyyy}/{mm}')
  await page.getByLabel('preset-tags').fill('archive, reviewed')
  await page.getByRole('button', { name: /追加|霑ｽ蜉/ }).click()

  await expect(page.getByText('Added preset カテゴリ整理')).toBeVisible()
})

test('queue and run organization jobs from inbox workbench', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: /譛ｪ謨ｴ逅・ｸ隕ｧ|未整理一覧/ }).click()
  await page.getByLabel('asset-asset-sample-001').click()
  await page.getByRole('button', { name: /謦ｮ蠖ｱ譌･縺ｧ謨ｴ逅・|撮影日で整理/ }).click()
  await expect(page.getByText('Queued 1 job(s)')).toBeVisible()

  await page.getByRole('button', { name: /ジョブを実行|螳溯｡・/ }).click()
  await expect(page.getByText(/Processed 1 jobs/)).toBeVisible()
})

test('inbox view controls switch layout and sort options', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: /譛ｪ謨ｴ逅・ｸ隕ｧ|未整理一覧/ }).click()
  await page.getByLabel('inbox-view-list').click()
  await expect(page.locator('.asset-list')).toBeVisible()

  await page.getByLabel('inbox-sort-key').selectOption('duration')
  await page.getByLabel('inbox-thumbnail-size').selectOption('large')
  await page.getByLabel('inbox-view-grid').click()

  await expect(page.locator('.thumb-grid-large')).toBeVisible()
})
