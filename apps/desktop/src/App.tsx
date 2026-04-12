import { useEffect, useMemo, useState } from 'react'
import './App.css'
import { invokeCommand } from './desktopApi'
import { DashboardSection } from './app/sections/DashboardSection'
import { InboxSection } from './app/sections/InboxSection'
import { PresetsSection } from './app/sections/PresetsSection'
import { StorageSection } from './app/sections/StorageSection'
import { durationToSeconds } from './app/labels'
import {
  initialMediaToolsForm,
  initialPresetForm,
  initialStorageRootForm,
  initialWatchFolderForm,
  type BootstrapState,
  type DashboardData,
  type InboxOverviewData,
  type InboxSortKey,
  type InboxViewMode,
  type JobExecutionResult,
  type MediaToolsConfig,
  type OperationResult,
  type Section,
  type StorageConfigurationData,
} from './app/types'

function App() {
  const [summary, setSummary] = useState('Connecting to desktop shell...')
  const [bootstrap, setBootstrap] = useState<BootstrapState | null>(null)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [configuration, setConfiguration] = useState<StorageConfigurationData | null>(null)
  const [inboxOverview, setInboxOverview] = useState<InboxOverviewData | null>(null)
  const [mediaTools, setMediaTools] = useState<MediaToolsConfig>(initialMediaToolsForm)
  const [section, setSection] = useState<Section>('dashboard')
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null)
  const [storageRootForm, setStorageRootForm] = useState(initialStorageRootForm)
  const [watchFolderForm, setWatchFolderForm] = useState(initialWatchFolderForm)
  const [presetForm, setPresetForm] = useState(initialPresetForm)
  const [message, setMessage] = useState('')
  const [isScanning, setIsScanning] = useState(false)
  const [isRunningJobs, setIsRunningJobs] = useState(false)
  const [isDownloadingMediaTools, setIsDownloadingMediaTools] = useState(false)
  const [downloadOverlayMessage, setDownloadOverlayMessage] = useState('FFmpeg をダウンロードしています...')
  const [isRegeneratingMedia, setIsRegeneratingMedia] = useState(false)
  const [regenerationMessage, setRegenerationMessage] = useState<string | null>(null)
  const [inboxViewMode, setInboxViewMode] = useState<InboxViewMode>('grid')
  const [inboxSortKey, setInboxSortKey] = useState<InboxSortKey>('title')
  const [thumbnailSize, setThumbnailSize] = useState(220)

  async function refreshAll() {
    const [summaryText, bootstrapState, dashboardData, configData, inboxData, mediaToolsConfig] = await Promise.all([
      invokeCommand<string>('app_summary').catch(() => 'Web preview mode active.'),
      invokeCommand<BootstrapState>('bootstrap_storage_state').catch(() => null),
      invokeCommand<DashboardData>('dashboard_data').catch(() => null),
      invokeCommand<StorageConfigurationData>('storage_configuration').catch(() => null),
      invokeCommand<InboxOverviewData>('inbox_overview').catch(() => null),
      invokeCommand<MediaToolsConfig>('media_tools_configuration').catch(() => initialMediaToolsForm),
    ])

    setSummary(summaryText)
    setBootstrap(bootstrapState)
    setDashboard(dashboardData)
    setConfiguration(configData)
    setInboxOverview(inboxData)
    setMediaTools(mediaToolsConfig)

    const firstStorageRootId = configData?.storageRoots[0]?.id ?? ''
    if (!watchFolderForm.storageRootId && firstStorageRootId) {
      setWatchFolderForm((current) => ({ ...current, storageRootId: firstStorageRootId }))
    }
    if (!presetForm.targetStorageRootId && firstStorageRootId) {
      setPresetForm((current) => ({ ...current, targetStorageRootId: firstStorageRootId }))
    }
  }

  useEffect(() => {
    void refreshAll()
  }, [])

  const storageRoots = configuration?.storageRoots ?? []
  const inboxAssets = inboxOverview?.assets ?? []

  const sortedInboxAssets = useMemo(() => {
    const items = [...inboxAssets]
    items.sort((left, right) => {
      switch (inboxSortKey) {
        case 'source':
          return left.sourceName.localeCompare(right.sourceName)
        case 'duration':
          return durationToSeconds(right.duration) - durationToSeconds(left.duration)
        case 'review':
          return left.reviewStatus.localeCompare(right.reviewStatus)
        case 'title':
        default:
          return left.title.localeCompare(right.title)
      }
    })
    return items
  }, [inboxAssets, inboxSortKey])

  const selectedAsset =
    sortedInboxAssets.find((asset) => asset.id === selectedAssetId) ?? sortedInboxAssets[0] ?? null

  useEffect(() => {
    if (!selectedAssetId && sortedInboxAssets[0]) {
      setSelectedAssetId(sortedInboxAssets[0].id)
    }
  }, [sortedInboxAssets, selectedAssetId])

  async function submitStorageRoot() {
    const result = await invokeCommand<OperationResult>('add_storage_root', { input: storageRootForm })
    setMessage(result.message)
    setStorageRootForm(initialStorageRootForm)
    await refreshAll()
  }

  async function submitWatchFolder() {
    const result = await invokeCommand<OperationResult>('add_watch_folder', { input: watchFolderForm })
    setMessage(result.message)
    setWatchFolderForm((current) => ({ ...initialWatchFolderForm, storageRootId: current.storageRootId }))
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
    await refreshAll()
  }

  async function downloadMediaTools() {
    setIsDownloadingMediaTools(true)
    setDownloadOverlayMessage('FFmpeg をダウンロードしています...')
    setMessage('FFmpeg をダウンロードしています...')
    try {
      const result = await invokeCommand<OperationResult>('download_media_tools')
      setMessage(result.message)
      await refreshAll()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setIsDownloadingMediaTools(false)
    }
  }

  async function cancelMediaToolsDownload() {
    setDownloadOverlayMessage('キャンセルしています...')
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
    if (!selectedAsset) return
    setIsRegeneratingMedia(true)
    setRegenerationMessage(`${selectedAsset.title} の情報を更新しています...`)
    try {
      const result = await invokeCommand<OperationResult>('regenerate_asset_media', {
        input: { assetId: selectedAsset.id },
      })
      setMessage(result.message)
      await refreshAll()
    } finally {
      setIsRegeneratingMedia(false)
      setRegenerationMessage(null)
    }
  }

  async function regenerateMissingMedia() {
    setIsRegeneratingMedia(true)
    setRegenerationMessage('未生成のサムネイルと動画情報を再取得しています...')
    try {
      const result = await invokeCommand<OperationResult>('regenerate_missing_media')
      setMessage(result.message)
      await refreshAll()
    } finally {
      setIsRegeneratingMedia(false)
      setRegenerationMessage(null)
    }
  }

  async function runJobs() {
    setIsRunningJobs(true)
    setMessage('ジョブを実行しています...')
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
    setMessage('取り込み元をスキャンしています...')
    try {
      const result = await invokeCommand<OperationResult>('scan_all_watch_folders')
      setMessage(result.message)
      await refreshAll()
    } finally {
      setIsScanning(false)
    }
  }

  return (
    <main className="app-shell">
      {isDownloadingMediaTools ? (
        <div className="blocking-overlay" role="alertdialog" aria-modal="true" aria-labelledby="download-overlay-title">
          <div className="blocking-overlay__panel">
            <div className="blocking-overlay__spinner" aria-hidden="true" />
            <p className="panel-kicker">ダウンロード中</p>
            <h2 id="download-overlay-title">FFmpeg ツールを取得しています</h2>
            <p className="panel-copy">{downloadOverlayMessage}</p>
            <div className="blocking-overlay__actions">
              <button type="button" className="button secondary" onClick={() => void cancelMediaToolsDownload()}>
                キャンセル
              </button>
              <span className="blocking-overlay__hint">キャンセルしない場合は完了までお待ちください。</span>
            </div>
          </div>
        </div>
      ) : null}

      <aside className="sidebar">
        <div className="sidebar-head">
          <p className="eyebrow">Desktop Organizer</p>
          <h1>Ghiaccio Vault</h1>
          <p className="lead">
            複数の保管場所にある未整理動画を一つの未整理一覧に集約し、整理ルールで移動・複製するための画面です。
          </p>
        </div>

        <nav className="sidebar-nav" aria-label="主メニュー">
          <button type="button" className={`nav-item ${section === 'dashboard' ? 'active' : ''}`} onClick={() => setSection('dashboard')}>ダッシュボード</button>
          <button type="button" className={`nav-item ${section === 'inbox' ? 'active' : ''}`} onClick={() => setSection('inbox')}>未整理一覧</button>
          <button type="button" className={`nav-item ${section === 'storage' ? 'active' : ''}`} onClick={() => setSection('storage')}>保管場所と取り込み設定</button>
          <button type="button" className={`nav-item ${section === 'presets' ? 'active' : ''}`} onClick={() => setSection('presets')}>整理ルール</button>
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
          <button type="button" className="button secondary" onClick={() => void scanWatchSources()} disabled={isScanning || isDownloadingMediaTools}>
            {isScanning ? 'スキャン中...' : '取り込み元をスキャン'}
          </button>
          <button type="button" className="button primary" onClick={() => void runJobs()} disabled={isRunningJobs || isDownloadingMediaTools}>
            {isRunningJobs ? 'ジョブ実行中...' : 'キュー済みジョブを実行'}
          </button>
          <button type="button" className="button secondary" onClick={() => void refreshAll()} disabled={isDownloadingMediaTools}>
            読み直し
          </button>
        </div>
      </aside>

      <div className="dashboard" aria-hidden={isDownloadingMediaTools}>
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
        {section === 'inbox' && inboxOverview ? (
          <InboxSection
            assets={sortedInboxAssets}
            presets={inboxOverview.presets}
            selectedAsset={selectedAsset}
            selectedAssetId={selectedAssetId}
            inboxViewMode={inboxViewMode}
            inboxSortKey={inboxSortKey}
            thumbnailSize={thumbnailSize}
            onSelectAsset={setSelectedAssetId}
            onViewModeChange={setInboxViewMode}
            onSortKeyChange={setInboxSortKey}
            onThumbnailSizeChange={setThumbnailSize}
            onQueuePreset={queuePreset}
            onRegenerateSelected={regenerateSelectedMedia}
            onRegenerateMissing={regenerateMissingMedia}
            isRegenerating={isRegeneratingMedia}
            regenerationMessage={regenerationMessage}
          />
        ) : null}
      </div>
    </main>
  )
}

export default App
