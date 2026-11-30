import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, fmt } from '../api'
import { useAuth } from '../auth'
import { Alert } from '../ui'

const dur = (s) => {
  if (s == null || s === '') return ''
  const n = Number(s); if (!isFinite(n)) return String(s)
  const sec = n > 1e7 ? Math.floor(n / 1000) : n
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60)
  return h ? `${h} h ${m} min` : `${m} min`
}
const signal = (v) => v == null ? '' : (typeof v === 'number' && v < 0 ? `${v} dBm` : `${v}${typeof v === 'number' ? ' %' : ''}`)

export async function deviceCommand(locationId, mac, cmd, label) {
  const what = { reconnect: 'Disconnect (kick) this device from the access point? It can reconnect straight away if its pass is still valid.',
    block: 'Block this device on the guest Wi-Fi at the access points? It cannot connect again until unblocked.',
    unblock: 'Unblock this device?' }[cmd]
  if (!window.confirm(`${label || mac}\n\n${what}`)) return false
  let reason
  if (cmd === 'block') { reason = window.prompt('Reason for blocking (shown in the audit log):', ''); if (reason === null) return false }
  await api.post(`/api/network/${locationId}/clients/${encodeURIComponent(mac)}/${cmd}`, reason ? { reason } : {})
  return true
}

function Site({ s, staff, admin, onChanged, setErr, setMsg }) {
  const run = async (fn, ok) => { setErr(''); setMsg(''); try { if (await fn() !== false) { setMsg(ok); onChanged() } } catch (ex) { setErr(ex.message) } }
  const cmd = (c, cmdName) => run(() => deviceCommand(s.id, c.mac, cmdName, c.guest?.guest_name || c.name), {
    reconnect: `${c.mac} disconnected from the access point.`, block: `${c.mac} blocked.`, unblock: `${c.mac} unblocked.` }[cmdName])
  const toggleSsid = () => {
    const on = !s.guest_ssid.enabled
    if (!window.confirm(`${on ? 'Switch ON' : 'Switch OFF'} ${s.ssid} at ${s.name}?${on ? '' : '\n\nAll guests at this office lose Wi-Fi.'}`)) return
    run(() => api.post(`/api/network/${s.id}/guest-ssid`, { enable: on }), `${s.ssid} switched ${on ? 'on' : 'off'}.`)
  }
  const online = s.devices.filter(d => d.status === 'online').length
  return (
    <div className="card">
      <div className="page-head" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>{s.name}</h2>
        <div className="row">
          {s.omada_web_url && <a className="btn ghost sm" href={s.omada_web_url} target="_blank" rel="noreferrer">Open Omada</a>}
          {admin && s.firewall_web_url && <a className="btn ghost sm" href={s.firewall_web_url} target="_blank" rel="noreferrer">Open FortiGate</a>}
        </div>
      </div>
      {s.error ? <Alert>{s.error}</Alert> : <>
        <div className="row" style={{ alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <span><b>{online}</b> / {s.devices.length} devices online</span>
          <span><b>{s.clients.length}</b> guest{s.clients.length === 1 ? '' : 's'} on {s.ssid}{s.other_clients ? <span className="muted"> · {s.other_clients} on other networks</span> : null}</span>
          {s.guest_ssid ? (
            <span>Guest SSID: <span className={`badge ${s.guest_ssid.enabled ? 'ok' : 'bad'}`}>{s.guest_ssid.enabled ? 'on' : 'off'}</span>
              {admin && <button className="btn ghost sm" style={{ marginLeft: 6 }} onClick={toggleSsid}>{s.guest_ssid.enabled ? 'Switch off' : 'Switch on'}</button>}</span>
          ) : <span className="muted small">Guest SSID {s.ssid} not found in this Omada site</span>}
        </div>
        <h3>Access points & devices</h3>
        <div className="table-wrap"><table className="table compact">
          <thead><tr><th>Name</th><th>Model</th><th>IP / MAC</th><th>Status</th><th>Clients</th><th>Uptime</th></tr></thead>
          <tbody>{s.devices.length === 0 ? <tr><td colSpan={6} className="muted center">No devices.</td></tr> : s.devices.map(d => (
            <tr key={d.mac || d.name}><td>{d.name}</td><td className="small">{d.model}</td><td className="mono small">{d.ip}<br />{d.mac}</td>
              <td><span className={`badge ${d.status === 'online' ? 'ok' : 'bad'}`}>{d.status}</span></td><td>{d.clients}</td><td className="small">{dur(d.uptime)}</td></tr>))}
          </tbody></table></div>
        <h3>Guests connected to {s.ssid}</h3>
        <div className="table-wrap"><table className="table compact">
          <thead><tr><th>Guest</th><th>Device</th><th>IP / MAC</th><th>AP · signal</th><th>Down / Up</th><th>Connected</th><th></th></tr></thead>
          <tbody>{s.clients.length === 0 ? <tr><td colSpan={7} className="muted center">No guests connected.</td></tr> : s.clients.map(c => (
            <tr key={c.mac}>
              <td>{c.guest ? <><Link to={c.guest.permanent ? `/permanent/${c.guest.guest_id}` : `/visitors/${c.guest.guest_id}`}>{c.guest.guest_name}</Link>
                <div className="muted small">{c.guest.mobile} · {c.guest.status}{c.guest.session_live ? '' : ' · not signed in'}</div></>
                : <span className="muted">not signed in</span>}</td>
              <td className="small">{c.name || c.host || '—'}</td>
              <td className="mono small">{c.ip}<br />{c.mac}</td>
              <td className="small">{c.ap}<br />{signal(c.signal)}</td>
              <td className="small">{fmt.bytes(c.down)} / {fmt.bytes(c.up)}</td>
              <td className="small">{dur(c.uptime)}</td>
              <td>{staff && <div className="row">
                <button className="btn ghost sm" onClick={() => cmd(c, 'reconnect')} title="Disconnect at the access point">Kick</button>
                <button className="btn danger sm" onClick={() => cmd(c, 'block')} title="Block this device on the guest Wi-Fi">Block</button></div>}</td>
            </tr>))}
          </tbody></table></div>
        {s.blocked.length > 0 && <>
          <h3>Blocked devices</h3>
          <div className="table-wrap"><table className="table compact">
            <thead><tr><th>MAC</th><th>Guest</th><th>Reason</th><th>Blocked</th><th></th></tr></thead>
            <tbody>{s.blocked.map(b => (
              <tr key={b.mac}><td className="mono small">{b.mac}</td><td>{b.label || '—'}</td><td className="small">{b.reason || ''}</td>
                <td className="small">{fmt.dt(b.at)} · {b.by}</td>
                <td>{staff && <button className="btn ghost sm" onClick={() => cmd({ mac: b.mac, name: b.label }, 'unblock')}>Unblock</button>}</td></tr>))}
            </tbody></table></div>
        </>}
      </>}
    </div>
  )
}

export default function Network() {
  const { can } = useAuth()
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [updated, setUpdated] = useState(null)
  const load = useCallback(() => api.get('/api/network').then(d => { setData(d); setUpdated(new Date()) }).catch(e => setErr(e.message)), [])
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t) }, [load])

  return (
    <div>
      <div className="page-head">
        <h1>Wi-Fi network</h1>
        <div className="row"><span className="muted small">From the Omada controller · refreshes every 30 s{updated ? ` · ${updated.toLocaleTimeString('en-IN')}` : ''}</span>
          <button className="btn ghost sm" onClick={load}>Refresh</button></div>
      </div>
      <Alert>{err}</Alert><Alert kind="info">{msg}</Alert>
      {!data ? <p className="muted">Loading…</p> : !data.configured ? (
        <div className="card"><p>The Omada controller is not connected yet.</p>
          <p className="muted small">A Super Administrator adds the Omada Open API app details to the server's <code>.env</code> (docs 20), then picks the Omada site for each office under <b>Locations & firewalls</b>.</p></div>
      ) : <div className="stack">{data.locations.map(s => <Site key={s.id} s={s} staff={can('super_admin', 'reception')} admin={can('super_admin')}
        onChanged={load} setErr={setErr} setMsg={setMsg} />)}</div>}
    </div>
  )
}
