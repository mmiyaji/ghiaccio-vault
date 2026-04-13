import { useEffect, useMemo, useState } from 'react'
import { MediaCommunitySkin, MediaOutlet, MediaPlayer, MediaPoster } from '@vidstack/react'
import {
  api,
  type Preset,
  resolveApiUrl,
  type AssetDetailResponse,
  type DashboardResponse,
  type HealthResponse,
  type InboxAsset,
  type JobsResponse,
  type StorageConfigurationResponse,
  type VersionResponse,
} from './api'

type Section = 'overview' | 'inbox' | 'review' | 'storage' | 'jobs'

type LoadState = {
  health: HealthResponse | null
  version: VersionResponse | null
  dashboard: DashboardResponse | null
  storage: StorageConfigurationResponse | null
  inbox: InboxAsset[]
  review: InboxAsset[]
  jobs: JobsResponse | null
}

const initialState: LoadState = {
  health: null,
  version: null,
  dashboard: null,
  storage: null,
  inbox: [],
  review: [],
  jobs: null,
}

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

function formatTimecode(value: number | null) {
  if (value == null) return '--:--'
  const totalSeconds = Math.max(0, Math.floor(value / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds
    .toString()
    .padStart(2, '0')}`
}

function AssetThumbnail({ asset, compact = false }: { asset: InboxAsset; compact?: boolean }) {
  const src = resolveApiUrl(asset.primaryThumbnailUrl)
  if (!src) {
    return (
      <div className={`asset-thumb ${compact ? 'asset-thumb--compact' : ''} asset-thumb--empty`}>
        No image
      </div>
    )
  }

  return (
    <img
      className={`asset-thumb ${compact ? 'asset-thumb--compact' : ''}`}
      src={src}
      alt={asset.title}
      loading="lazy"
    />
  )
}

function AssetVideoPreview({ asset }: { asset: InboxAsset }) {
  const src = resolveApiUrl(asset.videoUrl)
  const poster = resolveApiUrl(asset.primaryThumbnailUrl)
  const [isActivated, setIsActivated] = useState(false)

  if (!src) {
    return (
      <div className="video-fallback">
        <AssetThumbnail asset={asset} />
        <p className="muted">Video stream is not available for this asset.</p>
      </div>
    )
  }

  if (!isActivated) {
    return (
      <button
        type="button"
        className="video-launcher"
        onClick={() => setIsActivated(true)}
        aria-label={`Play preview for ${asset.title}`}
      >
        {poster ? (
          <img className="video-launcher__poster" src={poster} alt={asset.title} loading="lazy" />
        ) : (
          <div className="video-launcher__poster video-launcher__poster--empty">No preview image</div>
        )}
        <span className="video-launcher__overlay">
          <span className="video-launcher__play" aria-hidden="true">
            <svg viewBox="0 0 48 48" className="video-launcher__play-icon" focusable="false">
              <circle cx="24" cy="24" r="23" />
              <path d="M19 15.5L33 24L19 32.5V15.5Z" />
            </svg>
          </span>
        </span>
      </button>
    )
  }

  return (
    <MediaPlayer
      className="asset-video-player"
      title={asset.title}
      src={src}
      poster={poster ?? undefined}
      autoPlay
      playsInline
    >
      <MediaOutlet />
      <MediaPoster className="asset-video-poster" alt={asset.title} />
      <MediaCommunitySkin />
    </MediaPlayer>
  )
}

function AssetRow({
  asset,
  selected,
  onSelect,
}: {
  asset: InboxAsset
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      className={`asset-list-row ${selected ? 'selected' : ''}`}
      onClick={onSelect}
    >
      <AssetThumbnail asset={asset} compact />
      <div className="asset-list-row__body">
        <strong>{asset.title}</strong>
        <span>{asset.sourceName ?? '-'}</span>
        <span>{asset.importedAt}</span>
      </div>
      <div className="asset-list-row__meta">
        <span>{asset.reviewStatus}</span>
        <span>{asset.metadataStatus}</span>
      </div>
    </button>
  )
}

export function App() {
  const [section, setSection] = useState<Section>('overview')
  const [state, setState] = useState<LoadState>(initialState)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isStartingScan, setIsStartingScan] = useState(false)
  const [isStartingMedia, setIsStartingMedia] = useState(false)
  const [isReviewSubmitting, setIsReviewSubmitting] = useState(false)
  const [search, setSearch] = useState('')
  const [selectedInboxAssetId, setSelectedInboxAssetId] = useState<string | null>(null)
  const [selectedReviewAssetId, setSelectedReviewAssetId] = useState<string | null>(null)
  const [selectedReviewPresetId, setSelectedReviewPresetId] = useState<string | null>(null)
  const [selectedAssetDetail, setSelectedAssetDetail] = useState<AssetDetailResponse | null>(null)
  const [selectedReviewAssetDetail, setSelectedReviewAssetDetail] = useState<AssetDetailResponse | null>(
    null,
  )

  async function refreshAll() {
    setIsRefreshing(true)
    setError(null)
    try {
      const [health, version, dashboard, storage, inbox, review, jobs] = await Promise.all([
        api.health(),
        api.version(),
        api.dashboard(),
        api.storage(),
        api.inbox(),
        api.reviewQueue(),
        api.jobs(),
      ])
      setState({
        health,
        version,
        dashboard,
        storage,
        inbox: inbox.assets,
        review: review.assets,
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

  useEffect(() => {
    if (!selectedInboxAssetId && state.inbox[0]) {
      setSelectedInboxAssetId(state.inbox[0].id)
    }
  }, [selectedInboxAssetId, state.inbox])

  useEffect(() => {
    if (!selectedReviewAssetId && state.review[0]) {
      setSelectedReviewAssetId(state.review[0].id)
    }
  }, [selectedReviewAssetId, state.review])

  useEffect(() => {
    if (selectedInboxAssetId && !state.inbox.some((asset) => asset.id === selectedInboxAssetId)) {
      setSelectedInboxAssetId(state.inbox[0]?.id ?? null)
    }
  }, [selectedInboxAssetId, state.inbox])

  useEffect(() => {
    if (
      selectedReviewAssetId &&
      !state.review.some((asset) => asset.id === selectedReviewAssetId)
    ) {
      setSelectedReviewAssetId(state.review[0]?.id ?? null)
    }
  }, [selectedReviewAssetId, state.review])

  useEffect(() => {
    async function loadSelectedAssetDetail() {
      if (!selectedInboxAssetId) {
        setSelectedAssetDetail(null)
        return
      }
      try {
        setSelectedAssetDetail(await api.assetDetail(selectedInboxAssetId))
      } catch {
        setSelectedAssetDetail(null)
      }
    }

    void loadSelectedAssetDetail()
  }, [selectedInboxAssetId])

  useEffect(() => {
    async function loadSelectedReviewAssetDetail() {
      if (!selectedReviewAssetId) {
        setSelectedReviewAssetDetail(null)
        return
      }
      try {
        setSelectedReviewAssetDetail(await api.assetDetail(selectedReviewAssetId))
      } catch {
        setSelectedReviewAssetDetail(null)
      }
    }

    void loadSelectedReviewAssetDetail()
  }, [selectedReviewAssetId])

  const filteredInbox = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return state.inbox
    return state.inbox.filter((asset) =>
      [asset.title, asset.path, asset.sourceName ?? ''].some((value) =>
        value.toLowerCase().includes(query),
      ),
    )
  }, [search, state.inbox])

  const selectedInboxAsset =
    filteredInbox.find((asset) => asset.id === selectedInboxAssetId) ??
    state.inbox.find((asset) => asset.id === selectedInboxAssetId) ??
    filteredInbox[0] ??
    state.inbox[0] ??
    null

  const selectedReviewAsset =
    state.review.find((asset) => asset.id === selectedReviewAssetId) ?? state.review[0] ?? null
  const reviewPresets = state.storage?.presets ?? []
  const selectedReviewPreset =
    reviewPresets.find((preset) => preset.id === selectedReviewPresetId) ?? reviewPresets[0] ?? null

  useEffect(() => {
    if (!reviewPresets.length) {
      setSelectedReviewPresetId(null)
      return
    }
    setSelectedReviewPresetId((current) =>
      current && reviewPresets.some((preset) => preset.id === current) ? current : reviewPresets[0].id,
    )
  }, [reviewPresets])

  async function reloadReviewSelection(assetId: string | null) {
    if (!assetId) {
      setSelectedReviewAssetDetail(null)
      return
    }
    try {
      setSelectedReviewAssetDetail(await api.assetDetail(assetId))
    } catch {
      setSelectedReviewAssetDetail(null)
    }
  }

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

  async function applyReviewDecision() {
    if (!selectedReviewAsset || !selectedReviewPreset) return
    setIsReviewSubmitting(true)
    setError(null)
    try {
      const result = await api.applyReviewDecision(selectedReviewAsset.id, {
        presetId: selectedReviewPreset.id,
        primaryThumbnailId:
          selectedReviewAssetDetail?.sceneThumbnails.find((thumbnail) => thumbnail.isPrimary)?.id ?? null,
      })
      setMessage(result.message)
      await refreshAll()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function deferReviewAsset() {
    if (!selectedReviewAsset) return
    setIsReviewSubmitting(true)
    setError(null)
    try {
      const result = await api.deferReviewAsset(selectedReviewAsset.id)
      setMessage(result.message)
      await refreshAll()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function makePrimaryThumbnail(thumbnailId: string) {
    if (!selectedReviewAsset) return
    setIsReviewSubmitting(true)
    setError(null)
    try {
      const result = await api.selectPrimaryThumbnail(selectedReviewAsset.id, thumbnailId)
      setMessage(result.message)
      await reloadReviewSelection(selectedReviewAsset.id)
      await refreshAll()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function toggleReviewThumbnailPin(thumbnailId: string) {
    if (!selectedReviewAsset) return
    setIsReviewSubmitting(true)
    setError(null)
    try {
      const result = await api.toggleThumbnailPin(selectedReviewAsset.id, thumbnailId)
      setMessage(result.message)
      await reloadReviewSelection(selectedReviewAsset.id)
      await refreshAll()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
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
        <nav className="sidebar-nav">
          {[
            ['overview', 'Overview'],
            ['inbox', 'Inbox'],
            ['review', 'Review'],
            ['storage', 'Storage'],
            ['jobs', 'Jobs'],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`nav-button ${section === value ? 'active' : ''}`}
              onClick={() => setSection(value as Section)}
            >
              {label}
            </button>
          ))}
        </nav>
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
              The web client now reads major operational screens directly from <code>/api/v1</code>.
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

        {section === 'overview' ? (
          <>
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
                  <span
                    className={`pill pill--${(state.dashboard?.scanSummary.status ?? 'Idle').toLowerCase()}`}
                  >
                    {state.dashboard?.scanSummary.status ?? 'Idle'}
                  </span>
                </div>
                <dl className="stat-list">
                  <div>
                    <dt>Files scanned</dt>
                    <dd>{formatCount(state.dashboard?.scanSummary.filesScanned ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>Discovered</dt>
                    <dd>{formatCount(state.dashboard?.scanSummary.discoveredAssets ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>Changed</dt>
                    <dd>{formatCount(state.dashboard?.scanSummary.changedAssets ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>Queued media jobs</dt>
                    <dd>{formatCount(state.dashboard?.scanSummary.enqueuedMediaJobs ?? 0)}</dd>
                  </div>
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
                  <div>
                    <dt>Queued</dt>
                    <dd>{formatCount(state.dashboard?.mediaSummary.queued ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>Running</dt>
                    <dd>{formatCount(state.dashboard?.mediaSummary.running ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>Succeeded</dt>
                    <dd>{formatCount(state.dashboard?.mediaSummary.succeeded ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>Failed</dt>
                    <dd>{formatCount(state.dashboard?.mediaSummary.failed ?? 0)}</dd>
                  </div>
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
                  <div>
                    <dt>API status</dt>
                    <dd>{state.health?.status ?? '-'}</dd>
                  </div>
                  <div>
                    <dt>Worker binary</dt>
                    <dd>{state.health?.desktopWorkerAvailable ? 'Available' : 'Missing'}</dd>
                  </div>
                  <div>
                    <dt>App data</dt>
                    <dd className="path">{state.health?.appDataDir ?? '-'}</dd>
                  </div>
                </dl>
              </article>
            </section>
          </>
        ) : null}

        {section === 'inbox' ? (
          <>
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
              <div className="split-view">
                <div className="asset-list">
                  {filteredInbox.slice(0, 100).map((asset) => (
                    <AssetRow
                      key={asset.id}
                      asset={asset}
                      selected={selectedInboxAsset?.id === asset.id}
                      onSelect={() => setSelectedInboxAssetId(asset.id)}
                    />
                  ))}
                </div>
                <div className="asset-detail-panel">
                  {selectedInboxAsset ? (
                    <>
                      <div className="asset-detail-header">
                        <AssetVideoPreview asset={selectedInboxAsset} />
                        <div>
                          <h3>{selectedInboxAsset.title}</h3>
                          <p className="asset-path">{selectedInboxAsset.path}</p>
                          <p className="muted">
                            {selectedInboxAsset.sourceName ?? '-'} / {formatBytes(selectedInboxAsset.fileSizeBytes)}
                          </p>
                        </div>
                      </div>
                      <dl className="stat-list">
                        <div>
                          <dt>Imported</dt>
                          <dd>{selectedInboxAsset.importedAt}</dd>
                        </div>
                        <div>
                          <dt>Duration</dt>
                          <dd>{selectedInboxAsset.duration}</dd>
                        </div>
                        <div>
                          <dt>Resolution</dt>
                          <dd>{selectedInboxAsset.resolution}</dd>
                        </div>
                        <div>
                          <dt>Review</dt>
                          <dd>{selectedInboxAsset.reviewStatus}</dd>
                        </div>
                      </dl>
                      <div className="thumbnail-strip">
                        {selectedAssetDetail?.sceneThumbnails.map((thumbnail) => (
                          <figure key={thumbnail.id} className="scene-thumb">
                            <img
                              src={resolveApiUrl(thumbnail.imageUrl) ?? undefined}
                              alt={thumbnail.id}
                              loading="lazy"
                            />
                            <figcaption>
                              <strong>{formatTimecode(thumbnail.timeMs)}</strong>
                              <span>
                                {thumbnail.isPrimary ? 'Primary' : 'Scene'}
                                {thumbnail.pinned ? ' / pinned' : ''}
                              </span>
                            </figcaption>
                          </figure>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="muted">No asset selected.</p>
                  )}
                </div>
              </div>
            </section>
          </>
        ) : null}

        {section === 'review' ? (
          <section className="panel">
            <div className="panel-heading">
              <div>
                <span className="panel-kicker">REVIEW</span>
                <h3>Healthy new assets</h3>
              </div>
              <span className="pill">{formatCount(state.review.length)} items</span>
            </div>
              <div className="split-view">
                <div className="asset-list">
                {state.review.slice(0, 100).map((asset) => (
                  <AssetRow
                    key={asset.id}
                    asset={asset}
                    selected={selectedReviewAsset?.id === asset.id}
                    onSelect={() => setSelectedReviewAssetId(asset.id)}
                  />
                ))}
                </div>
                <div className="asset-detail-panel">
                  {selectedReviewAsset ? (
                    <>
                      <div className="asset-detail-header">
                        <AssetVideoPreview asset={selectedReviewAsset} />
                        <div>
                          <h3>{selectedReviewAsset.title}</h3>
                          <p className="asset-path">{selectedReviewAsset.path}</p>
                          <p className="muted">{selectedReviewAsset.sourceName ?? '-'}</p>
                        </div>
                      </div>
                      <dl className="stat-list">
                        <div>
                          <dt>Review status</dt>
                          <dd>{selectedReviewAsset.reviewStatus}</dd>
                        </div>
                        <div>
                          <dt>Metadata</dt>
                          <dd>{selectedReviewAsset.metadataStatus}</dd>
                        </div>
                        <div>
                          <dt>Thumbnails</dt>
                          <dd>{selectedReviewAsset.thumbnailStatus}</dd>
                        </div>
                        <div>
                          <dt>Health</dt>
                          <dd>{selectedReviewAsset.mediaHealthStatus}</dd>
                        </div>
                      </dl>
                      <div className="review-action-bar">
                        <div className="review-preset-group">
                          <span className="panel-kicker">PRESET</span>
                          <div className="review-preset-list">
                            {reviewPresets.map((preset: Preset) => (
                              <button
                                key={preset.id}
                                type="button"
                                className={`preset-chip ${selectedReviewPreset?.id === preset.id ? 'active' : ''}`}
                                onClick={() => setSelectedReviewPresetId(preset.id)}
                              >
                                <strong>{preset.name}</strong>
                                <span>{preset.action}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="review-command-group">
                          <button
                            type="button"
                            onClick={() => void deferReviewAsset()}
                            disabled={isReviewSubmitting}
                            className="secondary-button"
                          >
                            Defer
                          </button>
                          <button
                            type="button"
                            onClick={() => void applyReviewDecision()}
                            disabled={isReviewSubmitting || !selectedReviewPreset}
                          >
                            {isReviewSubmitting ? 'Applying...' : 'Apply preset'}
                          </button>
                        </div>
                      </div>
                      <div className="thumbnail-strip">
                        {selectedReviewAssetDetail?.sceneThumbnails.map((thumbnail) => (
                          <figure
                            key={thumbnail.id}
                            className={`scene-thumb ${thumbnail.isPrimary ? 'scene-thumb--primary' : ''}`}
                          >
                            <button
                              type="button"
                              className="scene-thumb__button"
                              onClick={() => void makePrimaryThumbnail(thumbnail.id)}
                              disabled={isReviewSubmitting}
                            >
                              <img
                                src={resolveApiUrl(thumbnail.imageUrl) ?? undefined}
                                alt={thumbnail.id}
                                loading="lazy"
                              />
                            </button>
                            <figcaption>
                              <strong>{formatTimecode(thumbnail.timeMs)}</strong>
                              <span>
                                {thumbnail.source}
                                {thumbnail.pinned ? ' / pinned' : ''}
                              </span>
                              <div className="scene-thumb__actions">
                                <button
                                  type="button"
                                  className="ghost-button"
                                  onClick={() => void makePrimaryThumbnail(thumbnail.id)}
                                  disabled={isReviewSubmitting || thumbnail.isPrimary}
                                >
                                  {thumbnail.isPrimary ? 'Primary' : 'Make primary'}
                                </button>
                                {!thumbnail.isPrimary ? (
                                  <button
                                    type="button"
                                    className={`ghost-button ${thumbnail.pinned ? 'active' : ''}`}
                                    onClick={() => void toggleReviewThumbnailPin(thumbnail.id)}
                                    disabled={isReviewSubmitting}
                                  >
                                    {thumbnail.pinned ? 'Unpin' : 'Pin'}
                                  </button>
                                ) : null}
                              </div>
                            </figcaption>
                          </figure>
                        ))}
                      </div>
                    </>
                ) : (
                  <p className="muted">No review asset selected.</p>
                )}
              </div>
            </div>
          </section>
        ) : null}

        {section === 'storage' ? (
          <>
            <section className="summary-grid summary-grid--triple">
              <article className="summary-card">
                <span className="summary-label">Storage roots</span>
                <strong>{formatCount(state.storage?.storageRoots.length ?? 0)}</strong>
              </article>
              <article className="summary-card">
                <span className="summary-label">Watch folders</span>
                <strong>{formatCount(state.storage?.watchFolders.length ?? 0)}</strong>
              </article>
              <article className="summary-card">
                <span className="summary-label">Presets</span>
                <strong>{formatCount(state.storage?.presets.length ?? 0)}</strong>
              </article>
            </section>

            <section className="panel">
              <div className="panel-heading">
                <div>
                  <span className="panel-kicker">STORAGE ROOTS</span>
                  <h3>Configured roots</h3>
                </div>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Role</th>
                      <th>Type</th>
                      <th>Availability</th>
                      <th>Writable</th>
                      <th>Path</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.storage?.storageRoots.map((root) => (
                      <tr key={root.id}>
                        <td>{root.name}</td>
                        <td>{root.role}</td>
                        <td>{root.storageType}</td>
                        <td>{root.availability}</td>
                        <td>{root.writable ? 'Yes' : 'No'}</td>
                        <td className="asset-path">{root.path}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel-grid panel-grid--dual">
              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">WATCH FOLDERS</span>
                    <h3>Configured watch targets</h3>
                  </div>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Area</th>
                        <th>Mode</th>
                        <th>Enabled</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.storage?.watchFolders.map((folder) => (
                        <tr key={folder.id}>
                          <td>
                            <div>{folder.storageRootName ?? folder.storageRootId}</div>
                            <div className="asset-path">{folder.path}</div>
                          </td>
                          <td>{folder.area}</td>
                          <td>{folder.scanMode}</td>
                          <td>{folder.enabled ? 'Yes' : 'No'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>

              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">PRESETS</span>
                    <h3>Organization presets</h3>
                  </div>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Action</th>
                        <th>Target</th>
                        <th>Path template</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.storage?.presets.map((preset) => (
                        <tr key={preset.id}>
                          <td>{preset.name}</td>
                          <td>{preset.action}</td>
                          <td>{preset.targetStorageRootName ?? preset.targetStorageRootId}</td>
                          <td className="asset-path">{preset.pathTemplate}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            </section>
          </>
        ) : null}

        {section === 'jobs' ? (
          <>
            <section className="summary-grid summary-grid--dual">
              <article className="summary-card">
                <span className="summary-label">Organization jobs</span>
                <strong>{formatCount(state.jobs?.organizationJobs.length ?? 0)}</strong>
              </article>
              <article className="summary-card">
                <span className="summary-label">Media jobs</span>
                <strong>{formatCount(state.jobs?.mediaJobs.length ?? 0)}</strong>
              </article>
            </section>

            <section className="panel-grid panel-grid--dual">
              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">ORGANIZATION</span>
                    <h3>Organization jobs</h3>
                  </div>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Job</th>
                        <th>Status</th>
                        <th>Requested</th>
                        <th>Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.jobs?.organizationJobs.slice(0, 100).map((job) => (
                        <tr key={job.id}>
                          <td>{job.id}</td>
                          <td>{job.status}</td>
                          <td>{job.requestedAtEpochMs}</td>
                          <td>{job.errorMessage ?? '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>

              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">MEDIA</span>
                    <h3>Media jobs</h3>
                  </div>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Job</th>
                        <th>Status</th>
                        <th>Requested</th>
                        <th>Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.jobs?.mediaJobs.slice(0, 100).map((job) => (
                        <tr key={job.id}>
                          <td>{job.id}</td>
                          <td>{job.status}</td>
                          <td>{job.requestedAtEpochMs}</td>
                          <td>{job.errorMessage ?? '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            </section>
          </>
        ) : null}
      </section>
    </main>
  )
}
