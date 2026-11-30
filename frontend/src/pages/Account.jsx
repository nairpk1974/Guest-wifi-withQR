import { useCallback, useEffect, useState } from 'react'
import { api, fmt } from '../api'
import { useAuth } from '../auth'
import { Alert } from '../ui'

export default function Account() {
  const { user } = useAuth()
  const [data, setData] = useState({ items: [], days: 30, idle_days: 7 })
  const [err, setErr] = useState('')
  const load = useCallback(() => api.get('/api/auth/devices').then(setData).catch(e => setErr(e.message)), [])
  useEffect(() => { load() }, [load])

  const forget = async (d) => {
    if (!window.confirm(d.current ? 'Forget THIS PC? You will need your password and authenticator code next time.' : `Forget "${d.label}"?`)) return
    setErr('')
    try { await api.del(`/api/auth/devices/${d.id}`); load() } catch (ex) { setErr(ex.message) }
  }

  return (
    <div>
      <div className="page-head"><h1>My account</h1></div>
      <div className="card">
        <p><b>{user.full_name}</b> <span className="muted">({user.username})</span></p>
        <h3>Remembered PCs</h3>
        <p className="muted small">A remembered PC signs you in automatically for up to {data.days} days without password or authenticator code.
          It is forgotten earlier if unused for {data.idle_days} days, when you click <b>Sign out</b> on it, or when your password or MFA is reset.
          Tick <b>Remember this PC</b> on the sign-in page to add one.</p>
        <Alert>{err}</Alert>
        {data.items.length === 0 ? <p className="muted">No PCs are remembered.</p> : (
          <div className="table-wrap"><table className="table compact">
            <thead><tr><th>Device</th><th>Last used</th><th>Remembered until</th><th>IP</th><th></th></tr></thead>
            <tbody>{data.items.map(d => (
              <tr key={d.id}>
                <td>{d.label || 'Unknown'}{d.current && <span className="badge ok" style={{ marginLeft: 6 }}>this PC</span>}</td>
                <td>{fmt.dt(d.last_used_at)}</td><td>{fmt.dt(d.expires_at)}</td><td className="mono small">{d.ip}</td>
                <td><button className="btn ghost sm" onClick={() => forget(d)}>Forget</button></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
    </div>
  )
}
