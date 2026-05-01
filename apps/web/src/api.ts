export type HealthResponse = {
  status: string
  apiVersion: string
  appDataDir: string
  currentProfileId: string
  desktopWorkerExecutable: string
  desktopWorkerAvailable: boolean
}

export type ProfileSummary = {
  id: string
  label: string
  locked: boolean
  unlockRequired: boolean
  appDataDir: string
  createdAtEpochMs: number
  lastOpenedAtEpochMs: number | null
}

export type ProfilesResponse = {
  currentProfileId: string
  profiles: ProfileSummary[]
}

export type ProfileCopyEstimateResponse = {
  sourceProfileId: string
  assetCount: number
  databaseSizeBytes: number
  thumbnailSizeBytes: number
  totalCopySizeBytes: number
  estimatedDurationSeconds: number
}

export type OperationLockResponse = {
  active: boolean
  kind: string | null
  message: string | null
  startedAtEpochMs: number | null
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
  organizationSummary: MediaSummary
  scanSummary: ScanSummary
  mediaSummary: MediaSummary
}

export type AnalyticsBucket = {
  label: string
  assetCount: number
  totalSizeBytes: number
  totalDurationMs: number
}

export type DuplicateGroup = {
  signature: string
  assetCount: number
  totalSizeBytes: number
  reclaimableSizeBytes: number
  sampleTitles: string[]
}

export type AnalyticsResponse = {
  totalAssets: number
  totalPresentAssets: number
  totalSizeBytes: number
  totalDurationMs: number
  averageSizeBytes: number
  averageDurationMs: number
  duplicateGroupCount: number
  duplicateAssetCount: number
  duplicateSizeBytes: number
  reclaimableSizeBytesEstimate: number
  bySource: AnalyticsBucket[]
  byReviewStatus: AnalyticsBucket[]
  byMediaHealth: AnalyticsBucket[]
  byFileSizeBand: AnalyticsBucket[]
  byImportMonth: AnalyticsBucket[]
  byDurationBand: AnalyticsBucket[]
  byPlayCountBand: AnalyticsBucket[]
  topDuplicateGroups: DuplicateGroup[]
}

export type InboxAsset = {
  id: string
  title: string
  seriesName: string | null
  path: string
  duration: string
  primaryThumbnailUrl: string | null
  previewThumbnailUrls: string[]
  sourceName: string | null
  duplicateCount: number
  rating: number | null
  playCount: number
  lastPlayedAt: string | null
  tags: string[]
  importedAt: string
  reviewStatus: string
  metadataStatus: string
  thumbnailStatus: string
  mediaHealthStatus: string
}

export type PagedAssetResponse = {
  total: number
  limit: number
  offset: number
  assets: InboxAsset[]
}

export type AssetListQuery = {
  limit?: number
  offset?: number
  search?: string
  sort?: string
  randomSeed?: number
  sourceName?: string
  tag?: string
  reviewStatus?: string
  metadataStatus?: string
  thumbnailStatus?: string
  mediaHealthStatus?: string
}

export type JobsResponse = {
  organizationJobs: Array<{
    id: string
    assetId: string | null
    presetId: string | null
    action: string | null
    sourcePath: string | null
    destinationPath: string | null
    status: string
    requestedAtEpochMs: number
    startedAtEpochMs: number | null
    completedAtEpochMs: number | null
    errorMessage: string | null
  }>
  mediaJobs: Array<{
    id: string
    assetId: string | null
    presetId: string | null
    action: string | null
    sourcePath: string | null
    destinationPath: string | null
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
  dependentWatchFolderCount: number
  dependentPresetCount: number
  dependentAssetInstanceCount: number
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

export type FolderTreeNode = {
  name: string
  fullPath: string
  relativePath: string
  hasChildren: boolean
  children: FolderTreeNode[]
}

export type StorageConfigurationResponse = {
  storageRoots: StorageRoot[]
  watchFolders: WatchFolder[]
  presets: Preset[]
  runtimeSettings: {
    scanConcurrency: number
    mediaConcurrency: number
  }
}

export type StorageAliasCandidate = {
  rootAId: string
  rootAName: string
  rootAPath: string
  rootBId: string
  rootBName: string
  rootBPath: string
  sharedSignatureCount: number
  sharedInstanceEstimate: number
  sharedRelativePathCount: number
  overlapBytesEstimate: number
  rootAPresentInstanceCount: number
  rootBPresentInstanceCount: number
  smallerRootOverlapRatio: number
  confidenceScore: number
  assessment: string
  recommendedKeepRootId: string
  recommendedKeepRootName: string
  recommendedDisableRootId: string
  recommendedDisableRootName: string
  recommendations: string[]
  sampleRelativePaths: string[]
}

export type StorageAliasAnalysisResponse = {
  generatedAt: string
  scannedRootCount: number
  candidates: StorageAliasCandidate[]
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
  title: string
  seriesName: string | null
  path: string
  videoUrl: string | null
  primaryThumbnailUrl: string | null
  sourceName: string | null
  duplicateCount: number
  duplicatePaths: string[]
  rating: number | null
  playCount: number
  lastPlayedAt: string | null
  tags: string[]
  fileSizeBytes: number | null
  importedAt: string
  duration: string
  resolution: string
  reviewStatus: string
  metadataStatus: string
  thumbnailStatus: string
  mediaHealthStatus: string
  mediaAvailable: boolean
  mediaError: string | null
  sceneThumbnails: SceneThumbnail[]
}

export type OperationResponse = {
  accepted: boolean
  message: string
}

export type FileImportResponse = {
  accepted: boolean
  importedCount: number
  skippedCount: number
  targetRootId: string
  targetRootName: string
  managedRootUsed: boolean
  message: string
}

export type TagSuggestionsResponse = {
  tags: string[]
}

function resolveApiBaseUrl() {
  const runtimeConfiguredBaseUrl = (
    window as typeof window & { __GHIACCIO_API_BASE_URL__?: string }
  ).__GHIACCIO_API_BASE_URL__?.trim()
  const configuredBaseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim()
  const fallbackPort = (import.meta.env.VITE_API_PORT as string | undefined)?.trim() || '43121'

  if (runtimeConfiguredBaseUrl) {
    return runtimeConfiguredBaseUrl.replace(/\/$/, '')
  }

  if (!configuredBaseUrl) {
    const currentPort = window.location.port
    if (currentPort && !['1420', '1421', '1425'].includes(currentPort)) {
      return window.location.origin
    }
    return `${window.location.protocol}//${window.location.hostname}:${fallbackPort}`
  }

  try {
    const url = new URL(configuredBaseUrl)
    const isLoopbackTarget =
      url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1'
    const isRemotePageHost =
      window.location.hostname !== '127.0.0.1' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '::1'

    if (isLoopbackTarget && isRemotePageHost) {
      url.hostname = window.location.hostname
      return url.toString().replace(/\/$/, '')
    }

    return configuredBaseUrl.replace(/\/$/, '')
  } catch {
    return `${window.location.protocol}//${window.location.hostname}:${fallbackPort}`
  }
}

const apiBaseUrl = resolveApiBaseUrl()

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

async function requestFormData<T>(path: string, body: FormData): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    method: 'POST',
    body,
  })

  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`
    try {
      const errorBody = (await response.json()) as { error?: string }
      if (errorBody.error) message = errorBody.error
    } catch {
    }
    throw new Error(message)
  }

  return (await response.json()) as T
}

function withPaging(path: string, input?: AssetListQuery) {
  const url = new URL(`${apiBaseUrl}${path}`)
  if (input?.limit != null) url.searchParams.set('limit', String(input.limit))
  if (input?.offset != null) url.searchParams.set('offset', String(input.offset))
  if (input?.search) url.searchParams.set('search', input.search)
  if (input?.sort) url.searchParams.set('sort', input.sort)
  if (input?.randomSeed != null) url.searchParams.set('randomSeed', String(input.randomSeed))
  if (input?.sourceName) url.searchParams.set('sourceName', input.sourceName)
  if (input?.tag) url.searchParams.set('tag', input.tag)
  if (input?.reviewStatus) url.searchParams.set('reviewStatus', input.reviewStatus)
  if (input?.metadataStatus) url.searchParams.set('metadataStatus', input.metadataStatus)
  if (input?.thumbnailStatus) url.searchParams.set('thumbnailStatus', input.thumbnailStatus)
  if (input?.mediaHealthStatus) url.searchParams.set('mediaHealthStatus', input.mediaHealthStatus)
  return `${url.pathname}${url.search}`
}

function withQuery(path: string, input?: Record<string, string | undefined>) {
  const url = new URL(`${apiBaseUrl}${path}`)
  Object.entries(input ?? {}).forEach(([key, value]) => {
    if (value != null && value !== '') {
      url.searchParams.set(key, value)
    }
  })
  return `${url.pathname}${url.search}`
}

export const api = {
  baseUrl: apiBaseUrl,
  health: () => request<HealthResponse>('/health'),
  version: () => request<VersionResponse>('/version'),
  dashboard: () => request<DashboardResponse>('/api/v1/dashboard'),
  analytics: () => request<AnalyticsResponse>('/api/v1/analytics'),
  inbox: (input?: AssetListQuery, init?: RequestInit) =>
    request<PagedAssetResponse>(withPaging('/api/v1/inbox', input), init),
  jobs: () => request<JobsResponse>('/api/v1/jobs'),
  operationLock: () => request<OperationLockResponse>('/api/v1/operation-lock'),
  profiles: () => request<ProfilesResponse>('/api/v1/profiles'),
  createProfile: (input: { id?: string; label: string; copyFromProfileId?: string }) =>
    request<ProfilesResponse>('/api/v1/profiles', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  estimateProfileCopy: (sourceProfileId: string) =>
    request<ProfileCopyEstimateResponse>('/api/v1/profiles/copy-estimate', {
      method: 'POST',
      body: JSON.stringify({ sourceProfileId }),
    }),
  switchProfile: (profileId: string, passcode?: string) =>
    request<OperationResponse>('/api/v1/profiles/switch', {
      method: 'POST',
      body: JSON.stringify({ profileId, passcode }),
    }),
  setProfileLock: (profileId: string, input: { passcode: string; currentPasscode?: string }) =>
    request<ProfilesResponse>(`/api/v1/profiles/${profileId}/lock`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  removeProfileLock: (profileId: string, input: { currentPasscode: string }) =>
    request<ProfilesResponse>(`/api/v1/profiles/${profileId}/lock`, {
      method: 'DELETE',
      body: JSON.stringify(input),
    }),
  storage: () => request<StorageConfigurationResponse>('/api/v1/storage'),
  storageAliasAnalysis: () => request<StorageAliasAnalysisResponse>('/api/v1/storage-alias-analysis'),
  applyStorageAliasRemediation: (input: { keepRootId: string; disableRootId: string }) =>
    request<OperationResponse>('/api/v1/storage-alias-analysis/remediate', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  uploadFiles: (files: File[], targetRootId?: string | null) => {
    const body = new FormData()
    if (targetRootId) {
      body.append('targetRootId', targetRootId)
    }
    for (const file of files) {
      body.append('files', file, file.name)
    }
    return requestFormData<FileImportResponse>('/api/v1/import/files', body)
  },
  tags: () => request<TagSuggestionsResponse>('/api/v1/tags'),
  reviewQueue: (input?: AssetListQuery, init?: RequestInit) =>
    request<PagedAssetResponse>(withPaging('/api/v1/review-queue', input), init),
  assetDetail: (assetId: string) => request<AssetDetailResponse>(`/api/v1/assets/${assetId}`),
  selectPrimaryThumbnail: (assetId: string, thumbnailId: string) =>
    request<OperationResponse>(`/api/v1/assets/${assetId}/thumbnails/${thumbnailId}/primary`, {
      method: 'POST',
    }),
  toggleThumbnailPin: (assetId: string, thumbnailId: string) =>
    request<OperationResponse>(`/api/v1/assets/${assetId}/thumbnails/${thumbnailId}/pin`, {
      method: 'POST',
    }),
  regenerateNonPrimaryThumbnails: (assetId: string) =>
    request<OperationResponse>(`/api/v1/assets/${assetId}/thumbnails/regenerate`, {
      method: 'POST',
    }),
  generateThumbnailAtCurrent: (assetId: string, timeSeconds: number) =>
    request<OperationResponse>(`/api/v1/assets/${assetId}/thumbnails/current`, {
      method: 'POST',
      body: JSON.stringify({ timeSeconds }),
    }),
  recordPlayback: (assetId: string, source: string) =>
    request<OperationResponse>(`/api/v1/assets/${assetId}/playback`, {
      method: 'POST',
      body: JSON.stringify({ source }),
    }),
  updateAssetRating: (assetId: string, rating: number | null) =>
    request<OperationResponse>(`/api/v1/assets/${assetId}/rating`, {
      method: 'POST',
      body: JSON.stringify({ rating }),
    }),
  deleteAsset: (assetId: string) =>
    request<OperationResponse>(`/api/v1/assets/${assetId}`, {
      method: 'DELETE',
    }),
  updateAssetTagsBulk: (assetIds: string[], tags: string[]) =>
    request<OperationResponse>('/api/v1/assets/bulk-tags', {
      method: 'POST',
      body: JSON.stringify({ assetIds, tags }),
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
  retryFailedMediaJobs: () =>
    request<OperationResponse>('/api/v1/media-jobs/retry-failed', { method: 'POST' }),
  retryMediaJob: (jobId: string) =>
    request<OperationResponse>(`/api/v1/media-jobs/${jobId}/retry`, { method: 'POST' }),
  excludeMediaJob: (jobId: string) =>
    request<OperationResponse>(`/api/v1/media-jobs/${jobId}/exclude`, { method: 'POST' }),
  startOrganizationQueue: () =>
    request<OperationResponse>('/api/v1/organization-jobs/process-queue', { method: 'POST' }),
  retryFailedOrganizationJobs: () =>
    request<OperationResponse>('/api/v1/organization-jobs/retry-failed', { method: 'POST' }),
  retryOrganizationJob: (jobId: string) =>
    request<OperationResponse>(`/api/v1/organization-jobs/${jobId}/retry`, { method: 'POST' }),
  saveStorageRoot: (input: {
    id?: string
    name: string
    path: string
    storageType: string
    role: string
    availability: string
    writable: boolean
  }) =>
    request<OperationResponse>('/api/v1/storage-roots', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deleteStorageRoot: (storageRootId: string) =>
    request<OperationResponse>(`/api/v1/storage-roots/${storageRootId}`, {
      method: 'DELETE',
    }),
  storageRootFolderTree: (storageRootId: string, input?: { relativePath?: string; maxDepth?: number }) =>
    request<FolderTreeNode[]>(
      withQuery(`/api/v1/storage-roots/${storageRootId}/folder-tree`, {
        relativePath: input?.relativePath,
        maxDepth: input?.maxDepth != null ? String(input.maxDepth) : undefined,
      }),
    ),
  saveFolderSelection: (
    storageRootId: string,
    input: { includeRoot: boolean; selectedRelativePaths: string[] },
  ) =>
    request<OperationResponse>(`/api/v1/storage-roots/${storageRootId}/folder-selection`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  savePreset: (input: {
    id?: string
    name: string
    action: string
    targetStorageRootId: string
    favoriteTargetStorageRootId: string | null
    favoriteCopyEnabled: boolean
    pathTemplate: string
    tags: string[]
  }) =>
    request<OperationResponse>(`/api/v1/${input.id ? `presets/${input.id}` : 'presets'}`, {
      method: input.id ? 'PUT' : 'POST',
      body: JSON.stringify(input),
    }),
  saveRuntimeSettings: (input: { scanConcurrency: number; mediaConcurrency: number }) =>
    request<OperationResponse>('/api/v1/runtime-settings', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deletePreset: (presetId: string) =>
    request<OperationResponse>(`/api/v1/presets/${presetId}`, {
      method: 'DELETE',
    }),
}

export function resolveApiUrl(path: string | null | undefined) {
  if (!path) return null
  if (path.startsWith('http://') || path.startsWith('https://')) return path
  return `${apiBaseUrl}${path}`
}
