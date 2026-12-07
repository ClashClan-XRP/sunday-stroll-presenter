import React, { useState, useEffect, useRef, useCallback } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { parse } from 'pptxtojson'
import { loadArchive, savePresentation, getPresentation, deletePresentation, newId, encodePortable, decodePortable, seedFromServer, fetchServerSession, exportSessionJson, lastServerSave } from './lib/store'
import { uploadErrorMessage, friendlyError } from './lib/uploadError'
import { detectFormat, unsupportedMessage, ACCEPT } from './lib/importFile'
import { fallbackSlides } from './lib/pptxFallback'
import { importFromLink, listServerDecks, fetchServerDeck, makeDefault, ownsDeck, deleteServerDeck, API_BASE } from './lib/api'
import { startLiveHost, startLiveList, startLiveRemote, newLiveId } from './lib/live'
import { generateDevotionals, detectTheme, DAYS, BOOKS, VERSIONS, formatRef, passageUrl, dayDate, scriptureLabel } from './lib/devotionals'
import { downloadPptx, downloadDevotionals } from './lib/exporters'
import { SlideStage } from './SlideStage'
import { compress, decompress, publishOnline, fetchOnline, keepAlive, deleteOnline, onlineStatus, KEEP_DAYS } from './lib/publish'
import { importSlides } from './lib/pptxImport'
import { newPairCode, normalizeCode, formatCode, validCode, CODE_LEN, startHost, startRemote, lightSlide } from './lib/remote'
import { bindFullscreenChange, exitFullscreen, fullscreenElement, requestFullscreen } from './lib/fullscreen'

// ---------- helpers ----------
const htmlToText = html => {
  if (!html) return ''
  const doc = new DOMParser().parseFromString(html.replace(/<\/p>/gi, '</p>\n').replace(/<br\s*\/?>/gi, '\n'), 'text/html')
  return (doc.body.textContent || '').replace(/\u00a0/g, ' ').split('\n').map(l => l.trim()).filter(Boolean).join('\n')
}

// Each function has its own page (and Home Screen icon): / hub, presenter.html, remote.html, qr.html.
// Old links (?session=…, ?remote=CODE, ?b=…) keep working on any of them.
const ICON = p => `${import.meta.env.VITE_ICON_BASE || ''}icons/${p}`
const PAGE_OF = { hub: '', home: 'presenter.html', 'remote-list': 'remote.html', qr: 'qr.html' }
const pageMode = (path = window.location.pathname) => {
  if (/\/presenter(\.html)?$/.test(path)) return 'home'
  if (/\/remote(\.html)?$/.test(path)) return 'remote-list'
  if (/\/qr(\.html)?$/.test(path)) return 'qr'
  if (/\/bulletin(\.html)?$/.test(path)) return 'qr'
  return 'hub'
}
const readUrl = () => {
  const q = new URLSearchParams(window.location.search)
  if (q.has('remote')) return { mode: 'remote', code: normalizeCode(q.get('remote')) }
  if (q.get('live')) return { mode: 'live-remote', liveId: q.get('live') }
  if (q.get('b')) { const [id, f] = q.get('b').split('.'); return { mode: 'bulletin', session: id, f: f || null, a: null, h: window.location.hash } }
  return { session: q.get('session'), mode: q.get('mode') || (q.get('session') ? 'present' : pageMode()), what: q.get('what'), day: q.get('day'), noprint: q.get('noprint'), a: q.get('a'), f: q.get('f'), h: window.location.hash }
}

// Drop a view entry filename so links made while that page is open stay on the
// site root. Existing ?session / ?remote / ?b URLs keep working.
const base = () => {
  const path = window.location.pathname.replace(/\/(?:index|presenter|remote|bulletin|qr)(?:\.html)?$/, '/')
  return `${window.location.origin}${path}`
}
const DEFAULT_TITLE = 'Sunday Stroll Through The Week - Camp Carroll'
export const TITLES = { hub: 'Sunday Stroll', presenter: 'Presenter - Sunday Stroll', remote: 'Remote - Sunday Stroll', qr: 'Devotional QR - Sunday Stroll', bulletin: 'Devotionals - Sunday Stroll' }
export function documentTitle(route = readUrl(), path = window.location.pathname) {
  const q = new URLSearchParams(window.location.search)
  if (q.has('b') || route?.mode === 'bulletin' || route?.mode === 'devotionals') return TITLES.bulletin
  if (route?.mode === 'remote' || route?.mode === 'live-remote' || route?.mode === 'remote-list') return TITLES.remote
  if (route?.mode === 'qr') return TITLES.qr
  if (['present', 'edit', 'home'].includes(route?.mode)) return TITLES.presenter
  if (route?.mode === 'hub') return TITLES.hub
  return DEFAULT_TITLE
}
// The audience QR opens the all-week bulletin. (Live slide sync is deferred - see README.)
// Short audience links keep the QR small: ?b=ID (hosted) or ?b=ID.FINGERPRINT (online copy). Old ?session=…&mode=bulletin links still work.
export const bulletinUrlFor = (id, f) => `${base()}?b=${id}${f ? `.${f}` : ''}`
const nextSunday = () => { const d = new Date(); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); return d.toISOString().slice(0, 10) }

function Header({ children, nav, viewer }) {
  return (
    <header className="header no-print">
      <div className="logo" style={{ cursor: viewer ? 'default' : 'pointer' }} onClick={() => { if (!viewer) nav({ mode: 'hub' }) }}>
        <div className="logo-icon">P</div>
        Sunday Stroll Through The Week - Camp Carroll
      </div>
      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>{children}</div>
    </header>
  )
}

// Sermon title = the main heading for the title slide and bulletin (falls back to the title slide's subtitle).
export const sermonTitleOf = pres => pres?.sermonTitle || (pres?.slides?.[0]?.body || '').split('\n').find(l => l.trim()) || pres?.theme || pres?.title || ''

function useRevealChrome() {
  const [on, setOn] = useState(false)
  const timer = useRef(null)
  const reveal = useCallback(() => {
    setOn(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOn(false), 3000)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return [on, reveal]
}
const clockText = ms => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

// ---------- App ----------
function App() {
  const [route, setRoute] = useState(readUrl())
  useEffect(() => { document.title = documentTitle(route) }, [route])
  const nav = useCallback(params => {
    const q = new URLSearchParams()
    const page = params.mode in PAGE_OF ? PAGE_OF[params.mode] : null
    Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && !(k === 'mode' && page !== null)) q.set(k, v) })
    const qs = q.toString()
    const path = page !== null ? `${base().replace(/^https?:\/\/[^/]+/, '')}${page}` : window.location.pathname
    window.history.pushState({}, '', `${path}${qs ? `?${qs}` : ''}`)
    setRoute(readUrl())
    window.scrollTo?.(0, 0)
  }, [])
  useEffect(() => {
    // popstate (back/forward) and hashchange (a share link pasted into the same tab) both re-read the URL
    const onPop = () => setRoute(readUrl())
    window.addEventListener('popstate', onPop)
    window.addEventListener('hashchange', onPop)
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('hashchange', onPop) }
  }, [])

  const [ready, setReady] = useState(false)
  // Keep-alive for bulletins published from this browser: re-post to the relays every 20 minutes while it's open.
  useEffect(() => {
    if (['bulletin', 'devotionals', 'print', 'remote', 'live-remote', 'remote-list', 'hub', 'qr'].includes(route.mode)) return
    const run = () => keepAlive().catch(() => {})
    const t = setTimeout(run, 4000), iv = setInterval(run, 20 * 60 * 1000)
    return () => { clearTimeout(t); clearInterval(iv) }
  }, [route.mode])
  // Seed the presenter archive from the hosted copies only on presenter pages. Bulletin / print / remote viewers
  // never get the archive copied into their browser, so a congregant's home page shows no Edit/Delete.
  const { mode, session } = route
  useEffect(() => {
    const viewerPage = ['bulletin', 'devotionals', 'print', 'remote', 'live-remote', 'remote-list'].includes(mode)
    if (viewerPage && !loadArchive().length) localStorage.setItem('ssp_viewer_v1', '1')
    setReady(true)
  }, [mode])

  if (!ready) return <div className="app"><main className="main"><p className="muted">Loading…</p></main></div>
  if (mode === 'bulletin' || mode === 'devotionals') return <Bulletin key={`${session}${route.h}${route.a}${route.f}`} id={session} who={{ a: route.a, f: route.f }} nav={nav} />
  if (mode === 'print') return <PrintView key={`${session}${route.h}`} route={route} />
  if (mode === 'remote') return <RemoteControl code={route.code} />
  if (mode === 'live-remote') return <RemoteControl key={route.liveId} liveId={route.liveId} nav={nav} />
  if (mode === 'remote-list') return <LiveRemoteList nav={nav} />
  if (mode === 'qr') return <QrPage nav={nav} />
  if (mode === 'edit') return <DeckGate key={session} id={session} nav={nav}><Editor id={session} nav={nav} /></DeckGate>
  if (mode === 'present') return <DeckGate key={session} id={session} nav={nav}><Presenter id={session} nav={nav} /></DeckGate>
  if (mode === 'hub') return <Hub nav={nav} />
  return <Home nav={nav} />
}

// A deck that isn't on this device yet (picked from the server list, or opened on a new laptop) is fetched first.
function DeckGate({ id, nav, children }) {
  const [state, setState] = useState(() => (getPresentation(id) ? 'ok' : 'loading'))
  useEffect(() => {
    if (state !== 'loading') return
    let live = true
    fetchServerDeck(id).catch(() => null).then(async d => {
      if (d) return d
      await seedFromServer() // static copy (GitHub Pages / offline fallback)
      return getPresentation(id)
    }).then(d => { if (live) setState(d ? 'ok' : 'missing') })
    return () => { live = false }
  }, [id, state])
  if (state === 'loading') return <div className="app"><main className="main"><p className="muted">Loading presentation…</p></main></div>
  if (state === 'missing') return <NotFound nav={nav} msg="That presentation isn't on this device or the server." />
  return children
}

const presenterName = () => localStorage.getItem('ssp_presenter_name') || ''

// Turns any accepted file (or a Google link) into slides. Throws friendly errors for files we can't use.
async function slidesFromBuffer(buffer, name, onProgress) {
  const fmt = detectFormat(buffer, name)
  if (fmt.kind === 'shortcut') {
    onProgress?.('Fetching the Google file this shortcut points to…')
    const got = await importFromLink(fmt.url, 'pptx')
    return { ...(await slidesFromBuffer(got.buffer, `${got.title || 'Google file'}.${got.kind}`, onProgress)), title: got.title }
  }
  if (fmt.kind === 'pdf') {
    const { pdfToSlides } = await import('./lib/pdfImport')
    const slides = await pdfToSlides(buffer, (n, of) => onProgress?.(`Reading PDF page ${n} of ${of}…`))
    if (!slides.length) throw friendlyError('That PDF has no pages.')
    return { slides, format: 'pdf' }
  }
  if (fmt.kind === 'pptx') {
    try {
      const result = await parse(buffer, { imageMode: 'base64', videoMode: 'none', audioMode: 'none' })
      if (!result?.slides?.length) throw new Error('no slides found')
      return { slides: await importSlides(result, htmlToText), format: 'pptx' }
    } catch (err) {
      console.warn('Full PPTX import failed, keeping text and notes only:', err)
      const slides = await fallbackSlides(buffer).catch(() => [])
      if (slides.length) return { slides, format: 'pptx', textOnly: true, warning: `Some slide designs couldn't be read (${err.message}), so this deck was imported as text and notes only.` }
      throw err
    }
  }
  throw friendlyError(unsupportedMessage(fmt.kind, name || 'This file'))
}

function Home({ nav }) {
  const [archive, setArchive] = useState(loadArchive())
  const [server, setServer] = useState({ decks: [], defaultId: null, defaultClaimable: false, status: 'loading' })
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const [link, setLink] = useState('')
  const [linkFormat, setLinkFormat] = useState('pptx')
  const [makeDef, setMakeDef] = useState(true)
  const fileRef = useRef(null)

  const refresh = useCallback(() => {
    listServerDecks().then(d => setServer({ ...d, status: 'ok' })).catch(() => {
      setServer(s => ({ ...s, status: 'offline' }))
      seedFromServer().then(() => setArchive(loadArchive()))
    })
  }, [])
  useEffect(() => { refresh() }, [refresh])

  const finish = async (slides, meta) => {
    const theme = detectTheme(slides)
    const title = meta.title || slides[0]?.title || meta.fileName.replace(/\.(pptx|pdf)$/i, '')
    const pres = savePresentation({
      id: newId(), title, fileName: meta.fileName, source: meta.source || 'upload', presenter: presenterName(),
      theme, weekOf: nextSunday(), version: 'ESV', slides, devotionals: generateDevotionals(slides, theme, 'ESV'), status: 'draft', createdAt: new Date().toISOString(), publishedAt: null
    })
    setBusy('Saving to the server…')
    const r = await lastServerSave
    let msg = r?.ok ? 'Saved on the server, so it opens on any device.' : `Saved on this device only (server: ${r?.error || 'unreachable'}).`
    if (r?.ok && makeDef && server.defaultClaimable) {
      try { await makeDefault(pres.id); msg += ' It is now the default deck.' } catch (e) { msg += ` Could not make it the default: ${e.message}` }
    }
    sessionStorage.setItem('ssp_upload_note', [meta.warning, msg].filter(Boolean).join(' '))
    nav({ session: pres.id, mode: 'edit' })
  }

  const onUpload = async e => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    localStorage.removeItem('ssp_viewer_v1') // this browser is a presenter now
    setBusy('Reading slides…'); setNote('')
    try {
      const buf = await file.arrayBuffer()
      const got = await slidesFromBuffer(buf, file.name, setBusy)
      await finish(got.slides, { fileName: file.name, title: got.title, warning: got.warning })
    } catch (err) {
      console.error('Upload error:', err)
      setNote(uploadErrorMessage(err))
      alert(uploadErrorMessage(err))
    } finally { setBusy('') }
  }

  const onLink = async () => {
    if (!link.trim()) return
    localStorage.removeItem('ssp_viewer_v1')
    setBusy('Fetching from Google…'); setNote('')
    try {
      const got = await importFromLink(link.trim(), linkFormat)
      const res = await slidesFromBuffer(got.buffer, `${got.title || 'Google file'}.${got.kind}`, setBusy)
      await finish(res.slides, { fileName: `${got.title || 'Google file'}.${got.kind}`, title: got.title, source: `google-${got.source}`, warning: res.warning })
    } catch (err) {
      console.error('Import error:', err)
      setNote(err.friendly || /Google|link|Share/.test(err.message) ? err.message : uploadErrorMessage(err))
    } finally { setBusy('') }
  }

  const remove = id => {
    const p = getPresentation(id)
    if (!confirm(p?.online ? 'Delete this presentation and remove its online bulletin? Phones will no longer open its QR.' : 'Delete this presentation from the archive?')) return
    if (p?.online) deleteOnline(id).catch(() => {})
    if (ownsDeck(id)) deleteServerDeck(id).catch(() => {}).then(refresh)
    deletePresentation(id); setArchive(loadArchive())
  }
  const setDefault = async id => {
    try { await makeDefault(id); refresh() } catch (e) { alert(e.message) }
  }

  // one list: this device's decks plus the server's (server copy wins for metadata)
  const localIds = new Set(archive.map(p => p.id))
  const rows = [
    ...server.decks.map(d => ({ ...d, local: localIds.has(d.id), ...(archive.find(p => p.id === d.id) ? { theme: archive.find(p => p.id === d.id).theme, weekOf: archive.find(p => p.id === d.id).weekOf } : {}) })),
    ...archive.filter(p => !server.decks.some(d => d.id === p.id)).map(p => ({ id: p.id, title: p.title, slides: p.slides.length, status: p.status, updatedAt: p.updatedAt || p.createdAt, theme: p.theme, weekOf: p.weekOf, local: true, server: false }))
  ]
  const def = rows.find(r => r.id === server.defaultId) || null
  const rest = rows.filter(r => r !== def)

  return (
    <div className="app">
      <Header nav={nav}>
        <button className="btn btn-secondary" onClick={() => nav({ mode: 'remote-list' })}>Remote</button>
        <button className="btn btn-secondary" onClick={() => nav({ mode: 'qr' })}>Devotional QR</button>
      </Header>
      <main className="main">
        <h1 className="page-title"><img src={ICON('presenter/icon-192.png?v=1')} alt="" className="page-icon" />Presenter</h1>
        <p className="muted page-lede">Run your slides fullscreen with speaker notes, and let a phone be the remote.</p>
        {def && (
          <section className="default-deck" data-testid="default-deck">
            <div>
              <span className="badge published">Default deck</span>
              <h2>{def.title}</h2>
              <p className="small muted">{def.slides} slides{def.presenter ? ` · ${def.presenter}` : ''} · updated {new Date(def.updatedAt).toLocaleString()}</p>
            </div>
            <div className="row-actions">
              <button className="btn" data-testid="present-default" onClick={() => nav({ session: def.id, mode: 'present' })}>Present</button>
              <button className="btn btn-secondary" onClick={() => nav({ session: def.id, mode: 'edit' })}>Review / Edit</button>
            </div>
          </section>
        )}
        <div className="upload-area" onClick={e => { if (!e.target.closest('.import-google, label, input, select, button')) fileRef.current?.click() }}>
          <h2 style={{ marginBottom: '0.5rem' }}>{busy || 'Upload slides'}</h2>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '1rem' }}>PowerPoint (.pptx) or PDF, including files downloaded from Google Slides or Google Docs.</p>
          <button className="btn" data-testid="choose-file" onClick={() => fileRef.current?.click()} disabled={!!busy}>Choose .pptx or .pdf</button>
          <input ref={fileRef} data-testid="upload" type="file" accept={ACCEPT} style={{ display: 'none' }} onChange={onUpload} />
          {server.defaultClaimable && <label className="small make-default"><input type="checkbox" checked={makeDef} onChange={e => setMakeDef(e.target.checked)} data-testid="make-default" /> Make my upload the default deck</label>}
          <div className="import-google" data-testid="import-google">
            <b>Import from Google</b>
            <p className="small muted">Paste a Google Slides or Google Docs link. In Google, set Share &gt; General access to "Anyone with the link".</p>
            <div className="import-row">
              <input data-testid="google-link" value={link} onChange={e => setLink(e.target.value)} placeholder="https://docs.google.com/presentation/d/…" />
              <select value={linkFormat} onChange={e => setLinkFormat(e.target.value)} data-testid="google-format" aria-label="Import as">
                <option value="pptx">Slides as PowerPoint (keeps notes)</option>
                <option value="pdf">Slides as PDF (exact look)</option>
              </select>
              <button className="btn" data-testid="google-import" onClick={onLink} disabled={!!busy || !link.trim()}>Import</button>
            </div>
            <p className="small muted">Google Docs links import as PDF pages.</p>
          </div>
          {note && <p className="error-text" data-testid="upload-note">{note}</p>}
        </div>
        <div className="home-actions">
          <button className="btn" data-testid="upload-btn" onClick={() => fileRef.current?.click()}>Upload</button>
        </div>

        <section className="archive" data-testid="archive">
          <h2>Presentation Archive</h2>
          {server.status === 'offline' && <p className="small muted">Server list unavailable; showing this device only.</p>}
          {rest.length === 0 ? <p className="muted">No previous presentations yet.</p> : (
            <table>
              <thead><tr><th>Title</th><th>Week of</th><th>Theme</th><th>Slides</th><th>Status</th><th>Updated</th><th /></tr></thead>
              <tbody>
                {rest.map(p => (
                  <tr key={p.id} data-testid={`row-${p.id}`}>
                    <td><b>{p.title}</b>{p.demo && <span className="badge draft" style={{ marginLeft: 6 }}>Archive demo</span>}<div className="muted small">{p.id}{p.server ? ' · on server' : ' · this device only'}</div></td>
                    <td data-label="Week of" className="small">{p.weekOf || '-'}</td>
                    <td data-label="Theme" className="small">{p.theme || '-'}</td>
                    <td data-label="Slides">{p.slides}</td>
                    <td><span className={`badge ${p.status}`}>{p.status === 'published' ? 'Published' : 'Draft'}</span></td>
                    <td data-label="Updated" className="small">{p.updatedAt ? new Date(p.updatedAt).toLocaleString() : '-'}</td>
                    <td className="row-actions">
                      <button className="btn btn-secondary btn-sm" onClick={() => nav({ session: p.id, mode: 'edit' })}>Review / Edit</button>
                      <button className="btn btn-sm" onClick={() => nav({ session: p.id, mode: 'present' })}>Present</button>
                      <button className="btn btn-secondary btn-sm" data-testid="devotionals-btn" onClick={() => nav({ session: p.id, mode: 'bulletin' })}>Devotionals</button>
                      {p.server && ownsDeck(p.id) && <button className="btn btn-secondary btn-sm" data-testid={`make-default-${p.id}`} onClick={() => setDefault(p.id)}>Make default</button>}
                      {p.local && <button className="btn btn-secondary btn-sm" onClick={() => remove(p.id)}>Delete</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </div>
  )
}

// ---------- Hub: one card per function, each its own Home Screen app ----------
const HUB_CARDS = [
  { mode: 'home', icon: 'presenter', title: 'Presenter', line: 'Run your slides fullscreen with speaker notes.', testid: 'hub-presenter' },
  { mode: 'remote-list', icon: 'remote', title: 'Remote', line: 'Control a live presentation from your phone.', testid: 'hub-remote' },
  { mode: 'qr', icon: 'qr', title: 'Devotional QR', line: 'Share this week’s devotionals bulletin and its QR code.', testid: 'hub-qr' }
]
function Hub({ nav }) {
  return (
    <div className="app">
      <Header nav={nav} />
      <main className="main hub">
        <h1 className="page-title">Sunday Stroll Through The Week</h1>
        <p className="muted page-lede">Camp Carroll Chapel. Pick what you need; each one can be added to your Home Screen on its own.</p>
        <div className="hub-cards">
          {HUB_CARDS.map(c => (
            <a key={c.mode} className="hub-card" data-testid={c.testid} href={PAGE_OF[c.mode]} onClick={e => { e.preventDefault(); nav({ mode: c.mode }) }}>
              <img src={ICON(`${c.icon}/icon-192.png?v=1`)} alt="" width="72" height="72" />
              <div><h2>{c.title}</h2><p>{c.line}</p></div>
            </a>
          ))}
        </div>
      </main>
    </div>
  )
}

// ---------- Remote page: live presentations (demo mode, no code) ----------
function LiveRemoteList({ nav }) {
  const [items, setItems] = useState(null)
  const [conn, setConn] = useState('connecting')
  const ref = useRef(null)
  useEffect(() => {
    ref.current = startLiveList({ onList: setItems, onStatus: setConn })
    return () => ref.current?.stop()
  }, [])
  const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago` }
  return (
    <div className="app remote-app">
      <Header nav={nav} />
      <main className="main">
        <h1 className="page-title"><img src={ICON('remote/icon-192.png?v=1')} alt="" className="page-icon" />Remote</h1>
        <p className="muted page-lede">Tap a live presentation to control it from this phone.</p>
        <div className={`remote-bar ${conn === 'open' ? 'ok' : ''}`} data-testid="live-conn">{conn === 'open' ? '● Live hub connected' : '○ Connecting to the live hub…'}</div>
        {items === null ? <p className="muted">Looking for live presentations…</p>
          : items.length === 0 ? <div className="empty-live" data-testid="live-empty"><p>No live presentations right now.</p><p className="small muted">On the laptop, open Presenter, start a deck and switch <b>Remote</b> on. It shows up here by itself.</p></div>
          : <ul className="live-list" data-testid="live-list">
            {items.map(it => (
              <li key={it.liveId}>
                <button className="live-item" data-testid="live-item" data-live={it.liveId} onClick={() => nav({ live: it.liveId })}>
                  <span className="live-dot" />
                  <span className="live-text"><b>{it.title}</b><span className="small muted">{it.presenter || 'Presenter'} · slide {Math.min(it.idx + 1, it.total || 1)} / {it.total || '?'} · live since {ago(it.since)}</span></span>
                  <span className="live-go">Control ›</span>
                </button>
              </li>
            ))}
          </ul>}
        <details className="small muted" style={{ marginTop: '2rem' }}>
          <summary>Have a pairing code?</summary>
          <p>If the presenter turned on <b>Secure pairing code</b>, enter the code instead.</p>
          <button className="btn btn-secondary btn-sm" onClick={() => { window.location.href = `${base()}remote.html?remote` }}>Enter a code</button>
        </details>
      </main>
    </div>
  )
}

// ---------- Devotional QR page ----------
function QrPage({ nav }) {
  const [decks, setDecks] = useState(null)
  useEffect(() => {
    const local = loadArchive().filter(p => p.status === 'published').map(p => ({ id: p.id, title: p.title, local: true }))
    listServerDecks().then(d => {
      const pub = d.decks.filter(x => x.status === 'published').map(x => ({ id: x.id, title: x.title, isDefault: x.isDefault, demo: x.demo }))
      const all = [...pub, ...local.filter(l => !pub.some(p => p.id === l.id))]
      setDecks(all)
    }).catch(() => { seedFromServer().then(() => setDecks(loadArchive().filter(p => p.status === 'published').map(p => ({ id: p.id, title: p.title })))) })
  }, [])
  const [pick, setPick] = useState(null)
  const cur = decks?.find(d => d.id === pick) || decks?.find(d => d.isDefault) || decks?.[0]
  const url = cur ? bulletinUrlFor(cur.id) : ''
  return (
    <div className="app">
      <Header nav={nav} />
      <main className="main">
        <h1 className="page-title"><img src={ICON('qr/icon-192.png?v=1')} alt="" className="page-icon" />Devotional QR</h1>
        <p className="muted page-lede">Show or share the QR code for this week’s devotionals bulletin.</p>
        {decks === null ? <p className="muted">Loading…</p> : !cur ? <p className="muted" data-testid="qr-none">No published devotionals yet. In Presenter, open a deck, choose Review / Edit, then Publish.</p> : (
          <div className="qr-page" data-testid="qr-page">
            {decks.length > 1 && <select data-testid="qr-pick" value={cur.id} onChange={e => setPick(e.target.value)}>{decks.map(d => <option key={d.id} value={d.id}>{d.title}{d.isDefault ? ' (default)' : d.demo ? ' (archive demo)' : ''}</option>)}</select>}
            <h2>{cur.title}</h2>
            <div className="qr-big"><QRCodeSVG value={url} size={260} bgColor="#ffffff" fgColor="#0f0c29" includeMargin data-testid="qr-code" /></div>
            <p className="small muted" data-testid="qr-url">{url}</p>
            <div className="row-actions" style={{ justifyContent: 'center' }}>
              <button className="btn" data-testid="qr-open" onClick={() => nav({ session: cur.id, mode: 'bulletin' })}>Open Devotionals</button>
              <button className="btn btn-secondary" onClick={() => navigator.clipboard?.writeText(url)}>Copy link</button>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}

// ---------- Structured scripture input (book / chapter / verses / version) ----------
function RefFields({ value, onChange, disabled, testid }) {
  const r = value || {}
  const set = patch => onChange({ ...r, ...patch })
  const num = v => (v === '' ? null : Math.max(1, Number(v)))
  return (
    <div className="ref-fields" data-testid={testid}>
      <select value={r.book || ''} disabled={disabled} aria-label="Book" onChange={e => set({ book: e.target.value })}>
        <option value="">No scripture on the slides</option>
        {BOOKS.map(b => <option key={b}>{b}</option>)}
      </select>
      <input type="number" min="1" aria-label="Chapter" title="Chapter" value={r.chapter ?? ''} disabled={disabled} onChange={e => set({ chapter: num(e.target.value) })} />
      <span>:</span>
      <input type="number" min="1" aria-label="Verse start" title="Verse start" value={r.verseStart ?? ''} disabled={disabled} onChange={e => set({ verseStart: num(e.target.value) })} />
      <span>-</span>
      <input type="number" min="1" aria-label="Verse end" title="Verse end (optional)" value={r.verseEnd ?? ''} disabled={disabled} onChange={e => set({ verseEnd: num(e.target.value) })} />
      <input type="number" min="1" aria-label="End chapter" title="End chapter, if the passage continues into another chapter" placeholder="end ch" value={r.endChapter ?? ''} disabled={disabled} onChange={e => set({ endChapter: num(e.target.value) })} />
      <select value={r.version || 'ESV'} disabled={disabled} aria-label="Version" onChange={e => set({ version: e.target.value })}>
        {VERSIONS.map(v => <option key={v}>{v}</option>)}
      </select>
    </div>
  )
}

// ---------- Editor: review/adjust slides + devotionals, publish ----------
function Editor({ id, nav }) {
  const [pres, setPres] = useState(() => getPresentation(id))
  const [saved, setSaved] = useState(true)
  const [online, setOnline] = useState('')
  const audience = useAudienceUrl(pres)
  const [uploadNote] = useState(() => { const n = sessionStorage.getItem('ssp_upload_note'); sessionStorage.removeItem('ssp_upload_note'); return n })
  if (!pres) return <NotFound nav={nav} />
  const locked = pres.status === 'published'

  const update = patch => { setPres(p => ({ ...p, ...patch })); setSaved(false) }
  const setSlide = (i, patch) => update({ slides: pres.slides.map((s, j) => (j === i ? { ...s, ...patch, edited: ('title' in patch || 'body' in patch) ? true : s.edited } : s)) })
  const move = (i, d) => { const s = [...pres.slides]; const j = i + d; if (j < 0 || j >= s.length) return; [s[i], s[j]] = [s[j], s[i]]; update({ slides: s }) }
  const removeSlide = i => update({ slides: pres.slides.filter((_, j) => j !== i) })
  const addSlide = () => update({ slides: [...pres.slides, { id: `s${Date.now()}`, title: 'New slide', body: '', notes: '', images: [] }] })
  const setDevo = (i, patch) => update({ devotionals: pres.devotionals.map((d, j) => (j === i ? { ...d, ...patch } : d)) })
  const setVersionAll = v => update({ version: v, devotionals: pres.devotionals.map(d => ({ ...d, ref: { ...d.ref, version: v } })) })
  const save = () => { setPres(savePresentation(pres)); setSaved(true) }
  const publish = async () => {
    const p = savePresentation({ ...pres, sermonTitle: sermonTitleOf(pres), status: 'published', publishedAt: new Date().toISOString() })
    setPres(p); setSaved(true)
    setOnline('Posting the bulletin online…')
    try {
      const r = await publishOnline(p)
      if (r.ok) { setPres(savePresentation({ ...p, online: r })); setOnline('') }
      else setOnline('Could not reach the free relays. The QR works on this device; use "Share bulletin link" or try Publish again.')
    } catch { setOnline('Could not post the online copy. Use "Share bulletin link" instead.') }
  }
  const unpublish = () => { setPres(savePresentation({ ...pres, status: 'draft' })); setSaved(true) }
  const removeOnline = async () => {
    if (!confirm('Remove the online bulletin? Phones that scan its QR will be told it was removed.')) return
    setOnline('Removing the online copy…')
    const r = await deleteOnline(pres.id)
    if (r.error) { setOnline(r.error); return }
    const { online: _gone, ...rest } = pres
    setPres(savePresentation({ ...rest, status: 'draft' })); setSaved(true)
    setOnline(`Removed: deletion sent to ${r.ok} of ${r.total} relays. Publish again to post a new copy.`)
  }
  const [held, setHeld] = useState(() => onlineStatus(id))
  useEffect(() => { const on = e => { if (e.detail === id) setHeld(onlineStatus(id)) }; window.addEventListener('ssp-online', on); return () => window.removeEventListener('ssp-online', on) }, [id])
  const [checking, setChecking] = useState(false)
  const checkNow = async () => { setChecking(true); try { await keepAlive(pres.id) } finally { setChecking(false); setHeld(onlineStatus(pres.id)) } }

  return (
    <div className="app">
      <Header nav={nav}>
        <button className="btn btn-secondary" onClick={() => nav({ mode: 'home' })}>Archive</button>
        <button className="btn btn-secondary" onClick={save} disabled={saved}>{saved ? 'Saved' : 'Save draft'}</button>
        {locked
          ? <button className="btn btn-secondary" onClick={unpublish}>Unpublish to edit</button>
          : <button className="btn" data-testid="publish" onClick={() => { publish() }}>Publish</button>}
        <button className="btn" onClick={() => { save(); nav({ session: pres.id, mode: 'present' }) }}>Present</button>
      </Header>
      <main className="main">
        <div className="meta-row">
          <label>Title<input value={pres.title} disabled={locked} data-testid="title" onChange={e => update({ title: e.target.value })} /></label>
          <label>Sermon title<input value={sermonTitleOf(pres)} disabled={locked} data-testid="sermon-title" onChange={e => update({ sermonTitle: e.target.value })} /></label>
          <label>Week theme<input value={pres.theme} disabled={locked} data-testid="theme" onChange={e => update({ theme: e.target.value })} /></label>
          <label className="narrow">Sermon Sunday (week of)<input type="date" value={pres.weekOf || ''} disabled={locked} data-testid="weekof" onChange={e => update({ weekOf: e.target.value })} /></label>
          <label className="narrow">Bible version (all days)<select value={pres.version || 'ESV'} disabled={locked} data-testid="version-all" onChange={e => setVersionAll(e.target.value)}>{VERSIONS.map(v => <option key={v}>{v}</option>)}</select></label>
          <span className={`badge ${pres.status}`}>{locked ? 'Published' : 'Draft'}</span>
        </div>

        {uploadNote && <p className="host-note" data-testid="upload-saved-note">{uploadNote}</p>}
        {!locked && online && <p className="host-note" data-testid="online-status">{online}</p>}
        {locked && (
          <div className="qr-section" data-testid="publish-qr">
            <h3>Published {new Date(pres.publishedAt).toLocaleString()}</h3>
            <div style={{ marginTop: '1rem' }}><QRCodeSVG value={audience.url} size={170} bgColor="#ffffff" fgColor="#0f0c29" includeMargin data-testid="publish-qr-code" /></div>
            <p className="small">Scan for this week's bulletin and daily devotionals</p>
            <p className="small muted" data-testid="audience-url">{audience.url}</p>
            <div className="host-note" data-testid="host-note">
              {audience.kind === 'hosted' && <p><b>Hosted copy found.</b> This QR works on every phone.</p>}
              {audience.kind === 'online' && <>
                <p><b>Ready for phones.</b> The QR points to the online copy on free public relays, so any phone can open it. No git or upload needed.</p>
                <p data-testid="relay-holders"><b>{held ? `Held by ${held.held} of ${held.total} relays` : 'Relay check pending'}</b>{held?.checkedAt ? ` (checked ${new Date(held.checkedAt).toLocaleTimeString()})` : ''}. While this browser is open it re-posts the bulletin every 20 minutes.
                  {' '}<button className="btn btn-secondary btn-sm" data-testid="check-relays" disabled={checking} onClick={checkNow}>{checking ? 'Checking…' : 'Check now'}</button></p>
                <p className="warn-text" data-testid="week-note">This QR is good for about a week. Free relays don't promise to keep data, so after ~{KEEP_DAYS - 1} days (or if this browser's data is cleared) it may stop opening. For a lasting copy, use Export for hosting below.</p>
                <p><button className="btn btn-secondary btn-sm" data-testid="remove-online" onClick={removeOnline}>Unpublish and remove online copy</button></p>
              </>}
              {audience.kind === 'local' && <p><b>Not online yet.</b> This QR only works in this browser until the online copy posts. Click Publish again, or use the share link below.</p>}
              <p data-testid="online-status">{online}</p>
              <p><ShareButton pres={pres} /> works on any device without any relay (the link is long, so it's for texting or email, not a QR).</p>
              <p className="small muted">For the most durable copy, you can also <button className="btn btn-sm" data-testid="export-json" onClick={() => exportSessionJson(pres)}>Export for hosting</button> and add <code>{pres.id}.json</code> to <code>public/sessions/</code>.</p>
            </div>
          </div>
        )}

        <div className="editor-grid">
          <section>
            <h2>Slides ({pres.slides.length})</h2>
            {pres.slides.map((s, i) => (
              <div className="edit-card" key={s.id}>
                <div className="edit-head"><b>Slide {i + 1}</b>
                  <span>
                    <button className="btn-icon" disabled={locked} onClick={() => move(i, -1)}>↑</button>
                    <button className="btn-icon" disabled={locked} onClick={() => move(i, 1)}>↓</button>
                    <button className="btn-icon" disabled={locked} onClick={() => removeSlide(i)}>✕</button>
                  </span>
                </div>
                <SlideStage slide={s} className="edit-preview" />
                {s.elements?.length > 0 && (s.edited
                  ? <p className="small muted">Text edited: showing simple layout. <button className="btn-icon" disabled={locked} onClick={() => setSlide(i, { edited: false, title: s.title })}>Restore original layout</button></p>
                  : <p className="small muted">Original layout and pictures kept. Editing the text switches this slide to the simple layout.</p>)}
                <input value={s.title} disabled={locked} onChange={e => setSlide(i, { title: e.target.value })} />
                <textarea rows={3} value={s.body} disabled={locked} onChange={e => setSlide(i, { body: e.target.value })} />
              </div>
            ))}
            <button className="btn btn-secondary" disabled={locked} onClick={addSlide}>+ Add slide</button>
          </section>
          <section>
            <h2>Devotionals (7 days)</h2>
            <button className="btn btn-secondary btn-sm" disabled={locked} data-testid="regen" onClick={() => update({ devotionals: generateDevotionals(pres.slides, pres.theme, pres.version || 'ESV') })}>Regenerate from slides + theme</button>
            {pres.devotionals.map((d, i) => (
              <div className="edit-card" key={d.day} data-testid={`devo-card-${i}`}>
                <div className="edit-head"><b>{d.day}</b><span className="muted small">{dayDate(pres.weekOf, i)}</span></div>
                <p className={`small ${d.ref?.book ? 'scripture' : 'warn-text'}`} data-testid={`ref-label-${i}`}>{scriptureLabel(d)}</p>
                <RefFields value={d.ref} disabled={locked} testid={`ref-${i}`} onChange={ref => setDevo(i, { ref: ref?.book ? ref : null, scriptureFlag: ref?.book ? null : d.scriptureFlag })} />
                <input value={d.title} disabled={locked} aria-label="Devotional title" onChange={e => setDevo(i, { title: e.target.value })} />
                <textarea rows={4} value={d.reflection} disabled={locked} data-testid={`devo-${i}`} onChange={e => setDevo(i, { reflection: e.target.value })} />
                <input value={d.prayer} disabled={locked} aria-label="Prayer" onChange={e => setDevo(i, { prayer: e.target.value })} />
                <input value={d.action} disabled={locked} aria-label="Today's step" onChange={e => setDevo(i, { action: e.target.value })} />
              </div>
            ))}
          </section>
        </div>
      </main>
    </div>
  )
}

// ---------- Presenter: slide controls, title-slide QR, downloads, phone remote ----------
const NEXT_KEYS = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n', 'N', 'MediaTrackNext']
const PREV_KEYS = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P', 'MediaTrackPrevious']

function Presenter({ id, nav }) {
  const pres = getPresentation(id)
  const [idx, setIdx] = useState(0)
  const [full, setFull] = useState(false)
  const [black, setBlack] = useState(false)
  const [remoteOpen, setRemoteOpen] = useState(false)
  const [remote, setRemote] = useState(null) // { code, status }  (secure pairing-code remote)
  const hostRef = useRef(null)
  // Demo-mode remote: a switch puts this presentation on the Remote page's live list (no code).
  const [liveOn, setLiveOn] = useState(false)
  const [live, setLive] = useState({ conn: 'off', remotes: 0 })
  const liveRef = useRef(null)
  const liveIdRef = useRef(null)
  const [secure, setSecure] = useState(() => localStorage.getItem('ssp_secure_pairing') === '1')
  const [who, setWho] = useState(() => localStorage.getItem('ssp_presenter_name') || '')
  const touch = useRef(null)
  // 'off' | 'api' | 'fallback'. Pairing never writes this. Only the Fullscreen
  // button, the exit control, Esc, and fullscreenchange / webkitfullscreenchange do.
  const fsMode = useRef('off')
  const [chromeOn, revealChrome] = useRevealChrome()
  const total = pres?.slides.length || 0
  const audience = useAudienceUrl(pres)
  const bulletinUrl = audience.url || bulletinUrlFor(id)
  const published = pres?.status === 'published'
  const stateRef = useRef({})

  const go = d => setIdx(i => Math.min(Math.max(i + d, 0), Math.max(total - 1, 0)))
  const goto = n => setIdx(Math.min(Math.max(n, 0), Math.max(total - 1, 0)))

  // Keyboard + presentation clickers (they send PageUp/PageDown, arrows, B or . for black)
  useEffect(() => {
    const k = e => {
      if (e.target?.closest?.('input, textarea, select')) return
      if (NEXT_KEYS.includes(e.key)) { e.preventDefault(); go(1) }
      else if (PREV_KEYS.includes(e.key)) { e.preventDefault(); go(-1) }
      else if (e.key === 'Home') goto(0)
      else if (e.key === 'End') goto(total - 1)
      else if (['b', 'B', '.'].includes(e.key)) setBlack(v => !v)
      else if (e.key === 'Escape') { fsMode.current = 'off'; setFull(false); exitFullscreen().catch(() => {}) }
    }
    window.addEventListener('keydown', k)
    // Entering the Fullscreen API turns the overlay on. Leaving it (a relay
    // reconnect, a blur, a second display) must not drop the presentation:
    // only Exit and Esc do that. The overlay stays as a full-viewport fallback.
    const unbind = bindFullscreenChange(() => {
      if (fullscreenElement()) { fsMode.current = 'api'; setFull(true) }
      else if (fsMode.current === 'api') fsMode.current = 'fallback'
    })
    return () => { window.removeEventListener('keydown', k); unbind() }
  }, [total])

  // Phone remote: state sent to the phone on every change
  stateRef.current = {
    idx, total, black, title: pres?.title, sermonTitle: sermonTitleOf(pres),
    cur: lightSlide(pres?.slides[idx]), next: lightSlide(pres?.slides[idx + 1]), notes: pres?.slides[idx]?.notes || '',
    titles: pres?.slides.map(s => s.title) || []
  }
  useEffect(() => { hostRef.current?.broadcast(stateRef.current); liveRef.current?.broadcast(stateRef.current) }, [idx, black])
  const liveMeta = () => ({ liveId: liveIdRef.current, title: sermonTitleOf(pres) || pres?.title, presenter: (localStorage.getItem('ssp_presenter_name') || 'Presenter').trim() || 'Presenter', total, idx: stateRef.current.idx, deckId: id })
  const onRemoteCommand = m => {
    if (m.c === 'next') go(1)
    else if (m.c === 'prev') go(-1)
    else if (m.c === 'goto') goto(Number(m.slide) || 0)
    else if (m.c === 'black') setBlack(v => (typeof m.on === 'boolean' ? m.on : !v))
  }
  const liveStart = () => {
    if (liveRef.current) return
    liveIdRef.current = sessionStorage.getItem(`ssp_live_${id}`) || newLiveId()
    sessionStorage.setItem(`ssp_live_${id}`, liveIdRef.current)
    liveRef.current = startLiveHost({ meta: liveMeta, state: () => ({ ...stateRef.current, deckId: id }), onCommand: onRemoteCommand, onStatus: setLive })
    setLiveOn(true)
  }
  const liveStop = () => { liveRef.current?.stop(); liveRef.current = null; setLiveOn(false); setLive({ conn: 'off', remotes: 0 }) }
  useEffect(() => () => liveRef.current?.stop(), [])
  const toggleSecure = on => { setSecure(on); localStorage.setItem('ssp_secure_pairing', on ? '1' : '0'); if (!on) { hostRef.current?.stop(); hostRef.current = null; setRemote(null); setRemoteOpen(false) } }
  const saveWho = v => { setWho(v); localStorage.setItem('ssp_presenter_name', v) }
  useEffect(() => { if (!liveRef.current) return; const t = setTimeout(() => liveRef.current?.reannounce(), 600); return () => clearTimeout(t) }, [who])
  const launchHost = code => {
    setRemote({ code, status: { peer: 'connecting', relay: 'connecting', mqtt: 'connecting', controller: null } })
    hostRef.current = startHost(code, {
      getState: () => stateRef.current,
      onStatus: st => setRemote(r => (r && r.code === code ? { ...r, status: st } : r)),
      onCommand: m => {
        if (m.c === 'next') go(1)
        else if (m.c === 'prev') go(-1)
        else if (m.c === 'goto') goto(Number(m.slide) || 0)
        else if (m.c === 'black') setBlack(v => (typeof m.on === 'boolean' ? m.on : !v))
      }
    })
  }
  const startRemoteHost = () => {
    setRemoteOpen(true)
    if (hostRef.current) return
    let code = sessionStorage.getItem(`ssp_pair_${id}`)
    if (!code || !validCode(code)) { code = newPairCode(); sessionStorage.setItem(`ssp_pair_${id}`, code) }
    launchHost(code)
  }
  // Disconnect / New code: tells phones the session ended, then pairs fresh with a new random code.
  const rotateCode = () => {
    hostRef.current?.stop(); hostRef.current = null
    const code = newPairCode(); sessionStorage.setItem(`ssp_pair_${id}`, code)
    setRemoteOpen(true); launchHost(code)
  }
  const stopRemote = () => {
    hostRef.current?.stop(); hostRef.current = null
    sessionStorage.removeItem(`ssp_pair_${id}`); setRemote(null); setRemoteOpen(false)
  }
  useEffect(() => () => hostRef.current?.stop(), [])

  if (!pres) return <NotFound nav={nav} />
  // Called from the button click so the browser still counts it as a user gesture.
  const enterFull = () => {
    setFull(true)
    fsMode.current = 'fallback'
    requestFullscreen(document.documentElement).then(() => {
      if (fullscreenElement()) fsMode.current = 'api'
    }).catch(() => { fsMode.current = 'fallback' })
  }
  const exitFull = () => {
    fsMode.current = 'off'
    setFull(false)
    exitFullscreen().catch(() => {})
  }
  const qr = published && idx === 0 ? bulletinUrl : null
  const remoteUrl = remote ? `${base()}?remote=${remote.code}` : ''
  const paired = !!remote?.status?.controller
  const phoneConnected = paired && Date.now() - (remote.status.lastSeen || 0) < 60 * 1000
  const statusLine = remote ? `Direct WebRTC: ${remote.status.peer} • Nostr relay: ${remote.status.relay} • MQTT: ${remote.status.mqtt}${paired ? ` • phone via ${remote.status.controllerVia || '…'}` : ''}${remote.status.rejected ? ` • ${remote.status.rejected} rejected` : ''}` : ''

  // Fullscreen: tap/click left half = back, right half = next; swipe right = back, swipe left = next.
  // The first tap only reveals the counter and Exit, which hide again after 3s. Swipe down exits.
  const onStageClick = e => {
    if (!chromeOn) { revealChrome(); return }
    revealChrome()
    const r = e.currentTarget.getBoundingClientRect(); go(e.clientX - r.left < r.width / 2 ? -1 : 1)
  }
  const onTouchStart = e => { const t = e.touches[0]; touch.current = { x: t.clientX, y: t.clientY }; revealChrome() }
  const onTouchEnd = e => {
    const s = touch.current; touch.current = null
    if (!s) return
    const t = e.changedTouches[0]; const dx = t.clientX - s.x, dy = t.clientY - s.y
    if (dy > 70 && dy > Math.abs(dx)) { e.preventDefault(); exitFull(); return }
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { e.preventDefault(); go(dx > 0 ? -1 : 1) }
  }

  return (
    <div className={`app ${full ? 'is-fullscreen' : ''}`}>
      <Header nav={nav}>
        <button className="btn btn-secondary" onClick={() => nav({ session: id, mode: 'edit' })}>Review / Edit</button>
        <button className="btn btn-secondary" data-testid="devotionals-btn" onClick={() => nav({ session: id, mode: 'bulletin' })}>Devotionals</button>
        <button className="btn btn-secondary" data-testid="dl-pptx" onClick={() => downloadPptx(pres, published ? bulletinUrl : null)}>Download PPTX</button>
        <button className="btn btn-secondary" data-testid="dl-pdf" onClick={() => window.open(`${base()}?session=${id}&mode=print&what=slides`, '_blank')}>Download PDF</button>
        <label className={`switch ${liveOn ? 'on' : ''}`} data-testid="remote-toggle" title="Show this presentation on the Remote page so a phone can control it">
          <input type="checkbox" checked={liveOn} onChange={e => { (e.target.checked ? liveStart() : liveStop()); e.target.blur() /* keep arrow keys / clicker driving the slides */ }} data-testid="remote-switch" />
          <span className="knob" /> Remote {liveOn ? 'On' : 'Off'}
        </label>
        {secure && <button className="btn" data-testid="remote-btn" onClick={startRemoteHost}>📱 Pairing code</button>}
        <button className="btn fullscreen-launch" data-testid="fullscreen" onClick={enterFull}>Fullscreen</button>
      </Header>
      <main className="main">
        <h2 style={{ marginBottom: '1rem' }}>{pres.title} {!published && <span className="badge draft">Draft - publish to enable QR</span>}</h2>
        <div className="live-panel" data-testid="live-panel">
          <span className={`live-state ${liveOn && live.conn === 'live' ? 'ok' : ''}`} data-testid="live-state" data-conn={live.conn}>
            {!liveOn ? 'Remote is off. Switch it on to list this presentation on the Remote page.'
              : live.conn === 'live' ? `● Live on the Remote page${live.remotes ? ` · ${live.remotes} phone${live.remotes > 1 ? 's' : ''} connected` : ' · waiting for a phone'}`
              : '○ Connecting to the live hub…'}
          </span>
          {liveOn && <span className="small muted">On the phone open <b>{base().replace(/^https?:\/\//, '')}remote.html</b> and tap this presentation.</span>}
          <label className="small">Presenter name <input value={who} onChange={e => saveWho(e.target.value)} placeholder="e.g. Chaplain Baek" data-testid="presenter-name" style={{ width: '12rem' }} /></label>
          <label className="small" title="Off by default. Requires typing a code on the phone; for when you want only your phone to control the slides."><input type="checkbox" checked={secure} onChange={e => toggleSecure(e.target.checked)} data-testid="secure-toggle" /> Secure pairing code</label>
        </div>
        {remote && paired && (
          <div className="remote-bar-host" data-testid="remote-paired">
            <span className={phoneConnected ? 'ok' : ''} data-testid="host-status">{phoneConnected ? '● Phone remote connected' : '○ Phone remote paired, not heard from in a minute'} <span className="small muted">({statusLine})</span></span>
            <button className="btn btn-secondary btn-sm" data-testid="rotate-code" onClick={rotateCode}>Disconnect / New code</button>
            <button className="btn btn-secondary btn-sm" onClick={stopRemote}>Turn off remote</button>
          </div>
        )}
        {remoteOpen && remote && !paired && !full && (
          <div className="remote-panel" data-testid="remote-panel">
            <div><QRCodeSVG value={remoteUrl} size={132} bgColor="#ffffff" fgColor="#0f0c29" includeMargin /></div>
            <div>
              <h3>Phone remote</h3>
              <p>Scan with the presenter's phone, or open <b>{base().replace(/^https?:\/\//, '')}?remote</b> and type the code. This panel hides itself once a phone pairs, and never appears in fullscreen.</p>
              <div className="pair-code" data-testid="pair-code" data-code={remote.code}>{formatCode(remote.code)}</div>
              <p className="remote-status" data-testid="host-status">○ Waiting for phone <span className="small muted">({statusLine})</span></p>
              <button className="btn btn-secondary btn-sm" onClick={() => setRemoteOpen(false)}>Hide</button>{' '}
              <button className="btn btn-secondary btn-sm" data-testid="rotate-code" onClick={rotateCode}>New code</button>
            </div>
          </div>
        )}
        <SlideStage slide={pres.slides[idx]} qr={qr} sermonTitle={idx === 0 ? sermonTitleOf(pres) : null} className="presenter-stage" testid="presenter-slide" />
        <div className="controls">
          <button className="btn btn-secondary" data-testid="prev" onClick={() => go(-1)} disabled={idx === 0}>← Previous</button>
          <span style={{ alignSelf: 'center' }} data-testid="slide-counter">Slide {idx + 1} / {total}</span>
          <button className="btn btn-secondary" data-testid="next" onClick={() => go(1)} disabled={idx === total - 1}>Next →</button>
          <button className="btn btn-secondary" onClick={() => setBlack(v => !v)}>{black ? 'Unblack' : 'Black screen (B)'}</button>
          <button className="btn fullscreen-launch" data-testid="fullscreen-controls" onClick={enterFull}>Fullscreen</button>
        </div>
        {pres.slides[idx]?.notes && <div className="notes"><b>Notes:</b> {pres.slides[idx].notes}</div>}
        {published ? (
          <div className="qr-section">
            <h3 style={{ marginBottom: '1rem' }}>Scan for This Week's Bulletin</h3>
            <QRCodeSVG value={bulletinUrl} size={180} bgColor="#ffffff" fgColor="#0f0c29" includeMargin />
            <p className="small muted" style={{ marginTop: '1rem' }}>{bulletinUrl}</p>
          </div>
        ) : <div className="qr-section"><p className="muted">Publish this presentation from Review / Edit to show the audience QR code.</p></div>}
      </main>
      {black && !full && <div className="black-veil" onClick={() => setBlack(false)} />}
      {full && (
        <div className="fullscreen-overlay" data-testid="fs-overlay" data-fs-mode={fsMode.current} data-chrome={chromeOn ? 'shown' : 'hidden'} onMouseMove={revealChrome} onClick={onStageClick} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <SlideStage slide={pres.slides[idx]} qr={qr} sermonTitle={idx === 0 ? sermonTitleOf(pres) : null} className="fs-stage" fill />
          {black && <div className="black-veil" />}
          <div className={`fs-controls ${chromeOn ? 'show' : ''}`} onClick={e => e.stopPropagation()} onMouseMove={revealChrome}>
            <button aria-label="Previous slide" data-testid="fs-prev" onClick={() => go(-1)}>‹</button>
            <span data-testid="fs-counter">{idx + 1} / {total}</span>
            <button aria-label="Next slide" data-testid="fs-next" onClick={() => go(1)}>›</button>
            {liveOn && <span className={`dot ${live.remotes ? 'ok' : ''}`} title="Remote on" />}
            {remote && <span className={`dot ${phoneConnected ? 'ok' : ''}`} title={statusLine} />}
            {remote && <span className="fs-text" data-testid="fs-paired">{phoneConnected ? 'Paired' : 'Remote on'}</span>}
            {remote && <button className="fs-text" data-testid="fs-end-remote" onClick={stopRemote}>End remote</button>}
            <button aria-label="Exit fullscreen" data-testid="fs-exit" onClick={exitFull}>Exit</button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------- Phone remote (?remote=CODE) ----------
function RemoteControl({ code: initial, liveId, nav }) {
  const [code, setCode] = useState(liveId ? `live:${liveId}` : initial && validCode(initial) ? initial : '')
  const [entered, setEntered] = useState(initial || '')
  const [state, setState] = useState(null)
  const [status, setStatus] = useState({ state: 'deriving' })
  const [fsKind, setFsKind] = useState('off') // 'off' | 'api' | 'fallback' (iOS full-viewport)
  const ref = useRef(null)
  const shellRef = useRef(null)
  const origin = useRef(null)
  const lastNav = useRef(0)
  const handledPointer = useRef(false)
  const remoteLeave = useRef(false)
  const [chromeOn, revealChrome] = useRevealChrome()
  const clock0 = useRef(null)
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!state) return
    if (!clock0.current) clock0.current = Date.now()
    const id = setInterval(() => setElapsed(Date.now() - clock0.current), 1000)
    return () => clearInterval(id)
  }, [state])
  useEffect(() => {
    const nudge = () => ref.current?.nudge()
    const onVis = () => { if (document.visibilityState === 'visible') nudge() }
    window.addEventListener('online', nudge)
    window.addEventListener('pageshow', nudge)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('online', nudge)
      window.removeEventListener('pageshow', nudge)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [code])
  useEffect(() => bindFullscreenChange(() => {
    if (fullscreenElement()) { remoteLeave.current = false; setFsKind('api') }
    else if (!remoteLeave.current) setFsKind(k => (k === 'api' ? 'fallback' : k))
  }), [])
  useEffect(() => {
    const onKey = e => {
      if (e.key !== 'Escape') return
      remoteLeave.current = true
      setFsKind('off')
      exitFullscreen().catch(() => {})
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // Live (demo) mode also loads the full deck from the server so pictures and PDF pages show on the phone.
  const [deck, setDeck] = useState(null)
  useEffect(() => {
    if (!code) return
    setState(null)
    ref.current = liveId ? startLiveRemote(liveId, { onState: setState, onStatus: setStatus }) : startRemote(code, { onState: setState, onStatus: setStatus })
    return () => ref.current?.stop()
  }, [code])
  useEffect(() => {
    if (!liveId || !state?.deckId || deck?.id === state.deckId) return
    fetchServerDeck(state.deckId).then(d => d && setDeck(d)).catch(() => {})
  }, [state?.deckId])
  if (state && deck && deck.id === state.deckId && deck.slides?.length === state.total) {
    state.cur = deck.slides[state.idx] || state.cur
    state.next = deck.slides[state.idx + 1] || null
  }
  const send = c => ref.current?.send(c)
  // Same next/prev commands the on-screen buttons already send. One tap, one command.
  const navigateHalf = (e, fromPointer) => {
    const now = performance.now()
    if (now - lastNav.current < 450) return
    if (fromPointer && origin.current) {
      const dx = e.clientX - origin.current.x
      const dy = e.clientY - origin.current.y
      if (dx * dx + dy * dy > 24 * 24) return
    }
    if (!state || status.state !== 'connected') return
    const rect = e.currentTarget.getBoundingClientRect()
    const cmd = e.clientX - rect.left < rect.width / 2 ? 'prev' : 'next'
    if (cmd === 'prev' && state.idx <= 0) return
    if (cmd === 'next' && state.idx >= state.total - 1) return
    lastNav.current = now
    send({ c: cmd })
  }
  const enterRemoteFs = () => {
    const el = shellRef.current
    setFsKind('fallback')
    if (!el) return
    requestFullscreen(el).then(() => {
      if (fullscreenElement()) setFsKind('api')
    }).catch(() => setFsKind('fallback'))
  }
  const exitRemoteFs = () => {
    remoteLeave.current = true
    setFsKind('off')
    exitFullscreen().catch(() => {})
  }
  if (!code) {
    const ok = validCode(entered)
    return (
      <div className="app remote-app"><main className="main">
        <h2>Sunday Stroll remote</h2>
        <p className="muted">Type the {CODE_LEN}-character code shown on the presenter laptop (dashes optional).</p>
        <input data-testid="code-input" value={formatCode(entered)} onChange={e => setEntered(normalizeCode(e.target.value).slice(0, CODE_LEN))} placeholder="XXXXXX-XXXXXX-XXXXXX" autoCapitalize="characters" autoComplete="off" style={{ fontSize: '1.2rem', letterSpacing: '0.1em', textAlign: 'center' }} />
        {initial && !validCode(initial) && <p className="error-text" data-testid="code-error">That code isn't complete or valid. Codes are {CODE_LEN} characters.</p>}
        <button className="btn" disabled={!ok} style={{ marginTop: '1rem', width: '100%' }} onClick={() => { window.history.replaceState({}, '', `?remote=${entered}`); setCode(entered) }}>Connect</button>
      </main></div>
    )
  }
  const LABEL = { deriving: 'Securing connection…', connecting: 'Connecting…', waiting: 'Pairing with the laptop…', connected: 'Connected', notfound: 'Presenter not found', busy: 'Another phone is in control', ended: 'Remote session ended', lost: 'Connection lost, re-pair' }
  if (liveId) Object.assign(LABEL, { waiting: 'Joining the presentation…', notfound: 'Presentation is no longer live', ended: 'Presenter turned the remote off', lost: 'Reconnecting…' })
  const ok = status.state === 'connected'
  const bad = ['notfound', 'busy', 'ended', 'lost'].includes(status.state)
  const inFs = fsKind !== 'off'
  return (
    <div className={`app remote-app ${inFs ? 'remote-fs' : ''}`} ref={shellRef} data-fs-kind={fsKind}>
      {inFs && state ? (
        <div className={`remote-fs-view ${chromeOn ? 'chrome' : ''}`} data-testid="remote-fs" data-chrome={chromeOn ? 'shown' : 'hidden'} onMouseMove={revealChrome}>
          <div className="remote-fs-slide-wrap">
          <SlideStage slide={state.cur} sermonTitle={state.idx === 0 ? state.sermonTitle : null} className="remote-fs-stage" fill testid="remote-fs-slide" />
          <div
            className="remote-fs-hit"
            data-testid="remote-fs-hit"
            onPointerDown={e => {
              if (e.isPrimary === false) return
              handledPointer.current = false
              origin.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
            }}
            onPointerUp={e => {
              if (!origin.current || origin.current.id !== e.pointerId) return
              const dx = e.clientX - origin.current.x
              const dy = e.clientY - origin.current.y
              handledPointer.current = true
              origin.current = null
              revealChrome()
              if (dy > 70 && dy > Math.abs(dx)) { exitRemoteFs(); return }
              navigateHalf(e, true)
            }}
            onClick={e => {
              if (handledPointer.current) { handledPointer.current = false; e.preventDefault(); return }
              navigateHalf(e, false)
            }}
          >
            <div className="remote-fs-half left" data-testid="remote-fs-prev" />
            <div className="remote-fs-half right" data-testid="remote-fs-next" />
          </div>
          </div>
          <aside className="remote-fs-notes" data-testid="remote-fs-notes">
            <b>Notes</b>
            <p>{state.notes || 'No notes on this slide.'}</p>
          </aside>
          <div className="remote-fs-next" data-testid="remote-fs-next-slide">
            {state.next ? <SlideStage slide={state.next} className="remote-fs-next-stage" /> : <p className="muted">End</p>}
            <span>Next</span>
          </div>
          <div className={`remote-fs-chrome ${chromeOn ? 'show' : ''}`} data-fs-chrome>
            <span data-testid="remote-fs-counter">{state.idx + 1} / {state.total}{state.black ? ' · BLACK' : ''}</span>
            <span data-testid="remote-fs-timer">{clockText(elapsed)}</span>
            <button type="button" data-testid="remote-fs-exit" onClick={exitRemoteFs}>Exit</button>
          </div>
        </div>
      ) : <>
      <div className={`remote-bar ${ok ? 'ok' : bad ? 'bad' : ''}`} data-testid="remote-status" data-state={status.state}>{ok ? '● ' : '○ '}{LABEL[status.state] || status.state}{ok && status.via ? ` • ${status.via}` : ''}</div>
      <main className="main">
        {status.detail && <p className={bad ? 'error-text' : 'muted'} data-testid="remote-detail">{status.detail}</p>}
        {status.state !== 'connected' && status.state !== 'ended' && status.state !== 'busy' && <button className="btn" data-testid="r-retry" onClick={() => ref.current?.nudge()}>Retry</button>}
        {status.state === 'lost'
          ? <button className="btn" data-testid="r-repair" onClick={() => { ref.current?.repair(); window.location.reload() }}>Re-pair</button>
          : status.state === 'ended' || status.state === 'busy' || (liveId && status.state === 'notfound')
          ? (liveId ? <button className="btn" onClick={() => nav({ mode: 'remote-list' })}>Back to live presentations</button>
            : <button className="btn" onClick={() => { window.history.replaceState({}, '', '?remote'); setCode(''); setEntered('') }}>Enter a new code</button>)
          : state ? <>
          <div className="remote-title" data-testid="remote-title">{state.sermonTitle || state.title}</div>
          <div className="remote-label">Now: <b data-testid="remote-counter">{state.idx + 1} / {state.total}</b>{state.black && <span className="badge draft">BLACK</span>}</div>
          <SlideStage slide={state.cur} sermonTitle={state.idx === 0 ? state.sermonTitle : null} className="remote-cur" testid="remote-cur" />
          <div className="remote-buttons">
            <button className="btn btn-secondary big" data-testid="r-prev" onClick={() => send({ c: 'prev' })} disabled={!ok || state.idx === 0}>‹ Prev</button>
            <button className="btn big" data-testid="r-next" onClick={() => send({ c: 'next' })} disabled={!ok || state.idx >= state.total - 1}>Next ›</button>
          </div>
          <button className="btn fullscreen-launch" data-testid="remote-fullscreen" disabled={!ok} onClick={enterRemoteFs}>Fullscreen</button>
          <div className="remote-row">
            <button className="btn btn-secondary btn-sm" data-testid="r-black" disabled={!ok} onClick={() => send({ c: 'black' })}>{state.black ? 'Show slides' : 'Black screen'}</button>
            <select data-testid="r-goto" value={state.idx} disabled={!ok} onChange={e => send({ c: 'goto', slide: Number(e.target.value) })}>
              {state.titles.map((t, i) => <option key={i} value={i}>{i + 1}. {t}</option>)}
            </select>
          </div>
          {state.notes && <div className="notes"><b>Notes:</b> {state.notes}</div>}
          <div className="remote-label">Next:</div>
          {state.next ? <SlideStage slide={state.next} className="remote-next" /> : <p className="muted">End of presentation</p>}
        </> : !bad && <p className="muted">{liveId ? 'Connecting to the presenter laptop…' : 'Waiting for the presenter laptop… Make sure the presenter page is open with its Remote panel showing this code.'}</p>}
        {liveId
          ? <p className="small muted" style={{ marginTop: '1.5rem' }}><a href="remote.html" onClick={e => { e.preventDefault(); nav({ mode: 'remote-list' }) }} data-testid="back-to-list">‹ All live presentations</a></p>
          : <p className="small muted" style={{ marginTop: '1.5rem' }}>Code {formatCode(code)}</p>}
      </main>
      </>}
    </div>
  )
}

function ScriptureBlock({ d, i }) {
  if (!d.ref?.book) return <p className="warn-text" data-testid={i !== undefined ? `scripture-flag-${i}` : 'scripture-flag'}>{scriptureLabel(d)}</p>
  return (
    <>
      <div className="scripture"><a href={passageUrl(d.ref)} target="_blank" rel="noreferrer">{formatRef(d.ref)}</a></div>
      {d.also?.length > 0 && <p className="small muted" data-testid={i !== undefined ? `also-${i}` : undefined}>Also named on the slide: {d.also.join('; ')}</p>}
    </>
  )
}

// ---------- Client bulletin: sermon outline + devotionals all week; print/download day or week ----------
// Where a viewer's bulletin comes from, in order: share link in the hash (#z= compressed, #d= legacy),
// this browser's archive, the hosted copy (public/sessions), then the online copy on public relays (?b=ID.FP or &a=key).
function useSession(id, who = {}) {
  const hp = new URLSearchParams(window.location.hash.slice(1))
  const z = hp.get('z'), legacy = hp.get('d')
  const hash = z || legacy
  const immediate = (legacy && decodePortable(legacy)) || (!z && getPresentation(id)) || null
  const [pres, setPres] = useState(immediate)
  const [loading, setLoading] = useState(!immediate)
  const [progress, setProgress] = useState(null)
  const [failure, setFailure] = useState(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (immediate) return
    let live = true
    setLoading(true); setFailure(null)
    ;(async () => {
      let p = z ? await decompress(z) : null
      if (p) p = { ...p, id }
      if (!p && z) p = getPresentation(id)
      if (!p && id) p = await fetchServerSession(id)
      let fail = null
      if (!p && id && (who.a || who.f)) {
        const r = await fetchOnline(id, who, pr => live && setProgress(pr))
        p = r.pres; fail = r.pres ? null : r
      }
      if (live) { setPres(p); setFailure(p ? null : (fail || { reason: 'none' })); setLoading(false) }
    })()
    return () => { live = false }
  }, [id, who.a, who.f, hash, tries])
  return { pres, loading, hash, progress, failure, retry: () => setTries(t => t + 1) }
}

const FAIL_TEXT = {
  unreachable: r => `Couldn't reach any of the ${r.total} free relays that hold online bulletins. Check this phone's internet connection (some church or guest Wi-Fi blocks them; try mobile data).`,
  missing: r => `${r.reached} of ${r.total} relays answered, but none has this bulletin. It may be more than a week old, or the relays dropped it. Ask the presenter to open Sunday Stroll and publish it again, or to send the share link.`,
  deleted: () => 'The presenter removed this bulletin.',
  none: () => "This bulletin isn't available on this device yet. Ask the presenter for the share link."
}
function BulletinFailure({ failure, retry }) {
  return (
    <div className="app"><Header viewer nav={() => {}} /><main className="main">
      <p data-testid="bulletin-fail" data-reason={failure.reason}>{(FAIL_TEXT[failure.reason] || FAIL_TEXT.none)(failure)}</p>
      {failure.reason !== 'deleted' && failure.reason !== 'none' && <button className="btn" style={{ marginTop: '1rem' }} data-testid="bulletin-retry" onClick={retry}>Try again</button>}
    </main></div>
  )
}

// The link the audience QR should carry: the hosted copy if it exists, else the online (relay) copy, else local only.
function useAudienceUrl(pres) {
  const [hosted, setHosted] = useState(null)
  useEffect(() => { if (pres?.id) fetchServerSession(pres.id).then(p => setHosted(!!p)) }, [pres?.id])
  if (!pres) return { url: '', kind: 'none' }
  if (hosted) return { url: bulletinUrlFor(pres.id), kind: 'hosted' }
  if (pres.online?.f) return { url: bulletinUrlFor(pres.id, pres.online.f), kind: 'online' }
  if (pres.online?.a) return { url: `${base()}?session=${pres.id}&mode=bulletin&a=${pres.online.a}`, kind: 'online' }
  return { url: bulletinUrlFor(pres.id), kind: hosted === null ? 'checking' : 'local' }
}

async function shareLinkFor(pres) {
  return `${bulletinUrlFor(pres.id)}#z=${await compress(pres)}`
}

function ShareButton({ pres, testid = 'share-bulletin', label = 'Share bulletin link' }) {
  const [msg, setMsg] = useState('')
  const go = async () => {
    const url = await shareLinkFor(pres)
    window.__lastShareLink = url
    try {
      if (navigator.share && /Mobi|Android|iPhone/i.test(navigator.userAgent)) { await navigator.share({ title: sermonTitleOf(pres), url }); setMsg('Shared.'); return }
      await navigator.clipboard.writeText(url); setMsg(`Link copied (${url.length.toLocaleString()} characters). Paste it in a text, email or the church group chat.`)
    } catch { setMsg('Copy failed. Long-press to copy:'); }
  }
  return <span><button className="btn btn-secondary btn-sm" data-testid={testid} onClick={go}>{label}</button> <span className="small muted" data-testid={`${testid}-msg`}>{msg}</span></span>
}

function Bulletin({ id, who, nav }) {
  const { pres, loading, hash, progress, failure, retry } = useSession(id, who)
  const a = who?.a, f = who?.f
  if (loading) return <div className="app"><main className="main"><p className="muted" data-testid="bulletin-loading">{progress ? `Looking for this week's bulletin on the free relays… (try ${progress.attempt} of ${progress.of})` : 'Loading bulletin…'}</p></main></div>
  if (!pres) return <BulletinFailure failure={failure || { reason: 'none' }} retry={retry} />
  if (!hash && pres.status !== 'published') return <ViewerMessage msg="This bulletin hasn't been published yet." />
  // Highlight today only when today falls in this bulletin's week (Sunday the sermon was preached through Saturday).
  const todayIdx = (() => {
    if (!pres.weekOf) return new Date().getDay()
    const start = new Date(`${pres.weekOf}T00:00:00`)
    const diff = Math.floor((Date.now() - start.getTime()) / 86400000)
    return diff >= 0 && diff < 7 ? diff : -1
  })()
  const today = DAYS[todayIdx]
  const printUrl = (what, day) => `${base()}?session=${id}&mode=print&what=${what}${day !== undefined ? `&day=${day}` : ''}${a ? `&a=${a}` : ''}${f ? `&f=${f}` : ''}${window.location.hash || ''}`
  return (
    <div className="app">
      <Header nav={nav} viewer>
        <button className="btn btn-secondary" data-testid="print-week" onClick={() => window.open(printUrl('week'), '_blank')}>Print / PDF week</button>
        <button className="btn btn-secondary" data-testid="dl-week" onClick={() => downloadDevotionals(pres, pres.devotionals, 'html', 'week')}>Download week</button>
        <button className="btn btn-secondary" data-testid="dl-week-txt" onClick={() => downloadDevotionals(pres, pres.devotionals, 'txt', 'week')}>Save week (.txt)</button>
        <ShareButton pres={{ ...pres, id }} testid="copy-portable" label="Copy share link" />
      </Header>
      <main className="main devotional-page bulletin">
        <div className="bulletin-head">
          <div className="muted small">Sunday Stroll Through The Week • Camp Carroll</div>
          <h1 data-testid="bulletin-title">{sermonTitleOf(pres)}</h1>
          <div className="bulletin-sub">{pres.title}</div>
          <p className="muted">{pres.theme}{pres.weekOf ? ` • Week of ${new Date(`${pres.weekOf}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}` : ''}</p>
        </div>
        {pres.slides?.length > 0 && (
          <details className="devotional-card" data-testid="outline">
            <summary><b>Order of service &amp; sermon outline</b> ({pres.slides.length - 1} items)</summary>
            <ol style={{ margin: '0.75rem 0 0 1.25rem' }}>{pres.slides.slice(1).map(s => <li key={s.id}>{s.title}</li>)}</ol>
          </details>
        )}
        {pres.devotionals.map((d, i) => (
          <div key={d.day} className={`devotional-card ${d.day === today ? 'today' : ''}`} data-testid={`day-${i}`}>
            <h2>{d.day} <span className="muted small">{dayDate(pres.weekOf, i)}</span> {d.day === today && <span className="badge published">Today</span>}</h2>
            <h3 style={{ color: 'var(--accent-green)' }}>{d.title}</h3>
            <ScriptureBlock d={d} i={i} />
            <p>{d.reflection}</p>
            <p style={{ marginTop: '0.5rem' }}><b>Prayer:</b> {d.prayer}</p>
            <p style={{ marginTop: '0.5rem' }}><b>Today:</b> {d.action}</p>
            <div className="row-actions" style={{ marginTop: '1rem' }}>
              <button className="btn btn-secondary btn-sm" data-testid={`print-day-${i}`} onClick={() => window.open(printUrl('day', i), '_blank')}>Print day</button>
              <button className="btn btn-secondary btn-sm" data-testid={`dl-day-${i}`} onClick={() => downloadDevotionals(pres, [d], 'html', d.day)}>Download day</button>
            </div>
          </div>
        ))}
      </main>
    </div>
  )
}

// ---------- Print view (browser print-to-PDF) ----------
function PrintView({ route }) {
  const { pres, loading } = useSession(route.session, { a: route.a, f: route.f })
  const audience = useAudienceUrl(pres ? { ...pres, id: route.session } : null)
  useEffect(() => { if (pres && !route.noprint) setTimeout(() => window.print(), 400) }, [pres])
  if (loading) return <p style={{ padding: '2rem' }}>Loading…</p>
  if (!pres) return <p style={{ padding: '2rem' }}>Nothing to print.</p>
  if (route.what === 'slides') {
    return (
      <div className="print-root">
        {pres.slides.map((s, i) => (
          <div className="print-slide" key={s.id}>
            <SlideStage slide={s} qr={i === 0 && pres.status === 'published' ? audience.url : null} sermonTitle={i === 0 ? sermonTitleOf(pres) : null} className="print-stage" />
            <div className="ps-foot">{pres.title} • {i + 1}/{pres.slides.length}</div>
          </div>
        ))}
      </div>
    )
  }
  const idxs = route.what === 'day' ? [Number(route.day) || 0] : pres.devotionals.map((_, i) => i)
  return (
    <div className="print-root print-devos">
      <h1>{sermonTitleOf(pres)}</h1><p>{pres.title} • <i>{pres.theme}</i></p>
      {idxs.map(i => { const d = pres.devotionals[i]; return (
        <section key={d.day} data-testid={`print-day-${i}`}><h2>{d.day}{pres.weekOf ? ` (${dayDate(pres.weekOf, i)})` : ''}: {d.title}</h2><p className="ref">{scriptureLabel(d)}</p>{d.also?.length ? <p>Also named on the slide: {d.also.join('; ')}</p> : null}<p>{d.reflection}</p><p><b>Prayer:</b> {d.prayer}</p><p><b>Today:</b> {d.action}</p></section>
      ) })}
    </div>
  )
}

function ViewerMessage({ msg }) {
  return <div className="app"><Header viewer nav={() => {}} /><main className="main"><p>{msg}</p></main></div>
}

function NotFound({ nav, msg }) {
  return (
    <div className="app"><Header nav={nav} /><main className="main"><p>{msg || 'Presentation not found in this browser’s archive.'}</p>
      <button className="btn" style={{ marginTop: '1rem' }} onClick={() => nav({ mode: 'home' })}>Go to archive</button></main></div>
  )
}

export default App
