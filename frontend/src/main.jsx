import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './styles.css';

const COLORS = { Low: '#2e9e6b', Moderate: '#e0a800', High: '#f26b1d', 'Very High': '#c92a2a' };
const TYPES = ['Trapped by flooding', 'Medical emergency', 'Road blockage', 'Building flooding', 'Missing person', 'Other emergency'];
let token = sessionStorage.token;
async function api(path, body, method = body ? 'POST' : 'GET') {
  const r = await fetch('/api' + path, { method, body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) } });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
}
const values = e => { e.preventDefault(); return Object.fromEntries(new FormData(e.target)); };

function Map({ zones, reports }) {
  const box = useRef(), map = useRef(), layer = useRef();
  useEffect(() => {
    map.current = L.map(box.current).setView([13.04, 80.22], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap contributors' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => map.current.remove();
  }, []);
  useEffect(() => {
    layer.current.clearLayers();
    zones.forEach(z => L.circle([z.lat, z.lon], { radius: 2200, color: COLORS[z.level] }).bindTooltip(`${z.name}: ${z.level} (prototype)`).addTo(layer.current));
    reports.forEach(r => L.circleMarker([r.lat, r.lon], { radius: 8, color: '#0b1f3a', fillOpacity: 0.8 }).bindTooltip(`#${r.id} ${r.type}, ${r.status}`).addTo(layer.current));
  }, [zones, reports]);
  return <div ref={box} className="map" />;
}

function SOS({ done, fail }) {
  const [pos, setPos] = useState({ lat: '', lon: '' });
  const locate = () => navigator.geolocation.getCurrentPosition(p => setPos({ lat: p.coords.latitude, lon: p.coords.longitude }), () => fail('Location not shared. Type it in instead.'));
  const send = async e => {
    const form = e.target, v = values(e);
    try { await api('/reports', { ...v, people: +v.people, lat: +pos.lat, lon: +pos.lon }); form.reset(); done(); } catch (x) { fail(x.message); }
  };
  return <section className="card sos"><h2>Send an SOS or report</h2>
    <p className="warn">In immediate danger, call <a href="tel:112">112</a> first. Sending this does not guarantee rescue.</p>
    <form onSubmit={send}>
      <select name="type" aria-label="Emergency type">{TYPES.map(t => <option key={t}>{t}</option>)}</select>
      <input name="people" type="number" min="0" placeholder="People needing help" aria-label="People needing help" />
      <textarea name="description" required placeholder="What is happening? Nearest landmark?" aria-label="Description" />
      <input required type="number" step="any" placeholder="Latitude" aria-label="Latitude" value={pos.lat} onChange={e => setPos({ ...pos, lat: e.target.value })} />
      <input required type="number" step="any" placeholder="Longitude" aria-label="Longitude" value={pos.lon} onChange={e => setPos({ ...pos, lon: e.target.value })} />
      <button type="button" className="ghost" onClick={locate}>Share my location</button>
      <button className="alert">Send SOS</button>
    </form></section>;
}

function Dashboard({ user }) {
  const [risk, setRisk] = useState(null), [reports, setReports] = useState([]), [teams, setTeams] = useState([]);
  const [scenario, setScenario] = useState(''), [error, setError] = useState('');
  const boss = user.role === 'authority';
  const guard = p => p.catch(e => setError(e.message));
  const loadReports = () => guard(api('/reports').then(setReports));
  useEffect(() => { guard(api(`/risk?scenario=${scenario}`).then(setRisk)); }, [scenario]);
  useEffect(() => {
    loadReports(); guard(api('/teams').then(setTeams));
    const s = io({ auth: { token } }); s.on('changed', loadReports); s.on('connect', loadReports);
    return () => s.close();
  }, []);
  const update = (id, body) => guard(api(`/reports/${id}`, body, 'PATCH').then(loadReports));
  const open = reports.filter(r => !['closed', 'rejected', 'resolved'].includes(r.status));
  const actions = r => {
    if (boss && r.status === 'submitted') return ['under review'];
    if (boss && r.status === 'under review') return ['verified', 'rejected'];
    if (boss && r.status === 'resolved') return ['closed'];
    if (user.role === 'rescue') return { assigned: ['in progress'], 'in progress': ['resolved'] }[r.status] || [];
    return [];
  };
  return <main>
    {error && <p className="warn" role="alert" onClick={() => setError('')}>{error} (tap to dismiss)</p>}
    {risk && <>
      <div className="stats">
        <div><b>{risk.rain} mm</b>rain, next 24 h{risk.scenario && ' (scenario)'}</div>
        <div><b>{risk.weather.temp}°C</b>wind {risk.weather.wind} km/h</div>
        <div><b>{open.length}</b>open reports</div>
        <div><b>{open.filter(r => r.priority === 'Critical').length}</b>suggested critical</div>
      </div>
      <p className="muted">Weather: {risk.weather.source}, fetched {new Date(risk.weather.at).toLocaleTimeString()}. Risk levels are a prototype estimate, not an official warning.</p>
      {boss && <label>Rainfall scenario <select value={scenario} onChange={e => setScenario(e.target.value)}>
        <option value="">Live forecast</option>{[25, 50, 100, 150].map(n => <option key={n} value={n}>{n} mm (simulation)</option>)}</select></label>}
      <Map zones={risk.zones} reports={open} />
      <div className="zones">{risk.zones.map(z => <div key={z.name} style={{ borderColor: COLORS[z.level] }}><b>{z.name}: {z.level}</b>
        score {z.score}/100<small>{Object.entries(z.factors).map(([k, v]) => `${k} ${v}`).join(', ')}</small></div>)}</div>
    </>}
    {user.role === 'citizen' && <SOS done={loadReports} fail={setError} />}
    <section className="card"><h2>{boss ? 'Incident queue' : user.role === 'rescue' ? 'Assigned to your team' : 'Your reports'}</h2>
      {!reports.length && <p className="muted">Nothing here yet.</p>}
      {reports.map(r => <article key={r.id} className={r.priority}>
        <b>#{r.id} {r.type}</b><span className="tag">{r.status}</span>
        <p>{r.description}</p>
        <small>Suggested priority {r.priority}. {r.people} people. {new Date(r.created_at).toLocaleString()}. <a href={`https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lon}#map=17/${r.lat}/${r.lon}`} target="_blank" rel="noreferrer">Open location</a>
          {r.team && ` Team: ${r.team}.`}{boss && r.duplicate_of && ` Possible duplicate of #${r.duplicate_of}.`}{boss && r.analysis.missing.length > 0 && ` Missing: ${r.analysis.missing.join(', ')}.`}</small>
        <div className="actions">
          {actions(r).map(s => <button key={s} onClick={() => update(r.id, { status: s })}>Mark {s}</button>)}
          {boss && r.status === 'verified' && <select aria-label="Assign team" defaultValue="" onChange={e => update(r.id, { status: 'assigned', team_id: +e.target.value })}>
            <option value="" disabled>Assign a team</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
        </div></article>)}
    </section></main>;
}

function App() {
  const [user, setUser] = useState(JSON.parse(sessionStorage.user || 'null'));
  const [join, setJoin] = useState(false), [error, setError] = useState('');
  const submit = async e => {
    const v = values(e);
    try { const s = await api(join ? '/register' : '/login', v); token = sessionStorage.token = s.token; sessionStorage.user = JSON.stringify(s.user); setUser(s.user); }
    catch (x) { setError(x.message); }
  };
  return <><header><b>FloodGuard AI</b>{user && <button className="ghost" onClick={() => { sessionStorage.clear(); location.reload(); }}>Log out {user.name}</button>}</header>
    {user ? <Dashboard user={user} /> : <div className="landing">
      <div><h1>Predict danger. Protect people. Coordinate rescue.</h1><p>Rainfall, local risk and SOS reports in one place for citizens, officers and rescue teams.</p></div>
      <form className="card" onSubmit={submit}><h2>{join ? 'Create a citizen account' : 'Log in'}</h2>
        {join && <input name="name" required placeholder="Name" />}
        <input name="email" type="email" required placeholder="Email" /><input name="password" type="password" required placeholder="Password" />
        {error && <p className="warn">{error}</p>}
        <button>{join ? 'Register' : 'Log in'}</button>
        <button type="button" className="ghost dark" onClick={() => setJoin(!join)}>{join ? 'I have an account' : 'Create an account'}</button>
        <small>Demo: citizen@, admin@ or rescue@demo.test. Password demo1234.</small></form></div>}</>;
}
createRoot(document.getElementById('root')).render(<App />);
