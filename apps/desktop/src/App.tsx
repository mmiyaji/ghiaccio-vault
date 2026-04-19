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

  return (
    <main className="controller-shell">
      <header className="controller-hero panel">
        <div className="controller-hero__copy">
          <span className="panel-kicker">Desktop Controller</span>
          <h1>Ghiaccio Vault Service Control</h1>
          <p className="controller-hero__lead">
            This app only manages startup settings and the local API/browser services. Library
            browsing, inbox review, and storage operations are handled in the browser UI.
          </p>
        </div>
        <div className="controller-hero__status">
          <span
            className={`chip-label ${
              serviceStatus?.running && serviceStatus?.webRunning
                ? 'success'
                : serviceStatus?.running || serviceStatus?.webRunning
                  ? 'warning'
                  : 'neutral'
            }`}
          >
            {serviceStatus?.running || serviceStatus?.webRunning ? 'Services active' : 'Services stopped'}
          </span>
          <p>{message}</p>
        </div>
      </header>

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
              <h2>Access paths</h2>
            </div>
          </div>
          <div className="info-list">
            <div className="info-row">
              <strong>Local browser UI</strong>
              <code>{connections.localWebUrl}</code>
            </div>
            <div className="info-row">
              <strong>Local API</strong>
              <code>{connections.localApiUrl}</code>
            </div>
            <div className="info-row">
              <strong>LAN browser UI</strong>
              <code>{connections.lanWebUrl ?? 'Disabled'}</code>
            </div>
            <div className="info-row">
              <strong>LAN API</strong>
              <code>{connections.lanApiUrl ?? 'Disabled'}</code>
            </div>
            {serviceStatus?.logPath ? (
              <div className="info-row">
                <strong>Controller log</strong>
                <code>{serviceStatus.logPath}</code>
              </div>
            ) : null}
          </div>
          <p className="section-copy">
            If LAN access is enabled, allow the configured ports through Windows Firewall and use
            this PC&apos;s IP address or hostname from other devices.
          </p>
        </article>

        <article className="panel">
          <div className="section-heading">
            <div>
              <span className="panel-kicker">Scope</span>
              <h2>What this app does</h2>
            </div>
          </div>
          <div className="info-list">
            <div className="info-row">
              <strong>Included</strong>
              <span>Start, stop, restart, ports, LAN access, auto launch, tray start mode</span>
            </div>
            <div className="info-row">
              <strong>Moved out</strong>
              <span>Dashboard, Inbox, Review, Storage maintenance, preset editing</span>
            </div>
            <div className="info-row">
              <strong>Primary workflow</strong>
              <span>Start services here, then work in the browser UI</span>
            </div>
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
