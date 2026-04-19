export type BootstrapState = { databasePath: string; inboxModel: string; status: string }
export type DashboardWatchSource = {
  name: string
  path: string
  mode: string
  status: string
  note?: string | null
  assets: string
}
export type DashboardStorageTarget = {
  id: string
  name: string
  note: string
  path: string
  policy: string
  status?: string
  statusNote?: string | null
}
export type DashboardPreset = { id: string; name: string; action: string; result: string }
export type DashboardJobSummary = {
  queued: number
  running: number
  failed: number
  succeeded: number
}

export type DashboardScanSummary = {
  status: string
  filesScanned: number
  discoveredAssets: number
  changedAssets: number
  unchangedAssets: number
  missingAssets: number
  enqueuedMediaJobs: number
}

export type DashboardMediaSummary = {
  queued: number
  running: number
  failed: number
  succeeded: number
  estimatedRemainingSeconds: number | null
}

export type DashboardData = {
  watchSources: DashboardWatchSource[]
  storageTargets: DashboardStorageTarget[]
  presets: DashboardPreset[]
  sceneFrames: string[]
  jobSummary: DashboardJobSummary
  scanSummary: DashboardScanSummary
  mediaSummary: DashboardMediaSummary
}

export type StorageRootRow = {
  id: string
  name: string
  roleKey: string
  role: string
  storageType: string
  availability: string
  effectiveAvailability?: string
  availabilityNote?: string | null
  writable: boolean
  path: string
}

export type WatchFolderRow = {
  id: string
  storageRootId: string
  storageRootName: string
  area: string
  scanMode: string
  enabled: boolean
  effectiveAvailability?: string
  availabilityNote?: string | null
  path: string
}

export type PresetRow = {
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

export type StorageConfigurationData = {
  storageRoots: StorageRootRow[]
  watchFolders: WatchFolderRow[]
  presets: PresetRow[]
}

export type FolderTreeNode = {
  name: string
  fullPath: string
  relativePath: string
  hasChildren: boolean
  childrenLoaded: boolean
  children: FolderTreeNode[]
}

export type MediaToolsConfig = {
  ffmpegPath: string
  ffprobePath: string
  ffmpegVersion?: string | null
  ffprobeVersion?: string | null
}

export type ScanFilterConfig = {
  ignoreDotfiles: boolean
  minFileSizeMb: number
  ignoredNamePrefixes: string
}

export type InboxAssetRow = {
  id: string
  title: string
  sourceName: string
  sourceDetail: string
  sourceKey: string
  path: string
  fileAvailable: boolean
  thumbnailPath: string | null
  duration: string
  importedAtEpochMs: number | null
  importedAt: string
  fileTimestampEpochMs: number | null
  fileTimestamp: string
  resolution: string
  mediaHealthStatus: string
  mediaHealthNote: string | null
  reviewStatusKey: string
  reviewStatus: string
  tags: string[]
  retentionClass: string
  sceneLabel: string
  summary: string
}

export type SceneThumbnailRow = {
  id: string
  path: string
  timeMs: number | null
  isPrimary: boolean
  pinned: boolean
  source: string
  generatedAtEpochMs: number
}

export type AssetDetailData = {
  assetId: string
  sceneThumbnails: SceneThumbnailRow[]
}

export type ReviewQueueData = {
  assets: InboxAssetRow[]
  presets: DashboardPreset[]
  total: number
}

export type InboxPageData = {
  assets: InboxAssetRow[]
  presets: DashboardPreset[]
  availableSources: InboxSourceOption[]
  total: number
  offset: number
  limit: number
  hasMore: boolean
}
export type InboxSourceOption = { key: string; label: string; count: number }
export type OperationResult = { message: string }
export type JobExecutionResult = { processed: number; succeeded: number; failed: number; message: string }
export type DesktopServiceConfig = {
  apiPort: number
  webPort: number
  allowLanAccess: boolean
  autoLaunchAtLogin: boolean
  startHiddenOnLaunch: boolean
}

export type DesktopServiceStatus = {
  running: boolean
  pid: number | null
  apiPort: number
  apiUrl: string
  healthOk: boolean
  webRunning: boolean
  webPort: number
  webUrl: string
  webHealthOk: boolean
  allowLanAccess: boolean
  lastError: string | null
  logPath: string
  binaryPath: string | null
  webRootPath: string | null
  autoLaunchAtLogin: boolean
  startHiddenOnLaunch: boolean
}

export type Section = 'dashboard' | 'review' | 'inbox' | 'storage' | 'presets' | 'service'
export type InboxViewMode = 'grid' | 'list'
export type InboxSortKey = 'title' | 'source' | 'duration' | 'review' | 'importedAt' | 'fileTimestamp'
export type InboxSortDirection = 'asc' | 'desc'
export type InboxHealthFilter = 'healthyOnly' | 'all' | 'problemOnly'

export type StorageRootForm = {
  name: string
  path: string
  storageType: string
  role: string
  availability: string
  writable: boolean
}

export type WatchFolderForm = {
  name: string
  storageRootId: string
  path: string
  area: string
  scanMode: string
  enabled: boolean
}

export type PresetForm = {
  name: string
  targetStorageRootId: string
  targetPathTemplate: string
  action: string
  favoriteTargetStorageRootId: string
  favoriteCopyEnabled: boolean
  defaultTags: string
}

export const initialStorageRootForm: StorageRootForm = {
  name: '',
  path: '',
  storageType: 'Local',
  role: 'InboxSource',
  availability: 'Online',
  writable: true,
}

export const initialWatchFolderForm: WatchFolderForm = {
  name: '',
  storageRootId: '',
  path: '',
  area: 'Inbox',
  scanMode: 'Watch',
  enabled: true,
}

export const initialPresetForm: PresetForm = {
  name: '',
  targetStorageRootId: '',
  targetPathTemplate: '{yyyy}/{mm}/{dd}',
  action: 'Move',
  favoriteTargetStorageRootId: '',
  favoriteCopyEnabled: false,
  defaultTags: '',
}

export const initialMediaToolsForm: MediaToolsConfig = {
  ffmpegPath: '',
  ffprobePath: '',
  ffmpegVersion: null,
  ffprobeVersion: null,
}

export const initialScanFilterForm: ScanFilterConfig = {
  ignoreDotfiles: true,
  minFileSizeMb: 0,
  ignoredNamePrefixes: '._, ~$',
}

export const initialDesktopServiceConfig: DesktopServiceConfig = {
  apiPort: 43134,
  webPort: 1435,
  allowLanAccess: false,
  autoLaunchAtLogin: false,
  startHiddenOnLaunch: true,
}
