import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import './App.css'

type BootstrapState = {
  databasePath: string
  inboxModel: string
  status: string
}

type DashboardWatchSource = {
  name: string
  path: string
  mode: string
  status: string
  assets: string
}

type DashboardStorageTarget = {
  name: string
  note: string
  path: string
  policy: string
}

type DashboardPreset = {
  name: string
  action: string
  result: string
}

type DashboardData = {
  watchSources: DashboardWatchSource[]
  storageTargets: DashboardStorageTarget[]
  presets: DashboardPreset[]
  sceneFrames: string[]
}

type StorageRootRow = {
  name: string
  role: string
  storageType: string
  availability: string
  writable: boolean
  path: string
}

type WatchFolderRow = {
  name: string
  storageRootName: string
  area: string
  scanMode: string
  enabled: boolean
  path: string
}

type PresetRow = {
  name: string
  action: string
  target: string
  favoriteTarget: string | null
  pathTemplate: string
  tags: string[]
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
}

type InboxOverviewData = {
  assets: InboxAssetRow[]
}

type Section = 'dashboard' | 'inbox' | 'storage' | 'presets'

function App() {
  const [summary, setSummary] = useState('Connecting to desktop shell...')
  const [bootstrap, setBootstrap] = useState<BootstrapState | null>(null)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [configuration, setConfiguration] = useState<StorageConfigurationData | null>(null)
  const [inboxOverview, setInboxOverview] = useState<InboxOverviewData | null>(null)
  const [section, setSection] = useState<Section>('dashboard')

  useEffect(() => {
    let active = true

    invoke<string>('app_summary')
      .then((message) => {
        if (active) {
          setSummary(message)
        }
      })
      .catch(() => {
        if (active) {
          setSummary('Web preview mode active. Tauri commands become available in desktop mode.')
        }
      })

    invoke<BootstrapState>('bootstrap_storage_state')
      .then((state) => {
        if (active) {
          setBootstrap(state)
        }
      })
      .catch(() => {
        if (active) {
          setBootstrap(null)
        }
      })

    invoke<DashboardData>('dashboard_data')
      .then((data) => {
        if (active) {
          setDashboard(data)
        }
      })
      .catch(() => {
        if (active) {
          setDashboard(null)
        }
      })

    invoke<StorageConfigurationData>('storage_configuration')
      .then((data) => {
        if (active) {
          setConfiguration(data)
        }
      })
      .catch(() => {
        if (active) {
          setConfiguration(null)
        }
      })

    invoke<InboxOverviewData>('inbox_overview')
      .then((data) => {
        if (active) {
          setInboxOverview(data)
        }
      })
      .catch(() => {
        if (active) {
          setInboxOverview(null)
        }
      })

    return () => {
      active = false
    }
  }, [])

  const watchSources = dashboard?.watchSources ?? []
  const storageTargets = dashboard?.storageTargets ?? []
  const presets = dashboard?.presets ?? []
  const sceneFrames = dashboard?.sceneFrames ?? []
  const storageRoots = configuration?.storageRoots ?? []
  const watchFolders = configuration?.watchFolders ?? []
  const presetRows = configuration?.presets ?? []
  const inboxAssets = inboxOverview?.assets ?? []

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-head">
          <p className="eyebrow">ダッシュボード</p>
          <h1>Ghiaccio Vault</h1>
          <p className="lead">
            複数のストレージと NAS 上の未整理動画を束ねて確認し、ルールに沿って整理するための
            画面です。
          </p>
        </div>

        <nav className="sidebar-nav" aria-label="主メニュー">
          <button
            type="button"
            className={`nav-item ${section === 'dashboard' ? 'active' : ''}`}
            onClick={() => setSection('dashboard')}
          >
            ダッシュボード
          </button>
          <button
            type="button"
            className={`nav-item ${section === 'inbox' ? 'active' : ''}`}
            onClick={() => setSection('inbox')}
          >
            未整理一覧
          </button>
          <button
            type="button"
            className={`nav-item ${section === 'storage' ? 'active' : ''}`}
            onClick={() => setSection('storage')}
          >
            ストレージ設定
          </button>
          <button
            type="button"
            className={`nav-item ${section === 'presets' ? 'active' : ''}`}
            onClick={() => setSection('presets')}
          >
            整理プリセット
          </button>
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
        </div>

        <div className="sidebar-actions">
          <button type="button" className="button primary">
            未整理フォルダを追加
          </button>
          <button type="button" className="button secondary">
            設定
          </button>
        </div>
      </aside>

      <div className="dashboard">
        {section === 'dashboard' ? (
          <>
            <section className="hero-panel">
              <div className="section-heading">
                <div>
                  <p className="panel-kicker">状況</p>
                  <h2>論理 inbox と整理ルールの現在地</h2>
                </div>
              </div>

              <div className="notification-banner" role="status" aria-live="polite">
                <div>
                  <strong>接続確認が必要なストレージがあります。</strong>
                  <p>
                    手動スキャンのソースは、外付けドライブや NAS
                    の接続状態を確認してから取り込みを始めてください。
                  </p>
                </div>
                <span className="chip-label warning">要確認</span>
              </div>

              <div className="summary-grid">
                <div className="summary-card">
                  <span className="summary-label">未整理ソース</span>
                  <strong>{watchSources.length}</strong>
                  <p>ローカル、外付け、NAS をまとめて論理 inbox として扱います。</p>
                </div>
                <div className="summary-card">
                  <span className="summary-label">整理先</span>
                  <strong>{storageTargets.length}</strong>
                  <p>移動先とお気に入り退避先をストレージ単位で管理します。</p>
                </div>
                <div className="summary-card">
                  <span className="summary-label">整理プリセット</span>
                  <strong>{presets.length}</strong>
                  <p>撮影日、分類、お気に入り退避などの方針をすぐ実行できます。</p>
                </div>
              </div>
            </section>

            <section className="grid">
              <article className="panel">
                <div className="section-heading">
                  <div>
                    <span className="panel-kicker">未整理フォルダ</span>
                    <h2>複数の watch source を 1 つの受け入れ口として扱う</h2>
                  </div>
                </div>
                <p className="panel-copy">
                  未整理領域は 1 フォルダではなく、複数の物理フォルダを束ねた論理 inbox として扱います。
                </p>
                <div className="table-wrap">
                  <table className="data-table">
                    <caption className="sr-only">未整理 watch source 一覧</caption>
                    <thead>
                      <tr>
                        <th scope="col">名称</th>
                        <th scope="col">パス</th>
                        <th scope="col">方式</th>
                        <th scope="col">状態</th>
                        <th scope="col">件数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {watchSources.map((source) => (
                        <tr key={source.path}>
                          <th scope="row">{source.name}</th>
                          <td>
                            <code>{source.path}</code>
                          </td>
                          <td>{source.mode}</td>
                          <td>
                            <span
                              className={`chip-label ${
                                source.status === 'Online' ? 'success' : 'warning'
                              }`}
                            >
                              {source.status}
                            </span>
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
                    <span className="panel-kicker">整理先ストレージ</span>
                    <h2>整理先とお気に入り退避先を分けて扱う</h2>
                  </div>
                </div>
                <p className="panel-copy">
                  整理先はパステンプレートで構造化し、お気に入りは別ストレージにコピーできます。
                </p>
                <div className="table-wrap">
                  <table className="data-table">
                    <caption className="sr-only">整理先ストレージ一覧</caption>
                    <thead>
                      <tr>
                        <th scope="col">名称</th>
                        <th scope="col">用途</th>
                        <th scope="col">パス</th>
                        <th scope="col">方針</th>
                      </tr>
                    </thead>
                    <tbody>
                      {storageTargets.map((target) => (
                        <tr key={target.name}>
                          <th scope="row">{target.name}</th>
                          <td>{target.note}</td>
                          <td>
                            <code>{target.path}</code>
                          </td>
                          <td>
                            <span className="chip-label neutral">{target.policy}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>

              <article className="panel">
                <div className="section-heading">
                  <div>
                    <span className="panel-kicker">整理プリセット</span>
                    <h2>1 操作で移動方針とコピー方針を決める</h2>
                  </div>
                </div>
                <div className="preset-list">
                  {presets.map((preset) => (
                    <div key={preset.name} className="preset-row">
                      <div>
                        <strong>{preset.name}</strong>
                        <p>{preset.result}</p>
                      </div>
                      <span className="pill">{preset.action}</span>
                    </div>
                  ))}
                </div>
              </article>

              <article className="panel">
                <div className="section-heading">
                  <div>
                    <span className="panel-kicker">シーンサムネイル</span>
                    <h2>整理判断に必要な複数フレームを確認する</h2>
                  </div>
                </div>
                <p className="panel-copy">
                  代表サムネイルだけではなく、内容確認用のシーンサムネイルを並べて整理判断に使います。
                </p>
                <div className="scene-strip">
                  {sceneFrames.map((frame, index) => (
                    <div key={frame} className={`scene-frame ${index === 2 ? 'selected' : ''}`}>
                      <span>{frame}</span>
                    </div>
                  ))}
                </div>
              </article>

              <article className="panel wide">
                <div className="section-heading">
                  <div>
                    <span className="panel-kicker">初期設定の流れ</span>
                    <h2>最初に確認する 3 つの設定</h2>
                  </div>
                </div>
                <ol className="step-navigation">
                  <li>
                    <h3>1. ストレージを登録</h3>
                    <p>
                      NAS 共有、ローカルフォルダ、バックアップ先を storage root として登録します。
                    </p>
                  </li>
                  <li>
                    <h3>2. 未整理フォルダを決める</h3>
                    <p>
                      監視、定期スキャン、手動のいずれで取り込むかを source ごとに設定します。
                    </p>
                  </li>
                  <li>
                    <h3>3. 整理ルールを作る</h3>
                    <p>撮影日や分類の整理先、お気に入りコピー先を preset として保存します。</p>
                  </li>
                </ol>
              </article>
            </section>
          </>
        ) : null}

        {section === 'storage' ? (
          <section className="grid configuration-grid">
            <article className="panel wide">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">ストレージ設定</span>
                  <h2>登録済み storage root</h2>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">storage root 一覧</caption>
                  <thead>
                    <tr>
                      <th scope="col">名称</th>
                      <th scope="col">用途</th>
                      <th scope="col">種別</th>
                      <th scope="col">状態</th>
                      <th scope="col">書込</th>
                      <th scope="col">パス</th>
                    </tr>
                  </thead>
                  <tbody>
                    {storageRoots.map((root) => (
                      <tr key={root.name}>
                        <th scope="row">{root.name}</th>
                        <td>{root.role}</td>
                        <td>{root.storageType}</td>
                        <td>
                          <span
                            className={`chip-label ${
                              root.availability === 'Online' ? 'success' : 'warning'
                            }`}
                          >
                            {root.availability}
                          </span>
                        </td>
                        <td>{root.writable ? '可' : '不可'}</td>
                        <td>
                          <code>{root.path}</code>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>

            <article className="panel wide">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">watch folder</span>
                  <h2>論理 inbox に参加するフォルダ</h2>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">watch folder 一覧</caption>
                  <thead>
                    <tr>
                      <th scope="col">ID</th>
                      <th scope="col">親ストレージ</th>
                      <th scope="col">領域</th>
                      <th scope="col">方式</th>
                      <th scope="col">有効</th>
                      <th scope="col">パス</th>
                    </tr>
                  </thead>
                  <tbody>
                    {watchFolders.map((folder) => (
                      <tr key={folder.name}>
                        <th scope="row">{folder.name}</th>
                        <td>{folder.storageRootName}</td>
                        <td>{folder.area}</td>
                        <td>{folder.scanMode}</td>
                        <td>{folder.enabled ? '有効' : '無効'}</td>
                        <td>
                          <code>{folder.path}</code>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          </section>
        ) : null}

        {section === 'presets' ? (
          <section className="grid configuration-grid">
            <article className="panel wide">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">整理プリセット</span>
                  <h2>登録済み preset の内容</h2>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">整理プリセット一覧</caption>
                  <thead>
                    <tr>
                      <th scope="col">名称</th>
                      <th scope="col">動作</th>
                      <th scope="col">整理先</th>
                      <th scope="col">お気に入り先</th>
                      <th scope="col">パステンプレート</th>
                      <th scope="col">タグ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {presetRows.map((preset) => (
                      <tr key={preset.name}>
                        <th scope="row">{preset.name}</th>
                        <td>{preset.action}</td>
                        <td>{preset.target}</td>
                        <td>{preset.favoriteTarget ?? 'なし'}</td>
                        <td>
                          <code>{preset.pathTemplate}</code>
                        </td>
                        <td>{preset.tags.join(', ') || 'なし'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          </section>
        ) : null}

        {section === 'inbox' ? (
          <section className="grid configuration-grid">
            <article className="panel wide">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">未整理一覧</span>
                  <h2>現在の inbox asset 一覧</h2>
                </div>
              </div>
              <p className="panel-copy">
                次段階ではここにサムネイルグリッドと詳細ペインを追加します。現時点では SQLite に保存された
                inbox asset と source 情報を一覧表示しています。
              </p>
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">inbox asset 一覧</caption>
                  <thead>
                    <tr>
                      <th scope="col">タイトル</th>
                      <th scope="col">source</th>
                      <th scope="col">尺</th>
                      <th scope="col">解像度</th>
                      <th scope="col">レビュー状態</th>
                      <th scope="col">タグ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inboxAssets.map((asset) => (
                      <tr key={asset.id}>
                        <th scope="row">
                          {asset.title}
                          <div className="table-subtext">
                            <code>{asset.path}</code>
                          </div>
                        </th>
                        <td>{asset.sourceName}</td>
                        <td>{asset.duration}</td>
                        <td>{asset.resolution}</td>
                        <td>{asset.reviewStatus}</td>
                        <td>{asset.tags.join(', ') || 'なし'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          </section>
        ) : null}
      </div>
    </main>
  )
}

export default App
