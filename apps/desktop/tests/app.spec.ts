import { expect, test, type Page } from '@playwright/test'

async function openReview(page: Page) {
  await page.getByRole('button', { name: '順送りレビュー' }).click({ force: true })
}

async function openInbox(page: Page) {
  await page.getByRole('button', { name: /未整理一覧|譛ｪ謨ｴ逅・ｸ隕ｧ/ }).click({ force: true })
}

test('dashboard loads and shows seeded sections', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'Ghiaccio Vault' })).toBeVisible()
  await expect(page.locator('.summary-grid')).toBeVisible()
})

test('scan action imports a new inbox asset in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: /スキャン|繧ｹ繧ｭ繝｣繝ｳ/ }).click()
  await expect(
    page.getByText('Scanned 1 files / new 1 / changed 0 / unchanged 0 / missing 0 / queued 1 media job(s)'),
  ).toBeVisible()
  await page.getByRole('button', { name: /メディア処理を実行|processing/i }).click()
  await expect(page.getByText('Processed 1 media job(s), failed 0')).toBeVisible()
})

test('storage and preset forms add rows in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: /保管場所|菫晉ｮ｡蝣ｴ/ }).click()
  await page.getByLabel('storage-root-name').fill('Archive NAS')
  await page.getByLabel('storage-root-path').fill('C:/mock/archive-nas')
  await page.getByLabel('storage-root-type').selectOption('Network')
  await page.getByLabel('storage-root-role').selectOption('Archive')
  await page.getByRole('button', { name: /追加|霑ｽ蜉/ }).first().click()
  await expect(page.getByText('Added storage root Archive NAS')).toBeVisible()

  await page.getByRole('button', { name: /整理ルール|謨ｴ逅・Ν繝ｼ繝ｫ/ }).click()
  await page.getByLabel('preset-name').fill('カテゴリ整理')
  await page.getByLabel('preset-path-template').fill('{category}/{yyyy}/{mm}')
  await page.getByLabel('preset-tags').fill('archive, reviewed')
  await page.getByRole('button', { name: /追加|霑ｽ蜉/ }).click()
  await expect(page.getByText(/Added preset/)).toBeVisible()
})

test('media tool paths can be saved in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: /保管場所|菫晉ｮ｡蝣ｴ/ }).click()
  await page.getByLabel('media-ffmpeg-path').fill('C:/Tools/ffmpeg/bin/ffmpeg.exe')
  await page.getByLabel('media-ffprobe-path').fill('C:/Tools/ffmpeg/bin/ffprobe.exe')
  await page.getByRole('button', { name: /保存|菫晏ｭ・/ }).click()

  await expect(page.getByText('Saved media tool configuration')).toBeVisible()
})

test('media tools can be auto-downloaded in browser mock mode', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: /保管場所|菫晉ｮ｡蝣ｴ/ }).click()
  await page.getByRole('button', { name: /FFmpeg/ }).click()

  await expect(page.getByText(/Downloaded FFmpeg tools/)).toBeVisible()
  await expect(page.getByLabel('media-ffmpeg-path')).toHaveValue(/ffmpeg\.exe$/)
  await expect(page.getByLabel('media-ffprobe-path')).toHaveValue(/ffprobe\.exe$/)
})

test('queue and run organization jobs from inbox workbench', async ({ page }) => {
  await page.goto('/')

  await openInbox(page)
  await page.getByLabel('asset-asset-sample-001').click()
  await page.getByRole('button', { name: '撮影日で整理' }).click()
  await expect(page.getByText('Queued 1 job(s)')).toBeVisible()

  await page.getByRole('button', { name: /ジョブ|繧ｸ繝ｧ繝・/ }).click()
  await expect(page.getByText(/Processed 1 jobs/)).toBeVisible()
})

test('inbox view controls switch layout and slider size', async ({ page }) => {
  await page.goto('/')

  await openInbox(page)
  await page.getByLabel('inbox-view-list').click()
  await expect(page.locator('.asset-list')).toBeVisible()

  await page.getByLabel('inbox-sort-key').selectOption('fileTimestamp')
  await page.getByLabel('inbox-sort-direction').selectOption('desc')
  await page.getByLabel('inbox-review-filter').selectOption('New')
  await page.getByLabel('inbox-search-query').fill('clip-0')
  await page.getByLabel('inbox-thumbnail-size').fill('320')
  await page.getByLabel('inbox-view-grid').click()

  await expect(page.locator('.thumb-grid')).toBeVisible()
  await expect(page.locator('.thumb-grid')).toHaveAttribute('style', /320px/)
})

test('inbox loads more assets on demand', async ({ page }) => {
  await page.goto('/')

  await openInbox(page)
  await expect(page.locator('.asset-tile')).toHaveCount(60)
  await page.getByRole('button', { name: /さらに読み込む|隱ｭ縺ｿ霎ｼ/ }).click()
  await expect(page.locator('.asset-tile')).toHaveCount(120)
})

test('search filter remains stable after debounce', async ({ page }) => {
  await page.goto('/')

  await openInbox(page)
  await page.getByLabel('inbox-search-query').fill('clip-180')
  await expect(page.locator('.asset-tile')).toHaveCount(1)
  await page.waitForTimeout(700)
  await expect(page.locator('.asset-tile')).toHaveCount(1)
})

test('health filter hides and shows problematic assets', async ({ page }) => {
  await page.goto('/')

  await openInbox(page)
  await page.getByLabel('inbox-search-query').fill('clip-007')
  await expect(page.locator('.asset-tile')).toHaveCount(0)
  await page.getByLabel('inbox-health-filter').selectOption('all')
  await expect(page.locator('.asset-tile')).toHaveCount(1)
  await expect(page.locator('.asset-health-badge')).toContainText('ProbeFailed')
})

test('review mode queues a triage decision and advances', async ({ page }) => {
  await page.goto('/')

  await openReview(page)
  await expect(page.getByRole('heading', { name: '順送りレビュー' })).toBeVisible()
  await expect(page.locator('.review-video')).toBeVisible()
  await expect(page.locator('.scene-thumb-card')).toHaveCount(5)

  await page.locator('.scene-thumb-card').nth(1).click()
  await page.getByLabel('review-custom-tag').fill('needs-cut')
  await page.getByLabel('review-add-tag').click()
  await page.getByLabel('review-queue-next').click()

  await expect(page.getByText(/Queued .* from review mode/)).toBeVisible()
})

test('selected asset can preview, confirm, and add a custom thumbnail', async ({ page }) => {
  await page.goto('/')

  await openInbox(page)
  await page.getByLabel('asset-asset-sample-001').click()
  await expect(page.locator('.scene-thumb-card')).toHaveCount(5)
  await expect(page.locator('.scene-thumb-card').first()).toContainText('01:30')

  await page.locator('.scene-thumb-card').nth(1).click()
  await page.getByLabel('confirm-primary-thumbnail').click()
  await expect(page.locator('.scene-thumb-card.selected')).toHaveCount(1)

  await page.getByLabel('thumbnail-hours').selectOption('00')
  await page.getByLabel('thumbnail-minutes').selectOption('02')
  await page.getByLabel('thumbnail-seconds').selectOption('15')
  await page.getByLabel('generate-thumbnail-at').click()
  await expect(page.getByText('Generated thumbnail at 135s')).toBeVisible()
  await expect(page.locator('.scene-thumb-card')).toHaveCount(6)
  await expect(page.locator('.scene-thumb-card')).toContainText(['02:15'])
})

test('selected asset can regenerate non-primary thumbnails randomly', async ({ page }) => {
  await page.goto('/')

  await openInbox(page)
  await page.getByLabel('asset-asset-sample-001').click()
  await page.getByLabel('regenerate-non-primary-random').click()

  await expect(page.getByText('Regenerated non-primary thumbnails (4)')).toBeVisible()
})

test('random regeneration backfills scene thumbnails when only primary exists', async ({ page }) => {
  await page.goto('/')

  await openInbox(page)
  await page.getByLabel('asset-asset-sample-002').click()
  await expect(page.locator('.scene-thumb-card')).toHaveCount(1)

  await page.getByLabel('regenerate-non-primary-random').click()

  await expect(page.getByText('Regenerated non-primary thumbnails (4)')).toBeVisible()
  await expect(page.locator('.scene-thumb-card')).toHaveCount(5)
})

test('inbox supports sidebar collapse and batch asset regeneration', async ({ page }) => {
  await page.goto('/')

  await openInbox(page)
  await page.getByLabel('toggle-sidebar-pinned').click()
  await expect(page.locator('.app-shell')).toHaveClass(/sidebar-collapsed/)
  await page.getByLabel('open-sidebar-drawer').click()
  await expect(page.locator('.sidebar')).toHaveClass(/sidebar--drawer-open/)
  await page.getByLabel('close-sidebar-drawer').first().click()

  await page.locator('.asset-check input[type="checkbox"]').nth(0).check()
  await page.locator('.asset-check input[type="checkbox"]').nth(1).check()
  await page.getByLabel('regenerate-selected-assets').click()

  await expect(page.getByText('Regenerated media info for 2 asset(s)')).toBeVisible()
})
