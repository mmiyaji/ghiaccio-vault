import type { DesktopServiceConfig, DesktopServiceStatus } from '../types'

type Props = {
  config: DesktopServiceConfig
  status: DesktopServiceStatus | null
  submitting: boolean
  onConfigChange: (next: DesktopServiceConfig) => void
  onSave: () => void
  onStart: () => void
  onStop: () => void
  onRestart: () => void
  onOpenBrowser: () => void
  onRefresh: () => void
}

function statusTone(status: DesktopServiceStatus | null) {
  if (!status) return 'neutral'
  if (status.running && status.healthOk && status.webRunning && status.webHealthOk) return 'success'
  if (status.running || status.webRunning) return 'warning'
  return 'neutral'
}

export function ServiceSection({
  config,
  status,
  submitting,
  onConfigChange,
  onSave,
  onStart,
  onStop,
  onRestart,
  onOpenBrowser,
  onRefresh,
}: Props) {
  const running = status?.running || status?.webRunning
  const apiHealthy = !!status?.healthOk
  const webHealthy = !!status?.webHealthOk

  return (
    <section className="service-layout">
      <article className="panel">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">Status</span>
            <h2>Service state</h2>
          </div>
        </div>
        <div className="status-card">
          <span className={`chip-label ${statusTone(status)}`}>
            {running
              ? apiHealthy && webHealthy
                ? 'Running'
                : 'Running (health check failed)'
              : 'Stopped'}
          </span>
          <p className="section-copy">
            {running
              ? 'The controller is active. Use restart after changing ports or LAN access.'
              : 'Services are stopped. Start them here before opening the browser UI.'}
          </p>
          <div className="metric-grid">
            <div className="metric-card">
              <span className="metric-card__label">API</span>
              <strong>{apiHealthy ? 'Healthy' : running ? 'Needs check' : 'Stopped'}</strong>
              <small>Port {status?.apiPort ?? config.apiPort}</small>
            </div>
            <div className="metric-card">
              <span className="metric-card__label">Browser UI</span>
              <strong>{webHealthy ? 'Healthy' : running ? 'Needs check' : 'Stopped'}</strong>
              <small>Port {status?.webPort ?? config.webPort}</small>
            </div>
            <div className="metric-card">
              <span className="metric-card__label">LAN</span>
              <strong>{status?.allowLanAccess ?? config.allowLanAccess ? 'Enabled' : 'Local only'}</strong>
              <small>{status?.allowLanAccess ?? config.allowLanAccess ? 'Other devices can connect' : 'Only this PC can connect'}</small>
            </div>
            <div className="metric-card">
              <span className="metric-card__label">Startup</span>
              <strong>{config.autoLaunchAtLogin ? 'Automatic' : 'Manual'}</strong>
              <small>{config.startHiddenOnLaunch ? 'Starts hidden in tray' : 'Opens controller window'}</small>
            </div>
          </div>
          <div className="kv-table">
            <div className="kv-table__row">
              <span>API URL</span>
              <code>{status?.apiUrl ?? `http://127.0.0.1:${config.apiPort}`}</code>
            </div>
            <div className="kv-table__row">
              <span>Browser URL</span>
              <code>{status?.webUrl ?? `http://127.0.0.1:${config.webPort}`}</code>
            </div>
            <div className="kv-table__row">
              <span>Bind</span>
              <span>{status?.allowLanAccess ?? config.allowLanAccess ? 'All interfaces (LAN enabled)' : 'Localhost only'}</span>
            </div>
            <div className="kv-table__row">
              <span>API process</span>
              <span>{status?.pid ? `PID ${status.pid}` : 'Not running'}</span>
            </div>
            {status?.binaryPath ? (
              <div className="kv-table__row">
                <span>API binary</span>
                <code>{status.binaryPath}</code>
              </div>
            ) : null}
            {status?.webRootPath ? (
              <div className="kv-table__row">
                <span>Web root</span>
                <code>{status.webRootPath}</code>
              </div>
            ) : null}
            {status?.logPath ? (
              <div className="kv-table__row">
                <span>Controller log</span>
                <code>{status.logPath}</code>
              </div>
            ) : null}
            {status?.lastError ? (
              <div className="kv-table__row kv-table__row--error">
                <span>Last error</span>
                <span>{status.lastError}</span>
              </div>
            ) : null}
          </div>
          <div className="sidebar-actions">
            <button type="button" className="button primary" onClick={onStart} disabled={submitting || !!status?.running}>
              Start
            </button>
            <button type="button" className="button secondary" onClick={onRestart} disabled={submitting}>
              Restart
            </button>
            <button type="button" className="button secondary" onClick={onOpenBrowser} disabled={submitting}>
              Open browser
            </button>
            <button type="button" className="button secondary" onClick={onStop} disabled={submitting || !status?.running}>
              Stop
            </button>
            <button type="button" className="button secondary" onClick={onRefresh} disabled={submitting}>
              Refresh
            </button>
          </div>
        </div>
      </article>

      <article className="panel">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">Settings</span>
            <h2>Startup and access settings</h2>
          </div>
        </div>
        <p className="section-copy section-copy--tight">
          Change ports and startup behavior here. Save once after editing. Restart services if you
          changed ports or LAN access.
        </p>
        <div className="form-grid">
          <label>
            <span>API port</span>
            <input
              type="number"
              min={1024}
              max={65535}
              value={config.apiPort}
              onChange={(event) =>
                onConfigChange({
                  ...config,
                  apiPort: Number(event.target.value || 43124),
                })
              }
            />
          </label>
          <label>
            <span>Browser web port</span>
            <input
              type="number"
              min={1024}
              max={65535}
              value={config.webPort}
              onChange={(event) =>
                onConfigChange({
                  ...config,
                  webPort: Number(event.target.value || 1425),
                })
              }
            />
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={config.allowLanAccess}
              onChange={(event) =>
                onConfigChange({
                  ...config,
                  allowLanAccess: event.target.checked,
                })
              }
            />
            <span>Allow access from other devices on the same LAN</span>
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={config.autoLaunchAtLogin}
              onChange={(event) =>
                onConfigChange({
                  ...config,
                  autoLaunchAtLogin: event.target.checked,
                })
              }
            />
            <span>Start controller when Windows starts</span>
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={config.startHiddenOnLaunch}
              onChange={(event) =>
                onConfigChange({
                  ...config,
                  startHiddenOnLaunch: event.target.checked,
                })
              }
            />
            <span>Start hidden in the tray</span>
          </label>
        </div>
        <div className="sidebar-actions">
          <button type="button" className="button primary" onClick={onSave} disabled={submitting}>
            Save settings
          </button>
        </div>
      </article>
    </section>
  )
}
