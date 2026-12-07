// Server features live on sunday-stroll.gidhonlabs.dev. The GitHub Pages copy calls the same API (CORS allowed),
// so the live remote list, Google import and server-saved decks work from either address.
const SERVER = 'https://sunday-stroll.gidhonlabs.dev'
export const API_BASE = (() => {
  if (typeof window === 'undefined') return SERVER
  const h = window.location.hostname
  if (h === 'sunday-stroll.gidhonlabs.dev' || h.endsWith('.workers.dev')) return ''
  if (h === 'localhost' || h === '127.0.0.1') return window.localStorage?.getItem('ssp_api_base') ?? SERVER
  return SERVER
})()
export const apiUrl = p => `${API_BASE}${p}`
export const wsUrl = p => {
  const base = API_BASE || window.location.origin
  return base.replace(/^http/, 'ws') + p
}

// Edit keys for decks this browser saved to the server (the server only stores a hash).
const KEYS = 'ssp_edit_keys_v1'
const readKeys = () => { try { return JSON.parse(localStorage.getItem(KEYS) || '{}') } catch { return {} } }
export const editKeyFor = id => readKeys()[id] || null
export const ownsDeck = id => !!editKeyFor(id)
function setKey(id, key) { const k = readKeys(); k[id] = key; localStorage.setItem(KEYS, JSON.stringify(k)) }

export async function importFromLink(url, format = 'pptx') {
  const r = await fetch(apiUrl('/api/import'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, format }) })
  if (!r.ok) {
    let msg = `Import failed (${r.status}).`
    try { msg = (await r.json()).error || msg } catch {}
    throw new Error(msg)
  }
  return {
    buffer: await r.arrayBuffer(),
    kind: r.headers.get('x-import-kind') || 'pptx',
    title: decodeURIComponent(r.headers.get('x-import-title') || ''),
    source: r.headers.get('x-import-source') || ''
  }
}

export async function listServerDecks() {
  const r = await fetch(apiUrl('/api/decks'), { cache: 'no-store' })
  if (!r.ok) throw new Error(`decks ${r.status}`)
  return r.json()
}

const deckCache = new Map()
export const cachedServerDeck = id => deckCache.get(id) || null
export async function fetchServerDeck(id) {
  if (deckCache.has(id)) return deckCache.get(id)
  const r = await fetch(apiUrl(`/api/decks/${id}`), { cache: 'no-store' })
  if (!r.ok) return null
  const pres = await r.json()
  deckCache.set(id, pres)
  return pres
}

// Saves (creates or updates) a deck on the server. Returns { ok, editKey? } or { ok:false, error }.
export async function saveServerDeck(pres) {
  const key = editKeyFor(pres.id)
  try {
    const r = await fetch(apiUrl(`/api/decks/${pres.id}`), { method: 'PUT', headers: { 'content-type': 'application/json', ...(key ? { 'x-edit-key': key } : {}) }, body: JSON.stringify(pres) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return { ok: false, error: j.error || `HTTP ${r.status}`, status: r.status }
    if (j.editKey) setKey(pres.id, j.editKey)
    deckCache.set(pres.id, pres)
    return { ok: true }
  } catch (e) { return { ok: false, error: e.message || 'offline' } }
}

export async function makeDefault(id) {
  const key = editKeyFor(id)
  const r = await fetch(apiUrl(`/api/decks/${id}/default`), { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { 'x-edit-key': key } : {}) }, body: '{}' })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
  return j
}

export async function deleteServerDeck(id) {
  const key = editKeyFor(id)
  if (!key) return { ok: false }
  const r = await fetch(apiUrl(`/api/decks/${id}`), { method: 'DELETE', headers: { 'x-edit-key': key } })
  deckCache.delete(id)
  return { ok: r.ok }
}
