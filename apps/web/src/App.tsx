import { useDeferredValue, useEffect, useRef, useState } from 'react'
import flvjs from 'flv.js'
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
        <button type="button" className="secondary-button" onClick={onPrevious} disabled={loading || !canPrevious}>
          Previous
        </button>
        <button type="button" className="secondary-button" onClick={onNext} disabled={loading || !canNext}>
          Next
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

function FolderTreeChecklist({
  nodes,
  selected,
  onToggle,
}: {
  nodes: FolderTreeNode[]
  selected: Set<string>
  onToggle: (relativePath: string, checked: boolean) => void
}) {
  return (
    <div className="folder-tree">
      {nodes.map((node) => (
        <div key={node.relativePath || node.fullPath} className="folder-tree__node">
          <label className="folder-tree__label">
            <input
              type="checkbox"
              checked={selected.has(node.relativePath)}
              onChange={(event) => onToggle(node.relativePath, event.target.checked)}
            />
            <span>{node.relativePath || node.name}</span>
          </label>
          {node.children.length > 0 ? (
            <div className="folder-tree__children">
              <FolderTreeChecklist nodes={node.children} selected={selected} onToggle={onToggle} />
            </div>
          ) : null}
        </div>
      ))}
    </div>
  )
}

export function App() {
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
  const [isReviewSubmitting, setIsReviewSubmitting] = useState(false)
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)
  const [selectedInboxAssetId, setSelectedInboxAssetId] = useState<string | null>(null)
  const [selectedReviewAssetId, setSelectedReviewAssetId] = useState<string | null>(null)
  const [selectedReviewPresetId, setSelectedReviewPresetId] = useState<string | null>(null)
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
  const [includeRootSelection, setIncludeRootSelection] = useState(false)
  const [isSavingStorage, setIsSavingStorage] = useState(false)
  const refreshInFlightRef = useRef(false)
  const inboxAbortControllerRef = useRef<AbortController | null>(null)
  const inboxRequestIdRef = useRef(0)
  const inboxRequestKeyRef = useRef<string | null>(null)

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

  async function loadInbox(offset = state.inbox.offset, limit = state.inbox.limit, nextSearch = deferredSearch) {
    const requestKey = JSON.stringify({
      offset,
      limit,
      search: nextSearch.trim() || '',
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
        { offset, limit, search: nextSearch.trim() || undefined },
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

  async function loadReview(offset = state.review.offset, limit = state.review.limit) {
    setSectionLoading((current) => ({ ...current, review: true }))
    try {
      const review = await api.reviewQueue({ offset, limit })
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
  const scanStatus = state.dashboard?.scanSummary.status ?? 'Idle'
  const isScanRunning = scanStatus === 'Running'
  const mediaRunningCount = state.dashboard?.mediaSummary.running ?? 0
  const isMediaRunning = mediaRunningCount > 0
  const hasActiveWork = isScanRunning || isMediaRunning

  useEffect(() => {
    void refreshCore()
  }, [])

  useEffect(() => {
    return () => inboxAbortControllerRef.current?.abort()
  }, [])

  useEffect(() => {
    if (section === 'storage' && !loadedSections.storage) {
      void loadStorage()
      return
    }
    if (section === 'inbox' && !loadedSections.inbox) {
      void loadInbox(0, state.inbox.limit, deferredSearch)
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
  }, [deferredSearch, loadedSections, section, state.inbox.limit])

  useEffect(() => {
    if (section !== 'inbox' || !loadedSections.inbox) {
      return
    }
    const timeout = window.setTimeout(() => {
      setSelectedInboxAssetId(null)
      setSelectedAssetDetail(null)
      void loadInbox(0, state.inbox.limit, deferredSearch)
    }, 250)
    return () => window.clearTimeout(timeout)
  }, [deferredSearch, loadedSections.inbox, section, state.inbox.limit])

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

  function loadPreviousInboxPage() {
    void loadInbox(Math.max(0, state.inbox.offset - state.inbox.limit), state.inbox.limit, deferredSearch)
  }

  function loadNextInboxPage() {
    void loadInbox(state.inbox.offset + state.inbox.limit, state.inbox.limit, deferredSearch)
  }

  function loadPreviousReviewPage() {
    void loadReview(Math.max(0, state.review.offset - state.review.limit), state.review.limit)
  }

  function loadNextReviewPage() {
    void loadReview(state.review.offset + state.review.limit, state.review.limit)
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
    setFolderSelectionRootId(storageRootId)
    setIncludeRootSelection(false)
    setFolderSelection(new Set())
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
    setFolderSelection((current) => {
      const next = new Set(current)
      if (checked) {
        next.add(relativePath)
      } else {
        next.delete(relativePath)
      }
      return next
    })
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
          <span>{isRefreshing ? 'refreshing' : state.health?.status ?? 'connecting'}</span>
          {hasActiveWork ? (
            <span className="sidebar-status-note">
              {isScanRunning ? 'scan in progress' : `media jobs running: ${mediaRunningCount}`}
            </span>
          ) : null}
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
          <button type="button" onClick={() => void refreshCurrentSection()} disabled={isRefreshing}>
            {isRefreshing ? 'Refreshing...' : 'Refresh'}
          </button>
          <button type="button" onClick={() => void startScan()} disabled={isStartingScan || isScanRunning}>
            {isStartingScan ? 'Starting scan...' : isScanRunning ? 'Scan running...' : 'Start scan'}
          </button>
          <button type="button" onClick={() => void startMediaQueue()} disabled={isStartingMedia || isMediaRunning}>
            {isStartingMedia
              ? 'Starting media...'
              : isMediaRunning
                ? `Media running (${mediaRunningCount})`
                : 'Process media queue'}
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
        {isRefreshing ? (
          <div className="banner banner--subtle">
            <span className="loading-dot" aria-hidden="true" />
            Updating current view...
          </div>
        ) : null}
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
                      state.dashboard?.mediaSummary.queued ?? 0,
                    )} queued, ${formatCount(state.dashboard?.mediaSummary.succeeded ?? 0)} succeeded`}
              </span>
            </div>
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
                <div className="panel-heading-actions">
                  <input
                    type="search"
                    className="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search title, path, or source"
                  />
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
              {sectionLoading.inbox ? <p className="section-loading">Loading inbox assets...</p> : null}
              <div className="split-view">
                <div className="asset-list">
                  {state.inbox.assets.map((asset) => (
                    <AssetRow
                      key={asset.id}
                      asset={asset}
                      selected={selectedInboxAsset?.id === asset.id}
                      onSelect={() => setSelectedInboxAssetId(asset.id)}
                    />
                  ))}
                </div>
                <div className="asset-detail-panel">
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
                          <h3>{selectedAssetDetail.title}</h3>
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
              <div className="panel-heading-actions">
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
            {sectionLoading.review ? <p className="section-loading">Loading review queue...</p> : null}
              <div className="split-view">
                <div className="asset-list">
                {state.review.assets.map((asset) => (
                  <AssetRow
                    key={asset.id}
                    asset={asset}
                    selected={selectedReviewAsset?.id === asset.id}
                    onSelect={() => setSelectedReviewAssetId(asset.id)}
                  />
                ))}
                </div>
                <div className="asset-detail-panel">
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
                          <h3>{selectedReviewAssetDetail.title}</h3>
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
            {sectionLoading.storage ? (
              <p className="section-loading">Loading storage configuration...</p>
            ) : null}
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

            <section className="panel-grid panel-grid--dual">
              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">STORAGE ROOTS</span>
                    <h3>Edit storage roots</h3>
                  </div>
                  <button type="button" className="secondary-button" onClick={beginCreateStorageRoot}>
                    New root
                  </button>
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
            </section>

            {folderSelectionRootId ? (
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">FOLDER SELECTION</span>
                    <h3>Select watch folders under root</h3>
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setFolderSelectionRootId(null)}
                  >
                    Close
                  </button>
                </div>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={includeRootSelection}
                    onChange={(event) => setIncludeRootSelection(event.target.checked)}
                  />
                  <span>Use entire root</span>
                </label>
                {!includeRootSelection ? (
                  <FolderTreeChecklist
                    nodes={folderTree}
                    selected={folderSelection}
                    onToggle={toggleFolderSelection}
                  />
                ) : null}
                <div className="review-command-group">
                  <button type="button" onClick={() => void saveFolderSelection()} disabled={isSavingStorage}>
                    Save folder selection
                  </button>
                </div>
              </section>
            ) : null}
          </>
        ) : null}

        {section === 'jobs' ? (
          <>
            {sectionLoading.jobs ? <p className="section-loading">Loading jobs...</p> : null}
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
