import { areaLabel, availabilityLabel, roleLabel, scanModeHelp, scanModeLabel, storageTypeLabel } from '../labels'
import type {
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
  onStorageRootFormChange: (next: StorageRootForm) => void
  onWatchFolderFormChange: (next: WatchFolderForm) => void
  onMediaToolsChange: (next: MediaToolsConfig) => void
  onSubmitStorageRoot: () => void | Promise<void>
  onSubmitWatchFolder: () => void | Promise<void>
  onSaveMediaTools: () => void | Promise<void>
  onDownloadMediaTools: () => void | Promise<void>
}

export function StorageSection({
  configuration,
  storageRootForm,
  watchFolderForm,
  mediaTools,
  onStorageRootFormChange,
  onWatchFolderFormChange,
  onMediaToolsChange,
  onSubmitStorageRoot,
  onSubmitWatchFolder,
  onSaveMediaTools,
  onDownloadMediaTools,
}: Props) {
  const storageRoots = configuration.storageRoots
  const watchFolders = configuration.watchFolders

  return (
    <section className="grid configuration-grid">
      <article className="panel wide">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">考え方</span>
            <h2>設定の読み方</h2>
          </div>
        </div>
        <p className="panel-copy">まず保管場所を決め、その中の取り込みフォルダを未整理一覧へ流し込みます。</p>
        <div className="relationship-diagram" aria-label="保管場所と取り込みフォルダの関係">
          <div className="diagram-node"><strong>保管場所</strong><p>ドライブ、NAS、外付け SSD など</p></div>
          <div className="diagram-arrow" aria-hidden="true">→</div>
          <div className="diagram-node"><strong>取り込みフォルダ</strong><p>未整理動画を拾う場所</p></div>
          <div className="diagram-arrow" aria-hidden="true">→</div>
          <div className="diagram-node"><strong>未整理一覧</strong><p>すべてまとめて確認する作業画面</p></div>
        </div>
      </article>

      <article className="panel">
        <div className="section-heading"><div><span className="panel-kicker">追加</span><h2>保管場所を追加</h2></div></div>
        <div className="form-grid">
          <input aria-label="storage-root-name" value={storageRootForm.name} onChange={(e) => onStorageRootFormChange({ ...storageRootForm, name: e.target.value })} placeholder="表示名" />
          <input aria-label="storage-root-path" value={storageRootForm.path} onChange={(e) => onStorageRootFormChange({ ...storageRootForm, path: e.target.value })} placeholder="パス" />
          <select aria-label="storage-root-type" value={storageRootForm.storageType} onChange={(e) => onStorageRootFormChange({ ...storageRootForm, storageType: e.target.value })}><option>Local</option><option>External</option><option>Network</option></select>
          <select aria-label="storage-root-role" value={storageRootForm.role} onChange={(e) => onStorageRootFormChange({ ...storageRootForm, role: e.target.value })}><option>InboxSource</option><option>Library</option><option>FavoritesBackup</option><option>Archive</option></select>
          <select aria-label="storage-root-availability" value={storageRootForm.availability} onChange={(e) => onStorageRootFormChange({ ...storageRootForm, availability: e.target.value })}><option>Online</option><option>Offline</option><option>Unknown</option></select>
          <button type="button" className="button primary" onClick={() => void onSubmitStorageRoot()}>追加</button>
        </div>
      </article>

      <article className="panel">
        <div className="section-heading"><div><span className="panel-kicker">追加</span><h2>取り込みフォルダを追加</h2></div></div>
        <div className="form-grid">
          <input aria-label="watch-folder-name" value={watchFolderForm.name} onChange={(e) => onWatchFolderFormChange({ ...watchFolderForm, name: e.target.value })} placeholder="表示名" />
          <select aria-label="watch-folder-root" value={watchFolderForm.storageRootId} onChange={(e) => onWatchFolderFormChange({ ...watchFolderForm, storageRootId: e.target.value })}>{storageRoots.map((root) => <option key={root.id} value={root.id}>{root.name}</option>)}</select>
          <input aria-label="watch-folder-path" value={watchFolderForm.path} onChange={(e) => onWatchFolderFormChange({ ...watchFolderForm, path: e.target.value })} placeholder="フォルダパス" />
          <select aria-label="watch-folder-area" value={watchFolderForm.area} onChange={(e) => onWatchFolderFormChange({ ...watchFolderForm, area: e.target.value })}><option>Inbox</option><option>Organized</option></select>
          <select aria-label="watch-folder-mode" value={watchFolderForm.scanMode} onChange={(e) => onWatchFolderFormChange({ ...watchFolderForm, scanMode: e.target.value })}><option>Watch</option><option>Scheduled</option><option>Manual</option></select>
          <button type="button" className="button primary" onClick={() => void onSubmitWatchFolder()}>追加</button>
        </div>
      </article>

      <article className="panel wide">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">動画ツール</span>
            <h2>FFmpeg / ffprobe の実行ファイル</h2>
          </div>
        </div>
        <p className="panel-copy">ダウンロードした実行ファイルのフルパスを設定します。未設定なら PATH 上のコマンドを使います。</p>
        <div className="form-grid">
          <input aria-label="media-ffmpeg-path" value={mediaTools.ffmpegPath} onChange={(e) => onMediaToolsChange({ ...mediaTools, ffmpegPath: e.target.value })} placeholder="ffmpeg.exe のフルパス" />
          <input aria-label="media-ffprobe-path" value={mediaTools.ffprobePath} onChange={(e) => onMediaToolsChange({ ...mediaTools, ffprobePath: e.target.value })} placeholder="ffprobe.exe のフルパス" />
          <button type="button" className="button primary" onClick={() => void onSaveMediaTools()}>ツール設定を保存</button>
          <button type="button" className="button secondary" onClick={() => void onDownloadMediaTools()}>FFmpeg を自動取得</button>
        </div>
      </article>

      <article className="panel wide">
        <div className="section-heading"><div><span className="panel-kicker">一覧</span><h2>登録済みの保管場所</h2></div></div>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>名称</th><th>用途</th><th>種別</th><th>状態</th><th>書込</th><th>パス</th></tr></thead>
            <tbody>{storageRoots.map((root) => <tr key={root.id}><th>{root.name}</th><td>{roleLabel(root.role)}</td><td>{storageTypeLabel(root.storageType)}</td><td>{availabilityLabel(root.availability)}</td><td>{root.writable ? '可' : '不可'}</td><td><code>{root.path}</code></td></tr>)}</tbody>
          </table>
        </div>
      </article>

      <article className="panel wide">
        <div className="section-heading"><div><span className="panel-kicker">一覧</span><h2>登録済みの取り込みフォルダ</h2></div></div>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>名称</th><th>親の保管場所</th><th>役割</th><th>取り込み方式</th><th>説明</th><th>パス</th></tr></thead>
            <tbody>{watchFolders.map((folder) => <tr key={folder.id}><th>{folder.id}</th><td>{folder.storageRootName}</td><td>{areaLabel(folder.area)}</td><td>{scanModeLabel(folder.scanMode)}</td><td>{scanModeHelp(folder.scanMode)}</td><td><code>{folder.path}</code></td></tr>)}</tbody>
          </table>
        </div>
      </article>
    </section>
  )
}
