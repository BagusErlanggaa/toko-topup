const $ = s => document.querySelector(s);
const rp = n => 'Rp ' + Number(n).toLocaleString('id-ID');
let data, tab = 'game', group, item, timer, phone = '';

function el(tag, text, onclick) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (onclick) { e.type = 'button'; e.onclick = onclick; }
  return e;
}
async function request(url, opt) {
  const r = await fetch(url, opt), j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
}
function render() {
  const q = $('#search').value.toLowerCase();
  const groups = [...new Set(data[tab].map(i => i.group))].filter(g => g.toLowerCase().includes(q));
  if (!groups.includes(group)) group = groups[0];
  $('#groups').replaceChildren(...groups.map(g => {
    const b = el('button', g, () => { group = g; pick(null); });
    b.className = g === group ? 'on' : '';
    b.setAttribute('aria-pressed', g === group);
    return b;
  }));
  $('#items').replaceChildren(...data[tab].filter(i => i.group === group).map(i => {
    const b = el('button', undefined, () => pick(i));
    b.append(el('span', i.name), el('b', i.stock === 0 ? 'Stok habis' : rp(i.price)));
    b.disabled = i.stock === 0;
    b.className = i === item ? 'sel' : '';
    b.setAttribute('aria-pressed', i === item);
    return b;
  }));
  if (!groups.length) $('#items').textContent = 'Produk tidak ditemukan. Coba kata lain.';
}
function pick(i) {
  item = i; render();
  $('#form').hidden = !i;
  if (!i) return;
  $('#picked').textContent = `${i.group} - ${i.name}`;
  $('#price').textContent = rp(i.price);
  $('#gameFields').hidden = tab !== 'game';
  $('[name=target]').required = tab === 'game';
  if (innerWidth < 800) $('#form').scrollIntoView({ behavior: 'smooth' });
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  tab = b.dataset.tab; $('#search').value = '';
  document.querySelectorAll('nav button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
  if (data) pick(null);
});
$('#search').oninput = () => data && render();

$('#form').onsubmit = async e => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target)), btn = $('#form .buy');
  f.phone = f.phone.replace(/[\s-]/g, '');
  btn.disabled = true; $('#error').textContent = '';
  try {
    const { id } = await request('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...f, type: tab, id: item.id, variant: item.variant }) });
    phone = f.phone.replace(/^\+/, '').replace(/^0/, '62');
    e.target.reset(); $('#shop').hidden = $('#form').hidden = true; $('#status').hidden = false;
    location.hash = id;
    poll(id);
  } catch (err) { $('#error').textContent = err.message; }
  btn.disabled = false;
};

const titles = { pay: 'Scan QRIS untuk bayar', process: 'Pembayaran diterima, sedang diproses', done: 'Pesanan selesai', problem: 'Pesanan bermasalah', expired: 'Tagihan kedaluwarsa' };
// tombol chat admin untuk aplikasi premium
const ADMIN_WA = '6285888460013';
const chat = el('a', 'Chat admin via WhatsApp');
chat.className = 'buy';
chat.target = '_blank';
chat.rel = 'noopener';
chat.hidden = true;
chat.style.cssText = 'display:block;box-sizing:border-box;padding:12px;margin-bottom:12px;border-radius:8px;background:#0b7a43;text-decoration:none';
$('#again').before(chat);

async function poll(id) {
  try {
    const o = await request('/api/order?id=' + id);
    $('#title').textContent = titles[o.state];
    $('#summary').textContent = `${o.product}, total ${rp(o.total)}` +
      (o.state === 'problem' ? `. ${o.message || ''} Hubungi admin dengan kode ${o.code}.` : '');
    if (o.state !== 'pay') $('#qr').replaceChildren();
    else if (!$('#qr').children.length) {
      if (o.qr && window.QRCode) new QRCode($('#qr'), { text: o.qr, width: 240, height: 240 });
      else { const img = el('img'); img.src = o.qrUrl; img.alt = 'Kode QRIS'; $('#qr').append(img); }
    }
    const info = { 'Kode bayar': o.code, Invoice: o.invoice, ...o.detail };
    $('#detail').replaceChildren(...Object.entries(info).filter(([k, v]) => v && k !== 'invoice_no')
      .flatMap(([k, v]) => [el('dt', k.replace(/_/g, ' ')), el('dd', typeof v === 'object' ? JSON.stringify(v, null, 2) : v)]));
    chat.hidden = !(o.type === 'premium' && ['process', 'done', 'problem'].includes(o.state));
    chat.href = `https://wa.me/${ADMIN_WA}?text=` + encodeURIComponent(
      `Halo admin, saya sudah bayar ${o.product}.\nKode bayar: ${o.code}${o.invoice ? '\nInvoice: ' + o.invoice : ''}`);
    $('#wa').hidden = o.state === 'pay';
    $('#wa').href = `https://wa.me/${phone}?text=` + encodeURIComponent(`${o.product}\n` + Object.entries(info).filter(([, v]) => v).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('\n'));
    if (['done', 'problem', 'expired'].includes(o.state)) return;
  } catch (err) { $('#summary').textContent = 'Koneksi terputus: ' + err.message; }
  timer = setTimeout(() => poll(id), 4000);
}
$('#again').onclick = () => { clearTimeout(timer); location.replace(location.pathname); };
// buka ulang halaman dengan link yang sama untuk melanjutkan pesanan
if (location.hash.length > 1) {
  $('#shop').hidden = true; $('#status').hidden = false;
  poll(location.hash.slice(1));
}
request('/api/catalog').then(d => { data = d; render(); })
  .catch(e => $('#items').textContent = 'Produk gagal dimuat: ' + e.message + '. Muat ulang halaman.');