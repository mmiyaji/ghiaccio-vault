import { useEffect, useMemo, useState } from 'react'
import {
  api,
  resolveApiUrl,
  type DashboardResponse,
  type HealthResponse,
  type InboxAsset,
  type JobsResponse,
  type VersionResponse,
} from './api'

function formatCount(value: number) {
  return value.toLocaleString('ja-JP')
}

function formatBytes(value: number | null) {
  if (!value) return '-'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let current = value
  let index = 0
  while (current >= 1024 && index < units.length - 1) {
    current /= 1024
    index += 1
  }
  return `${current.toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

type LoadState = {
  health: HealthResponse | null
  version: VersionResponse | null
  dashboard: DashboardResponse | null
  inbox: InboxAsset[]
  jobs: JobsResponse | null
}

const initialState: LoadState = {
  health: null,
  version: null,
  dashboard: null,
  inbox: [],
  jobs: null,
}

export function App() {
  const [state, setState] = useState<LoadState>(initialState)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isStartingScan, setIsStartingScan] = useState(false)
  const [isStartingMedia, setIsStartingMedia] = useState(false)
  const [search, setSearch] = useState('')

  async function refreshAll() {
    setIsRefreshing(true)
    setError(null)
    try {
      const [health, version, dashboard, inbox, jobs] = await Promise.all([
        api.health(),
        api.version(),
        api.dashboard(),
        api.inbox(),
        api.jobs(),
      ])
      setState({
        health,
        version,
        dashboard,
        inbox: inbox.assets,
        jobs,
      })
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsRefreshing(false)
    }
  }

  useEffect(() => {
    void refreshAll()
  }, [])

  useEffect(() => {
    const interval = window.setInterval(() => {
      void refreshAll()
    }, 5000)
    return () => window.clearInterval(interval)
  }, [])

  const filteredInbox = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return state.inbox
    return state.inbox.filter((asset) =>
      [asset.title, asset.path, asset.sourceName ?? ''].some((value) =>
        value.toLowerCase().includes(query),
      ),
    )
  }, [search, state.inbox])

  async function startScan() {
    setIsStartingScan(true)
    try {
      const result = await api.startScan()
      setMessage(result.message)
      await refreshAll()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsStartingScan(false)
    }
  }

  async function startMediaQueue() {
    setIsStartingMedia(true)
    try {
      const result = await api.startMediaQueue()
      setMessage(result.message)
      await refreshAll()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsStartingMedia(false)
    }
  }

  return (
    <main className="web-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="sidebar-kicker">GHIACCIO VAULT</span>
          <h1>Local Web Console</h1>
        </div>
        <div className="sidebar-card">
          <strong>API</strong>
          <span>{api.baseUrl}</span>
        </div>
        <div className="sidebar-card">
          <strong>Status</strong>
          <span>{state.health?.status ?? 'connecting'}</span>
        </div>
        <div className="sidebar-actions">
          <button type="button" onClick={() => void refreshAll()} disabled={isRefreshing}>
            {isRefreshing ? 'Refreshing...' : 'Refresh'}
          </button>
          <button type="button" onClick={() => void startScan()} disabled={isStartingScan}>
            {isStartingScan ? 'Starting scan...' : 'Start scan'}
          </button>
          <button type="button" onClick={() => void startMediaQueue()} disabled={isStartingMedia}>
            {isStartingMedia ? 'Starting media...' : 'Process media queue'}
          </button>
        </div>
      </aside>

      <section className="content">
        <header className="hero">
          <div>
            <p className="eyebrow">Versioned local API</p>
            <h2>Client-server migration workbench</h2>
            <p className="hero-copy">
              This page reads the new <code>/api/v1</code> endpoints directly and avoids the desktop bridge.
            </p>
          </div>
          <div className="hero-meta">
            <span>API {state.version?.apiVersion ?? '-'}</span>
            <span>App {state.version?.appVersion ?? '-'}</span>
            <span>Schema {state.version?.dbSchemaVersion ?? '-'}</span>
          </div>
        </header>

        {message ? <div className="banner banner--info">{message}</div> : null}
        {error ? <div className="banner banner--error">{error}</div> : null}

        <section className="summary-grid">
          <article className="summary-card">
            <span className="summary-label">Storage roots</span>
            <strong>{formatCount(state.dashboard?.storageRootCount ?? 0)}</strong>
          </article>
          <article className="summary-card">
            <span className="summary-label">Watch folders</span>
            <strong>{formatCount(state.dashboard?.watchFolderCount ?? 0)}</strong>
          </article>
          <article className="summary-card">
            <span className="summary-label">Inbox assets</span>
            <strong>{formatCount(state.dashboard?.inboxAssetCount ?? 0)}</strong>
          </article>
          <article className="summary-card">
            <span className="summary-label">Review queue</span>
            <strong>{formatCount(state.dashboard?.reviewAssetCount ?? 0)}</strong>
          </article>
        </section>

        <section className="panel-grid">
          <article className="panel">
            <div className="panel-heading">
              <div>
                <span className="panel-kicker">SCAN</span>
                <h3>Latest scan</h3>
              </div>
              <span className={`pill pill--${(state.dashboard?.scanSummary.status ?? 'Idle').toLowerCase()}`}>
                {state.dashboard?.scanSummary.status ?? 'Idle'}
              </span>
            </div>
            <dl className="stat-list">
              <div><dt>Files scanned</dt><dd>{formatCount(state.dashboard?.scanSummary.filesScanned ?? 0)}</dd></div>
              <div><dt>Discovered</dt><dd>{formatCount(state.dashboard?.scanSummary.discoveredAssets ?? 0)}</dd></div>
              <div><dt>Changed</dt><dd>{formatCount(state.dashboard?.scanSummary.changedAssets ?? 0)}</dd></div>
              <div><dt>Queued media jobs</dt><dd>{formatCount(state.dashboard?.scanSummary.enqueuedMediaJobs ?? 0)}</dd></div>
            </dl>
          </article>

          <article className="panel">
            <div className="panel-heading">
              <div>
                <span className="panel-kicker">MEDIA</span>
                <h3>Media queue</h3>
              </div>
            </div>
            <dl className="stat-list">
              <div><dt>Queued</dt><dd>{formatCount(state.dashboard?.mediaSummary.queued ?? 0)}</dd></div>
              <div><dt>Running</dt><dd>{formatCount(state.dashboard?.mediaSummary.running ?? 0)}</dd></div>
              <div><dt>Succeeded</dt><dd>{formatCount(state.dashboard?.mediaSummary.succeeded ?? 0)}</dd></div>
              <div><dt>Failed</dt><dd>{formatCount(state.dashboard?.mediaSummary.failed ?? 0)}</dd></div>
            </dl>
          </article>

          <article className="panel">
            <div className="panel-heading">
              <div>
                <span className="panel-kicker">HEALTH</span>
                <h3>Runtime</h3>
              </div>
            </div>
            <dl className="stat-list">
              <div><dt>API status</dt><dd>{state.health?.status ?? '-'}</dd></div>
              <div><dt>Worker binary</dt><dd>{state.health?.desktopWorkerAvailable ? 'Available' : 'Missing'}</dd></div>
              <div><dt>App data</dt><dd className="path">{state.health?.appDataDir ?? '-'}</dd></div>
            </dl>
          </article>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="panel-kicker">INBOX</span>
              <h3>Indexed assets</h3>
            </div>
            <input
              type="search"
              className="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search title, path, or source"
            />
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Thumb</th>
                  <th>Title</th>
                  <th>Source</th>
                  <th>Size</th>
                  <th>Imported</th>
                  <th>Duration</th>
                  <th>Resolution</th>
                  <th>Review</th>
                  <th>Metadata</th>
                  <th>Thumbs</th>
                </tr>
              </thead>
              <tbody>
                {filteredInbox.slice(0, 100).map((asset) => (
                  <tr key={asset.id}>
                    <td className="thumb-cell">
                      {asset.primaryThumbnailUrl ? (
                        <img
                          className="asset-thumb"
                          src={resolveApiUrl(asset.primaryThumbnailUrl) ?? undefined}
                          alt={asset.title}
                          loading="lazy"
                        />
                      ) : (
                        <div className="asset-thumb asset-thumb--empty">No image</div>
                      )}
                    </td>
                    <td>
                      <div className="asset-title">{asset.title}</div>
                      <div className="asset-path">{asset.path}</div>
                    </td>
                    <td>{asset.sourceName ?? '-'}</td>
                    <td>{formatBytes(asset.fileSizeBytes)}</td>
                    <td>{asset.importedAt}</td>
                    <td>{asset.duration}</td>
                    <td>{asset.resolution}</td>
                    <td>{asset.reviewStatus}</td>
                    <td>{asset.metadataStatus}</td>
                    <td>{asset.thumbnailStatus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="table-note">
            Showing {formatCount(Math.min(filteredInbox.length, 100))} of {formatCount(filteredInbox.length)} filtered assets.
          </p>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="panel-kicker">JOBS</span>
              <h3>Latest job counts</h3>
            </div>
          </div>
          <div className="job-grid">
            <article className="job-card">
              <strong>Organization jobs</strong>
              <span>{formatCount(state.jobs?.organizationJobs.length ?? 0)}</span>
            </article>
            <article className="job-card">
              <strong>Media jobs</strong>
              <span>{formatCount(state.jobs?.mediaJobs.length ?? 0)}</span>
            </article>
          </div>
        </section>
      </section>
    </main>
  )
}
