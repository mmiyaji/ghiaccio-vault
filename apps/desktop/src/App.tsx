import { useEffect, useState } from 'react'
import './App.css'
import { DashboardSection } from './app/sections/DashboardSection'
import { InboxSection } from './app/sections/InboxSection'
import { PresetsSection } from './app/sections/PresetsSection'
import { StorageSection } from './app/sections/StorageSection'
import {
  type AssetDetailData,
  type BootstrapState,
  type DashboardData,
  type DashboardPreset,
  type InboxAssetRow,
  type InboxPageData,
  type InboxSortKey,
  type InboxViewMode,
  type JobExecutionResult,
  type MediaToolsConfig,
  type OperationResult,
  type Section,
  type StorageConfigurationData,
  initialMediaToolsForm,
  initialPresetForm,
  initialStorageRootForm,
  initialWatchFolderForm,
} from './app/types'
import { invokeCommand } from './desktopApi'

const INBOX_PAGE_SIZE = 60

function sectionTitle(section: Section) {
  switch (section) {
    case 'dashboard':
      return 'ダッシュボード'
    case 'inbox':
      return '未整理一覧'
    case 'storage':
      return '保管場所と取り込み設定'
    case 'presets':
      return '整理ルール'
    default:
      return ''
  }
}

function App() {
  const [summary, setSummary] = useState('Connecting to desktop shell...')
  const [bootstrap, setBootstrap] = useState<BootstrapState | null>(null)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [configuration, setConfiguration] = useState<StorageConfigurationData | null>(null)
  const [inboxAssets, setInboxAssets] = useState<InboxAssetRow[]>([])
  const [inboxPresets, setInboxPresets] = useState<DashboardPreset[]>([])
  const [inboxTotal, setInboxTotal] = useState(0)
  const [inboxHasMore, setInboxHasMore] = useState(false)
  const [isLoadingInbox, setIsLoadingInbox] = useState(false)
  const [selectedAssetDetail, setSelectedAssetDetail] = useState<AssetDetailData | null>(null)
  const [mediaTools, setMediaTools] = useState<MediaToolsConfig>(initialMediaToolsForm)
  const [section, setSection] = useState<Section>('dashboard')
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null)
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([])
  const [isSidebarPinned, setIsSidebarPinned] = useState(true)
  const [isSidebarDrawerOpen, setIsSidebarDrawerOpen] = useState(false)
  const [storageRootForm, setStorageRootForm] = useState(initialStorageRootForm)
  const [watchFolderForm, setWatchFolderForm] = useState(initialWatchFolderForm)
  const [presetForm, setPresetForm] = useState(initialPresetForm)
  const [message, setMessage] = useState('')
  const [isScanning, setIsScanning] = useState(false)
  const [isRunningJobs, setIsRunningJobs] = useState(false)
  const [isDownloadingMediaTools, setIsDownloadingMediaTools] = useState(false)
  const [downloadOverlayMessage, setDownloadOverlayMessage] = useState(
    'FFmpeg をダウンロードしています。',
  )
  const [isRegeneratingMedia, setIsRegeneratingMedia] = useState(false)
  const [regenerationMessage, setRegenerationMessage] = useState<string | null>(null)
  const [inboxViewMode, setInboxViewMode] = useState<InboxViewMode>('grid')
  const [inboxSortKey, setInboxSortKey] = useState<InboxSortKey>('title')
  const [thumbnailSize, setThumbnailSize] = useState(220)

  async function refreshShellState() {
    const [summaryText, bootstrapState, dashboardData, configData, mediaToolsConfig] =
      await Promise.all([
        invokeCommand<string>('app_summary').catch(() => 'Web preview mode active.'),
        invokeCommand<BootstrapState>('bootstrap_storage_state').catch(() => null),
        invokeCommand<DashboardData>('dashboard_data').catch(() => null),
        invokeCommand<StorageConfigurationData>('storage_configuration').catch(() => null),
        invokeCommand<MediaToolsConfig>('media_tools_configuration').catch(
          () => initialMediaToolsForm,
        ),
      ])

    setSummary(summaryText)
    setBootstrap(bootstrapState)
    setDashboard(dashboardData)
    setConfiguration(configData)
    setMediaTools(mediaToolsConfig)

    const firstStorageRootId = configData?.storageRoots[0]?.id ?? ''
    if (!watchFolderForm.storageRootId && firstStorageRootId) {
      setWatchFolderForm((current) => ({ ...current, storageRootId: firstStorageRootId }))
    }
    if (!presetForm.targetStorageRootId && firstStorageRootId) {
      setPresetForm((current) => ({ ...current, targetStorageRootId: firstStorageRootId }))
    }
  }

  async function refreshInboxPage(reset: boolean) {
    setIsLoadingInbox(true)

    try {
      const data = await invokeCommand<InboxPageData>('inbox_assets_page', {
        input: {
          offset: reset ? 0 : inboxAssets.length,
          limit: INBOX_PAGE_SIZE,
          sortKey: inboxSortKey,
        },
      }).catch(() => null)

      if (!data) {
        if (reset) {
          setInboxAssets([])
          setInboxPresets([])
          setInboxTotal(0)
          setInboxHasMore(false)
        }
        return
      }

      setInboxPresets(data.presets)
      setInboxTotal(data.total)
      setInboxHasMore(data.hasMore)
      setInboxAssets((current) => {
        if (reset) return data.assets

        const seen = new Set(current.map((asset) => asset.id))
        return [...current, ...data.assets.filter((asset) => !seen.has(asset.id))]
      })
    } finally {
      setIsLoadingInbox(false)
    }
  }

  async function refreshAll() {
    await refreshShellState()
    await refreshInboxPage(true)
  }

  useEffect(() => {
    void refreshAll()
  }, [])

  useEffect(() => {
    void refreshInboxPage(true)
  }, [inboxSortKey])

  const storageRoots = configuration?.storageRoots ?? []
  const selectedAsset =
    inboxAssets.find((asset) => asset.id === selectedAssetId) ?? inboxAssets[0] ?? null

  useEffect(() => {
    if (!selectedAssetId && inboxAssets[0]) {
      setSelectedAssetId(inboxAssets[0].id)
    }
  }, [inboxAssets, selectedAssetId])

  useEffect(() => {
    if (selectedAssetId && !inboxAssets.some((asset) => asset.id === selectedAssetId)) {
      setSelectedAssetId(inboxAssets[0]?.id ?? null)
    }
  }, [inboxAssets, selectedAssetId])

  useEffect(() => {
    setSelectedAssetIds((current) =>
      current.filter((assetId) => inboxAssets.some((asset) => asset.id === assetId)),
    )
  }, [inboxAssets])

  useEffect(() => {
    async function loadSelectedAssetDetail() {
      if (!selectedAssetId) {
        setSelectedAssetDetail(null)
        return
      }

      const detail = await invokeCommand<AssetDetailData>('asset_detail', {
        input: { assetId: selectedAssetId },
      }).catch(() => null)
      setSelectedAssetDetail(detail)
    }

    void loadSelectedAssetDetail()
  }, [selectedAssetId, inboxAssets])

  async function submitStorageRoot() {
    const result = await invokeCommand<OperationResult>('add_storage_root', {
      input: storageRootForm,
    })
    setMessage(result.message)
    setStorageRootForm(initialStorageRootForm)
    await refreshAll()
  }

  async function submitWatchFolder() {
    const result = await invokeCommand<OperationResult>('add_watch_folder', {
      input: watchFolderForm,
    })
    setMessage(result.message)
    setWatchFolderForm((current) => ({
      ...initialWatchFolderForm,
      storageRootId: current.storageRootId,
    }))
    await refreshAll()
  }

  async function submitPreset() {
    const result = await invokeCommand<OperationResult>('add_preset', {
      input: {
        ...presetForm,
        favoriteTargetStorageRootId: presetForm.favoriteTargetStorageRootId || null,
        defaultTags: presetForm.defaultTags
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
      },
    })
    setMessage(result.message)
    setPresetForm((current) => ({
      ...initialPresetForm,
      targetStorageRootId: current.targetStorageRootId,
    }))
    await refreshAll()
  }

  async function saveMediaTools() {
    const result = await invokeCommand<OperationResult>('save_media_tools_configuration', {
      input: mediaTools,
    })
    setMessage(result.message)
    await refreshShellState()
  }

  async function downloadMediaTools() {
    setIsDownloadingMediaTools(true)
    setDownloadOverlayMessage('FFmpeg をダウンロードしています。')
    setMessage('FFmpeg をダウンロードしています。')

    try {
      const result = await invokeCommand<OperationResult>('download_media_tools')
      setMessage(result.message)
      await refreshShellState()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setIsDownloadingMediaTools(false)
    }
  }

  async function cancelMediaToolsDownload() {
    setDownloadOverlayMessage('キャンセルしています。')
    const result = await invokeCommand<OperationResult>('cancel_media_tools_download')
    setMessage(result.message)
  }

  async function queuePreset(presetId: string) {
    if (!selectedAsset) return
    const result = await invokeCommand<OperationResult>('queue_organization_for_asset', {
      input: { assetId: selectedAsset.id, presetId },
    })
    setMessage(result.message)
    await refreshAll()
  }

  async function regenerateSelectedMedia() {
    const assetIds =
      selectedAssetIds.length > 0 ? selectedAssetIds : selectedAsset ? [selectedAsset.id] : []
    if (assetIds.length === 0) return

    setIsRegeneratingMedia(true)
    setRegenerationMessage(
      assetIds.length === 1
        ? `${selectedAsset?.title ?? '選択中の動画'} の再取得を実行しています。`
        : `${assetIds.length} 件の動画を再取得しています。`,
    )

    try {
      const result =
        assetIds.length === 1
          ? await invokeCommand<OperationResult>('regenerate_asset_media', {
              input: { assetId: assetIds[0] },
            })
          : await invokeCommand<OperationResult>('regenerate_assets_media', {
              input: { assetIds },
            })
      setMessage(result.message)
      await refreshInboxPage(true)
      if (selectedAssetId && assetIds.includes(selectedAssetId)) {
        const detail = await invokeCommand<AssetDetailData>('asset_detail', {
          input: { assetId: selectedAssetId },
        }).catch(() => null)
        setSelectedAssetDetail(detail)
      }
    } finally {
      setIsRegeneratingMedia(false)
      setRegenerationMessage(null)
    }
  }

  async function regenerateMissingMedia() {
    setIsRegeneratingMedia(true)
    setRegenerationMessage('未生成のサムネイルと動画情報を再取得しています。')

    try {
      const result = await invokeCommand<OperationResult>('regenerate_missing_media')
      setMessage(result.message)
      await refreshInboxPage(true)
      if (selectedAsset) {
        const detail = await invokeCommand<AssetDetailData>('asset_detail', {
          input: { assetId: selectedAsset.id },
        }).catch(() => null)
        setSelectedAssetDetail(detail)
      }
    } finally {
      setIsRegeneratingMedia(false)
      setRegenerationMessage(null)
    }
  }

  async function regenerateNonPrimaryRandom() {
    if (!selectedAsset) return
    setIsRegeneratingMedia(true)
    setRegenerationMessage('代表以外の候補サムネイルをランダムに再取得しています。')

    try {
      const result = await invokeCommand<OperationResult>(
        'regenerate_non_primary_thumbnails_random',
        {
          input: { assetId: selectedAsset.id },
        },
      )
      setMessage(result.message)
      const detail = await invokeCommand<AssetDetailData>('asset_detail', {
        input: { assetId: selectedAsset.id },
      }).catch(() => null)
      setSelectedAssetDetail(detail)
    } finally {
      setIsRegeneratingMedia(false)
      setRegenerationMessage(null)
    }
  }

  async function runJobs() {
    setIsRunningJobs(true)
    setMessage('ジョブを実行しています。')

    try {
      const result = await invokeCommand<JobExecutionResult>('run_pending_jobs')
      setMessage(`${result.message} / success=${result.succeeded} failed=${result.failed}`)
      await refreshAll()
    } finally {
      setIsRunningJobs(false)
    }
  }

  async function scanWatchSources() {
    setIsScanning(true)
    setMessage('取り込み元をスキャンしています。')

    try {
      const result = await invokeCommand<OperationResult>('scan_all_watch_folders')
      setMessage(result.message)
      await refreshAll()
    } finally {
      setIsScanning(false)
    }
  }

  async function selectPrimaryThumbnail(thumbnailId: string) {
    if (!selectedAsset) return
    const result = await invokeCommand<OperationResult>('select_primary_thumbnail', {
      input: { assetId: selectedAsset.id, thumbnailId },
    })
    setMessage(result.message)
    await refreshInboxPage(true)
    const detail = await invokeCommand<AssetDetailData>('asset_detail', {
      input: { assetId: selectedAsset.id },
    }).catch(() => null)
    setSelectedAssetDetail(detail)
  }

  async function generateThumbnailAt(timeSeconds: number) {
    if (!selectedAsset) return
    const result = await invokeCommand<OperationResult>('generate_thumbnail_at', {
      input: { assetId: selectedAsset.id, timeSeconds },
    })
    setMessage(result.message)
    const detail = await invokeCommand<AssetDetailData>('asset_detail', {
      input: { assetId: selectedAsset.id },
    }).catch(() => null)
    setSelectedAssetDetail(detail)
  }

  function toggleAssetSelection(assetId: string) {
    setSelectedAssetIds((current) =>
      current.includes(assetId)
        ? current.filter((value) => value !== assetId)
        : [...current, assetId],
    )
  }

  function selectVisibleAssets() {
    setSelectedAssetIds(inboxAssets.map((asset) => asset.id))
  }

  function clearAssetSelection() {
    setSelectedAssetIds([])
  }

  function openSidebarDrawer() {
    setIsSidebarDrawerOpen(true)
  }

  function closeSidebarDrawer() {
    setIsSidebarDrawerOpen(false)
  }

  function toggleSidebarPinned() {
    setIsSidebarPinned((current) => {
      const next = !current
      if (next) {
        closeSidebarDrawer()
      }
      return next
    })
  }

  function handleSectionChange(nextSection: Section) {
    setSection(nextSection)
    if (!isSidebarPinned) {
      closeSidebarDrawer()
    }
  }

  return (
    <main className={`app-shell ${isSidebarPinned ? 'sidebar-pinned' : 'sidebar-collapsed'}`}>
      {isDownloadingMediaTools ? (
        <div
          className="blocking-overlay"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="download-overlay-title"
        >
          <div className="blocking-overlay__panel">
            <div className="blocking-overlay__spinner" aria-hidden="true" />
            <p className="panel-kicker">ダウンロード中</p>
            <h2 id="download-overlay-title">FFmpeg ツールを取得しています</h2>
            <p className="panel-copy">{downloadOverlayMessage}</p>
            <div className="blocking-overlay__actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => void cancelMediaToolsDownload()}
              >
                キャンセル
              </button>
              <span className="blocking-overlay__hint">
                キャンセルしない場合は完了までお待ちください。
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {!isSidebarPinned && isSidebarDrawerOpen ? (
        <button
          type="button"
          className="sidebar-drawer-backdrop"
          aria-label="close-sidebar-drawer"
          onClick={closeSidebarDrawer}
        />
      ) : null}

      <aside
        className={`sidebar ${!isSidebarPinned ? 'sidebar--drawer' : ''} ${
          isSidebarDrawerOpen ? 'sidebar--drawer-open' : ''
        }`}
      >
        <div className="sidebar-head">
          <div className="sidebar-head__top">
            <div>
              <p className="eyebrow">Desktop Organizer</p>
              <h1>Ghiaccio Vault</h1>
            </div>
            <div className="sidebar-head__actions">
              {!isSidebarPinned ? (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="close-sidebar-drawer"
                  onClick={closeSidebarDrawer}
                >
                  <span
                    className="icon-button__glyph icon-button__glyph--close"
                    aria-hidden="true"
                  />
                </button>
              ) : null}
              <button
                type="button"
                className="icon-button"
                aria-label="toggle-sidebar-pinned"
                onClick={toggleSidebarPinned}
              >
                <span
                  className={`icon-button__glyph ${
                    isSidebarPinned
                      ? 'icon-button__glyph--panel-close'
                      : 'icon-button__glyph--panel-open'
                  }`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
          <p className="lead">
            複数の保管場所にある未整理動画を一つの一覧に集約し、整理ルールで移動や複製を進めるための画面です。
          </p>
        </div>

        <nav className="sidebar-nav" aria-label="主ナビゲーション">
          <button
            type="button"
            className={`nav-item ${section === 'dashboard' ? 'active' : ''}`}
            onClick={() => handleSectionChange('dashboard')}
          >
            ダッシュボード
          </button>
          <button
            type="button"
            className={`nav-item ${section === 'inbox' ? 'active' : ''}`}
            onClick={() => handleSectionChange('inbox')}
          >
            未整理一覧
          </button>
          <button
            type="button"
            className={`nav-item ${section === 'storage' ? 'active' : ''}`}
            onClick={() => handleSectionChange('storage')}
          >
            保管場所と取り込み設定
          </button>
          <button
            type="button"
            className={`nav-item ${section === 'presets' ? 'active' : ''}`}
            onClick={() => handleSectionChange('presets')}
          >
            整理ルール
          </button>
        </nav>

        <div className="status-card sidebar-status">
          <span className="status-label">アプリ状態</span>
          <strong>{summary}</strong>
          {bootstrap ? (
            <div className="status-meta">
              <span>{bootstrap.status}</span>
              <code>{bootstrap.databasePath}</code>
              <span>{bootstrap.inboxModel}</span>
            </div>
          ) : null}
          {message ? <span>{message}</span> : null}
        </div>

        <div className="sidebar-actions">
          <button
            type="button"
            className="button secondary"
            onClick={() => void scanWatchSources()}
            disabled={isScanning || isDownloadingMediaTools}
          >
            {isScanning ? 'スキャン中...' : '取り込み元をスキャン'}
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => void runJobs()}
            disabled={isRunningJobs || isDownloadingMediaTools}
          >
            {isRunningJobs ? '実行中...' : 'キュー済みジョブを実行'}
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => void refreshAll()}
            disabled={isDownloadingMediaTools}
          >
            読み直し
          </button>
        </div>
      </aside>

      <div className="dashboard" aria-hidden={isDownloadingMediaTools}>
        <header className="app-topbar">
          <div className="app-topbar__left">
            {!isSidebarPinned ? (
              <button
                type="button"
                className="icon-button"
                aria-label="open-sidebar-drawer"
                onClick={openSidebarDrawer}
              >
                <span className="icon-button__glyph icon-button__glyph--menu" aria-hidden="true" />
              </button>
            ) : null}
            <div className="app-topbar__titles">
              <span className="panel-kicker">作業画面</span>
              <strong>{sectionTitle(section)}</strong>
            </div>
          </div>
        </header>

        {section === 'dashboard' && dashboard ? <DashboardSection dashboard={dashboard} /> : null}
        {section === 'storage' && configuration ? (
          <StorageSection
            configuration={configuration}
            storageRootForm={storageRootForm}
            watchFolderForm={watchFolderForm}
            mediaTools={mediaTools}
            onStorageRootFormChange={setStorageRootForm}
            onWatchFolderFormChange={setWatchFolderForm}
            onMediaToolsChange={setMediaTools}
            onSubmitStorageRoot={submitStorageRoot}
            onSubmitWatchFolder={submitWatchFolder}
            onSaveMediaTools={saveMediaTools}
            onDownloadMediaTools={downloadMediaTools}
          />
        ) : null}
        {section === 'presets' && configuration ? (
          <PresetsSection
            configuration={configuration}
            presetForm={presetForm}
            storageRoots={storageRoots}
            onPresetFormChange={setPresetForm}
            onSubmitPreset={submitPreset}
          />
        ) : null}
        {section === 'inbox' ? (
          <InboxSection
            assets={inboxAssets}
            presets={inboxPresets}
            assetDetail={selectedAssetDetail}
            totalAssets={inboxTotal}
            hasMore={inboxHasMore}
            isLoadingMore={isLoadingInbox}
            selectedAsset={selectedAsset}
            selectedAssetId={selectedAssetId}
            selectedAssetIds={selectedAssetIds}
            inboxViewMode={inboxViewMode}
            inboxSortKey={inboxSortKey}
            thumbnailSize={thumbnailSize}
            onSelectAsset={setSelectedAssetId}
            onToggleAssetSelection={toggleAssetSelection}
            onSelectVisibleAssets={selectVisibleAssets}
            onClearAssetSelection={clearAssetSelection}
            onViewModeChange={setInboxViewMode}
            onSortKeyChange={setInboxSortKey}
            onThumbnailSizeChange={setThumbnailSize}
            onQueuePreset={queuePreset}
            onRegenerateSelected={regenerateSelectedMedia}
            onRegenerateMissing={regenerateMissingMedia}
            onRegenerateNonPrimaryRandom={regenerateNonPrimaryRandom}
            onSelectPrimaryThumbnail={selectPrimaryThumbnail}
            onGenerateThumbnailAt={generateThumbnailAt}
            onLoadMore={() => void refreshInboxPage(false)}
            isRegenerating={isRegeneratingMedia}
            regenerationMessage={regenerationMessage}
          />
        ) : null}
      </div>
    </main>
  )
}

export default App
