import { availabilityLabel, scanModeLabel } from '../labels'
import type { DashboardData } from '../types'

type Props = {
  dashboard: DashboardData
}

export function DashboardSection({ dashboard }: Props) {
  return (
    <>
      <section className="hero-panel">
        <div className="section-heading">
          <div>
            <p className="panel-kicker">状況</p>
            <h2>未整理一覧と整理キューの現在地</h2>
          </div>
        </div>
        <div className="notification-banner">
          <div>
            <strong>先にキューへ積み、その後に実行します。</strong>
            <p>確認してから整理する流れを維持し、誤移動や誤複製を避けます。</p>
          </div>
          <span className="chip-label neutral">設計確認中</span>
        </div>
        <div className="summary-grid">
          <div className="summary-card">
            <span className="summary-label">取り込み元</span>
            <strong>{dashboard.watchSources.length}</strong>
            <p>複数の取り込みフォルダを一つの未整理一覧として扱います。</p>
          </div>
          <div className="summary-card">
            <span className="summary-label">整理先</span>
            <strong>{dashboard.storageTargets.length}</strong>
            <p>整理済み保管とお気に入り控えの行き先を分けて運用します。</p>
          </div>
          <div className="summary-card">
            <span className="summary-label">キュー中ジョブ</span>
            <strong>{dashboard.jobSummary.queued}</strong>
            <p>running {dashboard.jobSummary.running} / failed {dashboard.jobSummary.failed}</p>
          </div>
        </div>
      </section>

      <section className="grid">
        <article className="panel">
          <div className="section-heading">
            <div>
              <span className="panel-kicker">取り込み元</span>
              <h2>未整理一覧に入ってくる保管場所</h2>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>名称</th><th>パス</th><th>方式</th><th>状態</th><th>備考</th></tr>
              </thead>
              <tbody>
                {dashboard.watchSources.map((source) => (
                  <tr key={source.path}>
                    <th>{source.name}</th>
                    <td><code>{source.path}</code></td>
                    <td>{scanModeLabel(source.mode)}</td>
                    <td><span className={`chip-label ${source.status === 'Online' ? 'success' : 'warning'}`}>{availabilityLabel(source.status)}</span></td>
                    <td>{source.assets}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>

        <article className="panel">
          <div className="section-heading">
            <div>
              <span className="panel-kicker">シーンサムネイル</span>
              <h2>代表確認用の時刻フレーム</h2>
            </div>
          </div>
          <div className="scene-strip">
            {dashboard.sceneFrames.map((frame, index) => (
              <div key={frame} className={`scene-frame ${index === 2 ? 'selected' : ''}`}>
                <span>{frame}</span>
              </div>
            ))}
          </div>
        </article>
      </section>
    </>
  )
}
