// Hanya untuk dijalankan di komputer sendiri. Vercel tidak memakai file ini.
const http = require('http'), fs = require('fs'), path = require('path');
const routes = { '/api/catalog': require('./api/catalog'), '/api/order': require('./api/order') };
const files = { '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'], '/app.js': ['app.js', 'text/javascript'] };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.status = c => { res.statusCode = c; return res; };
  res.json = d => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(d)); };
  const f = files[url.pathname];
  if (f) {
    res.setHeader('Content-Type', f[1] + '; charset=utf-8');
    return res.end(fs.readFileSync(path.join(__dirname, 'public', f[0])));
  }
  const handler = routes[url.pathname];
  if (!handler) return res.status(404).end('Tidak ditemukan');
  req.query = Object.fromEntries(url.searchParams);
  let raw = '';
  for await (const c of req) { raw += c; if (raw.length > 2000) return res.status(413).end(); }
  try { req.body = raw ? JSON.parse(raw) : {}; } catch { return res.status(400).end(); }
  handler(req, res);
}).listen(3000, '127.0.0.1', () => console.log('Buka http://localhost:3000'));
