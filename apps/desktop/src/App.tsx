import { useEffect, useMemo, useState } from 'react'
import './App.css'
import { ServiceSection } from './app/sections/ServiceSection'
import {
  type DesktopServiceConfig,
  type DesktopServiceStatus,
  initialDesktopServiceConfig,
} from './app/types'
import { invokeCommand } from './desktopApi'

function connectionRows(status: DesktopServiceStatus | null, config: DesktopServiceConfig) {
  const apiPort = status?.apiPort ?? config.apiPort
  const webPort = status?.webPort ?? config.webPort
  const lanEnabled = status?.allowLanAccess ?? config.allowLanAccess

  return {
    localApiUrl: status?.apiUrl ?? `http://127.0.0.1:${apiPort}`,
    localWebUrl: status?.webUrl ?? `http://127.0.0.1:${webPort}`,
    lanApiUrl: lanEnabled ? `http://<this-pc-ip>:${apiPort}` : null,
    lanWebUrl: lanEnabled ? `http://<this-pc-ip>:${webPort}` : null,
  }
}

export default function App() {
  const [serviceConfig, setServiceConfig] = useState<DesktopServiceConfig>(initialDesktopServiceConfig)
  const [serviceStatus, setServiceStatus] = useState<DesktopServiceStatus | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [message, setMessage] = useState('Desktop controller is ready.')
  const [configDirty, setConfigDirty] = useState(false)

  async function refreshServiceState(options?: { overwriteConfig?: boolean }) {
    const [configResult, statusResult] = await Promise.allSettled([
      invokeCommand<DesktopServiceConfig>('desktop_service_configuration'),
      invokeCommand<DesktopServiceStatus>('desktop_service_status'),
    ])

    const errors: string[] = []

    if (configResult.status === 'fulfilled') {
      if (options?.overwriteConfig || !configDirty) {
        setServiceConfig(configResult.value)
        setConfigDirty(false)
      }
    } else {
      errors.push(`desktop_service_configuration: ${String(configResult.reason)}`)
    }

    if (statusResult.status === 'fulfilled') {
      setServiceStatus(statusResult.value)
    } else {
      errors.push(`desktop_service_status: ${String(statusResult.reason)}`)
    }

    setLoadError(errors.length > 0 ? errors.join('\n') : null)
  }

  useEffect(() => {
    void refreshServiceState({ overwriteConfig: true })
    const timer = window.setInterval(() => {
      void refreshServiceState()
    }, 3000)
    return () => window.clearInterval(timer)
  }, [configDirty])

  async function runCommand(command: string, successMessage?: string) {
    setSubmitting(true)
    setLoadError(null)
    try {
      const result = await invokeCommand<{ message: string }>(command)
      setMessage(successMessage ?? result.message)
      await refreshServiceState()
    } catch (error) {
      setLoadError(String(error))
    } finally {
      setSubmitting(false)
    }
  }

  async function saveSettings() {
    setSubmitting(true)
    setLoadError(null)
    try {
      const result = await invokeCommand<{ message: string }>('save_desktop_service_configuration', {
        input: serviceConfig,
      })
      setMessage(result.message)
      setConfigDirty(false)
      await refreshServiceState({ overwriteConfig: true })
    } catch (error) {
      setLoadError(String(error))
    } finally {
      setSubmitting(false)
    }
  }

  const connections = useMemo(
    () => connectionRows(serviceStatus, serviceConfig),
    [serviceConfig, serviceStatus],
  )
  const servicesRunning = !!(serviceStatus?.running || serviceStatus?.webRunning)
  const statusHeadline =
    serviceStatus?.running && serviceStatus?.healthOk && serviceStatus?.webRunning && serviceStatus?.webHealthOk
      ? 'Services are running normally.'
      : servicesRunning
        ? 'Services are running, but one or more health checks need attention.'
        : 'Services are currently stopped.'

  return (
    <main className="controller-shell">
      <header className="controller-header">
        <div>
          <p className="panel-kicker">Desktop Controller</p>
          <h1>Ghiaccio Vault Service Control</h1>
          <p className="controller-header__lead">
            Use this app only for startup settings, LAN access, and service control. Actual library
            work stays in the browser UI.
          </p>
        </div>
      </header>

      <section className="status-banner panel">
        <div className="status-banner__main">
          <span
            className={`chip-label ${
              serviceStatus?.running && serviceStatus?.webRunning
                ? 'success'
                : serviceStatus?.running || serviceStatus?.webRunning
                  ? 'warning'
                  : 'neutral'
            }`}
          >
            {servicesRunning ? 'Services active' : 'Services stopped'}
          </span>
          <div className="status-banner__copy">
            <strong>{statusHeadline}</strong>
            <p>{message}</p>
          </div>
        </div>
        <div className="status-banner__actions">
          <button
            type="button"
            className="button primary"
            onClick={() => void runCommand('start_desktop_service')}
            disabled={submitting || !!serviceStatus?.running}
          >
            Start services
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => void runCommand('restart_desktop_service')}
            disabled={submitting}
          >
            Restart
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => void runCommand('open_desktop_service_browser', 'Opened browser UI')}
            disabled={submitting}
          >
            Open browser UI
          </button>
        </div>
      </section>

      <section className="summary-strip">
        <article className="summary-tile">
          <span className="summary-tile__label">Browser UI</span>
          <strong>{serviceStatus?.webHealthOk ? 'Ready' : servicesRunning ? 'Check' : 'Stopped'}</strong>
          <code>{connections.localWebUrl}</code>
        </article>
        <article className="summary-tile">
          <span className="summary-tile__label">API</span>
          <strong>{serviceStatus?.healthOk ? 'Ready' : servicesRunning ? 'Check' : 'Stopped'}</strong>
          <code>{connections.localApiUrl}</code>
        </article>
        <article className="summary-tile">
          <span className="summary-tile__label">LAN access</span>
          <strong>{serviceStatus?.allowLanAccess ?? serviceConfig.allowLanAccess ? 'Enabled' : 'Disabled'}</strong>
          <span>{connections.lanWebUrl ?? 'Turn on LAN access in settings'}</span>
        </article>
        <article className="summary-tile">
          <span className="summary-tile__label">Startup mode</span>
          <strong>{serviceConfig.autoLaunchAtLogin ? 'Automatic' : 'Manual'}</strong>
          <span>{serviceConfig.startHiddenOnLaunch ? 'Starts hidden in tray' : 'Opens controller window'}</span>
        </article>
      </section>

      <section className="controller-grid">
        <ServiceSection
          config={serviceConfig}
          status={serviceStatus}
          submitting={submitting}
          onConfigChange={(next) => {
            setServiceConfig(next)
            setConfigDirty(true)
          }}
          onSave={saveSettings}
          onStart={() => void runCommand('start_desktop_service')}
          onStop={() => void runCommand('stop_desktop_service')}
          onRestart={() => void runCommand('restart_desktop_service')}
          onOpenBrowser={() => void runCommand('open_desktop_service_browser', 'Opened browser UI')}
          onRefresh={() => void refreshServiceState({ overwriteConfig: true })}
        />

        <article className="panel">
          <div className="section-heading">
            <div>
              <span className="panel-kicker">Connect</span>
              <h2>Access and sharing guide</h2>
            </div>
          </div>
          <div className="step-list">
            <div className="step-item">
              <strong>1. Local use on this PC</strong>
              <span>Open the browser UI with the local URL below.</span>
              <code>{connections.localWebUrl}</code>
            </div>
            <div className="step-item">
              <strong>2. Allow LAN access if needed</strong>
              <span>Turn on LAN access, save settings, then restart services.</span>
              <code>{connections.lanWebUrl ?? 'Disabled until LAN access is enabled'}</code>
            </div>
            <div className="step-item">
              <strong>3. Check firewall if another device cannot connect</strong>
              <span>Allow the browser and API ports through Windows Firewall.</span>
              <code>{`Web ${serviceConfig.webPort} / API ${serviceConfig.apiPort}`}</code>
            </div>
          </div>
        </article>

        <article className="panel">
          <div className="section-heading">
            <div>
              <span className="panel-kicker">Notes</span>
              <h2>Controller scope</h2>
            </div>
          </div>
          <div className="info-list">
            <div className="info-row">
              <strong>This controller handles</strong>
              <span>Service start and stop, ports, LAN exposure, auto launch, and tray launch mode.</span>
            </div>
            <div className="info-row">
              <strong>Operational work happens elsewhere</strong>
              <span>Inbox, review, storage maintenance, analytics, and profile work stay in the browser UI.</span>
            </div>
            {serviceStatus?.logPath ? (
              <div className="info-row">
                <strong>Troubleshooting log</strong>
                <code>{serviceStatus.logPath}</code>
              </div>
            ) : null}
          </div>
        </article>

        {loadError ? (
          <article className="panel panel-error">
            <div className="section-heading">
              <div>
                <span className="panel-kicker">Error</span>
                <h2>Controller state could not be loaded cleanly</h2>
              </div>
            </div>
            <pre className="error-block">{loadError}</pre>
          </article>
        ) : null}
      </section>
    </main>
  )
}
