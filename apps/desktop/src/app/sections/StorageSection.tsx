import { memo, useMemo, useState } from 'react'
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
  StorageConfigurationData,
  StorageRootForm,
  WatchFolderForm,
} from '../types'

type Props = {
  configuration: StorageConfigurationData
  storageRootForm: StorageRootForm
  watchFolderForm: WatchFolderForm
  mediaTools: MediaToolsConfig
  folderPickerRootId: string | null
  folderTree: FolderTreeNode[]
  selectedFolderPaths: string[]
  includeEntireRoot: boolean
  isLoadingFolderTree: boolean
  editingStorageRootId: string | null
  editingWatchFolderId: string | null
  onStorageRootFormChange: (next: StorageRootForm) => void
  onWatchFolderFormChange: (next: WatchFolderForm) => void
  onMediaToolsChange: (next: MediaToolsConfig) => void
  onSubmitStorageRoot: () => void | Promise<void>
  onSubmitWatchFolder: () => void | Promise<void>
  onEditStorageRoot: (id: string) => void
  onDeleteStorageRoot: (id: string) => void | Promise<void>
  onCancelStorageRootEdit: () => void
  onEditWatchFolder: (id: string) => void
  onDeleteWatchFolder: (id: string) => void | Promise<void>
  onCancelWatchFolderEdit: () => void
  onSaveMediaTools: () => void | Promise<void>
  onDownloadMediaTools: () => void | Promise<void>
  onOpenFolderPicker: (id: string) => void | Promise<void>
  onCloseFolderPicker: () => void
  onToggleFolderSelection: (relativePath: string) => void
  onIncludeEntireRootChange: (value: boolean) => void
  onSaveFolderPicker: () => void | Promise<void>
}

type FolderTreeProps = {
  nodes: FolderTreeNode[]
  selectedFolderPathSet: ReadonlySet<string>
  disabled?: boolean
  onToggleFolderSelection: (relativePath: string) => void
}

type FolderTreeItemProps = {
  node: FolderTreeNode
  selectedFolderPathSet: ReadonlySet<string>
  disabled?: boolean
  onToggleFolderSelection: (relativePath: string) => void
}

const FolderTreeList = memo(function FolderTreeList({
  nodes,
  selectedFolderPathSet,
  disabled,
  onToggleFolderSelection,
}: FolderTreeProps) {
  return (
    <div className="folder-tree">
      {nodes.map((node) => (
        <FolderTreeItem
          key={node.relativePath}
          node={node}
          selectedFolderPathSet={selectedFolderPathSet}
          disabled={disabled}
          onToggleFolderSelection={onToggleFolderSelection}
        />
      ))}
    </div>
  )
})

const FolderTreeItem = memo(
  function FolderTreeItem({
    node,
    selectedFolderPathSet,
    disabled,
    onToggleFolderSelection,
  }: FolderTreeItemProps) {
    const hasChildren = node.children.length > 0
    const [expanded, setExpanded] = useState(true)
    const isSelected = selectedFolderPathSet.has(node.relativePath)

    return (
      <div className="folder-tree__node">
        <div className="folder-tree__row">
          {hasChildren ? (
            <button
              type="button"
              className="folder-tree__toggle"
              aria-label={expanded ? 'collapse-folder-branch' : 'expand-folder-branch'}
              onClick={() => setExpanded((current) => !current)}
            >
              {expanded ? '−' : '+'}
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
        {hasChildren && expanded ? (
          <div className="folder-tree__children">
            <FolderTreeList
              nodes={node.children}
              selectedFolderPathSet={selectedFolderPathSet}
              disabled={disabled}
              onToggleFolderSelection={onToggleFolderSelection}
            />
          </div>
        ) : null}
      </div>
    )
  },
  (prev, next) =>
    prev.node === next.node &&
    prev.disabled === next.disabled &&
    prev.selectedFolderPathSet.has(prev.node.relativePath) ===
      next.selectedFolderPathSet.has(next.node.relativePath),
)

function statusClass(status: string | undefined) {
  if (status === 'Online') return 'success'
  if (status === 'Disconnected') return 'warning'
  return 'neutral'
}

export function StorageSection({
  configuration,
  storageRootForm,
  watchFolderForm,
  mediaTools,
  folderPickerRootId,
  folderTree,
  selectedFolderPaths,
  includeEntireRoot,
  isLoadingFolderTree,
  editingStorageRootId,
  editingWatchFolderId,
  onStorageRootFormChange,
  onWatchFolderFormChange,
  onMediaToolsChange,
  onSubmitStorageRoot,
  onSubmitWatchFolder,
  onEditStorageRoot,
  onDeleteStorageRoot,
  onCancelStorageRootEdit,
  onEditWatchFolder,
  onDeleteWatchFolder,
  onCancelWatchFolderEdit,
  onSaveMediaTools,
  onDownloadMediaTools,
  onOpenFolderPicker,
  onCloseFolderPicker,
  onToggleFolderSelection,
  onIncludeEntireRootChange,
  onSaveFolderPicker,
}: Props) {
  const storageRoots = configuration.storageRoots
  const watchFolders = configuration.watchFolders
  const pickerRoot = storageRoots.find((root) => root.id === folderPickerRootId) ?? null
  const inputRoots = storageRoots.filter((root) => root.roleKey === 'InboxSource')
  const selectedFolderPathSet = useMemo(
    () => new Set(selectedFolderPaths),
    [selectedFolderPaths],
  )

  return (
    <section className="grid configuration-grid">
      <article className="panel wide">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">Storage</span>
            <h2>Storage maintenance</h2>
          </div>
        </div>
        <p className="panel-copy">
          Registered storage roots and watch folders can be edited or deleted. When NAS or external
          storage paths change, update the root and related watch folder paths here.
        </p>
      </article>

      <article className="panel wide">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">Input Selection</span>
            <h2>Choose folders under each input root</h2>
          </div>
        </div>
        <div className="detail-list detail-list--dense">
          {inputRoots.map((root) => (
            <div key={root.id}>
              <span>{root.name}</span>
              <strong>{root.path}</strong>
              <button
                type="button"
                className="button secondary"
                onClick={() => void onOpenFolderPicker(root.id)}
              >
                Select folders
              </button>
            </div>
          ))}
        </div>
        {pickerRoot ? (
          <div className="panel folder-picker-panel">
            <div className="section-heading">
              <div>
                <span className="panel-kicker">Folder Selection</span>
                <h3>{pickerRoot.name}</h3>
              </div>
            </div>
            <p className="panel-copy">
              Root: <code>{pickerRoot.path}</code>
            </p>
            <label className="folder-tree__label">
              <input
                type="checkbox"
                checked={includeEntireRoot}
                onChange={(e) => onIncludeEntireRootChange(e.target.checked)}
              />
              <span>Use entire root</span>
              <code>{pickerRoot.path}</code>
            </label>
            {isLoadingFolderTree ? (
              <p className="panel-copy">Loading folders...</p>
            ) : (
              <FolderTreeList
                nodes={folderTree}
                selectedFolderPathSet={selectedFolderPathSet}
                disabled={includeEntireRoot}
                onToggleFolderSelection={onToggleFolderSelection}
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
      </article>

      <article className="panel">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">Storage Root</span>
            <h2>{editingStorageRootId ? 'Edit storage root' : 'Add storage root'}</h2>
          </div>
        </div>
        <div className="form-grid">
          <input
            aria-label="storage-root-name"
            value={storageRootForm.name}
            onChange={(e) => onStorageRootFormChange({ ...storageRootForm, name: e.target.value })}
            placeholder="Display name"
          />
          <input
            aria-label="storage-root-path"
            value={storageRootForm.path}
            onChange={(e) => onStorageRootFormChange({ ...storageRootForm, path: e.target.value })}
            placeholder="Path"
          />
          <select
            aria-label="storage-root-type"
            value={storageRootForm.storageType}
            onChange={(e) =>
              onStorageRootFormChange({ ...storageRootForm, storageType: e.target.value })
            }
          >
            <option>Local</option>
            <option>External</option>
            <option>Network</option>
          </select>
          <select
            aria-label="storage-root-role"
            value={storageRootForm.role}
            onChange={(e) => onStorageRootFormChange({ ...storageRootForm, role: e.target.value })}
          >
            <option>InboxSource</option>
            <option>Library</option>
            <option>FavoritesBackup</option>
            <option>Archive</option>
          </select>
          <select
            aria-label="storage-root-availability"
            value={storageRootForm.availability}
            onChange={(e) =>
              onStorageRootFormChange({ ...storageRootForm, availability: e.target.value })
            }
          >
            <option>Online</option>
            <option>Offline</option>
            <option>Unknown</option>
          </select>
          <button type="button" className="button primary" onClick={() => void onSubmitStorageRoot()}>
            {editingStorageRootId ? 'Update' : 'Add'}
          </button>
          {editingStorageRootId ? (
            <button type="button" className="button secondary" onClick={onCancelStorageRootEdit}>
              Cancel
            </button>
          ) : null}
        </div>
      </article>

      <article className="panel">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">Watch Folder</span>
            <h2>{editingWatchFolderId ? 'Edit watch folder' : 'Add watch folder'}</h2>
          </div>
        </div>
        <div className="form-grid">
          <input
            aria-label="watch-folder-name"
            value={watchFolderForm.name}
            onChange={(e) => onWatchFolderFormChange({ ...watchFolderForm, name: e.target.value })}
            placeholder="Display name"
          />
          <select
            aria-label="watch-folder-root"
            value={watchFolderForm.storageRootId}
            onChange={(e) =>
              onWatchFolderFormChange({ ...watchFolderForm, storageRootId: e.target.value })
            }
          >
            {storageRoots.map((root) => (
              <option key={root.id} value={root.id}>
                {root.name}
              </option>
            ))}
          </select>
          <input
            aria-label="watch-folder-path"
            value={watchFolderForm.path}
            onChange={(e) => onWatchFolderFormChange({ ...watchFolderForm, path: e.target.value })}
            placeholder="Path"
          />
          <select
            aria-label="watch-folder-area"
            value={watchFolderForm.area}
            onChange={(e) => onWatchFolderFormChange({ ...watchFolderForm, area: e.target.value })}
          >
            <option>Inbox</option>
            <option>Organized</option>
          </select>
          <select
            aria-label="watch-folder-mode"
            value={watchFolderForm.scanMode}
            onChange={(e) =>
              onWatchFolderFormChange({ ...watchFolderForm, scanMode: e.target.value })
            }
          >
            <option>Watch</option>
            <option>Scheduled</option>
            <option>Manual</option>
          </select>
          <button type="button" className="button primary" onClick={() => void onSubmitWatchFolder()}>
            {editingWatchFolderId ? 'Update' : 'Add'}
          </button>
          {editingWatchFolderId ? (
            <button type="button" className="button secondary" onClick={onCancelWatchFolderEdit}>
              Cancel
            </button>
          ) : null}
        </div>
      </article>

      <article className="panel wide">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">Media Tools</span>
            <h2>FFmpeg / ffprobe</h2>
          </div>
        </div>
        <div className="form-grid">
          <input
            aria-label="media-ffmpeg-path"
            value={mediaTools.ffmpegPath}
            onChange={(e) => onMediaToolsChange({ ...mediaTools, ffmpegPath: e.target.value })}
            placeholder="ffmpeg.exe path"
          />
          <input
            aria-label="media-ffprobe-path"
            value={mediaTools.ffprobePath}
            onChange={(e) => onMediaToolsChange({ ...mediaTools, ffprobePath: e.target.value })}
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
      </article>

      <article className="panel wide">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">Storage Roots</span>
            <h2>Registered storage roots</h2>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Type</th>
                <th>Configured</th>
                <th>Live</th>
                <th>Writable</th>
                <th>Path</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {storageRoots.map((root) => (
                <tr key={root.id}>
                  <th>{root.name}</th>
                  <td>{roleLabel(root.role)}</td>
                  <td>{storageTypeLabel(root.storageType)}</td>
                  <td>{availabilityLabel(root.availability)}</td>
                  <td>
                    <div className="table-status-stack">
                      <span className={`chip-label ${statusClass(root.effectiveAvailability)}`}>
                        {availabilityLabel(root.effectiveAvailability ?? root.availability)}
                      </span>
                      {root.availabilityNote ? <small>{root.availabilityNote}</small> : null}
                    </div>
                  </td>
                  <td>{root.writable ? 'Yes' : 'No'}</td>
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
      </article>

      <article className="panel wide">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">Watch Folders</span>
            <h2>Registered watch folders</h2>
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
                <th>Live</th>
                <th>Notes</th>
                <th>Path</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {watchFolders.map((folder) => (
                <tr key={folder.id}>
                  <th>{folder.id}</th>
                  <td>{folder.storageRootName}</td>
                  <td>{areaLabel(folder.area)}</td>
                  <td>{scanModeLabel(folder.scanMode)}</td>
                  <td>
                    <div className="table-status-stack">
                      <span className={`chip-label ${statusClass(folder.effectiveAvailability)}`}>
                        {availabilityLabel(folder.effectiveAvailability ?? 'Unknown')}
                      </span>
                      {folder.availabilityNote ? <small>{folder.availabilityNote}</small> : null}
                    </div>
                  </td>
                  <td>{scanModeHelp(folder.scanMode)}</td>
                  <td>
                    <code>{folder.path}</code>
                  </td>
                  <td>
                    <div className="inline-action-row">
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => onEditWatchFolder(folder.id)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => void onDeleteWatchFolder(folder.id)}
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
  )
}
