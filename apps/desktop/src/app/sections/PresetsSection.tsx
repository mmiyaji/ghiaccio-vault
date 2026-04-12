import type { PresetForm, StorageConfigurationData, StorageRootRow } from '../types'

type Props = {
  configuration: StorageConfigurationData
  presetForm: PresetForm
  storageRoots: StorageRootRow[]
  onPresetFormChange: (next: PresetForm) => void
  onSubmitPreset: () => void | Promise<void>
}

export function PresetsSection({
  configuration,
  presetForm,
  storageRoots,
  onPresetFormChange,
  onSubmitPreset,
}: Props) {
  return (
    <section className="grid configuration-grid">
      <article className="panel">
        <div className="section-heading"><div><span className="panel-kicker">追加</span><h2>整理ルールを追加</h2></div></div>
        <div className="form-grid">
          <input aria-label="preset-name" value={presetForm.name} onChange={(e) => onPresetFormChange({ ...presetForm, name: e.target.value })} placeholder="ルール名" />
          <select aria-label="preset-target-root" value={presetForm.targetStorageRootId} onChange={(e) => onPresetFormChange({ ...presetForm, targetStorageRootId: e.target.value })}>{storageRoots.map((root) => <option key={root.id} value={root.id}>{root.name}</option>)}</select>
          <input aria-label="preset-path-template" value={presetForm.targetPathTemplate} onChange={(e) => onPresetFormChange({ ...presetForm, targetPathTemplate: e.target.value })} placeholder="{yyyy}/{mm}/{dd}" />
          <select aria-label="preset-action" value={presetForm.action} onChange={(e) => onPresetFormChange({ ...presetForm, action: e.target.value })}><option>Move</option><option>Copy</option></select>
          <input aria-label="preset-tags" value={presetForm.defaultTags} onChange={(e) => onPresetFormChange({ ...presetForm, defaultTags: e.target.value })} placeholder="tag1, tag2" />
          <select aria-label="preset-favorite-root" value={presetForm.favoriteTargetStorageRootId} onChange={(e) => onPresetFormChange({ ...presetForm, favoriteTargetStorageRootId: e.target.value })}><option value="">お気に入り控えは使わない</option>{storageRoots.map((root) => <option key={root.id} value={root.id}>{root.name}</option>)}</select>
          <label className="toggle"><input type="checkbox" checked={presetForm.favoriteCopyEnabled} onChange={(e) => onPresetFormChange({ ...presetForm, favoriteCopyEnabled: e.target.checked })} />お気に入り控えを同時に作る</label>
          <button type="button" className="button primary" onClick={() => void onSubmitPreset()}>追加</button>
        </div>
      </article>

      <article className="panel wide">
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>名称</th><th>動作</th><th>整理先</th><th>お気に入り控え</th><th>パステンプレート</th><th>タグ</th></tr></thead>
            <tbody>{configuration.presets.map((preset) => <tr key={preset.id}><th>{preset.name}</th><td>{preset.action}</td><td>{preset.target}</td><td>{preset.favoriteTarget ?? 'なし'}</td><td><code>{preset.pathTemplate}</code></td><td>{preset.tags.join(', ') || 'なし'}</td></tr>)}</tbody>
          </table>
        </div>
      </article>
    </section>
  )
}
