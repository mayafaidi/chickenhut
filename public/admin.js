const $ = id => document.getElementById(id);
const st = { view: 'all', rating: '', sort: 'newest', q: '' };
let pendingDelete = null, timer;

async function api(path, opts = {}) {
  const r = await fetch('/api/admin' + path, { credentials: 'same-origin',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {}, ...opts });
  if (r.status === 401 && path !== '/login') { showLogin(); throw new Error('unauth'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'حدث خطأ');
  return d;
}
function showLogin() { $('app').hidden = true; $('login').hidden = false; $('pw').focus(); }
function showApp() { $('login').hidden = true; $('app').hidden = false; refresh(); }

$('go').onclick = async () => {
  try { await api('/login', { method: 'POST', body: JSON.stringify({ password: $('pw').value }) }); $('pw').value = ''; showApp(); }
  catch (e) { const m = $('lmsg'); m.className = 'msg err'; m.textContent = e.message; }
};
$('pw').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('go').click();
  }
});
$('logout').onclick = async () => { await api('/logout', { method: 'POST', body: '{}' }).catch(() => {}); showLogin(); };

$('nav').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  st.view = b.dataset.v;
  document.querySelectorAll('#nav button').forEach(x => x.classList.toggle('active', x === b));
  loadList();
};
$('q').oninput = e => { clearTimeout(timer); timer = setTimeout(() => { st.q = e.target.value; loadList(); }, 250); };
$('rf').onchange = e => { st.rating = e.target.value; loadStats(); loadList(); };
$('sort').onchange = e => { st.sort = e.target.value; loadList(); };

async function loadStats() {
  const s = await api('/stats');
  $('s-avg').textContent = s.total ? s.average + ' / 5' : '–';
  $('s-total').textContent = s.total; $('s-com').textContent = s.comments;
  const max = Math.max(1, ...Object.values(s.distribution));
  $('chart').replaceChildren(...[5, 4, 3, 2, 1].map(n => {
    const b = document.createElement('button'); b.className = 'bar' + (String(n) === st.rating ? ' sel' : '');
    b.innerHTML = '<span></span><div class="track"><div class="fill"></div></div><b></b>';
    b.children[0].textContent = n + ' ★'; b.children[2].textContent = s.distribution[n];
    b.onclick = () => { st.rating = st.rating === String(n) ? '' : String(n); $('rf').value = st.rating; loadStats(); loadList(); };
    requestAnimationFrame(() => (b.querySelector('.fill').style.width = (s.distribution[n] / max) * 100 + '%'));
    return b;
  }));
}

async function loadList() {
  const qs = new URLSearchParams({ view: st.view, sort: st.sort, rating: st.rating, q: st.q });
  const rows = await api('/feedback?' + qs);
  const list = $('list'); list.replaceChildren();
  if (!rows.length) { list.innerHTML = '<div class="empty">لا توجد نتائج</div>'; return; }
  for (const f of rows) list.append(card(f));
}

function card(f) {
  const el = document.createElement('div');
  el.className = 'item' + (f.pinned ? ' pinned' : '') + (f.hidden ? ' hid' : '');
  const top = document.createElement('div'); top.className = 'top';
  const s = document.createElement('span'); s.className = 'st'; s.textContent = '★'.repeat(f.rating) + '☆'.repeat(5 - f.rating);
  const d = document.createElement('span');
  d.textContent = new Date(f.created_at).toLocaleString('ar', { dateStyle: 'medium', timeStyle: 'short' });
  const badges = [f.pinned && '📌 مثبّت', f.hidden && '🙈 مخفي', !f.hidden && !f.pinned && (f.approved ? '🌐 منشور' : '🕓 بانتظار المراجعة')].filter(Boolean).join(' · ');
  const tag = document.createElement('span'); tag.textContent = badges;
  top.append(s, tag, d);
  const p = document.createElement('p'); p.textContent = f.comment || 'تقييم بدون تعليق'; if (!f.comment) p.className = 'none';
  const acts = document.createElement('div'); acts.className = 'acts';
  const mk = (txt, cls, fn) => { const b = document.createElement('button'); b.textContent = txt; if (cls) b.className = cls; b.onclick = fn; acts.append(b); };
  mk(f.pinned ? '📌 إلغاء التثبيت' : '📌 تثبيت', f.pinned ? 'on' : '', () => patch(f.id, { pinned: !f.pinned }));
  mk(f.approved ? '🌐 إلغاء النشر' : '🌐 نشر', f.approved ? 'on' : '', () => patch(f.id, f.approved ? { approved: false, pinned: false } : { approved: true }));
  mk(f.hidden ? '👁 إظهار' : '🙈 إخفاء', f.hidden ? 'on' : '', () => patch(f.id, { hidden: !f.hidden }));
  mk('🗑 حذف', 'del', () => { pendingDelete = f.id; $('dlg').hidden = false; });
  el.append(top, p, acts); return el;
}

async function patch(id, body) { try { await api('/feedback/' + id, { method: 'PATCH', body: JSON.stringify(body) }); refresh(); } catch (e) { if (e.message !== 'unauth') alert(e.message); } }
$('no').onclick = () => { $('dlg').hidden = true; pendingDelete = null; };
$('yes').onclick = async () => {
  const id = pendingDelete; $('dlg').hidden = true; pendingDelete = null;
  try { await api('/feedback/' + id, { method: 'DELETE' }); refresh(); } catch (e) { if (e.message !== 'unauth') alert(e.message); }
};
const refresh = () => Promise.all([loadStats(), loadList()]).catch(() => {});

api('/me').then(showApp).catch(showLogin);
