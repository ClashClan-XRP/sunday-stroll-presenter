// Realtime presenter <-> phone remote through the site's live hub (Durable Object WebSocket at /api/live).
// Works across devices and networks (laptop presenter, phone remote), not only between tabs.
// Demo mode: no pairing code. Any phone on the Remote page sees live presentations and can pick one.
import { wsUrl } from './api'

function socket(role, { onOpen, onMessage, onStatus }) {
  let ws = null, stopped = false, tries = 0, pingT = null, retryT = null
  const open = () => {
    if (stopped) return
    onStatus?.('connecting')
    try { ws = new WebSocket(wsUrl(`/api/live?role=${role}`)) } catch { schedule(); return }
    ws.onopen = () => { tries = 0; onStatus?.('open'); onOpen?.(); clearInterval(pingT); pingT = setInterval(() => send({ t: 'ping' }), 25000) }
    ws.onmessage = e => { let m; try { m = JSON.parse(e.data) } catch { return } if (m.t !== 'pong') onMessage?.(m) }
    ws.onclose = () => { clearInterval(pingT); if (!stopped) { onStatus?.('reconnecting'); schedule() } }
    ws.onerror = () => { try { ws.close() } catch {} }
  }
  const schedule = () => { clearTimeout(retryT); retryT = setTimeout(open, Math.min(8000, 500 * 2 ** tries++)) }
  const send = m => { if (ws?.readyState === 1) { ws.send(JSON.stringify(m)); return true } return false }
  open()
  return {
    send,
    nudge: () => { if (!ws || ws.readyState > 1) { tries = 0; open() } },
    stop: () => { stopped = true; clearInterval(pingT); clearTimeout(retryT); try { ws?.close(1000, 'bye') } catch {} },
    get ready() { return ws?.readyState === 1 }
  }
}

export const newLiveId = () => [...crypto.getRandomValues(new Uint8Array(9))].map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('')

// Presenter side. meta() -> { liveId, title, presenter, total, idx, deckId }, state() -> slide state for phones.
export function startLiveHost({ meta, state, onCommand, onStatus }) {
  let remotes = 0
  const report = (conn) => onStatus?.({ conn, remotes })
  const s = socket('presenter', {
    onOpen: () => { s.send({ t: 'announce', ...meta() }); s.send({ t: 'state', state: state() }) },
    onStatus: st => report(st === 'open' ? 'live' : st),
    onMessage: m => {
      if (m.t === 'need-state') s.send({ t: 'state', state: state() })
      else if (m.t === 'cmd') onCommand?.(m)
      else if (m.t === 'remote-joined' || m.t === 'remote-left') { remotes = m.remotes || 0; report('live') }
    }
  })
  return {
    broadcast: st => s.send({ t: 'state', state: st }),
    reannounce: () => s.send({ t: 'announce', ...meta() }),
    stop: () => { s.send({ t: 'off' }); setTimeout(() => s.stop(), 150) }
  }
}

// Remote page: the list of live presentations.
export function startLiveList({ onList, onStatus }) {
  const s = socket('remote', {
    onOpen: () => s.send({ t: 'list' }),
    onStatus,
    onMessage: m => { if (m.t === 'list') onList(m.items || []) }
  })
  return { refresh: () => s.send({ t: 'list' }) || s.nudge(), stop: s.stop }
}

// Remote control of one live presentation. Same shape as the code-pairing remote (send/stop/nudge/repair).
export function startLiveRemote(liveId, { onState, onStatus }) {
  let got = false
  const s = socket('remote', {
    onOpen: () => { onStatus({ state: 'waiting' }); s.send({ t: 'join', liveId }) },
    onStatus: st => { if (st !== 'open') onStatus({ state: st === 'connecting' && !got ? 'connecting' : 'lost', detail: st === 'reconnecting' ? 'Reconnecting to the live hub…' : undefined }) },
    onMessage: m => {
      if (m.t === 'state') { got = true; onState(m.state); onStatus({ state: 'connected', via: 'live hub' }) }
      else if (m.t === 'notfound') onStatus({ state: 'notfound', detail: 'That presentation is no longer live. Go back to the list.' })
      else if (m.t === 'ended') onStatus({ state: 'ended', detail: 'The presenter turned the remote off.' })
      else if (m.t === 'presenter-away') onStatus({ state: 'waiting', detail: 'Presenter laptop dropped off; waiting for it to come back…' })
      else if (m.t === 'presenter-back') s.send({ t: 'join', liveId })
    }
  })
  return {
    send: c => s.send({ t: 'cmd', ...c }),
    stop: () => { s.send({ t: 'leave' }); s.stop() },
    nudge: () => { s.nudge(); s.send({ t: 'join', liveId }) },
    repair: () => s.send({ t: 'join', liveId })
  }
}
