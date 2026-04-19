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
  return (
    <section className="grid configuration-grid">
      <article className="panel">
        <div className="section-heading">
          <div>
            <span className="panel-kicker">Service</span>
            <h2>Local API controller</h2>
          </div>
        </div>
        <div className="status-card">
          <span className={`chip-label ${statusTone(status)}`}>
            {status?.running || status?.webRunning
              ? status?.healthOk && status?.webHealthOk
                ? 'Running'
                : 'Running (health check failed)'
              : 'Stopped'}
          </span>
          <div className="status-meta">
            <strong>API</strong>
            <span>Port: {status?.apiPort ?? config.apiPort}</span>
            <span>URL: {status?.apiUrl ?? `http://127.0.0.1:${config.apiPort}`}</span>
            <span>Bind: {status?.allowLanAccess ?? config.allowLanAccess ? 'All interfaces (LAN enabled)' : 'Localhost only'}</span>
            {status?.pid ? <span>PID: {status.pid}</span> : null}
            {status?.binaryPath ? <code>{status.binaryPath}</code> : null}
            <strong>Web</strong>
            <span>Port: {status?.webPort ?? config.webPort}</span>
            <span>URL: {status?.webUrl ?? `http://127.0.0.1:${config.webPort}`}</span>
            {status?.webRootPath ? <code>{status.webRootPath}</code> : null}
            {status?.logPath ? <code>{status.logPath}</code> : null}
            {status?.lastError ? <span>{status.lastError}</span> : null}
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
            <h2>Controller settings</h2>
          </div>
        </div>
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
        <p className="section-copy">
          When LAN access is enabled, other devices can open this PC&apos;s IP address or hostname with the configured ports.
        </p>
        <div className="sidebar-actions">
          <button type="button" className="button primary" onClick={onSave} disabled={submitting}>
            Save settings
          </button>
        </div>
      </article>
    </section>
  )
}
