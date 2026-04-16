import { useEffect, useMemo, useState } from 'react'
import { resolveAssetImageSrc } from '../../desktopApi'
import {
  formatMillisecondsAsTimestamp,
  formatSecondsAsTimestamp,
  retentionLabel,
  reviewStatusLabel,
} from '../labels'
import type { AssetDetailData, DashboardPreset, InboxAssetRow, SceneThumbnailRow } from '../types'

type Props = {
  assets: InboxAssetRow[]
  presets: DashboardPreset[]
  totalAssets: number
  selectedAsset: InboxAssetRow | null
  selectedAssetId: string | null
  assetDetail: AssetDetailData | null
  isApplying: boolean
  onSelectAsset: (assetId: string) => void
  onApplyDecision: (input: {
    assetId: string
    presetId: string
    tags: string[]
    primaryThumbnailId: string | null
  }) => void | Promise<void>
  onDeferAsset: (assetId: string) => void | Promise<void>
  onOpenInExternalPlayer: (assetId: string) => void | Promise<void>
  onRegenerateNonPrimaryRandom: () => void | Promise<void>
  onGenerateThumbnailAt: (timeSeconds: number) => void | Promise<void>
  onToggleThumbnailPin: (thumbnailId: string) => void | Promise<void>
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

function normalizeTag(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, '-')
}

function buildSuggestedTags(asset: InboxAssetRow) {
  const sourceTokens = [asset.sourceName, asset.sourceDetail]
    .map(normalizeTag)
    .filter(Boolean)
    .map((value) => value.replace(/[^a-z0-9\-_/]/g, '-'))
    .map((value) => value.replace(/-+/g, '-'))

  const path = `${asset.path} ${asset.title}`.toLowerCase()
  const suggestions = new Set<string>(asset.tags.map(normalizeTag).filter(Boolean))

  if (asset.resolution.startsWith('3840x2160')) suggestions.add('4k')
  if (asset.resolution.startsWith('1920x1080')) suggestions.add('1080p')
  if (asset.duration.startsWith('00:')) suggestions.add('short')
  if (asset.duration.startsWith('10:') || asset.duration.startsWith('20:')) suggestions.add('longform')
  if (path.includes('apex')) suggestions.add('apex')
  if (path.includes('chat')) suggestions.add('chat')
  if (path.includes('digest') || path.includes('ダイジェスト')) suggestions.add('digest')
  if (path.includes('archive')) suggestions.add('archive')
  if (path.includes('stream')) suggestions.add('stream')
  if (path.includes('clip')) suggestions.add('clip')

  for (const token of sourceTokens) {
    if (token) suggestions.add(token)
  }

  return Array.from(suggestions).filter(Boolean).slice(0, 10)
}

function thumbnailLabel(thumbnail: SceneThumbnailRow) {
  return thumbnail.isPrimary ? '現在の代表' : '候補'
}

function thumbnailSrc(thumbnail: SceneThumbnailRow) {
  const resolved = resolveAssetImageSrc(thumbnail.path)
  if (!resolved) return undefined
  const separator = resolved.includes('?') ? '&' : '?'
  return `${resolved}${separator}v=${thumbnail.generatedAtEpochMs}`
}

export function ReviewSection({
  assets,
  presets,
  totalAssets,
  selectedAsset,
  selectedAssetId,
  assetDetail,
  isApplying,
  onSelectAsset,
  onApplyDecision,
  onDeferAsset,
  onOpenInExternalPlayer,
  onRegenerateNonPrimaryRandom,
  onGenerateThumbnailAt,
  onToggleThumbnailPin,
}: Props) {
  const [selectedPresetId, setSelectedPresetId] = useState('')
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [customTagInput, setCustomTagInput] = useState('')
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

  const suggestedTags = useMemo(
    () => (selectedAsset ? buildSuggestedTags(selectedAsset) : []),
    [selectedAsset],
  )

  const previewThumbnail =
    orderedThumbnails.find((thumbnail) => thumbnail.id === previewThumbnailId) ??
    orderedThumbnails.find((thumbnail) => thumbnail.isPrimary) ??
    orderedThumbnails[0] ??
    null

  const currentIndex = selectedAssetId
    ? assets.findIndex((asset) => asset.id === selectedAssetId)
    : -1

  const currentPreset = presets.find((preset) => preset.id === selectedPresetId) ?? presets[0] ?? null

  useEffect(() => {
    if (!presets.length) {
      setSelectedPresetId('')
      return
    }

    setSelectedPresetId((current) =>
      current && presets.some((preset) => preset.id === current) ? current : presets[0].id,
    )
  }, [presets])

  useEffect(() => {
    setSelectedTags(selectedAsset ? buildSuggestedTags(selectedAsset) : [])
    setCustomTagInput('')
    setPreviewThumbnailId(
      assetDetail?.sceneThumbnails.find((thumbnail) => thumbnail.isPrimary)?.id ?? null,
    )
  }, [selectedAsset?.id, assetDetail?.assetId, assetDetail?.sceneThumbnails])

  useEffect(() => {
    const durationSeconds = selectedAsset ? Math.max(0, Number(selectedAsset.duration.split(':')[0]) * 60) : 90
    setCustomTime(secondsToPicker(Math.min(durationSeconds || 90, 90)))
  }, [selectedAsset?.id, selectedAsset?.duration])

  function toggleTag(tag: string) {
    setSelectedTags((current) =>
      current.includes(tag) ? current.filter((value) => value !== tag) : [...current, tag],
    )
  }

  function addCustomTag() {
    const tag = normalizeTag(customTagInput)
    if (!tag) return
    setSelectedTags((current) => (current.includes(tag) ? current : [...current, tag]))
    setCustomTagInput('')
  }

  async function queueAndAdvance() {
    if (!selectedAsset || !currentPreset) return

    const nextCandidateId = assets[currentIndex + 1]?.id ?? assets[currentIndex - 1]?.id ?? null
    await onApplyDecision({
      assetId: selectedAsset.id,
      presetId: currentPreset.id,
      tags: selectedTags,
      primaryThumbnailId: previewThumbnail?.id ?? null,
    })

    if (nextCandidateId) {
      onSelectAsset(nextCandidateId)
    }
  }

  async function deferAndAdvance() {
    if (!selectedAsset) return

    const nextCandidateId = assets[currentIndex + 1]?.id ?? assets[currentIndex - 1]?.id ?? null
    await onDeferAsset(selectedAsset.id)
    if (nextCandidateId) {
      onSelectAsset(nextCandidateId)
    }
  }

  async function createCustomThumbnail() {
    await onGenerateThumbnailAt(pickerToSeconds(customTime))
  }

  return (
    <section className="review-workbench">
      <article className="panel review-main">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">未確認一覧</span>
            <h2>順送りレビュー</h2>
          </div>
          <div className="review-progress">
            <strong>{totalAssets.toLocaleString()} 件</strong>
            <span>
              {currentIndex >= 0 ? `${currentIndex + 1} / ${assets.length}` : '0 / 0'} を確認中
            </span>
          </div>
        </div>

        {selectedAsset ? (
          <div className="review-layout">
            <div className="review-preview">
              <div className="review-preview-top">
                <div className="review-video-card">
                  <div className="review-video-card__media">
                    <video
                      className="review-video"
                      controls
                      preload="metadata"
                      aria-disabled={!selectedAsset.fileAvailable}
                      poster={
                        selectedAsset.thumbnailPath
                          ? resolveAssetImageSrc(selectedAsset.thumbnailPath) ?? undefined
                          : undefined
                      }
                      src={
                        selectedAsset.fileAvailable
                          ? resolveAssetImageSrc(selectedAsset.path) ?? undefined
                          : undefined
                      }
                    />
                  </div>
                  <div className="review-video-card__meta">
                    <strong>{selectedAsset.title}</strong>
                    <span>{selectedAsset.sourceName}</span>
                    <span>{selectedAsset.sourceDetail}</span>
                    {!selectedAsset.fileAvailable ? (
                      <span>{selectedAsset.mediaHealthNote ?? '再生元ファイルが見つかりません。'}</span>
                    ) : null}
                    <div className="inline-action-row">
                      <button
                        type="button"
                        className="button secondary"
                        aria-label="review-open-external-player"
                        onClick={() => void onOpenInExternalPlayer(selectedAsset.id)}
                        disabled={isApplying || !selectedAsset.fileAvailable}
                      >
                        外部プレイヤーで開く
                      </button>
                    </div>
                  </div>
                </div>

                <div className="detail-list detail-list--dense review-detail-list">
                  <div>
                    <span>長さ</span>
                    <strong>{selectedAsset.duration}</strong>
                  </div>
                  <div>
                    <span>解像度</span>
                    <strong>{selectedAsset.resolution}</strong>
                  </div>
                  <div>
                    <span>登録時刻</span>
                    <strong>{selectedAsset.importedAt}</strong>
                  </div>
                  <div>
                    <span>ファイル時刻</span>
                    <strong>{selectedAsset.fileTimestamp}</strong>
                  </div>
                  <div>
                    <span>レビュー状態</span>
                    <strong>{reviewStatusLabel(selectedAsset.reviewStatus)}</strong>
                  </div>
                  <div>
                    <span>整理方針</span>
                    <strong>{retentionLabel(selectedAsset.retentionClass)}</strong>
                  </div>
                </div>
              </div>

              <div className="review-filmstrip">
                <div className="section-heading">
                  <div>
                    <span className="panel-kicker">サムネイル候補</span>
                    <h3>代表を決める</h3>
                  </div>
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => void onRegenerateNonPrimaryRandom()}
                    disabled={isApplying}
                  >
                    候補をランダム再生成
                  </button>
                </div>

                {previewThumbnail ? (
                  <div className="preview-card review-thumb-preview">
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
                    </div>
                  </div>
                ) : null}

                <div className="scene-thumb-grid scene-thumb-grid--wide">
                  {orderedThumbnails.map((thumbnail) => (
                    <div
                      key={thumbnail.id}
                      className={`scene-thumb-card ${
                        previewThumbnail?.id === thumbnail.id ? 'previewed' : ''
                      } ${thumbnail.isPrimary ? 'selected' : ''}`}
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
                    <span className="toolbar-label">別時間で候補を追加</span>
                    <div className="time-picker-row">
                      <select
                        aria-label="review-thumbnail-hours"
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
                        aria-label="review-thumbnail-minutes"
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
                        aria-label="review-thumbnail-seconds"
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
                        onClick={() => void createCustomThumbnail()}
                        disabled={isApplying}
                      >
                        {formatSecondsAsTimestamp(pickerToSeconds(customTime))} で追加
                      </button>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            <div className="review-actions">
              <section className="review-panel">
                <div className="section-heading">
                  <div>
                    <span className="panel-kicker">タグ候補</span>
                    <h3>メタ情報から提案</h3>
                  </div>
                </div>
                <div className="review-tag-grid">
                  {suggestedTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className={`chip-label ${selectedTags.includes(tag) ? 'selected-chip' : 'neutral'}`}
                      onClick={() => toggleTag(tag)}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
                <div className="inline-input-row">
                  <input
                    type="text"
                    aria-label="review-custom-tag"
                    value={customTagInput}
                    placeholder="任意タグを追加"
                    onChange={(event) => setCustomTagInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        addCustomTag()
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="button secondary"
                    aria-label="review-add-tag"
                    onClick={addCustomTag}
                  >
                    追加
                  </button>
                </div>
              </section>

              <section className="review-panel">
                <div className="section-heading">
                  <div>
                    <span className="panel-kicker">振り分け先</span>
                    <h3>整理候補を決める</h3>
                  </div>
                </div>
                <div className="review-preset-list" role="radiogroup" aria-label="review-preset">
                  {presets.map((preset) => (
                    <label key={preset.id} className="review-preset-option">
                      <input
                        type="radio"
                        name="review-preset"
                        value={preset.id}
                        checked={selectedPresetId === preset.id}
                        onChange={() => setSelectedPresetId(preset.id)}
                      />
                      <span>
                        <strong>{preset.name}</strong>
                        <small>{preset.result}</small>
                      </span>
                    </label>
                  ))}
                </div>
                {currentPreset ? (
                  <div className="status-card">
                    <span className="status-label">適用予定</span>
                    <strong>{currentPreset.name}</strong>
                    <span>{currentPreset.action}</span>
                    <span>{currentPreset.result}</span>
                  </div>
                ) : null}
              </section>

              <section className="review-panel">
                <div className="section-heading">
                  <div>
                    <span className="panel-kicker">操作</span>
                    <h3>順番に処理する</h3>
                  </div>
                </div>
                <div className="review-actions__buttons">
                  <button
                    type="button"
                    className="button primary"
                    aria-label="review-queue-next"
                    onClick={() => void queueAndAdvance()}
                    disabled={!selectedAsset || !currentPreset || isApplying}
                  >
                    候補を作成して次へ
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    aria-label="review-defer-next"
                    onClick={() => void deferAndAdvance()}
                    disabled={!selectedAsset || isApplying}
                  >
                    保留して次へ
                  </button>
                </div>
              </section>

              <section className="review-panel">
                <div className="section-heading">
                  <div>
                    <span className="panel-kicker">残り候補</span>
                    <h3>次に見る動画</h3>
                  </div>
                </div>
                <div className="review-queue-list">
                  {assets.slice(0, 8).map((asset, index) => (
                    <button
                      key={asset.id}
                      type="button"
                      className={`review-queue-item ${asset.id === selectedAssetId ? 'active' : ''}`}
                      onClick={() => onSelectAsset(asset.id)}
                    >
                      <strong>{index + 1}. {asset.title}</strong>
                      <span>{asset.sourceName} / {asset.sourceDetail}</span>
                    </button>
                  ))}
                </div>
              </section>
            </div>
          </div>
        ) : (
          <div className="status-card">
            <span className="status-label">レビュー完了</span>
            <strong>未確認の動画はありません</strong>
            <span>新しくスキャンした動画や保留にした動画がここに並びます。</span>
          </div>
        )}
      </article>
    </section>
  )
}
