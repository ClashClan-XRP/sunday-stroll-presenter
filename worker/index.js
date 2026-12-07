// Sunday Stroll server (Cloudflare Worker on sunday-stroll.gidhonlabs.dev).
//  /api/import       fetch a Google Slides / Docs / Drive "anyone with the link" file server-side
//  /api/decks        decks saved on the server (D1), so an upload is not stuck on one device
//  /api/live         realtime presenter <-> phone remote (Durable Object + WebSockets)
// Everything else is the static app (assets binding).
const PAGES_ORIGIN = 'https://clashclan-xrp.github.io'
const MAX_IMPORT = 40 * 1024 * 1024
const CHUNK = 900 * 1024 // D1 rows stay well under the 2 MB value limit
const MAX_DECK = 60 * 1024 * 1024

const cors = req => {
  const o = req.headers.get('Origin') || ''
  const ok = o === PAGES_ORIGIN || /^https:\/\/([a-z0-9-]+\.)?gidhonlabs\.dev$/.test(o) || /^http:\/\/localhost(:\d+)?$/.test(o)
  return ok ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Headers': 'content-type, x-edit-key', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS', 'Access-Control-Expose-Headers': 'x-import-kind, x-import-title, x-import-source', Vary: 'Origin' } : {}
}
const json = (req, data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(req) } })
const err = (req, status, error) => json(req, { error }, status)

async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('')
}
const randKey = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('')

// ---------- Google import ----------
// Accepts docs.google.com/presentation|document/d/<id>/..., drive.google.com/file/d/<id>/..., open?id=<id>, or a bare id.
export function parseGoogleLink(input) {
  const s = String(input || '').trim()
  let m = /docs\.google\.com\/presentation\/(?:u\/\d+\/)?d\/(?:e\/)?([\w-]{20,})/.exec(s)
  if (m) return { kind: 'slides', id: m[1], published: /\/d\/e\//.test(s) }
  m = /docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([\w-]{20,})/.exec(s)
  if (m) return { kind: 'docs', id: m[1] }
  m = /drive\.google\.com\/(?:file\/(?:u\/\d+\/)?d\/|open\?id=|uc\?(?:[^#]*&)?id=)([\w-]{20,})/.exec(s)
  if (m) return { kind: 'drive', id: m[1] }
  if (/^[\w-]{25,}$/.test(s)) return { kind: 'unknown', id: s }
  return null
}

function exportUrls(link, format) {
  const id = link.id
  if (link.kind === 'slides') {
    if (link.published) return [{ url: `https://docs.google.com/presentation/d/e/${id}/pub?output=${format === 'pdf' ? 'pdf' : 'pptx'}`, kind: format === 'pdf' ? 'pdf' : 'pptx' }]
    return format === 'pdf'
      ? [{ url: `https://docs.google.com/presentation/d/${id}/export/pdf`, kind: 'pdf' }]
      : [{ url: `https://docs.google.com/presentation/d/${id}/export/pptx`, kind: 'pptx' }]
  }
  if (link.kind === 'docs') return [{ url: `https://docs.google.com/document/d/${id}/export?format=pdf`, kind: 'pdf' }]
  // A .pptx/.pdf stored in Drive, or an id we can't classify: try Drive download, then Slides, then Docs.
  return [
    { url: `https://drive.google.com/uc?export=download&id=${id}`, kind: 'auto' },
    { url: `https://docs.google.com/presentation/d/${id}/export/${format === 'pdf' ? 'pdf' : 'pptx'}`, kind: format === 'pdf' ? 'pdf' : 'pptx' },
    { url: `https://docs.google.com/document/d/${id}/export?format=pdf`, kind: 'pdf' }
  ]
}

const sniff = u8 => (u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46 ? 'pdf' : u8[0] === 0x50 && u8[1] === 0x4b ? 'zip' : 'other')

async function handleImport(req) {
  let body
  try { body = await req.json() } catch { return err(req, 400, 'Send JSON: { "url": "<Google share link>" }') }
  const link = parseGoogleLink(body.url)
  if (!link) return err(req, 400, 'That does not look like a Google Slides, Docs or Drive link.')
  const format = body.format === 'pdf' ? 'pdf' : 'pptx'
  let lastStatus = 0
  for (const t of exportUrls(link, format)) {
    const r = await fetch(t.url, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 SundayStroll-Import' } })
    lastStatus = r.status
    if (!r.ok) continue
    const len = Number(r.headers.get('content-length') || 0)
    if (len > MAX_IMPORT) return err(req, 413, 'That file is larger than 40 MB.')
    const buf = new Uint8Array(await r.arrayBuffer())
    if (buf.byteLength > MAX_IMPORT) return err(req, 413, 'That file is larger than 40 MB.')
    const kind = sniff(buf)
    if (kind === 'other') { lastStatus = 401; continue } // an HTML sign-in / virus-scan page, not the file
    const cd = r.headers.get('content-disposition') || ''
    const fn = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1] || /filename="([^"]+)"/i.exec(cd)?.[1] || ''
    const title = decodeURIComponent(fn).replace(/\.(pptx|pdf)$/i, '')
    return new Response(buf, { headers: { 'content-type': kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'x-import-kind': kind === 'pdf' ? 'pdf' : 'pptx', 'x-import-title': encodeURIComponent(title), 'x-import-source': link.kind, 'cache-control': 'no-store', ...cors(req) } })
  }
  if (lastStatus === 401 || lastStatus === 403 || lastStatus === 404) return err(req, 403, 'Google would not share that file. In Google, click Share > General access > "Anyone with the link", then paste the link again.')
  return err(req, 502, `Google did not return the file (status ${lastStatus}). Try again, or download it as .pptx / .pdf and upload it.`)
}

// ---------- decks (D1) ----------
// decks: id, title, presenter, slides, status, size, chunks, edit_hash, is_default, archived, created_at, updated_at
// deck_chunks: deck_id, seq, data
const meta = r => ({ id: r.id, title: r.title, presenter: r.presenter, slides: r.slides, status: r.status, size: r.size, isDefault: !!r.is_default, archived: !!r.archived, createdAt: r.created_at, updatedAt: r.updated_at, server: true })

async function listDecks(req, env) {
  const { results } = await env.DB.prepare('SELECT id,title,presenter,slides,status,size,is_default,archived,seed,created_at,updated_at FROM decks ORDER BY is_default DESC, archived ASC, updated_at DESC LIMIT 200').all()
  const def = results.find(r => r.is_default)
  return json(req, { decks: results.map(r => ({ ...meta(r), demo: !!r.seed })), defaultId: def?.id || null, defaultClaimable: !def || !!def.seed })
}

async function getDeck(req, env, id) {
  const row = await env.DB.prepare('SELECT * FROM decks WHERE id=?').bind(id).first()
  if (!row) return err(req, 404, 'No deck with that id on the server.')
  const { results } = await env.DB.prepare('SELECT data FROM deck_chunks WHERE deck_id=? ORDER BY seq').bind(id).all()
  const text = results.map(r => r.data).join('')
  return new Response(text, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-deck-default': row.is_default ? '1' : '0', ...cors(req) } })
}

async function putDeck(req, env, id) {
  if (!/^[A-Z0-9]{6,16}$/.test(id)) return err(req, 400, 'Bad deck id.')
  const text = await req.text()
  if (text.length > MAX_DECK) return err(req, 413, 'Deck is too large to save on the server (60 MB).')
  let pres
  try { pres = JSON.parse(text) } catch { return err(req, 400, 'Deck must be JSON.') }
  if (!pres || pres.id !== id || !Array.isArray(pres.slides)) return err(req, 400, 'Deck id or slides missing.')
  const row = await env.DB.prepare('SELECT edit_hash, seed, is_default FROM decks WHERE id=?').bind(id).first()
  const key = req.headers.get('x-edit-key') || ''
  let newKey = null
  if (row) {
    if (!key || (await sha256(key)) !== row.edit_hash) return err(req, 403, 'This deck was saved from another device. Save it as a new copy instead.')
  } else newKey = randKey()
  const editHash = row ? row.edit_hash : await sha256(newKey)
  const now = new Date().toISOString()
  const chunks = []
  for (let i = 0; i < text.length; i += CHUNK) chunks.push(text.slice(i, i + CHUNK))
  const stmts = [
    env.DB.prepare('DELETE FROM deck_chunks WHERE deck_id=?').bind(id),
    env.DB.prepare(`INSERT INTO decks (id,title,presenter,slides,status,size,chunks,edit_hash,is_default,archived,seed,created_at,updated_at)
      VALUES (?1,?2,?3,?4,?5,?6,?7,?8,0,0,0,?9,?9)
      ON CONFLICT(id) DO UPDATE SET title=?2, presenter=?3, slides=?4, status=?5, size=?6, chunks=?7, updated_at=?9`)
      .bind(id, String(pres.title || 'Untitled').slice(0, 200), String(pres.presenter || '').slice(0, 80), pres.slides.length, pres.status === 'published' ? 'published' : 'draft', text.length, chunks.length, editHash, now),
    ...chunks.map((c, seq) => env.DB.prepare('INSERT INTO deck_chunks (deck_id, seq, data) VALUES (?,?,?)').bind(id, seq, c))
  ]
  await env.DB.batch(stmts)
  return json(req, { ok: true, id, editKey: newKey, updatedAt: now })
}

// The uploader of a deck may make it the default when the current default is the built-in demo
// (or when they also own the current default). The demo then stays in the archive.
async function setDefault(req, env, id) {
  const key = req.headers.get('x-edit-key') || ''
  const row = await env.DB.prepare('SELECT edit_hash FROM decks WHERE id=?').bind(id).first()
  if (!row) return err(req, 404, 'Save the deck to the server first.')
  if (!key || (await sha256(key)) !== row.edit_hash) return err(req, 403, 'Only the device that uploaded this deck can make it the default.')
  const cur = await env.DB.prepare('SELECT id, seed, edit_hash FROM decks WHERE is_default=1').first()
  let body = {}
  try { body = await req.json() } catch {}
  const curKeyOk = cur && body.currentDefaultKey && (await sha256(body.currentDefaultKey)) === cur.edit_hash
  if (cur && cur.id !== id && !cur.seed && !curKeyOk && cur.edit_hash !== row.edit_hash) return err(req, 409, 'Another deck is already the default. Its uploader can change it.')
  await env.DB.batch([
    env.DB.prepare('UPDATE decks SET is_default=0, archived=CASE WHEN seed=1 THEN 1 ELSE archived END WHERE is_default=1'),
    env.DB.prepare('UPDATE decks SET is_default=1, archived=0 WHERE id=?').bind(id)
  ])
  return json(req, { ok: true, defaultId: id })
}

async function deleteDeck(req, env, id) {
  const key = req.headers.get('x-edit-key') || ''
  const row = await env.DB.prepare('SELECT edit_hash, seed FROM decks WHERE id=?').bind(id).first()
  if (!row) return json(req, { ok: true })
  if (row.seed || !key || (await sha256(key)) !== row.edit_hash) return err(req, 403, 'Only the device that uploaded this deck can delete it from the server.')
  await env.DB.batch([env.DB.prepare('DELETE FROM deck_chunks WHERE deck_id=?').bind(id), env.DB.prepare('DELETE FROM decks WHERE id=?').bind(id)])
  return json(req, { ok: true })
}

// ---------- worker entry ----------
export default {
  async fetch(req, env) {
    const url = new URL(req.url)
    const p = url.pathname
    if (!p.startsWith('/api/')) return env.ASSETS.fetch(req)
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) })
    try {
      if (p === '/api/health') return json(req, { ok: true, live: true, decks: true, import: true })
      if (p === '/api/import' && req.method === 'POST') return await handleImport(req)
      if (p === '/api/live') {
        if (req.headers.get('Upgrade') !== 'websocket') return err(req, 426, 'WebSocket required.')
        return env.LIVE.get(env.LIVE.idFromName('hub')).fetch(req)
      }
      if (p === '/api/live/list') return env.LIVE.get(env.LIVE.idFromName('hub')).fetch(new Request(new URL('/list', req.url), { headers: req.headers }))
      if (p === '/api/decks' && req.method === 'GET') return await listDecks(req, env)
      const m = /^\/api\/decks\/([A-Za-z0-9]+)(\/default)?$/.exec(p)
      if (m) {
        if (m[2] && req.method === 'POST') return await setDefault(req, env, m[1])
        if (req.method === 'GET') return await getDeck(req, env, m[1])
        if (req.method === 'PUT') return await putDeck(req, env, m[1])
        if (req.method === 'DELETE') return await deleteDeck(req, env, m[1])
      }
      return err(req, 404, 'Not found.')
    } catch (e) {
      return err(req, 500, `Server error: ${e?.message || e}`)
    }
  }
}

// ---------- live hub (one Durable Object for the whole site) ----------
// Presenters announce a live presentation; phones list them, pick one and send next/prev/goto/black.
// Uses the WebSocket Hibernation API; who-is-who lives in each socket's attachment so it survives hibernation.
export class LiveHub {
  constructor(state, env) {
    this.state = state
    this.env = env
    this.last = new Map() // liveId -> last state (memory only; presenters resend on request)
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'))
  }

  presenters() {
    return this.state.getWebSockets('presenter').map(ws => ({ ws, a: ws.deserializeAttachment() || {} })).filter(x => x.a.liveId && x.a.on)
  }

  listing() {
    const seen = new Map()
    for (const { a } of this.presenters()) seen.set(a.liveId, { liveId: a.liveId, title: a.title, presenter: a.presenter, total: a.total || 0, idx: a.idx || 0, since: a.since, deckId: a.deckId || null })
    return [...seen.values()].sort((x, y) => (y.since || 0) - (x.since || 0))
  }

  send(ws, msg) { try { ws.send(JSON.stringify(msg)) } catch {} }
  broadcastList() {
    const items = this.listing()
    for (const ws of this.state.getWebSockets('remote')) this.send(ws, { t: 'list', items })
  }
  remotesFor(liveId) { return this.state.getWebSockets('remote').filter(ws => { const a = ws.deserializeAttachment() || {}; return !a.gone && a.liveId === liveId }) }
  presenterFor(liveId) { return this.presenters().find(x => x.a.liveId === liveId)?.ws }

  async fetch(req) {
    const url = new URL(req.url)
    if (url.pathname === '/list') return new Response(JSON.stringify({ items: this.listing() }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(req) } })
    const role = url.searchParams.get('role') === 'presenter' ? 'presenter' : 'remote'
    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)
    this.state.acceptWebSocket(server, [role])
    server.serializeAttachment({ role, rid: crypto.randomUUID().slice(0, 8) })
    if (role === 'remote') this.send(server, { t: 'list', items: this.listing() })
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws, raw) {
    let m
    try { m = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)) } catch { return }
    const a = ws.deserializeAttachment() || {}
    if (a.role === 'presenter') {
      if (m.t === 'announce') {
        const liveId = String(m.liveId || '').slice(0, 40)
        if (!liveId) return
        // one presenter socket per liveId: a reconnect replaces the old one
        for (const other of this.state.getWebSockets('presenter')) if (other !== ws && (other.deserializeAttachment() || {}).liveId === liveId) { try { other.close(4000, 'replaced') } catch {} }
        const next = { ...a, liveId, on: true, title: String(m.title || 'Untitled').slice(0, 160), presenter: String(m.presenter || 'Presenter').slice(0, 60), total: Number(m.total) || 0, idx: Number(m.idx) || 0, deckId: m.deckId ? String(m.deckId).slice(0, 20) : null, since: a.since || Date.now() }
        ws.serializeAttachment(next)
        this.send(ws, { t: 'announced', liveId })
        this.broadcastList()
        for (const r of this.remotesFor(liveId)) this.send(r, { t: 'presenter-back' })
      } else if (m.t === 'off') {
        const liveId = a.liveId
        ws.serializeAttachment({ ...a, on: false })
        this.broadcastList()
        for (const r of this.remotesFor(liveId)) this.send(r, { t: 'ended' })
      } else if (m.t === 'state' && a.liveId && a.on) {
        const st = m.state || {}
        this.last.set(a.liveId, st)
        const changed = st.idx !== a.idx || st.total !== a.total || (st.title && st.title !== a.title)
        if (changed) { ws.serializeAttachment({ ...a, idx: st.idx, total: st.total, title: st.title || a.title }); this.broadcastList() }
        for (const r of this.remotesFor(a.liveId)) this.send(r, { t: 'state', state: st })
      }
      return
    }
    // remote
    if (m.t === 'list') this.send(ws, { t: 'list', items: this.listing() })
    else if (m.t === 'join') {
      const liveId = String(m.liveId || '')
      const pres = this.presenterFor(liveId)
      ws.serializeAttachment({ ...a, liveId })
      if (!pres) { this.send(ws, { t: 'notfound' }); return }
      this.send(ws, { t: 'joined', liveId })
      const st = this.last.get(liveId)
      if (st) this.send(ws, { t: 'state', state: st })
      this.send(pres, { t: 'need-state', from: a.rid })
      this.send(pres, { t: 'remote-joined', rid: a.rid, remotes: this.remotesFor(liveId).length })
    } else if (m.t === 'leave') {
      ws.serializeAttachment({ ...a, liveId: null })
    } else if (m.t === 'cmd' && a.liveId) {
      const pres = this.presenterFor(a.liveId)
      if (!pres) { this.send(ws, { t: 'notfound' }); return }
      const c = ['next', 'prev', 'goto', 'black'].includes(m.c) ? m.c : null
      if (!c) return
      this.send(pres, { t: 'cmd', c, slide: Number(m.slide) || 0, on: typeof m.on === 'boolean' ? m.on : undefined, rid: a.rid })
    }
  }

  async webSocketClose(ws) {
    const a = ws.deserializeAttachment() || {}
    try { ws.serializeAttachment({ ...a, on: false, liveId: a.role === 'remote' ? null : a.liveId, gone: true }) } catch {}
    try { ws.close() } catch {}
    if (a.role === 'presenter' && a.liveId && a.on) {
      // still listed? (another socket may have replaced this one)
      const stillLive = this.presenters().some(x => x.ws !== ws && x.a.liveId === a.liveId)
      this.broadcastList()
      if (!stillLive) for (const r of this.remotesFor(a.liveId)) this.send(r, { t: 'presenter-away' })
    } else if (a.role === 'remote' && a.liveId) {
      const pres = this.presenterFor(a.liveId)
      if (pres) this.send(pres, { t: 'remote-left', rid: a.rid, remotes: Math.max(0, this.remotesFor(a.liveId).filter(x => x !== ws).length) })
    }
  }
  async webSocketError(ws) { return this.webSocketClose(ws) }
}
