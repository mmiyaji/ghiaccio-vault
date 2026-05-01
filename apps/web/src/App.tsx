import { useDeferredValue, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import flvjs from 'flv.js'
import { IconBrandVlc } from '@tabler/icons-react'
import {
  Activity,
  Funnel,
  CalendarRange,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  ChartColumnBig,
  Inbox,
  LayoutDashboard,
  ListChecks,
  List,
  Moon,
  Pin,
  PanelRightClose,
  PanelRightOpen,
  UserCircle2,
  RefreshCw,
  Search,
  Shuffle,
  Star,
  Sun,
  Trash2,
  Video,
  Globe2,
  Grid2x2,
  Server,
} from 'lucide-react'
import {
  api,
  type Preset,
  resolveApiUrl,
  type AssetDetailResponse,
  type AnalyticsBucket,
  type AnalyticsResponse,
  type DuplicateGroup,
  type DashboardResponse,
  type FolderTreeNode,
  type HealthResponse,
  type InboxAsset,
  type JobsResponse,
  type PagedAssetResponse,
  type ProfilesResponse,
  type ProfileCopyEstimateResponse,
  type SceneThumbnail,
  type StorageAliasAnalysisResponse,
  type StorageAliasCandidate,
  type StorageConfigurationResponse,
  type VersionResponse,
} from './api'

type Section = 'overview' | 'analytics' | 'profiles' | 'inbox' | 'review' | 'storage' | 'jobs'

type AssetListViewOptions = {
  search: string
  sort: string
  sourceName: string
  tag: string
  reviewStatus: string
  metadataStatus: string
  thumbnailStatus: string
  mediaHealthStatus: string
}

type AssetViewMode = 'list' | 'compact' | 'grid'
type BulkAssetAction = '' | 'regenerateThumbnails' | 'deleteSelected'
type SelectionToolPanel = 'tags' | 'actions'

type LoadState = {
  health: HealthResponse | null
  version: VersionResponse | null
  dashboard: DashboardResponse | null
  analytics: AnalyticsResponse | null
  profiles: ProfilesResponse | null
  storage: StorageConfigurationResponse | null
  inbox: PagedAssetResponse
  review: PagedAssetResponse
  jobs: JobsResponse | null
}

type GlobalOverlayState = {
  visible: boolean
  title: string
  detail: string
}

type ProfileCreateDialogState = {
  open: boolean
  label: string
  mode: 'empty' | 'copy'
  sourceProfileId: string
  estimate: ProfileCopyEstimateResponse | null
  estimating: boolean
  submitting: boolean
}

type ProfilePasscodeDialogState = {
  open: boolean
  mode: 'set' | 'change' | 'remove' | 'unlock'
  profileId: string
  profileLabel: string
  passcode: string
  confirmPasscode: string
  currentPasscode: string
  submitting: boolean
}

type SectionLoadState = {
  analytics: boolean
  storage: boolean
  inbox: boolean
  review: boolean
  jobs: boolean
}

type SectionLoadingState = {
  analytics: boolean
  storage: boolean
  inbox: boolean
  review: boolean
  jobs: boolean
}

type MediaProgressSample = {
  timestampMs: number
  succeeded: number
}

const INBOX_VIEW_OPTIONS_KEY = 'ghiaccio-inbox-view-options'
const REVIEW_VIEW_OPTIONS_KEY = 'ghiaccio-review-view-options'
const INBOX_PAGE_SIZE_KEY = 'ghiaccio-inbox-page-size'
const REVIEW_PAGE_SIZE_KEY = 'ghiaccio-review-page-size'
const INBOX_THUMBNAIL_SIZE_KEY = 'ghiaccio-inbox-thumbnail-size'
const INBOX_VIEW_MODE_KEY = 'ghiaccio-inbox-view-mode'
const REVIEW_VIEW_MODE_KEY = 'ghiaccio-review-view-mode'
const INBOX_LAST_SORT_KEY = 'ghiaccio-inbox-last-sort'
const MIN_INBOX_THUMBNAIL_SIZE = 72
const MAX_INBOX_THUMBNAIL_SIZE = 132

function clampInboxThumbnailSize(value: number) {
  return Math.max(MIN_INBOX_THUMBNAIL_SIZE, Math.min(MAX_INBOX_THUMBNAIL_SIZE, Math.round(value)))
}

function defaultAssetListViewOptions(): AssetListViewOptions {
  return {
    search: '',
    sort: 'importedAtDesc',
    sourceName: '',
    tag: '',
    reviewStatus: '',
    metadataStatus: '',
    thumbnailStatus: '',
    mediaHealthStatus: '',
  }
}

function loadSessionJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.sessionStorage.getItem(key)
    if (!raw) return fallback
    return { ...fallback, ...JSON.parse(raw) }
  } catch {
    return fallback
  }
}

function readLocalString(key: string) {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function loadInitialInboxViewOptions(): AssetListViewOptions {
  const fallback = defaultAssetListViewOptions()
  const stored = loadSessionJson(INBOX_VIEW_OPTIONS_KEY, fallback)
  if (stored.sort === 'random') {
    const previousSort = readLocalString(INBOX_LAST_SORT_KEY)
    return {
      ...stored,
      sort: previousSort && previousSort !== 'random' ? previousSort : fallback.sort,
    }
  }
  return stored
}

function resetAssetListScroll(listElement: HTMLElement | null) {
  if (typeof window === 'undefined') return
  window.requestAnimationFrame(() => {
    listElement?.scrollTo({ top: 0, left: 0 })
    listElement?.closest('.panel')?.scrollIntoView({ block: 'start' })
  })
}

function loadSessionNumber(key: string, fallback: number) {
  if (typeof window === 'undefined') return fallback
  const raw = window.sessionStorage.getItem(key)
  const parsed = raw ? Number(raw) : Number.NaN
  return Number.isFinite(parsed) ? parsed : fallback
}

function loadSessionAssetViewMode(key: string, fallback: AssetViewMode): AssetViewMode {
  if (typeof window === 'undefined') return fallback
  const raw = window.sessionStorage.getItem(key)
  return raw === 'list' || raw === 'compact' || raw === 'grid' ? raw : fallback
}

const initialState: LoadState = {
  health: null,
  version: null,
  dashboard: null,
  analytics: null,
  profiles: null,
  storage: null,
  inbox: { total: 0, limit: 50, offset: 0, assets: [] },
  review: { total: 0, limit: 50, offset: 0, assets: [] },
  jobs: null,
}

function formatCount(value: number | null | undefined) {
  return (value ?? 0).toLocaleString('ja-JP')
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

function formatPercent(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0%'
  if (value >= 99.95) return '100%'
  return `${value.toFixed(value >= 10 ? 1 : 2)}%`
}

function confirmAssetOperation(input: {
  title: string
  assetIds: string[]
  consequence: string
  reversible: string
  sampleTitles?: string[]
}) {
  const sampleTitles = input.sampleTitles?.filter(Boolean).slice(0, 5) ?? []
  return window.confirm(
    [
      input.title,
      '',
      `Assets affected: ${input.assetIds.length}`,
      sampleTitles.length ? `Sample: ${sampleTitles.join(', ')}` : null,
      input.consequence,
      input.reversible,
    ]
      .filter(Boolean)
      .join('\n'),
  )
}

function sectionTitle(section: Section) {
  switch (section) {
    case 'overview':
      return 'Overview'
    case 'analytics':
      return 'Analytics'
    case 'profiles':
      return 'Profiles'
    case 'inbox':
      return 'Inbox'
    case 'review':
      return 'Review'
    case 'storage':
      return 'Storage'
    case 'jobs':
      return 'Jobs'
  }
}

function sectionDescription(section: Section) {
  switch (section) {
    case 'overview':
      return 'Operational summary and current queue state.'
    case 'analytics':
      return 'Library shape, duplicate pressure, and usage trends.'
    case 'profiles':
      return 'Profile switching, creation, and lock management.'
    case 'inbox':
      return 'Browse indexed assets and triage incoming items.'
    case 'review':
      return 'Review queue and decision workflow.'
    case 'storage':
      return 'Roots, scan scope, and duplicate mount maintenance.'
    case 'jobs':
      return 'Scan, media, and organization job history.'
  }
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

function formatDurationSeconds(value: number) {
  if (value <= 0) return 'under 1 second'
  if (value < 60) return `about ${value}s`
  const minutes = Math.floor(value / 60)
  const seconds = value % 60
  return seconds === 0 ? `about ${minutes}m` : `about ${minutes}m ${seconds}s`
}

function formatDurationMs(value: number | null | undefined) {
  if (!value || value <= 0) return '-'
  const totalSeconds = Math.floor(value / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  return `${hours}h ${minutes.toString().padStart(2, '0')}m`
}

function nextRandomSeed() {
  return Date.now() + Math.floor(Math.random() * 100000)
}

function countJobStatuses<T extends { status: string }>(jobs: T[] | null | undefined) {
  const summary = { queued: 0, running: 0, completed: 0, failed: 0, excluded: 0 }
  for (const job of jobs ?? []) {
    const status = job.status.toLowerCase()
    if (status.includes('queue')) {
      summary.queued += 1
    } else if (status.includes('run')) {
      summary.running += 1
    } else if (status.includes('fail') || status.includes('error')) {
      summary.failed += 1
    } else if (status.includes('cancel')) {
      summary.excluded += 1
    } else {
      summary.completed += 1
    }
  }
  return summary
}

function jobStatusPillClass(status: string) {
  const value = normalizeStatusLabel(status).toLowerCase()
  if (value.includes('fail') || value.includes('error')) return 'pill pill--failed'
  if (value.includes('run')) return 'pill pill--running'
  if (value.includes('queue')) return 'pill'
  if (value.includes('cancel')) return 'pill'
  return 'pill pill--completed'
}

function normalizeStatusLabel(status: string) {
  if (status === 'Faild') return 'Failed'
  if (status.toLowerCase() === 'faild') return 'Failed'
  return status
}

function openVideoInVlc(videoUrl: string | null) {
  const resolvedUrl = resolveApiUrl(videoUrl)
  if (!resolvedUrl || typeof window === 'undefined') return

  const vlcUrl = `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(resolvedUrl)}`
  window.location.href = vlcUrl
}

function openVideoInBrowser(videoUrl: string | null) {
  const resolvedUrl = resolveApiUrl(videoUrl)
  if (!resolvedUrl || typeof window === 'undefined') return
  window.open(resolvedUrl, '_blank', 'noopener,noreferrer')
}

function recordPlayback(assetId: string, source: string) {
  void api.recordPlayback(assetId, source).catch(() => {})
}

async function loadProfilesSafely() {
  try {
    return await api.profiles()
  } catch (error) {
    if (error instanceof Error && error.message.includes('404')) {
      return null
    }
    throw error
  }
}

function isFlvPath(path: string) {
  return path.split('.').pop()?.toLowerCase() === 'flv'
}

function AssetThumbnail({ asset, compact = false }: { asset: InboxAsset; compact?: boolean }) {
  const src = resolveApiUrl(asset.primaryThumbnailUrl)
  return (
    <div className={`asset-thumb-frame ${compact ? 'asset-thumb-frame--compact' : ''}`}>
      {src ? (
        <img
          key={src}
          className={`asset-thumb ${compact ? 'asset-thumb--compact' : ''}`}
          src={src}
          alt={asset.title}
          loading="lazy"
        />
      ) : (
        <div className={`asset-thumb ${compact ? 'asset-thumb--compact' : ''} asset-thumb--empty`}>No image</div>
      )}
      <span className="asset-duration-badge">{asset.duration || '--:--'}</span>
    </div>
  )
}

function RatingStars({
  value,
  disabled,
  onChange,
}: {
  value: number | null
  disabled?: boolean
  onChange: (rating: number | null) => void
}) {
  return (
    <div className="rating-stars" role="group" aria-label="Favorite rating">
      {[1, 2, 3, 4, 5].map((rating) => {
        const active = (value ?? 0) >= rating
        return (
          <button
            key={rating}
            type="button"
            className={`rating-star ${active ? 'is-active' : ''}`}
            onClick={() => onChange(value === rating ? null : rating)}
            disabled={disabled}
            aria-label={`Set favorite rating to ${rating}`}
            title={`Set favorite rating to ${rating}`}
          >
            <Star aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}

function AssetVideoPreview({
  asset,
  onCurrentTimeChange,
}: {
  asset: {
    id: string
    title: string
    path: string
    videoUrl: string | null
    primaryThumbnailUrl: string | null
    duration?: string
  }
  onCurrentTimeChange?: (seconds: number) => void
}) {
  const src = resolveApiUrl(asset.videoUrl)
  const poster = resolveApiUrl(asset.primaryThumbnailUrl)
  const [isActivated, setIsActivated] = useState(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const isFlv = isFlvPath(asset.path)
  const sourceUrl = src

  useEffect(() => {
    setIsActivated(false)
    onCurrentTimeChange?.(0)
  }, [asset.path, asset.videoUrl, asset.primaryThumbnailUrl, onCurrentTimeChange])

  useEffect(() => {
    if (!isActivated || !isFlv || !sourceUrl || !videoRef.current) {
      return
    }

    if (!flvjs.isSupported()) {
      return
    }

    const player = flvjs.createPlayer(
      {
        type: 'flv',
        url: sourceUrl,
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
  }, [isActivated, isFlv, sourceUrl])

  useEffect(() => {
    if (!isActivated || isFlv || !videoRef.current) {
      return
    }

    const playPromise = videoRef.current.play()
    if (playPromise instanceof Promise) {
      void playPromise.catch(() => {})
    }
  }, [isActivated, isFlv, sourceUrl])

  if (!sourceUrl) {
    return (
      <div className="video-fallback">
        {poster ? (
          <div className="video-launcher__frame">
            <img key={poster} className="video-launcher__poster" src={poster} alt={asset.title} loading="lazy" />
            <span className="asset-duration-badge asset-duration-badge--video">{asset.duration || '--:--'}</span>
          </div>
        ) : (
          <div className="video-launcher__frame">
            <div className="video-launcher__poster video-launcher__poster--empty">No preview image</div>
            <span className="asset-duration-badge asset-duration-badge--video">{asset.duration || '--:--'}</span>
          </div>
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
        onClick={() => {
          recordPlayback(asset.id, 'preview')
          setIsActivated(true)
        }}
        aria-label={`Play preview for ${asset.title}`}
      >
        <span className="video-launcher__frame">
          {poster ? (
            <img key={poster} className="video-launcher__poster" src={poster} alt={asset.title} loading="lazy" />
          ) : (
            <div className="video-launcher__poster video-launcher__poster--empty">No preview image</div>
          )}
          <span className="asset-duration-badge asset-duration-badge--video">{asset.duration || '--:--'}</span>
        </span>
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
          <div className="video-launcher__frame">
            <img className="video-launcher__poster" src={poster} alt={asset.title} loading="lazy" />
            <span className="asset-duration-badge asset-duration-badge--video">{asset.duration || '--:--'}</span>
          </div>
        ) : (
          <div className="video-launcher__frame">
            <div className="video-launcher__poster video-launcher__poster--empty">No preview image</div>
            <span className="asset-duration-badge asset-duration-badge--video">{asset.duration || '--:--'}</span>
          </div>
        )}
        <p className="muted">FLV playback is not supported by this browser environment.</p>
      </div>
    )
  }

  return (
    <div className="asset-video-frame">
      <video
        ref={videoRef}
        className="asset-video"
        controls
        autoPlay
        muted
        preload="metadata"
        playsInline
        poster={poster ?? undefined}
        src={isFlv ? undefined : sourceUrl}
        onTimeUpdate={(event) => onCurrentTimeChange?.(event.currentTarget.currentTime)}
      />
    </div>
  )
}

function AnalyticsBarChart({
  title,
  buckets,
  metric = 'size',
}: {
  title: string
  buckets: AnalyticsBucket[]
  metric?: 'size' | 'count'
}) {
  const rows = buckets.slice(0, 10)
  const max = Math.max(1, ...rows.map((row) => (metric === 'count' ? row.assetCount : row.totalSizeBytes)))
  return (
    <article className="panel">
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">ANALYSIS</span>
          <h3>{title}</h3>
        </div>
      </div>
      <div className="analytics-bars">
        {rows.map((row) => {
          const value = metric === 'count' ? row.assetCount : row.totalSizeBytes
          return (
            <div key={row.label} className="analytics-bars__row">
              <div className="analytics-bars__meta">
                <strong>{row.label}</strong>
                <span>{metric === 'count' ? `${formatCount(row.assetCount)} files` : formatBytes(row.totalSizeBytes)}</span>
              </div>
              <div className="analytics-bars__track">
                <div className="analytics-bars__fill" style={{ width: `${Math.max(4, (value / max) * 100)}%` }} />
              </div>
            </div>
          )
        })}
      </div>
    </article>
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
  mode = 'list',
  selectionMode = false,
  checked = false,
  onCheckedChange,
}: {
  asset: InboxAsset
  selected: boolean
  onSelect: () => void
  mode?: AssetViewMode
  selectionMode?: boolean
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
}) {
  const previewImages = asset.previewThumbnailUrls
    .map((path) => resolveApiUrl(path))
    .filter((value): value is string => Boolean(value))
    .slice(0, 6)
  const compact = mode === 'compact'

  return (
    <div
      className={`asset-list-row asset-list-row--${mode} ${selectionMode ? 'asset-list-row--selecting' : ''} ${selected ? 'selected' : ''}`}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect()
        }
      }}
    >
      {selectionMode ? (
        <label
          className="asset-list-row__checkbox"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => onCheckedChange?.(event.target.checked)}
            aria-label={`Select ${asset.title}`}
          />
        </label>
      ) : null}
      <div className={`asset-list-row__thumbs asset-list-row__thumbs--${mode}`}>
        {mode === 'grid' ? (
          <AssetThumbnail asset={asset} compact={false} />
        ) : compact ? (
          <AssetThumbnail asset={asset} compact />
        ) : previewImages.length ? (
          <>
            <div className="asset-thumb-stack-list">
              {previewImages.map((src, index) => (
                <img
                  key={`${asset.id}-${index}`}
                  className={`asset-thumb asset-thumb--compact asset-thumb-stack asset-thumb-stack--${index}`}
                  src={src}
                  alt={asset.title}
                  loading="lazy"
                />
              ))}
            </div>
            <span className="asset-list-row__thumb-duration">{asset.duration || '--:--'}</span>
          </>
        ) : (
          <AssetThumbnail asset={asset} compact />
        )}
      </div>
      <div className="asset-list-row__body">
        <strong className="asset-title asset-title--truncate">{asset.title}</strong>
        {compact ? (
          <span className="asset-list-row__compact-line">
            {asset.sourceName ?? '-'} / {asset.duration || '--:--'} / {asset.importedAt}
          </span>
        ) : (
          <>
            {asset.seriesName ? <span className="asset-series">{asset.seriesName}</span> : null}
            <span>{asset.sourceName ?? '-'}</span>
            <span>{asset.importedAt}</span>
          </>
        )}
      </div>
      <div className="asset-list-row__meta">
        {asset.duplicateCount > 0 ? <span className="pill pill--warning">Dup {asset.duplicateCount}</span> : null}
        {asset.rating ? <span className="pill">★ {asset.rating}</span> : null}
        {asset.tags.slice(0, 2).map((tag) => (
          <span key={tag} className="pill">
            #{tag}
          </span>
        ))}
        <span>{asset.reviewStatus}</span>
        {!compact ? <span>{asset.metadataStatus}</span> : null}
      </div>
    </div>
  )
}

function QueueStatusPanel({
  collapsed,
  scanStatus,
  scanFiles,
  mediaRunning,
  mediaQueued,
  mediaFailed,
  organizationRunning,
  organizationQueued,
  organizationFailed,
  etaSeconds,
  onOpenJobs,
}: {
  collapsed: boolean
  scanStatus: string
  scanFiles: number
  mediaRunning: number
  mediaQueued: number
  mediaFailed: number
  organizationRunning: number
  organizationQueued: number
  organizationFailed: number
  etaSeconds: number | null
  onOpenJobs: () => void
}) {
  const hasProblems = mediaFailed > 0 || organizationFailed > 0
  const hasWork = scanStatus === 'Running' || mediaRunning > 0 || mediaQueued > 0 || organizationRunning > 0 || organizationQueued > 0
  const statusLabel = hasProblems ? 'Attention' : hasWork ? 'Working' : 'Idle'

  if (collapsed) {
    return (
      <button
        type="button"
        className={`queue-status queue-status--collapsed ${hasProblems ? 'queue-status--warning' : ''}`}
        onClick={onOpenJobs}
        title={`${statusLabel}: scan ${scanStatus}, media ${mediaRunning}/${mediaQueued}, sort ${organizationRunning}/${organizationQueued}`}
        aria-label="Open job status"
      >
        <Activity aria-hidden="true" />
        {hasProblems ? <span className="queue-status__dot" /> : null}
      </button>
    )
  }

  return (
    <button
      type="button"
      className={`queue-status ${hasProblems ? 'queue-status--warning' : ''}`}
      onClick={onOpenJobs}
    >
      <span className="queue-status__header">
        <span>{statusLabel}</span>
        <span>{etaSeconds != null ? formatEta(etaSeconds) : scanStatus}</span>
      </span>
      <span className="queue-status__row">
        <span>Scan</span>
        <strong>{scanStatus === 'Running' ? `${formatCount(scanFiles)} files` : scanStatus}</strong>
      </span>
      <span className="queue-status__row">
        <span>Media</span>
        <strong>{formatCount(mediaRunning)} running / {formatCount(mediaQueued)} queued</strong>
      </span>
      <span className="queue-status__row">
        <span>Sort</span>
        <strong>{formatCount(organizationRunning)} running / {formatCount(organizationQueued)} queued</strong>
      </span>
      {hasProblems ? (
        <span className="queue-status__row queue-status__row--warning">
          <span>Failed</span>
          <strong>{formatCount(mediaFailed + organizationFailed)}</strong>
        </span>
      ) : null}
    </button>
  )
}

function SceneThumbnailStrip({
  thumbnails,
  busy,
  onMakePrimary,
  onTogglePin,
  onRegenerate,
  onCaptureCurrentFrame,
  canCaptureCurrentFrame,
}: {
  thumbnails: SceneThumbnail[]
  busy: boolean
  onMakePrimary: (thumbnailId: string) => void
  onTogglePin: (thumbnailId: string) => void
  onRegenerate: () => void
  onCaptureCurrentFrame: () => void
  canCaptureCurrentFrame: boolean
}) {
  const visibleThumbnails = [...thumbnails]
    .filter((thumbnail) => !thumbnail.isPrimary)
    .sort((left, right) => {
      if (left.pinned !== right.pinned) {
        return left.pinned ? -1 : 1
      }
      return (left.timeMs ?? Number.MAX_SAFE_INTEGER) - (right.timeMs ?? Number.MAX_SAFE_INTEGER)
    })

  return (
    <div className="thumbnail-strip-section">
      <div className="thumbnail-strip__header">
        <div>
          <span className="panel-kicker">THUMBNAILS</span>
          <p className="muted">Promote, pin, regenerate, or capture the current playback frame.</p>
        </div>
        <div className="thumbnail-strip__actions">
          <button
            type="button"
            className="secondary-button icon-only-button"
            onClick={onCaptureCurrentFrame}
            disabled={busy || !canCaptureCurrentFrame}
            aria-label="Generate thumbnail at current playback time"
            title="Generate thumbnail at current playback time"
          >
            <span className="button-icon">
              <Camera aria-hidden="true" />
            </span>
          </button>
          <button
            type="button"
            className="secondary-button icon-only-button"
            onClick={onRegenerate}
            disabled={busy}
            aria-label="Regenerate non-primary thumbnails"
            title="Regenerate non-primary thumbnails"
          >
            <span className="button-icon">
              <RefreshCw aria-hidden="true" />
            </span>
          </button>
        </div>
      </div>
      <div className="thumbnail-strip">
        {visibleThumbnails.map((thumbnail) => (
          <figure key={thumbnail.id} className="scene-thumb">
            <div className="scene-thumb__media">
              <button
                type="button"
                className="scene-thumb__button"
                onClick={() => onMakePrimary(thumbnail.id)}
                disabled={busy}
              >
                <img
                  src={resolveApiUrl(thumbnail.imageUrl) ?? undefined}
                  alt={thumbnail.id}
                  loading="lazy"
                />
              </button>
              <div className="scene-thumb__overlay">
                <button
                  type="button"
                  className="ghost-button ghost-button--overlay icon-only-button"
                  onClick={() => onMakePrimary(thumbnail.id)}
                  disabled={busy}
                  aria-label="Make primary thumbnail"
                  title="Make primary thumbnail"
                >
                  <span className="button-icon">
                    <Star aria-hidden="true" />
                  </span>
                </button>
                <button
                  type="button"
                  className={`ghost-button ghost-button--overlay icon-only-button ${thumbnail.pinned ? 'active' : ''}`}
                  onClick={() => onTogglePin(thumbnail.id)}
                  disabled={busy}
                  aria-label={thumbnail.pinned ? 'Unpin thumbnail' : 'Pin thumbnail'}
                  title={thumbnail.pinned ? 'Unpin thumbnail' : 'Pin thumbnail'}
                >
                  <span className="button-icon">
                    <Pin aria-hidden="true" />
                  </span>
                </button>
              </div>
            </div>
            <figcaption>
              <strong>{formatTimecode(thumbnail.timeMs)}</strong>
              <span>
                {thumbnail.source}
                {thumbnail.pinned ? ' / pinned' : ''}
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  )
}

function SidebarIcon({ name }: { name: 'overview' | 'analytics' | 'profiles' | 'inbox' | 'review' | 'storage' | 'jobs' | 'refresh' | 'scan' | 'media' | 'expand' | 'collapse' }) {
  switch (name) {
    case 'overview':
      return <LayoutDashboard aria-hidden="true" />
    case 'analytics':
      return <ChartColumnBig aria-hidden="true" />
    case 'profiles':
      return <UserCircle2 aria-hidden="true" />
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
  onClose,
  value,
  onChange,
  sourceOptions,
  tagOptions,
}: {
  title: string
  open: boolean
  onToggle: () => void
  onClose: () => void
  value: AssetListViewOptions
  onChange: (key: keyof AssetListViewOptions, nextValue: string) => void
  sourceOptions: string[]
  tagOptions: string[]
}) {
  const panelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    function handlePointerDown(event: MouseEvent) {
      if (panelRef.current?.contains(event.target as Node)) {
        return
      }
      onClose()
    }
    window.addEventListener('mousedown', handlePointerDown)
    return () => window.removeEventListener('mousedown', handlePointerDown)
  }, [open, onClose])

  return (
    <div className="view-options" ref={panelRef}>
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
            <select value={value.sort} onChange={(event) => onChange('sort', event.target.value)}>
              <option value="importedAtDesc">Newest first</option>
              <option value="importedAtAsc">Oldest first</option>
              <option value="lastPlayedDesc">Recently played</option>
              <option value="lastPlayedAsc">Least recently played</option>
              <option value="playCountDesc">Most played</option>
              <option value="playCountAsc">Least played</option>
              <option value="random">Random</option>
              <option value="ratingDesc">Favorite high to low</option>
              <option value="ratingAsc">Favorite low to high</option>
              <option value="fileSizeDesc">File size large to small</option>
              <option value="fileSizeAsc">File size small to large</option>
              <option value="titleAsc">Title A-Z</option>
              <option value="titleDesc">Title Z-A</option>
            </select>
            <select value={value.sourceName} onChange={(event) => onChange('sourceName', event.target.value)}>
              <option value="">Any source</option>
              {sourceOptions.map((sourceName) => (
                <option key={sourceName} value={sourceName}>
                  {sourceName}
                </option>
              ))}
            </select>
            <input
              list={`${title.replace(/\s+/g, '-').toLowerCase()}-tag-options`}
              value={value.tag}
              onChange={(event) => onChange('tag', event.target.value)}
              placeholder="Filter by tag"
            />
            <datalist id={`${title.replace(/\s+/g, '-').toLowerCase()}-tag-options`}>
              {tagOptions.map((tag) => (
                <option key={tag} value={tag} />
              ))}
            </datalist>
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
  const initialInboxLimit = loadSessionNumber(INBOX_PAGE_SIZE_KEY, 50)
  const initialReviewLimit = loadSessionNumber(REVIEW_PAGE_SIZE_KEY, 50)
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light'
    const stored = window.localStorage.getItem('ghiaccio-theme')
    return stored === 'dark' ? 'dark' : 'light'
  })
  const [section, setSection] = useState<Section>('overview')
  const [state, setState] = useState<LoadState>(() => ({
    ...initialState,
    inbox: { ...initialState.inbox, limit: initialInboxLimit },
    review: { ...initialState.review, limit: initialReviewLimit },
  }))
  const [loadedSections, setLoadedSections] = useState<SectionLoadState>({
    analytics: false,
    storage: false,
    inbox: false,
    review: false,
    jobs: false,
  })
  const [sectionLoading, setSectionLoading] = useState<SectionLoadingState>({
    analytics: false,
    storage: false,
    inbox: false,
    review: false,
    jobs: false,
  })
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [globalOverlay, setGlobalOverlay] = useState<GlobalOverlayState>({
    visible: false,
    title: '',
    detail: '',
  })
  const [tagSuggestions, setTagSuggestions] = useState<string[]>([])
  const [isStartingScan, setIsStartingScan] = useState(false)
  const [isStartingMedia, setIsStartingMedia] = useState(false)
  const [isStartingOrganization, setIsStartingOrganization] = useState(false)
  const [isInboxSubmitting, setIsInboxSubmitting] = useState(false)
  const [isReviewSubmitting, setIsReviewSubmitting] = useState(false)
  const [inboxViewOptions, setInboxViewOptions] = useState<AssetListViewOptions>(() =>
    loadInitialInboxViewOptions(),
  )
  const [reviewViewOptions, setReviewViewOptions] = useState<AssetListViewOptions>(() =>
    loadSessionJson(REVIEW_VIEW_OPTIONS_KEY, { ...defaultAssetListViewOptions(), reviewStatus: 'New' }),
  )
  const deferredInboxSearch = useDeferredValue(inboxViewOptions.search)
  const deferredReviewSearch = useDeferredValue(reviewViewOptions.search)
  const [isInboxViewOptionsOpen, setIsInboxViewOptionsOpen] = useState(false)
  const [isReviewViewOptionsOpen, setIsReviewViewOptionsOpen] = useState(false)
  const [inboxViewMode, setInboxViewMode] = useState<AssetViewMode>(() => loadSessionAssetViewMode(INBOX_VIEW_MODE_KEY, 'list'))
  const [reviewViewMode, setReviewViewMode] = useState<AssetViewMode>(() => loadSessionAssetViewMode(REVIEW_VIEW_MODE_KEY, 'list'))
  const [inboxThumbnailSize, setInboxThumbnailSize] = useState(() =>
    clampInboxThumbnailSize(loadSessionNumber(INBOX_THUMBNAIL_SIZE_KEY, 84)),
  )
  const [inboxRandomNonce, setInboxRandomNonce] = useState(0)
  const [reviewRandomNonce, setReviewRandomNonce] = useState(() =>
    loadSessionJson(REVIEW_VIEW_OPTIONS_KEY, { ...defaultAssetListViewOptions(), reviewStatus: 'New' }).sort === 'random'
      ? nextRandomSeed()
      : 0,
  )
  const [selectedInboxAssetId, setSelectedInboxAssetId] = useState<string | null>(null)
  const [selectedReviewAssetId, setSelectedReviewAssetId] = useState<string | null>(null)
  const [isInboxSelectionMode, setIsInboxSelectionMode] = useState(false)
  const [isReviewSelectionMode, setIsReviewSelectionMode] = useState(false)
  const [selectedInboxAssetIds, setSelectedInboxAssetIds] = useState<Set<string>>(new Set())
  const [selectedReviewAssetIds, setSelectedReviewAssetIds] = useState<Set<string>>(new Set())
  const [inboxSelectionPanel, setInboxSelectionPanel] = useState<SelectionToolPanel>('tags')
  const [reviewSelectionPanel, setReviewSelectionPanel] = useState<SelectionToolPanel>('tags')
  const [bulkInboxTags, setBulkInboxTags] = useState('')
  const [bulkReviewTags, setBulkReviewTags] = useState('')
  const [bulkInboxAction, setBulkInboxAction] = useState<BulkAssetAction>('')
  const [bulkReviewAction, setBulkReviewAction] = useState<BulkAssetAction>('')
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
  const [storageAliasAnalysis, setStorageAliasAnalysis] = useState<StorageAliasAnalysisResponse | null>(null)
  const [isRunningStorageAliasAnalysis, setIsRunningStorageAliasAnalysis] = useState(false)
  const [applyingStorageAliasKey, setApplyingStorageAliasKey] = useState<string | null>(null)
  const [profileCreateDialog, setProfileCreateDialog] = useState<ProfileCreateDialogState>({
    open: false,
    label: '',
    mode: 'empty',
    sourceProfileId: '',
    estimate: null,
    estimating: false,
    submitting: false,
  })
  const [profilePasscodeDialog, setProfilePasscodeDialog] = useState<ProfilePasscodeDialogState>({
    open: false,
    mode: 'set',
    profileId: '',
    profileLabel: '',
    passcode: '',
    confirmPasscode: '',
    currentPasscode: '',
    submitting: false,
  })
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
  const [uploadTargetRootId, setUploadTargetRootId] = useState<string>('')
  const [uploadFiles, setUploadFiles] = useState<File[]>([])
  const [isUploadingFiles, setIsUploadingFiles] = useState(false)
  const [runtimeSettingsForm, setRuntimeSettingsForm] = useState({
    scanConcurrency: 1,
    mediaConcurrency: 2,
  })
  const refreshInFlightRef = useRef(false)
  const inboxAbortControllerRef = useRef<AbortController | null>(null)
  const inboxRequestIdRef = useRef(0)
  const inboxRequestKeyRef = useRef<string | null>(null)
  const reviewAbortControllerRef = useRef<AbortController | null>(null)
  const reviewRequestIdRef = useRef(0)
  const reviewRequestKeyRef = useRef<string | null>(null)
  const inboxSplitViewRef = useRef<HTMLDivElement | null>(null)
  const reviewSplitViewRef = useRef<HTMLDivElement | null>(null)
  const inboxListRef = useRef<HTMLDivElement | null>(null)
  const reviewListRef = useRef<HTMLDivElement | null>(null)
  const uploadInputRef = useRef<HTMLInputElement | null>(null)
  const [inboxListHeight, setInboxListHeight] = useState<number | null>(null)
  const [reviewListHeight, setReviewListHeight] = useState<number | null>(null)
  const [currentInboxPreviewSeconds, setCurrentInboxPreviewSeconds] = useState(0)
  const [currentReviewPreviewSeconds, setCurrentReviewPreviewSeconds] = useState(0)
  const sourceOptions = Array.from(
    new Set(
      [
        ...(state.storage?.storageRoots ?? []).map((root) => root.name.trim()),
        ...state.inbox.assets.map((asset) => asset.sourceName?.trim() ?? ''),
        ...state.review.assets.map((asset) => asset.sourceName?.trim() ?? ''),
      ].filter(Boolean),
    ),
  ).sort((left, right) => left.localeCompare(right, 'ja'))
  const tagOptions = Array.from(
    new Set([
      ...tagSuggestions,
      ...state.inbox.assets.flatMap((asset) => asset.tags ?? []),
      ...state.review.assets.flatMap((asset) => asset.tags ?? []),
    ].filter(Boolean)),
  ).sort((left, right) => left.localeCompare(right, 'ja'))
  const uploadableRoots = (state.storage?.storageRoots ?? []).filter(
    (root) => root.role === 'InboxSource' && root.writable,
  )

  function estimateGridColumns(container: HTMLDivElement | null) {
    if (!container) return 1
    const width = container.clientWidth
    return Math.max(1, Math.floor((width + 12) / (240 + 12)))
  }

  function moveInboxSelection(direction: 'left' | 'right' | 'up' | 'down') {
    if (state.inbox.assets.length === 0) return
    const currentIndex = Math.max(
      0,
      state.inbox.assets.findIndex((asset) => asset.id === selectedInboxAssetId),
    )
    const columns = inboxViewMode === 'grid' ? estimateGridColumns(inboxListRef.current) : 1
    let nextIndex = currentIndex
    if (direction === 'left') nextIndex = currentIndex - 1
    if (direction === 'right') nextIndex = currentIndex + 1
    if (direction === 'up') nextIndex = currentIndex - columns
    if (direction === 'down') nextIndex = currentIndex + columns
    nextIndex = Math.max(0, Math.min(state.inbox.assets.length - 1, nextIndex))
    setSelectedInboxAssetId(state.inbox.assets[nextIndex].id)
    setIsInboxDetailOpen(true)
  }

  function moveReviewSelection(direction: 'left' | 'right' | 'up' | 'down') {
    if (state.review.assets.length === 0) return
    const currentIndex = Math.max(
      0,
      state.review.assets.findIndex((asset) => asset.id === selectedReviewAssetId),
    )
    const columns = reviewViewMode === 'grid' ? estimateGridColumns(reviewListRef.current) : 1
    let nextIndex = currentIndex
    if (direction === 'left') nextIndex = currentIndex - 1
    if (direction === 'right') nextIndex = currentIndex + 1
    if (direction === 'up') nextIndex = currentIndex - columns
    if (direction === 'down') nextIndex = currentIndex + columns
    nextIndex = Math.max(0, Math.min(state.review.assets.length - 1, nextIndex))
    setSelectedReviewAssetId(state.review.assets[nextIndex].id)
    setIsReviewDetailOpen(true)
  }

  function handleInboxListKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      moveInboxSelection('left')
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      moveInboxSelection('right')
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveInboxSelection('up')
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveInboxSelection('down')
    }
  }

  function handleReviewListKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      moveReviewSelection('left')
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      moveReviewSelection('right')
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveReviewSelection('up')
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveReviewSelection('down')
    }
  }

  async function refreshHealthAndVersion(config: { silent?: boolean } = {}) {
    const { silent = false } = config
    if (!silent) {
      setError(null)
    }
    try {
      const [health, version] = await Promise.allSettled([api.health(), api.version()])
      setState((current) => ({
        ...current,
        health: health.status === 'fulfilled' ? health.value : current.health,
        version: version.status === 'fulfilled' ? version.value : current.version,
      }))
      const firstError = [health, version].find((result) => result.status === 'rejected')
      if (!silent && firstError?.status === 'rejected') {
        setError(firstError.reason instanceof Error ? firstError.reason.message : String(firstError.reason))
      }
    } catch (nextError) {
      if (!silent) {
        setError(nextError instanceof Error ? nextError.message : String(nextError))
      }
    }
  }

  async function refreshDashboard(config: { silent?: boolean } = {}) {
    const { silent = false } = config
    if (!silent) {
      setError(null)
    }
    try {
      const dashboard = await api.dashboard()
      setState((current) => ({ ...current, dashboard }))
    } catch (nextError) {
      if (!silent) {
        setError(nextError instanceof Error ? nextError.message : String(nextError))
      }
    }
  }

  async function refreshProfiles(config: { silent?: boolean } = {}) {
    const { silent = false } = config
    if (!silent) {
      setError(null)
    }
    try {
      const profiles = await loadProfilesSafely()
      setState((current) => ({ ...current, profiles: profiles ?? current.profiles }))
    } catch (nextError) {
      if (!silent) {
        setError(nextError instanceof Error ? nextError.message : String(nextError))
      }
    }
  }

  async function refreshCore(config: { silent?: boolean; includeProfiles?: boolean } = {}) {
    const { silent = false, includeProfiles = true } = config
    if (refreshInFlightRef.current) {
      return
    }
    refreshInFlightRef.current = true
    if (!silent) {
      setIsRefreshing(true)
      setError(null)
    }
    try {
      await Promise.all([
        refreshHealthAndVersion({ silent: true }),
        refreshDashboard({ silent: true }),
        includeProfiles ? refreshProfiles({ silent: true }) : Promise.resolve(),
      ])
    } catch (nextError) {
      if (!silent) {
        setError(nextError instanceof Error ? nextError.message : String(nextError))
      }
    } finally {
      refreshInFlightRef.current = false
      if (!silent) {
        setIsRefreshing(false)
      }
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

  async function submitUploadFiles() {
    if (uploadFiles.length === 0) return
    setIsUploadingFiles(true)
    setError(null)
    try {
      const result = await api.uploadFiles(uploadFiles, uploadTargetRootId || null)
      setMessage(result.message)
      setUploadFiles([])
      if (uploadInputRef.current) {
        uploadInputRef.current.value = ''
      }
      await Promise.all([refreshDashboard(), loadStorage(), loadInbox(0, state.inbox.limit)])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsUploadingFiles(false)
    }
  }

  async function runStorageAliasAnalysis() {
    setIsRunningStorageAliasAnalysis(true)
    setError(null)
    try {
      const analysis = await api.storageAliasAnalysis()
      setStorageAliasAnalysis(analysis)
      setMessage(
        analysis.candidates.length
          ? `Found ${formatCount(analysis.candidates.length)} storage overlap candidate pairs`
          : 'No high-overlap storage root pairs found',
      )
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsRunningStorageAliasAnalysis(false)
    }
  }

  async function applyStorageAliasRemediation(candidate: StorageAliasCandidate) {
    const confirmed = window.confirm(
      [
        `Apply the suggested fix to ${candidate.recommendedDisableRootName}?`,
        '',
        `Keep root: ${candidate.recommendedKeepRootName}`,
        `Disable watch root: ${candidate.recommendedDisableRootName}`,
        `Estimated overlap: ${formatBytes(candidate.overlapBytesEstimate)}`,
        '',
        'This will merge duplicate metadata into the keep root, soft-delete duplicate assets that were merged, and remove Inbox watch folders from the disable root.',
        'Files on disk are not deleted by this action.',
      ].join('\n'),
    )
    if (!confirmed) return

    const key = `${candidate.rootAId}:${candidate.rootBId}`
    setApplyingStorageAliasKey(key)
    setError(null)
    try {
      const result = await api.applyStorageAliasRemediation({
        keepRootId: candidate.recommendedKeepRootId,
        disableRootId: candidate.recommendedDisableRootId,
      })
      setMessage(result.message)
      await Promise.all([loadStorage(), runStorageAliasAnalysis(), refreshDashboard()])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setApplyingStorageAliasKey(null)
    }
  }

  async function loadAnalytics() {
    setSectionLoading((current) => ({ ...current, analytics: true }))
    try {
      const analytics = await api.analytics()
      setState((current) => ({ ...current, analytics }))
      setLoadedSections((current) => ({ ...current, analytics: true }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setSectionLoading((current) => ({ ...current, analytics: false }))
    }
  }

  function openProfilePasscodeDialog(
    mode: ProfilePasscodeDialogState['mode'],
    profileId: string,
    profileLabel: string,
  ) {
    setProfilePasscodeDialog({
      open: true,
      mode,
      profileId,
      profileLabel,
      passcode: '',
      confirmPasscode: '',
      currentPasscode: '',
      submitting: false,
    })
  }

  function closeProfilePasscodeDialog() {
    setProfilePasscodeDialog((current) => ({
      ...current,
      open: false,
      passcode: '',
      confirmPasscode: '',
      currentPasscode: '',
      submitting: false,
    }))
  }

  async function switchProfile(profileId: string, passcode?: string) {
    if (!profileId || profileId === activeProfileId) {
      return
    }
    setIsRefreshing(true)
    setError(null)
    try {
      const result = await api.switchProfile(profileId, passcode)
      setMessage(result.message)
      const nextInboxDefaults = defaultAssetListViewOptions()
      const nextReviewDefaults = { ...defaultAssetListViewOptions(), reviewStatus: 'New' }
      setSelectedInboxAssetId(null)
      setSelectedReviewAssetId(null)
      setSelectedAssetDetail(null)
      setSelectedReviewAssetDetail(null)
      setSelectedInboxAssetIds(new Set())
      setSelectedReviewAssetIds(new Set())
      setInboxViewOptions(nextInboxDefaults)
      setReviewViewOptions(nextReviewDefaults)
      setInboxRandomNonce(0)
      setReviewRandomNonce(0)
      setStorageAliasAnalysis(null)
      setBulkInboxTags('')
      setBulkReviewTags('')
      setBulkInboxAction('')
      setBulkReviewAction('')
      setState((current) => ({
        ...current,
        dashboard: null,
        analytics: null,
        storage: null,
        inbox: { ...current.inbox, total: 0, offset: 0, assets: [] },
        review: { ...current.review, total: 0, offset: 0, assets: [] },
        jobs: null,
      }))
      setLoadedSections({ analytics: false, storage: false, inbox: false, review: false, jobs: false })
      await refreshCurrentSection()
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : String(nextError)
      if (message.includes('profile is locked')) {
        const targetProfile = state.profiles?.profiles.find((profile) => profile.id === profileId)
        openProfilePasscodeDialog('unlock', profileId, targetProfile?.label ?? profileId)
      } else {
        setError(message)
      }
    } finally {
      setIsRefreshing(false)
    }
  }

  function openCreateProfileDialog() {
    const fallbackSourceProfileId = state.profiles?.currentProfileId ?? state.health?.currentProfileId ?? 'default'
    setProfileCreateDialog({
      open: true,
      label: '',
      mode: 'empty',
      sourceProfileId: fallbackSourceProfileId,
      estimate: null,
      estimating: false,
      submitting: false,
    })
  }

  function closeCreateProfileDialog() {
    setProfileCreateDialog((current) => ({ ...current, open: false }))
  }

  async function loadProfileCopyEstimate(sourceProfileId: string) {
    if (!sourceProfileId) return
    setProfileCreateDialog((current) => ({ ...current, estimating: true, estimate: null }))
    setError(null)
    try {
      const estimate = await api.estimateProfileCopy(sourceProfileId)
      setProfileCreateDialog((current) => ({ ...current, estimate, estimating: false }))
    } catch (nextError) {
      setProfileCreateDialog((current) => ({ ...current, estimating: false, estimate: null }))
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    }
  }

  async function createProfile() {
    const label = profileCreateDialog.label.trim()
    if (!label) {
      setError('Profile label is required')
      return
    }
    const copyFromProfileId =
      profileCreateDialog.mode === 'copy' ? profileCreateDialog.sourceProfileId.trim() || undefined : undefined
    if (profileCreateDialog.mode === 'copy' && !copyFromProfileId) {
      setError('Copy source profile is required')
      return
    }
    setProfileCreateDialog((current) => ({ ...current, submitting: true }))
    setIsRefreshing(true)
    setError(null)
    if (copyFromProfileId) {
      setGlobalOverlay({
        visible: true,
        title: 'Copying profile',
        detail: 'The app is locked until the profile copy finishes. Do not close the window.',
      })
    }
    try {
      const profiles = await api.createProfile({ label, copyFromProfileId })
      setState((current) => ({ ...current, profiles }))
      setMessage(copyFromProfileId ? `Created profile ${label} from ${copyFromProfileId}` : `Created profile ${label}`)
      closeCreateProfileDialog()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setGlobalOverlay({ visible: false, title: '', detail: '' })
      setProfileCreateDialog((current) => ({ ...current, submitting: false }))
      setIsRefreshing(false)
    }
  }

  async function submitProfilePasscodeDialog() {
    const profileId = profilePasscodeDialog.profileId
    if (!profileId) {
      return
    }

    const passcode = profilePasscodeDialog.passcode.trim()
    const confirmPasscode = profilePasscodeDialog.confirmPasscode.trim()
    const currentPasscode = profilePasscodeDialog.currentPasscode.trim()
    const mode = profilePasscodeDialog.mode

    if (mode === 'unlock') {
      if (!passcode) {
        setError('Passcode is required')
        return
      }
    } else if (mode === 'remove') {
      if (!currentPasscode) {
        setError('Current passcode is required')
        return
      }
    } else {
      if (passcode.length < 4) {
        setError('Passcode must be at least 4 characters')
        return
      }
      if (passcode !== confirmPasscode) {
        setError('Passcode confirmation does not match')
        return
      }
      if (mode === 'change' && !currentPasscode) {
        setError('Current passcode is required')
        return
      }
    }

    setProfilePasscodeDialog((current) => ({ ...current, submitting: true }))
    setError(null)
    try {
      if (mode === 'unlock') {
        await switchProfile(profileId, passcode)
      } else if (mode === 'remove') {
        const profiles = await api.removeProfileLock(profileId, { currentPasscode })
        setState((current) => ({ ...current, profiles }))
        setMessage(`Removed passcode lock from ${profilePasscodeDialog.profileLabel}`)
      } else {
        const profiles = await api.setProfileLock(profileId, {
          passcode,
          currentPasscode: mode === 'change' ? currentPasscode : undefined,
        })
        setState((current) => ({ ...current, profiles }))
        setMessage(
          mode === 'change'
            ? `Updated passcode lock for ${profilePasscodeDialog.profileLabel}`
            : `Locked ${profilePasscodeDialog.profileLabel} with a passcode`,
        )
      }
      closeProfilePasscodeDialog()
      await refreshProfiles()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
      setProfilePasscodeDialog((current) => ({ ...current, submitting: false }))
    }
  }

  async function loadInbox(
    offset = state.inbox.offset,
    limit = state.inbox.limit,
    options: AssetListViewOptions = { ...inboxViewOptions, search: deferredInboxSearch },
    config: { force?: boolean; randomNonce?: number; resetScroll?: boolean } = {},
  ) {
    const randomNonce = config.randomNonce ?? inboxRandomNonce
    const requestKey = JSON.stringify({
      offset,
      limit,
      ...options,
      randomNonce: options.sort === 'random' ? randomNonce : 0,
    })
    if (!config.force && inboxRequestKeyRef.current === requestKey) {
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
          randomSeed: options.sort === 'random' ? randomNonce : undefined,
          sourceName: options.sourceName || undefined,
          tag: options.tag.trim() || undefined,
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
      if (config.resetScroll) {
        resetAssetListScroll(inboxListRef.current)
      }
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
    config: { force?: boolean; randomNonce?: number; resetScroll?: boolean } = {},
  ) {
    const randomNonce = config.randomNonce ?? reviewRandomNonce
    const requestKey = JSON.stringify({
      offset,
      limit,
      ...options,
      randomNonce: options.sort === 'random' ? randomNonce : 0,
    })
    if (!config.force && reviewRequestKeyRef.current === requestKey) {
      return
    }
    reviewRequestKeyRef.current = requestKey
    reviewAbortControllerRef.current?.abort()
    const controller = new AbortController()
    reviewAbortControllerRef.current = controller
    const requestId = ++reviewRequestIdRef.current
    setSectionLoading((current) => ({ ...current, review: true }))
    try {
      const review = await api.reviewQueue({
        offset,
        limit,
        search: options.search.trim() || undefined,
        sort: options.sort,
        randomSeed: options.sort === 'random' ? randomNonce : undefined,
        sourceName: options.sourceName || undefined,
        tag: options.tag.trim() || undefined,
        reviewStatus: options.reviewStatus || undefined,
        metadataStatus: options.metadataStatus || undefined,
        thumbnailStatus: options.thumbnailStatus || undefined,
        mediaHealthStatus: options.mediaHealthStatus || undefined,
      }, { signal: controller.signal })
      if (requestId !== reviewRequestIdRef.current) {
        return
      }
      setState((current) => ({ ...current, review }))
      setLoadedSections((current) => ({ ...current, review: true }))
      if (config.resetScroll) {
        resetAssetListScroll(reviewListRef.current)
      }
    } catch (nextError) {
      if (controller.signal.aborted) {
        return
      }
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      if (requestId === reviewRequestIdRef.current) {
        reviewRequestKeyRef.current = null
        setSectionLoading((current) => ({ ...current, review: false }))
      }
    }
  }

  async function loadJobs(config: { silent?: boolean } = {}) {
    const { silent = false } = config
    if (!silent) {
      setSectionLoading((current) => ({ ...current, jobs: true }))
    }
    try {
      const jobs = await api.jobs()
      setState((current) => ({ ...current, jobs }))
      setLoadedSections((current) => ({ ...current, jobs: true }))
    } catch (nextError) {
      if (!silent) {
        setError(nextError instanceof Error ? nextError.message : String(nextError))
      }
    } finally {
      if (!silent) {
        setSectionLoading((current) => ({ ...current, jobs: false }))
      }
    }
  }

  async function refreshLivePanels() {
    await Promise.all([
      refreshHealthAndVersion({ silent: true }),
      refreshDashboard({ silent: true }),
      section === 'jobs' || hasActiveWork ? loadJobs({ silent: true }) : Promise.resolve(),
    ])
  }

  async function refreshCurrentSection() {
    switch (section) {
      case 'overview':
        await Promise.all([refreshHealthAndVersion(), refreshDashboard()])
        return
      case 'analytics':
        await Promise.all([refreshHealthAndVersion(), refreshDashboard(), loadAnalytics()])
        return
      case 'profiles':
        await Promise.all([refreshHealthAndVersion(), refreshProfiles()])
        return
      case 'storage':
        await Promise.all([refreshHealthAndVersion(), refreshDashboard(), loadStorage()])
        return
      case 'inbox':
        await Promise.all([refreshHealthAndVersion(), refreshDashboard(), loadInbox()])
        return
      case 'review':
        await Promise.all([
          refreshHealthAndVersion(),
          refreshDashboard(),
          loadedSections.storage ? Promise.resolve() : loadStorage(),
          loadReview(),
        ])
        return
      case 'jobs':
        await Promise.all([refreshHealthAndVersion(), refreshDashboard(), loadJobs()])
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
  const activeProfileId = state.profiles?.currentProfileId ?? state.health?.currentProfileId ?? 'default'
  const activeProfile =
    state.profiles?.profiles.find((profile) => profile.id === activeProfileId) ?? null
  const inputRoots = (state.storage?.storageRoots ?? []).filter((root) => root.role === 'InboxSource')
  const inboxCompactThumbHeight = Math.round((inboxThumbnailSize * 52) / 84)
  const inboxRegularThumbWidth = Math.round((inboxThumbnailSize * 92) / 84)
  const inboxRegularThumbHeight = Math.round((inboxThumbnailSize * 56) / 84)
  const inboxThumbStackStep = Math.round((inboxThumbnailSize * 24) / 84)
  const inboxListThumbWidth = inboxThumbnailSize + inboxThumbStackStep * 5 + 16
  const inboxGridMinWidth = Math.max(220, Math.round((240 * inboxThumbnailSize) / 84))
  const inboxAssetListStyle = {
    '--asset-thumb-width': `${inboxRegularThumbWidth}px`,
    '--asset-thumb-height': `${inboxRegularThumbHeight}px`,
    '--asset-thumb-compact-width': `${inboxThumbnailSize}px`,
    '--asset-thumb-compact-height': `${inboxCompactThumbHeight}px`,
    '--asset-list-thumb-column-width': `${inboxListThumbWidth}px`,
    '--asset-thumb-stack-step': `${inboxThumbStackStep}px`,
    '--asset-grid-min-width': `${inboxGridMinWidth}px`,
  } as CSSProperties
  const activeFolderSelectionCount = includeRootSelection ? 1 : folderSelection.size
  const scanStatus = state.dashboard?.scanSummary.status ?? 'Idle'
  const isScanRunning = scanStatus === 'Running'
  const organizationRunningCount = state.dashboard?.organizationSummary?.running ?? 0
  const organizationQueuedCount = state.dashboard?.organizationSummary?.queued ?? 0
  const organizationFailedCount = state.dashboard?.organizationSummary?.failed ?? 0
  const isOrganizationRunning = organizationRunningCount > 0
  const mediaRunningCount = state.dashboard?.mediaSummary.running ?? 0
  const mediaQueuedCount = state.dashboard?.mediaSummary.queued ?? 0
  const mediaSucceededCount = state.dashboard?.mediaSummary.succeeded ?? 0
  const mediaFailedCount = state.dashboard?.mediaSummary.failed ?? 0
  const isMediaRunning = mediaRunningCount > 0
  const hasActiveWork = isScanRunning || isMediaRunning || isOrganizationRunning
  const headerActivityLabel = isScanRunning
    ? 'Scan running'
    : isOrganizationRunning
      ? `Sorting ${organizationRunningCount}`
      : isMediaRunning
        ? `Media ${mediaRunningCount}`
        : 'Idle'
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
    void api
      .tags()
      .then((response) => setTagSuggestions(response.tags))
      .catch(() => {})
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    window.localStorage.setItem('ghiaccio-theme', theme)
  }, [theme])

  useEffect(() => {
    window.sessionStorage.setItem(INBOX_VIEW_OPTIONS_KEY, JSON.stringify(inboxViewOptions))
    if (inboxViewOptions.sort !== 'random') {
      window.localStorage.setItem(INBOX_LAST_SORT_KEY, inboxViewOptions.sort)
    }
  }, [inboxViewOptions])

  useEffect(() => {
    window.sessionStorage.setItem(REVIEW_VIEW_OPTIONS_KEY, JSON.stringify(reviewViewOptions))
  }, [reviewViewOptions])

  useEffect(() => {
    window.sessionStorage.setItem(INBOX_VIEW_MODE_KEY, inboxViewMode)
  }, [inboxViewMode])

  useEffect(() => {
    window.sessionStorage.setItem(REVIEW_VIEW_MODE_KEY, reviewViewMode)
  }, [reviewViewMode])

  useEffect(() => {
    window.sessionStorage.setItem(INBOX_PAGE_SIZE_KEY, String(state.inbox.limit))
  }, [state.inbox.limit])

  useEffect(() => {
    window.sessionStorage.setItem(INBOX_THUMBNAIL_SIZE_KEY, String(inboxThumbnailSize))
  }, [inboxThumbnailSize])

  useEffect(() => {
    window.sessionStorage.setItem(REVIEW_PAGE_SIZE_KEY, String(state.review.limit))
  }, [state.review.limit])

  useEffect(() => {
    return () => inboxAbortControllerRef.current?.abort()
  }, [])

  useEffect(() => {
    return () => reviewAbortControllerRef.current?.abort()
  }, [])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return
      }
      setIsInboxViewOptionsOpen(false)
      setIsReviewViewOptionsOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  useEffect(() => {
    if (!(isStartingScan || isStartingMedia || isStartingOrganization || hasActiveWork || section === 'jobs' || section === 'overview')) {
      return
    }
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') {
        return
      }
      void refreshLivePanels()
    }, 4000)
    return () => window.clearInterval(interval)
  }, [hasActiveWork, isStartingMedia, isStartingOrganization, isStartingScan, section])

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState !== 'visible') {
        return
      }
      void refreshCurrentSection()
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [section, loadedSections, state.inbox.limit, state.review.limit])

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
    if (section === 'analytics' && !loadedSections.analytics) {
      void loadAnalytics()
      return
    }
    if (section === 'storage' && !loadedSections.storage) {
      void loadStorage()
      return
    }
    if (section === 'inbox' && !loadedSections.inbox) {
      if (!loadedSections.storage) {
        void loadStorage()
      }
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
  }, [deferredInboxSearch, deferredReviewSearch, inboxViewOptions, reviewViewOptions, inboxRandomNonce, reviewRandomNonce, loadedSections, section, state.inbox.limit, state.review.limit])

  useEffect(() => {
    if (section !== 'inbox' || !loadedSections.inbox) {
      return
    }
    const timeout = window.setTimeout(() => {
      setSelectedInboxAssetId(null)
      setSelectedAssetDetail(null)
      void loadInbox(0, state.inbox.limit, undefined, { resetScroll: true })
    }, 250)
    return () => window.clearTimeout(timeout)
  }, [
    deferredInboxSearch,
    inboxViewOptions.sort,
    inboxViewOptions.sourceName,
    inboxViewOptions.tag,
    inboxViewOptions.reviewStatus,
    inboxViewOptions.metadataStatus,
    inboxViewOptions.thumbnailStatus,
    inboxViewOptions.mediaHealthStatus,
    inboxRandomNonce,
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
      void loadReview(0, state.review.limit, undefined, { resetScroll: true })
    }, 250)
    return () => window.clearTimeout(timeout)
  }, [
    deferredReviewSearch,
    reviewViewOptions.sort,
    reviewViewOptions.sourceName,
    reviewViewOptions.tag,
    reviewViewOptions.reviewStatus,
    reviewViewOptions.metadataStatus,
    reviewViewOptions.thumbnailStatus,
    reviewViewOptions.mediaHealthStatus,
    reviewRandomNonce,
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
    setSelectedInboxAssetIds((current) => {
      const visibleIds = new Set(state.inbox.assets.map((asset) => asset.id))
      return new Set(Array.from(current).filter((id) => visibleIds.has(id)))
    })
  }, [state.inbox.assets])

  useEffect(() => {
    if (!isInboxSelectionMode) {
      setSelectedInboxAssetIds(new Set())
    }
  }, [isInboxSelectionMode])

  useEffect(() => {
    if (selectedInboxAssetId) {
      setIsInboxDetailOpen(true)
    }
  }, [selectedInboxAssetId])

  useEffect(() => {
    if (!isResizingInboxDetail) {
      return
    }

    function handlePointerMove(event: PointerEvent) {
      const container = inboxSplitViewRef.current
      if (!container) {
        return
      }
      const rect = container.getBoundingClientRect()
      const nextWidth = Math.round(rect.right - event.clientX - 9)
      const maxWidth = Math.max(420, Math.min(920, rect.width - 320))
      setInboxDetailWidth(Math.min(maxWidth, Math.max(360, nextWidth)))
    }

    function handlePointerUp() {
      setIsResizingInboxDetail(false)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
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
    setSelectedReviewAssetIds((current) => {
      const visibleIds = new Set(state.review.assets.map((asset) => asset.id))
      return new Set(Array.from(current).filter((id) => visibleIds.has(id)))
    })
  }, [state.review.assets])

  useEffect(() => {
    if (!isReviewSelectionMode) {
      setSelectedReviewAssetIds(new Set())
    }
  }, [isReviewSelectionMode])

  useEffect(() => {
    if (selectedReviewAssetId) {
      setIsReviewDetailOpen(true)
    }
  }, [selectedReviewAssetId])

  useEffect(() => {
    if (!isResizingReviewDetail) {
      return
    }

    function handlePointerMove(event: PointerEvent) {
      const container = reviewSplitViewRef.current
      if (!container) {
        return
      }
      const rect = container.getBoundingClientRect()
      const nextWidth = Math.round(rect.right - event.clientX - 9)
      const maxWidth = Math.max(420, Math.min(920, rect.width - 320))
      setReviewDetailWidth(Math.min(maxWidth, Math.max(360, nextWidth)))
    }

    function handlePointerUp() {
      setIsResizingReviewDetail(false)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
  }, [isResizingReviewDetail])

  useEffect(() => {
    if (!isInboxDetailOpen) {
      setInboxListHeight(null)
      return
    }
    const container = inboxSplitViewRef.current
    const detailPanel = container?.querySelector('.asset-detail-panel--drawer') as HTMLElement | null
    if (!detailPanel) {
      setInboxListHeight(420)
      return
    }
    const updateHeight = () => setInboxListHeight(Math.max(420, Math.round(detailPanel.getBoundingClientRect().height)))
    updateHeight()
    const observer = new ResizeObserver(updateHeight)
    observer.observe(detailPanel)
    return () => observer.disconnect()
  }, [isInboxDetailOpen, selectedAssetDetail, inboxDetailWidth])

  useEffect(() => {
    if (!isReviewDetailOpen) {
      setReviewListHeight(null)
      return
    }
    const container = reviewSplitViewRef.current
    const detailPanel = container?.querySelector('.asset-detail-panel--drawer') as HTMLElement | null
    if (!detailPanel) {
      setReviewListHeight(420)
      return
    }
    const updateHeight = () => setReviewListHeight(Math.max(420, Math.round(detailPanel.getBoundingClientRect().height)))
    updateHeight()
    const observer = new ResizeObserver(updateHeight)
    observer.observe(detailPanel)
    return () => observer.disconnect()
  }, [isReviewDetailOpen, selectedReviewAssetDetail, reviewDetailWidth])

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

  useEffect(() => {
    if (!profileCreateDialog.open || profileCreateDialog.mode !== 'copy' || !profileCreateDialog.sourceProfileId) {
      return
    }
    void loadProfileCopyEstimate(profileCreateDialog.sourceProfileId)
  }, [profileCreateDialog.open, profileCreateDialog.mode, profileCreateDialog.sourceProfileId])

  function previewUrlsFromDetail(detail: AssetDetailResponse) {
    return detail.sceneThumbnails.slice(0, 6).map((thumbnail) => thumbnail.imageUrl)
  }

  function patchInboxAsset(assetId: string, updater: (asset: InboxAsset) => InboxAsset) {
    setState((current) => ({
      ...current,
      inbox: {
        ...current.inbox,
        assets: current.inbox.assets.map((asset) => (asset.id === assetId ? updater(asset) : asset)),
      },
    }))
  }

  function patchReviewAsset(assetId: string, updater: (asset: InboxAsset) => InboxAsset) {
    setState((current) => ({
      ...current,
      review: {
        ...current.review,
        assets: current.review.assets.map((asset) => (asset.id === assetId ? updater(asset) : asset)),
      },
    }))
  }

  function removeInboxAssetsFromState(assetIds: string[]) {
    const removedIds = new Set(assetIds)
    setState((current) => {
      const removedCount = current.inbox.assets.filter((asset) => removedIds.has(asset.id)).length
      return {
        ...current,
        inbox: {
          ...current.inbox,
          total: Math.max(0, current.inbox.total - removedCount),
          assets: current.inbox.assets.filter((asset) => !removedIds.has(asset.id)),
        },
      }
    })
  }

  function removeReviewAssetsFromState(assetIds: string[]) {
    const removedIds = new Set(assetIds)
    setState((current) => {
      const removedCount = current.review.assets.filter((asset) => removedIds.has(asset.id)).length
      return {
        ...current,
        review: {
          ...current.review,
          total: Math.max(0, current.review.total - removedCount),
          assets: current.review.assets.filter((asset) => !removedIds.has(asset.id)),
        },
      }
    })
  }

  function patchInboxAssetsTags(assetIds: string[], tags: string[]) {
    const updatedIds = new Set(assetIds)
    setState((current) => ({
      ...current,
      inbox: {
        ...current.inbox,
        assets: current.inbox.assets.map((asset) =>
          updatedIds.has(asset.id)
            ? {
                ...asset,
                tags: Array.from(new Set([...asset.tags, ...tags])).sort((left, right) => left.localeCompare(right, 'ja')),
              }
            : asset,
        ),
      },
    }))
  }

  function patchReviewAssetsTags(assetIds: string[], tags: string[]) {
    const updatedIds = new Set(assetIds)
    setState((current) => ({
      ...current,
      review: {
        ...current.review,
        assets: current.review.assets.map((asset) =>
          updatedIds.has(asset.id)
            ? {
                ...asset,
                tags: Array.from(new Set([...asset.tags, ...tags])).sort((left, right) => left.localeCompare(right, 'ja')),
              }
            : asset,
        ),
      },
    }))
  }

  function patchInboxAssets(assetIds: string[], updater: (asset: InboxAsset) => InboxAsset) {
    const updatedIds = new Set(assetIds)
    setState((current) => ({
      ...current,
      inbox: {
        ...current.inbox,
        assets: current.inbox.assets.map((asset) => (updatedIds.has(asset.id) ? updater(asset) : asset)),
      },
    }))
  }

  function patchReviewAssets(assetIds: string[], updater: (asset: InboxAsset) => InboxAsset) {
    const updatedIds = new Set(assetIds)
    setState((current) => ({
      ...current,
      review: {
        ...current.review,
        assets: current.review.assets.map((asset) => (updatedIds.has(asset.id) ? updater(asset) : asset)),
      },
    }))
  }

  async function withGlobalOverlay<T>(title: string, detail: string, task: () => Promise<T>) {
    setGlobalOverlay({ visible: true, title, detail })
    try {
      return await task()
    } finally {
      setGlobalOverlay({ visible: false, title: '', detail: '' })
    }
  }

  async function startScan() {
    setIsStartingScan(true)
    try {
      const result = await api.startScan()
      setMessage(result.message)
      await Promise.all([refreshDashboard(), section === 'jobs' ? loadJobs() : Promise.resolve()])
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
      await Promise.all([refreshDashboard(), loadJobs({ silent: section !== 'jobs' })])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsStartingMedia(false)
    }
  }

  async function startOrganizationQueue() {
    setIsStartingOrganization(true)
    try {
      const result = await api.startOrganizationQueue()
      setMessage(result.message)
      await Promise.all([refreshDashboard(), loadJobs({ silent: section !== 'jobs' })])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsStartingOrganization(false)
    }
  }

  async function retryFailedOrganizationJobs() {
    try {
      const result = await api.retryFailedOrganizationJobs()
      setMessage(result.message)
      await Promise.all([refreshDashboard(), loadJobs({ silent: section !== 'jobs' })])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    }
  }

  async function retryOrganizationJob(jobId: string) {
    try {
      const result = await api.retryOrganizationJob(jobId)
      setMessage(result.message)
      await Promise.all([refreshDashboard(), loadJobs({ silent: section !== 'jobs' })])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    }
  }

  async function retryFailedMediaJobs() {
    try {
      const result = await api.retryFailedMediaJobs()
      setMessage(result.message)
      await Promise.all([refreshDashboard(), loadJobs({ silent: section !== 'jobs' })])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    }
  }

  async function retryMediaJob(jobId: string) {
    try {
      const result = await api.retryMediaJob(jobId)
      setMessage(result.message)
      await Promise.all([refreshDashboard(), loadJobs({ silent: section !== 'jobs' })])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    }
  }

  async function excludeMediaJob(jobId: string) {
    const confirmed = window.confirm(
      [
        'Exclude this media job from automatic processing?',
        '',
        'The file will stay in the library, but scan and queue processing will not retry media generation for it.',
        'You can re-enable it later with Retry on the excluded job.',
      ].join('\n'),
    )
    if (!confirmed) return
    try {
      const result = await api.excludeMediaJob(jobId)
      setMessage(result.message)
      await Promise.all([refreshDashboard(), loadJobs({ silent: section !== 'jobs' })])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    }
  }

  async function applyReviewDecision() {
    if (!selectedReviewAsset || !selectedReviewPreset) return
    const assetId = selectedReviewAsset.id
    setIsReviewSubmitting(true)
    setError(null)
    try {
      const result = await api.applyReviewDecision(assetId, {
        presetId: selectedReviewPreset.id,
        primaryThumbnailId:
          selectedReviewAssetDetail?.sceneThumbnails.find((thumbnail) => thumbnail.isPrimary)?.id ?? null,
      })
      setMessage(result.message)
      removeReviewAssetsFromState([assetId])
      if (selectedReviewAssetId === assetId) {
        setSelectedReviewAssetId(null)
        setSelectedReviewAssetDetail(null)
      }
      await Promise.all([refreshDashboard(), loadJobs()])
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function deferReviewAsset() {
    if (!selectedReviewAsset) return
    const assetId = selectedReviewAsset.id
    setIsReviewSubmitting(true)
    setError(null)
    try {
      const result = await api.deferReviewAsset(assetId)
      setMessage(result.message)
      removeReviewAssetsFromState([assetId])
      if (selectedReviewAssetId === assetId) {
        setSelectedReviewAssetId(null)
        setSelectedReviewAssetDetail(null)
      }
      await refreshDashboard()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function makePrimaryThumbnail(thumbnailId: string) {
    if (!selectedReviewAsset) return
    const assetId = selectedReviewAsset.id
    setIsReviewSubmitting(true)
    setError(null)
    try {
      const result = await api.selectPrimaryThumbnail(assetId, thumbnailId)
      setMessage(result.message)
      const detail = await api.assetDetail(assetId)
      setSelectedReviewAssetDetail(detail)
      patchReviewAsset(assetId, (asset) => ({
        ...asset,
        primaryThumbnailUrl: detail.primaryThumbnailUrl,
        previewThumbnailUrls: previewUrlsFromDetail(detail),
      }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function makeInboxPrimaryThumbnail(thumbnailId: string) {
    if (!selectedInboxAsset) return
    const assetId = selectedInboxAsset.id
    setIsInboxSubmitting(true)
    try {
      const result = await api.selectPrimaryThumbnail(assetId, thumbnailId)
      setMessage(result.message)
      const detail = await api.assetDetail(assetId)
      setSelectedAssetDetail(detail)
      patchInboxAsset(assetId, (asset) => ({
        ...asset,
        primaryThumbnailUrl: detail.primaryThumbnailUrl,
        previewThumbnailUrls: previewUrlsFromDetail(detail),
      }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsInboxSubmitting(false)
    }
  }

  async function toggleReviewThumbnailPin(thumbnailId: string) {
    if (!selectedReviewAsset) return
    const assetId = selectedReviewAsset.id
    setIsReviewSubmitting(true)
    setError(null)
    try {
      const result = await api.toggleThumbnailPin(assetId, thumbnailId)
      setMessage(result.message)
      const detail = await api.assetDetail(assetId)
      setSelectedReviewAssetDetail(detail)
      patchReviewAsset(assetId, (asset) => ({
        ...asset,
        primaryThumbnailUrl: detail.primaryThumbnailUrl,
        previewThumbnailUrls: previewUrlsFromDetail(detail),
      }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function toggleInboxThumbnailPin(thumbnailId: string) {
    if (!selectedInboxAsset) return
    const assetId = selectedInboxAsset.id
    setIsInboxSubmitting(true)
    try {
      const result = await api.toggleThumbnailPin(assetId, thumbnailId)
      setMessage(result.message)
      const detail = await api.assetDetail(assetId)
      setSelectedAssetDetail(detail)
      patchInboxAsset(assetId, (asset) => ({
        ...asset,
        primaryThumbnailUrl: detail.primaryThumbnailUrl,
        previewThumbnailUrls: previewUrlsFromDetail(detail),
      }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsInboxSubmitting(false)
    }
  }

  async function regenerateInboxThumbnails() {
    if (!selectedInboxAsset) return
    const assetId = selectedInboxAsset.id
    setIsInboxSubmitting(true)
    try {
      const result = await api.regenerateNonPrimaryThumbnails(assetId)
      setMessage(result.message)
      const detail = await api.assetDetail(assetId)
      setSelectedAssetDetail(detail)
      patchInboxAsset(assetId, (asset) => ({
        ...asset,
        primaryThumbnailUrl: detail.primaryThumbnailUrl,
        previewThumbnailUrls: previewUrlsFromDetail(detail),
      }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsInboxSubmitting(false)
    }
  }

  async function regenerateReviewThumbnails() {
    if (!selectedReviewAsset) return
    const assetId = selectedReviewAsset.id
    setIsReviewSubmitting(true)
    setError(null)
    try {
      const result = await api.regenerateNonPrimaryThumbnails(assetId)
      setMessage(result.message)
      const detail = await api.assetDetail(assetId)
      setSelectedReviewAssetDetail(detail)
      patchReviewAsset(assetId, (asset) => ({
        ...asset,
        primaryThumbnailUrl: detail.primaryThumbnailUrl,
        previewThumbnailUrls: previewUrlsFromDetail(detail),
      }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function captureInboxThumbnailAtCurrentTime() {
    if (!selectedInboxAsset) return
    const assetId = selectedInboxAsset.id
    setIsInboxSubmitting(true)
    setError(null)
    try {
      const result = await api.generateThumbnailAtCurrent(
        assetId,
        Math.max(0, Math.floor(currentInboxPreviewSeconds)),
      )
      setMessage(result.message)
      const detail = await api.assetDetail(assetId)
      setSelectedAssetDetail(detail)
      patchInboxAsset(assetId, (asset) => ({
        ...asset,
        primaryThumbnailUrl: detail.primaryThumbnailUrl,
        previewThumbnailUrls: previewUrlsFromDetail(detail),
      }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsInboxSubmitting(false)
    }
  }

  async function captureReviewThumbnailAtCurrentTime() {
    if (!selectedReviewAsset) return
    const assetId = selectedReviewAsset.id
    setIsReviewSubmitting(true)
    setError(null)
    try {
      const result = await api.generateThumbnailAtCurrent(
        assetId,
        Math.max(0, Math.floor(currentReviewPreviewSeconds)),
      )
      setMessage(result.message)
      const detail = await api.assetDetail(assetId)
      setSelectedReviewAssetDetail(detail)
      patchReviewAsset(assetId, (asset) => ({
        ...asset,
        primaryThumbnailUrl: detail.primaryThumbnailUrl,
        previewThumbnailUrls: previewUrlsFromDetail(detail),
      }))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function updateInboxRating(rating: number | null) {
    if (!selectedInboxAsset) return
    const assetId = selectedInboxAsset.id
    setIsInboxSubmitting(true)
    setError(null)
    try {
      const result = await api.updateAssetRating(assetId, rating)
      setMessage(result.message)
      patchInboxAsset(assetId, (asset) => ({ ...asset, rating }))
      setSelectedAssetDetail((current) => (current && current.assetId === assetId ? { ...current, rating } : current))
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsInboxSubmitting(false)
    }
  }

  async function deleteInboxAssets(assetIds: string[]) {
    if (assetIds.length === 0) return
    const confirmed = confirmAssetOperation({
      title: assetIds.length === 1 ? 'Delete this asset from the app list?' : 'Delete selected assets from the app list?',
      assetIds,
      sampleTitles: state.inbox.assets.filter((asset) => assetIds.includes(asset.id)).map((asset) => asset.title),
      consequence: 'The selected records will be hidden from Inbox and Review.',
      reversible: 'Files on disk are not deleted by this action.',
    })
    if (!confirmed) return

    setIsInboxSubmitting(true)
    setError(null)
    try {
      const results =
        assetIds.length > 1
          ? await withGlobalOverlay(
              'Deleting selected assets',
              `The screen is locked until ${assetIds.length} selected asset(s) are removed from the app list.`,
              () => Promise.all(assetIds.map((assetId) => api.deleteAsset(assetId))),
            )
          : await Promise.all(assetIds.map((assetId) => api.deleteAsset(assetId)))
      setMessage(results.at(-1)?.message ?? 'Asset deleted')
      setSelectedInboxAssetIds((current) => {
        const next = new Set(current)
        assetIds.forEach((assetId) => next.delete(assetId))
        return next
      })
      removeInboxAssetsFromState(assetIds)
      if (selectedInboxAssetId && assetIds.includes(selectedInboxAssetId)) {
        setSelectedInboxAssetId(null)
        setSelectedAssetDetail(null)
      }
      await refreshDashboard()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsInboxSubmitting(false)
    }
  }

  async function deleteReviewAssets(assetIds: string[]) {
    if (assetIds.length === 0) return
    const confirmed = confirmAssetOperation({
      title: assetIds.length === 1 ? 'Delete this asset from the app list?' : 'Delete selected assets from the app list?',
      assetIds,
      sampleTitles: state.review.assets.filter((asset) => assetIds.includes(asset.id)).map((asset) => asset.title),
      consequence: 'The selected records will be hidden from Inbox and Review.',
      reversible: 'Files on disk are not deleted by this action.',
    })
    if (!confirmed) return

    setIsReviewSubmitting(true)
    setError(null)
    try {
      const results =
        assetIds.length > 1
          ? await withGlobalOverlay(
              'Deleting selected assets',
              `The screen is locked until ${assetIds.length} selected asset(s) are removed from the app list.`,
              () => Promise.all(assetIds.map((assetId) => api.deleteAsset(assetId))),
            )
          : await Promise.all(assetIds.map((assetId) => api.deleteAsset(assetId)))
      setMessage(results.at(-1)?.message ?? 'Asset deleted')
      setSelectedReviewAssetIds((current) => {
        const next = new Set(current)
        assetIds.forEach((assetId) => next.delete(assetId))
        return next
      })
      removeReviewAssetsFromState(assetIds)
      if (selectedReviewAssetId && assetIds.includes(selectedReviewAssetId)) {
        setSelectedReviewAssetId(null)
        setSelectedReviewAssetDetail(null)
      }
      await refreshDashboard()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function applyBulkInboxTags() {
    const tags = bulkInboxTags
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean)
    if (selectedInboxAssetIds.size === 0 || tags.length === 0) {
      return
    }
    const assetCount = selectedInboxAssetIds.size
    const confirmed = confirmAssetOperation({
      title: `Apply ${tags.length} tag(s)?`,
      assetIds: Array.from(selectedInboxAssetIds),
      sampleTitles: state.inbox.assets.filter((asset) => selectedInboxAssetIds.has(asset.id)).map((asset) => asset.title),
      consequence: `Tags to add: ${tags.join(', ')}`,
      reversible: `This updates ${assetCount} selected asset record(s).`,
    })
    if (!confirmed) return
    setIsInboxSubmitting(true)
    setError(null)
    try {
      const result = await api.updateAssetTagsBulk(Array.from(selectedInboxAssetIds), tags)
      setMessage(result.message)
      setBulkInboxTags('')
      patchInboxAssetsTags(Array.from(selectedInboxAssetIds), tags)
      if (selectedInboxAssetId && selectedInboxAssetIds.has(selectedInboxAssetId)) {
        setSelectedAssetDetail((current) =>
          current && current.assetId === selectedInboxAssetId
            ? {
                ...current,
                tags: Array.from(new Set([...current.tags, ...tags])).sort((left, right) => left.localeCompare(right, 'ja')),
              }
            : current,
        )
      }
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsInboxSubmitting(false)
    }
  }

  async function applyBulkReviewTags() {
    const tags = bulkReviewTags
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean)
    if (selectedReviewAssetIds.size === 0 || tags.length === 0) {
      return
    }
    const assetCount = selectedReviewAssetIds.size
    const confirmed = confirmAssetOperation({
      title: `Apply ${tags.length} tag(s)?`,
      assetIds: Array.from(selectedReviewAssetIds),
      sampleTitles: state.review.assets.filter((asset) => selectedReviewAssetIds.has(asset.id)).map((asset) => asset.title),
      consequence: `Tags to add: ${tags.join(', ')}`,
      reversible: `This updates ${assetCount} selected asset record(s).`,
    })
    if (!confirmed) return
    setIsReviewSubmitting(true)
    setError(null)
    try {
      const result = await api.updateAssetTagsBulk(Array.from(selectedReviewAssetIds), tags)
      setMessage(result.message)
      setBulkReviewTags('')
      patchReviewAssetsTags(Array.from(selectedReviewAssetIds), tags)
      if (selectedReviewAssetId && selectedReviewAssetIds.has(selectedReviewAssetId)) {
        setSelectedReviewAssetDetail((current) =>
          current && current.assetId === selectedReviewAssetId
            ? {
                ...current,
                tags: Array.from(new Set([...current.tags, ...tags])).sort((left, right) => left.localeCompare(right, 'ja')),
              }
            : current,
        )
      }
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function regenerateInboxAssetsThumbnails(assetIds: string[]) {
    if (assetIds.length === 0) return
    const confirmed = confirmAssetOperation({
      title: 'Regenerate non-primary thumbnails?',
      assetIds,
      sampleTitles: state.inbox.assets.filter((asset) => assetIds.includes(asset.id)).map((asset) => asset.title),
      consequence: 'Existing non-primary, unpinned scene thumbnails may be replaced.',
      reversible: 'Primary and pinned thumbnails are kept. The screen stays locked until requests are queued.',
    })
    if (!confirmed) return

    setIsInboxSubmitting(true)
    setError(null)
    try {
      const results = await withGlobalOverlay(
        'Regenerating thumbnails',
        `The screen is locked until thumbnail regeneration is queued for ${assetIds.length} selected asset(s).`,
        () => Promise.all(assetIds.map((assetId) => api.regenerateNonPrimaryThumbnails(assetId))),
      )
      setMessage(results.at(-1)?.message ?? 'Thumbnail regeneration queued')
      setBulkInboxAction('')
      patchInboxAssets(assetIds, (asset) => ({ ...asset, thumbnailStatus: 'Queued' }))
      if (selectedInboxAssetId && assetIds.includes(selectedInboxAssetId)) {
        setSelectedAssetDetail((current) =>
          current && current.assetId === selectedInboxAssetId ? { ...current, thumbnailStatus: 'Queued' } : current,
        )
      }
      await refreshDashboard()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsInboxSubmitting(false)
    }
  }

  async function regenerateReviewAssetsThumbnails(assetIds: string[]) {
    if (assetIds.length === 0) return
    const confirmed = confirmAssetOperation({
      title: 'Regenerate non-primary thumbnails?',
      assetIds,
      sampleTitles: state.review.assets.filter((asset) => assetIds.includes(asset.id)).map((asset) => asset.title),
      consequence: 'Existing non-primary, unpinned scene thumbnails may be replaced.',
      reversible: 'Primary and pinned thumbnails are kept. The screen stays locked until requests are queued.',
    })
    if (!confirmed) return

    setIsReviewSubmitting(true)
    setError(null)
    try {
      const results = await withGlobalOverlay(
        'Regenerating thumbnails',
        `The screen is locked until thumbnail regeneration is queued for ${assetIds.length} selected asset(s).`,
        () => Promise.all(assetIds.map((assetId) => api.regenerateNonPrimaryThumbnails(assetId))),
      )
      setMessage(results.at(-1)?.message ?? 'Thumbnail regeneration queued')
      setBulkReviewAction('')
      patchReviewAssets(assetIds, (asset) => ({ ...asset, thumbnailStatus: 'Queued' }))
      if (selectedReviewAssetId && assetIds.includes(selectedReviewAssetId)) {
        setSelectedReviewAssetDetail((current) =>
          current && current.assetId === selectedReviewAssetId ? { ...current, thumbnailStatus: 'Queued' } : current,
        )
      }
      await refreshDashboard()
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setIsReviewSubmitting(false)
    }
  }

  async function runInboxBulkAction() {
    const assetIds = Array.from(selectedInboxAssetIds)
    if (assetIds.length === 0 || !bulkInboxAction) return
    if (bulkInboxAction === 'regenerateThumbnails') {
      await regenerateInboxAssetsThumbnails(assetIds)
      return
    }
    if (bulkInboxAction === 'deleteSelected') {
      await deleteInboxAssets(assetIds)
    }
  }

  async function runReviewBulkAction() {
    const assetIds = Array.from(selectedReviewAssetIds)
    if (assetIds.length === 0 || !bulkReviewAction) return
    if (bulkReviewAction === 'regenerateThumbnails') {
      await regenerateReviewAssetsThumbnails(assetIds)
      return
    }
    if (bulkReviewAction === 'deleteSelected') {
      await deleteReviewAssets(assetIds)
    }
  }

  function loadPreviousInboxPage() {
    void loadInbox(Math.max(0, state.inbox.offset - state.inbox.limit), state.inbox.limit, undefined, { resetScroll: true })
  }

  function loadNextInboxPage() {
    void loadInbox(state.inbox.offset + state.inbox.limit, state.inbox.limit, undefined, { resetScroll: true })
  }

  function loadPreviousReviewPage() {
    void loadReview(Math.max(0, state.review.offset - state.review.limit), state.review.limit, undefined, { resetScroll: true })
  }

  function loadNextReviewPage() {
    void loadReview(state.review.offset + state.review.limit, state.review.limit, undefined, { resetScroll: true })
  }

  function updateInboxViewOptions(key: keyof AssetListViewOptions, nextValue: string) {
    if (key === 'sort' && nextValue === 'random') {
      setInboxRandomNonce(nextRandomSeed())
    }
    setInboxViewOptions((current) => ({ ...current, [key]: nextValue }))
  }

  function updateReviewViewOptions(key: keyof AssetListViewOptions, nextValue: string) {
    if (key === 'sort' && nextValue === 'random') {
      setReviewRandomNonce(nextRandomSeed())
    }
    setReviewViewOptions((current) => ({ ...current, [key]: nextValue }))
  }

  function updateInboxPageSize(limit: number) {
    setState((current) => ({ ...current, inbox: { ...current.inbox, limit, offset: 0 } }))
    void loadInbox(0, limit, undefined, { resetScroll: true })
  }

  function updateReviewPageSize(limit: number) {
    setState((current) => ({ ...current, review: { ...current.review, limit, offset: 0 } }))
    void loadReview(0, limit, undefined, { resetScroll: true })
  }

  function triggerInboxRandom() {
    const nextNonce = nextRandomSeed()
    setInboxRandomNonce(nextNonce)
    setSelectedInboxAssetId(null)
    setSelectedAssetDetail(null)
    setInboxViewOptions((current) => ({ ...current, sort: 'random' }))
    inboxRequestKeyRef.current = null
    void loadInbox(0, state.inbox.limit, { ...inboxViewOptions, search: deferredInboxSearch, sort: 'random' }, { force: true, randomNonce: nextNonce, resetScroll: true })
  }

  function triggerReviewRandom() {
    const nextNonce = nextRandomSeed()
    setReviewRandomNonce(nextNonce)
    setSelectedReviewAssetId(null)
    setSelectedReviewAssetDetail(null)
    setReviewViewOptions((current) => ({ ...current, sort: 'random' }))
    void loadReview(0, state.review.limit, { ...reviewViewOptions, search: deferredReviewSearch, sort: 'random' }, { randomNonce: nextNonce, resetScroll: true })
  }

  function beginInboxDetailResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setIsResizingInboxDetail(true)
  }

  function beginReviewDetailResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setIsResizingReviewDetail(true)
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
      await Promise.all([refreshDashboard(), loadStorage()])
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
      await Promise.all([refreshDashboard(), loadStorage()])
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
      value.sort === 'random' ? 'Sort: Random' : value.sort !== 'importedAtDesc' ? `Sort: ${value.sort}` : null,
      value.sourceName ? `Source: ${value.sourceName}` : null,
      value.tag ? `Tag: ${value.tag}` : null,
      value.reviewStatus ? `Review: ${value.reviewStatus}` : null,
      value.metadataStatus ? `Metadata: ${value.metadataStatus}` : null,
      value.thumbnailStatus ? `Thumbnails: ${value.thumbnailStatus}` : null,
      value.mediaHealthStatus ? `Health: ${value.mediaHealthStatus}` : null,
    ].filter((chip): chip is string => chip != null)
  }

  function resetInboxViewOptions() {
    setInboxViewOptions(defaultAssetListViewOptions())
  }

  function resetReviewViewOptions() {
    setReviewViewOptions({ ...defaultAssetListViewOptions(), reviewStatus: 'New' })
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
          <div className="sidebar-brand__identity">
            <img className="sidebar-brand__logo" src="/icon-192.png" alt="" aria-hidden="true" />
            <span className="sidebar-kicker">GHIACCIO VAULT</span>
          </div>
        </div>
        <nav className="sidebar-nav">
          {[
            ['overview', 'Overview'],
            ['analytics', 'Analytics'],
            ['profiles', 'Profiles'],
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
        <QueueStatusPanel
          collapsed={isSidebarCollapsed}
          scanStatus={scanStatus}
          scanFiles={state.dashboard?.scanSummary.filesScanned ?? 0}
          mediaRunning={mediaRunningCount}
          mediaQueued={mediaQueuedCount}
          mediaFailed={mediaFailedCount}
          organizationRunning={organizationRunningCount}
          organizationQueued={organizationQueuedCount}
          organizationFailed={organizationFailedCount}
          etaSeconds={mediaEtaSeconds}
          onOpenJobs={() => setSection('jobs')}
        />
        <div className="sidebar-actions">
          <button
            type="button"
            className="secondary-button icon-only-button"
            onClick={() => void refreshCurrentSection()}
            disabled={isRefreshing}
            aria-label={isRefreshing ? 'Refreshing current view' : 'Refresh current view'}
            title={isRefreshing ? 'Refreshing current view' : 'Refresh current view'}
          >
            <span className="button-icon">
              <SidebarIcon name="refresh" />
            </span>
          </button>
          <button
            type="button"
            className={isSidebarCollapsed ? 'secondary-button icon-only-button' : 'secondary-button'}
            onClick={() => void startScan()}
            disabled={isStartingScan || isScanRunning}
            aria-label={isStartingScan ? 'Starting scan' : isScanRunning ? 'Scan running' : 'Start scan'}
            title={isStartingScan ? 'Starting scan' : isScanRunning ? 'Scan running' : 'Start scan'}
          >
            {isSidebarCollapsed ? (
              <span className="button-icon">
                <SidebarIcon name="scan" />
              </span>
            ) : (
              <span className="button-with-icon">
                <span className="button-icon">
                  <SidebarIcon name="scan" />
                </span>
                <span>{isStartingScan ? 'Starting...' : isScanRunning ? 'Scan running' : 'Start scan'}</span>
              </span>
            )}
          </button>
          <button
            type="button"
            className={isSidebarCollapsed ? 'secondary-button icon-only-button' : 'secondary-button'}
            onClick={() => void startMediaQueue()}
            disabled={isStartingMedia || isMediaRunning}
            aria-label={
              isStartingMedia ? 'Starting media queue' : isMediaRunning ? `Media running ${mediaRunningCount}` : 'Process media queue'
            }
            title={
              isStartingMedia ? 'Starting media queue' : isMediaRunning ? `Media running ${mediaRunningCount}` : 'Process media queue'
            }
          >
            {isSidebarCollapsed ? (
              <span className="button-icon">
                <SidebarIcon name="media" />
              </span>
            ) : (
              <span className="button-with-icon">
                <span className="button-icon">
                  <SidebarIcon name="media" />
                </span>
                <span>{isStartingMedia ? 'Starting...' : isMediaRunning ? `Media ${mediaRunningCount}` : 'Process media'}</span>
              </span>
            )}
          </button>
          <button
            type="button"
            className={isSidebarCollapsed ? 'secondary-button icon-only-button' : 'secondary-button'}
            onClick={() => void startOrganizationQueue()}
            disabled={isStartingOrganization || isOrganizationRunning || organizationQueuedCount === 0}
            aria-label={
              isStartingOrganization
                ? 'Starting sorting queue'
                : isOrganizationRunning
                  ? `Sorting running ${organizationRunningCount}`
                  : `Process sorting queue${organizationQueuedCount ? ` (${organizationQueuedCount})` : ''}`
            }
            title={
              isStartingOrganization
                ? 'Starting sorting queue'
                : isOrganizationRunning
                  ? `Sorting running ${organizationRunningCount}`
                  : `Process sorting queue${organizationQueuedCount ? ` (${organizationQueuedCount})` : ''}`
            }
          >
            {isSidebarCollapsed ? (
              <span className="button-icon">
                <ListChecks aria-hidden="true" />
              </span>
            ) : (
              <span className="button-with-icon">
                <span className="button-icon">
                  <ListChecks aria-hidden="true" />
                </span>
                <span>
                  {isStartingOrganization
                    ? 'Starting...'
                    : isOrganizationRunning
                      ? `Sorting ${organizationRunningCount}`
                      : `Process sorting${organizationQueuedCount ? ` (${organizationQueuedCount})` : ''}`}
                </span>
              </span>
            )}
          </button>
        </div>
      </aside>

      <section className="content">
        <header className="hero">
          <div>
            <p className="eyebrow">Ghiaccio Vault</p>
            <h2>{sectionTitle(section)}</h2>
            <p className="hero-copy">{sectionDescription(section)}</p>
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
            </button>
            <span className="status-pill" title={`API ${isRefreshing ? 'refreshing' : state.health?.status ?? 'connecting'}`}>
              <Server aria-hidden="true" size={15} />
              <span>{isRefreshing ? 'Refreshing' : normalizeStatusLabel(state.health?.status ?? 'Connecting')}</span>
            </span>
            <span className={`status-pill ${hasActiveWork ? 'status-pill--active' : ''}`} title={headerActivityLabel}>
              <Activity aria-hidden="true" size={15} />
              <span>{headerActivityLabel}</span>
            </span>
          </div>
        </header>

        {message ? <div className="banner banner--info">{message}</div> : null}
        {error ? <div className="banner banner--error">{error}</div> : null}
        {hasActiveWork ? (
          <div className="banner banner--active">
            <span className="loading-dot" aria-hidden="true" />
            <div className="banner__content">
              <strong>
                {isScanRunning
                  ? 'Scan is running'
                  : isOrganizationRunning
                    ? 'Sorting is running'
                    : 'Media processing is running'}
              </strong>
              <span>
                {isScanRunning
                  ? `${formatCount(state.dashboard?.scanSummary.filesScanned ?? 0)} files scanned, ${formatCount(
                      state.dashboard?.scanSummary.discoveredAssets ?? 0,
                    )} discovered, ${formatCount(state.dashboard?.scanSummary.enqueuedMediaJobs ?? 0)} media jobs queued`
                  : isOrganizationRunning
                    ? `${formatCount(organizationRunningCount)} running, ${formatCount(
                        organizationQueuedCount,
                      )} queued, ${formatCount(state.dashboard?.organizationSummary?.succeeded ?? 0)} succeeded`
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
              <article className="summary-card">
                <span className="summary-label">Sorting queued</span>
                <strong>{formatCount(state.dashboard?.organizationSummary?.queued ?? 0)}</strong>
              </article>
            </section>

            <section className="panel-grid">
              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">SORTING</span>
                    <h3>Organization queue</h3>
                  </div>
                  <span className={`pill pill--${isOrganizationRunning ? 'running' : 'completed'}`}>
                    {isOrganizationRunning ? 'Running' : 'Idle'}
                  </span>
                </div>
                <dl className="stat-list">
                  <div>
                    <dt>Queued</dt>
                    <dd>{formatCount(state.dashboard?.organizationSummary?.queued ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>Running</dt>
                    <dd>{formatCount(state.dashboard?.organizationSummary?.running ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>Succeeded</dt>
                    <dd>{formatCount(state.dashboard?.organizationSummary?.succeeded ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>Failed</dt>
                    <dd>{formatCount(state.dashboard?.organizationSummary?.failed ?? 0)}</dd>
                  </div>
                </dl>
              </article>

              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">SCAN</span>
                    <h3>Latest scan</h3>
                  </div>
                  <span
                    className={`pill pill--${normalizeStatusLabel(state.dashboard?.scanSummary.status ?? 'Idle').toLowerCase()}`}
                  >
                    {normalizeStatusLabel(state.dashboard?.scanSummary.status ?? 'Idle')}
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

        {section === 'analytics' ? (
          <>
            {(() => {
              const duplicateCoverage =
                state.analytics && state.analytics.totalPresentAssets > 0
                  ? (state.analytics.duplicateAssetCount / state.analytics.totalPresentAssets) * 100
                  : 0
              const reclaimableRatio =
                state.analytics && state.analytics.totalSizeBytes > 0
                  ? (state.analytics.reclaimableSizeBytesEstimate / state.analytics.totalSizeBytes) * 100
                  : 0

              return (
                <>
            <section className="summary-grid">
              <article className="summary-card">
                <span className="summary-label">Assets</span>
                <strong>{formatCount(state.analytics?.totalAssets ?? 0)}</strong>
                <span className="muted">{formatCount(state.analytics?.totalPresentAssets ?? 0)} present</span>
              </article>
              <article className="summary-card">
                <span className="summary-label">Total size</span>
                <strong>{formatBytes(state.analytics?.totalSizeBytes ?? 0)}</strong>
                <span className="muted">avg {formatBytes(state.analytics?.averageSizeBytes ?? 0)}</span>
              </article>
              <article className="summary-card">
                <span className="summary-label">Total duration</span>
                <strong>{formatDurationMs(state.analytics?.totalDurationMs ?? 0)}</strong>
                <span className="muted">avg {formatDurationMs(state.analytics?.averageDurationMs ?? 0)}</span>
              </article>
              <article className="summary-card">
                <span className="summary-label">Duplicate savings</span>
                <strong>{formatBytes(state.analytics?.reclaimableSizeBytesEstimate ?? 0)}</strong>
                <span className="muted">{formatPercent(reclaimableRatio)} of library size</span>
              </article>
            </section>
            {sectionLoading.analytics ? <p className="section-loading">Loading analytics...</p> : null}
            {state.analytics ? (
              <>
                <section className="panel-grid panel-grid--dual">
                  <AnalyticsBarChart title="Capacity by source" buckets={state.analytics.bySource} metric="size" />
                  <AnalyticsBarChart title="Assets by import month" buckets={state.analytics.byImportMonth} metric="count" />
                </section>
                <section className="panel-grid panel-grid--dual">
                  <AnalyticsBarChart title="File size bands" buckets={state.analytics.byFileSizeBand} metric="count" />
                  <AnalyticsBarChart title="Duration bands" buckets={state.analytics.byDurationBand} metric="count" />
                </section>
                <section className="panel-grid panel-grid--dual">
                  <AnalyticsBarChart title="Play count bands" buckets={state.analytics.byPlayCountBand} metric="count" />
                  <AnalyticsBarChart title="Review status mix" buckets={state.analytics.byReviewStatus} metric="count" />
                </section>
                <section className="panel-grid panel-grid--dual">
                  <AnalyticsBarChart title="Media health mix" buckets={state.analytics.byMediaHealth} metric="count" />
                  <article className="panel">
                    <div className="panel-heading">
                      <div>
                        <span className="panel-kicker">DUPLICATES</span>
                        <h3>Duplicate pressure</h3>
                      </div>
                    </div>
                    <dl className="stat-list">
                      <div>
                        <dt>Duplicate groups</dt>
                        <dd>{formatCount(state.analytics.duplicateGroupCount)}</dd>
                      </div>
                      <div>
                        <dt>Assets in duplicate groups</dt>
                        <dd>{formatCount(state.analytics.duplicateAssetCount)}</dd>
                      </div>
                      <div>
                        <dt>Present asset coverage</dt>
                        <dd>{formatPercent(duplicateCoverage)}</dd>
                      </div>
                      <div>
                        <dt>Library reclaim ratio</dt>
                        <dd>{formatPercent(reclaimableRatio)}</dd>
                      </div>
                    </dl>
                  </article>
                </section>
                <section className="panel-grid panel-grid--dual">
                  <article className="panel">
                    <div className="panel-heading">
                      <div>
                        <span className="panel-kicker">DUPLICATES</span>
                        <h3>Duplicate impact</h3>
                      </div>
                    </div>
                    <dl className="stat-list">
                      <div>
                        <dt>Duplicate groups</dt>
                        <dd>{formatCount(state.analytics.duplicateGroupCount)}</dd>
                      </div>
                      <div>
                        <dt>Duplicate assets</dt>
                        <dd>{formatCount(state.analytics.duplicateAssetCount)}</dd>
                      </div>
                      <div>
                        <dt>Total duplicate bytes</dt>
                        <dd>{formatBytes(state.analytics.duplicateSizeBytes)}</dd>
                      </div>
                      <div>
                        <dt>Reclaimable estimate</dt>
                        <dd>{formatBytes(state.analytics.reclaimableSizeBytesEstimate)}</dd>
                      </div>
                    </dl>
                  </article>
                  <article className="panel">
                    <div className="panel-heading">
                      <div>
                        <span className="panel-kicker">DUPLICATES</span>
                        <h3>Top duplicate groups</h3>
                      </div>
                    </div>
                    <div className="analytics-duplicates">
                      {state.analytics.topDuplicateGroups.map((group: DuplicateGroup) => (
                        <div key={group.signature} className="analytics-duplicates__item">
                          <div className="analytics-duplicates__head">
                            <strong>{formatCount(group.assetCount)} files</strong>
                            <span>{formatBytes(group.reclaimableSizeBytes)} reclaimable</span>
                          </div>
                          <div className="analytics-duplicates__titles">
                            {group.sampleTitles.map((title) => (
                              <span key={title} className="pill">{title}</span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </article>
                </section>
              </>
            ) : null}
                </>
              )
            })()}
          </>
        ) : null}

        {section === 'profiles' ? (
          <section className="panel">
            <div className="panel-heading">
              <div>
                <span className="panel-kicker">PROFILES</span>
                <h3>Profile management</h3>
              </div>
              <div className="panel-heading-actions">
                <button type="button" className="secondary-button" onClick={openCreateProfileDialog} disabled={isRefreshing}>
                  New profile
                </button>
              </div>
            </div>
            <div className="profile-layout">
              <article className="profile-card">
                <span className="panel-kicker">ACTIVE</span>
                <h4>{activeProfile?.label ?? activeProfileId}</h4>
                <label className="profile-select">
                  <span className="muted">Switch profile</span>
                  <select
                    value={activeProfileId}
                    onChange={(event) => void switchProfile(event.target.value)}
                    disabled={isRefreshing || (!state.profiles && !state.health)}
                  >
                    {(state.profiles?.profiles ?? [{
                      id: activeProfileId,
                      label: activeProfileId,
                      locked: false,
                      unlockRequired: false,
                      appDataDir: state.health?.appDataDir ?? '',
                      createdAtEpochMs: 0,
                      lastOpenedAtEpochMs: null,
                    }]).map((profile) => (
                      <option key={profile.id} value={profile.id}>
                        {profile.label}{profile.unlockRequired ? ' (Locked)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <dl className="stat-list">
                  <div>
                    <dt>Current profile ID</dt>
                    <dd>{activeProfileId}</dd>
                  </div>
                  <div>
                    <dt>Lock status</dt>
                    <dd>{activeProfile?.unlockRequired ? 'Passcode required' : 'Unlocked'}</dd>
                  </div>
                  <div>
                    <dt>App data</dt>
                    <dd className="path">{state.health?.appDataDir ?? '-'}</dd>
                  </div>
                  <div>
                    <dt>API status</dt>
                    <dd>{state.health?.status ?? '-'}</dd>
                  </div>
                </dl>
              </article>
              <article className="profile-card">
                <span className="panel-kicker">AVAILABLE</span>
                <h4>All profiles</h4>
                <div className="profile-list">
                  {(state.profiles?.profiles ?? []).map((profile) => {
                    const active = profile.id === activeProfileId
                    return (
                      <div key={profile.id} className={`profile-list__item ${active ? 'profile-list__item--active' : ''}`}>
                        <div>
                          <strong>{profile.label}</strong>
                          <span className="muted">{profile.id}</span>
                          <span className="muted">{profile.appDataDir}</span>
                        </div>
                        <div className="profile-list__meta">
                          {profile.unlockRequired ? <span className="pill pill--warning">Locked</span> : null}
                          {active ? <span className="pill pill--completed">Active</span> : null}
                          {!active ? (
                            <button
                              type="button"
                              className="secondary-button"
                              onClick={() => void switchProfile(profile.id)}
                              disabled={isRefreshing}
                            >
                              {profile.unlockRequired ? 'Unlock & switch' : 'Switch'}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() =>
                              openProfilePasscodeDialog(
                                profile.unlockRequired ? 'change' : 'set',
                                profile.id,
                                profile.label,
                              )
                            }
                            disabled={isRefreshing}
                          >
                            {profile.unlockRequired ? 'Change code' : 'Set code'}
                          </button>
                          {profile.unlockRequired ? (
                            <button
                              type="button"
                              className="secondary-button"
                              onClick={() => openProfilePasscodeDialog('remove', profile.id, profile.label)}
                              disabled={isRefreshing}
                            >
                              Remove code
                            </button>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                  {!(state.profiles?.profiles?.length) ? <p className="table-note">Profiles are still loading.</p> : null}
                </div>
              </article>
            </div>
          </section>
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
                  onClose={() => setIsInboxViewOptionsOpen(false)}
                  value={inboxViewOptions}
                  onChange={updateInboxViewOptions}
                  sourceOptions={sourceOptions}
                  tagOptions={tagOptions}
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
              <div className="list-toolbar">
                <div className="list-toolbar__row list-toolbar__row--search">
                  <label className="search-input">
                    <Search aria-hidden="true" />
                    <input
                      value={inboxViewOptions.search}
                      onChange={(event) => updateInboxViewOptions('search', event.target.value)}
                      placeholder="Search title, path, or source (^prefix = filename starts with)"
                    />
                  </label>
                </div>
                <div className="list-toolbar__row list-toolbar__row--controls">
                  <div className="toolbar-group">
                    <span className="toolbar-group__label">View</span>
                    <div className="view-mode-toggle" role="group" aria-label="Inbox view mode">
                      <button
                        type="button"
                        className={`secondary-button icon-only-button ${inboxViewMode === 'list' ? 'is-active' : ''}`}
                        onClick={() => setInboxViewMode('list')}
                        aria-label="List view"
                        title="List view"
                      >
                        <span className="button-icon">
                          <List aria-hidden="true" />
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`secondary-button icon-only-button ${inboxViewMode === 'compact' ? 'is-active' : ''}`}
                        onClick={() => setInboxViewMode('compact')}
                        aria-label="Compact view"
                        title="Compact view"
                      >
                        <span className="button-icon">
                          <ListChecks aria-hidden="true" />
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`secondary-button icon-only-button ${inboxViewMode === 'grid' ? 'is-active' : ''}`}
                        onClick={() => setInboxViewMode('grid')}
                        aria-label="Grid view"
                        title="Grid view"
                      >
                        <span className="button-icon">
                          <Grid2x2 aria-hidden="true" />
                        </span>
                      </button>
                    </div>
                    <button
                      type="button"
                      className={`secondary-button button-with-icon ${inboxViewOptions.sort === 'random' ? 'is-active' : ''}`}
                      onClick={triggerInboxRandom}
                      title={inboxViewOptions.sort === 'random' ? 'Refresh random order' : 'Random order'}
                    >
                      <span className="button-icon">
                        <Shuffle aria-hidden="true" />
                      </span>
                      <span>{inboxViewOptions.sort === 'random' ? 'Refresh random' : 'Random'}</span>
                    </button>
                    <label className="thumbnail-size-control" title={`Thumbnail size: ${inboxThumbnailSize}px`}>
                      <span className="thumbnail-size-control__label">Thumbs</span>
                      <input
                        type="range"
                        min={MIN_INBOX_THUMBNAIL_SIZE}
                        max={MAX_INBOX_THUMBNAIL_SIZE}
                        step={4}
                        value={inboxThumbnailSize}
                        onChange={(event) => setInboxThumbnailSize(clampInboxThumbnailSize(Number(event.target.value)))}
                        aria-label="Inbox thumbnail size"
                      />
                      <span className="thumbnail-size-control__value">{inboxThumbnailSize}</span>
                    </label>
                  </div>
                  <div className="toolbar-group toolbar-group--tight">
                    <span className="toolbar-group__label">Selection</span>
                    <button
                      type="button"
                      className={`secondary-button ${isInboxSelectionMode ? 'is-active' : ''}`}
                      onClick={() => setIsInboxSelectionMode((current) => !current)}
                    >
                      {isInboxSelectionMode ? 'Done selecting' : 'Select'}
                    </button>
                  </div>
                  <label className="page-size-select">
                    <span className="muted">Per page</span>
                    <select value={state.inbox.limit} onChange={(event) => updateInboxPageSize(Number(event.target.value))}>
                      {[25, 50, 100, 200, 500, 1000].map((size) => (
                        <option key={size} value={size}>
                          {size}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
              {isInboxSelectionMode && selectedInboxAssetIds.size > 0 ? (
                <div className="selection-workbench">
                  <div className="selection-workbench__header">
                    <div className="selection-workbench__meta">
                      <span className="pill">{formatCount(selectedInboxAssetIds.size)} selected</span>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => setSelectedInboxAssetIds(new Set(state.inbox.assets.map((asset) => asset.id)))}
                      >
                        Select all on page
                      </button>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => setSelectedInboxAssetIds(new Set())}
                      >
                        Clear
                      </button>
                    </div>
                    <div className="selection-toolbar-tabs" role="tablist" aria-label="Inbox selection tools">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={inboxSelectionPanel === 'tags'}
                        className={`secondary-button ${inboxSelectionPanel === 'tags' ? 'is-active' : ''}`}
                        onClick={() => setInboxSelectionPanel('tags')}
                      >
                        Tags
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={inboxSelectionPanel === 'actions'}
                        className={`secondary-button ${inboxSelectionPanel === 'actions' ? 'is-active' : ''}`}
                        onClick={() => setInboxSelectionPanel('actions')}
                      >
                        Actions
                      </button>
                    </div>
                  </div>
                  {inboxSelectionPanel === 'tags' ? (
                    <div className="bulk-action-bar">
                      <input
                        value={bulkInboxTags}
                        onChange={(event) => setBulkInboxTags(event.target.value)}
                        placeholder="Add tags to selected assets"
                      />
                      <button type="button" onClick={() => void applyBulkInboxTags()} disabled={isInboxSubmitting}>
                        Apply tags
                      </button>
                    </div>
                  ) : (
                    <div className="bulk-action-bar">
                      <select
                        value={bulkInboxAction}
                        onChange={(event) => setBulkInboxAction(event.target.value as BulkAssetAction)}
                        disabled={isInboxSubmitting}
                        aria-label="Other actions for selected inbox assets"
                      >
                        <option value="">Other actions</option>
                        <option value="regenerateThumbnails">Regenerate thumbnails</option>
                        <option value="deleteSelected">Delete selected</option>
                      </select>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => void runInboxBulkAction()}
                        disabled={isInboxSubmitting || !bulkInboxAction}
                      >
                        Run action
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
              {isInboxSelectionMode && selectedInboxAssetIds.size === 0 && state.inbox.assets.length > 0 ? (
                <div className="bulk-action-bar">
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setSelectedInboxAssetIds(new Set(state.inbox.assets.map((asset) => asset.id)))}
                  >
                    Select all on page
                  </button>
                </div>
              ) : null}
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
                    ? ({ ...inboxAssetListStyle, '--detail-pane-width': `${inboxDetailWidth}px` } as CSSProperties)
                    : inboxAssetListStyle
                }
              >
              <div
                ref={inboxListRef}
                className={`asset-list asset-list--${inboxViewMode}`}
                tabIndex={0}
                onKeyDown={handleInboxListKeyDown}
                style={
                  isInboxDetailOpen && inboxListHeight
                    ? ({ ...inboxAssetListStyle, height: `${inboxListHeight}px` } as CSSProperties)
                    : inboxAssetListStyle
                }
              >
                  {state.inbox.assets.map((asset) => (
                    <AssetRow
                      key={asset.id}
                      asset={asset}
                      selected={selectedInboxAsset?.id === asset.id}
                      mode={inboxViewMode}
                      selectionMode={isInboxSelectionMode}
                      checked={selectedInboxAssetIds.has(asset.id)}
                      onCheckedChange={(checked) =>
                        setSelectedInboxAssetIds((current) => {
                          const next = new Set(current)
                          if (checked) {
                            next.add(asset.id)
                          } else {
                            next.delete(asset.id)
                          }
                          return next
                        })
                      }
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
                    onPointerDown={beginInboxDetailResize}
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
                        <div className="asset-detail-media">
                          <div className="asset-detail-heading-row asset-detail-heading-row--media">
                            <h3>{selectedAssetDetail.title}</h3>
                          </div>
                          {selectedAssetDetail.mediaAvailable ? (
                            <AssetVideoPreview
                              asset={{
                                id: selectedAssetDetail.assetId,
                                title: selectedAssetDetail.title,
                                path: selectedAssetDetail.path,
                                videoUrl: selectedAssetDetail.videoUrl,
                                primaryThumbnailUrl: selectedAssetDetail.primaryThumbnailUrl,
                                duration: selectedAssetDetail.duration,
                              }}
                              onCurrentTimeChange={setCurrentInboxPreviewSeconds}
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
                          <SceneThumbnailStrip
                            thumbnails={selectedAssetDetail.sceneThumbnails}
                            busy={isInboxSubmitting}
                            onMakePrimary={(thumbnailId) => void makeInboxPrimaryThumbnail(thumbnailId)}
                            onTogglePin={(thumbnailId) => void toggleInboxThumbnailPin(thumbnailId)}
                            onRegenerate={() => void regenerateInboxThumbnails()}
                            onCaptureCurrentFrame={() => void captureInboxThumbnailAtCurrentTime()}
                            canCaptureCurrentFrame={selectedAssetDetail.mediaAvailable}
                          />
                        </div>
                        <div>
                          <div className="asset-detail-heading-row asset-detail-heading-row--actions">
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
                            <button
                              type="button"
                              className="secondary-button icon-only-button"
                              onClick={() => {
                                recordPlayback(selectedAssetDetail.assetId, 'vlc')
                                openVideoInVlc(selectedAssetDetail.videoUrl)
                              }}
                              disabled={!selectedAssetDetail.videoUrl}
                              title="Open in VLC"
                              aria-label="Open in VLC"
                            >
                              <span className="button-icon">
                                <IconBrandVlc aria-hidden="true" size={18} stroke={1.8} />
                              </span>
                            </button>
                            <button
                              type="button"
                              className="secondary-button icon-only-button"
                              onClick={() => {
                                recordPlayback(selectedAssetDetail.assetId, 'browser')
                                openVideoInBrowser(selectedAssetDetail.videoUrl)
                              }}
                              disabled={!selectedAssetDetail.videoUrl}
                              title="Open in browser instead"
                              aria-label="Open in browser"
                            >
                              <span className="button-icon">
                                <Globe2 aria-hidden="true" />
                              </span>
                            </button>
                            <button
                              type="button"
                              className="secondary-button destructive-button icon-only-button"
                              onClick={() => void deleteInboxAssets([selectedInboxAsset.id])}
                              disabled={isInboxSubmitting}
                              title="Delete asset"
                              aria-label="Delete asset"
                            >
                              <span className="button-icon">
                                <Trash2 aria-hidden="true" />
                              </span>
                            </button>
                          </div>
                          <p className="asset-path">{selectedAssetDetail.path}</p>
                          <p className="muted">
                            {selectedAssetDetail.sourceName ?? '-'} / {formatBytes(selectedAssetDetail.fileSizeBytes)}
                          </p>
                          {selectedAssetDetail.seriesName ? (
                            <p className="muted text-ellipsis" title={selectedAssetDetail.seriesName}>
                              Series: {selectedAssetDetail.seriesName}
                            </p>
                          ) : null}
                          {selectedAssetDetail.tags.length ? (
                            <div className="tag-row">
                              {selectedAssetDetail.tags.map((tag) => (
                                <span key={tag} className="pill">
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <dl className="stat-list">
                        <div>
                          <dt>Imported</dt>
                          <dd>{selectedAssetDetail.importedAt}</dd>
                        </div>
                        <div>
                          <dt>Played</dt>
                          <dd>{selectedAssetDetail.playCount}</dd>
                        </div>
                        <div>
                          <dt>Last played</dt>
                          <dd>{selectedAssetDetail.lastPlayedAt ?? '-'}</dd>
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
                          <dt>Duplicates</dt>
                          <dd>{selectedAssetDetail.duplicateCount > 0 ? `${selectedAssetDetail.duplicateCount} related asset(s)` : '-'}</dd>
                        </div>
                        <div>
                          <dt>Duplicate paths</dt>
                          <dd>
                            {(selectedAssetDetail.duplicatePaths ?? []).length ? (
                              <div className="duplicate-path-list">
                                {(selectedAssetDetail.duplicatePaths ?? []).map((path) => (
                                  <code key={path} className="duplicate-path-item">
                                    {path}
                                  </code>
                                ))}
                              </div>
                            ) : (
                              '-'
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt>Detail pane</dt>
                          <dd>{inboxDetailWidth}px</dd>
                        </div>
                        <div>
                          <dt>Favorite</dt>
                          <dd>
                            <RatingStars
                              value={selectedAssetDetail.rating}
                              disabled={isInboxSubmitting}
                              onChange={(rating) => void updateInboxRating(rating)}
                            />
                          </dd>
                        </div>
                      </dl>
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
                  onClose={() => setIsReviewViewOptionsOpen(false)}
                  value={reviewViewOptions}
                  onChange={updateReviewViewOptions}
                  sourceOptions={sourceOptions}
                  tagOptions={tagOptions}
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
            <div className="list-toolbar">
              <div className="list-toolbar__row list-toolbar__row--search">
                <label className="search-input">
                  <Search aria-hidden="true" />
                  <input
                    value={reviewViewOptions.search}
                    onChange={(event) => updateReviewViewOptions('search', event.target.value)}
                    placeholder="Search title, path, or source (^prefix = filename starts with)"
                  />
                </label>
              </div>
              <div className="list-toolbar__row list-toolbar__row--controls">
                <div className="toolbar-group">
                  <span className="toolbar-group__label">View</span>
                  <div className="view-mode-toggle" role="group" aria-label="Review view mode">
                    <button
                      type="button"
                      className={`secondary-button icon-only-button ${reviewViewMode === 'list' ? 'is-active' : ''}`}
                      onClick={() => setReviewViewMode('list')}
                      aria-label="List view"
                      title="List view"
                    >
                      <span className="button-icon">
                        <List aria-hidden="true" />
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`secondary-button icon-only-button ${reviewViewMode === 'compact' ? 'is-active' : ''}`}
                      onClick={() => setReviewViewMode('compact')}
                      aria-label="Compact view"
                      title="Compact view"
                    >
                      <span className="button-icon">
                        <ListChecks aria-hidden="true" />
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`secondary-button icon-only-button ${reviewViewMode === 'grid' ? 'is-active' : ''}`}
                      onClick={() => setReviewViewMode('grid')}
                      aria-label="Grid view"
                      title="Grid view"
                    >
                      <span className="button-icon">
                        <Grid2x2 aria-hidden="true" />
                      </span>
                    </button>
                  </div>
                  <button
                    type="button"
                    className={`secondary-button button-with-icon ${reviewViewOptions.sort === 'random' ? 'is-active' : ''}`}
                    onClick={triggerReviewRandom}
                    title={reviewViewOptions.sort === 'random' ? 'Refresh random order' : 'Random order'}
                  >
                    <span className="button-icon">
                      <Shuffle aria-hidden="true" />
                    </span>
                    <span>{reviewViewOptions.sort === 'random' ? 'Refresh random' : 'Random'}</span>
                  </button>
                </div>
                <div className="toolbar-group toolbar-group--tight">
                  <span className="toolbar-group__label">Selection</span>
                  <button
                    type="button"
                    className={`secondary-button ${isReviewSelectionMode ? 'is-active' : ''}`}
                    onClick={() => setIsReviewSelectionMode((current) => !current)}
                  >
                    {isReviewSelectionMode ? 'Done selecting' : 'Select'}
                  </button>
                </div>
                <label className="page-size-select">
                  <span className="muted">Per page</span>
                  <select value={state.review.limit} onChange={(event) => updateReviewPageSize(Number(event.target.value))}>
                    {[25, 50, 100, 200, 500, 1000].map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
            {isReviewSelectionMode && selectedReviewAssetIds.size > 0 ? (
              <div className="selection-workbench">
                <div className="selection-workbench__header">
                  <div className="selection-workbench__meta">
                    <span className="pill">{formatCount(selectedReviewAssetIds.size)} selected</span>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => setSelectedReviewAssetIds(new Set(state.review.assets.map((asset) => asset.id)))}
                    >
                      Select all on page
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => setSelectedReviewAssetIds(new Set())}
                    >
                      Clear
                    </button>
                  </div>
                  <div className="selection-toolbar-tabs" role="tablist" aria-label="Review selection tools">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={reviewSelectionPanel === 'tags'}
                      className={`secondary-button ${reviewSelectionPanel === 'tags' ? 'is-active' : ''}`}
                      onClick={() => setReviewSelectionPanel('tags')}
                    >
                      Tags
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={reviewSelectionPanel === 'actions'}
                      className={`secondary-button ${reviewSelectionPanel === 'actions' ? 'is-active' : ''}`}
                      onClick={() => setReviewSelectionPanel('actions')}
                    >
                      Actions
                    </button>
                  </div>
                </div>
                {reviewSelectionPanel === 'tags' ? (
                  <div className="bulk-action-bar">
                    <input
                      value={bulkReviewTags}
                      onChange={(event) => setBulkReviewTags(event.target.value)}
                      placeholder="Add tags to selected assets"
                    />
                    <button type="button" onClick={() => void applyBulkReviewTags()} disabled={isReviewSubmitting}>
                      Apply tags
                    </button>
                  </div>
                ) : (
                  <div className="bulk-action-bar">
                    <select
                      value={bulkReviewAction}
                      onChange={(event) => setBulkReviewAction(event.target.value as BulkAssetAction)}
                      disabled={isReviewSubmitting}
                      aria-label="Other actions for selected review assets"
                    >
                      <option value="">Other actions</option>
                      <option value="regenerateThumbnails">Regenerate thumbnails</option>
                      <option value="deleteSelected">Delete selected</option>
                    </select>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void runReviewBulkAction()}
                      disabled={isReviewSubmitting || !bulkReviewAction}
                    >
                      Run action
                    </button>
                  </div>
                )}
              </div>
            ) : null}
            {isReviewSelectionMode && selectedReviewAssetIds.size === 0 && state.review.assets.length > 0 ? (
              <div className="bulk-action-bar">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setSelectedReviewAssetIds(new Set(state.review.assets.map((asset) => asset.id)))}
                >
                  Select all on page
                </button>
              </div>
            ) : null}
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
              <div
                ref={reviewListRef}
                className={`asset-list asset-list--${reviewViewMode}`}
                tabIndex={0}
                onKeyDown={handleReviewListKeyDown}
                style={isReviewDetailOpen && reviewListHeight ? { height: `${reviewListHeight}px` } : undefined}
              >
                {state.review.assets.map((asset) => (
                  <AssetRow
                    key={asset.id}
                    asset={asset}
                    selected={selectedReviewAsset?.id === asset.id}
                    mode={reviewViewMode}
                    selectionMode={isReviewSelectionMode}
                    checked={selectedReviewAssetIds.has(asset.id)}
                    onCheckedChange={(checked) =>
                      setSelectedReviewAssetIds((current) => {
                        const next = new Set(current)
                        if (checked) {
                          next.add(asset.id)
                        } else {
                          next.delete(asset.id)
                        }
                        return next
                      })
                    }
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
                  onPointerDown={beginReviewDetailResize}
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
                        <div className="asset-detail-media">
                          <div className="asset-detail-heading-row asset-detail-heading-row--media">
                            <h3>{selectedReviewAssetDetail.title}</h3>
                          </div>
                          {selectedReviewAssetDetail.mediaAvailable ? (
                            <AssetVideoPreview
                              asset={{
                                id: selectedReviewAssetDetail.assetId,
                                title: selectedReviewAssetDetail.title,
                                path: selectedReviewAssetDetail.path,
                                videoUrl: selectedReviewAssetDetail.videoUrl,
                                primaryThumbnailUrl: selectedReviewAssetDetail.primaryThumbnailUrl,
                                duration: selectedReviewAssetDetail.duration,
                              }}
                              onCurrentTimeChange={setCurrentReviewPreviewSeconds}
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
                          <SceneThumbnailStrip
                            thumbnails={selectedReviewAssetDetail.sceneThumbnails}
                            busy={isReviewSubmitting}
                            onMakePrimary={(thumbnailId) => void makePrimaryThumbnail(thumbnailId)}
                            onTogglePin={(thumbnailId) => void toggleReviewThumbnailPin(thumbnailId)}
                            onRegenerate={() => void regenerateReviewThumbnails()}
                            onCaptureCurrentFrame={() => void captureReviewThumbnailAtCurrentTime()}
                            canCaptureCurrentFrame={selectedReviewAssetDetail.mediaAvailable}
                          />
                        </div>
                        <div>
                          <div className="asset-detail-heading-row asset-detail-heading-row--actions">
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
                            <button
                              type="button"
                              className="secondary-button icon-only-button"
                              onClick={() => {
                                recordPlayback(selectedReviewAssetDetail.assetId, 'vlc')
                                openVideoInVlc(selectedReviewAssetDetail.videoUrl)
                              }}
                              disabled={!selectedReviewAssetDetail.videoUrl}
                              title="Open in VLC"
                              aria-label="Open in VLC"
                            >
                              <span className="button-icon">
                                <IconBrandVlc aria-hidden="true" size={18} stroke={1.8} />
                              </span>
                            </button>
                            <button
                              type="button"
                              className="secondary-button icon-only-button"
                              onClick={() => {
                                recordPlayback(selectedReviewAssetDetail.assetId, 'browser')
                                openVideoInBrowser(selectedReviewAssetDetail.videoUrl)
                              }}
                              disabled={!selectedReviewAssetDetail.videoUrl}
                              title="Open in browser instead"
                              aria-label="Open in browser"
                            >
                              <span className="button-icon">
                                <Globe2 aria-hidden="true" />
                              </span>
                            </button>
                            <button
                              type="button"
                              className="secondary-button destructive-button icon-only-button"
                              onClick={() => void deleteReviewAssets([selectedReviewAsset.id])}
                              disabled={isReviewSubmitting}
                              title="Delete asset"
                              aria-label="Delete asset"
                            >
                              <span className="button-icon">
                                <Trash2 aria-hidden="true" />
                              </span>
                            </button>
                          </div>
                          <p className="asset-path">{selectedReviewAssetDetail.path}</p>
                          <p className="muted">{selectedReviewAssetDetail.sourceName ?? '-'}</p>
                          {selectedReviewAssetDetail.seriesName ? (
                            <p className="muted text-ellipsis" title={selectedReviewAssetDetail.seriesName}>
                              Series: {selectedReviewAssetDetail.seriesName}
                            </p>
                          ) : null}
                          {selectedReviewAssetDetail.tags.length ? (
                            <div className="tag-row">
                              {selectedReviewAssetDetail.tags.map((tag) => (
                                <span key={tag} className="pill">
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <dl className="stat-list">
                        <div>
                          <dt>Played</dt>
                          <dd>{selectedReviewAssetDetail.playCount}</dd>
                        </div>
                        <div>
                          <dt>Last played</dt>
                          <dd>{selectedReviewAssetDetail.lastPlayedAt ?? '-'}</dd>
                        </div>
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
                          <dt>Duplicates</dt>
                          <dd>{selectedReviewAssetDetail.duplicateCount > 0 ? `${selectedReviewAssetDetail.duplicateCount} related asset(s)` : '-'}</dd>
                        </div>
                        <div>
                          <dt>Duplicate paths</dt>
                          <dd>
                            {(selectedReviewAssetDetail.duplicatePaths ?? []).length ? (
                              <div className="duplicate-path-list">
                                {(selectedReviewAssetDetail.duplicatePaths ?? []).map((path) => (
                                  <code key={path} className="duplicate-path-item">
                                    {path}
                                  </code>
                                ))}
                              </div>
                            ) : (
                              '-'
                            )}
                          </dd>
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
            <section className="storage-overview-bar">
              <div className="storage-overview-bar__lead">
                <strong>Manage roots first, then presets and folder scope.</strong>
                <span>Folder selection stays local until you save.</span>
              </div>
              <div className="storage-overview-bar__stats">
                <span className="pill">{formatCount(state.storage?.storageRoots.length ?? 0)} roots</span>
                <span className="pill">{formatCount(state.storage?.watchFolders.length ?? 0)} watch folders</span>
                <span className="pill">{formatCount(state.storage?.presets.length ?? 0)} presets</span>
              </div>
            </section>

            <section className="panel">
              <div className="panel-heading">
                <div>
                  <span className="panel-kicker">ALIAS CHECK</span>
                  <h3>Check for roots that may point to the same underlying folders</h3>
                </div>
                <button type="button" className="secondary-button" onClick={() => void runStorageAliasAnalysis()} disabled={isRunningStorageAliasAnalysis}>
                  {isRunningStorageAliasAnalysis ? 'Checking...' : 'Check duplicate roots'}
                </button>
              </div>
              <p className="muted section-note">
                This compares indexed file signatures and relative paths across roots to detect NAS aliases, external disk remounts,
                and duplicated scan scopes without a full rescan.
              </p>
              {storageAliasAnalysis ? (
                <div className="storage-alias-results">
                  <div className="storage-alias-results__summary">
                    <span className="pill">{formatCount(storageAliasAnalysis.scannedRootCount)} roots checked</span>
                    <span className="pill">{formatCount(storageAliasAnalysis.candidates.length)} candidate pairs</span>
                    <span className="muted">Generated {storageAliasAnalysis.generatedAt}</span>
                  </div>
                  {storageAliasAnalysis.candidates.length ? (
                    <div className="storage-alias-results__list">
                      {storageAliasAnalysis.candidates.map((candidate: StorageAliasCandidate) => (
                        <article key={`${candidate.rootAId}:${candidate.rootBId}`} className="storage-alias-card">
                          <div className="storage-alias-card__header">
                            <div>
                              <h4>{candidate.rootAName} / {candidate.rootBName}</h4>
                              <p className="muted section-note">{candidate.assessment}</p>
                            </div>
                            <div className="storage-alias-card__badges">
                              <span className="pill pill--warning">Score {candidate.confidenceScore}</span>
                              <span className="pill">{formatPercent(candidate.smallerRootOverlapRatio * 100)} overlap</span>
                            </div>
                          </div>
                          <div className="storage-alias-card__proposal">
                            <strong>Suggested fix</strong>
                            <span>
                              Keep <strong>{candidate.recommendedKeepRootName}</strong> as canonical and disable Inbox watch folders on{' '}
                              <strong>{candidate.recommendedDisableRootName}</strong>.
                            </span>
                          </div>
                          <dl className="storage-alias-card__facts">
                            <div><dt>Root A</dt><dd className="path">{candidate.rootAPath}</dd></div>
                            <div><dt>Root B</dt><dd className="path">{candidate.rootBPath}</dd></div>
                            <div><dt>Shared signatures</dt><dd>{formatCount(candidate.sharedSignatureCount)}</dd></div>
                            <div><dt>Shared relative paths</dt><dd>{formatCount(candidate.sharedRelativePathCount)}</dd></div>
                            <div><dt>Overlap bytes</dt><dd>{formatBytes(candidate.overlapBytesEstimate)}</dd></div>
                            <div><dt>Shared file estimate</dt><dd>{formatCount(candidate.sharedInstanceEstimate)}</dd></div>
                          </dl>
                          {candidate.sampleRelativePaths.length ? (
                            <div className="storage-root-card__summary">
                              {candidate.sampleRelativePaths.map((relativePath) => (
                                <span key={relativePath} className="pill">{relativePath}</span>
                              ))}
                            </div>
                          ) : null}
                          <div className="storage-alias-card__recommendations">
                            {candidate.recommendations.map((item) => (
                              <p key={item}>{item}</p>
                            ))}
                          </div>
                          <div className="storage-alias-card__actions">
                            <button
                              type="button"
                              onClick={() => void applyStorageAliasRemediation(candidate)}
                              disabled={
                                isSavingStorage ||
                                isRunningStorageAliasAnalysis ||
                                applyingStorageAliasKey === `${candidate.rootAId}:${candidate.rootBId}`
                              }
                            >
                              {applyingStorageAliasKey === `${candidate.rootAId}:${candidate.rootBId}`
                                ? 'Applying...'
                                : `Apply fix to ${candidate.recommendedDisableRootName}`}
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="table-note">No high-overlap root pairs were detected in the current profile.</p>
                  )}
                </div>
              ) : (
                <p className="table-note">Run the check to see likely alias roots and cleanup guidance.</p>
              )}
            </section>

            <section className="panel">
              <div className="panel-heading">
                <div>
                  <span className="panel-kicker">DIRECT IMPORT</span>
                  <h3>Upload files without a full scan</h3>
                </div>
              </div>
              <div className="form-grid form-grid--compact">
                <label className="field">
                  <span>Destination root</span>
                  <select
                    value={uploadTargetRootId}
                    onChange={(event) => setUploadTargetRootId(event.target.value)}
                    disabled={isUploadingFiles}
                  >
                    <option value="">Managed uploads (profile-local)</option>
                    {uploadableRoots.map((root) => (
                      <option key={root.id} value={root.id}>
                        {root.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Files</span>
                  <input
                    ref={uploadInputRef}
                    type="file"
                    multiple
                    onChange={(event) => setUploadFiles(Array.from(event.target.files ?? []))}
                    disabled={isUploadingFiles}
                  />
                </label>
              </div>
              <p className="table-note">
                Browser uploads are stored into the selected InboxSource root. If none is selected, they go to this profile&apos;s managed upload area.
              </p>
              <div className="review-command-group">
                <button
                  type="button"
                  onClick={() => void submitUploadFiles()}
                  disabled={isUploadingFiles || uploadFiles.length === 0}
                >
                  {isUploadingFiles ? 'Uploading...' : 'Upload files'}
                </button>
                <span className="summary-label">
                  {uploadFiles.length > 0 ? `${formatCount(uploadFiles.length)} selected` : 'No files selected'}
                </span>
              </div>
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
                          <p className="asset-path">{root.path}</p>
                        </div>
                        <div className="storage-root-card__meta">
                          <span className="pill">{root.availability}</span>
                          <span className="pill">{formatCount(rootWatchFolders.length)} watched</span>
                        </div>
                      </div>
                      <dl className="storage-root-card__facts">
                        <div>
                          <dt>Scope</dt>
                          <dd>
                            {useEntireRoot
                              ? 'Entire root'
                              : rootWatchFolders.length
                                ? `${rootWatchFolders.length} selected`
                                : 'Not set'}
                          </dd>
                        </div>
                        <div>
                          <dt>Presets</dt>
                          <dd>{formatCount(root.dependentPresetCount)}</dd>
                        </div>
                        <div>
                          <dt>Instances</dt>
                          <dd>{formatCount(root.dependentAssetInstanceCount)}</dd>
                        </div>
                      </dl>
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
                      {deleteBlockedReasons.length ? (
                        <p className="muted section-note">
                          In use by {deleteBlockedReasons.join(', ')}.
                        </p>
                      ) : null}
                      <div className="storage-root-card__actions">
                        <button
                          type="button"
                          className={isRootOpen ? '' : 'secondary-button'}
                          onClick={() => void openFolderSelection(root.id)}
                          disabled={isSavingStorage}
                        >
                          {isRootOpen ? 'Editing folders' : 'Select folders'}
                        </button>
                        <button type="button" className="secondary-button" onClick={() => beginEditStorageRoot(root.id)}>
                          Edit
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
                                <PanelRightClose aria-hidden="true" />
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
                          </dl>
                          <div className="table-actions">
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
                {inputRoots.length === 0 ? (
                  <article className="storage-root-card storage-root-card--empty">
                    <div className="storage-root-card__header">
                      <div>
                        <span className="panel-kicker">INPUT ROOTS</span>
                        <h3>No inbox source roots in this profile</h3>
                        <p className="muted section-note">
                          The current profile has no `InboxSource` storage root yet, so scan folder selection is not available.
                        </p>
                      </div>
                    </div>
                    <div className="storage-root-card__actions">
                      <button type="button" className="secondary-button" onClick={() => setSection('profiles')}>
                        Open Profiles
                      </button>
                      <button type="button" onClick={beginCreateStorageRoot}>
                        Create root
                      </button>
                    </div>
                  </article>
                ) : null}
              </div>
            </section>

            <details className="advanced-panel advanced-panel--section">
              <summary>Advanced storage maintenance</summary>
              <div className="advanced-panel__body">
                <details className="advanced-panel">
                  <summary>Edit storage roots</summary>
                  <div className="advanced-panel__body">
              <article className="panel panel--flat">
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
                  </div>
                </details>

                <details className="advanced-panel">
                  <summary>Edit organization presets</summary>
                  <div className="advanced-panel__body">
              <article className="panel panel--flat">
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
                  </div>
                </details>
                <details className="advanced-panel">
                  <summary>Watch scope</summary>
                  <div className="advanced-panel__body">
                <section className="panel panel--flat">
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
                  </div>
                </details>
                <details className="advanced-panel">
                  <summary>Runtime tuning</summary>
                  <div className="advanced-panel__body">
                <section className="panel panel--flat">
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
                  </div>
                </details>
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
                  <div className="panel-heading-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void startOrganizationQueue()}
                      disabled={isStartingOrganization || isOrganizationRunning || organizationJobSummary.queued === 0}
                    >
                      {isStartingOrganization ? 'Starting...' : 'Run sorting jobs'}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void retryFailedOrganizationJobs()}
                      disabled={organizationJobSummary.failed === 0}
                    >
                      Retry failed sorting
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void retryFailedMediaJobs()}
                      disabled={mediaJobSummary.failed === 0}
                    >
                      Retry failed media
                    </button>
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
                      <div><dt>Excluded</dt><dd>{formatCount(mediaJobSummary.excluded)}</dd></div>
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
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() =>
                              job.queue === 'Organization'
                                ? void retryOrganizationJob(job.id)
                                : void retryMediaJob(job.id)
                            }
                          >
                            Retry
                          </button>
                          {job.queue === 'Media' ? (
                            <button
                              type="button"
                              className="secondary-button"
                              onClick={() => void excludeMediaJob(job.id)}
                            >
                              Exclude
                            </button>
                          ) : null}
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
                        <th>Action</th>
                        <th>Status</th>
                        <th>Requested</th>
                        <th>Error</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.jobs?.organizationJobs.slice(0, 100).map((job) => (
                        <tr key={job.id}>
                          <td>{job.assetId ?? job.id}</td>
                          <td>{job.action ?? '-'}</td>
                          <td><span className={jobStatusPillClass(job.status)}>{normalizeStatusLabel(job.status)}</span></td>
                          <td>{formatEpochMs(job.requestedAtEpochMs)}</td>
                          <td>{job.errorMessage ?? '-'}</td>
                          <td>
                            <div className="table-actions">
                              <button
                                type="button"
                                className="secondary-button"
                                onClick={() => openAssetFromJobs('Organization', job.assetId)}
                                disabled={!job.assetId}
                              >
                                Open asset
                              </button>
                              {job.status === 'Failed' ? (
                                <button
                                  type="button"
                                  className="secondary-button"
                                  onClick={() => void retryOrganizationJob(job.id)}
                                >
                                  Retry
                                </button>
                              ) : null}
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
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.jobs?.mediaJobs.slice(0, 100).map((job) => (
                        <tr key={job.id}>
                          <td>{job.assetId ?? job.id}</td>
                          <td><span className={jobStatusPillClass(job.status)}>{normalizeStatusLabel(job.status)}</span></td>
                          <td>{formatEpochMs(job.requestedAtEpochMs)}</td>
                          <td>{job.errorMessage ?? '-'}</td>
                          <td>
                            <div className="table-actions">
                              <button
                                type="button"
                                className="secondary-button"
                                onClick={() => openAssetFromJobs('Media', job.assetId)}
                                disabled={!job.assetId}
                              >
                                Open asset
                              </button>
                              {job.status === 'Failed' || job.status === 'Cancelled' ? (
                                <button
                                  type="button"
                                  className="secondary-button"
                                  onClick={() => void retryMediaJob(job.id)}
                                >
                                  Retry
                                </button>
                              ) : null}
                              {job.status === 'Failed' ? (
                                <button
                                  type="button"
                                  className="secondary-button"
                                  onClick={() => void excludeMediaJob(job.id)}
                                >
                                  Exclude
                                </button>
                              ) : null}
                            </div>
                          </td>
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
      {profileCreateDialog.open ? (
        <div className="app-modal-backdrop" role="presentation">
          <div className="app-modal" role="dialog" aria-modal="true" aria-label="Create profile">
            <div className="app-modal__header">
              <h2>Create profile</h2>
              <button
                type="button"
                className="ghost-button"
                onClick={closeCreateProfileDialog}
                disabled={profileCreateDialog.submitting}
              >
                Close
              </button>
            </div>
            <label className="field">
              <span>Profile label</span>
              <input
                type="text"
                value={profileCreateDialog.label}
                onChange={(event) =>
                  setProfileCreateDialog((current) => ({ ...current, label: event.target.value }))
                }
                placeholder="Example: Private"
                disabled={profileCreateDialog.submitting}
              />
            </label>
            <div className="field">
              <span>Create mode</span>
              <div className="segmented-control">
                <button
                  type="button"
                  className={profileCreateDialog.mode === 'empty' ? 'active' : ''}
                  onClick={() =>
                    setProfileCreateDialog((current) => ({ ...current, mode: 'empty', estimate: null }))
                  }
                  disabled={profileCreateDialog.submitting}
                >
                  Empty profile
                </button>
                <button
                  type="button"
                  className={profileCreateDialog.mode === 'copy' ? 'active' : ''}
                  onClick={() =>
                    setProfileCreateDialog((current) => ({ ...current, mode: 'copy' }))
                  }
                  disabled={profileCreateDialog.submitting}
                >
                  Copy existing
                </button>
              </div>
            </div>
            {profileCreateDialog.mode === 'copy' ? (
              <>
                <label className="field">
                  <span>Copy from</span>
                  <select
                    value={profileCreateDialog.sourceProfileId}
                    onChange={(event) =>
                      setProfileCreateDialog((current) => ({
                        ...current,
                        sourceProfileId: event.target.value,
                        estimate: null,
                      }))
                    }
                    disabled={profileCreateDialog.submitting}
                  >
                    {(state.profiles?.profiles ?? []).map((profile) => (
                      <option key={profile.id} value={profile.id}>
                        {profile.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="app-modal__estimate">
                  <div className="app-modal__estimate-row">
                    <strong>Copy estimate</strong>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void loadProfileCopyEstimate(profileCreateDialog.sourceProfileId)}
                      disabled={profileCreateDialog.estimating || profileCreateDialog.submitting || !profileCreateDialog.sourceProfileId}
                    >
                      {profileCreateDialog.estimating ? 'Estimating...' : 'Refresh estimate'}
                    </button>
                  </div>
                  {profileCreateDialog.estimate ? (
                    <dl className="definition-grid">
                      <div>
                        <dt>Assets</dt>
                        <dd>{formatCount(profileCreateDialog.estimate.assetCount)}</dd>
                      </div>
                      <div>
                        <dt>DB size</dt>
                        <dd>{formatBytes(profileCreateDialog.estimate.databaseSizeBytes)}</dd>
                      </div>
                      <div>
                        <dt>Thumbnails</dt>
                        <dd>{formatBytes(profileCreateDialog.estimate.thumbnailSizeBytes)}</dd>
                      </div>
                      <div>
                        <dt>Total copy</dt>
                        <dd>{formatBytes(profileCreateDialog.estimate.totalCopySizeBytes)}</dd>
                      </div>
                      <div>
                        <dt>Estimated time</dt>
                        <dd>{formatDurationSeconds(profileCreateDialog.estimate.estimatedDurationSeconds)}</dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="table-note">Choose a source profile to estimate assets, DB size, thumbnails, and copy time.</p>
                  )}
                  <p className="table-note">
                    During profile copy the screen is locked and no other actions should be performed.
                  </p>
                </div>
              </>
            ) : null}
            <div className="app-modal__actions">
              <button type="button" className="ghost-button" onClick={closeCreateProfileDialog} disabled={profileCreateDialog.submitting}>
                Cancel
              </button>
              <button type="button" className="secondary-button" onClick={() => void createProfile()} disabled={profileCreateDialog.submitting}>
                {profileCreateDialog.submitting ? 'Creating...' : 'Create profile'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {profilePasscodeDialog.open ? (
        <div className="app-modal-backdrop" role="presentation">
          <div className="app-modal" role="dialog" aria-modal="true" aria-label="Profile passcode">
            <div className="app-modal__header">
              <h2>
                {profilePasscodeDialog.mode === 'unlock'
                  ? `Unlock ${profilePasscodeDialog.profileLabel}`
                  : profilePasscodeDialog.mode === 'remove'
                    ? `Remove code from ${profilePasscodeDialog.profileLabel}`
                    : profilePasscodeDialog.mode === 'change'
                      ? `Change code for ${profilePasscodeDialog.profileLabel}`
                      : `Lock ${profilePasscodeDialog.profileLabel}`}
              </h2>
              <button
                type="button"
                className="ghost-button"
                onClick={closeProfilePasscodeDialog}
                disabled={profilePasscodeDialog.submitting}
              >
                Close
              </button>
            </div>
            {(profilePasscodeDialog.mode === 'change' || profilePasscodeDialog.mode === 'remove') ? (
              <label className="field">
                <span>Current passcode</span>
                <input
                  type="password"
                  value={profilePasscodeDialog.currentPasscode}
                  onChange={(event) =>
                    setProfilePasscodeDialog((current) => ({ ...current, currentPasscode: event.target.value }))
                  }
                  placeholder="Current code"
                  disabled={profilePasscodeDialog.submitting}
                />
              </label>
            ) : null}
            {profilePasscodeDialog.mode !== 'remove' ? (
              <label className="field">
                <span>{profilePasscodeDialog.mode === 'unlock' ? 'Passcode' : 'New passcode'}</span>
                <input
                  type="password"
                  value={profilePasscodeDialog.passcode}
                  onChange={(event) =>
                    setProfilePasscodeDialog((current) => ({ ...current, passcode: event.target.value }))
                  }
                  placeholder="At least 4 characters"
                  disabled={profilePasscodeDialog.submitting}
                />
              </label>
            ) : null}
            {(profilePasscodeDialog.mode === 'set' || profilePasscodeDialog.mode === 'change') ? (
              <label className="field">
                <span>Confirm passcode</span>
                <input
                  type="password"
                  value={profilePasscodeDialog.confirmPasscode}
                  onChange={(event) =>
                    setProfilePasscodeDialog((current) => ({ ...current, confirmPasscode: event.target.value }))
                  }
                  placeholder="Repeat the passcode"
                  disabled={profilePasscodeDialog.submitting}
                />
              </label>
            ) : null}
            <p className="table-note">
              Locked profiles require the correct passcode before the local API will switch into them.
            </p>
            <div className="app-modal__actions">
              <button
                type="button"
                className="ghost-button"
                onClick={closeProfilePasscodeDialog}
                disabled={profilePasscodeDialog.submitting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => void submitProfilePasscodeDialog()}
                disabled={profilePasscodeDialog.submitting}
              >
                {profilePasscodeDialog.submitting
                  ? 'Working...'
                  : profilePasscodeDialog.mode === 'unlock'
                    ? 'Unlock profile'
                    : profilePasscodeDialog.mode === 'remove'
                      ? 'Remove code'
                      : profilePasscodeDialog.mode === 'change'
                        ? 'Save new code'
                        : 'Lock profile'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {globalOverlay.visible ? (
        <div className="screen-lock" role="alert" aria-live="assertive">
          <div className="screen-lock__spinner" />
          <strong>{globalOverlay.title}</strong>
          <p>{globalOverlay.detail}</p>
        </div>
      ) : null}
    </main>
  )
}
