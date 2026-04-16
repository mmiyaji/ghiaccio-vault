import { memo, useEffect, useMemo, useState } from 'react'
import {
  areaLabel,
  availabilityLabel,
  roleLabel,
  scanModeHelp,
  scanModeLabel,
  storageTypeLabel,
} from '../labels'
import type {
  FolderTreeNode,
  MediaToolsConfig,
  ScanFilterConfig,
  StorageConfigurationData,
  StorageRootForm,
} from '../types'

type Props = {
  configuration: StorageConfigurationData
  storageRootForm: StorageRootForm
  mediaTools: MediaToolsConfig
  scanFilters: ScanFilterConfig
  folderPickerRootId: string | null
  folderTree: FolderTreeNode[]
  selectedFolderPaths: string[]
  includeEntireRoot: boolean
  isLoadingFolderTree: boolean
  loadingFolderBranchPaths: string[]
  editingStorageRootId: string | null
  onStorageRootFormChange: (next: StorageRootForm) => void
  onMediaToolsChange: (next: MediaToolsConfig) => void
  onScanFiltersChange: (next: ScanFilterConfig) => void
  onSubmitStorageRoot: () => void | Promise<void>
  onEditStorageRoot: (id: string) => void
  onDeleteStorageRoot: (id: string) => void | Promise<void>
  onCancelStorageRootEdit: () => void
  onSaveMediaTools: () => void | Promise<void>
  onSaveScanFilters: () => void | Promise<void>
  onDownloadMediaTools: () => void | Promise<void>
  onOpenFolderPicker: (id: string) => void | Promise<void>
  onCloseFolderPicker: () => void
  onToggleFolderSelection: (relativePath: string) => void
  onIncludeEntireRootChange: (value: boolean) => void
  onSaveFolderPicker: () => void | Promise<void>
  onLoadFolderBranch: (relativePath: string) => void | Promise<void>
}

type FolderTreeProps = {
  nodes: FolderTreeNode[]
  selectedFolderPathSet: ReadonlySet<string>
  loadingFolderBranchSet: ReadonlySet<string>
  disabled?: boolean
  onToggleFolderSelection: (relativePath: string) => void
  onLoadFolderBranch: (relativePath: string) => void | Promise<void>
}

type FolderTreeItemProps = {
  node: FolderTreeNode
  selectedFolderPathSet: ReadonlySet<string>
  loadingFolderBranchSet: ReadonlySet<string>
  disabled?: boolean
  onToggleFolderSelection: (relativePath: string) => void
  onLoadFolderBranch: (relativePath: string) => void | Promise<void>
}

function statusClass(status: string | undefined) {
  if (status === 'Online') return 'success'
  if (status === 'Disconnected') return 'warning'
  return 'neutral'
}

const FolderTreeList = memo(function FolderTreeList({
  nodes,
  selectedFolderPathSet,
  loadingFolderBranchSet,
  disabled,
  onToggleFolderSelection,
  onLoadFolderBranch,
}: FolderTreeProps) {
  return (
    <div className="folder-tree">
      {nodes.map((node) => (
        <FolderTreeItem
          key={node.relativePath}
          node={node}
          selectedFolderPathSet={selectedFolderPathSet}
          loadingFolderBranchSet={loadingFolderBranchSet}
          disabled={disabled}
          onToggleFolderSelection={onToggleFolderSelection}
          onLoadFolderBranch={onLoadFolderBranch}
        />
      ))}
    </div>
  )
})

const FolderTreeItem = memo(
  function FolderTreeItem({
    node,
    selectedFolderPathSet,
    loadingFolderBranchSet,
    disabled,
    onToggleFolderSelection,
    onLoadFolderBranch,
  }: FolderTreeItemProps) {
    const [expanded, setExpanded] = useState(false)
    const isSelected = selectedFolderPathSet.has(node.relativePath)
    const isLoading = loadingFolderBranchSet.has(node.relativePath)

    useEffect(() => {
      if (!node.hasChildren) {
        setExpanded(false)
      }
    }, [node.hasChildren])

    async function toggleExpanded() {
      if (!node.hasChildren) return
      if (!expanded && !node.childrenLoaded && !isLoading) {
        await onLoadFolderBranch(node.relativePath)
      }
      setExpanded((current) => !current)
    }

    return (
      <div className="folder-tree__node">
        <div className="folder-tree__row">
          {node.hasChildren ? (
            <button
              type="button"
              className="folder-tree__toggle"
              aria-label={expanded ? 'collapse-folder-branch' : 'expand-folder-branch'}
              onClick={() => void toggleExpanded()}
              disabled={isLoading}
            >
              {isLoading ? '…' : expanded ? '−' : '+'}
            </button>
          ) : (
            <span className="folder-tree__toggle folder-tree__toggle--spacer" aria-hidden="true" />
          )}
          <label className="folder-tree__label">
            <input
              type="checkbox"
              checked={isSelected}
              onChange={() => onToggleFolderSelection(node.relativePath)}
              disabled={disabled}
            />
            <span>{node.name}</span>
            <code>{node.relativePath}</code>
          </label>
        </div>
        {expanded && node.children.length > 0 ? (
          <div className="folder-tree__children">
            <FolderTreeList
              nodes={node.children}
              selectedFolderPathSet={selectedFolderPathSet}
              loadingFolderBranchSet={loadingFolderBranchSet}
              disabled={disabled}
              onToggleFolderSelection={onToggleFolderSelection}
              onLoadFolderBranch={onLoadFolderBranch}
            />
          </div>
        ) : null}
      </div>
    )
  },
  (prev, next) =>
    prev.node === next.node &&
    prev.disabled === next.disabled &&
    prev.loadingFolderBranchSet.has(prev.node.relativePath) ===
      next.loadingFolderBranchSet.has(next.node.relativePath) &&
    prev.selectedFolderPathSet.has(prev.node.relativePath) ===
      next.selectedFolderPathSet.has(next.node.relativePath),
)

export function StorageSection({
  configuration,
  storageRootForm,
  mediaTools,
  scanFilters,
  folderPickerRootId,
  folderTree,
  selectedFolderPaths,
  includeEntireRoot,
  isLoadingFolderTree,
  loadingFolderBranchPaths,
  editingStorageRootId,
  onStorageRootFormChange,
  onMediaToolsChange,
  onScanFiltersChange,
  onSubmitStorageRoot,
  onEditStorageRoot,
  onDeleteStorageRoot,
  onCancelStorageRootEdit,
  onSaveMediaTools,
  onSaveScanFilters,
  onDownloadMediaTools,
  onOpenFolderPicker,
  onCloseFolderPicker,
  onToggleFolderSelection,
  onIncludeEntireRootChange,
  onSaveFolderPicker,
  onLoadFolderBranch,
}: Props) {
  const [isRootFormOpen, setIsRootFormOpen] = useState(false)
  const storageRoots = configuration.storageRoots
  const watchFolders = configuration.watchFolders
  const inputRoots = storageRoots.filter((root) => root.roleKey === 'InboxSource')
  const outputRoots = storageRoots.filter((root) => root.roleKey !== 'InboxSource')
  const pickerRoot = inputRoots.find((root) => root.id === folderPickerRootId) ?? null
  const selectedFolderPathSet = useMemo(() => new Set(selectedFolderPaths), [selectedFolderPaths])
  const loadingFolderBranchSet = useMemo(
    () => new Set(loadingFolderBranchPaths),
    [loadingFolderBranchPaths],
  )

  useEffect(() => {
    if (editingStorageRootId) {
      setIsRootFormOpen(true)
    }
  }, [editingStorageRootId])

  return (
    <section className="grid configuration-grid">
      <article className="panel wide">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">Input Roots</span>
            <h2>Folder selection</h2>
          </div>
          <button
            type="button"
            className="button primary"
            onClick={() => setIsRootFormOpen((current) => !current)}
          >
            {isRootFormOpen ? 'Close root form' : 'Add input root'}
          </button>
        </div>
        <p className="panel-copy">
          Add each NAS or drive as a root, then pick the folders to scan under that root. Roots stay
          collapsed by default so the page stays compact.
        </p>

        {isRootFormOpen ? (
          <div className="panel storage-root-editor">
            <div className="section-heading">
              <div>
                <span className="panel-kicker">Root</span>
                <h3>{editingStorageRootId ? 'Edit root' : 'Add root'}</h3>
              </div>
            </div>
            <div className="form-grid">
              <input
                aria-label="storage-root-name"
                value={storageRootForm.name}
                onChange={(event) =>
                  onStorageRootFormChange({ ...storageRootForm, name: event.target.value })
                }
                placeholder="Display name"
              />
              <input
                aria-label="storage-root-path"
                value={storageRootForm.path}
                onChange={(event) =>
                  onStorageRootFormChange({ ...storageRootForm, path: event.target.value })
                }
                placeholder="Root path"
              />
              <select
                aria-label="storage-root-type"
                value={storageRootForm.storageType}
                onChange={(event) =>
                  onStorageRootFormChange({ ...storageRootForm, storageType: event.target.value })
                }
              >
                <option>Local</option>
                <option>External</option>
                <option>Network</option>
              </select>
              <select
                aria-label="storage-root-role"
                value={storageRootForm.role}
                onChange={(event) =>
                  onStorageRootFormChange({ ...storageRootForm, role: event.target.value })
                }
              >
                <option>InboxSource</option>
                <option>Library</option>
                <option>FavoritesBackup</option>
                <option>Archive</option>
              </select>
              <select
                aria-label="storage-root-availability"
                value={storageRootForm.availability}
                onChange={(event) =>
                  onStorageRootFormChange({ ...storageRootForm, availability: event.target.value })
                }
              >
                <option>Online</option>
                <option>Offline</option>
                <option>Unknown</option>
              </select>
              <label className="storage-root-editor__checkbox">
                <input
                  type="checkbox"
                  checked={storageRootForm.writable}
                  onChange={(event) =>
                    onStorageRootFormChange({ ...storageRootForm, writable: event.target.checked })
                  }
                />
                <span>Writable</span>
              </label>
            </div>
            <div className="inline-action-row">
              <button type="button" className="button primary" onClick={() => void onSubmitStorageRoot()}>
                {editingStorageRootId ? 'Update root' : 'Add root'}
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  onCancelStorageRootEdit()
                  setIsRootFormOpen(false)
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        <div className="storage-root-card-list">
          {inputRoots.map((root) => {
            const rootWatchFolders = watchFolders.filter(
              (folder) => folder.storageRootId === root.id && folder.area === 'Inbox',
            )
            const isExpanded = pickerRoot?.id === root.id
            const currentSelectionSummary = isExpanded
              ? includeEntireRoot
                ? 'Entire root'
                : `${selectedFolderPaths.length} folder(s) selected`
              : rootWatchFolders.some((folder) => folder.path === root.path)
                ? 'Entire root'
                : `${rootWatchFolders.length} folder(s) selected`

            return (
              <section
                key={root.id}
                className={`panel storage-root-card ${isExpanded ? 'storage-root-card--active' : ''}`}
              >
                <div className="storage-root-card__header">
                  <div className="storage-root-card__title">
                    <div>
                      <strong>{root.name}</strong>
                      <span>{storageTypeLabel(root.storageType)}</span>
                    </div>
                    <code>{root.path}</code>
                  </div>
                  <div className="storage-root-card__actions">
                    <span className={`chip-label ${statusClass(root.effectiveAvailability)}`}>
                      {availabilityLabel(root.effectiveAvailability ?? root.availability)}
                    </span>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => void onOpenFolderPicker(root.id)}
                    >
                      {isExpanded ? 'Collapse' : 'Open folders'}
                    </button>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => onEditStorageRoot(root.id)}
                    >
                      Edit root
                    </button>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => void onDeleteStorageRoot(root.id)}
                    >
                      Delete root
                    </button>
                  </div>
                </div>
                <div className="storage-root-card__summary">
                  <span>{currentSelectionSummary}</span>
                  {root.availabilityNote ? <small>{root.availabilityNote}</small> : null}
                </div>

                {isExpanded ? (
                  <div className="folder-picker-panel">
                    <label className="folder-tree__label">
                      <input
                        type="checkbox"
                        checked={includeEntireRoot}
                        onChange={(event) => onIncludeEntireRootChange(event.target.checked)}
                      />
                      <span>Use entire root</span>
                      <code>{root.path}</code>
                    </label>
                    {isLoadingFolderTree ? (
                      <p className="panel-copy">Loading folders...</p>
                    ) : (
                      <FolderTreeList
                        nodes={folderTree}
                        selectedFolderPathSet={selectedFolderPathSet}
                        loadingFolderBranchSet={loadingFolderBranchSet}
                        disabled={includeEntireRoot}
                        onToggleFolderSelection={onToggleFolderSelection}
                        onLoadFolderBranch={onLoadFolderBranch}
                      />
                    )}
                    <div className="inline-action-row">
                      <button type="button" className="button primary" onClick={() => void onSaveFolderPicker()}>
                        Save selection
                      </button>
                      <button type="button" className="button secondary" onClick={onCloseFolderPicker}>
                        Close
                      </button>
                    </div>
                  </div>
                ) : null}
              </section>
            )
          })}
        </div>
      </article>

      <details className="panel wide storage-advanced">
        <summary>Advanced maintenance</summary>

        <div className="storage-advanced__content">
          <section>
            <div className="section-heading">
              <div>
                <span className="panel-kicker">Output Roots</span>
                <h3>Registered output roots</h3>
              </div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Role</th>
                    <th>Type</th>
                    <th>Live</th>
                    <th>Path</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {outputRoots.map((root) => (
                    <tr key={root.id}>
                      <th>{root.name}</th>
                      <td>{roleLabel(root.role)}</td>
                      <td>{storageTypeLabel(root.storageType)}</td>
                      <td>
                        <div className="table-status-stack">
                          <span className={`chip-label ${statusClass(root.effectiveAvailability)}`}>
                            {availabilityLabel(root.effectiveAvailability ?? root.availability)}
                          </span>
                          {root.availabilityNote ? <small>{root.availabilityNote}</small> : null}
                        </div>
                      </td>
                      <td>
                        <code>{root.path}</code>
                      </td>
                      <td>
                        <div className="inline-action-row">
                          <button
                            type="button"
                            className="button secondary"
                            onClick={() => onEditStorageRoot(root.id)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="button secondary"
                            onClick={() => void onDeleteStorageRoot(root.id)}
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
          </section>

          <section>
            <div className="section-heading">
              <div>
                <span className="panel-kicker">Generated Watch Folders</span>
                <h3>Current scan targets</h3>
              </div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Storage root</th>
                    <th>Area</th>
                    <th>Mode</th>
                    <th>Notes</th>
                    <th>Path</th>
                  </tr>
                </thead>
                <tbody>
                  {watchFolders.map((folder) => (
                    <tr key={folder.id}>
                      <th>{folder.id}</th>
                      <td>{folder.storageRootName}</td>
                      <td>{areaLabel(folder.area)}</td>
                      <td>{scanModeLabel(folder.scanMode)}</td>
                      <td>{scanModeHelp(folder.scanMode)}</td>
                      <td>
                        <code>{folder.path}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <div className="section-heading">
              <div>
                <span className="panel-kicker">Scan Filters</span>
                <h3>Pre-scan filters</h3>
              </div>
            </div>
            <div className="form-grid">
              <label className="storage-root-editor__checkbox">
                <input
                  type="checkbox"
                  aria-label="scan-ignore-dotfiles"
                  checked={scanFilters.ignoreDotfiles}
                  onChange={(event) =>
                    onScanFiltersChange({
                      ...scanFilters,
                      ignoreDotfiles: event.target.checked,
                    })
                  }
                />
                <span>Ignore names starting with `.`</span>
              </label>
              <input
                aria-label="scan-min-file-size-mb"
                type="number"
                min={0}
                value={scanFilters.minFileSizeMb}
                onChange={(event) =>
                  onScanFiltersChange({
                    ...scanFilters,
                    minFileSizeMb: Number(event.target.value || 0),
                  })
                }
                placeholder="Minimum file size (MB)"
              />
              <input
                aria-label="scan-ignored-name-prefixes"
                value={scanFilters.ignoredNamePrefixes}
                onChange={(event) =>
                  onScanFiltersChange({
                    ...scanFilters,
                    ignoredNamePrefixes: event.target.value,
                  })
                }
                placeholder="Ignored name prefixes, comma separated"
              />
              <button type="button" className="button primary" onClick={() => void onSaveScanFilters()}>
                Save scan filters
              </button>
            </div>
            <p className="panel-copy">
              Example prefixes: <code>., _, ~</code>. Minimum size is applied only to video files.
            </p>
          </section>

          <section>
            <div className="section-heading">
              <div>
                <span className="panel-kicker">Media Tools</span>
                <h3>FFmpeg / ffprobe</h3>
              </div>
            </div>
            <div className="form-grid">
              <input
                aria-label="media-ffmpeg-path"
                value={mediaTools.ffmpegPath}
                onChange={(event) =>
                  onMediaToolsChange({ ...mediaTools, ffmpegPath: event.target.value })
                }
                placeholder="ffmpeg.exe path"
              />
              <input
                aria-label="media-ffprobe-path"
                value={mediaTools.ffprobePath}
                onChange={(event) =>
                  onMediaToolsChange({ ...mediaTools, ffprobePath: event.target.value })
                }
                placeholder="ffprobe.exe path"
              />
              <button type="button" className="button primary" onClick={() => void onSaveMediaTools()}>
                Save
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() => void onDownloadMediaTools()}
              >
                Download FFmpeg
              </button>
            </div>
            <div className="detail-list detail-list--dense">
              <div>
                <span>ffmpeg version</span>
                <strong>{mediaTools.ffmpegVersion || 'Not detected'}</strong>
              </div>
              <div>
                <span>ffprobe version</span>
                <strong>{mediaTools.ffprobeVersion || 'Not detected'}</strong>
              </div>
            </div>
          </section>
        </div>
      </details>
    </section>
  )
}
