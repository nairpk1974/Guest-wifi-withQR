import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { useAuth } from '../auth'
import { Alert, Modal, PassCard } from '../ui'

const DEFAULT_HOURS = 4
const waited = (s) => s < 60 ? `${s}s` : `${Math.floor(s / 60)} min`
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const PERM = 'permanent'

function RequestRow({ r, durations, onDone, canPermanent, onIssued }) {
  const [hours, setHours] = useState(durations.includes(DEFAULT_HOURS) ? DEFAULT_HOURS : durations[0])
  const [until, setUntil] = useState('')
  const [allSites, setAllSites] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const act = async (fn) => {
    setBusy(true); setErr('')
    try { await fn(); onDone() } catch (ex) { setErr(ex.message); setBusy(false) }
  }
  const approve = () => {
    if (hours === PERM) {
      if (!window.confirm(`Give ${r.full_name} a PERMANENT Wi-Fi code?\n\nIt works on any number of their devices ${until ? `until ${until}` : 'until you revoke it'}. This device connects now; you will see the code to give them for other devices.`)) return
      return act(async () => onIssued(await api.post(`/api/guests/${r.id}/approve-permanent`,
        { all_sites: allSites, ...(until ? { valid_until: until } : {}) })))
    }
    return act(() => api.post(`/api/guests/${r.id}/approve`, { duration_hours: hours }))
  }
  const reject = () => {
    const reason = window.prompt(`Reason for declining ${r.full_name}?`, 'Not a registered visitor')
    if (reason === null) return
    act(() => api.post(`/api/guests/${r.id}/reject`, { reason: reason.trim().length >= 2 ? reason.trim() : 'Declined' }))
  }

  return (
    <div className="card request">
      <div className="request-main">
        <div>
          <h3>{r.full_name}</h3>
          <div className="muted">{r.mobile} · {r.location_code}</div>
          <div className="small"><b>{r.device || 'Unknown device'}</b>{r.hostname && <> · “{r.hostname}”</>}</div>
          <div className="small mono">{r.client_ip}{r.mac ? ` · ${r.mac}` : ''}{!r.mac && <span className="muted"> · MAC {r.lookup_enabled ? 'not seen yet' : 'shown after login'}</span>}</div>
          <div className="small muted" title={r.user_agent || ''}>Waiting {waited(r.waiting_seconds)}</div>
        </div>
        <div className="request-actions">
          <div className="seg">
            {durations.map(h => (
              <button type="button" key={h} className={hours === h ? 'on' : ''} onClick={() => setHours(h)} disabled={busy}>{h} h</button>
            ))}
            {canPermanent && <button type="button" className={hours === PERM ? 'on' : ''} onClick={() => setHours(PERM)} disabled={busy} title="Permanent code: any number of devices, until revoked">Permanent</button>}
          </div>
          {hours === PERM && (
            <>
              <label className="small muted">Valid until (optional) <input type="date" min={today()} value={until} onChange={e => setUntil(e.target.value)} disabled={busy} /></label>
              <label className="small"><input type="checkbox" checked={allSites} onChange={e => setAllSites(e.target.checked)} disabled={busy} /> Valid at all offices</label>
            </>
          )}
          <div className="row">
            <button className="btn primary" onClick={approve} disabled={busy}>{hours === PERM ? 'Approve as permanent' : `Approve ${hours} h`}</button>
            <button className="btn danger" onClick={reject} disabled={busy}>Decline</button>
          </div>
        </div>
      </div>
      <Alert>{err}</Alert>
    </div>
  )
}

export default function Requests() {
  const { can } = useAuth()
  const admin = can('super_admin')
  const [issued, setIssued] = useState(null)
  const [data, setData] = useState({ items: [], durations: [], window_minutes: 30 })
  const [err, setErr] = useState('')
  const [updated, setUpdated] = useState(null)

  const load = useCallback(() => {
    api.get('/api/requests').then(d => { setData(d); setErr(''); setUpdated(new Date()) }).catch(e => setErr(e.message))
  }, [])
  useEffect(() => {
    load()
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [load])

  return (
    <div>
      <div className="page-head">
        <h1>Wi-Fi requests</h1>
        <div className="row">
          <span className="muted small">Live · refreshes every 5 s{updated ? ` · ${updated.toLocaleTimeString('en-IN')}` : ''}</span>
          {admin && <Link className="btn ghost sm" to="/permanent?new=1">+ Manual permanent code</Link>}
        </div>
      </div>
      <p className="muted">Guests who tapped <b>Request access</b> on the Wi-Fi sign-in page. When you approve, their device connects automatically within a few seconds.
        Requests not answered within {data.window_minutes} minutes are cancelled. To cut someone off later, use <Link to="/sessions">Active sessions</Link> (disconnect) or revoke the visitor.</p>
      <Alert>{err}</Alert>
      {data.lookup_errors?.length > 0 && <Alert kind="info">Device lookup on the firewall failed ({data.lookup_errors.join('; ')}). Names and approvals still work; MAC shows after login.</Alert>}
      {data.items.length === 0 ? (
        <div className="card muted center">No one is waiting.</div>
      ) : data.items.map(r => <RequestRow key={r.id} r={r} durations={data.durations} onDone={load}
        canPermanent={admin} onIssued={setIssued} />)}
      {issued && (
        <Modal title="Permanent code created" onClose={() => setIssued(null)} wide>
          <Alert kind="info">The requesting device is connecting now. Give this code to {issued.guest_name} for their other devices. You can view or revoke it any time under Permanent codes.</Alert>
          <PassCard pass={issued} />
          <div className="row no-print">
            <button className="btn primary" onClick={() => window.print()}>Print</button>
            <Link className="btn ghost" to={`/permanent/${issued.guest_id}`}>Open code</Link>
            <button className="btn ghost" onClick={() => setIssued(null)}>Done</button>
          </div>
        </Modal>
      )}
    </div>
  )
}
