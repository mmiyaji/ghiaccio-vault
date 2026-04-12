import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import './App.css'

type BootstrapState = {
  databasePath: string
  inboxModel: string
  status: string
}

function App() {
  const [summary, setSummary] = useState('Connecting to desktop shell...')
  const [bootstrap, setBootstrap] = useState<BootstrapState | null>(null)

  useEffect(() => {
    let active = true

    invoke<string>('app_summary')
      .then((message) => {
        if (active) {
          setSummary(message)
        }
      })
      .catch(() => {
        if (active) {
          setSummary('Web preview mode active. Tauri commands become available in desktop mode.')
        }
      })

    invoke<BootstrapState>('bootstrap_storage_state')
      .then((state) => {
        if (active) {
          setBootstrap(state)
        }
      })
      .catch(() => {
        if (active) {
          setBootstrap(null)
        }
      })

    return () => {
      active = false
    }
  }, [])

  return (
    <main className="app-shell">
      <section className="hero-panel">
        <p className="eyebrow">Ghiaccio Vault</p>
        <h1>Video inbox first. Organization second. Both in one desktop shell.</h1>
        <p className="lead">
          The first milestone combines a Rust core, a Tauri desktop shell, and
          a fast triage surface for sorting unorganized footage into a clean
          library.
        </p>
        <div className="status-card">
          <span className="status-label">Desktop status</span>
          <strong>{summary}</strong>
          {bootstrap ? (
            <div className="status-meta">
              <span>{bootstrap.status}</span>
              <code>{bootstrap.databasePath}</code>
              <span>{bootstrap.inboxModel}</span>
            </div>
          ) : null}
        </div>
      </section>

      <section className="grid">
        <article className="panel accent">
          <span className="panel-kicker">Inbox</span>
          <h2>Unsorted videos arrive here</h2>
          <p>
            Scan storage, extract thumbnails and metadata, and keep every new
            asset in a separate staging area before it is moved.
          </p>
        </article>
        <article className="panel">
          <span className="panel-kicker">Organizer</span>
          <h2>Fast folder decisions</h2>
          <p>
            Presets, keyboard shortcuts, and repeatable move rules will drive a
            quick review workflow instead of a heavy asset manager.
          </p>
        </article>
        <article className="panel wide">
          <span className="panel-kicker">Roadmap</span>
          <div className="roadmap">
            <div>
              <h3>1. Core indexing</h3>
              <p>FFmpeg probing, SQLite persistence, and durable job tracking.</p>
            </div>
            <div>
              <h3>2. Triage UI</h3>
              <p>Thumbnail grid, metadata sidebar, and single-action sorting.</p>
            </div>
            <div>
              <h3>3. LAN view</h3>
              <p>Read-focused web interface backed by the same Rust domain model.</p>
            </div>
          </div>
        </article>
      </section>
    </main>
  )
}

export default App
