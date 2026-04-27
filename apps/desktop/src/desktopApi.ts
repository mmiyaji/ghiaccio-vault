import { convertFileSrc, invoke } from '@tauri-apps/api/core'

type JobStatus = 'Queued' | 'Running' | 'Failed' | 'Succeeded'
type ActionKind = 'Move' | 'Copy'

type MockStorageRoot = {
  id: string
  name: string
  role: string
  storageType: string
  availability: string
  effectiveAvailability?: string
  availabilityNote?: string | null
  writable: boolean
  path: string
}

type MockWatchFolder = {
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

type MockPreset = {
  id: string
  name: string
  action: ActionKind
  targetStorageRootId: string
  target: string
  favoriteTargetStorageRootId: string | null
  favoriteTarget: string | null
  pathTemplate: string
  tags: string[]
  favoriteCopyEnabled: boolean
}

type MockAsset = {
  id: string
  title: string
  sourceName: string
  sourceDetail: string
  sourceKey: string
  path: string
  fileAvailable: boolean
  thumbnailPath: string | null
  duration: string
  importedAtEpochMs: number
  importedAt: string
  fileTimestampEpochMs: number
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
  area: 'Inbox' | 'Organized'
}

type MockSceneThumbnail = {
  id: string
  assetId: string
  path: string
  timeMs: number | null
  isPrimary: boolean
  source: 'Auto' | 'UserSelected'
  pinned: boolean
  generatedAtEpochMs: number
}

type MockJob = {
  id: string
  assetId: string
  presetId: string
  action: ActionKind
  status: JobStatus
}

type MockState = {
  storageRoots: MockStorageRoot[]
  watchFolders: MockWatchFolder[]
  presets: MockPreset[]
  assets: MockAsset[]
  sceneThumbnails: MockSceneThumbnail[]
  jobs: MockJob[]
  mediaQueue: string[]
  latestScan: {
    status: string
    filesScanned: number
    discoveredAssets: number
    changedAssets: number
    unchangedAssets: number
    missingAssets: number
    enqueuedMediaJobs: number
  }
  mediaTools: {
    ffmpegPath: string
    ffprobePath: string
    ffmpegVersion?: string | null
    ffprobeVersion?: string | null
  }
  scanFilters: {
    ignoreDotfiles: boolean
    minFileSizeMb: number
    ignoredNamePrefixes: string
  }
  serviceConfig: {
    apiPort: number
    webPort: number
    allowLanAccess: boolean
    autoLaunchAtLogin: boolean
    startHiddenOnLaunch: boolean
  }
  serviceRunning: boolean
  servicePid: number | null
  serviceLastError: string | null
}

type FolderTreeNode = {
  name: string
  fullPath: string
  relativePath: string
  hasChildren: boolean
  childrenLoaded: boolean
  children: FolderTreeNode[]
}

function buildMockFolderTree(
  rootPath: string,
  children: Record<string, unknown>,
  currentDepth = 1,
  maxDepth = 2,
): FolderTreeNode[] {
  return Object.entries(children).map(([name, nested]) => {
    const fullPath = `${rootPath}/${name}`
    const nestedChildren =
      nested && typeof nested === 'object' ? (nested as Record<string, unknown>) : {}
    const hasChildren = Object.keys(nestedChildren).length > 0
    return {
      name,
      fullPath,
      relativePath: fullPath.replace(`${rootPath}/`, ''),
      hasChildren,
      childrenLoaded: currentDepth < maxDepth || !hasChildren,
      children:
        hasChildren && currentDepth < maxDepth
          ? buildMockFolderTree(fullPath, nestedChildren, currentDepth + 1, maxDepth).map(
              (child) => ({
                ...child,
                relativePath: child.fullPath.replace(`${rootPath}/`, ''),
              }),
            )
          : [],
    }
  })
}

function placeholderThumbnail(label: string, tone: 'default' | 'success' = 'default') {
  const palette =
    tone === 'success'
      ? { background: '#dff3e5', card: '#c6e8d0', text: '#1f5f36' }
      : { background: '#d9e6f5', card: '#b9cee8', text: '#1d3557' }
  return `data:image/svg+xml;utf8,${encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
      <rect width="640" height="360" fill="${palette.background}"/>
      <rect x="24" y="24" width="592" height="312" rx="18" fill="${palette.card}"/>
      <text x="40" y="314" fill="${palette.text}" font-size="28" font-family="Segoe UI, sans-serif">${label}</text>
    </svg>
  `)}`
}

function createInitialState(): MockState {
  const storageRoots: MockStorageRoot[] = [
    {
      id: 'root-nas-inbox',
      name: 'NAS Incoming',
      role: 'InboxSource',
      storageType: 'Network',
      availability: 'Online',
      writable: true,
      path: 'C:/mock/nas/incoming',
    },
    {
      id: 'root-capture-ssd',
      name: 'Capture SSD',
      role: 'InboxSource',
      storageType: 'Local',
      availability: 'Online',
      effectiveAvailability: 'Disconnected',
      availabilityNote: '外付けストレージが未接続か、ドライブレターまたはボリューム名が変わりました',
      writable: true,
      path: 'C:/mock/capture/drop',
    },
    {
      id: 'root-library',
      name: 'Library',
      role: 'Library',
      storageType: 'Local',
      availability: 'Online',
      writable: true,
      path: 'C:/mock/library',
    },
    {
      id: 'root-favorites',
      name: 'Favorites Mirror',
      role: 'FavoritesBackup',
      storageType: 'External',
      availability: 'Online',
      writable: true,
      path: 'C:/mock/favorites',
    },
  ]

  const watchFolders: MockWatchFolder[] = [
    {
      id: 'watch-nas-incoming',
      storageRootId: 'root-nas-inbox',
      storageRootName: 'NAS Incoming',
      area: 'Inbox',
      scanMode: 'Scheduled',
      enabled: true,
      path: 'C:/mock/nas/incoming',
    },
    {
      id: 'watch-capture-drop',
      storageRootId: 'root-capture-ssd',
      storageRootName: 'Capture SSD',
      area: 'Inbox',
      scanMode: 'Watch',
      enabled: true,
      effectiveAvailability: 'Disconnected',
      availabilityNote: '外付けストレージが未接続か、ドライブレターまたはボリューム名が変わりました',
      path: 'C:/mock/capture/drop',
    },
  ]

  const presets: MockPreset[] = [
    {
      id: 'preset-by-shot-date',
      name: '撮影日で整理',
      action: 'Move',
      targetStorageRootId: 'root-library',
      target: 'Library',
      favoriteTargetStorageRootId: null,
      favoriteTarget: null,
      pathTemplate: '{yyyy}/{mm}/{dd}',
      tags: ['sorted', 'date-based'],
      favoriteCopyEnabled: false,
    },
    {
      id: 'preset-favorite-copy',
      name: 'お気に入りを別保管しながら整理',
      action: 'Move',
      targetStorageRootId: 'root-library',
      target: 'Library',
      favoriteTargetStorageRootId: 'root-favorites',
      favoriteTarget: 'Favorites Mirror',
      pathTemplate: '{category}/{yyyy}/{mm}',
      tags: ['favorite-review'],
      favoriteCopyEnabled: true,
    },
  ]

  const assets: MockAsset[] = Array.from({ length: 180 }, (_, index) => {
    const assetNumber = index + 1
    const sourceName = assetNumber % 3 === 0 ? 'NAS Incoming' : 'Capture SSD'
    const durationMinutes = String((assetNumber % 54) + 1).padStart(2, '0')
    const durationSeconds = String((assetNumber * 7) % 60).padStart(2, '0')
    const importedAtEpochMs = Date.UTC(2025, (assetNumber % 12), ((assetNumber % 28) + 1), 10, assetNumber % 60)
    const fileTimestampEpochMs = importedAtEpochMs + 86_400_000
    return {
      id: `asset-sample-${String(assetNumber).padStart(3, '0')}`,
      title: `clip-${String(assetNumber).padStart(3, '0')}.mp4`,
      sourceName,
      sourceDetail: sourceName === 'NAS Incoming' ? 'incoming' : 'drop',
      sourceKey: sourceName === 'NAS Incoming' ? 'watch-nas-incoming' : 'watch-capture-drop',
      path: `C:/mock/${sourceName === 'NAS Incoming' ? 'nas/incoming' : 'capture/drop'}/clip-${String(assetNumber).padStart(3, '0')}.mp4`,
      fileAvailable: true,
      thumbnailPath: placeholderThumbnail(`clip-${String(assetNumber).padStart(3, '0')}`),
      duration: `${durationMinutes}:${durationSeconds}`,
      importedAtEpochMs,
      importedAt: new Date(importedAtEpochMs).toLocaleString('ja-JP', { hour12: false }),
      fileTimestampEpochMs,
      fileTimestamp: new Date(fileTimestampEpochMs).toLocaleString('ja-JP', { hour12: false }),
      resolution: assetNumber % 4 === 0 ? '3840x2160' : '1920x1080',
      mediaHealthStatus: assetNumber === 7 ? 'ProbeFailed' : 'Healthy',
      mediaHealthNote: assetNumber === 7 ? 'ffprobe failed while reading streams' : null,
      reviewStatusKey: assetNumber % 5 === 0 ? 'Triaged' : 'New',
      reviewStatus: assetNumber % 5 === 0 ? 'Triaged' : 'New',
      tags: assetNumber % 6 === 0 ? ['favorite', 'camera'] : ['camera'],
      retentionClass: assetNumber % 6 === 0 ? 'Favorite' : 'Normal',
      sceneLabel: '6 scene frames',
      summary: assetNumber % 6 === 0 ? 'keep mirror copy' : 'holiday inbox sample',
      area: 'Inbox',
    }
  })

  const sceneThumbnails = assets.flatMap((asset) => {
    const count = asset.id === 'asset-sample-002' ? 1 : 5
    const primaryIndex = count === 1 ? 0 : 2
    return Array.from({ length: count }, (_, index) => ({
      id: `${asset.id}:scene:${index + 1}`,
      assetId: asset.id,
      path: placeholderThumbnail(`${asset.title}-s${index + 1}`),
      timeMs: (index + 1) * 30_000,
      isPrimary: index === primaryIndex,
      source: 'Auto' as const,
      pinned: false,
      generatedAtEpochMs: Date.now() + index,
    }))
  })

  for (const asset of assets) {
    const primary = sceneThumbnails.find(
      (thumbnail) => thumbnail.assetId === asset.id && thumbnail.isPrimary,
    )
    asset.thumbnailPath = primary?.path ?? asset.thumbnailPath
  }

  return {
    storageRoots,
    watchFolders,
    presets,
    assets,
    sceneThumbnails,
    jobs: [],
    mediaQueue: [],
    latestScan: {
      status: 'Idle',
      filesScanned: 0,
      discoveredAssets: 0,
      changedAssets: 0,
      unchangedAssets: assets.length,
      missingAssets: 0,
      enqueuedMediaJobs: 0,
    },
    mediaTools: {
      ffmpegPath: '',
      ffprobePath: '',
      ffmpegVersion: null,
      ffprobeVersion: null,
    },
    scanFilters: {
      ignoreDotfiles: true,
      minFileSizeMb: 0,
      ignoredNamePrefixes: '._, ~$',
    },
    serviceConfig: {
      apiPort: 43134,
      webPort: 1435,
      allowLanAccess: false,
      autoLaunchAtLogin: false,
      startHiddenOnLaunch: true,
    },
    serviceRunning: false,
    servicePid: null,
    serviceLastError: null,
  }
}

function desktopServiceConfigurationPayload() {
  return mockState.serviceConfig
}

function desktopServiceStatusPayload() {
  return {
    running: mockState.serviceRunning,
    pid: mockState.servicePid,
    apiPort: mockState.serviceConfig.apiPort,
    apiUrl: `http://127.0.0.1:${mockState.serviceConfig.apiPort}`,
    healthOk: mockState.serviceRunning,
    webRunning: mockState.serviceRunning,
    webPort: mockState.serviceConfig.webPort,
    webUrl: `http://127.0.0.1:${mockState.serviceConfig.webPort}`,
    webHealthOk: mockState.serviceRunning,
    allowLanAccess: mockState.serviceConfig.allowLanAccess,
    lastError: mockState.serviceLastError,
    logPath: 'mock://desktop-controller.log',
    binaryPath: 'mock://ghiaccio-api.exe',
    webRootPath: 'mock://apps/web/dist',
    autoLaunchAtLogin: mockState.serviceConfig.autoLaunchAtLogin,
    startHiddenOnLaunch: mockState.serviceConfig.startHiddenOnLaunch,
  }
}

function saveDesktopServiceConfiguration(input: {
  apiPort?: number
  webPort?: number
  allowLanAccess?: boolean
  autoLaunchAtLogin?: boolean
  startHiddenOnLaunch?: boolean
}) {
  mockState.serviceConfig = {
    apiPort: Number(input.apiPort ?? 43134),
    webPort: Number(input.webPort ?? 1435),
    allowLanAccess: !!input.allowLanAccess,
    autoLaunchAtLogin: !!input.autoLaunchAtLogin,
    startHiddenOnLaunch: input.startHiddenOnLaunch ?? true,
  }
  return { message: 'Saved desktop controller settings' }
}

function startDesktopService() {
  mockState.serviceRunning = true
  mockState.servicePid = 43124
  mockState.serviceLastError = null
  return { message: 'Started API service' }
}

function stopDesktopService() {
  mockState.serviceRunning = false
  mockState.servicePid = null
  return { message: 'Stopped API service' }
}

function openDesktopServiceBrowser() {
  return { message: `Opened browser at http://127.0.0.1:${mockState.serviceConfig.webPort}` }
}

let mockState = createInitialState()

function isBrowserMockMode() {
  return typeof window !== 'undefined' && !(window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
}

function dashboardPayload() {
  return {
    watchSources: mockState.watchFolders.map((folder) => ({
      name: folder.storageRootName,
      path: folder.path,
      mode: folder.scanMode,
      status: folder.effectiveAvailability ?? 'Online',
      note: folder.availabilityNote ?? null,
      assets: folder.enabled ? '初回スキャン待ち' : '無効',
    })),
    storageTargets: mockState.storageRoots
      .filter((root) => root.role !== 'InboxSource')
      .map((root) => ({
        id: root.id,
        name: root.name,
        note: root.role,
        path: root.path,
        policy: root.role === 'FavoritesBackup' ? 'コピー保管' : '移動',
        status: root.effectiveAvailability ?? root.availability,
        statusNote: root.availabilityNote ?? null,
      })),
    presets: mockState.presets.map((preset) => ({
      id: preset.id,
      name: preset.name,
      action: preset.favoriteCopyEnabled ? `${preset.action} + Copy` : preset.action,
      result: preset.pathTemplate,
    })),
    sceneFrames: ['00:24', '00:48', '01:12', '01:36', '02:00', '02:24'],
    jobSummary: {
      queued: mockState.jobs.filter((job) => job.status === 'Queued').length,
      running: mockState.jobs.filter((job) => job.status === 'Running').length,
      failed: mockState.jobs.filter((job) => job.status === 'Failed').length,
      succeeded: mockState.jobs.filter((job) => job.status === 'Succeeded').length,
    },
    scanSummary: mockState.latestScan,
    mediaSummary: {
      queued: mockState.mediaQueue.length,
      running: 0,
      failed: 0,
      succeeded: 0,
      estimatedRemainingSeconds: mockState.mediaQueue.length * 12,
    },
  }
}
function configurationPayload() {
  return {
    storageRoots: mockState.storageRoots.map((root) => ({
      ...root,
      effectiveAvailability: root.effectiveAvailability ?? root.availability,
      availabilityNote: root.availabilityNote ?? null,
    })),
    watchFolders: mockState.watchFolders.map((folder) => ({
      ...folder,
      effectiveAvailability: folder.effectiveAvailability ?? 'Online',
      availabilityNote: folder.availabilityNote ?? null,
    })),
    presets: mockState.presets,
  }
}
function compareAssets(left: MockAsset, right: MockAsset, sortKey: string) {
  switch (sortKey) {
    case 'source':
      return left.sourceName.localeCompare(right.sourceName) || left.title.localeCompare(right.title)
    case 'duration':
      return left.duration.localeCompare(right.duration) || left.title.localeCompare(right.title)
    case 'review':
      return left.reviewStatus.localeCompare(right.reviewStatus) || left.title.localeCompare(right.title)
    case 'importedAt':
      return left.importedAtEpochMs - right.importedAtEpochMs || left.title.localeCompare(right.title)
    case 'fileTimestamp':
      return left.fileTimestampEpochMs - right.fileTimestampEpochMs || left.title.localeCompare(right.title)
    case 'title':
    default:
      return left.title.localeCompare(right.title)
  }
}

function inboxPayload(
  offset = 0,
  limit = 60,
  sortKey = 'title',
  sourceFilter = 'all',
  sortDirection = 'asc',
  reviewFilter = 'all',
  healthFilter = 'healthyOnly',
  searchQuery = '',
) {
  const assets = mockState.assets
    .filter((asset) => asset.area === 'Inbox')
    .filter((asset) => sourceFilter === 'all' || asset.sourceKey === sourceFilter)
    .filter((asset) => reviewFilter === 'all' || asset.reviewStatusKey === reviewFilter)
    .filter((asset) => {
      if (healthFilter === 'problemOnly') return asset.mediaHealthStatus !== 'Healthy'
      if (healthFilter === 'healthyOnly') return asset.mediaHealthStatus === 'Healthy'
      return true
    })
    .filter((asset) => {
      const query = searchQuery.trim().toLowerCase()
      if (!query) return true
      return [asset.title, asset.path, asset.sourceName, asset.sourceDetail, ...asset.tags]
        .join(' ')
        .toLowerCase()
        .includes(query)
    })
    .sort((left, right) => compareAssets(left, right, sortKey))
  if (sortDirection === 'desc') assets.reverse()
  const page = assets.slice(offset, offset + limit)
  const availableSources = mockState.assets
    .filter((asset) => asset.area === 'Inbox')
    .reduce<{ key: string; label: string; count: number }[]>((acc, asset) => {
      const existing = acc.find((source) => source.key === asset.sourceKey)
      if (existing) {
        existing.count += 1
      } else {
        acc.push({
          key: asset.sourceKey,
          label: `${asset.sourceName} / ${asset.sourceDetail}`,
          count: 1,
        })
      }
      return acc
    }, [])
  return {
    assets: page,
    presets: mockState.presets.map((preset) => ({
      id: preset.id,
      name: preset.name,
      action: preset.favoriteCopyEnabled ? `${preset.action} + Copy` : preset.action,
      result: preset.pathTemplate,
    })),
    availableSources,
    total: assets.length,
    offset,
    limit,
    hasMore: offset + page.length < assets.length,
  }
}

function mediaToolsPayload() {
  return mockState.mediaTools
}

function scanFilterPayload() {
  return mockState.scanFilters
}

function reviewQueuePayload() {
  const assets = mockState.assets
    .filter((asset) => asset.area === 'Inbox')
    .filter((asset) => asset.reviewStatusKey === 'New')
    .filter((asset) => asset.mediaHealthStatus === 'Healthy')
    .sort((left, right) => right.fileTimestampEpochMs - left.fileTimestampEpochMs)

  return {
    assets,
    presets: mockState.presets.map((preset) => ({
      id: preset.id,
      name: preset.name,
      action: preset.favoriteCopyEnabled ? `${preset.action} + Copy` : preset.action,
      result: preset.pathTemplate,
    })),
    total: assets.length,
  }
}

function addStorageRoot(input: {
  id?: string
  name: string
  path: string
  storageType: string
  role: string
  availability: string
  writable: boolean
}) {
  const id = input.id ?? `root-${input.name.toLowerCase().replace(/\s+/g, '-')}`
  const existingIndex = mockState.storageRoots.findIndex((item) => item.id === id)
  const next = {
    id,
    name: input.name,
    role: input.role,
    storageType: input.storageType,
    availability: input.availability,
    writable: input.writable,
    path: input.path,
  }
  if (existingIndex >= 0) {
    mockState.storageRoots[existingIndex] = {
      ...mockState.storageRoots[existingIndex],
      ...next,
    }
    mockState.watchFolders = mockState.watchFolders.map((folder) =>
      folder.storageRootId === id ? { ...folder, storageRootName: input.name } : folder,
    )
  } else {
    mockState.storageRoots.push(next)
  }
  return { message: `Saved storage root ${input.name}` }
}

function addWatchFolder(input: {
  id?: string
  name: string
  storageRootId: string
  path: string
  area: string
  scanMode: string
  enabled: boolean
}) {
  const root = mockState.storageRoots.find((item) => item.id === input.storageRootId)
  const id = input.id ?? `watch-${input.name.toLowerCase().replace(/\s+/g, '-')}`
  const next = {
    id,
    storageRootId: input.storageRootId,
    storageRootName: root?.name ?? 'Unknown',
    area: input.area,
    scanMode: input.scanMode,
    enabled: input.enabled,
    path: input.path,
  }
  const existingIndex = mockState.watchFolders.findIndex((item) => item.id === id)
  if (existingIndex >= 0) {
    mockState.watchFolders[existingIndex] = {
      ...mockState.watchFolders[existingIndex],
      ...next,
    }
  } else {
    mockState.watchFolders.push(next)
  }
  return { message: `Saved watch folder ${id}` }
}

function deleteStorageRoot(input: { id: string }) {
  const usedByWatchFolders = mockState.watchFolders.some((item) => item.storageRootId === input.id)
  if (usedByWatchFolders) {
    throw new Error('storage root is still used by watch folders')
  }
  const usedByPresets = mockState.presets.some(
    (item) => item.targetStorageRootId === input.id || item.favoriteTargetStorageRootId === input.id,
  )
  if (usedByPresets) {
    throw new Error('storage root is still used by presets')
  }
  mockState.storageRoots = mockState.storageRoots.filter((item) => item.id !== input.id)
  return { message: `Deleted storage root ${input.id}` }
}

function deleteWatchFolder(input: { id: string }) {
  mockState.watchFolders = mockState.watchFolders.filter((item) => item.id !== input.id)
  return { message: `Deleted watch folder ${input.id}` }
}

function storageRootFolderTree(input: { storageRootId: string }) {
  const root = mockState.storageRoots.find((item) => item.id === input.storageRootId)
  if (!root) return []
  const templates: Record<string, Record<string, unknown>> = {
    'root-nas-inbox': {
      apps: {
        raw: {},
        edited: {},
      },
      pictures: {
        camera_roll: {},
        exported: {},
      },
      desktop: {
        clips: {},
      },
    },
    'root-capture-ssd': {
      drop: {
        today: {},
        keep: {},
      },
      archive: {},
    },
  }
  const template = templates[root.id] ?? {
    sample: {},
    nested: { child: { deep: { leaf: {} } } },
  }
  const relativePath = (input as { relativePath?: string | null }).relativePath?.trim()
  const maxDepth = Math.max(1, Number((input as { maxDepth?: number }).maxDepth ?? 2))
  if (!relativePath) {
    return buildMockFolderTree(root.path, template, 1, maxDepth)
  }

  const segments = relativePath.split('/').filter(Boolean)
  let cursor: Record<string, unknown> = template
  let currentPath = root.path
  for (const segment of segments) {
    const next = cursor[segment]
    if (!next || typeof next !== 'object') return []
    cursor = next as Record<string, unknown>
    currentPath = `${currentPath}/${segment}`
  }

  return buildMockFolderTree(currentPath, cursor, 1, maxDepth).map((child) => ({
    ...child,
    relativePath: child.fullPath.replace(`${root.path}/`, ''),
  }))
}

function saveStorageRootFolderSelection(input: {
  storageRootId: string
  includeRoot: boolean
  selectedRelativePaths: string[]
}) {
  const root = mockState.storageRoots.find((item) => item.id === input.storageRootId)
  if (!root) throw new Error(`storage root not found: ${input.storageRootId}`)
  mockState.watchFolders = mockState.watchFolders.filter(
    (item) => !(item.storageRootId === input.storageRootId && item.area === 'Inbox'),
  )
  const nextPaths = input.includeRoot ? [''] : input.selectedRelativePaths
  for (const relativePath of nextPaths) {
    const path = relativePath ? `${root.path}/${relativePath}` : root.path
    mockState.watchFolders.push({
      id: `watch-${root.id}-${relativePath || 'root'}`.replace(/[^a-zA-Z0-9-]/g, '-'),
      storageRootId: root.id,
      storageRootName: root.name,
      area: 'Inbox',
      scanMode: 'Watch',
      enabled: true,
      path,
    })
  }
  return { message: `Saved folder selection for ${root.name}` }
}

function addPreset(input: {
  name: string
  targetStorageRootId: string
  targetPathTemplate: string
  action: ActionKind
  favoriteTargetStorageRootId: string | null
  favoriteCopyEnabled: boolean
  defaultTags: string[]
}) {
  const root = mockState.storageRoots.find((item) => item.id === input.targetStorageRootId)
  const favoriteRoot = mockState.storageRoots.find((item) => item.id === input.favoriteTargetStorageRootId)
  mockState.presets.push({
    id: `preset-${input.name.toLowerCase().replace(/\s+/g, '-')}`,
    name: input.name,
    action: input.action,
    targetStorageRootId: input.targetStorageRootId,
    target: root?.name ?? 'Unknown',
    favoriteTargetStorageRootId: input.favoriteTargetStorageRootId,
    favoriteTarget: favoriteRoot?.name ?? null,
    pathTemplate: input.targetPathTemplate,
    tags: input.defaultTags,
    favoriteCopyEnabled: input.favoriteCopyEnabled,
  })
  return { message: `Added preset ${input.name}` }
}

function queueOrganization(input: { assetId: string; presetId: string }) {
  const preset = mockState.presets.find((item) => item.id === input.presetId)
  const asset = mockState.assets.find((item) => item.id === input.assetId)
  if (!preset || !asset) return { message: 'Queue failed' }

  mockState.jobs.push({
    id: `job-${mockState.jobs.length + 1}`,
    assetId: asset.id,
    presetId: preset.id,
    action: preset.action,
    status: 'Queued',
  })

  if (preset.favoriteCopyEnabled) {
    mockState.jobs.push({
      id: `job-${mockState.jobs.length + 1}`,
      assetId: asset.id,
      presetId: preset.id,
      action: 'Copy',
      status: 'Queued',
    })
    asset.retentionClass = 'Favorite'
  }

  asset.reviewStatus = 'Triaged'
  asset.reviewStatusKey = 'Triaged'
  asset.tags = Array.from(new Set([...asset.tags, ...preset.tags]))
  return { message: `Queued ${preset.favoriteCopyEnabled ? 2 : 1} job(s)` }
}

function applyReviewDecision(input: {
  assetId: string
  presetId: string
  tags: string[]
  primaryThumbnailId: string | null
}) {
  if (input.primaryThumbnailId) {
    selectPrimaryThumbnail({ assetId: input.assetId, thumbnailId: input.primaryThumbnailId })
  }
  const asset = mockState.assets.find((item) => item.id === input.assetId)
  if (asset) {
    asset.tags = Array.from(new Set([...asset.tags, ...input.tags]))
  }
  const result = queueOrganization({ assetId: input.assetId, presetId: input.presetId })
  return { message: result.message.replace('Queued', 'Queued').replace('job(s)', 'job(s) from review mode') }
}

function deferReviewAsset(input: { assetId: string }) {
  const asset = mockState.assets.find((item) => item.id === input.assetId)
  if (asset) {
    asset.reviewStatus = 'Deferred'
    asset.reviewStatusKey = 'Deferred'
  }
  return { message: 'Deferred review item' }
}

function openInExternalPlayer(input: { assetId: string }) {
  const asset = mockState.assets.find((item) => item.id === input.assetId)
  return {
    message: asset
      ? `Opened ${asset.title} in the system player`
      : 'Opened media file in the system player',
  }
}

function runPendingJobs() {
  let succeeded = 0
  for (const job of mockState.jobs) {
    if (job.status !== 'Queued') continue
    job.status = 'Succeeded'
    succeeded += 1
    const asset = mockState.assets.find((item) => item.id === job.assetId)
    if (!asset) continue
    if (job.action === 'Move') {
      asset.area = 'Organized'
      asset.reviewStatus = 'Organized'
    }
  }
  return {
    processed: succeeded,
    succeeded,
    failed: 0,
    message: succeeded === 0 ? 'No pending jobs' : `Processed ${succeeded} jobs`,
  }
}

function scanAllWatchFolders() {
  const nextId = `asset-imported-${mockState.assets.length + 1}`
  mockState.assets.push({
    id: nextId,
    title: 'scan-imported.mp4',
    sourceName: mockState.watchFolders[0]?.storageRootName ?? 'Imported',
    sourceDetail: mockState.watchFolders[0]?.path.split('/').at(-1) ?? 'incoming',
    sourceKey: mockState.watchFolders[0]?.id ?? 'watch-imported',
    path: 'C:/mock/imported/scan-imported.mp4',
    fileAvailable: true,
    thumbnailPath: null,
    duration: '00:45',
    importedAtEpochMs: Date.now(),
    importedAt: new Date().toLocaleString('ja-JP', { hour12: false }),
    fileTimestampEpochMs: Date.now(),
    fileTimestamp: new Date().toLocaleString('ja-JP', { hour12: false }),
    resolution: '1280x720',
    mediaHealthStatus: 'Healthy',
    mediaHealthNote: null,
    reviewStatusKey: 'New',
    reviewStatus: 'New',
    tags: ['scan'],
    retentionClass: 'Normal',
    sceneLabel: 'scene planning pending',
    summary: 'imported by mock scan',
    area: 'Inbox',
  })
  mockState.mediaQueue.push(nextId)
  mockState.latestScan = {
    status: 'Completed',
    filesScanned: 1,
    discoveredAssets: 1,
    changedAssets: 0,
    unchangedAssets: 0,
    missingAssets: 0,
    enqueuedMediaJobs: 1,
  }
  return { message: 'Scanned 1 files / new 1 / changed 0 / unchanged 0 / missing 0 / queued 1 media job(s)' }
}

function saveMediaTools(input: { ffmpegPath: string; ffprobePath: string }) {
  mockState.mediaTools = {
    ffmpegPath: input.ffmpegPath,
    ffprobePath: input.ffprobePath,
    ffmpegVersion: input.ffmpegPath ? 'ffmpeg version mock-build' : null,
    ffprobeVersion: input.ffprobePath ? 'ffprobe version mock-build' : null,
  }
  return { message: 'Saved media tool configuration / ffmpeg: mock-build / ffprobe: mock-build' }
}

function saveScanFilters(input: {
  ignoreDotfiles: boolean
  minFileSizeMb: number
  ignoredNamePrefixes: string
}) {
  mockState.scanFilters = {
    ignoreDotfiles: input.ignoreDotfiles,
    minFileSizeMb: Number(input.minFileSizeMb || 0),
    ignoredNamePrefixes: input.ignoredNamePrefixes,
  }
  return { message: 'Saved scan filters' }
}

function downloadMediaTools() {
  mockState.mediaTools = {
    ffmpegPath: 'C:/mock/tools/ffmpeg/current/bin/ffmpeg.exe',
    ffprobePath: 'C:/mock/tools/ffmpeg/current/bin/ffprobe.exe',
    ffmpegVersion: 'ffmpeg version mock-download',
    ffprobeVersion: 'ffprobe version mock-download',
  }
  return { message: 'Downloaded FFmpeg tools to C:/mock/tools/ffmpeg/current' }
}

function cancelMediaToolsDownload() {
  return { message: 'Canceling FFmpeg download' }
}

function regenerateAssetMedia(input: { assetId: string }) {
  const asset = mockState.assets.find((item) => item.id === input.assetId)
  if (asset) {
    const thumbnails = mockState.sceneThumbnails.filter((thumbnail) => thumbnail.assetId === input.assetId)
    thumbnails.forEach((thumbnail, index) => {
      thumbnail.path = placeholderThumbnail(`regenerated-${index + 1}`, 'success')
      thumbnail.generatedAtEpochMs = Date.now() + index
    })
    asset.thumbnailPath = thumbnails.find((thumbnail) => thumbnail.isPrimary)?.path ?? placeholderThumbnail('regenerated', 'success')
  }
  return { message: `Regenerated media info for ${input.assetId}` }
}

function regenerateMissingMedia() {
  if (mockState.mediaQueue.length > 0) {
    return processMediaEnrichmentQueue()
  }
  for (const asset of mockState.assets) {
    if (!asset.thumbnailPath) {
      asset.thumbnailPath = placeholderThumbnail('regenerated', 'success')
    }
  }
  return { message: 'Regenerated media info for 1 asset(s)' }
}

function processMediaEnrichmentQueue() {
  const queue = [...mockState.mediaQueue]
  let processed = 0
  for (const assetId of queue) {
    regenerateAssetMedia({ assetId })
    processed += 1
  }
  mockState.mediaQueue = []
  return { message: `Processed ${processed} media job(s), failed 0` }
}

function regenerateAssetsMedia(input: { assetIds: string[] }) {
  for (const assetId of input.assetIds) {
    regenerateAssetMedia({ assetId })
  }
  return { message: `Regenerated media info for ${input.assetIds.length} asset(s)` }
}

function assetDetail(input: { assetId: string }) {
  return {
    assetId: input.assetId,
    sceneThumbnails: mockState.sceneThumbnails.filter((thumbnail) => thumbnail.assetId === input.assetId),
  }
}

function selectPrimaryThumbnail(input: { assetId: string; thumbnailId: string }) {
  const thumbnails = mockState.sceneThumbnails.filter((thumbnail) => thumbnail.assetId === input.assetId)
  let nextPrimary: MockSceneThumbnail | undefined
  for (const thumbnail of thumbnails) {
    thumbnail.isPrimary = thumbnail.id === input.thumbnailId
    if (thumbnail.isPrimary) {
      thumbnail.source = 'UserSelected'
      nextPrimary = thumbnail
    }
  }
  const asset = mockState.assets.find((item) => item.id === input.assetId)
  if (asset && nextPrimary) {
    asset.thumbnailPath = nextPrimary.path
  }
  return { message: 'Updated primary thumbnail' }
}

function generateThumbnailAt(input: { assetId: string; timeSeconds: number }) {
  const thumbnail = {
    id: `${input.assetId}:custom:${input.timeSeconds * 1000}`,
    assetId: input.assetId,
    path: placeholderThumbnail(`custom-${input.timeSeconds}s`, 'success'),
    timeMs: input.timeSeconds * 1000,
    isPrimary: false,
    source: 'UserSelected' as const,
    pinned: false,
    generatedAtEpochMs: Date.now(),
  }
  mockState.sceneThumbnails.push(thumbnail)
  return { message: `Generated thumbnail at ${input.timeSeconds}s` }
}

function toggleThumbnailPin(input: { assetId: string; thumbnailId: string }) {
  const thumbnail = mockState.sceneThumbnails.find(
    (item) => item.assetId === input.assetId && item.id === input.thumbnailId,
  )
  if (!thumbnail) {
    throw new Error(`thumbnail not found: ${input.thumbnailId}`)
  }
  if (thumbnail.isPrimary) {
    throw new Error('primary thumbnail cannot be pinned')
  }
  thumbnail.pinned = !thumbnail.pinned
  return { message: thumbnail.pinned ? 'Pinned thumbnail' : 'Unpinned thumbnail' }
}

function regenerateNonPrimaryThumbnailsRandom(input: { assetId: string }) {
  const thumbnails = mockState.sceneThumbnails.filter((item) => item.assetId === input.assetId)
  const primary = thumbnails.find((item) => item.isPrimary)
  if (!primary) {
    return { message: 'No primary thumbnail available' }
  }
  const pinned = thumbnails
    .filter((item) => !item.isPrimary && item.pinned)
    .sort((left, right) => (left.timeMs ?? 0) - (right.timeMs ?? 0))
  mockState.sceneThumbnails = mockState.sceneThumbnails.filter(
    (item) => item.assetId !== input.assetId || item.isPrimary || item.pinned,
  )
  const generatedCount = Math.max(0, 4 - pinned.length)
  const generated = Array.from({ length: generatedCount }, (_, index) => ({
    id: `${input.assetId}:scene-alt:${index + 1}`,
    assetId: input.assetId,
    path: placeholderThumbnail(`random-${index + 1}`, 'success'),
    timeMs: (index + 1) * 47_000 + 15_000,
    isPrimary: false,
    source: 'Auto' as const,
    pinned: false,
    generatedAtEpochMs: Date.now() + index,
  }))
  mockState.sceneThumbnails.push(...generated)
  return {
    message:
      pinned.length > 0
        ? `Regenerated non-primary thumbnails (${generated.length}) and kept ${pinned.length} pinned`
        : `Regenerated non-primary thumbnails (${generated.length})`,
  }
}

async function invokeMock<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  switch (command) {
    case 'app_summary':
      return 'Web preview mode active.' as T
    case 'desktop_service_configuration':
      return desktopServiceConfigurationPayload() as T
    case 'desktop_service_status':
      return desktopServiceStatusPayload() as T
    case 'save_desktop_service_configuration':
      return saveDesktopServiceConfiguration(args?.input as never) as T
    case 'start_desktop_service':
      return startDesktopService() as T
    case 'stop_desktop_service':
      return stopDesktopService() as T
    case 'restart_desktop_service':
      stopDesktopService()
      return startDesktopService() as T
    case 'open_desktop_service_browser':
      return openDesktopServiceBrowser() as T
    case 'bootstrap_storage_state':
      return {
        databasePath: 'mock://browser',
        inboxModel: 'Logical inbox backed by many watch folders',
        status: 'Mock bridge ready',
      } as T
    case 'dashboard_data':
      return dashboardPayload() as T
    case 'storage_configuration':
      return configurationPayload() as T
    case 'inbox_overview':
      return inboxPayload() as T
    case 'inbox_assets_page':
      return inboxPayload(
        Number((args?.input as Record<string, unknown> | undefined)?.offset ?? 0),
        Number((args?.input as Record<string, unknown> | undefined)?.limit ?? 60),
        String((args?.input as Record<string, unknown> | undefined)?.sortKey ?? 'title'),
        String((args?.input as Record<string, unknown> | undefined)?.sourceFilter ?? 'all'),
        String((args?.input as Record<string, unknown> | undefined)?.sortDirection ?? 'asc'),
        String((args?.input as Record<string, unknown> | undefined)?.reviewFilter ?? 'all'),
        String((args?.input as Record<string, unknown> | undefined)?.healthFilter ?? 'healthyOnly'),
        String((args?.input as Record<string, unknown> | undefined)?.searchQuery ?? ''),
      ) as T
    case 'review_queue_data':
      return reviewQueuePayload() as T
    case 'media_tools_configuration':
      return mediaToolsPayload() as T
    case 'scan_filter_configuration':
      return scanFilterPayload() as T
    case 'open_in_external_player':
      return openInExternalPlayer((args?.input ?? {}) as never) as T
    case 'asset_detail':
      return assetDetail((args?.input ?? {}) as never) as T
    case 'add_storage_root':
      return addStorageRoot((args?.input ?? {}) as never) as T
    case 'add_watch_folder':
      return addWatchFolder((args?.input ?? {}) as never) as T
    case 'delete_storage_root':
      return deleteStorageRoot((args?.input ?? {}) as never) as T
    case 'delete_watch_folder':
      return deleteWatchFolder((args?.input ?? {}) as never) as T
    case 'storage_root_folder_tree':
      return storageRootFolderTree((args?.input ?? {}) as never) as T
    case 'save_storage_root_folder_selection':
      return saveStorageRootFolderSelection((args?.input ?? {}) as never) as T
    case 'add_preset':
      return addPreset((args?.input ?? {}) as never) as T
    case 'save_media_tools_configuration':
      return saveMediaTools((args?.input ?? {}) as never) as T
    case 'save_scan_filter_configuration':
      return saveScanFilters((args?.input ?? {}) as never) as T
    case 'download_media_tools':
      return downloadMediaTools() as T
    case 'cancel_media_tools_download':
      return cancelMediaToolsDownload() as T
    case 'regenerate_asset_media':
      return regenerateAssetMedia((args?.input ?? {}) as never) as T
    case 'regenerate_assets_media':
      return regenerateAssetsMedia((args?.input ?? {}) as never) as T
    case 'regenerate_missing_media':
      return regenerateMissingMedia() as T
    case 'process_media_enrichment_queue':
      return processMediaEnrichmentQueue() as T
    case 'select_primary_thumbnail':
      return selectPrimaryThumbnail((args?.input ?? {}) as never) as T
    case 'generate_thumbnail_at':
      return generateThumbnailAt((args?.input ?? {}) as never) as T
    case 'toggle_thumbnail_pin':
      return toggleThumbnailPin((args?.input ?? {}) as never) as T
    case 'regenerate_non_primary_thumbnails_random':
      return regenerateNonPrimaryThumbnailsRandom((args?.input ?? {}) as never) as T
    case 'scan_all_watch_folders':
      return scanAllWatchFolders() as T
    case 'queue_organization_for_asset':
      return queueOrganization((args?.input ?? {}) as never) as T
    case 'apply_review_decision':
      return applyReviewDecision((args?.input ?? {}) as never) as T
    case 'defer_review_asset':
      return deferReviewAsset((args?.input ?? {}) as never) as T
    case 'run_pending_jobs':
      return runPendingJobs() as T
    default:
      throw new Error(`Unsupported mock command: ${command}`)
  }
}

export async function invokeCommand<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (isBrowserMockMode()) {
    return invokeMock<T>(command, args)
  }
  return invoke<T>(command, args)
}

export function resolveAssetImageSrc(path: string | null | undefined) {
  if (!path) return null
  if (path.startsWith('data:') || path.startsWith('http://') || path.startsWith('https://')) {
    return path
  }
  if (isBrowserMockMode()) {
    return path
  }
  const normalizedPath = path.replace(/\\/g, '/').toLowerCase()
  if (!normalizedPath.includes('/thumbnails/')) {
    return null
  }
  return convertFileSrc(path)
}
