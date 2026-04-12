import { expect, test } from '@playwright/test'

test('dashboard loads and shows seeded sections', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'Ghiaccio Vault' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '論理 inbox と整理キューの現在地' })).toBeVisible()
  await expect(page.getByText('未整理ソース')).toBeVisible()
  await expect(page.getByText('キュー中ジョブ')).toBeVisible()
})

test('scan action imports a new inbox asset in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: 'watch source をスキャン' }).click()
  await expect(page.getByText('Scanned 1 files / imported 1 assets')).toBeVisible()

  await page.getByRole('button', { name: '未整理一覧' }).click()
  await expect(page.getByText('scan-imported.mp4')).toBeVisible()
})

test('storage and preset forms add rows in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: 'ストレージ設定' }).click()
  await page.getByLabel('storage-root-name').fill('Archive NAS')
  await page.getByLabel('storage-root-path').fill('C:/mock/archive-nas')
  await page.getByLabel('storage-root-type').selectOption('Network')
  await page.getByLabel('storage-root-role').selectOption('Archive')
  await page.getByRole('button', { name: '保存' }).first().click()

  await expect(page.getByText('Added storage root Archive NAS')).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Archive NAS' })).toBeVisible()

  await page.getByRole('button', { name: '整理プリセット' }).click()
  await page.getByLabel('preset-name').fill('カテゴリ保管')
  await page.getByLabel('preset-path-template').fill('{category}/{yyyy}/{mm}')
  await page.getByLabel('preset-tags').fill('archive, reviewed')
  await page.getByRole('button', { name: '保存' }).click()

  await expect(page.getByText('Added preset カテゴリ保管')).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'カテゴリ保管' })).toBeVisible()
})

test('queue and run organization jobs from inbox workbench', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: '未整理一覧' }).click()
  await page.getByLabel('asset-asset-sample-001').click()
  await page.getByRole('button', { name: '撮影日で整理' }).click()
  await expect(page.getByText('Queued 1 job(s)')).toBeVisible()

  await page.getByRole('button', { name: 'キュー済みジョブを実行' }).click()
  await expect(page.getByText(/Processed 1 jobs/)).toBeVisible()

  await page.getByRole('button', { name: 'ダッシュボード' }).click()
  await expect(page.getByText('キュー中ジョブ')).toBeVisible()
  await expect(page.getByText('running 0 / failed 0')).toBeVisible()
})
