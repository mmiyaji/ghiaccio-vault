import { useDeferredValue, useEffect, useRef, useState, type CSSProperties } from 'react'
import flvjs from 'flv.js'
import {
  Funnel,
  CalendarRange,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  Inbox,
  LayoutDashboard,
  ListChecks,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  X,
  RefreshCw,
  Search,
  Sun,
  Video,
} from 'lucide-react'
import {
  api,
  type Preset,
  resolveApiUrl,
  type AssetDetailResponse,
  type DashboardResponse,
  type FolderTreeNode,
  type HealthResponse,
  type InboxAsset,
  type JobsResponse,
  type PagedAssetResponse,
  type StorageConfigurationResponse,
  type VersionResponse,
} from './api'

type Section = 'overview' | 'inbox' | 'review' | 'storage' | 'jobs'

type AssetListViewOptions = {
  search: string
  sort: string
  reviewStatus: string
  metadataStatus: string
  thumbnailStatus: string
  mediaHealthStatus: string
}

type LoadState = {
  health: HealthResponse | null
  version: VersionResponse | null
  dashboard: DashboardResponse | null
  storage: StorageConfigurationResponse | null
  inbox: PagedAssetResponse
  review: PagedAssetResponse
  jobs: JobsResponse | null
}

type SectionLoadState = {
  storage: boolean
  inbox: boolean
  review: boolean
  jobs: boolean
}

type SectionLoadingState = {
  storage: boolean
  inbox: boolean
  review: boolean
  jobs: boolean
}

type MediaProgressSample = {
  timestampMs: number
  succeeded: number
}

const initialState: LoadState = {
  health: null,
  version: null,
  dashboard: null,
  storage: null,
  inbox: { total: 0, limit: 50, offset: 0, assets: [] },
  review: { total: 0, limit: 50, offset: 0, assets: [] },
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

function formatDateTime(value: string | null) {
  if (!value) return '-'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleString('ja-JP')
}

function formatEpochMs(value: number | null) {
  if (value == null || value <= 0) return '-'
  return new Date(value).toLocaleString('ja-JP')
}

function normalizePath(value: string) {
  return value.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

function normalizeRelativePath(value: string) {
  return value.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function relativePathFromRoot(rootPath: string, fullPath: string) {
  const normalizedRoot = normalizePath(rootPath)
  const normalizedFull = normalizePath(fullPath)
  if (normalizedFull === normalizedRoot) {
    return ''
  }
  if (!normalizedFull.startsWith(`${normalizedRoot}\\`)) {
    return null
  }
  return normalizeRelativePath(fullPath.slice(rootPath.length + 1))
}

function formatEta(seconds: number | null) {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return 'Estimating...'
  const rounded = Math.round(seconds)
  const minutes = Math.floor(rounded / 60)
  const remainingSeconds = rounded % 60
  if (minutes <= 0) return `About ${remainingSeconds}s remaining`
  if (minutes < 60) return `About ${minutes}m ${remainingSeconds.toString().padStart(2, '0')}s remaining`
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return `About ${hours}h ${remainingMinutes.toString().padStart(2, '0')}m remaining`
}

function countJobStatuses<T extends { status: string }>(jobs: T[] | null | undefined) {
  const summary = { queued: 0, running: 0, completed: 0, failed: 0 }
  for (const job of jobs ?? []) {
    const status = job.status.toLowerCase()
    if (status.includes('queue')) {
      summary.queued += 1
    } else if (status.includes('run')) {
      summary.running += 1
    } else if (status.includes('fail') || status.includes('error')) {
      summary.failed += 1
    } else {
      summary.completed += 1
    }
  }
  return summary
}

function jobStatusPillClass(status: string) {
  const value = status.toLowerCase()
  if (value.includes('fail') || value.includes('error')) return 'pill pill--failed'
  if (value.includes('run')) return 'pill pill--running'
  if (value.includes('queue')) return 'pill'
  return 'pill pill--completed'
}

function inferVideoMimeType(path: string) {
  const extension = path.split('.').pop()?.toLowerCase()
  switch (extension) {
    case 'mp4':
    case 'm4v':
    case 'mp4v':
      return 'video/mp4'
    case 'webm':
      return 'video/webm'
    case 'mov':
    case 'qt':
      return 'video/quicktime'
    case 'mkv':
      return 'video/x-matroska'
    case 'avi':
      return 'video/x-msvideo'
    case 'wmv':
    case 'asf':
      return 'video/x-ms-wmv'
    case 'flv':
      return 'video/x-flv'
    case 'mpeg':
    case 'mpg':
    case 'mpe':
    case 'm1v':
    case 'm2v':
    case 'mpv':
    case 'mpv2':
    case 'ts':
    case 'mts':
    case 'm2ts':
      return 'video/mpeg'
    default:
      return 'video/mp4'
  }
}

function isFlvPath(path: string) {
  return path.split('.').pop()?.toLowerCase() === 'flv'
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

function AssetVideoPreview({
  asset,
}: {
  asset: { title: string; path: string; videoUrl: string | null; primaryThumbnailUrl: string | null }
}) {
  const src = resolveApiUrl(asset.videoUrl)
  const poster = resolveApiUrl(asset.primaryThumbnailUrl)
  const [isActivated, setIsActivated] = useState(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const isFlv = isFlvPath(asset.path)
  const source = src ? { src, type: inferVideoMimeType(asset.path) } : null

  useEffect(() => {
    setIsActivated(false)
  }, [asset.path, asset.videoUrl])

  useEffect(() => {
    if (!isActivated || !isFlv || !source || !videoRef.current) {
      return
    }

    if (!flvjs.isSupported()) {
      return
    }

    const player = flvjs.createPlayer(
      {
        type: 'flv',
        url: source.src,
      },
      {
        enableWorker: false,
        lazyLoad: true,
        lazyLoadMaxDuration: 120,
      },
    )
    player.attachMediaElement(videoRef.current)
    player.load()

    const playPromise = videoRef.current.play()
    if (playPromise instanceof Promise) {
      void playPromise.catch(() => {})
    }

    return () => {
      player.pause()
      player.unload()
      player.detachMediaElement()
      player.destroy()
    }
  }, [isActivated, isFlv, source])

  if (!source) {
    return (
      <div className="video-fallback">
        {poster ? (
          <img className="video-launcher__poster" src={poster} alt={asset.title} loading="lazy" />
        ) : (
          <div className="video-launcher__poster video-launcher__poster--empty">No preview image</div>
        )}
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

  if (isActivated && isFlv && !flvjs.isSupported()) {
    return (
      <div className="video-fallback">
        {poster ? (
          <img className="video-launcher__poster" src={poster} alt={asset.title} loading="lazy" />
        ) : (
          <div className="video-launcher__poster video-launcher__poster--empty">No preview image</div>
        )}
        <p className="muted">FLV playback is not supported by this browser environment.</p>
      </div>
    )
  }

  return (
    <video
      ref={videoRef}
      className="asset-video"
      controls
      preload="metadata"
      playsInline
      poster={poster ?? undefined}
      src={isFlv ? undefined : source.src}
    />
  )
}

function PaginationControls({
  total,
  limit,
  offset,
  loading,
  onPrevious,
  onNext,
}: {
  total: number
  limit: number
  offset: number
  loading: boolean
  onPrevious: () => void
  onNext: () => void
}) {
  const start = total === 0 ? 0 : offset + 1
  const end = Math.min(offset + limit, total)
  const canPrevious = offset > 0
  const canNext = offset + limit < total

  return (
    <div className="pagination-bar">
      <span className="muted">
        {formatCount(start)}-{formatCount(end)} / {formatCount(total)}
      </span>
      <div className="pagination-actions">
        <button
          type="button"
          className="secondary-button pagination-button pagination-button--icon"
          onClick={onPrevious}
          disabled={loading || !canPrevious}
          aria-label="Previous page"
          title="Previous page"
        >
          <span className="button-icon">
            <ChevronLeft aria-hidden="true" />
          </span>
        </button>
        <button
          type="button"
          className="secondary-button pagination-button pagination-button--icon"
          onClick={onNext}
          disabled={loading || !canNext}
          aria-label="Next page"
          title="Next page"
        >
          <span className="button-icon">
            <ChevronRight aria-hidden="true" />
          </span>
        </button>
      </div>
    </div>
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

function SidebarIcon({ name }: { name: 'overview' | 'inbox' | 'review' | 'storage' | 'jobs' | 'refresh' | 'scan' | 'media' | 'expand' | 'collapse' }) {
  switch (name) {
    case 'overview':
      return <LayoutDashboard aria-hidden="true" />
    case 'inbox':
      return <Inbox aria-hidden="true" />
    case 'review':
      return <ListChecks aria-hidden="true" />
    case 'storage':
      return <FolderKanban aria-hidden="true" />
    case 'jobs':
      return <CalendarRange aria-hidden="true" />
    case 'refresh':
      return <RefreshCw aria-hidden="true" />
    case 'scan':
      return <Search aria-hidden="true" />
    case 'media':
      return <Video aria-hidden="true" />
    case 'expand':
      return <ChevronRight aria-hidden="true" />
    case 'collapse':
      return <ChevronLeft aria-hidden="true" />
    default:
      return null
  }
}

function ViewOptionsPanel({
  title,
  open,
  onToggle,
  value,
  onChange,
}: {
  title: string
  open: boolean
  onToggle: () => void
  value: AssetListViewOptions
  onChange: (key: keyof AssetListViewOptions, nextValue: string) => void
}) {
  return (
    <div className="view-options">
      <button type="button" className="secondary-button view-options__toggle" onClick={onToggle}>
        <span className="button-with-icon">
          <span className="button-icon">
            <Funnel aria-hidden="true" />
          </span>
          <span>{title}</span>
        </span>
      </button>
      {open ? (
        <div className="view-options__panel">
          <div className="form-grid form-grid--compact">
            <input
              value={value.search}
              onChange={(event) => onChange('search', event.target.value)}
              placeholder="Search title, path, or source"
            />
            <select value={value.sort} onChange={(event) => onChange('sort', event.target.value)}>
              <option value="importedAtDesc">Newest first</option>
              <option value="importedAtAsc">Oldest first</option>
              <option value="titleAsc">Title A-Z</option>
              <option value="titleDesc">Title Z-A</option>
            </select>
            <select value={value.reviewStatus} onChange={(event) => onChange('reviewStatus', event.target.value)}>
              <option value="">Any review status</option>
              <option value="New">New</option>
              <option value="Deferred">Deferred</option>
              <option value="Triaged">Triaged</option>
            </select>
            <select value={value.metadataStatus} onChange={(event) => onChange('metadataStatus', event.target.value)}>
              <option value="">Any metadata status</option>
              <option value="Queued">Queued</option>
              <option value="Succeeded">Succeeded</option>
              <option value="Failed">Failed</option>
            </select>
            <select value={value.thumbnailStatus} onChange={(event) => onChange('thumbnailStatus', event.target.value)}>
              <option value="">Any thumbnail status</option>
              <option value="Queued">Queued</option>
              <option value="Succeeded">Succeeded</option>
              <option value="Failed">Failed</option>
            </select>
            <select
              value={value.mediaHealthStatus}
              onChange={(event) => onChange('mediaHealthStatus', event.target.value)}
            >
              <option value="">Any media health</option>
              <option value="Healthy">Healthy</option>
              <option value="Unavailable">Unavailable</option>
              <option value="Unknown">Unknown</option>
            </select>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function FolderTreeChecklist({
  nodes,
  selected,
  onToggle,
  expanded,
  loading,
  onExpandToggle,
}: {
  nodes: FolderTreeNode[]
  selected: Set<string>
  onToggle: (relativePath: string, checked: boolean) => void
  expanded: Set<string>
  loading: Set<string>
  onExpandToggle: (node: FolderTreeNode) => void
}) {
  return (
    <div className="folder-tree">
      {nodes.map((node) => (
        <div key={node.relativePath || node.fullPath} className="folder-tree__node">
          <div className="folder-tree__row">
            <button
              type="button"
              className={`folder-tree__toggle ${!node.hasChildren ? 'folder-tree__toggle--placeholder' : ''}`}
              onClick={() => onExpandToggle(node)}
              disabled={!node.hasChildren}
              aria-label={expanded.has(node.relativePath) ? 'Collapse folder' : 'Expand folder'}
            >
              {node.hasChildren ? (
                expanded.has(node.relativePath) ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />
              ) : null}
            </button>
            <label className="folder-tree__label">
              <input
                type="checkbox"
                checked={selected.has(node.relativePath)}
                onChange={(event) => onToggle(node.relativePath, event.target.checked)}
              />
              <span>{node.relativePath || node.name}</span>
            </label>
            {loading.has(node.relativePath) ? <span className="folder-tree__loading">Loading…</span> : null}
          </div>
          {expanded.has(node.relativePath) && node.children.length > 0 ? (
            <div className="folder-tree__children">
              <FolderTreeChecklist
                nodes={node.children}
                selected={selected}
                onToggle={onToggle}
                expanded={expanded}
                loading={loading}
                onExpandToggle={onExpandToggle}
              />
            </div>
          ) : null}
        </div>
      ))}
    </div>
  )
}

function replaceFolderTreeBranch(
  nodes: FolderTreeNode[],
  targetRelativePath: string,
  children: FolderTreeNode[],
): FolderTreeNode[] {
  return nodes.map((node) => {
    if (node.relativePath === targetRelativePath) {
      return {
        ...node,
        children,
      }
    }
    if (node.children.length === 0) {
      return node
    }
    return {
      ...node,
      children: replaceFolderTreeBranch(node.children, targetRelativePath, children),
    }
  })
}

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light'
    const stored = window.localStorage.getItem('ghiaccio-theme')
    return stored === 'dark' ? 'dark' : 'light'
  })
  const [section, setSection] = useState<Section>('overview')
  const [state, setState] = useState<LoadState>(initialState)
  const [loadedSections, setLoadedSections] = useState<SectionLoadState>({
    storage: false,
    inbox: false,
    review: false,
    jobs: false,
  })
  const [sectionLoading, setSectionLoading] = useState<SectionLoadingState>({
    storage: false,
    inbox: false,
    review: false,
    jobs: false,
  })
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isStartingScan, setIsStartingScan] = useState(false)
  const [isStartingMedia, setIsStartingMedia] = useState(false)
  const [isInboxSubmitting, setIsInboxSubmitting] = useState(false)
  const [isReviewSubmitting, setIsReviewSubmitting] = useState(false)
  const [inboxViewOptions, setInboxViewOptions] = useState<AssetListViewOptions>({
    search: '',
    sort: 'importedAtDesc',
    reviewStatus: '',
    metadataStatus: '',
    thumbnailStatus: '',
    mediaHealthStatus: '',
  })
  const [reviewViewOptions, setReviewViewOptions] = useState<AssetListViewOptions>({
    search: '',
    sort: 'importedAtDesc',
    reviewStatus: '',
    metadataStatus: '',
    thumbnailStatus: '',
    mediaHealthStatus: '',
  })
  const deferredInboxSearch = useDeferredValue(inboxViewOptions.search)
  const deferredReviewSearch = useDeferredValue(reviewViewOptions.search)
  const [isInboxViewOptionsOpen, setIsInboxViewOptionsOpen] = useState(false)
  const [isReviewViewOptionsOpen, setIsReviewViewOptionsOpen] = useState(false)
  const [selectedInboxAssetId, setSelectedInboxAssetId] = useState<string | null>(null)
  const [selectedReviewAssetId, setSelectedReviewAssetId] = useState<string | null>(null)
  const [isInboxDetailOpen, setIsInboxDetailOpen] = useState(true)
  const [inboxDetailWidth, setInboxDetailWidth] = useState(480)
  const [isResizingInboxDetail, setIsResizingInboxDetail] = useState(false)
  const [isReviewDetailOpen, setIsReviewDetailOpen] = useState(true)
  const [reviewDetailWidth, setReviewDetailWidth] = useState(480)
  const [isResizingReviewDetail, setIsResizingReviewDetail] = useState(false)
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false)
  const [selectedReviewPresetId, setSelectedReviewPresetId] = useState<string | null>(null)
  const [mediaProgressSample, setMediaProgressSample] = useState<MediaProgressSample | null>(null)
  const [selectedAssetDetail, setSelectedAssetDetail] = useState<AssetDetailResponse | null>(null)
  const [selectedReviewAssetDetail, setSelectedReviewAssetDetail] = useState<AssetDetailResponse | null>(
    null,
  )
  const [editingStorageRootId, setEditingStorageRootId] = useState<string | null>(null)
  const [storageRootForm, setStorageRootForm] = useState({
    name: '',
    path: '',
    storageType: 'Local',
    role: 'InboxSource',
    availability: 'Unknown',
    writable: true,
  })
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null)
  const [presetForm, setPresetForm] = useState({
    name: '',
    action: 'Move',
    targetStorageRootId: '',
    favoriteTargetStorageRootId: '',
    favoriteCopyEnabled: false,
    pathTemplate: '',
    tags: '',
  })
  const [folderSelectionRootId, setFolderSelectionRootId] = useState<string | null>(null)
  const [folderTree, setFolderTree] = useState<FolderTreeNode[]>([])
  const [folderSelection, setFolderSelection] = useState<Set<string>>(new Set())
  const [expandedFolderNodes, setExpandedFolderNodes] = useState<Set<string>>(new Set())
  const [loadingFolderNodes, setLoadingFolderNodes] = useState<Set<string>>(new Set())
  const [includeRootSelection, setIncludeRootSelection] = useState(false)
  const [isSavingStorage, setIsSavingStorage] = useState(false)
  const [runtimeSettingsForm, setRuntimeSettingsForm] = useState({
    scanConcurrency: 1,
    mediaConcurrency: 2,
  })
  const refreshInFlightRef = useRef(false)
  const inboxAbortControllerRef = useRef<AbortController | null>(null)
  const inboxRequestIdRef = useRef(0)
  const inboxRequestKeyRef = useRef<string | null>(null)
  const inboxSplitViewRef = useRef<HTMLDivElement | null>(null)
  const reviewSplitViewRef = useRef<HTMLDivElement | null>(null)

  async function refreshCore() {
    if (refreshInFlightRef.current) {
      return
    }
    refreshInFlightRef.current = true
    setIsRefreshing(true)
    setError(null)
    try {
      const [health, version, dashboard] = await Promise.all([api.health(), api.version(), api.dashboard()])
      setState((current) => ({
        ...current,
        health,
        version,
        dashboard,
      }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      refreshInFlightRef.current = false
      setIsRefreshing(false)
    }
  }

  async function loadStorage() {
    setSectionLoading((current) => ({ ...current, storage: true }))
    try {
      const storage = await api.storage()
      setState((current) => ({ ...current, storage }))
      setLoadedSections((current) => ({ ...current, storage: true }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setSectionLoading((current) => ({ ...current, storage: false }))
    }
  }

  async function loadInbox(
    offset = state.inbox.offset,
    limit = state.inbox.limit,
    options: AssetListViewOptions = { ...inboxViewOptions, search: deferredInboxSearch },
  ) {
    const requestKey = JSON.stringify({
      offset,
      limit,
      ...options,
    })
    if (inboxRequestKeyRef.current === requestKey) {
      return
    }
    inboxRequestKeyRef.current = requestKey
    inboxAbortControllerRef.current?.abort()
    const controller = new AbortController()
    inboxAbortControllerRef.current = controller
    const requestId = ++inboxRequestIdRef.current
    setSectionLoading((current) => ({ ...current, inbox: true }))
    try {
      const inbox = await api.inbox(
        {
          offset,
          limit,
          search: options.search.trim() || undefined,
          sort: options.sort,
          reviewStatus: options.reviewStatus || undefined,
          metadataStatus: options.metadataStatus || undefined,
          thumbnailStatus: options.thumbnailStatus || undefined,
          mediaHealthStatus: options.mediaHealthStatus || undefined,
        },
        { signal: controller.signal },
      )
      if (requestId !== inboxRequestIdRef.current) {
        return
      }
      setState((current) => ({ ...current, inbox }))
      setLoadedSections((current) => ({ ...current, inbox: true }))
    } catch (nextError) {
      if (controller.signal.aborted) {
        return
      }
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      if (requestId === inboxRequestIdRef.current) {
        inboxRequestKeyRef.current = null
        setSectionLoading((current) => ({ ...current, inbox: false }))
      }
    }
  }

  async function loadReview(
    offset = state.review.offset,
    limit = state.review.limit,
    options: AssetListViewOptions = { ...reviewViewOptions, search: deferredReviewSearch },
  ) {
    setSectionLoading((current) => ({ ...current, review: true }))
    try {
      const review = await api.reviewQueue({
        offset,
        limit,
        search: options.search.trim() || undefined,
        sort: options.sort,
        reviewStatus: options.reviewStatus || undefined,
        metadataStatus: options.metadataStatus || undefined,
        thumbnailStatus: options.thumbnailStatus || undefined,
        mediaHealthStatus: options.mediaHealthStatus || undefined,
      })
      setState((current) => ({ ...current, review }))
      setLoadedSections((current) => ({ ...current, review: true }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setSectionLoading((current) => ({ ...current, review: false }))
    }
  }

  async function loadJobs() {
    setSectionLoading((current) => ({ ...current, jobs: true }))
    try {
      const jobs = await api.jobs()
      setState((current) => ({ ...current, jobs }))
      setLoadedSections((current) => ({ ...current, jobs: true }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setSectionLoading((current) => ({ ...current, jobs: false }))
    }
  }

  async function refreshCurrentSection() {
    await refreshCore()
    if (section === 'storage') {
      await loadStorage()
      return
    }
    if (section === 'inbox') {
      await loadInbox()
      return
    }
    if (section === 'review') {
      await Promise.all([loadedSections.storage ? Promise.resolve() : loadStorage(), loadReview()])
      return
    }
    if (section === 'jobs') {
      await loadJobs()
    }
  }

  const selectedInboxAsset =
    state.inbox.assets.find((asset) => asset.id === selectedInboxAssetId) ??
    null

  const selectedReviewAsset =
    state.review.assets.find((asset) => asset.id === selectedReviewAssetId) ?? null
  const reviewPresets = state.storage?.presets ?? []
  const selectedReviewPreset =
    reviewPresets.find((preset) => preset.id === selectedReviewPresetId) ?? reviewPresets[0] ?? null
  const inputRoots = (state.storage?.storageRoots ?? []).filter((root) => root.role === 'InboxSource')
  const activeFolderSelectionCount = includeRootSelection ? 1 : folderSelection.size
  const scanStatus = state.dashboard?.scanSummary.status ?? 'Idle'
  const isScanRunning = scanStatus === 'Running'
  const mediaRunningCount = state.dashboard?.mediaSummary.running ?? 0
  const mediaQueuedCount = state.dashboard?.mediaSummary.queued ?? 0
  const mediaSucceededCount = state.dashboard?.mediaSummary.succeeded ?? 0
  const isMediaRunning = mediaRunningCount > 0
  const hasActiveWork = isScanRunning || isMediaRunning
  const mediaEtaSeconds =
    isMediaRunning &&
    mediaProgressSample &&
    mediaSucceededCount > mediaProgressSample.succeeded &&
    Date.now() > mediaProgressSample.timestampMs
      ? ((mediaQueuedCount + mediaRunningCount) /
          ((mediaSucceededCount - mediaProgressSample.succeeded) /
            ((Date.now() - mediaProgressSample.timestampMs) / 1000)))
      : null
  const organizationJobSummary = countJobStatuses(state.jobs?.organizationJobs)
  const mediaJobSummary = countJobStatuses(state.jobs?.mediaJobs)
  const recentJobFailures = [
    ...(state.jobs?.organizationJobs ?? []).map((job) => ({ ...job, queue: 'Organization' })),
    ...(state.jobs?.mediaJobs ?? []).map((job) => ({ ...job, queue: 'Media' })),
  ]
    .filter((job) => job.errorMessage)
    .sort((left, right) => (right.completedAtEpochMs ?? right.requestedAtEpochMs) - (left.completedAtEpochMs ?? left.requestedAtEpochMs))
    .slice(0, 5)

  useEffect(() => {
    void refreshCore()
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    window.localStorage.setItem('ghiaccio-theme', theme)
  }, [theme])

  useEffect(() => {
    return () => inboxAbortControllerRef.current?.abort()
  }, [])

  useEffect(() => {
    if (!(isStartingScan || isStartingMedia || hasActiveWork)) {
      return
    }
    const interval = window.setInterval(() => {
      void refreshCore()
    }, 4000)
    return () => window.clearInterval(interval)
  }, [hasActiveWork, isStartingMedia, isStartingScan])

  useEffect(() => {
    if (!isMediaRunning) {
      setMediaProgressSample(null)
      return
    }
    setMediaProgressSample((current) => {
      if (!current) {
        return { timestampMs: Date.now(), succeeded: mediaSucceededCount }
      }
      if (mediaSucceededCount > current.succeeded) {
        return { timestampMs: Date.now(), succeeded: mediaSucceededCount }
      }
      return current
    })
  }, [isMediaRunning, mediaSucceededCount])

  useEffect(() => {
    if (section === 'storage' && !loadedSections.storage) {
      void loadStorage()
      return
    }
    if (section === 'inbox' && !loadedSections.inbox) {
      void loadInbox(0, state.inbox.limit)
      return
    }
    if (section === 'review') {
      if (!loadedSections.storage) {
        void loadStorage()
      }
      if (!loadedSections.review) {
        void loadReview()
      }
      return
    }
    if (section === 'jobs' && !loadedSections.jobs) {
      void loadJobs()
    }
  }, [deferredInboxSearch, deferredReviewSearch, inboxViewOptions, reviewViewOptions, loadedSections, section, state.inbox.limit, state.review.limit])

  useEffect(() => {
    if (section !== 'inbox' || !loadedSections.inbox) {
      return
    }
    const timeout = window.setTimeout(() => {
      setSelectedInboxAssetId(null)
      setSelectedAssetDetail(null)
      void loadInbox(0, state.inbox.limit)
    }, 250)
    return () => window.clearTimeout(timeout)
  }, [
    deferredInboxSearch,
    inboxViewOptions.sort,
    inboxViewOptions.reviewStatus,
    inboxViewOptions.metadataStatus,
    inboxViewOptions.thumbnailStatus,
    inboxViewOptions.mediaHealthStatus,
    loadedSections.inbox,
    section,
    state.inbox.limit,
  ])

  useEffect(() => {
    if (section !== 'review' || !loadedSections.review) {
      return
    }
    const timeout = window.setTimeout(() => {
      setSelectedReviewAssetId(null)
      setSelectedReviewAssetDetail(null)
      void loadReview(0, state.review.limit)
    }, 250)
    return () => window.clearTimeout(timeout)
  }, [
    deferredReviewSearch,
    reviewViewOptions.sort,
    reviewViewOptions.reviewStatus,
    reviewViewOptions.metadataStatus,
    reviewViewOptions.thumbnailStatus,
    reviewViewOptions.mediaHealthStatus,
    loadedSections.review,
    section,
    state.review.limit,
  ])

  useEffect(() => {
    if (selectedInboxAssetId && !state.inbox.assets.some((asset) => asset.id === selectedInboxAssetId)) {
      setSelectedInboxAssetId(null)
    }
  }, [selectedInboxAssetId, state.inbox.assets])

  useEffect(() => {
    if (selectedInboxAssetId || state.inbox.assets.length === 0) {
      return
    }
    setSelectedInboxAssetId(state.inbox.assets[0].id)
  }, [selectedInboxAssetId, state.inbox.assets])

  useEffect(() => {
    if (selectedInboxAssetId) {
      setIsInboxDetailOpen(true)
    }
  }, [selectedInboxAssetId])

  useEffect(() => {
    if (!isResizingInboxDetail) {
      return
    }

    function handleMouseMove(event: MouseEvent) {
      const container = inboxSplitViewRef.current
      if (!container) {
        return
      }
      const rect = container.getBoundingClientRect()
      const nextWidth = Math.round(rect.right - event.clientX - 9)
      const maxWidth = Math.max(420, Math.min(920, rect.width - 320))
      setInboxDetailWidth(Math.min(maxWidth, Math.max(360, nextWidth)))
    }

    function handleMouseUp() {
      setIsResizingInboxDetail(false)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
  }, [isResizingInboxDetail])

  useEffect(() => {
    if (
      selectedReviewAssetId &&
      !state.review.assets.some((asset) => asset.id === selectedReviewAssetId)
    ) {
      setSelectedReviewAssetId(null)
    }
  }, [selectedReviewAssetId, state.review.assets])

  useEffect(() => {
    if (selectedReviewAssetId || state.review.assets.length === 0) {
      return
    }
    setSelectedReviewAssetId(state.review.assets[0].id)
  }, [selectedReviewAssetId, state.review.assets])

  useEffect(() => {
    if (selectedReviewAssetId) {
      setIsReviewDetailOpen(true)
    }
  }, [selectedReviewAssetId])

  useEffect(() => {
    if (!isResizingReviewDetail) {
      return
    }

    function handleMouseMove(event: MouseEvent) {
      const container = reviewSplitViewRef.current
      if (!container) {
        return
      }
      const rect = container.getBoundingClientRect()
      const nextWidth = Math.round(rect.right - event.clientX - 9)
      const maxWidth = Math.max(420, Math.min(920, rect.width - 320))
      setReviewDetailWidth(Math.min(maxWidth, Math.max(360, nextWidth)))
    }

    function handleMouseUp() {
      setIsResizingReviewDetail(false)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
  }, [isResizingReviewDetail])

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

  useEffect(() => {
    if (!reviewPresets.length) {
      setSelectedReviewPresetId(null)
      return
    }
    setSelectedReviewPresetId((current) =>
      current && reviewPresets.some((preset) => preset.id === current) ? current : reviewPresets[0].id,
    )
  }, [reviewPresets])

  useEffect(() => {
    if (!editingPresetId && !presetForm.targetStorageRootId && state.storage?.storageRoots[0]) {
      setPresetForm((current) => ({
        ...current,
        targetStorageRootId: state.storage?.storageRoots[0]?.id ?? '',
      }))
    }
  }, [editingPresetId, presetForm.targetStorageRootId, state.storage?.storageRoots])

  useEffect(() => {
    if (!state.storage?.runtimeSettings) {
      return
    }
    setRuntimeSettingsForm({
      scanConcurrency: state.storage.runtimeSettings.scanConcurrency,
      mediaConcurrency: state.storage.runtimeSettings.mediaConcurrency,
    })
  }, [state.storage?.runtimeSettings])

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

  async function reloadInboxSelection(assetId: string | null) {
    if (!assetId) {
      setSelectedAssetDetail(null)
      return
    }
    try {
      setSelectedAssetDetail(await api.assetDetail(assetId))
    } catch {
      setSelectedAssetDetail(null)
    }
  }

  async function startScan() {
    setIsStartingScan(true)
    try {
      const result = await api.startScan()
      setMessage(result.message)
      await refreshCurrentSection()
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
      await refreshCurrentSection()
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
      await Promise.all([refreshCore(), loadReview(), loadJobs()])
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
      await Promise.all([refreshCore(), loadReview()])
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
      await refreshCore()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function makeInboxPrimaryThumbnail(thumbnailId: string) {
    if (!selectedInboxAsset) return
    setIsInboxSubmitting(true)
    try {
      const result = await api.selectPrimaryThumbnail(selectedInboxAsset.id, thumbnailId)
      setMessage(result.message)
      await Promise.all([reloadInboxSelection(selectedInboxAsset.id), loadInbox()])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsInboxSubmitting(false)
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
      await refreshCore()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function toggleInboxThumbnailPin(thumbnailId: string) {
    if (!selectedInboxAsset) return
    setIsInboxSubmitting(true)
    try {
      const result = await api.toggleThumbnailPin(selectedInboxAsset.id, thumbnailId)
      setMessage(result.message)
      await reloadInboxSelection(selectedInboxAsset.id)
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsInboxSubmitting(false)
    }
  }

  async function regenerateInboxThumbnails() {
    if (!selectedInboxAsset) return
    setIsInboxSubmitting(true)
    try {
      const result = await api.regenerateNonPrimaryThumbnails(selectedInboxAsset.id)
      setMessage(result.message)
      await Promise.all([reloadInboxSelection(selectedInboxAsset.id), loadInbox()])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsInboxSubmitting(false)
    }
  }

  function loadPreviousInboxPage() {
    void loadInbox(Math.max(0, state.inbox.offset - state.inbox.limit), state.inbox.limit)
  }

  function loadNextInboxPage() {
    void loadInbox(state.inbox.offset + state.inbox.limit, state.inbox.limit)
  }

  function loadPreviousReviewPage() {
    void loadReview(Math.max(0, state.review.offset - state.review.limit), state.review.limit)
  }

  function loadNextReviewPage() {
    void loadReview(state.review.offset + state.review.limit, state.review.limit)
  }

  function updateInboxViewOptions(key: keyof AssetListViewOptions, nextValue: string) {
    setInboxViewOptions((current) => ({ ...current, [key]: nextValue }))
  }

  function updateReviewViewOptions(key: keyof AssetListViewOptions, nextValue: string) {
    setReviewViewOptions((current) => ({ ...current, [key]: nextValue }))
  }

  function beginCreateStorageRoot() {
    setEditingStorageRootId(null)
    setStorageRootForm({
      name: '',
      path: '',
      storageType: 'Local',
      role: 'InboxSource',
      availability: 'Unknown',
      writable: true,
    })
  }

  function beginEditStorageRoot(storageRootId: string) {
    const root = state.storage?.storageRoots.find((item) => item.id === storageRootId)
    if (!root) return
    setEditingStorageRootId(storageRootId)
    setStorageRootForm({
      name: root.name,
      path: root.path,
      storageType: root.storageType,
      role: root.role,
      availability: root.availability,
      writable: root.writable,
    })
  }

  async function submitStorageRoot() {
    setIsSavingStorage(true)
    setError(null)
    try {
      const result = await api.saveStorageRoot({
        id: editingStorageRootId ?? undefined,
        ...storageRootForm,
      })
      setMessage(result.message)
      await Promise.all([refreshCore(), loadStorage()])
      beginCreateStorageRoot()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsSavingStorage(false)
    }
  }

  async function removeStorageRoot(storageRootId: string) {
    setIsSavingStorage(true)
    setError(null)
    try {
      const result = await api.deleteStorageRoot(storageRootId)
      setMessage(result.message)
      await Promise.all([refreshCore(), loadStorage()])
      if (editingStorageRootId === storageRootId) {
        beginCreateStorageRoot()
      }
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsSavingStorage(false)
    }
  }

  async function openFolderSelection(storageRootId: string) {
    const root = state.storage?.storageRoots.find((item) => item.id === storageRootId)
    if (!root) return
    const watchFolders = (state.storage?.watchFolders ?? []).filter((folder) => folder.storageRootId === storageRootId)
    const includeRoot = watchFolders.some((folder) => normalizePath(folder.path) === normalizePath(root.path))
    const selectedRelativePaths = watchFolders
      .map((folder) => relativePathFromRoot(root.path, folder.path))
      .filter((value): value is string => value != null && value.length > 0)
    setFolderSelectionRootId(storageRootId)
    setIncludeRootSelection(includeRoot)
    setFolderSelection(new Set(selectedRelativePaths))
    setExpandedFolderNodes(new Set())
    setLoadingFolderNodes(new Set())
    setError(null)
    try {
      const nodes = await api.storageRootFolderTree(storageRootId, { maxDepth: 2 })
      setFolderTree(nodes)
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
      setFolderTree([])
    }
  }

  function toggleFolderSelection(relativePath: string, checked: boolean) {
    const normalizedRelativePath = normalizeRelativePath(relativePath)
    setFolderSelection((current) => {
      const next = new Set(current)
      if (checked) {
        next.add(normalizedRelativePath)
      } else {
        next.delete(normalizedRelativePath)
      }
      return next
    })
  }

  async function toggleFolderNodeExpansion(node: FolderTreeNode) {
    if (!node.hasChildren) {
      return
    }
    if (expandedFolderNodes.has(node.relativePath)) {
      setExpandedFolderNodes((current) => {
        const next = new Set(current)
        next.delete(node.relativePath)
        return next
      })
      return
    }

    if (folderSelectionRootId && node.children.length === 0) {
      setLoadingFolderNodes((current) => new Set(current).add(node.relativePath))
      try {
        const children = await api.storageRootFolderTree(folderSelectionRootId, {
          relativePath: node.relativePath,
          maxDepth: 2,
        })
        setFolderTree((current) => replaceFolderTreeBranch(current, node.relativePath, children))
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : String(nextError))
      } finally {
        setLoadingFolderNodes((current) => {
          const next = new Set(current)
          next.delete(node.relativePath)
          return next
        })
      }
    }

    setExpandedFolderNodes((current) => new Set(current).add(node.relativePath))
  }

  async function saveFolderSelection() {
    if (!folderSelectionRootId) return
    setIsSavingStorage(true)
    setError(null)
    try {
      const result = await api.saveFolderSelection(folderSelectionRootId, {
        includeRoot: includeRootSelection,
        selectedRelativePaths: Array.from(folderSelection),
      })
      setMessage(result.message)
      await loadStorage()
      setFolderSelectionRootId(null)
      setFolderTree([])
      setFolderSelection(new Set())
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsSavingStorage(false)
    }
  }

  function beginCreatePreset() {
    setEditingPresetId(null)
    setPresetForm({
      name: '',
      action: 'Move',
      targetStorageRootId: state.storage?.storageRoots[0]?.id ?? '',
      favoriteTargetStorageRootId: '',
      favoriteCopyEnabled: false,
      pathTemplate: '',
      tags: '',
    })
  }

  function beginEditPreset(presetId: string) {
    const preset = state.storage?.presets.find((item) => item.id === presetId)
    if (!preset) return
    setEditingPresetId(presetId)
    setPresetForm({
      name: preset.name,
      action: preset.action,
      targetStorageRootId: preset.targetStorageRootId,
      favoriteTargetStorageRootId: preset.favoriteTargetStorageRootId ?? '',
      favoriteCopyEnabled: preset.favoriteCopyEnabled,
      pathTemplate: preset.pathTemplate,
      tags: preset.tags.join(', '),
    })
  }

  async function submitPreset() {
    setIsSavingStorage(true)
    setError(null)
    try {
      const result = await api.savePreset({
        id: editingPresetId ?? undefined,
        ...presetForm,
        favoriteTargetStorageRootId: presetForm.favoriteTargetStorageRootId || null,
        tags: presetForm.tags
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
      })
      setMessage(result.message)
      await loadStorage()
      beginCreatePreset()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsSavingStorage(false)
    }
  }

  async function removePreset(presetId: string) {
    setIsSavingStorage(true)
    setError(null)
    try {
      const result = await api.deletePreset(presetId)
      setMessage(result.message)
      await loadStorage()
      if (editingPresetId === presetId) {
        beginCreatePreset()
      }
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsSavingStorage(false)
    }
  }

  async function saveRuntimeSettings() {
    setIsSavingStorage(true)
    setError(null)
    try {
      const result = await api.saveRuntimeSettings(runtimeSettingsForm)
      setMessage(result.message)
      await loadStorage()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsSavingStorage(false)
    }
  }

  function activeViewChips(value: AssetListViewOptions) {
    return [
      value.search ? `Search: ${value.search}` : null,
      value.sort !== 'importedAtDesc' ? `Sort: ${value.sort}` : null,
      value.reviewStatus ? `Review: ${value.reviewStatus}` : null,
      value.metadataStatus ? `Metadata: ${value.metadataStatus}` : null,
      value.thumbnailStatus ? `Thumbnails: ${value.thumbnailStatus}` : null,
      value.mediaHealthStatus ? `Health: ${value.mediaHealthStatus}` : null,
    ].filter((chip): chip is string => chip != null)
  }

  function resetInboxViewOptions() {
    setInboxViewOptions({
      search: '',
      sort: 'importedAtDesc',
      reviewStatus: '',
      metadataStatus: '',
      thumbnailStatus: '',
      mediaHealthStatus: '',
    })
  }

  function resetReviewViewOptions() {
    setReviewViewOptions({
      search: '',
      sort: 'importedAtDesc',
      reviewStatus: '',
      metadataStatus: '',
      thumbnailStatus: '',
      mediaHealthStatus: '',
    })
  }

  function openAssetFromJobs(queue: 'Organization' | 'Media', assetId: string | null) {
    if (!assetId) {
      return
    }
    const targetSection = queue === 'Media' ? 'inbox' : 'review'
    setSection(targetSection)
    if (targetSection === 'inbox') {
      setInboxViewOptions((current) => ({ ...current, search: assetId }))
      setIsInboxViewOptionsOpen(true)
    } else {
      setReviewViewOptions((current) => ({ ...current, search: assetId }))
      setIsReviewViewOptionsOpen(true)
    }
  }

  return (
    <main className={`web-shell ${isSidebarCollapsed ? 'web-shell--sidebar-collapsed' : ''}`}>
      <aside className={`sidebar ${isSidebarCollapsed ? 'sidebar--collapsed' : ''}`}>
        <div className="sidebar-toggle-row">
          <button
            type="button"
            className="secondary-button sidebar-toggle"
            onClick={() => setIsSidebarCollapsed((current) => !current)}
            aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <span className="button-icon">
              <SidebarIcon name={isSidebarCollapsed ? 'expand' : 'collapse'} />
            </span>
          </button>
        </div>
        <div className="sidebar-brand">
          <div>
            <span className="sidebar-kicker">GHIACCIO VAULT</span>
            {!isSidebarCollapsed ? <h1>Local Web Console</h1> : null}
          </div>
        </div>
        {!isSidebarCollapsed ? (
          <div className="sidebar-card">
            <strong>API</strong>
            <span>{api.baseUrl}</span>
          </div>
        ) : null}
        {!isSidebarCollapsed ? (
          <div className="sidebar-card">
            <strong>Status</strong>
            <span>{isRefreshing ? 'refreshing' : state.health?.status ?? 'connecting'}</span>
            {hasActiveWork ? (
              <span className="sidebar-status-note">
                {isScanRunning ? 'scan in progress' : `media jobs running: ${mediaRunningCount}`}
              </span>
            ) : null}
          </div>
        ) : null}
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
              title={label}
            >
              {isSidebarCollapsed ? (
                <span className="button-icon">
                  <SidebarIcon name={value as Parameters<typeof SidebarIcon>[0]['name']} />
                </span>
              ) : (
                <span className="button-with-icon">
                  <span className="button-icon">
                    <SidebarIcon name={value as Parameters<typeof SidebarIcon>[0]['name']} />
                  </span>
                  <span>{label}</span>
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-actions">
          <button
            type="button"
            onClick={() => void refreshCurrentSection()}
            disabled={isRefreshing}
            title="Refresh"
          >
            {isSidebarCollapsed ? (
              <span className="button-icon">
                <SidebarIcon name="refresh" />
              </span>
            ) : (
              <span className="button-with-icon">
                <span className="button-icon">
                  <SidebarIcon name="refresh" />
                </span>
                <span>{isRefreshing ? 'Refreshing...' : 'Refresh'}</span>
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => void startScan()}
            disabled={isStartingScan || isScanRunning}
            title="Start scan"
          >
            {isSidebarCollapsed
              ? (
                <span className="button-icon">
                  <SidebarIcon name="scan" />
                </span>
              )
              : (
                <span className="button-with-icon">
                  <span className="button-icon">
                    <SidebarIcon name="scan" />
                  </span>
                  <span>
                    {isStartingScan
                      ? 'Starting scan...'
                      : isScanRunning
                        ? 'Scan running...'
                        : 'Start scan'}
                  </span>
                </span>
              )}
          </button>
          <button
            type="button"
            onClick={() => void startMediaQueue()}
            disabled={isStartingMedia || isMediaRunning}
            title="Process media queue"
          >
            {isStartingMedia
              ? isSidebarCollapsed
                ? (
                  <span className="button-icon">
                    <SidebarIcon name="media" />
                  </span>
                )
                : (
                  <span className="button-with-icon">
                    <span className="button-icon">
                      <SidebarIcon name="media" />
                    </span>
                    <span>Starting media...</span>
                  </span>
                )
              : isMediaRunning
                ? isSidebarCollapsed
                  ? (
                    <span className="button-icon">
                      <SidebarIcon name="media" />
                    </span>
                  )
                  : (
                    <span className="button-with-icon">
                      <span className="button-icon">
                        <SidebarIcon name="media" />
                      </span>
                      <span>{`Media running (${mediaRunningCount})`}</span>
                    </span>
                  )
                : isSidebarCollapsed
                  ? (
                    <span className="button-icon">
                      <SidebarIcon name="media" />
                    </span>
                  )
                  : (
                    <span className="button-with-icon">
                      <span className="button-icon">
                        <SidebarIcon name="media" />
                      </span>
                      <span>Process media queue</span>
                    </span>
                  )}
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
            <button
              type="button"
              className="theme-toggle"
              onClick={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              <span className="button-icon">
                {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
              </span>
              <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            <span>API {state.version?.apiVersion ?? '-'}</span>
            <span>App {state.version?.appVersion ?? '-'}</span>
            <span>Schema {state.version?.dbSchemaVersion ?? '-'}</span>
          </div>
        </header>

        {message ? <div className="banner banner--info">{message}</div> : null}
        {error ? <div className="banner banner--error">{error}</div> : null}
        {hasActiveWork ? (
          <div className="banner banner--active">
            <span className="loading-dot" aria-hidden="true" />
            <div className="banner__content">
              <strong>{isScanRunning ? 'Scan is running' : 'Media processing is running'}</strong>
              <span>
                {isScanRunning
                  ? `${formatCount(state.dashboard?.scanSummary.filesScanned ?? 0)} files scanned, ${formatCount(
                      state.dashboard?.scanSummary.discoveredAssets ?? 0,
                    )} discovered, ${formatCount(state.dashboard?.scanSummary.enqueuedMediaJobs ?? 0)} media jobs queued`
                  : `${formatCount(mediaRunningCount)} running, ${formatCount(
                      mediaQueuedCount,
                    )} queued, ${formatCount(mediaSucceededCount)} succeeded${
                      mediaEtaSeconds != null ? `, ${formatEta(mediaEtaSeconds)}` : ''
                    }`}
              </span>
            </div>
          </div>
        ) : null}
        {isRefreshing ? (
          <div className="floating-status" role="status" aria-live="polite">
            <span className="loading-dot" aria-hidden="true" />
            <span>Updating current view...</span>
          </div>
        ) : null}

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
                    <div>
                      <dt>Started</dt>
                      <dd>{formatDateTime(state.dashboard?.scanSummary.startedAt ?? null)}</dd>
                    </div>
                    <div>
                      <dt>Completed</dt>
                      <dd>{formatDateTime(state.dashboard?.scanSummary.completedAt ?? null)}</dd>
                    </div>
                  </dl>
                </article>

              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">MEDIA</span>
                    <h3>Media queue</h3>
                  </div>
                  <span className={`pill pill--${isMediaRunning ? 'running' : 'completed'}`}>
                    {isMediaRunning ? 'Running' : 'Idle'}
                  </span>
                </div>
                <dl className="stat-list">
                  <div>
                    <dt>Queued</dt>
                    <dd>{formatCount(mediaQueuedCount)}</dd>
                  </div>
                  <div>
                    <dt>Running</dt>
                    <dd>{formatCount(mediaRunningCount)}</dd>
                  </div>
                  <div>
                    <dt>Succeeded</dt>
                    <dd>{formatCount(mediaSucceededCount)}</dd>
                  </div>
                  <div>
                    <dt>Failed</dt>
                    <dd>{formatCount(state.dashboard?.mediaSummary.failed ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>ETA</dt>
                    <dd>{isMediaRunning ? formatEta(mediaEtaSeconds) : '-'}</dd>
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
                <div className="panel-heading-actions">
                  <ViewOptionsPanel
                    title="View options"
                    open={isInboxViewOptionsOpen}
                    onToggle={() => setIsInboxViewOptionsOpen((current) => !current)}
                    value={inboxViewOptions}
                    onChange={updateInboxViewOptions}
                  />
                  <button
                    type="button"
                    className="secondary-button icon-only-button"
                    onClick={() => setIsInboxDetailOpen((current) => !current)}
                    disabled={!selectedInboxAsset}
                    aria-label={isInboxDetailOpen ? 'Hide detail' : 'Open detail'}
                    title={isInboxDetailOpen ? 'Hide detail' : 'Open detail'}
                  >
                    <span className="button-icon">
                      {isInboxDetailOpen ? <PanelRightClose aria-hidden="true" /> : <PanelRightOpen aria-hidden="true" />}
                    </span>
                  </button>
                  <PaginationControls
                    total={state.inbox.total}
                    limit={state.inbox.limit}
                    offset={state.inbox.offset}
                    loading={sectionLoading.inbox}
                    onPrevious={loadPreviousInboxPage}
                    onNext={loadNextInboxPage}
                  />
                </div>
              </div>
              {activeViewChips(inboxViewOptions).length ? (
                <div className="active-chip-row">
                  {activeViewChips(inboxViewOptions).map((chip) => (
                    <span key={chip} className="pill">
                      {chip}
                    </span>
                  ))}
                  <button type="button" className="secondary-button" onClick={resetInboxViewOptions}>
                    Reset
                  </button>
                </div>
              ) : null}
              {sectionLoading.inbox ? <p className="section-loading">Loading inbox assets...</p> : null}
              <div
                ref={inboxSplitViewRef}
                className={`split-view split-view--drawer ${isInboxDetailOpen ? '' : 'split-view--drawer-closed'}`}
                style={
                  isInboxDetailOpen
                    ? ({ '--detail-pane-width': `${inboxDetailWidth}px` } as CSSProperties)
                    : undefined
                }
              >
                <div className="asset-list">
                  {state.inbox.assets.map((asset) => (
                    <AssetRow
                      key={asset.id}
                      asset={asset}
                      selected={selectedInboxAsset?.id === asset.id}
                      onSelect={() => {
                        setSelectedInboxAssetId(asset.id)
                        setIsInboxDetailOpen(true)
                      }}
                    />
                  ))}
                </div>
                {isInboxDetailOpen ? (
                  <div
                    className={`split-view__resizer ${isResizingInboxDetail ? 'active' : ''}`}
                    onMouseDown={() => setIsResizingInboxDetail(true)}
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize detail pane"
                  />
                ) : null}
                {isInboxDetailOpen ? (
                <div className="asset-detail-panel asset-detail-panel--drawer">
                  {selectedInboxAsset && selectedAssetDetail ? (
                    <>
                      <div className="asset-detail-header">
                        {selectedAssetDetail.mediaAvailable ? (
                          <AssetVideoPreview
                            asset={{
                              title: selectedAssetDetail.title,
                              path: selectedAssetDetail.path,
                              videoUrl: selectedAssetDetail.videoUrl,
                              primaryThumbnailUrl: selectedAssetDetail.primaryThumbnailUrl,
                            }}
                          />
                        ) : (
                          <div className="video-fallback">
                            <AssetThumbnail
                              asset={{
                                ...selectedInboxAsset,
                                primaryThumbnailUrl: selectedAssetDetail.primaryThumbnailUrl,
                              }}
                            />
                            <p className="muted">{selectedAssetDetail.mediaError ?? 'File unavailable'}</p>
                          </div>
                        )}
                        <div>
                          <div className="asset-detail-heading-row">
                            <h3>{selectedAssetDetail.title}</h3>
                            <button
                              type="button"
                              className="secondary-button icon-only-button"
                              onClick={() => setIsInboxDetailOpen(false)}
                              aria-label="Collapse detail drawer"
                              title="Collapse detail drawer"
                            >
                              <span className="button-icon">
                                <PanelRightClose aria-hidden="true" />
                              </span>
                            </button>
                          </div>
                          <p className="asset-path">{selectedAssetDetail.path}</p>
                          <p className="muted">
                            {selectedAssetDetail.sourceName ?? '-'} / {formatBytes(selectedAssetDetail.fileSizeBytes)}
                          </p>
                        </div>
                      </div>
                      <dl className="stat-list">
                        <div>
                          <dt>Imported</dt>
                          <dd>{selectedAssetDetail.importedAt}</dd>
                        </div>
                        <div>
                          <dt>Duration</dt>
                          <dd>{selectedAssetDetail.duration}</dd>
                        </div>
                        <div>
                          <dt>Resolution</dt>
                          <dd>{selectedAssetDetail.resolution}</dd>
                        </div>
                        <div>
                          <dt>Review</dt>
                          <dd>{selectedAssetDetail.reviewStatus}</dd>
                        </div>
                        <div>
                          <dt>Detail pane</dt>
                          <dd>{inboxDetailWidth}px</dd>
                        </div>
                      </dl>
                      <div className="review-action-bar review-action-bar--compact">
                        <div className="review-preset-group">
                          <span className="panel-kicker">THUMBNAILS</span>
                          <p className="muted">Pin, promote, or regenerate thumbnails without leaving Inbox.</p>
                        </div>
                        <div className="review-command-group">
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => void regenerateInboxThumbnails()}
                            disabled={isInboxSubmitting}
                          >
                            {isInboxSubmitting ? 'Updating...' : 'Regenerate non-primary'}
                          </button>
                        </div>
                      </div>
                      <div className="thumbnail-strip">
                        {selectedAssetDetail?.sceneThumbnails.map((thumbnail) => (
                          <figure
                            key={thumbnail.id}
                            className={`scene-thumb ${thumbnail.isPrimary ? 'scene-thumb--primary' : ''}`}
                          >
                            <button
                              type="button"
                              className="scene-thumb__button"
                              onClick={() => void makeInboxPrimaryThumbnail(thumbnail.id)}
                              disabled={isInboxSubmitting}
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
                                {thumbnail.isPrimary ? 'Primary' : 'Scene'}
                                {thumbnail.pinned ? ' / pinned' : ''}
                              </span>
                              <div className="scene-thumb__actions">
                                <button
                                  type="button"
                                  className="ghost-button"
                                  onClick={() => void makeInboxPrimaryThumbnail(thumbnail.id)}
                                  disabled={isInboxSubmitting || thumbnail.isPrimary}
                                >
                                  {thumbnail.isPrimary ? 'Primary' : 'Make primary'}
                                </button>
                                {!thumbnail.isPrimary ? (
                                  <button
                                    type="button"
                                    className={`ghost-button ${thumbnail.pinned ? 'active' : ''}`}
                                    onClick={() => void toggleInboxThumbnailPin(thumbnail.id)}
                                    disabled={isInboxSubmitting}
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
                    <p className="muted">No asset selected.</p>
                  )}
                </div>
                ) : null}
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
              <div className="panel-heading-actions">
                <ViewOptionsPanel
                  title="View options"
                  open={isReviewViewOptionsOpen}
                  onToggle={() => setIsReviewViewOptionsOpen((current) => !current)}
                  value={reviewViewOptions}
                  onChange={updateReviewViewOptions}
                />
                <button
                  type="button"
                  className="secondary-button icon-only-button"
                  onClick={() => setIsReviewDetailOpen((current) => !current)}
                  disabled={!selectedReviewAsset}
                  aria-label={isReviewDetailOpen ? 'Hide detail' : 'Open detail'}
                  title={isReviewDetailOpen ? 'Hide detail' : 'Open detail'}
                >
                  <span className="button-icon">
                    {isReviewDetailOpen ? <PanelRightClose aria-hidden="true" /> : <PanelRightOpen aria-hidden="true" />}
                  </span>
                </button>
                <span className="pill">{formatCount(state.review.total)} items</span>
                <PaginationControls
                  total={state.review.total}
                  limit={state.review.limit}
                  offset={state.review.offset}
                  loading={sectionLoading.review}
                  onPrevious={loadPreviousReviewPage}
                  onNext={loadNextReviewPage}
                />
              </div>
            </div>
            {activeViewChips(reviewViewOptions).length ? (
              <div className="active-chip-row">
                {activeViewChips(reviewViewOptions).map((chip) => (
                  <span key={chip} className="pill">
                    {chip}
                  </span>
                ))}
                <button type="button" className="secondary-button" onClick={resetReviewViewOptions}>
                  Reset
                </button>
              </div>
            ) : null}
            {sectionLoading.review ? <p className="section-loading">Loading review queue...</p> : null}
            <div
              ref={reviewSplitViewRef}
              className={`split-view split-view--drawer ${isReviewDetailOpen ? '' : 'split-view--drawer-closed'}`}
              style={
                isReviewDetailOpen
                  ? ({ '--detail-pane-width': `${reviewDetailWidth}px` } as CSSProperties)
                  : undefined
              }
            >
              <div className="asset-list">
                {state.review.assets.map((asset) => (
                  <AssetRow
                    key={asset.id}
                    asset={asset}
                    selected={selectedReviewAsset?.id === asset.id}
                    onSelect={() => {
                      setSelectedReviewAssetId(asset.id)
                      setIsReviewDetailOpen(true)
                    }}
                  />
                ))}
              </div>
              {isReviewDetailOpen ? (
                <div
                  className={`split-view__resizer ${isResizingReviewDetail ? 'active' : ''}`}
                  onMouseDown={() => setIsResizingReviewDetail(true)}
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize detail pane"
                />
              ) : null}
              {isReviewDetailOpen ? (
                <div className="asset-detail-panel asset-detail-panel--drawer">
                  {selectedReviewAsset && selectedReviewAssetDetail ? (
                    <>
                      <div className="asset-detail-header">
                        {selectedReviewAssetDetail.mediaAvailable ? (
                          <AssetVideoPreview
                            asset={{
                              title: selectedReviewAssetDetail.title,
                              path: selectedReviewAssetDetail.path,
                              videoUrl: selectedReviewAssetDetail.videoUrl,
                              primaryThumbnailUrl: selectedReviewAssetDetail.primaryThumbnailUrl,
                            }}
                          />
                        ) : (
                          <div className="video-fallback">
                            <AssetThumbnail
                              asset={{
                                ...selectedReviewAsset,
                                primaryThumbnailUrl: selectedReviewAssetDetail.primaryThumbnailUrl,
                              }}
                            />
                            <p className="muted">{selectedReviewAssetDetail.mediaError ?? 'File unavailable'}</p>
                          </div>
                        )}
                        <div>
                          <div className="asset-detail-heading-row">
                            <h3>{selectedReviewAssetDetail.title}</h3>
                            <button
                              type="button"
                              className="secondary-button icon-only-button"
                              onClick={() => setIsReviewDetailOpen(false)}
                              aria-label="Collapse detail drawer"
                              title="Collapse detail drawer"
                            >
                              <span className="button-icon">
                                <PanelRightClose aria-hidden="true" />
                              </span>
                            </button>
                          </div>
                          <p className="asset-path">{selectedReviewAssetDetail.path}</p>
                          <p className="muted">{selectedReviewAssetDetail.sourceName ?? '-'}</p>
                        </div>
                      </div>
                      <dl className="stat-list">
                        <div>
                          <dt>Review status</dt>
                          <dd>{selectedReviewAssetDetail.reviewStatus}</dd>
                        </div>
                        <div>
                          <dt>Metadata</dt>
                          <dd>{selectedReviewAssetDetail.metadataStatus}</dd>
                        </div>
                        <div>
                          <dt>Thumbnails</dt>
                          <dd>{selectedReviewAssetDetail.thumbnailStatus}</dd>
                        </div>
                        <div>
                          <dt>Health</dt>
                          <dd>{selectedReviewAssetDetail.mediaHealthStatus}</dd>
                        </div>
                        <div>
                          <dt>Detail pane</dt>
                          <dd>{reviewDetailWidth}px</dd>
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
              ) : null}
            </div>
          </section>
        ) : null}

        {section === 'storage' ? (
          <>
            {sectionLoading.storage ? (
              <p className="section-loading">Loading storage configuration...</p>
            ) : null}
            <section className="banner banner--subtle">
              <div className="banner__content">
                <strong>Manage roots first, then presets and folder scope</strong>
                <span>Storage roots define destinations and sources. Folder selection controls what each input root scans.</span>
              </div>
            </section>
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
                  <span className="panel-kicker">INPUT ROOTS</span>
                  <h3>Choose scan folders per root</h3>
                </div>
                <button type="button" className="secondary-button" onClick={beginCreateStorageRoot}>
                  New root
                </button>
              </div>
              <p className="muted section-note">
                Open one root, choose the folders you actually want to scan, then save. Selection changes stay local until you press save.
              </p>
              <div className="storage-root-grid">
                {inputRoots.map((root) => {
                  const rootWatchFolders = (state.storage?.watchFolders ?? []).filter((folder) => folder.storageRootId === root.id)
                  const isRootOpen = folderSelectionRootId === root.id
                  const useEntireRoot = rootWatchFolders.some((folder) => normalizePath(folder.path) === normalizePath(root.path))
                  const selectedFolderPreview = rootWatchFolders
                    .map((folder) => relativePathFromRoot(root.path, folder.path))
                    .filter((value): value is string => value != null && value.length > 0)
                    .slice(0, 3)
                  const deleteBlockedReasons = [
                    root.dependentWatchFolderCount > 0 ? `${root.dependentWatchFolderCount} watch folder` : null,
                    root.dependentPresetCount > 0 ? `${root.dependentPresetCount} preset` : null,
                    root.dependentAssetInstanceCount > 0 ? `${root.dependentAssetInstanceCount} asset instance` : null,
                  ].filter((value): value is string => value != null)
                  const canDeleteRoot = deleteBlockedReasons.length === 0
                  return (
                    <article key={root.id} className={`storage-root-card ${isRootOpen ? 'storage-root-card--active' : ''}`}>
                      <div className="storage-root-card__header">
                        <div>
                          <span className="panel-kicker">{root.storageType}</span>
                          <h3>{root.name}</h3>
                        </div>
                        <div className="storage-root-card__meta">
                          <span className="pill">{root.availability}</span>
                          <span className="pill">{formatCount(rootWatchFolders.length)} watched</span>
                        </div>
                      </div>
                      <p className="asset-path">{root.path}</p>
                      <p className="muted">
                        {useEntireRoot
                          ? 'Entire root is selected.'
                          : rootWatchFolders.length
                            ? `${rootWatchFolders.length} specific folders selected.`
                            : 'No watch folders selected yet.'}
                      </p>
                      {selectedFolderPreview.length ? (
                        <div className="storage-root-card__summary">
                          {selectedFolderPreview.map((relativePath) => (
                            <span key={relativePath} className="pill">
                              {relativePath}
                            </span>
                          ))}
                          {rootWatchFolders.length > selectedFolderPreview.length ? (
                            <span className="pill">+{rootWatchFolders.length - selectedFolderPreview.length} more</span>
                          ) : null}
                        </div>
                      ) : null}
                      <div className="review-command-group">
                        <button
                          type="button"
                          className={isRootOpen ? '' : 'secondary-button'}
                          onClick={() => void openFolderSelection(root.id)}
                          disabled={isSavingStorage}
                        >
                          {isRootOpen ? 'Refreshing tree...' : 'Select folders'}
                        </button>
                      </div>
                      {isRootOpen ? (
                        <div className="storage-root-card__editor">
                          <label className="checkbox-row">
                            <input
                              type="checkbox"
                              checked={includeRootSelection}
                              onChange={(event) => setIncludeRootSelection(event.target.checked)}
                            />
                            <span>Use entire root</span>
                          </label>
                          <p className="muted section-note">
                            Current selection: {activeFolderSelectionCount} {activeFolderSelectionCount === 1 ? 'entry' : 'entries'}
                          </p>
                          {!includeRootSelection ? (
                            <FolderTreeChecklist
                              nodes={folderTree}
                              selected={folderSelection}
                              onToggle={toggleFolderSelection}
                              expanded={expandedFolderNodes}
                              loading={loadingFolderNodes}
                              onExpandToggle={(node) => void toggleFolderNodeExpansion(node)}
                            />
                          ) : null}
                          <div className="review-command-group">
                            <button type="button" onClick={() => void saveFolderSelection()} disabled={isSavingStorage}>
                              {isSavingStorage ? 'Saving...' : 'Save selection'}
                            </button>
                            <button
                              type="button"
                              className="secondary-button icon-only-button"
                              onClick={() => setFolderSelectionRootId(null)}
                              disabled={isSavingStorage}
                              aria-label="Close folder selection"
                              title="Close folder selection"
                            >
                              <span className="button-icon">
                                <X aria-hidden="true" />
                              </span>
                            </button>
                          </div>
                        </div>
                      ) : null}
                      <details className="advanced-panel">
                        <summary>Advanced</summary>
                        <div className="advanced-panel__body">
                          <dl className="stat-list">
                            <div><dt>Role</dt><dd>{root.role}</dd></div>
                            <div><dt>Writable</dt><dd>{root.writable ? 'Yes' : 'No'}</dd></div>
                            <div><dt>Watch folders</dt><dd>{formatCount(root.dependentWatchFolderCount)}</dd></div>
                            <div><dt>Presets</dt><dd>{formatCount(root.dependentPresetCount)}</dd></div>
                            <div><dt>Asset instances</dt><dd>{formatCount(root.dependentAssetInstanceCount)}</dd></div>
                          </dl>
                          {!canDeleteRoot ? (
                            <p className="muted section-note">
                              Delete is blocked while this root is used by {deleteBlockedReasons.join(', ')}.
                            </p>
                          ) : null}
                          <div className="table-actions">
                            <button type="button" className="secondary-button" onClick={() => beginEditStorageRoot(root.id)}>
                              Edit root
                            </button>
                            <button
                              type="button"
                              className="secondary-button"
                              onClick={() => void removeStorageRoot(root.id)}
                              disabled={isSavingStorage || !canDeleteRoot}
                            >
                              Delete root
                            </button>
                          </div>
                        </div>
                      </details>
                    </article>
                  )
                })}
              </div>
            </section>

            <details className="advanced-panel advanced-panel--section">
              <summary>Advanced storage maintenance</summary>
              <div className="advanced-panel__body">
                <section className="panel-grid panel-grid--dual">
              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">STORAGE ROOTS</span>
                    <h3>Edit storage roots</h3>
                  </div>
                </div>
                <div className="form-grid">
                  <input
                    value={storageRootForm.name}
                    onChange={(event) => setStorageRootForm((current) => ({ ...current, name: event.target.value }))}
                    placeholder="Display name"
                  />
                  <input
                    value={storageRootForm.path}
                    onChange={(event) => setStorageRootForm((current) => ({ ...current, path: event.target.value }))}
                    placeholder="Root path"
                  />
                  <select
                    value={storageRootForm.storageType}
                    onChange={(event) =>
                      setStorageRootForm((current) => ({ ...current, storageType: event.target.value }))
                    }
                  >
                    <option value="Local">Local</option>
                    <option value="External">External</option>
                    <option value="Network">Network</option>
                  </select>
                  <select
                    value={storageRootForm.role}
                    onChange={(event) => setStorageRootForm((current) => ({ ...current, role: event.target.value }))}
                  >
                    <option value="InboxSource">InboxSource</option>
                    <option value="Library">Library</option>
                    <option value="FavoritesBackup">FavoritesBackup</option>
                    <option value="Archive">Archive</option>
                  </select>
                  <select
                    value={storageRootForm.availability}
                    onChange={(event) =>
                      setStorageRootForm((current) => ({ ...current, availability: event.target.value }))
                    }
                  >
                    <option value="Unknown">Unknown</option>
                    <option value="Online">Online</option>
                    <option value="Offline">Offline</option>
                  </select>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={storageRootForm.writable}
                      onChange={(event) =>
                        setStorageRootForm((current) => ({ ...current, writable: event.target.checked }))
                      }
                    />
                    <span>Writable</span>
                  </label>
                  <div className="review-command-group">
                    <button type="button" onClick={() => void submitStorageRoot()} disabled={isSavingStorage}>
                      {editingStorageRootId ? 'Save root' : 'Create root'}
                    </button>
                    {editingStorageRootId ? (
                      <button type="button" className="secondary-button" onClick={beginCreateStorageRoot}>
                        Cancel
                      </button>
                    ) : null}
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
                        <th>Path</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.storage?.storageRoots.map((root) => (
                        <tr key={root.id}>
                          <td>{root.name}</td>
                          <td>{root.role}</td>
                          <td>{root.storageType}</td>
                          <td>{root.availability}</td>
                          <td className="asset-path">{root.path}</td>
                          <td>
                            <div className="table-actions">
                              <button
                                type="button"
                                className="secondary-button"
                                onClick={() => beginEditStorageRoot(root.id)}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="secondary-button"
                                onClick={() => void openFolderSelection(root.id)}
                              >
                                Folders
                              </button>
                              <button
                                type="button"
                                className="secondary-button"
                                onClick={() => void removeStorageRoot(root.id)}
                                disabled={isSavingStorage}
                              >
                                Delete
                              </button>
                            </div>
                          </td>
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
                    <h3>Edit organization presets</h3>
                  </div>
                  <button type="button" className="secondary-button" onClick={beginCreatePreset}>
                    New preset
                  </button>
                </div>
                <div className="form-grid">
                  <input
                    value={presetForm.name}
                    onChange={(event) => setPresetForm((current) => ({ ...current, name: event.target.value }))}
                    placeholder="Preset name"
                  />
                  <select
                    value={presetForm.action}
                    onChange={(event) => setPresetForm((current) => ({ ...current, action: event.target.value }))}
                  >
                    <option value="Move">Move</option>
                    <option value="Copy">Copy</option>
                  </select>
                  <select
                    value={presetForm.targetStorageRootId}
                    onChange={(event) =>
                      setPresetForm((current) => ({ ...current, targetStorageRootId: event.target.value }))
                    }
                  >
                    <option value="">Select target root</option>
                    {state.storage?.storageRoots.map((root) => (
                      <option key={root.id} value={root.id}>
                        {root.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={presetForm.favoriteTargetStorageRootId}
                    onChange={(event) =>
                      setPresetForm((current) => ({ ...current, favoriteTargetStorageRootId: event.target.value }))
                    }
                  >
                    <option value="">No mirror target</option>
                    {state.storage?.storageRoots.map((root) => (
                      <option key={root.id} value={root.id}>
                        {root.name}
                      </option>
                    ))}
                  </select>
                  <input
                    value={presetForm.pathTemplate}
                    onChange={(event) =>
                      setPresetForm((current) => ({ ...current, pathTemplate: event.target.value }))
                    }
                    placeholder="Path template"
                  />
                  <input
                    value={presetForm.tags}
                    onChange={(event) => setPresetForm((current) => ({ ...current, tags: event.target.value }))}
                    placeholder="Tags, comma separated"
                  />
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={presetForm.favoriteCopyEnabled}
                      onChange={(event) =>
                        setPresetForm((current) => ({ ...current, favoriteCopyEnabled: event.target.checked }))
                      }
                    />
                    <span>Favorite copy enabled</span>
                  </label>
                  <div className="review-command-group">
                    <button type="button" onClick={() => void submitPreset()} disabled={isSavingStorage}>
                      {editingPresetId ? 'Save preset' : 'Create preset'}
                    </button>
                    {editingPresetId ? (
                      <button type="button" className="secondary-button" onClick={beginCreatePreset}>
                        Cancel
                      </button>
                    ) : null}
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
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.storage?.presets.map((preset) => (
                        <tr key={preset.id}>
                          <td>{preset.name}</td>
                          <td>{preset.action}</td>
                          <td>{preset.targetStorageRootName ?? preset.targetStorageRootId}</td>
                          <td className="asset-path">{preset.pathTemplate}</td>
                          <td>
                            <div className="table-actions">
                              <button
                                type="button"
                                className="secondary-button"
                                onClick={() => beginEditPreset(preset.id)}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="secondary-button"
                                onClick={() => void removePreset(preset.id)}
                                disabled={isSavingStorage}
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <span className="panel-kicker">WATCH FOLDERS</span>
                      <h3>Current watch scope</h3>
                    </div>
                    <span className="pill">{formatCount(state.storage?.watchFolders.length ?? 0)} active</span>
                  </div>
                  <div className="table-wrap">
                    <table className="compact-table">
                      <thead>
                        <tr>
                          <th>Area</th>
                          <th>Root</th>
                          <th>Path</th>
                          <th>Mode</th>
                        </tr>
                      </thead>
                      <tbody>
                        {state.storage?.watchFolders.map((folder) => (
                          <tr key={folder.id}>
                            <td>{folder.area}</td>
                            <td>{folder.storageRootName ?? folder.storageRootId}</td>
                            <td className="asset-path">{folder.path}</td>
                            <td>{folder.enabled ? folder.scanMode : 'Disabled'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <span className="panel-kicker">RUNTIME TUNING</span>
                      <h3>Safe concurrency limits</h3>
                    </div>
                  </div>
                  <p className="muted section-note">
                    Lower values keep the PC more responsive. Media concurrency is active now. Scan concurrency is stored here so the next parallel scan step can use it without another UI change.
                  </p>
                  <div className="form-grid">
                    <label>
                      <span className="summary-label">Scan concurrency</span>
                      <select
                        value={runtimeSettingsForm.scanConcurrency}
                        onChange={(event) =>
                          setRuntimeSettingsForm((current) => ({
                            ...current,
                            scanConcurrency: Number(event.target.value),
                          }))
                        }
                      >
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                        <option value={3}>3</option>
                        <option value={4}>4</option>
                      </select>
                    </label>
                    <label>
                      <span className="summary-label">Media concurrency</span>
                      <select
                        value={runtimeSettingsForm.mediaConcurrency}
                        onChange={(event) =>
                          setRuntimeSettingsForm((current) => ({
                            ...current,
                            mediaConcurrency: Number(event.target.value),
                          }))
                        }
                      >
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                        <option value={3}>3</option>
                        <option value={4}>4</option>
                      </select>
                    </label>
                  </div>
                  <div className="review-command-group">
                    <button type="button" onClick={() => void saveRuntimeSettings()} disabled={isSavingStorage}>
                      Save runtime tuning
                    </button>
                  </div>
                </section>
                </section>
              </div>
            </details>
          </>
        ) : null}

        {section === 'jobs' ? (
          <>
            {sectionLoading.jobs ? <p className="section-loading">Loading jobs...</p> : null}
            <section className="summary-grid">
              <article className="summary-card">
                <span className="summary-label">Organization jobs</span>
                <strong>{formatCount(state.jobs?.organizationJobs.length ?? 0)}</strong>
              </article>
              <article className="summary-card">
                <span className="summary-label">Media jobs</span>
                <strong>{formatCount(state.jobs?.mediaJobs.length ?? 0)}</strong>
              </article>
              <article className="summary-card">
                <span className="summary-label">Running now</span>
                <strong>{formatCount(organizationJobSummary.running + mediaJobSummary.running)}</strong>
              </article>
              <article className="summary-card">
                <span className="summary-label">Failed</span>
                <strong>{formatCount(organizationJobSummary.failed + mediaJobSummary.failed)}</strong>
              </article>
            </section>

            <section className="panel-grid panel-grid--dual">
              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">QUEUE HEALTH</span>
                    <h3>Execution overview</h3>
                  </div>
                </div>
                <div className="job-summary-grid">
                  <div className="job-summary-card">
                    <span className="summary-label">Organization</span>
                    <dl className="stat-list">
                      <div><dt>Queued</dt><dd>{formatCount(organizationJobSummary.queued)}</dd></div>
                      <div><dt>Running</dt><dd>{formatCount(organizationJobSummary.running)}</dd></div>
                      <div><dt>Completed</dt><dd>{formatCount(organizationJobSummary.completed)}</dd></div>
                      <div><dt>Failed</dt><dd>{formatCount(organizationJobSummary.failed)}</dd></div>
                    </dl>
                  </div>
                  <div className="job-summary-card">
                    <span className="summary-label">Media</span>
                    <dl className="stat-list">
                      <div><dt>Queued</dt><dd>{formatCount(mediaJobSummary.queued)}</dd></div>
                      <div><dt>Running</dt><dd>{formatCount(mediaJobSummary.running)}</dd></div>
                      <div><dt>Completed</dt><dd>{formatCount(mediaJobSummary.completed)}</dd></div>
                      <div><dt>Failed</dt><dd>{formatCount(mediaJobSummary.failed)}</dd></div>
                    </dl>
                  </div>
                </div>
              </article>

              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">RECENT FAILURES</span>
                    <h3>Needs attention</h3>
                  </div>
                </div>
                {recentJobFailures.length ? (
                  <div className="issue-list">
                    {recentJobFailures.map((job) => (
                      <article key={`${job.queue}-${job.id}`} className="issue-card">
                        <div className="issue-card__header">
                          <span className="pill pill--failed">{job.queue}</span>
                          <span className={jobStatusPillClass(job.status)}>{job.status}</span>
                        </div>
                        <strong>{job.assetId ?? job.id}</strong>
                        <p className="muted">{job.errorMessage}</p>
                        <div className="table-actions">
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => openAssetFromJobs(job.queue as 'Organization' | 'Media', job.assetId ?? null)}
                            disabled={!job.assetId}
                          >
                            Open asset
                          </button>
                        </div>
                        <span className="summary-label">
                          {formatEpochMs(job.completedAtEpochMs ?? job.requestedAtEpochMs)}
                        </span>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="muted">No recent failures.</p>
                )}
              </article>
            </section>

            <section className="panel-grid panel-grid--dual">
              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">ORGANIZATION</span>
                    <h3>Recent organization jobs</h3>
                  </div>
                  <span className="pill">{Math.min(state.jobs?.organizationJobs.length ?? 0, 100)} rows</span>
                </div>
                <div className="table-wrap">
                  <table className="compact-table">
                    <thead>
                      <tr>
                        <th>Asset</th>
                        <th>Status</th>
                        <th>Requested</th>
                        <th>Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.jobs?.organizationJobs.slice(0, 100).map((job) => (
                        <tr key={job.id}>
                          <td>{job.assetId ?? job.id}</td>
                          <td><span className={jobStatusPillClass(job.status)}>{job.status}</span></td>
                          <td>{formatEpochMs(job.requestedAtEpochMs)}</td>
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
                    <h3>Recent media jobs</h3>
                  </div>
                  <span className="pill">{Math.min(state.jobs?.mediaJobs.length ?? 0, 100)} rows</span>
                </div>
                <div className="table-wrap">
                  <table className="compact-table">
                    <thead>
                      <tr>
                        <th>Asset</th>
                        <th>Status</th>
                        <th>Requested</th>
                        <th>Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.jobs?.mediaJobs.slice(0, 100).map((job) => (
                        <tr key={job.id}>
                          <td>{job.assetId ?? job.id}</td>
                          <td><span className={jobStatusPillClass(job.status)}>{job.status}</span></td>
                          <td>{formatEpochMs(job.requestedAtEpochMs)}</td>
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
