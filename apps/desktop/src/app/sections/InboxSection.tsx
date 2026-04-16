import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { resolveAssetImageSrc } from '../../desktopApi'
import {
  formatMillisecondsAsTimestamp,
  formatSecondsAsTimestamp,
  retentionLabel,
  reviewStatusLabel,
} from '../labels'
import type {
  AssetDetailData,
  DashboardPreset,
  InboxAssetRow,
  InboxHealthFilter,
  InboxSortDirection,
  InboxSortKey,
  InboxSourceOption,
  InboxViewMode,
  SceneThumbnailRow,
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
  selectedAssetIds: string[]
  inboxViewMode: InboxViewMode
  inboxSortKey: InboxSortKey
  inboxSortDirection: InboxSortDirection
  inboxSources: InboxSourceOption[]
  inboxSourceFilter: string
  inboxReviewFilter: string
  inboxHealthFilter: InboxHealthFilter
  inboxSearchQuery: string
  thumbnailSize: number
  onSelectAsset: (assetId: string) => void
  onToggleAssetSelection: (assetId: string) => void
  onSelectVisibleAssets: () => void
  onClearAssetSelection: () => void
  onViewModeChange: (mode: InboxViewMode) => void
  onSortKeyChange: (key: InboxSortKey) => void
  onSortDirectionChange: (direction: InboxSortDirection) => void
  onSourceFilterChange: (value: string) => void
  onReviewFilterChange: (value: string) => void
  onHealthFilterChange: (value: InboxHealthFilter) => void
  onSearchQueryChange: (value: string) => void
  onThumbnailSizeChange: (size: number) => void
  onQueuePreset: (presetId: string) => void | Promise<void>
  onRegenerateSelected: () => void | Promise<void>
  onRegenerateMissing: () => void | Promise<void>
  onRegenerateNonPrimaryRandom: () => void | Promise<void>
  onSelectPrimaryThumbnail: (thumbnailId: string) => void | Promise<void>
  onGenerateThumbnailAt: (timeSeconds: number) => void | Promise<void>
  onLoadMore: () => void | Promise<void>
  onToggleThumbnailPin: (thumbnailId: string) => void | Promise<void>
  isRegenerating: boolean
  regenerationMessage: string | null
}

type TimePickerValue = {
  hours: string
  minutes: string
  seconds: string
}

function secondsToPicker(totalSeconds: number): TimePickerValue {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safeSeconds / 3600)
  const minutes = Math.floor((safeSeconds % 3600) / 60)
  const seconds = safeSeconds % 60

  return {
    hours: String(hours).padStart(2, '0'),
    minutes: String(minutes).padStart(2, '0'),
    seconds: String(seconds).padStart(2, '0'),
  }
}

function pickerToSeconds(value: TimePickerValue) {
  return (
    Number(value.hours || '0') * 3600 +
    Number(value.minutes || '0') * 60 +
    Number(value.seconds || '0')
  )
}

function thumbnailLabel(thumbnail: SceneThumbnailRow) {
  return thumbnail.isPrimary ? '現在の代表サムネイル' : '候補'
}

function thumbnailSrc(thumbnail: SceneThumbnailRow) {
  const resolved = resolveAssetImageSrc(thumbnail.path)
  if (!resolved) return undefined
  const separator = resolved.includes('?') ? '&' : '?'
  return `${resolved}${separator}v=${thumbnail.generatedAtEpochMs}`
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
  selectedAssetIds,
  inboxViewMode,
  inboxSortKey,
  inboxSortDirection,
  inboxSources,
  inboxSourceFilter,
  inboxReviewFilter,
  inboxHealthFilter,
  inboxSearchQuery,
  thumbnailSize,
  onSelectAsset,
  onToggleAssetSelection,
  onSelectVisibleAssets,
  onClearAssetSelection,
  onViewModeChange,
  onSortKeyChange,
  onSortDirectionChange,
  onSourceFilterChange,
  onReviewFilterChange,
  onHealthFilterChange,
  onSearchQueryChange,
  onThumbnailSizeChange,
  onQueuePreset,
  onRegenerateSelected,
  onRegenerateMissing,
  onRegenerateNonPrimaryRandom,
  onSelectPrimaryThumbnail,
  onGenerateThumbnailAt,
  onLoadMore,
  onToggleThumbnailPin,
  isRegenerating,
  regenerationMessage,
}: Props) {
  const gridStyle = { '--thumb-min-width': `${thumbnailSize}px` } as CSSProperties
  const [previewThumbnailId, setPreviewThumbnailId] = useState<string | null>(null)
  const [customTime, setCustomTime] = useState<TimePickerValue>(() => secondsToPicker(90))

  const orderedThumbnails = useMemo(
    () =>
      [...(assetDetail?.sceneThumbnails ?? [])].sort((left, right) => {
        if (left.isPrimary === right.isPrimary) {
          if (left.pinned !== right.pinned) return left.pinned ? -1 : 1
          return (left.timeMs ?? 0) - (right.timeMs ?? 0)
        }
        return left.isPrimary ? -1 : 1
      }),
    [assetDetail],
  )

  const previewThumbnail =
    orderedThumbnails.find((thumbnail) => thumbnail.id === previewThumbnailId) ??
    orderedThumbnails.find((thumbnail) => thumbnail.isPrimary) ??
    orderedThumbnails[0] ??
    null

  useEffect(() => {
    setPreviewThumbnailId(
      assetDetail?.sceneThumbnails.find((thumbnail) => thumbnail.isPrimary)?.id ?? null,
    )
  }, [assetDetail?.assetId, assetDetail?.sceneThumbnails])

  const selectedCount = selectedAssetIds.length
  const regenerateButtonLabel =
    selectedCount > 1 ? `選択中 ${selectedCount} 件を再取得` : '選択中を再取得'

  async function confirmPreviewSelection() {
    if (!previewThumbnail || previewThumbnail.isPrimary) return
    await onSelectPrimaryThumbnail(previewThumbnail.id)
  }

  async function createCustomThumbnail() {
    await onGenerateThumbnailAt(pickerToSeconds(customTime))
  }

  return (
    <section className="workbench workbench--sticky">
      <article className="panel workbench-main">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">未整理一覧</span>
            <h2>取り込み候補</h2>
          </div>
        </div>

        <div className="view-toolbar view-toolbar--compact" aria-label="inbox-view-controls">
          <div className="toolbar-row">
            <label className="toolbar-field toolbar-field--search">
              <span className="toolbar-label">検索</span>
              <input
                type="search"
                aria-label="inbox-search-query"
                value={inboxSearchQuery}
                placeholder="タイトル・タグ・パスで検索"
                onChange={(event) => onSearchQueryChange(event.target.value)}
              />
            </label>
            <label className="toolbar-field">
              <span className="toolbar-label">取り込み元</span>
              <select
                aria-label="inbox-source-filter"
                value={inboxSourceFilter}
                onChange={(event) => onSourceFilterChange(event.target.value)}
              >
                <option value="all">すべての入力</option>
                {inboxSources.map((source) => (
                  <option key={source.key} value={source.key}>
                    {source.label} ({source.count})
                  </option>
                ))}
              </select>
            </label>
            <label className="toolbar-field">
              <span className="toolbar-label">レビュー状態</span>
              <select
                aria-label="inbox-review-filter"
                value={inboxReviewFilter}
                onChange={(event) => onReviewFilterChange(event.target.value)}
              >
                <option value="all">すべて</option>
                <option value="New">未確認</option>
                <option value="Triaged">整理候補</option>
                <option value="Deferred">保留</option>
                <option value="Organized">整理済み</option>
              </select>
            </label>
            <label className="toolbar-field">
              <span className="toolbar-label">問題あり</span>
              <select
                aria-label="inbox-health-filter"
                value={inboxHealthFilter}
                onChange={(event) => onHealthFilterChange(event.target.value as InboxHealthFilter)}
              >
                <option value="healthyOnly">除外する</option>
                <option value="all">すべて表示</option>
                <option value="problemOnly">問題ありのみ</option>
              </select>
            </label>
          </div>

          <div className="toolbar-row toolbar-row--secondary">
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
              <span className="toolbar-label">並び替え</span>
              <select
                aria-label="inbox-sort-key"
                value={inboxSortKey}
                onChange={(event) => onSortKeyChange(event.target.value as InboxSortKey)}
              >
                <option value="title">ファイル名</option>
                <option value="source">取り込み元</option>
                <option value="duration">長さ</option>
                <option value="review">レビュー状態</option>
                <option value="importedAt">登録時刻</option>
                <option value="fileTimestamp">ファイル更新時刻</option>
              </select>
            </label>
            <label className="toolbar-field">
              <span className="toolbar-label">順序</span>
              <select
                aria-label="inbox-sort-direction"
                value={inboxSortDirection}
                onChange={(event) =>
                  onSortDirectionChange(event.target.value as InboxSortDirection)
                }
              >
                <option value="asc">昇順</option>
                <option value="desc">降順</option>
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
          </div>
        </div>

        {isRegenerating ? (
          <div className="inline-progress" role="status" aria-live="polite">
            <div className="inline-progress__spinner" aria-hidden="true" />
            <strong>再取得中</strong>
            <span>{regenerationMessage ?? 'サムネイルとメディア情報を更新しています。'}</span>
          </div>
        ) : null}

        <div className="results-toolbar">
          <span className="toolbar-label">
            {assets.length.toLocaleString()} / {totalAssets.toLocaleString()} 件を表示
          </span>
          <span className="toolbar-label">現在選択 {selectedCount.toLocaleString()} 件</span>
          <div className="results-toolbar__actions">
            <button
              type="button"
              className="button secondary"
              aria-label="select-visible-assets"
              onClick={onSelectVisibleAssets}
            >
              表示中を選択
            </button>
            <button
              type="button"
              className="button secondary"
              aria-label="clear-selected-assets"
              onClick={onClearAssetSelection}
            >
              選択解除
            </button>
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
              aria-label="regenerate-selected-assets"
              onClick={() => void onRegenerateSelected()}
              disabled={(!selectedAsset && selectedCount === 0) || isRegenerating}
            >
              {regenerateButtonLabel}
            </button>
          </div>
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
          {assets.map((asset) => {
            const isSelected = selectedAssetIds.includes(asset.id)
            return (
              <article
                key={asset.id}
                className={`asset-tile ${inboxViewMode === 'list' ? 'list' : ''} ${
                  selectedAssetId === asset.id ? 'selected' : ''
                }`}
              >
                <label className="asset-check">
                  <input
                    type="checkbox"
                    aria-label={`select-${asset.id}`}
                    checked={isSelected}
                    onChange={() => onToggleAssetSelection(asset.id)}
                  />
                  <span>選択</span>
                </label>
                <button
                  type="button"
                  aria-label={`asset-${asset.id}`}
                  className="asset-open"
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
                    <span className="asset-source-detail">{asset.sourceDetail}</span>
                    <span>{reviewStatusLabel(asset.reviewStatus)}</span>
                    {asset.mediaHealthStatus !== 'Healthy' ? (
                      <span className="asset-health-badge">{asset.mediaHealthStatus}</span>
                    ) : null}
                    <span className="asset-source-detail">登録 {asset.importedAt}</span>
                    <span className="asset-source-detail">更新 {asset.fileTimestamp}</span>
                    {inboxViewMode === 'list' ? (
                      <span className="asset-inline-meta">
                        {asset.resolution} / {retentionLabel(asset.retentionClass)}
                      </span>
                    ) : null}
                  </div>
                </button>
              </article>
            )
          })}
        </div>
      </article>

      <aside className="panel detail-panel detail-panel--sticky">
        {selectedAsset ? (
          <>
            <div className="section-heading">
              <div>
                <span className="panel-kicker">詳細</span>
                <h2>{selectedAsset.title}</h2>
              </div>
            </div>
            <p className="panel-copy">{selectedAsset.summary}</p>

            {previewThumbnail ? (
              <div className="preview-card">
                <div className="preview-card__media">
                  <img
                    src={thumbnailSrc(previewThumbnail)}
                    alt=""
                    className="asset-thumb-image"
                  />
                </div>
                <div className="preview-card__meta">
                  <strong>{formatMillisecondsAsTimestamp(previewThumbnail.timeMs)}</strong>
                  <span>{thumbnailLabel(previewThumbnail)}</span>
                  <div className="preview-card__actions">
                    <button
                      type="button"
                      className="button primary"
                      aria-label="confirm-primary-thumbnail"
                      onClick={() => void confirmPreviewSelection()}
                      disabled={previewThumbnail.isPrimary}
                    >
                      この候補を代表に設定
                    </button>
                    <span className="toolbar-value">
                      {previewThumbnail.isPrimary
                        ? '現在の代表サムネイルです。'
                        : '拡大確認後に代表へ設定できます。'}
                    </span>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="detail-list">
              <div>
                <span>取り込み元</span>
                <strong>{selectedAsset.sourceName}</strong>
              </div>
              <div>
                <span>取り込みフォルダ</span>
                <strong>{selectedAsset.sourceDetail}</strong>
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
                <span>登録時刻</span>
                <strong>{selectedAsset.importedAt}</strong>
              </div>
              <div>
                <span>ファイル更新時刻</span>
                <strong>{selectedAsset.fileTimestamp}</strong>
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
                <span>メディア状態</span>
                <strong>{selectedAsset.mediaHealthStatus}</strong>
              </div>
              {selectedAsset.mediaHealthNote ? (
                <div>
                  <span>確認メモ</span>
                  <strong>{selectedAsset.mediaHealthNote}</strong>
                </div>
              ) : null}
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
                  <h3>候補を拡大してから選ぶ</h3>
                </div>
                <button
                  type="button"
                  className="button secondary"
                  aria-label="regenerate-non-primary-random"
                  onClick={() => void onRegenerateNonPrimaryRandom()}
                  disabled={!selectedAsset || isRegenerating}
                >
                  代表以外をランダム再生成
                </button>
              </div>

              <div className="scene-thumb-grid">
                {orderedThumbnails.map((thumbnail) => (
                  <div
                    key={thumbnail.id}
                    className={`scene-thumb-card ${
                      previewThumbnail?.id === thumbnail.id ? 'previewed' : ''
                    } ${thumbnail.isPrimary ? 'selected' : ''}`}
                    aria-label={`thumbnail-${thumbnail.id}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => setPreviewThumbnailId(thumbnail.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        setPreviewThumbnailId(thumbnail.id)
                      }
                    }}
                  >
                    <div className="scene-thumb-media">
                      {!thumbnail.isPrimary ? (
                        <button
                          type="button"
                          className={`thumb-pin ${thumbnail.pinned ? 'active' : ''}`}
                          aria-label={thumbnail.pinned ? 'unpin-thumbnail' : 'pin-thumbnail'}
                          onClick={(event) => {
                            event.stopPropagation()
                            void onToggleThumbnailPin(thumbnail.id)
                          }}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M9 4h6l-1 5 3 3v1H7v-1l3-3-1-5Z" />
                            <path d="M12 13v7" />
                          </svg>
                        </button>
                      ) : null}
                      <img
                        src={thumbnailSrc(thumbnail)}
                        alt=""
                        className="asset-thumb-image"
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                    <div className="scene-thumb-meta">
                      <strong>{formatMillisecondsAsTimestamp(thumbnail.timeMs)}</strong>
                      <span>{thumbnail.pinned ? `${thumbnailLabel(thumbnail)} / pinned` : thumbnailLabel(thumbnail)}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="custom-thumb-tools">
                <label className="toolbar-field">
                  <span className="toolbar-label">任意時刻のサムネイルを追加</span>
                  <div className="time-picker-row" aria-label="thumbnail-time-picker">
                    <select
                      aria-label="thumbnail-hours"
                      value={customTime.hours}
                      onChange={(event) =>
                        setCustomTime((current) => ({ ...current, hours: event.target.value }))
                      }
                    >
                      {Array.from({ length: 12 }, (_, index) => (
                        <option key={index} value={String(index).padStart(2, '0')}>
                          {String(index).padStart(2, '0')}
                        </option>
                      ))}
                    </select>
                    <span>:</span>
                    <select
                      aria-label="thumbnail-minutes"
                      value={customTime.minutes}
                      onChange={(event) =>
                        setCustomTime((current) => ({ ...current, minutes: event.target.value }))
                      }
                    >
                      {Array.from({ length: 60 }, (_, index) => (
                        <option key={index} value={String(index).padStart(2, '0')}>
                          {String(index).padStart(2, '0')}
                        </option>
                      ))}
                    </select>
                    <span>:</span>
                    <select
                      aria-label="thumbnail-seconds"
                      value={customTime.seconds}
                      onChange={(event) =>
                        setCustomTime((current) => ({ ...current, seconds: event.target.value }))
                      }
                    >
                      {Array.from({ length: 60 }, (_, index) => (
                        <option key={index} value={String(index).padStart(2, '0')}>
                          {String(index).padStart(2, '0')}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="button secondary"
                      aria-label="generate-thumbnail-at"
                      onClick={() => void createCustomThumbnail()}
                      disabled={!selectedAsset || isRegenerating}
                    >
                      {formatSecondsAsTimestamp(pickerToSeconds(customTime))} で生成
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
      </aside>
    </section>
  )
}
