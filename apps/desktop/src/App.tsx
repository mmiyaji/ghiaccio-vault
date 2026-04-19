import { useEffect, useRef, useState } from 'react'
import './App.css'
import { DashboardSection } from './app/sections/DashboardSection'
import { InboxSection } from './app/sections/InboxSection'
import { PresetsSection } from './app/sections/PresetsSection'
import { ReviewSection } from './app/sections/ReviewSection'
import { ServiceSection } from './app/sections/ServiceSection'
import { StorageSection } from './app/sections/StorageSection'
import {
  type AssetDetailData,
  type BootstrapState,
  type DesktopServiceConfig,
  type DesktopServiceStatus,
  type DashboardData,
  type DashboardPreset,
  type FolderTreeNode,
  type InboxAssetRow,
  type InboxPageData,
  type InboxHealthFilter,
  type InboxSortDirection,
  type InboxSortKey,
  type InboxSourceOption,
  type InboxViewMode,
  type JobExecutionResult,
  type MediaToolsConfig,
  type OperationResult,
  type ReviewQueueData,
  type ScanFilterConfig,
  type Section,
  type StorageConfigurationData,
  initialDesktopServiceConfig,
  initialMediaToolsForm,
  initialPresetForm,
  initialScanFilterForm,
  initialStorageRootForm,
} from './app/types'
import { invokeCommand } from './desktopApi'

const INBOX_PAGE_SIZE = 60

function MenuIcon() {
  return (
    <svg className="icon-button__svg" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg className="icon-button__svg" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

function PanelToggleIcon({ pinned }: { pinned: boolean }) {
  return (
    <svg className="icon-button__svg" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M9 4v16" />
      {pinned ? <path d="M15 8l-4 4 4 4" /> : <path d="M13 8l4 4-4 4" />}
    </svg>
  )
}

function sectionTitle(section: Section) {
  switch (section) {
    case 'service':
      return 'Service'
    case 'dashboard':
      return 'ダッシュボード'
    case 'review':
      return '順送りレビュー'
    case 'inbox':
      return '未整理一覧'
    case 'storage':
      return '保管場所と取り込み設定'
    case 'presets':
      return '整理ルール'
    default:
      return ''
  }
}

function formatEta(seconds: number | null | undefined) {
  if (seconds == null) return 'ETA を計算中'
  if (seconds <= 0) return 'ETA 0分'
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  if (minutes > 0) return `ETA 約${minutes}分`
  return `ETA 約${remainingSeconds}秒`
}

function workflowTitle(section: Section) {
  switch (section) {
    case 'service':
      return 'Local Service'
    case 'storage':
      return '1-2. Folder Setup'
    case 'presets':
      return '3. Rules'
    case 'dashboard':
      return '4. Scan'
    case 'inbox':
      return 'Scanned Assets'
    case 'review':
      return '5. Sorting Review'
    default:
      return ''
  }
}

void sectionTitle

function mergeFolderTreeChildren(
  nodes: FolderTreeNode[],
  targetRelativePath: string,
  children: FolderTreeNode[],
): FolderTreeNode[] {
  return nodes.map((node) => {
    if (node.relativePath === targetRelativePath) {
      return { ...node, children, childrenLoaded: true }
    }
    if (node.children.length === 0) {
      return node
    }
    const nextChildren = mergeFolderTreeChildren(node.children, targetRelativePath, children)
    return nextChildren === node.children ? node : { ...node, children: nextChildren }
  })
}

function selectedFolderState(
  configuration: StorageConfigurationData | null,
  storageRootId: string,
): { includeEntireRoot: boolean; selectedFolderPaths: string[] } {
  const selected = (configuration?.watchFolders ?? [])
    .filter((folder) => folder.storageRootId === storageRootId && folder.area === 'Inbox')
    .map((folder) => folder.path)
  const root = configuration?.storageRoots.find((item) => item.id === storageRootId)
  const includeEntireRoot = !!root && selected.some((path) => path === root.path)
  const selectedFolderPaths = !root
    ? []
    : selected
        .filter((path) => path !== root.path)
        .map((path) => path.replace(`${root.path}\\`, '').replace(`${root.path}/`, ''))
  return { includeEntireRoot, selectedFolderPaths }
}

function App() {
  const [summary, setSummary] = useState('Connecting to desktop shell...')
  const [bootstrap, setBootstrap] = useState<BootstrapState | null>(null)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [configuration, setConfiguration] = useState<StorageConfigurationData | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [inboxAssets, setInboxAssets] = useState<InboxAssetRow[]>([])
  const [inboxPresets, setInboxPresets] = useState<DashboardPreset[]>([])
  const [inboxSources, setInboxSources] = useState<InboxSourceOption[]>([])
  const [inboxTotal, setInboxTotal] = useState(0)
  const [inboxHasMore, setInboxHasMore] = useState(false)
  const [isLoadingInbox, setIsLoadingInbox] = useState(false)
  const [selectedAssetDetail, setSelectedAssetDetail] = useState<AssetDetailData | null>(null)
  const [reviewAssets, setReviewAssets] = useState<InboxAssetRow[]>([])
  const [reviewPresets, setReviewPresets] = useState<DashboardPreset[]>([])
  const [reviewTotal, setReviewTotal] = useState(0)
  const [selectedReviewAssetId, setSelectedReviewAssetId] = useState<string | null>(null)
  const [selectedReviewAssetDetail, setSelectedReviewAssetDetail] = useState<AssetDetailData | null>(
    null,
  )
  const [mediaTools, setMediaTools] = useState<MediaToolsConfig>(initialMediaToolsForm)
  const [scanFilters, setScanFilters] = useState<ScanFilterConfig>(initialScanFilterForm)
  const [serviceConfig, setServiceConfig] = useState<DesktopServiceConfig>(initialDesktopServiceConfig)
  const [serviceStatus, setServiceStatus] = useState<DesktopServiceStatus | null>(null)
  const [section, setSection] = useState<Section>('dashboard')
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null)
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([])
  const [isSidebarPinned, setIsSidebarPinned] = useState(true)
  const [isSidebarDrawerOpen, setIsSidebarDrawerOpen] = useState(false)
  const [storageRootForm, setStorageRootForm] = useState(initialStorageRootForm)
  const [editingStorageRootId, setEditingStorageRootId] = useState<string | null>(null)
  const [folderPickerRootId, setFolderPickerRootId] = useState<string | null>(null)
  const [folderTree, setFolderTree] = useState<FolderTreeNode[]>([])
  const [selectedFolderPaths, setSelectedFolderPaths] = useState<string[]>([])
  const [includeEntireRoot, setIncludeEntireRoot] = useState(false)
  const [isLoadingFolderTree, setIsLoadingFolderTree] = useState(false)
  const [loadingFolderBranchPaths, setLoadingFolderBranchPaths] = useState<string[]>([])
  const [presetForm, setPresetForm] = useState(initialPresetForm)
  const [message, setMessage] = useState('')
  const [isScanning, setIsScanning] = useState(false)
  const [scanSeenRunning, setScanSeenRunning] = useState(false)
  const [isRunningJobs, setIsRunningJobs] = useState(false)
  const [isProcessingMediaQueue, setIsProcessingMediaQueue] = useState(false)
  const [mediaQueueSeenActive, setMediaQueueSeenActive] = useState(false)
  const [isDownloadingMediaTools, setIsDownloadingMediaTools] = useState(false)
  const [isSubmittingService, setIsSubmittingService] = useState(false)
  const [downloadOverlayMessage, setDownloadOverlayMessage] = useState(
    'FFmpeg をダウンロードしています。',
  )
  const [isRegeneratingMedia, setIsRegeneratingMedia] = useState(false)
  const [isApplyingReviewDecision, setIsApplyingReviewDecision] = useState(false)
  const [regenerationMessage, setRegenerationMessage] = useState<string | null>(null)
  const [inboxViewMode, setInboxViewMode] = useState<InboxViewMode>('grid')
  const [inboxSortKey, setInboxSortKey] = useState<InboxSortKey>('title')
  const [inboxSortDirection, setInboxSortDirection] = useState<InboxSortDirection>('asc')
  const [inboxSourceFilter, setInboxSourceFilter] = useState('all')
  const [inboxReviewFilter, setInboxReviewFilter] = useState('all')
  const [inboxHealthFilter, setInboxHealthFilter] = useState<InboxHealthFilter>('healthyOnly')
  const [inboxSearchQuery, setInboxSearchQuery] = useState('')
  const [debouncedInboxSearchQuery, setDebouncedInboxSearchQuery] = useState('')
  const [thumbnailSize, setThumbnailSize] = useState(220)
  const inboxRequestIdRef = useRef(0)

  async function refreshShellState() {
    const results = await Promise.allSettled([
      invokeCommand<string>('app_summary'),
      invokeCommand<DesktopServiceConfig>('desktop_service_configuration'),
      invokeCommand<DesktopServiceStatus>('desktop_service_status'),
      invokeCommand<BootstrapState>('bootstrap_storage_state'),
      invokeCommand<DashboardData>('dashboard_data'),
      invokeCommand<StorageConfigurationData>('storage_configuration'),
      invokeCommand<MediaToolsConfig>('media_tools_configuration'),
      invokeCommand<ScanFilterConfig>('scan_filter_configuration'),
    ])

    const errors: string[] = []

    if (results[0].status === 'fulfilled') {
      setSummary(results[0].value)
    } else {
      setSummary('Desktop shell is unavailable.')
      errors.push(`app_summary: ${String(results[0].reason)}`)
    }

    if (results[1].status === 'fulfilled') {
      setServiceConfig(results[1].value)
    } else {
      errors.push(`desktop_service_configuration: ${String(results[1].reason)}`)
    }

    if (results[2].status === 'fulfilled') {
      setServiceStatus(results[2].value)
    } else {
      errors.push(`desktop_service_status: ${String(results[2].reason)}`)
    }

    let nextConfiguration: StorageConfigurationData | null = configuration
    if (results[3].status === 'fulfilled') {
      setBootstrap(results[3].value)
    } else {
      errors.push(`bootstrap_storage_state: ${String(results[3].reason)}`)
    }

    if (results[4].status === 'fulfilled') {
      setDashboard(results[4].value)
    } else {
      errors.push(`dashboard_data: ${String(results[4].reason)}`)
    }

    if (results[5].status === 'fulfilled') {
      nextConfiguration = results[5].value
      setConfiguration(results[5].value)
    } else {
      errors.push(`storage_configuration: ${String(results[5].reason)}`)
    }

    if (results[6].status === 'fulfilled') {
      setMediaTools(results[6].value)
    } else {
      setMediaTools(initialMediaToolsForm)
      errors.push(`media_tools_configuration: ${String(results[6].reason)}`)
    }

    if (results[7].status === 'fulfilled') {
      setScanFilters(results[7].value)
    } else {
      setScanFilters(initialScanFilterForm)
      errors.push(`scan_filter_configuration: ${String(results[7].reason)}`)
    }

    setLoadError(errors.length > 0 ? errors.join('\n') : null)

    const firstStorageRootId = nextConfiguration?.storageRoots[0]?.id ?? ''
    if (!presetForm.targetStorageRootId && firstStorageRootId) {
      setPresetForm((current) => ({ ...current, targetStorageRootId: firstStorageRootId }))
    }
  }

  async function refreshInboxPage(reset: boolean) {
    const requestId = ++inboxRequestIdRef.current
    setIsLoadingInbox(true)

    try {
      const data = await invokeCommand<InboxPageData>('inbox_assets_page', {
        input: {
          offset: reset ? 0 : inboxAssets.length,
          limit: INBOX_PAGE_SIZE,
          sortKey: inboxSortKey,
          sortDirection: inboxSortDirection,
          sourceFilter: inboxSourceFilter,
          reviewFilter: inboxReviewFilter,
          healthFilter: inboxHealthFilter,
          searchQuery: debouncedInboxSearchQuery.trim(),
        },
      }).catch(() => null)

      if (requestId !== inboxRequestIdRef.current) {
        return
      }

      if (!data) {
        if (reset) {
          setInboxAssets([])
          setInboxPresets([])
          setInboxTotal(0)
          setInboxHasMore(false)
        }
        return
      }

      setInboxSources(data.availableSources)
      setInboxPresets(data.presets)
      setInboxTotal(data.total)
      setInboxHasMore(data.hasMore)
      setInboxAssets((current) => {
        if (reset) return data.assets

        const seen = new Set(current.map((asset) => asset.id))
        return [...current, ...data.assets.filter((asset) => !seen.has(asset.id))]
      })
    } finally {
      if (requestId === inboxRequestIdRef.current) {
        setIsLoadingInbox(false)
      }
    }
  }

  async function refreshReviewQueue(preferredAssetId?: string | null) {
    const data = await invokeCommand<ReviewQueueData>('review_queue_data').catch(() => null)

    if (!data) {
      setReviewAssets([])
      setReviewPresets([])
      setReviewTotal(0)
      setSelectedReviewAssetId(null)
      return
    }

    setReviewAssets(data.assets)
    setReviewPresets(data.presets)
    setReviewTotal(data.total)
    setSelectedReviewAssetId((current) => {
      const nextId = preferredAssetId ?? current
      if (nextId && data.assets.some((asset) => asset.id === nextId)) {
        return nextId
      }
      return data.assets[0]?.id ?? null
    })
  }

  async function refreshAll() {
    await refreshShellState()
    await Promise.all([refreshInboxPage(true), refreshReviewQueue()])
  }

  async function refreshServiceStatus() {
    const status = await invokeCommand<DesktopServiceStatus>('desktop_service_status')
    setServiceStatus(status)
  }

  async function saveServiceSettings() {
    setIsSubmittingService(true)
    try {
      const result = await invokeCommand<OperationResult>('save_desktop_service_configuration', {
        input: serviceConfig,
      })
      setMessage(result.message)
      await refreshServiceStatus()
    } finally {
      setIsSubmittingService(false)
    }
  }

  async function startDesktopService() {
    setIsSubmittingService(true)
    try {
      const result = await invokeCommand<OperationResult>('start_desktop_service')
      setMessage(result.message)
      await refreshServiceStatus()
    } finally {
      setIsSubmittingService(false)
    }
  }

  async function stopDesktopService() {
    setIsSubmittingService(true)
    try {
      const result = await invokeCommand<OperationResult>('stop_desktop_service')
      setMessage(result.message)
      await refreshServiceStatus()
    } finally {
      setIsSubmittingService(false)
    }
  }

  async function restartDesktopService() {
    setIsSubmittingService(true)
    try {
      const result = await invokeCommand<OperationResult>('restart_desktop_service')
      setMessage(result.message)
      await refreshServiceStatus()
    } finally {
      setIsSubmittingService(false)
    }
  }

  async function openDesktopServiceBrowser() {
    setIsSubmittingService(true)
    try {
      const result = await invokeCommand<OperationResult>('open_desktop_service_browser')
      setMessage(result.message)
    } finally {
      setIsSubmittingService(false)
    }
  }

  useEffect(() => {
    void refreshAll()
  }, [])

  useEffect(() => {
    const interval = window.setInterval(() => {
      void refreshServiceStatus()
    }, 5000)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedInboxSearchQuery(inboxSearchQuery)
    }, 250)

    return () => window.clearTimeout(timeout)
  }, [inboxSearchQuery])

  useEffect(() => {
    void refreshInboxPage(true)
  }, [
    inboxSortKey,
    inboxSortDirection,
    inboxSourceFilter,
    inboxReviewFilter,
    inboxHealthFilter,
    debouncedInboxSearchQuery,
  ])

  useEffect(() => {
    if (!isScanning && !isRunningJobs && !isProcessingMediaQueue) {
      return
    }

    const interval = window.setInterval(() => {
      void refreshShellState()

      if (section === 'inbox') {
        void refreshInboxPage(true)
      }
      if (section === 'review') {
        void refreshReviewQueue(selectedReviewAssetId)
      }
    }, 2000)

    return () => window.clearInterval(interval)
  }, [isScanning, isRunningJobs, isProcessingMediaQueue, section, inboxSortKey, selectedReviewAssetId])

  useEffect(() => {
    if (!isScanning) return
    const status = dashboard?.scanSummary.status
    if (!status) return
    if (status === 'Running') {
      setScanSeenRunning(true)
      return
    }
    if (!scanSeenRunning) return

    setIsScanning(false)
    setScanSeenRunning(false)
    setMessage(
      `Scanned ${dashboard.scanSummary.filesScanned} files / new ${dashboard.scanSummary.discoveredAssets} / changed ${dashboard.scanSummary.changedAssets} / unchanged ${dashboard.scanSummary.unchangedAssets} / missing ${dashboard.scanSummary.missingAssets} / queued ${dashboard.scanSummary.enqueuedMediaJobs} media job(s)`,
    )
  }, [dashboard, isScanning, scanSeenRunning])

  useEffect(() => {
    if (!isProcessingMediaQueue) return
    const mediaSummary = dashboard?.mediaSummary
    if (!mediaSummary) return

    if (mediaSummary.running > 0 || mediaSummary.queued > 0) {
      setMediaQueueSeenActive(true)
      return
    }
    if (!mediaQueueSeenActive) return

    setIsProcessingMediaQueue(false)
    setMediaQueueSeenActive(false)
    setMessage('Media processing completed')
  }, [dashboard, isProcessingMediaQueue, mediaQueueSeenActive])

  const storageRoots = configuration?.storageRoots ?? []
  const selectedAsset =
    inboxAssets.find((asset) => asset.id === selectedAssetId) ?? inboxAssets[0] ?? null
  const selectedReviewAsset =
    reviewAssets.find((asset) => asset.id === selectedReviewAssetId) ?? reviewAssets[0] ?? null

  useEffect(() => {
    if (!selectedAssetId && inboxAssets[0]) {
      setSelectedAssetId(inboxAssets[0].id)
    }
  }, [inboxAssets, selectedAssetId])

  useEffect(() => {
    if (!selectedReviewAssetId && reviewAssets[0]) {
      setSelectedReviewAssetId(reviewAssets[0].id)
    }
  }, [reviewAssets, selectedReviewAssetId])

  useEffect(() => {
    if (selectedAssetId && !inboxAssets.some((asset) => asset.id === selectedAssetId)) {
      setSelectedAssetId(inboxAssets[0]?.id ?? null)
    }
  }, [inboxAssets, selectedAssetId])

  useEffect(() => {
    if (selectedReviewAssetId && !reviewAssets.some((asset) => asset.id === selectedReviewAssetId)) {
      setSelectedReviewAssetId(reviewAssets[0]?.id ?? null)
    }
  }, [reviewAssets, selectedReviewAssetId])

  useEffect(() => {
    setSelectedAssetIds((current) =>
      current.filter((assetId) => inboxAssets.some((asset) => asset.id === assetId)),
    )
  }, [inboxAssets])

  useEffect(() => {
    async function loadSelectedAssetDetail() {
      if (!selectedAssetId) {
        setSelectedAssetDetail(null)
        return
      }

      const detail = await invokeCommand<AssetDetailData>('asset_detail', {
        input: { assetId: selectedAssetId },
      }).catch(() => null)
      setSelectedAssetDetail(detail)
    }

    void loadSelectedAssetDetail()
  }, [selectedAssetId, inboxAssets])

  useEffect(() => {
    async function loadSelectedReviewAssetDetail() {
      if (!selectedReviewAssetId) {
        setSelectedReviewAssetDetail(null)
        return
      }

      const detail = await invokeCommand<AssetDetailData>('asset_detail', {
        input: { assetId: selectedReviewAssetId },
      }).catch(() => null)
      setSelectedReviewAssetDetail(detail)
    }

    void loadSelectedReviewAssetDetail()
  }, [selectedReviewAssetId, reviewAssets])

  async function submitStorageRoot() {
    const shouldOpenPicker = storageRootForm.role === 'InboxSource'
    const rootName = storageRootForm.name
    const result = await invokeCommand<OperationResult>('add_storage_root', {
      input: { ...storageRootForm, id: editingStorageRootId ?? undefined },
    })
    setMessage(result.message)
    const editedRootId = editingStorageRootId
    setEditingStorageRootId(null)
    setStorageRootForm(initialStorageRootForm)
    await refreshAll()
    if (shouldOpenPicker) {
      const refreshedConfiguration = await invokeCommand<StorageConfigurationData>(
        'storage_configuration',
      ).catch(() => null)
      const refreshedId =
        editedRootId ??
        refreshedConfiguration?.storageRoots.find(
          (root) => root.name === rootName && root.roleKey === 'InboxSource',
        )?.id
      if (!refreshedId) return
      await openFolderPicker(refreshedId)
    }
  }

  function editStorageRoot(id: string) {
    const root = configuration?.storageRoots.find((item) => item.id === id)
    if (!root) return
    setEditingStorageRootId(id)
    setStorageRootForm({
      name: root.name,
      path: root.path,
      storageType: root.storageType,
      role: root.role,
      availability: root.availability,
      writable: root.writable,
    })
    if (root.roleKey === 'InboxSource') {
      void openFolderPicker(id)
    }
  }

  function cancelStorageRootEdit() {
    setEditingStorageRootId(null)
    setStorageRootForm(initialStorageRootForm)
  }

  async function removeStorageRoot(id: string) {
    try {
      const result = await invokeCommand<OperationResult>('delete_storage_root', {
        input: { id },
      })
      setMessage(result.message)
      if (editingStorageRootId === id) {
        cancelStorageRootEdit()
      }
      if (folderPickerRootId === id) {
        closeFolderPicker()
      }
      await refreshAll()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  async function loadFolderPickerRoot(
    storageRootId: string,
    sourceConfiguration: StorageConfigurationData | null = configuration,
  ) {
    const nextState = selectedFolderState(sourceConfiguration, storageRootId)
    setIncludeEntireRoot(nextState.includeEntireRoot)
    setSelectedFolderPaths(nextState.selectedFolderPaths)
    setIsLoadingFolderTree(true)
    try {
      const result = await invokeCommand<FolderTreeNode[]>('storage_root_folder_tree', {
        input: { storageRootId, maxDepth: 2 },
      })
      setFolderTree(result)
    } finally {
      setIsLoadingFolderTree(false)
    }
  }

  async function openFolderPicker(storageRootId: string) {
    if (folderPickerRootId === storageRootId) {
      closeFolderPicker()
      return
    }
    setFolderPickerRootId(storageRootId)
    await loadFolderPickerRoot(storageRootId)
  }

  function closeFolderPicker() {
    setFolderPickerRootId(null)
    setFolderTree([])
    setSelectedFolderPaths([])
    setIncludeEntireRoot(false)
    setLoadingFolderBranchPaths([])
  }

  function toggleFolderSelection(relativePath: string) {
    setSelectedFolderPaths((current) =>
      current.includes(relativePath)
        ? current.filter((value) => value !== relativePath)
        : [...current, relativePath],
    )
  }

  async function loadFolderBranch(relativePath: string) {
    if (!folderPickerRootId) return
    setLoadingFolderBranchPaths((current) =>
      current.includes(relativePath) ? current : [...current, relativePath],
    )
    try {
      const result = await invokeCommand<FolderTreeNode[]>('storage_root_folder_tree', {
        input: { storageRootId: folderPickerRootId, relativePath, maxDepth: 1 },
      })
      setFolderTree((current) => mergeFolderTreeChildren(current, relativePath, result))
    } finally {
      setLoadingFolderBranchPaths((current) => current.filter((value) => value !== relativePath))
    }
  }

  async function saveFolderPicker() {
    if (!folderPickerRootId) return
    try {
      const targetRootId = folderPickerRootId
      const result = await invokeCommand<OperationResult>('save_storage_root_folder_selection', {
        input: {
          storageRootId: targetRootId,
          includeRoot: includeEntireRoot,
          selectedRelativePaths: selectedFolderPaths,
        },
      })
      setMessage(result.message)
      await refreshAll()
      const refreshedConfiguration = await invokeCommand<StorageConfigurationData>(
        'storage_configuration',
      ).catch(() => null)
      await loadFolderPickerRoot(targetRootId, refreshedConfiguration)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  async function submitPreset() {
    const result = await invokeCommand<OperationResult>('add_preset', {
      input: {
        ...presetForm,
        favoriteTargetStorageRootId: presetForm.favoriteTargetStorageRootId || null,
        defaultTags: presetForm.defaultTags
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
      },
    })
    setMessage(result.message)
    setPresetForm((current) => ({
      ...initialPresetForm,
      targetStorageRootId: current.targetStorageRootId,
    }))
    await refreshAll()
  }

  async function saveMediaTools() {
    const result = await invokeCommand<OperationResult>('save_media_tools_configuration', {
      input: mediaTools,
    })
    setMessage(result.message)
    await refreshShellState()
  }

  async function saveScanFilters() {
    const result = await invokeCommand<OperationResult>('save_scan_filter_configuration', {
      input: scanFilters,
    })
    setMessage(result.message)
    await refreshShellState()
  }

  async function downloadMediaTools() {
    setIsDownloadingMediaTools(true)
    setDownloadOverlayMessage('FFmpeg をダウンロードしています。')
    setMessage('FFmpeg をダウンロードしています。')

    try {
      const result = await invokeCommand<OperationResult>('download_media_tools')
      setMessage(result.message)
      await refreshShellState()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setIsDownloadingMediaTools(false)
    }
  }

  async function cancelMediaToolsDownload() {
    setDownloadOverlayMessage('キャンセルしています。')
    const result = await invokeCommand<OperationResult>('cancel_media_tools_download')
    setMessage(result.message)
  }

  async function queuePreset(presetId: string) {
    if (!selectedAsset) return
    const result = await invokeCommand<OperationResult>('queue_organization_for_asset', {
      input: { assetId: selectedAsset.id, presetId },
    })
    setMessage(result.message)
    await refreshAll()
  }

  async function applyReviewDecision(input: {
    assetId: string
    presetId: string
    tags: string[]
    primaryThumbnailId: string | null
  }) {
    setIsApplyingReviewDecision(true)

    try {
      const result = await invokeCommand<OperationResult>('apply_review_decision', {
        input,
      })
      setMessage(result.message)
      await refreshAll()
      await refreshReviewQueue()
      await refreshInboxPage(true)
    } finally {
      setIsApplyingReviewDecision(false)
    }
  }

  async function deferReviewAsset(assetId: string) {
    setIsApplyingReviewDecision(true)

    try {
      const result = await invokeCommand<OperationResult>('defer_review_asset', {
        input: { assetId },
      })
      setMessage(result.message)
      await refreshAll()
      await refreshReviewQueue()
      await refreshInboxPage(true)
    } finally {
      setIsApplyingReviewDecision(false)
    }
  }

  async function regenerateSelectedMedia() {
    const assetIds =
      selectedAssetIds.length > 0 ? selectedAssetIds : selectedAsset ? [selectedAsset.id] : []
    if (assetIds.length === 0) return

    setIsRegeneratingMedia(true)
    setRegenerationMessage(
      assetIds.length === 1
        ? `${selectedAsset?.title ?? '選択中の動画'} の再取得を実行しています。`
        : `${assetIds.length} 件の動画を再取得しています。`,
    )

    try {
      const result =
        assetIds.length === 1
          ? await invokeCommand<OperationResult>('regenerate_asset_media', {
              input: { assetId: assetIds[0] },
            })
          : await invokeCommand<OperationResult>('regenerate_assets_media', {
              input: { assetIds },
            })
      setMessage(result.message)
      await refreshInboxPage(true)
      if (selectedAssetId && assetIds.includes(selectedAssetId)) {
        const detail = await invokeCommand<AssetDetailData>('asset_detail', {
          input: { assetId: selectedAssetId },
        }).catch(() => null)
        setSelectedAssetDetail(detail)
      }
    } finally {
      setIsRegeneratingMedia(false)
      setRegenerationMessage(null)
    }
  }

  async function regenerateMissingMedia() {
    setIsRegeneratingMedia(true)
    setRegenerationMessage('未生成のサムネイルと動画情報を再取得しています。')

    try {
      const result = await invokeCommand<OperationResult>('regenerate_missing_media')
      setMessage(result.message)
      await refreshInboxPage(true)
      if (selectedAsset) {
        const detail = await invokeCommand<AssetDetailData>('asset_detail', {
          input: { assetId: selectedAsset.id },
        }).catch(() => null)
        setSelectedAssetDetail(detail)
      }
    } finally {
      setIsRegeneratingMedia(false)
      setRegenerationMessage(null)
    }
  }

  async function regenerateNonPrimaryRandom() {
    const targetAssetId = section === 'review' ? selectedReviewAsset?.id : selectedAsset?.id
    if (!targetAssetId) return
    setIsRegeneratingMedia(true)
    setRegenerationMessage('代表以外の候補サムネイルをランダムに再取得しています。')

    try {
      const result = await invokeCommand<OperationResult>(
        'regenerate_non_primary_thumbnails_random',
        {
          input: { assetId: targetAssetId },
        },
      )
      setMessage(result.message)
      const detail = await invokeCommand<AssetDetailData>('asset_detail', {
        input: { assetId: targetAssetId },
      }).catch(() => null)
      if (selectedAsset?.id === targetAssetId) {
        setSelectedAssetDetail(detail)
      }
      if (selectedReviewAsset?.id === targetAssetId) {
        setSelectedReviewAssetDetail(detail)
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setIsRegeneratingMedia(false)
      setRegenerationMessage(null)
    }
  }

  async function runJobs() {
    setIsRunningJobs(true)
    setMessage('ジョブを実行しています。')

    try {
      const result = await invokeCommand<JobExecutionResult>('run_pending_jobs')
      setMessage(`${result.message} / success=${result.succeeded} failed=${result.failed}`)
      await refreshAll()
    } finally {
      setIsRunningJobs(false)
    }
  }

  async function processMediaQueue() {
    setIsProcessingMediaQueue(true)
    setMediaQueueSeenActive(false)
    setMessage('メディア処理を実行しています。')

    try {
      const result = await invokeCommand<OperationResult>('process_media_enrichment_queue')
      setMessage(result.message)
      await refreshShellState()
      const latestDashboard = await invokeCommand<DashboardData>('dashboard_data').catch(() => null)
      if (
        result.message !== 'Started media processing' &&
        result.message !== 'Media processing is already running'
      ) {
        setIsProcessingMediaQueue(false)
      } else if (
        latestDashboard &&
        latestDashboard.mediaSummary.running === 0 &&
        latestDashboard.mediaSummary.queued === 0
      ) {
        setIsProcessingMediaQueue(false)
        setMediaQueueSeenActive(false)
        setMessage('Media processing completed')
      }
    } catch (error) {
      setIsProcessingMediaQueue(false)
      setMediaQueueSeenActive(false)
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  async function scanWatchSources() {
    setIsScanning(true)
    setScanSeenRunning(false)
    setMessage('取り込み元をスキャンしています。')

    try {
      const result = await invokeCommand<OperationResult>('scan_all_watch_folders')
      setMessage(result.message)
      await refreshShellState()
      const latestDashboard = await invokeCommand<DashboardData>('dashboard_data').catch(() => null)
      if (latestDashboard && latestDashboard.scanSummary.status !== 'Running') {
        setIsScanning(false)
        setScanSeenRunning(false)
        setMessage(
          `Scanned ${latestDashboard.scanSummary.filesScanned} files / new ${latestDashboard.scanSummary.discoveredAssets} / changed ${latestDashboard.scanSummary.changedAssets} / unchanged ${latestDashboard.scanSummary.unchangedAssets} / missing ${latestDashboard.scanSummary.missingAssets} / queued ${latestDashboard.scanSummary.enqueuedMediaJobs} media job(s)`,
        )
      }
    } catch (error) {
      setIsScanning(false)
      setScanSeenRunning(false)
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  async function selectPrimaryThumbnail(thumbnailId: string) {
    const targetAssetId = section === 'review' ? selectedReviewAsset?.id : selectedAsset?.id
    if (!targetAssetId) return
    const result = await invokeCommand<OperationResult>('select_primary_thumbnail', {
      input: { assetId: targetAssetId, thumbnailId },
    })
    setMessage(result.message)
    await refreshInboxPage(true)
    const detail = await invokeCommand<AssetDetailData>('asset_detail', {
      input: { assetId: targetAssetId },
    }).catch(() => null)
    if (selectedAsset?.id === targetAssetId) {
      setSelectedAssetDetail(detail)
    }
    if (selectedReviewAsset?.id === targetAssetId) {
      setSelectedReviewAssetDetail(detail)
    }
  }

  async function toggleThumbnailPin(thumbnailId: string) {
    const targetAssetId = section === 'review' ? selectedReviewAsset?.id : selectedAsset?.id
    if (!targetAssetId) return
    try {
      const result = await invokeCommand<OperationResult>('toggle_thumbnail_pin', {
        input: { assetId: targetAssetId, thumbnailId },
      })
      setMessage(result.message)
      const detail = await invokeCommand<AssetDetailData>('asset_detail', {
        input: { assetId: targetAssetId },
      }).catch(() => null)
      if (selectedAsset?.id === targetAssetId) {
        setSelectedAssetDetail(detail)
      }
      if (selectedReviewAsset?.id === targetAssetId) {
        setSelectedReviewAssetDetail(detail)
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  async function generateThumbnailAt(timeSeconds: number) {
    const targetAssetId = section === 'review' ? selectedReviewAsset?.id : selectedAsset?.id
    if (!targetAssetId) return
    const result = await invokeCommand<OperationResult>('generate_thumbnail_at', {
      input: { assetId: targetAssetId, timeSeconds },
    })
    setMessage(result.message)
    const detail = await invokeCommand<AssetDetailData>('asset_detail', {
      input: { assetId: targetAssetId },
    }).catch(() => null)
    if (selectedAsset?.id === targetAssetId) {
      setSelectedAssetDetail(detail)
    }
    if (selectedReviewAsset?.id === targetAssetId) {
      setSelectedReviewAssetDetail(detail)
    }
  }

  async function openInExternalPlayer(assetId: string) {
    try {
      const result = await invokeCommand<OperationResult>('open_in_external_player', {
        input: { assetId },
      })
      setMessage(result.message)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  function toggleAssetSelection(assetId: string) {
    setSelectedAssetIds((current) =>
      current.includes(assetId)
        ? current.filter((value) => value !== assetId)
        : [...current, assetId],
    )
  }

  function selectVisibleAssets() {
    setSelectedAssetIds(inboxAssets.map((asset) => asset.id))
  }

  function clearAssetSelection() {
    setSelectedAssetIds([])
  }

  function openSidebarDrawer() {
    setIsSidebarDrawerOpen(true)
  }

  function closeSidebarDrawer() {
    setIsSidebarDrawerOpen(false)
  }

  function toggleSidebarPinned() {
    setIsSidebarPinned((current) => {
      const next = !current
      if (next) {
        closeSidebarDrawer()
      }
      return next
    })
  }

  function handleSectionChange(nextSection: Section) {
    setSection(nextSection)
    if (!isSidebarPinned) {
      closeSidebarDrawer()
    }
  }

  function renderSectionFallback(title: string) {
    return (
      <section className="panel">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">読み込み状態</span>
            <h2>{title}</h2>
          </div>
        </div>
        <p className="panel-copy">
          データを読み込めませんでした。接続状態を確認してから読み直してください。
        </p>
        {loadError ? <pre className="status-card">{loadError}</pre> : null}
        <div className="sidebar-actions">
          <button type="button" className="button secondary" onClick={() => void refreshAll()}>
            読み直し
          </button>
        </div>
      </section>
    )
  }

  return (
    <main className={`app-shell ${isSidebarPinned ? 'sidebar-pinned' : 'sidebar-collapsed'}`}>
      {isDownloadingMediaTools ? (
        <div
          className="blocking-overlay"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="download-overlay-title"
        >
          <div className="blocking-overlay__panel">
            <div className="blocking-overlay__spinner" aria-hidden="true" />
            <p className="panel-kicker">ダウンロード中</p>
            <h2 id="download-overlay-title">FFmpeg ツールを取得しています</h2>
            <p className="panel-copy">{downloadOverlayMessage}</p>
            <div className="blocking-overlay__actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => void cancelMediaToolsDownload()}
              >
                キャンセル
              </button>
              <span className="blocking-overlay__hint">
                キャンセルしない場合は完了までお待ちください。
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {!isSidebarPinned && isSidebarDrawerOpen ? (
        <button
          type="button"
          className="sidebar-drawer-backdrop"
          aria-label="close-sidebar-drawer"
          onClick={closeSidebarDrawer}
        />
      ) : null}

      <aside
        className={`sidebar ${!isSidebarPinned ? 'sidebar--drawer' : ''} ${
          isSidebarDrawerOpen ? 'sidebar--drawer-open' : ''
        }`}
      >
        <div className="sidebar-head">
          <div className="sidebar-head__top">
            <div>
              <p className="eyebrow">Desktop Organizer</p>
              <h1>Ghiaccio Vault</h1>
            </div>
            <div className="sidebar-head__actions">
              {!isSidebarPinned ? (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="close-sidebar-drawer"
                  onClick={closeSidebarDrawer}
                >
                  <CloseIcon />
                </button>
              ) : null}
              <button
                type="button"
                className="icon-button"
                aria-label="toggle-sidebar-pinned"
                onClick={toggleSidebarPinned}
              >
                <PanelToggleIcon pinned={isSidebarPinned} />
              </button>
            </div>
          </div>
          <p className="lead">
            複数の保管場所にある未整理動画を一つの一覧に集約し、整理ルールで移動や複製を進めるための画面です。
          </p>
        </div>

        <nav className="sidebar-nav" aria-label="主ナビゲーション">
          <button
            type="button"
            aria-label="Service"
            className={`nav-item ${section === 'service' ? 'active' : ''}`}
            onClick={() => handleSectionChange('service')}
          >
            Service
          </button>
          <button
            type="button"
            aria-label="1-2. Folder Setup"
            className={`nav-item ${section === 'storage' ? 'active' : ''}`}
            onClick={() => handleSectionChange('storage')}
          >
            ダッシュボード
          </button>
          <button
            type="button"
            aria-label="3. Rules"
            className={`nav-item ${section === 'presets' ? 'active' : ''}`}
            onClick={() => handleSectionChange('presets')}
          >
            順送りレビュー
          </button>
          <button
            type="button"
            aria-label="4. Scan"
            className={`nav-item ${section === 'dashboard' ? 'active' : ''}`}
            onClick={() => handleSectionChange('dashboard')}
          >
            未整理一覧
          </button>
          <button
            type="button"
            aria-label="Scanned Assets"
            className={`nav-item ${section === 'inbox' ? 'active' : ''}`}
            onClick={() => handleSectionChange('inbox')}
          >
            保管場所と取り込み設定
          </button>
          <button
            type="button"
            aria-label="5. Sorting Review"
            className={`nav-item ${section === 'review' ? 'active' : ''}`}
            onClick={() => handleSectionChange('review')}
          >
            整理ルール
          </button>
        </nav>

        <div className="sidebar-actions">
          <button
            type="button"
            className="button secondary"
            onClick={() => void scanWatchSources()}
            disabled={isScanning || isDownloadingMediaTools}
          >
            {isScanning ? 'スキャン中...' : '取り込み元をスキャン'}
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => void runJobs()}
            disabled={isRunningJobs || isDownloadingMediaTools || isProcessingMediaQueue}
          >
            {isRunningJobs ? '実行中...' : 'キュー済みジョブを実行'}
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => void processMediaQueue()}
            disabled={isProcessingMediaQueue || isDownloadingMediaTools || isScanning}
          >
            {isProcessingMediaQueue ? 'メディア処理中...' : 'メディア処理を実行'}
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => void refreshAll()}
            disabled={isDownloadingMediaTools}
          >
            読み直し
          </button>
        </div>

        <div className="status-card sidebar-status">
          <span className="status-label">アプリ状態</span>
          <strong>{summary}</strong>
          {bootstrap ? (
            <div className="status-meta">
              <span>{bootstrap.status}</span>
              <code>{bootstrap.databasePath}</code>
              <span>{bootstrap.inboxModel}</span>
            </div>
          ) : null}
          {dashboard ? (
            <div className="status-meta status-meta--processing">
              <strong>最新スキャン</strong>
              <span>
                {dashboard.scanSummary.status} / files {dashboard.scanSummary.filesScanned} / new{' '}
                {dashboard.scanSummary.discoveredAssets} / changed{' '}
                {dashboard.scanSummary.changedAssets}
              </span>
              <span>
                unchanged {dashboard.scanSummary.unchangedAssets} / missing{' '}
                {dashboard.scanSummary.missingAssets} / queued{' '}
                {dashboard.scanSummary.enqueuedMediaJobs}
              </span>
              <strong>メディア処理</strong>
              <span>
                queued {dashboard.mediaSummary.queued} / running {dashboard.mediaSummary.running} /
                failed {dashboard.mediaSummary.failed}
              </span>
              <span>{formatEta(dashboard.mediaSummary.estimatedRemainingSeconds)}</span>
            </div>
          ) : null}
          {message ? <span>{message}</span> : null}
        </div>
      </aside>

      <div className="dashboard" aria-hidden={isDownloadingMediaTools}>
        <header className="app-topbar">
          <div className="app-topbar__left">
            {!isSidebarPinned ? (
              <button
                type="button"
                className="icon-button"
                aria-label="open-sidebar-drawer"
                onClick={openSidebarDrawer}
              >
                <MenuIcon />
              </button>
            ) : null}
            <div className="app-topbar__titles">
              <span className="panel-kicker">作業画面</span>
              <strong>{workflowTitle(section)}</strong>
            </div>
          </div>
        </header>

        {section === 'dashboard'
          ? dashboard
            ? <DashboardSection dashboard={dashboard} />
            : renderSectionFallback('ダッシュボードを読み込めません')
          : null}
        {section === 'service' ? (
          <ServiceSection
            config={serviceConfig}
            status={serviceStatus}
            submitting={isSubmittingService}
            onConfigChange={setServiceConfig}
            onSave={() => void saveServiceSettings()}
            onStart={() => void startDesktopService()}
            onStop={() => void stopDesktopService()}
            onRestart={() => void restartDesktopService()}
            onOpenBrowser={() => void openDesktopServiceBrowser()}
            onRefresh={() => void refreshServiceStatus()}
          />
        ) : null}
        {section === 'review' ? (
          <ReviewSection
            assets={reviewAssets}
            presets={reviewPresets}
            totalAssets={reviewTotal}
            selectedAsset={selectedReviewAsset}
            selectedAssetId={selectedReviewAssetId}
            assetDetail={selectedReviewAssetDetail}
            isApplying={isApplyingReviewDecision || isRegeneratingMedia}
            onSelectAsset={setSelectedReviewAssetId}
            onApplyDecision={applyReviewDecision}
            onDeferAsset={deferReviewAsset}
            onOpenInExternalPlayer={openInExternalPlayer}
            onRegenerateNonPrimaryRandom={regenerateNonPrimaryRandom}
            onGenerateThumbnailAt={generateThumbnailAt}
            onToggleThumbnailPin={toggleThumbnailPin}
          />
        ) : null}
        {section === 'storage'
          ? configuration
            ? (
              <StorageSection
                configuration={configuration}
                storageRootForm={storageRootForm}
                mediaTools={mediaTools}
                scanFilters={scanFilters}
                folderPickerRootId={folderPickerRootId}
                folderTree={folderTree}
                selectedFolderPaths={selectedFolderPaths}
                includeEntireRoot={includeEntireRoot}
                isLoadingFolderTree={isLoadingFolderTree}
                loadingFolderBranchPaths={loadingFolderBranchPaths}
                editingStorageRootId={editingStorageRootId}
                onStorageRootFormChange={setStorageRootForm}
                onMediaToolsChange={setMediaTools}
                onScanFiltersChange={setScanFilters}
                onSubmitStorageRoot={submitStorageRoot}
                onEditStorageRoot={editStorageRoot}
                onDeleteStorageRoot={removeStorageRoot}
                onCancelStorageRootEdit={cancelStorageRootEdit}
                onSaveMediaTools={saveMediaTools}
                onSaveScanFilters={saveScanFilters}
                onDownloadMediaTools={downloadMediaTools}
                onOpenFolderPicker={openFolderPicker}
                onCloseFolderPicker={closeFolderPicker}
                onToggleFolderSelection={toggleFolderSelection}
                onIncludeEntireRootChange={setIncludeEntireRoot}
                onSaveFolderPicker={saveFolderPicker}
                onLoadFolderBranch={loadFolderBranch}
              />
            )
            : renderSectionFallback('保管場所と取り込み設定を読み込めません')
          : null}
        {section === 'presets'
          ? configuration
            ? (
              <PresetsSection
                configuration={configuration}
                presetForm={presetForm}
                storageRoots={storageRoots}
                onPresetFormChange={setPresetForm}
                onSubmitPreset={submitPreset}
              />
            )
            : renderSectionFallback('整理ルールを読み込めません')
          : null}
        {section === 'inbox' ? (
          <InboxSection
            assets={inboxAssets}
            presets={inboxPresets}
            assetDetail={selectedAssetDetail}
            totalAssets={inboxTotal}
            hasMore={inboxHasMore}
            isLoadingMore={isLoadingInbox}
            selectedAsset={selectedAsset}
            selectedAssetId={selectedAssetId}
            selectedAssetIds={selectedAssetIds}
            inboxViewMode={inboxViewMode}
            inboxSortKey={inboxSortKey}
            inboxSortDirection={inboxSortDirection}
            inboxSources={inboxSources}
            inboxSourceFilter={inboxSourceFilter}
            inboxReviewFilter={inboxReviewFilter}
            inboxHealthFilter={inboxHealthFilter}
            inboxSearchQuery={inboxSearchQuery}
            thumbnailSize={thumbnailSize}
            onSelectAsset={setSelectedAssetId}
            onToggleAssetSelection={toggleAssetSelection}
            onSelectVisibleAssets={selectVisibleAssets}
            onClearAssetSelection={clearAssetSelection}
            onViewModeChange={setInboxViewMode}
            onSortKeyChange={setInboxSortKey}
            onSortDirectionChange={setInboxSortDirection}
            onSourceFilterChange={setInboxSourceFilter}
            onReviewFilterChange={setInboxReviewFilter}
            onHealthFilterChange={setInboxHealthFilter}
            onSearchQueryChange={setInboxSearchQuery}
            onThumbnailSizeChange={setThumbnailSize}
            onQueuePreset={queuePreset}
            onRegenerateSelected={regenerateSelectedMedia}
            onRegenerateMissing={regenerateMissingMedia}
            onRegenerateNonPrimaryRandom={regenerateNonPrimaryRandom}
            onSelectPrimaryThumbnail={selectPrimaryThumbnail}
            onGenerateThumbnailAt={generateThumbnailAt}
            onToggleThumbnailPin={toggleThumbnailPin}
            onLoadMore={() => void refreshInboxPage(false)}
            isRegenerating={isRegeneratingMedia}
            regenerationMessage={regenerationMessage}
          />
        ) : null}
      </div>
    </main>
  )
}

export default App
