export type HealthResponse = {
  status: string
  apiVersion: string
  appDataDir: string
  desktopWorkerExecutable: string
  desktopWorkerAvailable: boolean
}

export type VersionResponse = {
  apiVersion: string
  appVersion: string
  dbSchemaVersion: string | null
  buildCommit: string | null
}

export type ScanSummary = {
  status: string
  filesScanned: number
  discoveredAssets: number
  changedAssets: number
  unchangedAssets: number
  missingAssets: number
  enqueuedMediaJobs: number
  startedAt: string | null
  completedAt: string | null
}

export type MediaSummary = {
  queued: number
  running: number
  failed: number
  succeeded: number
}

export type DashboardResponse = {
  storageRootCount: number
  watchFolderCount: number
  inboxAssetCount: number
  reviewAssetCount: number
  scanSummary: ScanSummary
  mediaSummary: MediaSummary
}

export type InboxAsset = {
  id: string
  title: string
  path: string
  videoUrl: string | null
  primaryThumbnailUrl: string | null
  sourceName: string | null
  fileSizeBytes: number | null
  importedAt: string
  duration: string
  resolution: string
  reviewStatus: string
  metadataStatus: string
  thumbnailStatus: string
  mediaHealthStatus: string
}

export type InboxResponse = {
  total: number
  assets: InboxAsset[]
}

export type JobsResponse = {
  organizationJobs: Array<{
    id: string
    assetId: string | null
    status: string
    requestedAtEpochMs: number
    startedAtEpochMs: number | null
    completedAtEpochMs: number | null
    errorMessage: string | null
  }>
  mediaJobs: Array<{
    id: string
    assetId: string | null
    status: string
    requestedAtEpochMs: number
    startedAtEpochMs: number | null
    completedAtEpochMs: number | null
    errorMessage: string | null
  }>
}

export type StorageRoot = {
  id: string
  name: string
  role: string
  storageType: string
  availability: string
  writable: boolean
  path: string
}

export type WatchFolder = {
  id: string
  storageRootId: string
  storageRootName: string | null
  area: string
  scanMode: string
  enabled: boolean
  path: string
}

export type Preset = {
  id: string
  name: string
  action: string
  targetStorageRootId: string
  targetStorageRootName: string | null
  favoriteTargetStorageRootId: string | null
  favoriteTargetStorageRootName: string | null
  pathTemplate: string
  tags: string[]
  favoriteCopyEnabled: boolean
}

export type StorageConfigurationResponse = {
  storageRoots: StorageRoot[]
  watchFolders: WatchFolder[]
  presets: Preset[]
}

export type ReviewQueueResponse = {
  total: number
  assets: InboxAsset[]
}

export type SceneThumbnail = {
  id: string
  imageUrl: string
  timeMs: number | null
  isPrimary: boolean
  pinned: boolean
  source: string
  generatedAtEpochMs: number
}

export type AssetDetailResponse = {
  assetId: string
  sceneThumbnails: SceneThumbnail[]
}

export type OperationResponse = {
  accepted: boolean
  message: string
}

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://127.0.0.1:43121'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  })

  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`
    try {
      const errorBody = (await response.json()) as { error?: string }
      if (errorBody.error) message = errorBody.error
    } catch {
      // Ignore JSON parse errors for non-JSON failures.
    }
    throw new Error(message)
  }

  return (await response.json()) as T
}

export const api = {
  baseUrl: apiBaseUrl,
  health: () => request<HealthResponse>('/health'),
  version: () => request<VersionResponse>('/version'),
  dashboard: () => request<DashboardResponse>('/api/v1/dashboard'),
  inbox: () => request<InboxResponse>('/api/v1/inbox'),
  jobs: () => request<JobsResponse>('/api/v1/jobs'),
  storage: () => request<StorageConfigurationResponse>('/api/v1/storage'),
  reviewQueue: () => request<ReviewQueueResponse>('/api/v1/review-queue'),
  assetDetail: (assetId: string) => request<AssetDetailResponse>(`/api/v1/assets/${assetId}`),
  selectPrimaryThumbnail: (assetId: string, thumbnailId: string) =>
    request<OperationResponse>(`/api/v1/assets/${assetId}/thumbnails/${thumbnailId}/primary`, {
      method: 'POST',
    }),
  toggleThumbnailPin: (assetId: string, thumbnailId: string) =>
    request<OperationResponse>(`/api/v1/assets/${assetId}/thumbnails/${thumbnailId}/pin`, {
      method: 'POST',
    }),
  applyReviewDecision: (assetId: string, input: { presetId: string; primaryThumbnailId: string | null; tags?: string[] }) =>
    request<OperationResponse>(`/api/v1/review-queue/${assetId}/apply`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deferReviewAsset: (assetId: string) =>
    request<OperationResponse>(`/api/v1/review-queue/${assetId}/defer`, {
      method: 'POST',
    }),
  startScan: () => request<OperationResponse>('/api/v1/scan-jobs', { method: 'POST' }),
  startMediaQueue: () =>
    request<OperationResponse>('/api/v1/media-jobs/process-queue', { method: 'POST' }),
}

export function resolveApiUrl(path: string | null | undefined) {
  if (!path) return null
  if (path.startsWith('http://') || path.startsWith('https://')) return path
  return `${apiBaseUrl}${path}`
}
