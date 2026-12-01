const LABELS = ['', 'سيئ', 'مقبول', 'جيد', 'جيد جدا', 'ممتاز'];
let rating = 0;
const $ = id => document.getElementById(id);
const stars = $('stars');
for (let i = 1; i <= 5; i++) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = '★'; b.setAttribute('aria-label', i + ' من 5');
  b.onmouseenter = () => paint(i, true);
  b.onfocus = () => paint(i, true);
  b.onclick = () => { rating = i; paint(i); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); $('send').disabled = false; };
  stars.appendChild(b);
}
stars.onmouseleave = () => paint(rating);
function paint(n, hover) {
  [...stars.children].forEach((s, i) => s.classList.toggle('on', i < n));
  $('label').textContent = LABELS[n] || '';
}
$('comment').oninput = e => ($('cnt').textContent = e.target.value.length);

function show(cls, text) { const m = $('msg'); m.className = 'msg ' + cls; m.textContent = text; }

$('send').onclick = async () => {
  $('send').disabled = true;
  try {
    const r = await fetch('/api/ratings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating, comment: $('comment').value }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'تعذر الإرسال');
    show('ok', 'شكرا لك! تم استلام تقييمك بنجاح 🌟');
    rating = 0; paint(0); $('comment').value = ''; $('cnt').textContent = 0;
  } catch (e) { show('err', e.message); $('send').disabled = rating === 0; }
};

async function load() {
  const list = $('list');
  try {
    const items = await (await fetch('/api/feedback')).json();
    list.replaceChildren();
    if (!items.length) { list.innerHTML = '<div class="empty">لا توجد آراء منشورة بعد</div>'; return; }
    for (const f of items) {
      const el = document.createElement('div'); el.className = 'fb' + (f.pinned ? ' pinned' : '');
      const meta = document.createElement('div'); meta.className = 'meta';
      const st = document.createElement('span'); st.className = 'st'; st.textContent = '★'.repeat(f.rating) + '☆'.repeat(5 - f.rating);
      const right = document.createElement('span');
      right.textContent = new Date(f.created_at).toLocaleDateString('ar', { year: 'numeric', month: 'long', day: 'numeric' });
      if (f.pinned) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = '📌 مثبّت'; right.append(t); }
      meta.append(st, right);
      const p = document.createElement('p'); p.textContent = f.comment;
      el.append(meta, p); list.append(el);
    }
  } catch { list.innerHTML = '<div class="empty">تعذر تحميل الآراء</div>'; }
}
load();
