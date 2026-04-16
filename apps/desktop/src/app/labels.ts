export function roleLabel(role: string) {
  switch (role) {
    case 'InboxSource':
      return '取り込み元'
    case 'Library':
      return '整理先ライブラリ'
    case 'FavoritesBackup':
      return 'お気に入り別保管'
    case 'Archive':
      return '長期保管'
    default:
      return role
  }
}

export function storageTypeLabel(storageType: string) {
  switch (storageType) {
    case 'Local':
      return 'PC 内蔵'
    case 'External':
      return '外付け'
    case 'Network':
      return 'NAS / ネットワーク'
    default:
      return storageType
  }
}

export function availabilityLabel(availability: string) {
  switch (availability) {
    case 'Online':
      return '利用可能'
    case 'Offline':
      return 'オフライン'
    case 'Disconnected':
      return '一時切断'
    case 'Unknown':
      return '未確認'
    default:
      return availability
  }
}

export function areaLabel(area: string) {
  switch (area) {
    case 'Inbox':
      return '未整理'
    case 'Organized':
      return '整理済み'
    default:
      return area
  }
}

export function scanModeLabel(scanMode: string) {
  switch (scanMode) {
    case 'Watch':
      return '常時監視'
    case 'Scheduled':
      return '定期スキャン'
    case 'Manual':
      return '手動スキャン'
    default:
      return scanMode
  }
}

export function scanModeHelp(scanMode: string) {
  switch (scanMode) {
    case 'Watch':
      return '新しいファイルを見つけた時点で取り込み対象として記録します。'
    case 'Scheduled':
      return '一定間隔でまとめて確認したいフォルダ向けです。'
    case 'Manual':
      return '必要な時だけ手動で確認したい共有フォルダ向けです。'
    default:
      return scanMode
  }
}

export function reviewStatusLabel(reviewStatus: string) {
  switch (reviewStatus) {
    case 'New':
      return '未確認'
    case 'Triaged':
      return '候補作成済み'
    case 'Organized':
      return '整理済み'
    case 'Deferred':
      return '保留'
    default:
      return reviewStatus
  }
}

export function retentionLabel(retentionClass: string) {
  switch (retentionClass) {
    case 'Normal':
      return '通常'
    case 'Favorite':
      return 'お気に入り'
    case 'Archive':
      return '長期保管'
    default:
      return retentionClass
  }
}

export function durationToSeconds(duration: string) {
  const parts = duration.split(':').map((value) => Number(value))
  if (parts.length !== 2 || parts.some(Number.isNaN)) {
    return 0
  }
  return parts[0] * 60 + parts[1]
}

export function formatSecondsAsTimestamp(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safeSeconds / 3600)
  const minutes = Math.floor((safeSeconds % 3600) / 60)
  const seconds = safeSeconds % 60

  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function formatMillisecondsAsTimestamp(totalMilliseconds: number | null | undefined) {
  if (totalMilliseconds == null) {
    return '未設定'
  }
  return formatSecondsAsTimestamp(totalMilliseconds / 1000)
}
