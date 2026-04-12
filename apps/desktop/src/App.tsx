import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import './App.css'

type BootstrapState = {
  databasePath: string
  inboxModel: string
  status: string
}

const watchSources = [
  {
    name: 'NAS Incoming',
    path: '\\\\nas\\videos\\incoming',
    mode: 'Scheduled scan',
    status: 'Online',
  },
  {
    name: 'Capture SSD',
    path: 'D:\\capture\\drop',
    mode: 'File watch',
    status: 'Online',
  },
  {
    name: 'Archive USB',
    path: 'F:\\camera-dump',
    mode: 'Manual',
    status: 'Offline safe',
  },
]

const storageTargets = [
  {
    name: 'Library',
    note: 'Primary organized storage',
    path: 'E:\\vault\\library\\{category}\\{yyyy}\\{mm}',
  },
  {
    name: 'Favorites Mirror',
    note: 'Copy-only protected storage',
    path: 'G:\\vault-favorites\\{yyyy}\\{mm}',
  },
]

const presets = [
  {
    name: 'Sort by shoot date',
    action: 'Move',
    result: '{yyyy}/{mm}/{dd}',
  },
  {
    name: 'Keep favorite copy',
    action: 'Move + Copy',
    result: 'Library + Favorites Mirror',
  },
  {
    name: 'Inbox hold',
    action: 'Tag only',
    result: 'Deferred review',
  },
]

const sceneFrames = ['00:24', '00:48', '01:12', '01:36', '02:00', '02:24']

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
        <h1>Logical inbox, many storages, one triage surface.</h1>
        <p className="lead">
          This first screen is the operator view for a storage-aware organizer:
          many watch folders feed one inbox, every video can keep backup copies,
          and sorting rules land assets into structured library paths.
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
        <div className="hero-actions">
          <button type="button" className="button primary">
            Add watch folder
          </button>
          <button type="button" className="button secondary">
            Open library rules
          </button>
        </div>
      </section>

      <section className="grid">
        <article className="panel accent">
          <span className="panel-kicker">Watch Sources</span>
          <h2>Logical inbox across local disks and NAS</h2>
          <p className="panel-copy">
            Inbox is not a single folder. It is a merged review queue sourced
            from many watch folders with different scan policies.
          </p>
          <div className="source-list">
            {watchSources.map((source) => (
              <div key={source.path} className="source-row">
                <div>
                  <strong>{source.name}</strong>
                  <p>{source.path}</p>
                </div>
                <div className="source-meta">
                  <span>{source.mode}</span>
                  <span>{source.status}</span>
                </div>
              </div>
            ))}
          </div>
        </article>
        <article className="panel warm">
          <span className="panel-kicker">Storage Strategy</span>
          <h2>Structured targets and protected copies</h2>
          <p className="panel-copy">
            Organized storage uses path templates. Favorites can keep an extra
            copy in separate backup storage instead of sharing the same disk.
          </p>
          <div className="target-stack">
            {storageTargets.map((target) => (
              <div key={target.name} className="target-card">
                <strong>{target.name}</strong>
                <span>{target.note}</span>
                <code>{target.path}</code>
              </div>
            ))}
          </div>
        </article>
        <article className="panel">
          <span className="panel-kicker">Preset Console</span>
          <h2>Single-action sort decisions</h2>
          <div className="preset-list">
            {presets.map((preset) => (
              <div key={preset.name} className="preset-row">
                <div>
                  <strong>{preset.name}</strong>
                  <p>{preset.result}</p>
                </div>
                <span className="pill">{preset.action}</span>
              </div>
            ))}
          </div>
        </article>
        <article className="panel">
          <span className="panel-kicker">Scene Preview</span>
          <h2>Representative frames before a move</h2>
          <p className="panel-copy">
            Scene thumbnails reduce false moves when title cards or black frames
            make a single poster image unreliable.
          </p>
          <div className="scene-strip">
            {sceneFrames.map((frame, index) => (
              <div key={frame} className={`scene-frame ${index === 2 ? 'selected' : ''}`}>
                <span>{frame}</span>
              </div>
            ))}
          </div>
        </article>
        <article className="panel wide">
          <span className="panel-kicker">First Run</span>
          <div className="roadmap">
            <div>
              <h3>1. Register storage</h3>
              <p>Add NAS shares, local drop folders, and backup targets as named storage roots.</p>
            </div>
            <div>
              <h3>2. Define watch folders</h3>
              <p>Choose whether each source is watched, scanned on schedule, or manual only.</p>
            </div>
            <div>
              <h3>3. Sort with presets</h3>
              <p>Move into dated library paths, or create a favorite mirror copy at the same time.</p>
            </div>
          </div>
        </article>
      </section>
    </main>
  )
}

export default App
