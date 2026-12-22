const crypto = require('crypto');
const { api, redis, catalog, send } = require('../lib/core');
const PAID = ['approved', 'success', 'sukses', 'berhasil', 'paid', 'lunas', 'settlement', 'settled', 'completed'];
const DEAD = ['rejected', 'failed', 'expired', 'cancelled', 'canceled'];
const save = (id, o) => redis('SET', 'o:' + id, JSON.stringify(o), 'EX', 86400);

async function create(b, ip) {
  const key = 'rl:' + ip, n = await redis('INCR', key);
  if (n === 1) await redis('EXPIRE', key, 600);
  if (n > 5) throw new Error('Terlalu banyak tagihan. Coba lagi 10 menit lagi.');
  const type = b.type === 'premium' ? 'premium' : 'game';
  const item = (await catalog())[type].find(i => i.id === b.id && (type === 'game' || i.variant === b.variant));
  if (!item || item.stock === 0) throw new Error('Produk tidak tersedia.');
  const target = String(b.target || '').trim(), zone = String(b.zone || '').trim();
  if (!/^(\+62|62|0)8\d{7,12}$/.test(b.phone || '')) throw new Error('Nomor telepon tidak valid.');
  if (type === 'game' && !/^[\w.#@ -]{3,40}$/.test(target)) throw new Error('ID game tidak valid.');
  if (zone && !/^[\w-]{1,20}$/.test(zone)) throw new Error('Zone ID tidak valid.');
  const id = crypto.randomBytes(16).toString('hex');
  const pay = (await api('/payment/create', { amount: Math.max(1000, item.price), ref_id: id })).data;
  const order = type === 'game'
    ? { tipe_produk: 'game_topup', service_id: item.id, target, ...(zone && { zone_id: zone }) }
    : { tipe_produk: 'premium_app', service_id: item.id, variant_id: item.variant, target: b.phone };
  await save(id, { order, state: 'pay', code: pay.kode_deposit, at: Date.now(),
    view: { type, product: `${item.group} - ${item.name}`, total: pay.total_pay, qr: pay.qris_str, qrUrl: pay.qris_url, code: pay.kode_deposit } });
  return id;
}

const DONE = ['success', 'sukses', 'berhasil', 'completed', 'complete', 'done', 'selesai', 'approved', 'delivered'];
const FAIL = ['failed', 'fail', 'gagal', 'rejected', 'error', 'cancelled', 'canceled', 'refunded'];

function apply(o, data = {}) {
  const inner = data.order || data;
  const { total_harga, provider_order_id, user_id, saldo, saldo_akun, ...safe } = inner;
  o.detail = safe;
  const s = String(inner.status || inner.status_pesanan || data.status || '').trim().toLowerCase();
  console.log('Cek pesanan', o.invoice, '| status terbaca:', s || '(kosong)');
  if (DONE.includes(s)) o.state = 'done';
  if (FAIL.includes(s)) o.state = 'problem';
}

// status bisa berada di beberapa tempat, tergantung bentuk respons
function paymentStatus(j) {
  const d = j.data || {};
  const found = [d.status, d.payment_status, d.status_pembayaran, d.deposit?.status, d.payment?.status, j.status]
    .find(v => typeof v === 'string' && v.trim());
  return String(found || '').trim().toLowerCase();
}

async function step(id, o) {
  if (o.state === 'pay') {
    const res = await api('/payment/' + encodeURIComponent(o.code));
    const st = paymentStatus(res);
    const { qris_str, qris_url, ...info } = res.data || {};
    console.log('Cek bayar', o.code, '| status terbaca:', st || '(kosong)', '|', JSON.stringify(info));
    if (PAID.includes(st)) {
      // kunci atomik: hanya satu request yang boleh membuat pesanan
      if (!await redis('SET', 'lock:' + id, 1, 'NX', 'EX', 86400)) return;
      o.state = 'process'; o.started = Date.now();
      await save(id, o);
      try {
        const r = (await api('/order', o.order)).data;
        o.invoice = r.invoice_no; apply(o, r);
      } catch (e) { // jangan diulang otomatis: risiko pesanan dobel
        o.state = 'problem'; o.message = e.message;
      }
    } else if (DEAD.includes(st) || Date.now() - o.at > 30 * 60e3) o.state = 'expired';
    else return;
  } else if (o.state === 'process' && o.invoice) {
    const res = await api('/order/' + encodeURIComponent(o.invoice));
    console.log('Jawaban pesanan:', JSON.stringify(res));
    apply(o, res.data);
  } else if (o.state === 'process' && Date.now() - o.started > 60000) {
    o.state = 'problem'; o.message = 'Status pesanan tidak pasti.';
  } else return;
  await save(id, o);
}

module.exports = async (req, res) => {
  try {
    if (req.method === 'POST') {
      const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'lokal').split(',')[0];
      return send(res, 201, { id: await create(req.body || {}, ip) });
    }
    const id = String(req.query.id || '');
    const raw = /^[a-f0-9]{32}$/.test(id) && await redis('GET', 'o:' + id);
    if (!raw) return send(res, 404, { error: 'Pesanan tidak ditemukan.' });
    const o = JSON.parse(raw);
    // cek ke Lanzstore paling cepat tiap 5 detik per pesanan
    if (['pay', 'process'].includes(o.state) && await redis('SET', 'chk:' + id, 1, 'NX', 'EX', 5))
      await step(id, o).catch(e => console.error(e.message));
    send(res, 200, { ...o.view, state: o.state, invoice: o.invoice, detail: o.detail, message: o.message });
  } catch (e) { send(res, 400, { error: e.message }); }
};