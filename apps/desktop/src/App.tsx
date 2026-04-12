import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import './App.css'

type BootstrapState = {
  databasePath: string
  inboxModel: string
  status: string
}

const watchSources = [
  {
    name: 'NAS Incoming',
    path: '\\\\nas\\videos\\incoming',
    mode: 'Scheduled scan',
    status: 'Online',
    assets: '248件',
  },
  {
    name: 'Capture SSD',
    path: 'D:\\capture\\drop',
    mode: 'File watch',
    status: 'Online',
    assets: '56件',
  },
  {
    name: 'Archive USB',
    path: 'F:\\camera-dump',
    mode: 'Manual',
    status: 'Needs check',
    assets: '接続待ち',
  },
]

const storageTargets = [
  {
    name: 'Library',
    note: '主保存先',
    path: 'E:\\vault\\library\\{category}\\{yyyy}\\{mm}',
    policy: '移動',
  },
  {
    name: 'Favorites Mirror',
    note: 'お気に入り保全先',
    path: 'G:\\vault-favorites\\{yyyy}\\{mm}',
    policy: '複製',
  },
]

const presets = [
  {
    name: '撮影日で整理',
    action: 'Move',
    result: '{yyyy}/{mm}/{dd}',
  },
  {
    name: 'お気に入りを複製',
    action: 'Move + Copy',
    result: 'Library + Favorites Mirror',
  },
  {
    name: '保留',
    action: 'Tag only',
    result: 'Deferred review',
  },
]

const sceneFrames = ['00:24', '00:48', '01:12', '01:36', '02:00', '02:24']

function App() {
  const [summary, setSummary] = useState('Connecting to desktop shell...')
  const [bootstrap, setBootstrap] = useState<BootstrapState | null>(null)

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

    return () => {
      active = false
    }
  }, [])

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-head">
          <p className="eyebrow">ダッシュボード</p>
          <h1>Ghiaccio Vault</h1>
          <p className="lead">
            複数のストレージや NAS 上の未整理動画を集約し、ルールに沿って整理するための初期画面です。
          </p>
        </div>

        <nav className="sidebar-nav" aria-label="主要メニュー">
          <button type="button" className="nav-item active">
            ダッシュボード
          </button>
          <button type="button" className="nav-item">
            未整理一覧
          </button>
          <button type="button" className="nav-item">
            ストレージ設定
          </button>
          <button type="button" className="nav-item">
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
        <section className="hero-panel">
          <div className="section-heading">
            <div>
              <p className="panel-kicker">概要</p>
              <h2>論理 inbox と整理ルールの運用状況</h2>
            </div>
          </div>

          <div className="notification-banner" role="status" aria-live="polite">
            <div>
              <strong>接続確認が必要なストレージがあります。</strong>
              <p>Archive USB はオフラインのため、再接続後に手動スキャンを実行してください。</p>
            </div>
            <span className="chip-label warning">要確認</span>
          </div>

          <div className="summary-grid">
            <div className="summary-card">
              <span className="summary-label">未整理ソース</span>
              <strong>3</strong>
              <p>ローカル・外付け・NAS を統合表示</p>
            </div>
            <div className="summary-card">
              <span className="summary-label">保存先</span>
              <strong>2</strong>
              <p>整理先とお気に入りコピー先を分離</p>
            </div>
            <div className="summary-card">
              <span className="summary-label">整理プリセット</span>
              <strong>3</strong>
              <p>日付別、分類別、保留などを想定</p>
            </div>
          </div>
        </section>

        <section className="grid">
          <article className="panel">
            <div className="section-heading">
              <div>
                <span className="panel-kicker">未整理フォルダ</span>
                <h2>複数の watch source を 1 つの受信箱として扱う</h2>
              </div>
            </div>
            <p className="panel-copy">
              未整理領域は 1 つのフォルダではなく、複数の監視対象をまとめた論理的な inbox として扱います。
            </p>
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">未整理フォルダ一覧</caption>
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
                          className={`chip-label ${source.status === 'Online' ? 'success' : 'warning'}`}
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
                <h2>整理先とお気に入り保全先を分離する</h2>
              </div>
            </div>
            <p className="panel-copy">
              保存先はパステンプレートで構造化し、お気に入りは別ストレージにコピーを保持できます。
            </p>
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">整理先ストレージ一覧</caption>
                <thead>
                  <tr>
                    <th scope="col">保存先</th>
                    <th scope="col">用途</th>
                    <th scope="col">パステンプレート</th>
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
                <h2>1 操作で移動・コピー方針を決める</h2>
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
                <h2>移動前に複数フレームで内容を確認する</h2>
              </div>
            </div>
            <p className="panel-copy">
              代表サムネイルだけでは判断しづらい動画のために、複数のフレームを確認できる前提で設計します。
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
                <span className="panel-kicker">初回設定の流れ</span>
                <h2>最初に必要な 3 つの設定</h2>
              </div>
            </div>
            <ol className="step-navigation">
              <li>
                <h3>1. ストレージを登録</h3>
                <p>NAS 共有、ローカルフォルダ、バックアップ先を storage root として登録します。</p>
              </li>
              <li>
                <h3>2. 未整理フォルダを指定</h3>
                <p>監視、定期スキャン、手動のみのいずれで扱うかを source ごとに定義します。</p>
              </li>
              <li>
                <h3>3. 整理ルールを作成</h3>
                <p>日付別の整理先や、お気に入り時の複製先を preset として保存します。</p>
              </li>
            </ol>
          </article>
        </section>
      </div>
    </main>
  )
}

export default App
