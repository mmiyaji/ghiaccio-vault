export type BootstrapState = { databasePath: string; inboxModel: string; status: string }
export type DashboardWatchSource = {
  name: string
  path: string
  mode: string
  status: string
  assets: string
}
export type DashboardStorageTarget = {
  id: string
  name: string
  note: string
  path: string
  policy: string
}
export type DashboardPreset = { id: string; name: string; action: string; result: string }
export type DashboardJobSummary = {
  queued: number
  running: number
  failed: number
  succeeded: number
}
export type DashboardData = {
  watchSources: DashboardWatchSource[]
  storageTargets: DashboardStorageTarget[]
  presets: DashboardPreset[]
  sceneFrames: string[]
  jobSummary: DashboardJobSummary
}

export type StorageRootRow = {
  id: string
  name: string
  role: string
  storageType: string
  availability: string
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

export type MediaToolsConfig = { ffmpegPath: string; ffprobePath: string }

export type InboxAssetRow = {
  id: string
  title: string
  sourceName: string
  path: string
  thumbnailPath: string | null
  duration: string
  resolution: string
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
  source: string
}

export type AssetDetailData = {
  assetId: string
  sceneThumbnails: SceneThumbnailRow[]
}

export type InboxPageData = {
  assets: InboxAssetRow[]
  presets: DashboardPreset[]
  total: number
  offset: number
  limit: number
  hasMore: boolean
}
export type OperationResult = { message: string }
export type JobExecutionResult = { processed: number; succeeded: number; failed: number; message: string }
export type Section = 'dashboard' | 'inbox' | 'storage' | 'presets'
export type InboxViewMode = 'grid' | 'list'
export type InboxSortKey = 'title' | 'source' | 'duration' | 'review'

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
}
