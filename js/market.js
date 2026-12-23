/* ตลาด: โพสต์ขายแบบตั้งราคาเอง (เฉพาะสมาชิกที่ผูกรหัส TWB) ผู้ซื้อทักผู้ขายเอง เว็บไม่ได้ถือเงิน
   กติกาบังคับที่ฐานข้อมูล (sql/listings.sql): create_listing / update_listing / set_listing_status
   ใช้ชิ้นส่วนร่วมกับหน้าประมูลผ่าน window.ldAu (js/auctions.js) */
(() => {
'use strict';

const sb = window.sb;
const { CATEGORIES, MAX_PHOTOS, esc, baht, nameOf, photoHTML, galleryHTML, bindGallery,
  avatarHTML, contactHTML, fillContacts, needTwbModal, photoPicker, uploadPhotos, closeModal } = window.ldAu;
const $ = sel => document.querySelector(sel);
const toast = msg => window.ldToast(msg);
const me = () => window.getCurrentProfile();
const isStaff = p => !!p && ['admin', 'moderator'].includes(p.role);

const SELLER = 'seller:profiles!listings_seller_id_fkey(id, username, display_name, avatar_url, page_name)';
const CARD_COLS = `id, seller_id, seller_code, title, category, beetle, price, image_url, status, created_at, ${SELLER}`;
const PAGE = 40;
const KEEP_DAYS = 7; /* ต้องตรงกับ sql/listings_cleanup.sql */
const STATUS = { active: 'พร้อมขาย', reserved: 'ติดจอง', sold: 'ขายแล้ว' };
/* ชนิดด้วงชุดเดียวกับห้องกระทู้ ใช้โลโก้เดียวกัน */
const BEETLES = { rhino: 'ด้วงกว่าง', stag: 'ด้วงคีม', flower: 'ด้วงดอกไม้' };
const PRICES = { '': 'ทุกราคา', '-500': 'ไม่เกิน ฿500', '500-1000': '฿500 - ฿1,000', '1000-3000': '฿1,000 - ฿3,000', '3000-': '฿3,000 ขึ้นไป', custom: 'กำหนดเอง...' };
const SORTS = { new: 'ใหม่สุด', cheap: 'ราคาต่ำไปสูง', dear: 'ราคาสูงไปต่ำ' };
const fmtDay = iso => new Date(iso).toLocaleDateString(window.LD_LOCALE || 'th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
const badge = (l, cls = '') => l.status === 'active' ? '' : `<span class="au-badge mk-${esc(l.status)} ${cls}">${STATUS[l.status]}</span>`;
const kindText = l => [BEETLES[l.beetle], l.category].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join(' · ');
const options = (map, sel) => Object.entries(map).map(([k, t]) => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(t)}</option>`).join('');

/* ================= รายการทั้งหมด ================= */

const NO_FILTER = { q: '', beetle: '', cat: '', price: '', min: '', max: '' };
const filter = { ...NO_FILTER, sort: 'new' };
const list = { items: [], total: 0, more: false, req: 0 };
let current = { tab: null, arg: null };

function priceRange() {
  const [a, b] = filter.price === 'custom' ? [filter.min, filter.max] : filter.price.split('-');
  let min = Number(a) || 0, max = Number(b) || 0;
  if (min && max && min > max) [min, max] = [max, min]; /* กรอกสลับช่อง */
  return [min, max];
}
const isFiltering = () => !!(filter.q.trim() || filter.beetle || filter.cat || priceRange().some(Boolean));

/* กรอง ค้นหา และเรียงที่ฐานข้อมูล ดึงทีละ 40 รายการ รายการที่ขายแล้วไม่แสดงในตลาด */
async function fetchPage(append) {
  const req = ++list.req;
  let q = sb.from('listings').select(CARD_COLS, { count: 'exact' }).in('status', ['active', 'reserved']);
  if (filter.beetle) q = q.eq('beetle', filter.beetle);
  if (filter.cat) q = q.eq('category', filter.cat);
  const [min, max] = priceRange();
  if (min) q = q.gte('price', min);
  if (max) q = q.lte('price', max);
  const word = filter.q.trim().replace(/[\\%_]/g, '\\$&');
  if (word) q = q.ilike('title', `%${word}%`);
  if (filter.sort !== 'new') q = q.order('price', { ascending: filter.sort === 'cheap' });
  const from = append ? list.items.length : 0;
  const { data, error, count } = await q.order('created_at', { ascending: false }).order('id').range(from, from + PAGE - 1);
  if (req !== list.req) return false; /* มีการกรอง/ค้นหาใหม่กว่านี้แล้ว */
  if (error) throw error;
  if (append) {
    const have = new Set(list.items.map(l => l.id));
    list.items.push(...data.filter(l => !have.has(l.id)));
  } else list.items = data;
  list.total = count || 0;
  list.more = from + data.length < list.total && data.length > 0;
  return true;
}

const cardHTML = l => `
  <a class="mk-card" href="#market/${esc(l.id)}">
    <div class="mk-card-photo">${photoHTML(l)}${badge(l, 'mk-st')}</div>
    <div class="mk-card-body">
      <strong class="mk-card-price">${baht(l.price)}</strong>
      <b class="mk-card-title" data-no-tr>${esc(l.title)}</b>
      <small>${kindText(l)}</small>
      <small class="mk-card-seller"><i class="ph-fill ph-seal-check"></i><span data-no-tr>${esc(nameOf(l.seller))}</span></small>
    </div>
  </a>`;

function renderItems() {
  const box = $('#mk-items');
  if (!box) return;
  $('#mk-count').textContent = `พบ ${list.total.toLocaleString('en-US')} รายการ`;
  $('#mk-clear').hidden = !isFiltering();
  if (list.items.length) {
    box.innerHTML = `<div class="mk-grid">${list.items.map(cardHTML).join('')}</div>
      ${list.more ? '<div class="mk-more"><button type="button" class="btn ghost" id="mk-more">โหลดเพิ่ม</button></div>' : ''}`;
  } else {
    box.innerHTML = `<div class="mb-empty"><i class="ph-fill ph-storefront"></i>${isFiltering()
      ? '<p>ไม่พบรายการที่ตรงกับตัวกรอง</p><button type="button" class="btn ghost" id="mk-clear-2">ล้างตัวกรอง</button>'
      : '<p>ยังไม่มีโพสต์ขาย</p><button type="button" class="btn primary" id="mk-new-2">โพสต์ขายรายการแรก</button>'}</div>`;
  }
  const more = $('#mk-more'); if (more) more.addEventListener('click', () => { more.disabled = true; loadItems(true); });
  const clear = $('#mk-clear-2'); if (clear) clear.addEventListener('click', clearFilters);
  const first = $('#mk-new-2'); if (first) first.addEventListener('click', openCreate);
}

async function loadItems(append = false) {
  try { if (await fetchPage(append)) renderItems(); }
  catch (err) {
    if (append) { toast('โหลดไม่สำเร็จ: ' + err.message); renderItems(); return; }
    const box = $('#mk-items');
    if (box) box.innerHTML = `<div class="empty">โหลดไม่สำเร็จ: ${esc(err.message)}</div>`;
  }
}

function clearFilters() { Object.assign(filter, NO_FILTER); showList(); }

function showList() {
  const root = $('#market-root');
  const tile = (k, name, img) => `<button type="button" class="mk-kind" data-b="${k}" aria-pressed="${filter.beetle === k}">${img}<span>${name}</span></button>`;
  root.innerHTML = `
    <div class="au-head">
      <div><h1 class="au-h1">ตลาดด้วง</h1><p class="mk-lead">ผู้ขายทุกคนยืนยันรหัส TWB แล้ว</p></div>
      <button type="button" class="btn au-gold" id="mk-new"><i class="ph ph-plus"></i>โพสต์ขาย</button>
    </div>
    <div class="mk-kinds" role="group" aria-label="ชนิดด้วง">
      ${tile('', 'ทั้งหมด', '<i class="ph-fill ph-storefront"></i>')}
      ${Object.entries(BEETLES).map(([k, t]) => tile(k, t, `<img src="img/forum/${k}.webp" alt="" width="52" height="52">`)).join('')}
    </div>
    <div class="mk-filters">
      <div class="mk-q"><i class="ph ph-magnifying-glass"></i><input type="search" id="mk-q" placeholder="ค้นหาชื่อรายการ" aria-label="ค้นหาชื่อรายการ" maxlength="60" value="${esc(filter.q)}"></div>
      <label><span>ประเภท</span><select id="mk-fcat">${options({ '': 'ทุกประเภท', ...Object.fromEntries(CATEGORIES.map(c => [c, c])) }, filter.cat)}</select></label>
      <label><span>ราคา</span><select id="mk-fprice">${options(PRICES, filter.price)}</select></label>
      <div class="mk-range" id="mk-range"${filter.price === 'custom' ? '' : ' hidden'}>
        <input type="number" id="mk-min" inputmode="numeric" min="0" placeholder="ต่ำสุด (บาท)" aria-label="ราคาต่ำสุด" value="${esc(filter.min)}">
        <span>ถึง</span>
        <input type="number" id="mk-max" inputmode="numeric" min="0" placeholder="สูงสุด (บาท)" aria-label="ราคาสูงสุด" value="${esc(filter.max)}">
      </div>
    </div>
    <div class="mk-bar"><span id="mk-count" role="status"></span>
      <button type="button" class="mb-link" id="mk-clear" hidden>ล้างตัวกรอง</button>
      <select id="mk-sort" aria-label="เรียงตาม">${options(SORTS, filter.sort)}</select></div>
    <div id="mk-items"><div class="skel skel-row"></div><div class="skel skel-row"></div></div>
    <button type="button" class="mk-law" data-ldn-open><i class="ph-fill ph-warning-octagon"></i><span>ห้ามขายแมลงคุ้มครอง 20 ชนิด กดดูรายชื่อ</span></button>`;
  $('#mk-new').addEventListener('click', openCreate);
  $('#mk-clear').addEventListener('click', clearFilters);
  root.querySelectorAll('.mk-kind').forEach(b => b.addEventListener('click', () => {
    filter.beetle = b.dataset.b;
    root.querySelectorAll('.mk-kind').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    loadItems();
  }));
  $('#mk-fcat').addEventListener('change', e => { filter.cat = e.target.value; loadItems(); });
  $('#mk-sort').addEventListener('change', e => { filter.sort = e.target.value; loadItems(); });
  $('#mk-fprice').addEventListener('change', e => {
    filter.price = e.target.value;
    $('#mk-range').hidden = filter.price !== 'custom';
    if (filter.price === 'custom') $('#mk-min').focus();
    loadItems();
  });
  let wait = null;
  [['#mk-q', 'q'], ['#mk-min', 'min'], ['#mk-max', 'max']].forEach(([sel, key]) => $(sel).addEventListener('input', e => {
    filter[key] = e.target.value;
    clearTimeout(wait);
    wait = setTimeout(loadItems, 300);
  }));
  loadItems();
}

/* ================= หน้ารายละเอียด ================= */

async function showDetail(id) {
  const root = $('#market-root');
  const still = () => current.tab === 'market' && current.arg === id;
  root.innerHTML = '<div class="skel" style="height:320px"></div>';
  const { data: l, error } = await sb.from('listings').select(`*, ${SELLER}`).eq('id', id).neq('status', 'removed').maybeSingle();
  if (!still()) return;
  if (error || !l) {
    root.innerHTML = `<div class="au-topbar"><button type="button" class="mb-back" id="mk-back"><i class="ph ph-arrow-left"></i>กลับไปตลาด</button></div>
      <div class="empty">${error && error.code !== '22P02' ? 'โหลดไม่สำเร็จ: ' + esc(error.message) : 'ไม่พบโพสต์ขายนี้ อาจถูกลบไปแล้ว'}</div>`;
    $('#mk-back').addEventListener('click', () => window.go('market'));
    return;
  }
  renderDetail(l);
}

function renderDetail(l) {
  const root = $('#market-root');
  const p = me();
  const mine = !!p && p.id === l.seller_id;
  let action;
  if (mine) {
    action = `
      <div class="mk-status" role="group" aria-label="สถานะโพสต์ขาย">${Object.entries(STATUS).map(([k, t]) =>
        `<button type="button" data-st="${k}" aria-pressed="${l.status === k}">${t}</button>`).join('')}</div>
      ${l.status === 'sold' ? `<div class="au-note"><span>ไม่แสดงในตลาดแล้ว ระบบจะลบโพสต์และรูปให้เองหลังวันที่</span> <b>${fmtDay(new Date(l.updated_at).getTime() + KEEP_DAYS * 86400e3)}</b> <span>ถ้ากดผิด เปลี่ยนสถานะกลับได้ก่อนวันนั้น</span></div>` : ''}
      <button type="button" class="btn primary mk-share" style="justify-content:center"><i class="ph-fill ph-share-network"></i>แชร์โพสต์ขายนี้</button>
      <div class="mk-own">
        ${l.status === 'sold' ? '' : '<button type="button" class="btn ghost" id="mk-edit"><i class="ph ph-pencil-simple"></i>แก้ไข</button>'}
        <button type="button" class="btn ghost mk-del" id="mk-del"><i class="ph ph-trash"></i>ลบโพสต์</button>
      </div>`;
  } else {
    action = l.status === 'sold' ? '<div class="au-note">รายการนี้ขายแล้ว</div>'
      : `${l.status === 'reserved' ? '<div class="au-note">มีคนจองรายการนี้อยู่ ทักถามผู้ขายไว้ก่อนได้</div>' : ''}
        ${contactHTML('สนใจซื้อ ติดต่อผู้ขายได้เลย', l.seller)}
        <div class="mk-safe"><i class="ph-fill ph-shield-warning"></i><span>เว็บไม่ได้ถือเงิน ผู้ซื้อและผู้ขายตกลงกันเอง <a href="#credit/scam">เช็ครายชื่อคนโกงก่อนโอน</a></span></div>`;
    if (isStaff(p)) action += '<button type="button" class="btn ghost mk-del" id="mk-del" style="justify-content:center"><i class="ph ph-trash"></i>ลบโพสต์ (แอดมิน)</button>';
  }
  root.innerHTML = `
    <div class="au-topbar"><button type="button" class="mb-back" id="mk-back"><i class="ph ph-arrow-left"></i>กลับไปตลาด</button>
      <button type="button" class="au-share mk-share"><i class="ph ph-share-network"></i>แชร์</button></div>
    <div class="au-detail">
      <div class="au-detail-photo">${galleryHTML(l)}</div>
      <div class="au-detail-info">
        <div class="au-badges">${badge(l)}${BEETLES[l.beetle] ? `<span class="au-badge au-badge-cat">${BEETLES[l.beetle]}</span>` : ''}<span class="au-badge au-badge-cat">${esc(l.category)}</span></div>
        <h1 class="au-h1" data-no-tr>${esc(l.title)}</h1>
        <div class="mk-price">${baht(l.price)}</div>
        <a class="au-seller" href="#profile/${esc(l.seller_id)}">
          <span class="au-av">${avatarHTML(l.seller)}</span>
          <span><b data-no-tr>${esc(nameOf(l.seller))}</b><small><i class="ph-fill ph-seal-check"></i> ${esc(l.seller_code)} · ดูโปรไฟล์และรีวิว</small></span>
        </a>
        <div class="au-actions">${action}</div>
      </div>
    </div>
    <div class="au-detail-lower">
      <section class="au-box"><h2>รายละเอียด</h2>
        <p class="au-desc">${l.description ? `<span data-no-tr>${esc(l.description)}</span>` : '<span style="color:var(--text-3)">ผู้ขายไม่ได้ใส่รายละเอียด</span>'}</p>
        <p class="au-fine" style="margin-top:12px"><span>โพสต์เมื่อ</span> <span>${fmtDay(l.created_at)}</span></p></section>
    </div>`;
  bindGallery(root, l);
  fillContacts(root);
  $('#mk-back').addEventListener('click', () => window.go('market'));
  root.querySelectorAll('.mk-share').forEach(b => b.addEventListener('click', () => share(l)));
  root.querySelectorAll('.mk-status button').forEach(b => b.addEventListener('click', async () => {
    if (b.dataset.st === l.status) return;
    root.querySelectorAll('.mk-status button').forEach(x => { x.disabled = true; });
    const { error } = await sb.rpc('set_listing_status', { p_id: l.id, p_status: b.dataset.st });
    toast(error ? error.message : 'เปลี่ยนสถานะแล้ว');
    if (current.tab === 'market' && current.arg === l.id) renderDetail(error ? l : { ...l, status: b.dataset.st, updated_at: new Date().toISOString() });
  }));
  const edit = $('#mk-edit'); if (edit) edit.addEventListener('click', () => openEdit(l));
  const del = $('#mk-del'); if (del) del.addEventListener('click', async () => {
    if (!window.confirm('ลบโพสต์ขายนี้? ลบแล้วกู้คืนไม่ได้')) return;
    del.disabled = true;
    const { error } = await sb.rpc('set_listing_status', { p_id: l.id, p_status: 'removed' });
    if (error) { toast(error.message); del.disabled = false; return; }
    toast('ลบโพสต์แล้ว');
    window.go('market');
  });
}

async function share(l) {
  const url = `${location.origin}${location.pathname}#market/${l.id}`;
  if (navigator.share) {
    try { await navigator.share({ title: l.title, text: `ขาย ${l.title} ราคา ${baht(l.price)} ที่ LIANGDUANG`, url }); return; }
    catch (err) { if (err && err.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('คัดลอกลิงก์แล้ว วางในโพสต์หรือแชทได้เลย'); }
  catch { window.prompt('คัดลอกลิงก์นี้', url); }
}

/* ================= โพสต์ขายใหม่ / แก้ไข ================= */

const fieldsHTML = (l = {}) => `
  <label for="mk-title">ชื่อรายการ *</label><input id="mk-title" required minlength="3" maxlength="80" placeholder="เช่น เฮอร์คิวลิส ตัวผู้ 150 mm" value="${esc(l.title)}">
  <div class="au-2col">
    <div><label for="mk-price">ราคาขาย (บาท) *</label><input id="mk-price" type="number" inputmode="numeric" min="1" max="10000000" step="1" required value="${esc(l.price)}"></div>
    <div><label for="mk-cat">ประเภท</label><select id="mk-cat">${CATEGORIES.map(c => `<option${c === l.category ? ' selected' : ''}>${c}</option>`).join('')}</select></div>
  </div>
  <label for="mk-beetle">ชนิดด้วง *</label><select id="mk-beetle" required>${l.beetle ? '' : '<option value="">เลือกชนิดด้วง</option>'}${options({ ...BEETLES, other: 'อื่นๆ / ไม่ใช่ด้วง' }, l.beetle)}</select>
  <label for="mk-desc">รายละเอียด</label><textarea id="mk-desc" maxlength="1000" rows="4" placeholder="ขนาด อายุ สายเลือด จำนวนที่มี ค่าส่ง">${esc(l.description)}</textarea>
  <div class="err" id="mk-err" role="alert"></div>`;
const fieldValues = () => ({
  p_title: $('#mk-title').value.trim(), p_category: $('#mk-cat').value, p_beetle: $('#mk-beetle').value,
  p_description: $('#mk-desc').value.trim(), p_price: Number($('#mk-price').value),
});
function openModal(html) {
  $('#modal-slot').innerHTML = `<div class="modal-overlay" id="mk-ov"><div class="modal" style="max-width:480px" role="dialog" aria-modal="true" aria-labelledby="mk-mt">
    <button type="button" class="close" id="mk-x" aria-label="ปิด">&times;</button>${html}</div></div>`;
  $('#mk-x').addEventListener('click', closeModal);
  $('#mk-ov').addEventListener('click', e => { if (e.target.id === 'mk-ov') closeModal(); });
}

function openCreate() {
  const p = me();
  if (!p) { window.openAuthModal('login'); return; }
  if (!p.twb_code) { needTwbModal('ต้องมีรหัส TWB ก่อนโพสต์ขาย'); return; }
  if (!window.isFacebookUrl(p.facebook_url) && !String(p.line_id || '').trim()) {
    toast('ใส่ลิงก์ Facebook หรือ Line ID ในโปรไฟล์ก่อนโพสต์ขาย ผู้ซื้อจะได้ติดต่อคุณได้');
    window.openProfileModal();
    return;
  }
  openModal(`
    <h3 id="mk-mt">โพสต์ขาย</h3>
    <p class="sub">ในนามรหัส ${esc(p.twb_code)} · แก้ราคาและรายละเอียดทีหลังได้</p>
    <form id="mk-form">
      <input type="file" id="au-file" accept="image/*" multiple hidden>
      <div class="au-photos" id="au-photos"></div>
      <p class="au-fine" style="margin:4px 0 0">ใส่อย่างน้อย 1 รูป สูงสุด ${MAX_PHOTOS} รูป รูปแรกเป็นรูปปก</p>
      ${fieldsHTML()}
      <div class="modal-actions"><button type="submit" class="btn primary" id="mk-submit" style="flex:1">โพสต์ขาย</button></div>
    </form>`);
  const btn = $('#mk-submit');
  const files = photoPicker(btn);
  $('#mk-form').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    const errEl = $('#mk-err');
    errEl.textContent = '';
    if (!files.length) { errEl.textContent = 'ใส่รูปอย่างน้อย 1 รูปก่อนโพสต์ขาย'; return; }
    const values = fieldValues();
    btn.disabled = true;
    btn.textContent = 'กำลังอัปโหลดรูป...';
    try {
      const { imageUrl, imageUrls } = await uploadPhotos([...files], true);
      if (!form.isConnected) return; /* ปิดฟอร์มไปก่อนอัปโหลดเสร็จ ถือว่ายกเลิก */
      const { data: id, error } = await sb.rpc('create_listing', { ...values, p_image_url: imageUrl, p_image_urls: imageUrls });
      if (error) throw error;
      toast('โพสต์ขายแล้ว');
      if (form.isConnected) { closeModal(); window.go('market/' + id); }
    } catch (err) {
      errEl.textContent = err.message || 'โพสต์ขายไม่สำเร็จ';
      btn.disabled = false;
      btn.textContent = 'โพสต์ขาย';
    }
  });
}

function openEdit(l) {
  openModal(`
    <h3 id="mk-mt">แก้ไขโพสต์ขาย</h3>
    <p class="sub">รูปแก้ไม่ได้ ถ้าจะเปลี่ยนรูปให้ลบแล้วโพสต์ใหม่</p>
    <form id="mk-form">${fieldsHTML(l)}
      <div class="modal-actions"><button type="submit" class="btn primary" id="mk-submit" style="flex:1">บันทึก</button></div>
    </form>`);
  $('#mk-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('#mk-submit'), errEl = $('#mk-err');
    btn.disabled = true;
    errEl.textContent = '';
    const { error } = await sb.rpc('update_listing', { p_id: l.id, ...fieldValues() });
    if (error) { errEl.textContent = error.message; btn.disabled = false; return; }
    closeModal();
    toast('บันทึกแล้ว');
    if (current.tab === 'market' && current.arg === l.id) showDetail(l.id);
  });
}

/* แถวในหน้าโปรไฟล์ (auctions.js เรียกใช้) */
window.ldMarket = {
  rowHTML: l => `<a class="pf-row" href="#market/${esc(l.id)}"><span class="pf-row-ph">${photoHTML(l, 26)}</span>
    <span class="pf-row-mid"><b data-no-tr>${esc(l.title)}</b><small><span>โพสต์เมื่อ</span> <span>${fmtDay(l.created_at)}</span></small></span>
    <span class="pf-row-end"><b>${baht(l.price)}</b>${badge(l) || '<span class="au-badge au-badge-done">พร้อมขาย</span>'}</span></a>`,
};

/* ================= เชื่อมกับแท็บ ================= */

window.addEventListener('tab-shown', e => {
  current = e.detail;
  if (current.tab === 'market') { current.arg ? showDetail(current.arg) : showList(); }
});
/* ล็อกอิน/ออกระหว่างเปิดโพสต์ขายอยู่ ปุ่มของเจ้าของต้องเปลี่ยนตาม */
window.addEventListener('profile-updated', () => {
  if (current.tab === 'market' && current.arg) showDetail(current.arg);
});

})();
