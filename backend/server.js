import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { createServer } from 'node:http';
import { Server } from 'socket.io';

const { DATABASE_URL, JWT_SECRET, AI_URL } = process.env;
if (!JWT_SECRET) throw new Error('Set JWT_SECRET in backend/.env');
const db = new pg.Pool({ connectionString: DATABASE_URL });
const q = async (s, a) => (await db.query(s, a)).rows;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const app = express(), server = createServer(app), io = new Server(server);
io.use((s, next) => { try { jwt.verify(s.handshake.auth.token, JWT_SECRET); next(); } catch { next(new Error('unauthorised')); } });
app.use(helmet(), express.json({ limit: '50kb' }), rateLimit({ windowMs: 60000, limit: 200 }));
const auth = (req, res, next) => {
  try { req.user = jwt.verify((req.headers.authorization || '').slice(7), JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Please log in' }); }
};
const session = u => ({ token: jwt.sign({ id: u.id, role: u.role, team: u.team_id }, JWT_SECRET, { expiresIn: '8h' }), user: { name: u.name, role: u.role } });

app.post('/api/register', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email?.includes('@') || !(password?.length >= 8)) fail(400, 'Enter a name, email and password of 8+ characters');
  const [u] = await q('INSERT INTO users(name,email,password_hash) VALUES($1,$2,$3) RETURNING *', [name, email.toLowerCase(), await bcrypt.hash(password, 10)]);
  res.status(201).json(session(u));
});
app.post('/api/login', async (req, res) => {
  const [u] = await q('SELECT * FROM users WHERE email=$1', [String(req.body.email).toLowerCase()]);
  if (!u || !(await bcrypt.compare(String(req.body.password), u.password_hash))) fail(401, 'Wrong email or password');
  res.json(session(u));
});

// Simulated demo zones: real coordinates area, invented terrain and history values
const ZONES = [
  { name: 'Demo zone A', lat: 12.98, lon: 80.22, lowness: 0.9, history: 0.8 },
  { name: 'Demo zone B', lat: 13.04, lon: 80.23, lowness: 0.5, history: 0.4 },
  { name: 'Demo zone C', lat: 13.11, lon: 80.21, lowness: 0.2, history: 0.2 }
];
let cache;
async function weather() {
  if (cache && Date.now() - cache.at < 600000) return cache;
  try {
    const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=13.04&longitude=80.23&current=temperature_2m,precipitation,wind_speed_10m&hourly=precipitation&forecast_hours=24&timezone=Asia%2FKolkata', { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error();
    const d = await r.json();
    cache = { at: Date.now(), source: 'Open-Meteo forecast', temp: d.current.temperature_2m, wind: d.current.wind_speed_10m,
      rain24: Math.round(d.hourly.precipitation.reduce((a, b) => a + b, 0)), hours: d.hourly.precipitation };
  } catch { return cache || { at: Date.now(), source: 'UNAVAILABLE: simulated values', temp: 28, wind: 12, rain24: 60, hours: Array(24).fill(2.5) }; }
  return cache;
}
app.get('/api/risk', auth, async (req, res) => {
  const w = await weather(), scenario = req.query.scenario;
  const rain = scenario ? Number(scenario) : w.rain24;
  if (!Number.isFinite(rain)) fail(400, 'Invalid rainfall');
  const r = await fetch(AI_URL + '/risk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rain_mm: rain, zones: ZONES }) }).catch(() => null);
  if (!r?.ok) fail(502, 'Risk service is unavailable');
  res.json({ weather: w, rain, scenario: !!scenario, zones: await r.json() });
});

// Rule-based triage: a suggestion for a human operator, never a decision
function triage({ type, description, people }) {
  const hits = ['trapped', 'injur', 'breathing', 'unconscious', 'child', 'elderly', 'pregnan', 'wheelchair', 'rising'].filter(w => description.toLowerCase().includes(w));
  const urgent = ['Medical emergency', 'Trapped by flooding', 'Missing person'].includes(type);
  const priority = urgent && hits.length ? 'Critical' : urgent || hits.length > 1 ? 'High' : hits.length || people > 0 ? 'Medium' : 'Low';
  const missing = [!people && 'number of people', description.length < 30 && 'more detail'].filter(Boolean);
  return { priority, matched: hits, missing };
}
const SELECT = `SELECT r.id,r.type,r.description,r.people,r.priority,r.analysis,r.duplicate_of,r.status,r.team_id,r.created_at,
  ST_Y(r.location::geometry) lat,ST_X(r.location::geometry) lon,t.name team FROM reports r LEFT JOIN teams t ON t.id=r.team_id`;
app.get('/api/reports', auth, async (req, res) => {
  const { role, id, team } = req.user;
  const [where, args] = role === 'authority' ? ['', []] : role === 'rescue' ? ['WHERE r.team_id=$1', [team]] : ['WHERE r.citizen_id=$1', [id]];
  res.json(await q(`${SELECT} ${where} ORDER BY array_position(ARRAY['Critical','High','Medium','Low'],r.priority), r.id DESC`, args));
});
app.get('/api/teams', auth, async (req, res) => res.json(await q('SELECT * FROM teams')));
app.post('/api/reports', auth, async (req, res) => {
  if (req.user.role !== 'citizen') fail(403, 'Only citizens submit reports');
  const { type, description, people, lat, lon } = req.body;
  if (!type || !description || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) fail(400, 'Type, description and location are required');
  const a = triage({ type, description, people });
  const [dup] = await q(`SELECT id FROM reports WHERE type=$1 AND created_at > now()-interval '1 hour'
    AND ST_DWithin(location,ST_MakePoint($2,$3)::geography,150) ORDER BY id LIMIT 1`, [type, lon, lat]);
  const [r] = await q(`INSERT INTO reports(citizen_id,type,description,people,location,priority,analysis,duplicate_of)
    VALUES($1,$2,$3,$4,ST_MakePoint($5,$6),$7,$8,$9) RETURNING id`, [req.user.id, type, description, people || 0, lon, lat, a.priority, a, dup?.id]);
  io.emit('changed');
  res.status(201).json(r);
});
// current status -> [role, allowed next statuses]
const FLOW = { submitted: ['authority', ['under review']], 'under review': ['authority', ['verified', 'rejected']],
  verified: ['authority', ['assigned']], assigned: ['rescue', ['in progress']], 'in progress': ['rescue', ['resolved']], resolved: ['authority', ['closed']] };
app.patch('/api/reports/:id', auth, async (req, res) => {
  const [r] = await q('SELECT status,team_id FROM reports WHERE id=$1', [req.params.id]);
  const { status, team_id } = req.body, [role, next] = FLOW[r?.status] || [];
  if (!r || role !== req.user.role || !next.includes(status) || (role === 'rescue' && r.team_id !== req.user.team)) fail(403, 'That change is not allowed');
  if (status === 'assigned' && !team_id) fail(400, 'Choose a team');
  const [done] = await q('UPDATE reports SET status=$1, team_id=COALESCE($2,team_id) WHERE id=$3 AND status=$4 RETURNING id',
    [status, status === 'assigned' ? team_id : null, req.params.id, r.status]);
  if (!done) fail(409, 'Someone else updated this report');
  await q('INSERT INTO history(report_id,user_id,status) VALUES($1,$2,$3)', [req.params.id, req.user.id, status]);
  io.emit('changed');
  res.json(done);
});
app.use((e, req, res, next) => {
  const status = e.status || (/^(22|23)/.test(e.code) ? 400 : 500);
  if (status === 500) console.error(e);
  res.status(status).json({ error: e.status ? e.message : status === 400 ? 'Invalid or duplicate data' : 'Server error' });
});
server.listen(5000, () => console.log('API on http://localhost:5000'));
