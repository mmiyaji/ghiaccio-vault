import { useEffect, useState } from 'react'
import './App.css'
import { invokeCommand } from './desktopApi'

type BootstrapState = { databasePath: string; inboxModel: string; status: string }
type DashboardWatchSource = { name: string; path: string; mode: string; status: string; assets: string }
type DashboardStorageTarget = { id: string; name: string; note: string; path: string; policy: string }
type DashboardPreset = { id: string; name: string; action: string; result: string }
type DashboardJobSummary = { queued: number; running: number; failed: number; succeeded: number }
type DashboardData = {
  watchSources: DashboardWatchSource[]
  storageTargets: DashboardStorageTarget[]
  presets: DashboardPreset[]
  sceneFrames: string[]
  jobSummary: DashboardJobSummary
}

type StorageRootRow = {
  id: string
  name: string
  role: string
  storageType: string
  availability: string
  writable: boolean
  path: string
}
type WatchFolderRow = {
  id: string
  storageRootId: string
  storageRootName: string
  area: string
  scanMode: string
  enabled: boolean
  path: string
}
type PresetRow = {
  id: string
  name: string
  action: string
  targetStorageRootId: string
  target: string
  favoriteTargetStorageRootId: string | null
  favoriteTarget: string | null
  pathTemplate: string
  tags: string[]
  favoriteCopyEnabled: boolean
}
type StorageConfigurationData = {
  storageRoots: StorageRootRow[]
  watchFolders: WatchFolderRow[]
  presets: PresetRow[]
}

type InboxAssetRow = {
  id: string
  title: string
  sourceName: string
  path: string
  duration: string
  resolution: string
  reviewStatus: string
  tags: string[]
  retentionClass: string
  sceneLabel: string
  summary: string
}
type InboxOverviewData = { assets: InboxAssetRow[]; presets: DashboardPreset[] }
type OperationResult = { message: string }
type JobExecutionResult = { processed: number; succeeded: number; failed: number; message: string }
type Section = 'dashboard' | 'inbox' | 'storage' | 'presets'

const initialStorageRootForm = {
  name: '',
  path: '',
  storageType: 'Local',
  role: 'InboxSource',
  availability: 'Online',
  writable: true,
}

const initialWatchFolderForm = {
  name: '',
  storageRootId: '',
  path: '',
  area: 'Inbox',
  scanMode: 'Watch',
  enabled: true,
}

const initialPresetForm = {
  name: '',
  targetStorageRootId: '',
  targetPathTemplate: '{yyyy}/{mm}/{dd}',
  action: 'Move',
  favoriteTargetStorageRootId: '',
  favoriteCopyEnabled: false,
  defaultTags: '',
}

function App() {
  const [summary, setSummary] = useState('Connecting to desktop shell...')
  const [bootstrap, setBootstrap] = useState<BootstrapState | null>(null)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [configuration, setConfiguration] = useState<StorageConfigurationData | null>(null)
  const [inboxOverview, setInboxOverview] = useState<InboxOverviewData | null>(null)
  const [section, setSection] = useState<Section>('dashboard')
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null)
  const [storageRootForm, setStorageRootForm] = useState(initialStorageRootForm)
  const [watchFolderForm, setWatchFolderForm] = useState(initialWatchFolderForm)
  const [presetForm, setPresetForm] = useState(initialPresetForm)
  const [message, setMessage] = useState('')

  async function refreshAll() {
    const [summaryText, bootstrapState, dashboardData, configData, inboxData] = await Promise.all([
      invokeCommand<string>('app_summary').catch(() => 'Web preview mode active.'),
      invokeCommand<BootstrapState>('bootstrap_storage_state').catch(() => null),
      invokeCommand<DashboardData>('dashboard_data').catch(() => null),
      invokeCommand<StorageConfigurationData>('storage_configuration').catch(() => null),
      invokeCommand<InboxOverviewData>('inbox_overview').catch(() => null),
    ])

    setSummary(summaryText)
    setBootstrap(bootstrapState)
    setDashboard(dashboardData)
    setConfiguration(configData)
    setInboxOverview(inboxData)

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
  const watchFolders = configuration?.watchFolders ?? []
  const presets = configuration?.presets ?? []
  const inboxAssets = inboxOverview?.assets ?? []
  const selectedAsset = inboxAssets.find((asset) => asset.id === selectedAssetId) ?? inboxAssets[0] ?? null

  useEffect(() => {
    if (!selectedAssetId && inboxAssets[0]) {
      setSelectedAssetId(inboxAssets[0].id)
    }
  }, [inboxAssets, selectedAssetId])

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

  async function queuePreset(presetId: string) {
    if (!selectedAsset) return
    const result = await invokeCommand<OperationResult>('queue_organization_for_asset', {
      input: { assetId: selectedAsset.id, presetId },
    })
    setMessage(result.message)
    await refreshAll()
  }

  async function runJobs() {
    const result = await invokeCommand<JobExecutionResult>('run_pending_jobs')
    setMessage(`${result.message} / success=${result.succeeded} failed=${result.failed}`)
    await refreshAll()
  }

  async function scanWatchSources() {
    const result = await invokeCommand<OperationResult>('scan_all_watch_folders')
    setMessage(result.message)
    await refreshAll()
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-head">
          <p className="eyebrow">ダッシュボード</p>
          <h1>Ghiaccio Vault</h1>
          <p className="lead">複数ストレージの未整理動画を束ねて確認し、preset で整理するデスクトップ管理画面です。</p>
        </div>

        <nav className="sidebar-nav" aria-label="主メニュー">
          {(['dashboard', 'inbox', 'storage', 'presets'] as Section[]).map((item) => (
            <button key={item} type="button" className={`nav-item ${section === item ? 'active' : ''}`} onClick={() => setSection(item)}>
              {item === 'dashboard' && 'ダッシュボード'}
              {item === 'inbox' && '未整理一覧'}
              {item === 'storage' && 'ストレージ設定'}
              {item === 'presets' && '整理プリセット'}
            </button>
          ))}
        </nav>

        <div className="status-card sidebar-status">
          <span className="status-label">デスクトップ状態</span>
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
          <button type="button" className="button secondary" onClick={() => void scanWatchSources()}>
            watch source をスキャン
          </button>
          <button type="button" className="button primary" onClick={() => void runJobs()}>
            キュー済みジョブを実行
          </button>
          <button type="button" className="button secondary" onClick={() => void refreshAll()}>
            再読み込み
          </button>
        </div>
      </aside>

      <div className="dashboard">
        {section === 'dashboard' && dashboard ? (
          <>
            <section className="hero-panel">
              <div className="section-heading"><div><p className="panel-kicker">状況</p><h2>論理 inbox と整理キューの現在地</h2></div></div>
              <div className="notification-banner">
                <div>
                  <strong>整理ジョブは queue と execute を分離しています。</strong>
                  <p>preset 適用で job を積み、実行ボタンで move/copy を処理します。お気に入り preset は copy job を追加します。</p>
                </div>
                <span className="chip-label neutral">設計反映済み</span>
              </div>
              <div className="summary-grid">
                <div className="summary-card"><span className="summary-label">未整理ソース</span><strong>{dashboard.watchSources.length}</strong><p>複数 watch folder を 1 つの inbox として扱います。</p></div>
                <div className="summary-card"><span className="summary-label">整理先</span><strong>{dashboard.storageTargets.length}</strong><p>整理先とお気に入り退避先を分けて管理します。</p></div>
                <div className="summary-card"><span className="summary-label">キュー中ジョブ</span><strong>{dashboard.jobSummary.queued}</strong><p>running {dashboard.jobSummary.running} / failed {dashboard.jobSummary.failed}</p></div>
              </div>
            </section>

            <section className="grid">
              <article className="panel">
                <div className="section-heading"><div><span className="panel-kicker">watch source</span><h2>未整理フォルダ</h2></div></div>
                <div className="table-wrap">
                  <table className="data-table"><thead><tr><th>名称</th><th>パス</th><th>方式</th><th>状態</th><th>件数</th></tr></thead><tbody>
                    {dashboard.watchSources.map((source) => (
                      <tr key={source.path}><th>{source.name}</th><td><code>{source.path}</code></td><td>{source.mode}</td><td><span className={`chip-label ${source.status === 'Online' ? 'success' : 'warning'}`}>{source.status}</span></td><td>{source.assets}</td></tr>
                    ))}
                  </tbody></table>
                </div>
              </article>
              <article className="panel">
                <div className="section-heading"><div><span className="panel-kicker">scene thumbnails</span><h2>整理判断用フレーム</h2></div></div>
                <div className="scene-strip">{dashboard.sceneFrames.map((frame, index) => <div key={frame} className={`scene-frame ${index === 2 ? 'selected' : ''}`}><span>{frame}</span></div>)}</div>
              </article>
            </section>
          </>
        ) : null}

        {section === 'storage' && configuration ? (
          <section className="grid configuration-grid">
            <article className="panel">
              <div className="section-heading"><div><span className="panel-kicker">追加</span><h2>storage root</h2></div></div>
              <div className="form-grid">
                <input aria-label="storage-root-name" value={storageRootForm.name} onChange={(e) => setStorageRootForm({ ...storageRootForm, name: e.target.value })} placeholder="表示名" />
                <input aria-label="storage-root-path" value={storageRootForm.path} onChange={(e) => setStorageRootForm({ ...storageRootForm, path: e.target.value })} placeholder="パス" />
                <select aria-label="storage-root-type" value={storageRootForm.storageType} onChange={(e) => setStorageRootForm({ ...storageRootForm, storageType: e.target.value })}><option>Local</option><option>External</option><option>Network</option></select>
                <select aria-label="storage-root-role" value={storageRootForm.role} onChange={(e) => setStorageRootForm({ ...storageRootForm, role: e.target.value })}><option>InboxSource</option><option>Library</option><option>FavoritesBackup</option><option>Archive</option></select>
                <select aria-label="storage-root-availability" value={storageRootForm.availability} onChange={(e) => setStorageRootForm({ ...storageRootForm, availability: e.target.value })}><option>Online</option><option>Offline</option><option>Unknown</option></select>
                <button type="button" className="button primary" onClick={() => void submitStorageRoot()}>保存</button>
              </div>
            </article>
            <article className="panel">
              <div className="section-heading"><div><span className="panel-kicker">追加</span><h2>watch folder</h2></div></div>
              <div className="form-grid">
                <input aria-label="watch-folder-name" value={watchFolderForm.name} onChange={(e) => setWatchFolderForm({ ...watchFolderForm, name: e.target.value })} placeholder="識別名" />
                <select aria-label="watch-folder-root" value={watchFolderForm.storageRootId} onChange={(e) => setWatchFolderForm({ ...watchFolderForm, storageRootId: e.target.value })}>{storageRoots.map((root) => <option key={root.id} value={root.id}>{root.name}</option>)}</select>
                <input aria-label="watch-folder-path" value={watchFolderForm.path} onChange={(e) => setWatchFolderForm({ ...watchFolderForm, path: e.target.value })} placeholder="監視パス" />
                <select aria-label="watch-folder-area" value={watchFolderForm.area} onChange={(e) => setWatchFolderForm({ ...watchFolderForm, area: e.target.value })}><option>Inbox</option><option>Organized</option></select>
                <select aria-label="watch-folder-mode" value={watchFolderForm.scanMode} onChange={(e) => setWatchFolderForm({ ...watchFolderForm, scanMode: e.target.value })}><option>Watch</option><option>Scheduled</option><option>Manual</option></select>
                <button type="button" className="button primary" onClick={() => void submitWatchFolder()}>保存</button>
              </div>
            </article>
            <article className="panel wide">
              <div className="table-wrap">
                <table className="data-table"><thead><tr><th>名称</th><th>用途</th><th>種別</th><th>状態</th><th>書込</th><th>パス</th></tr></thead><tbody>
                  {storageRoots.map((root) => <tr key={root.id}><th>{root.name}</th><td>{root.role}</td><td>{root.storageType}</td><td>{root.availability}</td><td>{root.writable ? '可' : '不可'}</td><td><code>{root.path}</code></td></tr>)}
                </tbody></table>
              </div>
            </article>
            <article className="panel wide">
              <div className="table-wrap">
                <table className="data-table"><thead><tr><th>ID</th><th>親ストレージ</th><th>領域</th><th>方式</th><th>有効</th><th>パス</th></tr></thead><tbody>
                  {watchFolders.map((folder) => <tr key={folder.id}><th>{folder.id}</th><td>{folder.storageRootName}</td><td>{folder.area}</td><td>{folder.scanMode}</td><td>{folder.enabled ? '有効' : '無効'}</td><td><code>{folder.path}</code></td></tr>)}
                </tbody></table>
              </div>
            </article>
          </section>
        ) : null}

        {section === 'presets' && configuration ? (
          <section className="grid configuration-grid">
            <article className="panel">
              <div className="section-heading"><div><span className="panel-kicker">追加</span><h2>preset</h2></div></div>
              <div className="form-grid">
                <input aria-label="preset-name" value={presetForm.name} onChange={(e) => setPresetForm({ ...presetForm, name: e.target.value })} placeholder="名称" />
                <select aria-label="preset-target-root" value={presetForm.targetStorageRootId} onChange={(e) => setPresetForm({ ...presetForm, targetStorageRootId: e.target.value })}>{storageRoots.map((root) => <option key={root.id} value={root.id}>{root.name}</option>)}</select>
                <input aria-label="preset-path-template" value={presetForm.targetPathTemplate} onChange={(e) => setPresetForm({ ...presetForm, targetPathTemplate: e.target.value })} placeholder="{yyyy}/{mm}/{dd}" />
                <select aria-label="preset-action" value={presetForm.action} onChange={(e) => setPresetForm({ ...presetForm, action: e.target.value })}><option>Move</option><option>Copy</option></select>
                <input aria-label="preset-tags" value={presetForm.defaultTags} onChange={(e) => setPresetForm({ ...presetForm, defaultTags: e.target.value })} placeholder="tag1, tag2" />
                <select aria-label="preset-favorite-root" value={presetForm.favoriteTargetStorageRootId} onChange={(e) => setPresetForm({ ...presetForm, favoriteTargetStorageRootId: e.target.value })}>
                  <option value="">お気に入り先なし</option>
                  {storageRoots.map((root) => <option key={root.id} value={root.id}>{root.name}</option>)}
                </select>
                <label className="toggle"><input type="checkbox" checked={presetForm.favoriteCopyEnabled} onChange={(e) => setPresetForm({ ...presetForm, favoriteCopyEnabled: e.target.checked })} />favorite copy を有効化</label>
                <button type="button" className="button primary" onClick={() => void submitPreset()}>保存</button>
              </div>
            </article>
            <article className="panel wide">
              <div className="table-wrap">
                <table className="data-table"><thead><tr><th>名称</th><th>動作</th><th>整理先</th><th>お気に入り先</th><th>テンプレート</th><th>タグ</th></tr></thead><tbody>
                  {presets.map((preset) => <tr key={preset.id}><th>{preset.name}</th><td>{preset.action}</td><td>{preset.target}</td><td>{preset.favoriteTarget ?? 'なし'}</td><td><code>{preset.pathTemplate}</code></td><td>{preset.tags.join(', ') || 'なし'}</td></tr>)}
                </tbody></table>
              </div>
            </article>
          </section>
        ) : null}

        {section === 'inbox' && inboxOverview ? (
          <section className="workbench">
            <article className="panel">
              <div className="section-heading"><div><span className="panel-kicker">inbox</span><h2>未整理グリッド</h2></div></div>
              <div className="thumb-grid">
                {inboxAssets.map((asset) => (
                  <button key={asset.id} type="button" aria-label={`asset-${asset.id}`} className={`asset-tile ${selectedAsset?.id === asset.id ? 'selected' : ''}`} onClick={() => setSelectedAssetId(asset.id)}>
                    <div className="asset-thumb"><span>{asset.duration}</span></div>
                    <strong>{asset.title}</strong>
                    <span>{asset.sourceName}</span>
                    <span>{asset.reviewStatus}</span>
                  </button>
                ))}
              </div>
            </article>
            <article className="panel detail-panel">
              {selectedAsset ? (
                <>
                  <div className="section-heading"><div><span className="panel-kicker">詳細</span><h2>{selectedAsset.title}</h2></div></div>
                  <p className="panel-copy">{selectedAsset.summary}</p>
                  <div className="detail-list">
                    <div><span>source</span><strong>{selectedAsset.sourceName}</strong></div>
                    <div><span>path</span><code>{selectedAsset.path}</code></div>
                    <div><span>duration</span><strong>{selectedAsset.duration}</strong></div>
                    <div><span>resolution</span><strong>{selectedAsset.resolution}</strong></div>
                    <div><span>retention</span><strong>{selectedAsset.retentionClass}</strong></div>
                    <div><span>scene</span><strong>{selectedAsset.sceneLabel}</strong></div>
                    <div><span>tags</span><strong>{selectedAsset.tags.join(', ') || 'なし'}</strong></div>
                  </div>
                  <div className="preset-actions">
                    {inboxOverview.presets.map((preset) => (
                      <button key={preset.id} type="button" className="button secondary" onClick={() => void queuePreset(preset.id)}>
                        {preset.name}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="panel-copy">asset を選択してください。</p>
              )}
            </article>
          </section>
        ) : null}
      </div>
    </main>
  )
}

export default App
