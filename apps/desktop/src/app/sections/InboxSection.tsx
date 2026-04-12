import { useMemo, useState, type CSSProperties } from 'react'
import { resolveAssetImageSrc } from '../../desktopApi'
import { retentionLabel, reviewStatusLabel } from '../labels'
import type {
  AssetDetailData,
  DashboardPreset,
  InboxAssetRow,
  InboxSortKey,
  InboxViewMode,
} from '../types'

type Props = {
  assets: InboxAssetRow[]
  presets: DashboardPreset[]
  assetDetail: AssetDetailData | null
  totalAssets: number
  hasMore: boolean
  isLoadingMore: boolean
  selectedAsset: InboxAssetRow | null
  selectedAssetId: string | null
  inboxViewMode: InboxViewMode
  inboxSortKey: InboxSortKey
  thumbnailSize: number
  onSelectAsset: (assetId: string) => void
  onViewModeChange: (mode: InboxViewMode) => void
  onSortKeyChange: (key: InboxSortKey) => void
  onThumbnailSizeChange: (size: number) => void
  onQueuePreset: (presetId: string) => void | Promise<void>
  onRegenerateSelected: () => void | Promise<void>
  onRegenerateMissing: () => void | Promise<void>
  onSelectPrimaryThumbnail: (thumbnailId: string) => void | Promise<void>
  onGenerateThumbnailAt: (timeSeconds: number) => void | Promise<void>
  onLoadMore: () => void | Promise<void>
  isRegenerating: boolean
  regenerationMessage: string | null
}

export function InboxSection({
  assets,
  presets,
  assetDetail,
  totalAssets,
  hasMore,
  isLoadingMore,
  selectedAsset,
  selectedAssetId,
  inboxViewMode,
  inboxSortKey,
  thumbnailSize,
  onSelectAsset,
  onViewModeChange,
  onSortKeyChange,
  onThumbnailSizeChange,
  onQueuePreset,
  onRegenerateSelected,
  onRegenerateMissing,
  onSelectPrimaryThumbnail,
  onGenerateThumbnailAt,
  onLoadMore,
  isRegenerating,
  regenerationMessage,
}: Props) {
  const gridStyle = { '--thumb-min-width': `${thumbnailSize}px` } as CSSProperties
  const [customTimeSeconds, setCustomTimeSeconds] = useState('90')

  const orderedThumbnails = useMemo(
    () =>
      [...(assetDetail?.sceneThumbnails ?? [])].sort((left, right) => {
        if (left.isPrimary === right.isPrimary) {
          return (left.timeMs ?? 0) - (right.timeMs ?? 0)
        }
        return left.isPrimary ? -1 : 1
      }),
    [assetDetail],
  )

  return (
    <section className="workbench">
      <article className="panel">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">未整理一覧</span>
            <h2>取り込み候補</h2>
          </div>
        </div>

        <div className="view-toolbar" aria-label="inbox-view-controls">
          <div className="toolbar-group">
            <span className="toolbar-label">表示</span>
            <button
              type="button"
              aria-label="inbox-view-grid"
              className={`toolbar-toggle ${inboxViewMode === 'grid' ? 'active' : ''}`}
              onClick={() => onViewModeChange('grid')}
            >
              グリッド
            </button>
            <button
              type="button"
              aria-label="inbox-view-list"
              className={`toolbar-toggle ${inboxViewMode === 'list' ? 'active' : ''}`}
              onClick={() => onViewModeChange('list')}
            >
              リスト
            </button>
          </div>

          <label className="toolbar-field">
            <span className="toolbar-label">並び順</span>
            <select
              aria-label="inbox-sort-key"
              value={inboxSortKey}
              onChange={(event) => onSortKeyChange(event.target.value as InboxSortKey)}
            >
              <option value="title">ファイル名</option>
              <option value="source">取り込み元</option>
              <option value="duration">長さ</option>
              <option value="review">レビュー状態</option>
            </select>
          </label>

          <label className="toolbar-field toolbar-slider">
            <span className="toolbar-label">サムネイルサイズ</span>
            <input
              type="range"
              aria-label="inbox-thumbnail-size"
              min={140}
              max={320}
              step={20}
              value={thumbnailSize}
              onChange={(event) => onThumbnailSizeChange(Number(event.target.value))}
            />
            <span className="toolbar-value">{thumbnailSize}px</span>
          </label>

          <div className="toolbar-group">
            <button
              type="button"
              className="button secondary"
              onClick={() => void onRegenerateMissing()}
              disabled={isRegenerating}
            >
              未生成分を再取得
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => void onRegenerateSelected()}
              disabled={!selectedAsset || isRegenerating}
            >
              選択中を再取得
            </button>
          </div>
        </div>

        {isRegenerating ? (
          <div className="inline-progress" role="status" aria-live="polite">
            <div className="inline-progress__spinner" aria-hidden="true" />
            <strong>再取得中</strong>
            <span>{regenerationMessage ?? 'サムネイルと動画情報を更新しています。'}</span>
          </div>
        ) : null}

        <div className="results-toolbar">
          <span className="toolbar-label">
            {assets.length.toLocaleString()} / {totalAssets.toLocaleString()} 件を表示
          </span>
          {hasMore ? (
            <button
              type="button"
              className="button secondary"
              onClick={() => void onLoadMore()}
              disabled={isLoadingMore}
            >
              {isLoadingMore ? '読み込み中...' : 'さらに読み込む'}
            </button>
          ) : null}
        </div>

        <div className={inboxViewMode === 'grid' ? 'thumb-grid' : 'asset-list'} style={gridStyle}>
          {assets.map((asset) => (
            <button
              key={asset.id}
              type="button"
              aria-label={`asset-${asset.id}`}
              className={`asset-tile ${inboxViewMode === 'list' ? 'list' : ''} ${
                selectedAssetId === asset.id ? 'selected' : ''
              }`}
              onClick={() => onSelectAsset(asset.id)}
            >
              <div className="asset-thumb">
                {asset.thumbnailPath ? (
                  <img
                    src={resolveAssetImageSrc(asset.thumbnailPath) ?? undefined}
                    alt=""
                    className="asset-thumb-image"
                    loading="lazy"
                    decoding="async"
                  />
                ) : null}
                <span>{asset.duration}</span>
              </div>
              <div className="asset-meta">
                <strong>{asset.title}</strong>
                <span>{asset.sourceName}</span>
                <span>{reviewStatusLabel(asset.reviewStatus)}</span>
                {inboxViewMode === 'list' ? (
                  <span className="asset-inline-meta">
                    {asset.resolution} / {retentionLabel(asset.retentionClass)}
                  </span>
                ) : null}
              </div>
            </button>
          ))}
        </div>
      </article>

      <article className="panel detail-panel">
        {selectedAsset ? (
          <>
            <div className="section-heading">
              <div>
                <span className="panel-kicker">詳細</span>
                <h2>{selectedAsset.title}</h2>
              </div>
            </div>
            <p className="panel-copy">{selectedAsset.summary}</p>
            <div className="detail-list">
              <div>
                <span>取り込み元</span>
                <strong>{selectedAsset.sourceName}</strong>
              </div>
              <div>
                <span>パス</span>
                <code>{selectedAsset.path}</code>
              </div>
              <div>
                <span>長さ</span>
                <strong>{selectedAsset.duration}</strong>
              </div>
              <div>
                <span>解像度</span>
                <strong>{selectedAsset.resolution}</strong>
              </div>
              <div>
                <span>整理方針</span>
                <strong>{retentionLabel(selectedAsset.retentionClass)}</strong>
              </div>
              <div>
                <span>レビュー状態</span>
                <strong>{reviewStatusLabel(selectedAsset.reviewStatus)}</strong>
              </div>
              <div>
                <span>シーン確認</span>
                <strong>{selectedAsset.sceneLabel}</strong>
              </div>
              <div>
                <span>タグ</span>
                <strong>{selectedAsset.tags.join(', ') || 'なし'}</strong>
              </div>
            </div>

            <div className="detail-thumbnails">
              <div className="section-heading">
                <div>
                  <span className="panel-kicker">サムネイル候補</span>
                  <h3>5枚から代表を選ぶ</h3>
                </div>
              </div>
              <div className="scene-thumb-grid">
                {orderedThumbnails.map((thumbnail) => (
                  <button
                    key={thumbnail.id}
                    type="button"
                    className={`scene-thumb-card ${thumbnail.isPrimary ? 'selected' : ''}`}
                    onClick={() => void onSelectPrimaryThumbnail(thumbnail.id)}
                  >
                    <div className="scene-thumb-media">
                      <img
                        src={resolveAssetImageSrc(thumbnail.path) ?? undefined}
                        alt=""
                        className="asset-thumb-image"
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                    <div className="scene-thumb-meta">
                      <strong>{thumbnail.timeMs ? `${Math.floor(thumbnail.timeMs / 1000)}s` : '自動'}</strong>
                      <span>{thumbnail.isPrimary ? '代表サムネイル' : '候補'}</span>
                    </div>
                  </button>
                ))}
              </div>

              <div className="custom-thumb-tools">
                <label className="toolbar-field">
                  <span className="toolbar-label">別時間のサムネイルを追加</span>
                  <div className="inline-input-row">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={customTimeSeconds}
                      onChange={(event) => setCustomTimeSeconds(event.target.value)}
                    />
                    <span className="toolbar-value">秒</span>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => void onGenerateThumbnailAt(Number(customTimeSeconds))}
                      disabled={!selectedAsset || isRegenerating || Number(customTimeSeconds) < 0}
                    >
                      この時間で追加
                    </button>
                  </div>
                </label>
              </div>
            </div>

            {isRegenerating ? <span className="chip-label neutral">再取得中</span> : null}

            <div className="preset-actions">
              {presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="button secondary"
                  onClick={() => void onQueuePreset(preset.id)}
                >
                  {preset.name}
                </button>
              ))}
            </div>
          </>
        ) : (
          <p className="panel-copy">候補を選択してください。</p>
        )}
      </article>
    </section>
  )
}
