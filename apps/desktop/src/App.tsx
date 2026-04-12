import { useEffect, useMemo, useState } from 'react'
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
type InboxViewMode = 'grid' | 'list'
type InboxSortKey = 'title' | 'source' | 'duration' | 'review'
type ThumbnailSize = 'small' | 'medium' | 'large'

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

function roleLabel(role: string) {
  switch (role) {
    case 'InboxSource':
      return '取り込み元'
    case 'Library':
      return '整理済み保管'
    case 'FavoritesBackup':
      return 'お気に入り控え'
    case 'Archive':
      return '長期保管'
    default:
      return role
  }
}

function storageTypeLabel(storageType: string) {
  switch (storageType) {
    case 'Local':
      return 'PC内蔵'
    case 'External':
      return '外付け'
    case 'Network':
      return 'NAS / ネットワーク'
    default:
      return storageType
  }
}

function availabilityLabel(availability: string) {
  switch (availability) {
    case 'Online':
      return '利用可能'
    case 'Offline':
      return 'オフライン'
    case 'Unknown':
      return '未確認'
    default:
      return availability
  }
}

function areaLabel(area: string) {
  switch (area) {
    case 'Inbox':
      return '未整理に入れる'
    case 'Organized':
      return '整理済みとして扱う'
    default:
      return area
  }
}

function scanModeLabel(scanMode: string) {
  switch (scanMode) {
    case 'Watch':
      return '常時監視'
    case 'Scheduled':
      return '定期スキャン'
    case 'Manual':
      return '手動スキャン'
    default:
      return scanMode
  }
}

function scanModeHelp(scanMode: string) {
  switch (scanMode) {
    case 'Watch':
      return '新しいファイルを見つけた時点で取り込み候補にします。'
    case 'Scheduled':
      return '一定間隔でまとめて確認したいフォルダ向けです。'
    case 'Manual':
      return '必要な時だけスキャンしたい共有フォルダ向けです。'
    default:
      return scanMode
  }
}

function reviewStatusLabel(reviewStatus: string) {
  switch (reviewStatus) {
    case 'New':
      return '未確認'
    case 'Triaged':
      return '整理候補'
    case 'Organized':
      return '整理済み'
    case 'Deferred':
      return '保留'
    default:
      return reviewStatus
  }
}

function retentionLabel(retentionClass: string) {
  switch (retentionClass) {
    case 'Normal':
      return '通常'
    case 'Favorite':
      return 'お気に入り'
    case 'Archive':
      return '長期保管'
    default:
      return retentionClass
  }
}

function statusTone(status: string) {
  return status === 'Online' ? 'success' : 'warning'
}

function durationToSeconds(duration: string) {
  const parts = duration.split(':').map((value) => Number(value))
  if (parts.length !== 2 || parts.some(Number.isNaN)) {
    return 0
  }
  return parts[0] * 60 + parts[1]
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
  const [isScanning, setIsScanning] = useState(false)
  const [isRunningJobs, setIsRunningJobs] = useState(false)
  const [inboxViewMode, setInboxViewMode] = useState<InboxViewMode>('grid')
  const [inboxSortKey, setInboxSortKey] = useState<InboxSortKey>('title')
  const [thumbnailSize, setThumbnailSize] = useState<ThumbnailSize>('medium')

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

  async function queuePreset(presetId: string) {
    if (!selectedAsset) return
    const result = await invokeCommand<OperationResult>('queue_organization_for_asset', {
      input: { assetId: selectedAsset.id, presetId },
    })
    setMessage(result.message)
    await refreshAll()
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
      <aside className="sidebar">
        <div className="sidebar-head">
          <p className="eyebrow">Desktop Organizer</p>
          <h1>Ghiaccio Vault</h1>
          <p className="lead">
            複数の保管場所にある未整理動画を一つの未整理一覧に集約し、整理ルールで安全に移動・複製するための画面です。
          </p>
        </div>

        <nav className="sidebar-nav" aria-label="主メニュー">
          {(['dashboard', 'inbox', 'storage', 'presets'] as Section[]).map((item) => (
            <button
              key={item}
              type="button"
              className={`nav-item ${section === item ? 'active' : ''}`}
              onClick={() => setSection(item)}
            >
              {item === 'dashboard' && 'ダッシュボード'}
              {item === 'inbox' && '未整理一覧'}
              {item === 'storage' && '保管場所と取り込み設定'}
              {item === 'presets' && '整理ルール'}
            </button>
          ))}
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
            disabled={isScanning}
          >
            {isScanning ? 'スキャン中...' : '取り込み元をスキャン'}
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => void runJobs()}
            disabled={isRunningJobs}
          >
            {isRunningJobs ? 'ジョブ実行中...' : 'キュー済みジョブを実行'}
          </button>
          <button type="button" className="button secondary" onClick={() => void refreshAll()}>
            読み直す
          </button>
        </div>
      </aside>

      <div className="dashboard">
        {section === 'dashboard' && dashboard ? (
          <>
            <section className="hero-panel">
              <div className="section-heading">
                <div>
                  <p className="panel-kicker">状況</p>
                  <h2>未整理一覧と整理キューの現在地</h2>
                </div>
              </div>
              <div className="notification-banner">
                <div>
                  <strong>まずは「キューに送る」、その後で「実行する」を分けて扱います。</strong>
                  <p>
                    誤整理を避けるため、一覧で動画を確認してから整理ルールを適用します。お気に入り控えがあるルールは、整理先に加えて別の保管場所へ複製します。
                  </p>
                </div>
                <span className="chip-label neutral">設計確認中</span>
              </div>
              <div className="summary-grid">
                <div className="summary-card">
                  <span className="summary-label">取り込み元</span>
                  <strong>{dashboard.watchSources.length}</strong>
                  <p>複数の取り込みフォルダをまとめて一つの未整理一覧として扱います。</p>
                </div>
                <div className="summary-card">
                  <span className="summary-label">整理先</span>
                  <strong>{dashboard.storageTargets.length}</strong>
                  <p>整理済み保管とお気に入り控えの行き先を分けて管理します。</p>
                </div>
                <div className="summary-card">
                  <span className="summary-label">キュー中ジョブ</span>
                  <strong>{dashboard.jobSummary.queued}</strong>
                  <p>running {dashboard.jobSummary.running} / failed {dashboard.jobSummary.failed}</p>
                </div>
              </div>
            </section>

            <section className="grid">
              <article className="panel">
                <div className="section-heading">
                  <div>
                    <span className="panel-kicker">取り込み元</span>
                    <h2>未整理一覧に入ってくる保管場所</h2>
                  </div>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>名称</th>
                        <th>パス</th>
                        <th>方式</th>
                        <th>状態</th>
                        <th>備考</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dashboard.watchSources.map((source) => (
                        <tr key={source.path}>
                          <th>{source.name}</th>
                          <td><code>{source.path}</code></td>
                          <td>{scanModeLabel(source.mode)}</td>
                          <td>
                            <span className={`chip-label ${statusTone(source.status)}`}>{availabilityLabel(source.status)}</span>
                          </td>
                          <td>{source.assets}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>

              <article className="panel">
                <div className="section-heading">
                  <div>
                    <span className="panel-kicker">シーンサムネイル</span>
                    <h2>内容確認用の代表フレーム</h2>
                  </div>
                </div>
                <div className="scene-strip">
                  {dashboard.sceneFrames.map((frame, index) => (
                    <div key={frame} className={`scene-frame ${index === 2 ? 'selected' : ''}`}>
                      <span>{frame}</span>
                    </div>
                  ))}
                </div>
              </article>
            </section>
          </>
        ) : null}

        {section === 'storage' && configuration ? (
          <section className="grid configuration-grid">
            <article className="panel wide">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">考え方</span>
                  <h2>設定の読み方</h2>
                </div>
              </div>
              <p className="panel-copy">
                この画面では、まず「どの保管場所を使うか」を決め、その中の「どのフォルダを未整理一覧に入れるか」を決めます。
                未整理一覧は複数の取り込みフォルダをまとめて見せる論理的な一覧です。
              </p>
              <div className="relationship-diagram" aria-label="保管場所と取り込みフォルダの関係">
                <div className="diagram-node">
                  <strong>保管場所</strong>
                  <p>ドライブ、NAS、外付けSSDなど</p>
                </div>
                <div className="diagram-arrow" aria-hidden="true">→</div>
                <div className="diagram-node">
                  <strong>取り込みフォルダ</strong>
                  <p>その中で未整理動画を拾う場所</p>
                </div>
                <div className="diagram-arrow" aria-hidden="true">→</div>
                <div className="diagram-node">
                  <strong>未整理一覧</strong>
                  <p>すべてまとめて確認する作業画面</p>
                </div>
              </div>
              <div className="info-grid">
                <div className="info-card">
                  <strong>保管場所の例</strong>
                  <p>`D:\Videos`、`\\NAS\capture`、外付けSSDのルートなどです。</p>
                </div>
                <div className="info-card">
                  <strong>取り込みフォルダの例</strong>
                  <p>`D:\Videos\incoming`、`\\NAS\capture\drop` のように、未整理の置き場だけを指定します。</p>
                </div>
              </div>
            </article>

            <article className="panel">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">追加</span>
                  <h2>保管場所を追加</h2>
                </div>
              </div>
              <p className="panel-copy">
                まず、動画が存在するドライブや NAS を登録します。あとでその中の取り込みフォルダを追加します。
              </p>
              <div className="form-grid">
                <input
                  aria-label="storage-root-name"
                  value={storageRootForm.name}
                  onChange={(e) => setStorageRootForm({ ...storageRootForm, name: e.target.value })}
                  placeholder="表示名 例: 家族用 NAS"
                />
                <input
                  aria-label="storage-root-path"
                  value={storageRootForm.path}
                  onChange={(e) => setStorageRootForm({ ...storageRootForm, path: e.target.value })}
                  placeholder="パス 例: \\\\NAS\\videos"
                />
                <select
                  aria-label="storage-root-type"
                  value={storageRootForm.storageType}
                  onChange={(e) => setStorageRootForm({ ...storageRootForm, storageType: e.target.value })}
                >
                  <option>Local</option>
                  <option>External</option>
                  <option>Network</option>
                </select>
                <select
                  aria-label="storage-root-role"
                  value={storageRootForm.role}
                  onChange={(e) => setStorageRootForm({ ...storageRootForm, role: e.target.value })}
                >
                  <option>InboxSource</option>
                  <option>Library</option>
                  <option>FavoritesBackup</option>
                  <option>Archive</option>
                </select>
                <select
                  aria-label="storage-root-availability"
                  value={storageRootForm.availability}
                  onChange={(e) => setStorageRootForm({ ...storageRootForm, availability: e.target.value })}
                >
                  <option>Online</option>
                  <option>Offline</option>
                  <option>Unknown</option>
                </select>
                <button type="button" className="button primary" onClick={() => void submitStorageRoot()}>
                  追加
                </button>
              </div>
            </article>

            <article className="panel">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">追加</span>
                  <h2>取り込みフォルダを追加</h2>
                </div>
              </div>
              <p className="panel-copy">
                すでに登録した保管場所の中から、未整理動画を拾いたいフォルダを指定します。
              </p>
              <div className="form-grid">
                <input
                  aria-label="watch-folder-name"
                  value={watchFolderForm.name}
                  onChange={(e) => setWatchFolderForm({ ...watchFolderForm, name: e.target.value })}
                  placeholder="表示名 例: カメラ取り込み"
                />
                <select
                  aria-label="watch-folder-root"
                  value={watchFolderForm.storageRootId}
                  onChange={(e) => setWatchFolderForm({ ...watchFolderForm, storageRootId: e.target.value })}
                >
                  {storageRoots.map((root) => (
                    <option key={root.id} value={root.id}>
                      {root.name}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="watch-folder-path"
                  value={watchFolderForm.path}
                  onChange={(e) => setWatchFolderForm({ ...watchFolderForm, path: e.target.value })}
                  placeholder="フォルダパス 例: D:\\Videos\\incoming"
                />
                <select
                  aria-label="watch-folder-area"
                  value={watchFolderForm.area}
                  onChange={(e) => setWatchFolderForm({ ...watchFolderForm, area: e.target.value })}
                >
                  <option>Inbox</option>
                  <option>Organized</option>
                </select>
                <select
                  aria-label="watch-folder-mode"
                  value={watchFolderForm.scanMode}
                  onChange={(e) => setWatchFolderForm({ ...watchFolderForm, scanMode: e.target.value })}
                >
                  <option>Watch</option>
                  <option>Scheduled</option>
                  <option>Manual</option>
                </select>
                <button type="button" className="button primary" onClick={() => void submitWatchFolder()}>
                  追加
                </button>
              </div>
            </article>

            <article className="panel wide">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">一覧</span>
                  <h2>登録済みの保管場所</h2>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th>用途</th>
                      <th>種類</th>
                      <th>状態</th>
                      <th>書込</th>
                      <th>パス</th>
                    </tr>
                  </thead>
                  <tbody>
                    {storageRoots.map((root) => (
                      <tr key={root.id}>
                        <th>{root.name}</th>
                        <td>{roleLabel(root.role)}</td>
                        <td>{storageTypeLabel(root.storageType)}</td>
                        <td>{availabilityLabel(root.availability)}</td>
                        <td>{root.writable ? '可' : '不可'}</td>
                        <td><code>{root.path}</code></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>

            <article className="panel wide">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">一覧</span>
                  <h2>登録済みの取り込みフォルダ</h2>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th>所属する保管場所</th>
                      <th>扱い</th>
                      <th>取り込み方式</th>
                      <th>説明</th>
                      <th>パス</th>
                    </tr>
                  </thead>
                  <tbody>
                    {watchFolders.map((folder) => (
                      <tr key={folder.id}>
                        <th>{folder.id}</th>
                        <td>{folder.storageRootName}</td>
                        <td>{areaLabel(folder.area)}</td>
                        <td>{scanModeLabel(folder.scanMode)}</td>
                        <td>{scanModeHelp(folder.scanMode)}</td>
                        <td><code>{folder.path}</code></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          </section>
        ) : null}

        {section === 'presets' && configuration ? (
          <section className="grid configuration-grid">
            <article className="panel">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">追加</span>
                  <h2>整理ルールを追加</h2>
                </div>
              </div>
              <p className="panel-copy">
                未整理一覧で動画を選んだあと、どこへ移すか、タグを付けるか、お気に入り控えを作るかをまとめて指定します。
              </p>
              <div className="form-grid">
                <input
                  aria-label="preset-name"
                  value={presetForm.name}
                  onChange={(e) => setPresetForm({ ...presetForm, name: e.target.value })}
                  placeholder="ルール名 例: 撮影日で整理"
                />
                <select
                  aria-label="preset-target-root"
                  value={presetForm.targetStorageRootId}
                  onChange={(e) => setPresetForm({ ...presetForm, targetStorageRootId: e.target.value })}
                >
                  {storageRoots.map((root) => (
                    <option key={root.id} value={root.id}>
                      {root.name}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="preset-path-template"
                  value={presetForm.targetPathTemplate}
                  onChange={(e) => setPresetForm({ ...presetForm, targetPathTemplate: e.target.value })}
                  placeholder="{yyyy}/{mm}/{dd}"
                />
                <select
                  aria-label="preset-action"
                  value={presetForm.action}
                  onChange={(e) => setPresetForm({ ...presetForm, action: e.target.value })}
                >
                  <option>Move</option>
                  <option>Copy</option>
                </select>
                <input
                  aria-label="preset-tags"
                  value={presetForm.defaultTags}
                  onChange={(e) => setPresetForm({ ...presetForm, defaultTags: e.target.value })}
                  placeholder="付与タグ 例: sorted, family"
                />
                <select
                  aria-label="preset-favorite-root"
                  value={presetForm.favoriteTargetStorageRootId}
                  onChange={(e) => setPresetForm({ ...presetForm, favoriteTargetStorageRootId: e.target.value })}
                >
                  <option value="">お気に入り控えなし</option>
                  {storageRoots.map((root) => (
                    <option key={root.id} value={root.id}>
                      {root.name}
                    </option>
                  ))}
                </select>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={presetForm.favoriteCopyEnabled}
                    onChange={(e) => setPresetForm({ ...presetForm, favoriteCopyEnabled: e.target.checked })}
                  />
                  お気に入り控えを同時に作る
                </label>
                <button type="button" className="button primary" onClick={() => void submitPreset()}>
                  追加
                </button>
              </div>
            </article>

            <article className="panel wide">
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th>動作</th>
                      <th>整理先</th>
                      <th>お気に入り控え</th>
                      <th>パステンプレート</th>
                      <th>タグ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {presets.map((preset) => (
                      <tr key={preset.id}>
                        <th>{preset.name}</th>
                        <td>{preset.action}</td>
                        <td>{preset.target}</td>
                        <td>{preset.favoriteTarget ?? 'なし'}</td>
                        <td><code>{preset.pathTemplate}</code></td>
                        <td>{preset.tags.join(', ') || 'なし'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          </section>
        ) : null}

        {section === 'inbox' && inboxOverview ? (
          <section className="workbench">
            <article className="panel">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">未整理一覧</span>
                  <h2>取り込み済みの候補</h2>
                </div>
              </div>
              <div className="view-toolbar" aria-label="inbox-view-controls">
                <div className="toolbar-group">
                  <span className="toolbar-label">表示</span>
                  <button
                    type="button"
                    aria-label="inbox-view-grid"
                    className={`toolbar-toggle ${inboxViewMode === 'grid' ? 'active' : ''}`}
                    onClick={() => setInboxViewMode('grid')}
                  >
                    グリッド
                  </button>
                  <button
                    type="button"
                    aria-label="inbox-view-list"
                    className={`toolbar-toggle ${inboxViewMode === 'list' ? 'active' : ''}`}
                    onClick={() => setInboxViewMode('list')}
                  >
                    リスト
                  </button>
                </div>

                <label className="toolbar-field">
                  <span className="toolbar-label">並び順</span>
                  <select
                    aria-label="inbox-sort-key"
                    value={inboxSortKey}
                    onChange={(e) => setInboxSortKey(e.target.value as InboxSortKey)}
                  >
                    <option value="title">ファイル名</option>
                    <option value="source">取り込み元</option>
                    <option value="duration">長さ</option>
                    <option value="review">レビュー状態</option>
                  </select>
                </label>

                <label className="toolbar-field">
                  <span className="toolbar-label">サムネイル</span>
                  <select
                    aria-label="inbox-thumbnail-size"
                    value={thumbnailSize}
                    onChange={(e) => setThumbnailSize(e.target.value as ThumbnailSize)}
                  >
                    <option value="small">小</option>
                    <option value="medium">中</option>
                    <option value="large">大</option>
                  </select>
                </label>
              </div>

              <div
                className={
                  inboxViewMode === 'grid'
                    ? `thumb-grid thumb-grid-${thumbnailSize}`
                    : 'asset-list'
                }
              >
                {sortedInboxAssets.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    aria-label={`asset-${asset.id}`}
                    className={`asset-tile ${inboxViewMode === 'list' ? 'list' : ''} ${
                      selectedAsset?.id === asset.id ? 'selected' : ''
                    }`}
                    onClick={() => setSelectedAssetId(asset.id)}
                  >
                    <div className="asset-thumb"><span>{asset.duration}</span></div>
                    <div className="asset-meta">
                      <strong>{asset.title}</strong>
                      <span>{asset.sourceName}</span>
                      <span>{reviewStatusLabel(asset.reviewStatus)}</span>
                      {inboxViewMode === 'list' ? (
                        <span className="asset-inline-meta">
                          {asset.resolution} / {retentionLabel(asset.retentionClass)}
                        </span>
                      ) : null}
                    </div>
                  </button>
                ))}
              </div>
            </article>

            <article className="panel detail-panel">
              {selectedAsset ? (
                <>
                  <div className="section-heading">
                    <div>
                      <span className="panel-kicker">詳細</span>
                      <h2>{selectedAsset.title}</h2>
                    </div>
                  </div>
                  <p className="panel-copy">{selectedAsset.summary}</p>
                  <div className="detail-list">
                    <div><span>取り込み元</span><strong>{selectedAsset.sourceName}</strong></div>
                    <div><span>パス</span><code>{selectedAsset.path}</code></div>
                    <div><span>長さ</span><strong>{selectedAsset.duration}</strong></div>
                    <div><span>解像度</span><strong>{selectedAsset.resolution}</strong></div>
                    <div><span>整理方針</span><strong>{retentionLabel(selectedAsset.retentionClass)}</strong></div>
                    <div><span>レビュー状態</span><strong>{reviewStatusLabel(selectedAsset.reviewStatus)}</strong></div>
                    <div><span>シーン確認</span><strong>{selectedAsset.sceneLabel}</strong></div>
                    <div><span>タグ</span><strong>{selectedAsset.tags.join(', ') || 'なし'}</strong></div>
                  </div>
                  <div className="preset-actions">
                    {inboxOverview.presets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className="button secondary"
                        onClick={() => void queuePreset(preset.id)}
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="panel-copy">候補を選択してください。</p>
              )}
            </article>
          </section>
        ) : null}
      </div>
    </main>
  )
}

export default App
