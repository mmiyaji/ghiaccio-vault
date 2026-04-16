import { availabilityLabel, scanModeLabel } from '../labels'
import type { DashboardData } from '../types'

type Props = {
  dashboard: DashboardData
}

function statusClass(status: string | undefined) {
  if (status === 'Online') return 'success'
  if (status === 'Disconnected') return 'warning'
  return 'neutral'
}

export function DashboardSection({ dashboard }: Props) {
  return (
    <>
      <section className="hero-panel">
        <div className="section-heading">
          <div>
            <p className="panel-kicker">概要</p>
            <h2>未整理動画と整理キューの現在地</h2>
          </div>
        </div>
        <div className="notification-banner">
          <div>
            <strong>取り込み元と保存先の状態を先に確認します。</strong>
            <p>一時切断のある外付け HDD や NAS は整理前に検知し、対象から外して安全に進めます。</p>
          </div>
          <span className="chip-label neutral">運用中</span>
        </div>
        <div className="summary-grid">
          <div className="summary-card">
            <span className="summary-label">取り込み元</span>
            <strong>{dashboard.watchSources.length}</strong>
            <p>未整理一覧に入る取り込みフォルダ数です。</p>
          </div>
          <div className="summary-card">
            <span className="summary-label">整理先</span>
            <strong>{dashboard.storageTargets.length}</strong>
            <p>整理済みライブラリとお気に入り保管先の数です。</p>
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
                <tr>
                  <th>名称</th>
                  <th>パス</th>
                  <th>方式</th>
                  <th>状態</th>
                  <th>補足</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.watchSources.map((source) => (
                  <tr key={source.path}>
                    <th>{source.name}</th>
                    <td>
                      <code>{source.path}</code>
                    </td>
                    <td>{scanModeLabel(source.mode)}</td>
                    <td>
                      <span className={`chip-label ${statusClass(source.status)}`}>
                        {availabilityLabel(source.status)}
                      </span>
                    </td>
                    <td>{source.note ?? source.assets}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>

        <article className="panel">
          <div className="section-heading">
            <div>
              <span className="panel-kicker">シーン確認</span>
              <h2>代表サムネイル候補の時間帯</h2>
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

        <article className="panel wide">
          <div className="section-heading">
            <div>
              <span className="panel-kicker">整理先</span>
              <h2>保存先の現在状態</h2>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>用途</th>
                  <th>方針</th>
                  <th>状態</th>
                  <th>パス</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.storageTargets.map((target) => (
                  <tr key={target.id}>
                    <th>{target.name}</th>
                    <td>{target.note}</td>
                    <td>{target.policy}</td>
                    <td>
                      <div className="table-status-stack">
                        <span className={`chip-label ${statusClass(target.status)}`}>
                          {availabilityLabel(target.status ?? 'Unknown')}
                        </span>
                        {target.statusNote ? <small>{target.statusNote}</small> : null}
                      </div>
                    </td>
                    <td>
                      <code>{target.path}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      </section>
    </>
  )
}
