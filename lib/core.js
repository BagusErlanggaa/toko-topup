const BASE = 'https://www.lanzstoreid.com/api/v1';

async function api(url, body) {
  const r = await fetch(BASE + url, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-API-ID': process.env.API_ID, 'X-API-KEY': process.env.API_KEY, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000)
  });
  const j = await r.json();
  if (!r.ok || j.success === false) throw new Error(j.message || 'Error ' + r.status);
  return j;
}

// Pengganti Redis di komputer sendiri (hilang saat server dimatikan)
const store = new Map();
function memory(op, key, val, ...opt) {
  let e = store.get(key);
  if (e && e.exp < Date.now()) { store.delete(key); e = undefined; }
  if (op === 'GET') return e ? e.val : null;
  if (op === 'EXPIRE') { if (e) e.exp = Date.now() + val * 1000; return 1; }
  if (op === 'INCR') { e = e || { val: 0, exp: Infinity }; e.val++; store.set(key, e); return e.val; }
  if (opt.includes('NX') && e) return null;
  const i = opt.indexOf('EX');
  store.set(key, { val, exp: i < 0 ? Infinity : Date.now() + opt[i + 1] * 1000 });
  return 'OK';
}

// Upstash Redis lewat REST. Semua key punya masa kedaluwarsa, jadi terhapus sendiri.
async function redis(...cmd) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url && !process.env.VERCEL) return memory(...cmd); // mode lokal
  if (!url) throw new Error('Redis belum dihubungkan.');
  const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

const sell = h => Math.ceil(Number(h) * (1 + Number(process.env.MARGIN || 0) / 100));

// Hanya game di daftar ini yang tampil. Tambah atau hapus nama sesukanya.
const GAMES = [
  "Mobile Legends", "Free Fire", "PUBG Mobile", "Honor of Kings", "Arena of Valor", "Magic Chess",
  "Roblox", "Aether Gazer", "Arena Breakout", "Asphalt 9", "AU2 Mobile", "Be The King",
  "Blood Strike", "Call of Duty", "Dragon Nest", "Dragonheir", "Eggy Party", "FC Mobile",
  "Football Master 2", "Garena", "Growtopia", "Guns of Glory", "Harry Potter", "Heroes Evolved",
  "Heroic Uncle Kim", "Honkai Impact 3", "Honkai Star Rail", "Identity V", "King of Avalon", "King's Choice",
  "Laplace M", "League of Legends", "LifeAfter", "Lords Mobile", "Metal Slug", "Moonlight Blade",
  "MU Origin 3", "Octopath", "One Punch Man", "Pixel Gun", "Point Blank", "PUBG New State",
  "Punishing Gray Raven", "Ragnarok M", "Ragnarok Origin", "Revelation", "Sausage Man", "Seal M",
  "Smash Legends", "Snowbreak", "Speed Drifters", "State of Survival", "Stumble Guys",
];
const norm = t => String(t).toLowerCase().replace(/[^a-z0-9]/g, '');
const gameIndex = category => GAMES.findIndex(g => norm(category).startsWith(norm(g)));

function onlyListed(list) {
  const found = new Set(list.map(s => gameIndex(s.category)));
  console.log('Tidak ditemukan di Lanzstore:', GAMES.filter((g, i) => !found.has(i)).join(', ') || '-');
  console.log('Kategori Lanzstore yang disembunyikan:', [...new Set(list.filter(s => gameIndex(s.category) < 0).map(s => s.category))].join(', ') || '-');
  return list.filter(s => gameIndex(s.category) >= 0).sort((a, b) => gameIndex(a.category) - gameIndex(b.category));
}

async function catalog() {
  const hit = await redis('GET', 'catalog:v2');
  if (hit) return JSON.parse(hit);
  const [g, p] = await Promise.all([api('/services/topup'), api('/services/premium-apps')]);
  const data = {
    game: onlyListed(g.data.filter(s => s.aktif !== false)).map(s => ({
      id: s.service_id, group: s.category, name: s.name, price: sell(s.harga) })),
    premium: p.data.filter(s => s.aktif !== false).flatMap(a => (a.variants || []).map(v => ({
      id: a.service_id, variant: v.variant_id, group: a.nama, name: v.nama, price: sell(v.harga), stock: v.stok })))
  };
  await redis('SET', 'catalog:v2', JSON.stringify(data), 'EX', 300);
  return data;
}

const send = (res, code, data) => { res.setHeader('Cache-Control', 'no-store'); res.status(code).json(data); };
module.exports = { api, redis, catalog, send };