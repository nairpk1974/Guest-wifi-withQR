import { useCallback, useEffect, useState } from 'react'
import { api, fmt } from '../api'
import { Alert, Field } from '../ui'

function LocationCard({ loc, onSaved }) {
  const [f, setF] = useState({ ...loc, portal_post_hosts: (loc.portal_post_hosts || []).join(', ') })
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [apiMsg, setApiMsg] = useState(null)
  const [omadaSites, setOmadaSites] = useState(null)
  const loadSites = async () => {
    setOmadaSites({ sites: [], message: 'Connecting to Omada…' })
    try { setOmadaSites(await api.get(`/api/network/sites?location_id=${loc.id}`)) } catch (ex) { setOmadaSites({ sites: [], message: ex.message }) }
  }
  const testApi = async () => {
    setApiMsg({ ok: true, message: 'Testing…' })
    try { setApiMsg(await api.post(`/api/admin/locations/${loc.id}/api-test`)) } catch (ex) { setApiMsg({ ok: false, message: ex.message }) }
  }
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })

  const save = async (e) => {
    e.preventDefault(); setErr(''); setOk('')
    try {
      await api.patch(`/api/admin/locations/${loc.id}`, {
        name: f.name, ssid: f.ssid, enabled: f.enabled, coa_host: f.coa_host || null, coa_port: Number(f.coa_port) || 3799,
        monitor_host: f.monitor_host || null, api_url: f.api_url || null,
        omada_site_id: f.omada_site_id || null, omada_web_url: f.omada_web_url || null, firewall_web_url: f.firewall_web_url || null,
        portal_post_hosts: f.portal_post_hosts.split(',').map(s => s.trim()).filter(Boolean),
      })
      setOk('Saved.'); onSaved()
    } catch (ex) { setErr(ex.message) }
  }

  return (
    <form className="card" onSubmit={save}>
      <h3>{loc.name} <span className="muted small">({loc.code} · RADIUS client “{loc.nas_shortname}”)</span></h3>
      <Alert>{err}</Alert><Alert kind="info">{ok}</Alert>
      <div className="form-grid">
        <Field label="Display name"><input value={f.name} onChange={set('name')} /></Field>
        <Field label="Guest SSID"><input value={f.ssid} onChange={set('ssid')} maxLength={32} /></Field>
        <Field label="Captive-portal post hosts" hint="FortiGate guest-interface address(es) the portal may send credentials to, e.g. 10.x.x.1:1000 — confirmed during discovery">
          <input value={f.portal_post_hosts} onChange={set('portal_post_hosts')} placeholder="host:port, host:port" /></Field>
        <Field label="RADIUS CoA/Disconnect host" hint="FortiGate IP that listens on UDP 3799"><input value={f.coa_host || ''} onChange={set('coa_host')} /></Field>
        <Field label="CoA port"><input type="number" value={f.coa_port} onChange={set('coa_port')} /></Field>
        <Field label="Monitor (ping) host"><input value={f.monitor_host || ''} onChange={set('monitor_host')} /></Field>
        <Field label="FortiGate API URL (optional)" hint="Read-only REST API used to show the MAC and device name on Wi-Fi requests, e.g. https://192.168.0.1:4434 (docs 17)">
          <input value={f.api_url || ''} onChange={set('api_url')} placeholder="https://firewall-ip:port" /></Field>
        <Field label="Omada site" hint={omadaSites ? omadaSites.message : `Click "Load Omada sites" after OMADA_${loc.code}_* is set in .env (docs 20)`}>
          <div className="row">
            <select value={f.omada_site_id || ''} onChange={set('omada_site_id')}>
              <option value="">— not linked —</option>
              {(omadaSites?.sites || []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              {f.omada_site_id && !(omadaSites?.sites || []).some(s => s.id === f.omada_site_id) && <option value={f.omada_site_id}>{f.omada_site_id}</option>}
            </select>
            <button type="button" className="btn ghost sm" onClick={loadSites}>Load Omada sites</button>
          </div>
        </Field>
        <Field label="Omada web address (button in the app)" hint="e.g. https://192.168.2.83 (the controller) or its tplinkcloud.com link">
          <input value={f.omada_web_url || ''} onChange={set('omada_web_url')} placeholder="https://…" /></Field>
        <Field label="FortiGate web address (button for super admins)" hint="e.g. https://192.168.0.1:4434">
          <input value={f.firewall_web_url || ''} onChange={set('firewall_web_url')} placeholder="https://…" /></Field>
        <label className="check"><input type="checkbox" checked={f.enabled} onChange={set('enabled')} /> Location enabled</label>
      </div>
      <ul className="status-list small">
        <li>CoA secret in server environment: {loc.coa_secret_configured ? <span className="badge ok">configured</span> : <span className="badge bad">missing</span>}</li>
        <li>FortiGate API token in server environment: {loc.api_token_configured ? <span className="badge ok">configured</span> : <span className="badge">not set</span>}
          {' '}<button type="button" className="btn ghost sm" onClick={testApi}>Test API</button>
          {apiMsg && <span className={`badge ${apiMsg.ok ? 'ok' : 'bad'}`} style={{ textTransform: 'none', marginLeft: 6 }}>{apiMsg.message}</span>}</li>
        <li>Last RADIUS packet: {fmt.dt(loc.last_radius_seen_at)}</li>
        <li>Last successful ping: {fmt.dt(loc.last_ping_ok_at)}</li>
      </ul>
      <button className="btn primary">Save {loc.code}</button>
    </form>
  )
}

export default function Locations() {
  const [locs, setLocs] = useState([])
  const [err, setErr] = useState('')
  const load = useCallback(() => api.get('/api/admin/locations').then(setLocs).catch(e => setErr(e.message)), [])
  useEffect(() => { load() }, [load])
  return (
    <div>
      <div className="page-head"><h1>Locations & firewall integration</h1></div>
      <p className="muted">RADIUS shared secrets and CoA secrets are set in the server's <code>.env</code> file, never here. The only FortiGate credential the application can hold is an optional read-only REST API token (also in <code>.env</code>).</p>
      <Alert>{err}</Alert>
      <div className="stack">{locs.map(l => <LocationCard key={l.id} loc={l} onSaved={load} />)}</div>
    </div>
  )
}
